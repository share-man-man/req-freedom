import { useState } from 'react';
import type { TFunction } from 'i18next';
import type { RuleGroup } from '@req-freedom/shared';
import { parseConfigurationExport } from '@/lib/config-transfer';
import { commitConfiguration } from '@/lib/configuration-history';
import { createRuleGroup } from '@/lib/factories';
import { getEnabled, getGroups } from '@/lib/storage';
import type { HarImportCommit } from '@/features/rule-import/HarImportDialog';
import { HAR_IMPORT_NEW_GROUP } from '@/features/rule-import/HarTargetGroupCard';
import { exportConfigurationToFile } from './export-configuration';

/** `useConfigurationTransfer` Hook 参数。 */
interface UseConfigurationTransferOptions {
  /** 当前规则分组列表。 */
  groups: RuleGroup[];
  /** 写入最新分组列表的状态更新函数。 */
  setGroups: (groups: RuleGroup[]) => void;
  /** 重置分组折叠状态。 */
  resetCollapsedGroups: () => void;
  /** 导入完成后关闭导入弹窗。 */
  closeImportDialog: () => void;
  /** 国际化翻译函数。 */
  t: TFunction;
}

/** `useConfigurationTransfer` Hook 返回值。 */
interface ConfigurationTransferController {
  /** 导入 / 导出结果的就地提示文案。 */
  transferMessage: string | null;
  /** 导出当前全部配置为 JSON 文件。 */
  handleExport: () => Promise<void>;
  /** 校验 JSON 配置文本并整体覆盖当前配置。 */
  handleImport: (content: string) => Promise<boolean>;
  /** 批量提交 HAR 解析出的规则到新分组或现有分组。 */
  handleCommitHarImport: (commit: HarImportCommit) => Promise<void>;
}

/**
 * 封装 Options 页的配置导出、JSON 覆盖导入与 HAR 批量追加提交逻辑。
 * @param options 当前配置状态、弹窗关闭回调与翻译函数
 * @returns 提示文案及导入/导出处理器
 */
export function useConfigurationTransfer({
  groups,
  setGroups,
  resetCollapsedGroups,
  closeImportDialog,
  t,
}: UseConfigurationTransferOptions): ConfigurationTransferController {
  /** 导入 / 导出结果的就地提示。 */
  const [transferMessage, setTransferMessage] = useState<string | null>(null);

  /**
   * 导出当前全部配置为 JSON 文件。
   * @returns 异步导出完成后的 Promise
   */
  const handleExport = async (): Promise<void> => {
    try {
      exportConfigurationToFile(groups, await getEnabled());
      setTransferMessage(t('app.transfer.exportSuccess'));
    } catch {
      setTransferMessage(t('app.transfer.exportFailure'));
    }
  };

  /**
   * 校验 JSON 文本并整体替换当前配置。
   * @param content 文件上传或直接粘贴的 JSON 文本
   * @returns 是否完成导入；用户取消覆盖确认时返回 false
   */
  const handleImport = async (content: string): Promise<boolean> => {
    try {
      /** 已通过结构与 schema 校验的配置。 */
      const configuration = parseConfigurationExport(t, content);
      /** 导入配置中包含的规则总数。 */
      const ruleCount = configuration.groups.reduce((count, group) => count + group.rules.length, 0);
      if (
        !window.confirm(
          t('app.transfer.importConfirm', { groupCount: configuration.groups.length, ruleCount }),
        )
      ) {
        return false;
      }
      await commitConfiguration(
        { enabled: configuration.enabled, groups: configuration.groups },
        t('ruleImport.tabs.config'),
      );
      setGroups(configuration.groups);
      resetCollapsedGroups();
      setTransferMessage(
        t('app.transfer.importSuccess', { groupCount: configuration.groups.length, ruleCount }),
      );
      closeImportDialog();
      return true;
    } catch (error) {
      /** 便于用户定位问题的导入错误。 */
      const message = error instanceof Error ? error.message : t('app.transfer.importParseFailure');
      throw new Error(t('app.transfer.importFailure', { message }));
    }
  };

  /**
   * 把 HAR 批量规则一次追加到新分组或现有分组。
   * @param commit 批量保存参数
   * @returns 异步提交完成后的 Promise
   */
  const handleCommitHarImport = async (commit: HarImportCommit): Promise<void> => {
    /** 提交前重新读取的最新分组，避免覆盖 popup 同期修改。 */
    const latestGroups = await getGroups();
    /** 本次提交时间。 */
    const updatedAt = new Date().toISOString();
    /** 为最终落库重新生成 ID 的规则。 */
    const importedRules = commit.rules.map((rule) => ({
      ...structuredClone(rule),
      id: crypto.randomUUID(),
      enabled: commit.targetGroupId === HAR_IMPORT_NEW_GROUP ? true : commit.enableImmediately,
    }));
    /** 追加导入内容后的分组列表。 */
    let nextGroups: RuleGroup[];
    if (commit.targetGroupId === HAR_IMPORT_NEW_GROUP) {
      nextGroups = [
        ...latestGroups,
        {
          ...createRuleGroup(t, commit.newGroupName),
          enabled: commit.enableImmediately,
          rules: importedRules,
        },
      ];
    } else {
      if (!latestGroups.some((group) => group.id === commit.targetGroupId)) {
        throw new Error(t('ruleImport.har.targetGroupMissing'));
      }
      nextGroups = latestGroups.map((group) =>
        group.id === commit.targetGroupId
          ? { ...group, updatedAt, rules: [...group.rules, ...importedRules] }
          : group,
      );
    }
    await commitConfiguration(
      { enabled: await getEnabled(), groups: nextGroups },
      t('ruleImport.tabs.har'),
    );
    setGroups(nextGroups);
    closeImportDialog();
    setTransferMessage(t('ruleImport.har.success', { count: importedRules.length }));
  };

  return {
    transferMessage,
    handleExport,
    handleImport,
    handleCommitHarImport,
  };
}
