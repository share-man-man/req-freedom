import { useState } from 'react';
import type { TFunction } from 'i18next';
import { allocateNextDnrRuleId } from '@req-freedom/core';
import type { DnrRule, RuleGroup } from '@req-freedom/shared';
import { isDnrRule } from '@req-freedom/shared';
import {
  formatMigrationWarning,
  parseConfigurationExportWithReport,
} from '@/lib/config-transfer';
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
  /** 最近一次配置导入产生的本地化迁移提醒列表。 */
  transferWarnings: string[];
  /** 关闭迁移提醒列表的回调。 */
  clearTransferWarnings: () => void;
  /** 导出当前全部配置为 JSON 文件。 */
  handleExport: () => Promise<void>;
  /** 校验 JSON 配置文本并整体覆盖当前配置。 */
  handleImport: (content: string) => Promise<boolean>;
  /** 批量提交 HAR 解析出的规则到新分组或现有分组。 */
  handleCommitHarImport: (commit: HarImportCommit) => Promise<void>;
}

/**
 * 封装 Options 页的配置导出、JSON 覆盖导入（含迁移提醒）与 HAR 批量追加提交逻辑。
 * @param options 当前配置状态、弹窗关闭回调与翻译函数
 * @returns 提示文案、迁移提醒及导入/导出处理器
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
  /** 最近一次旧版配置迁移产生的本地化非阻塞提醒。 */
  const [transferWarnings, setTransferWarnings] = useState<string[]>([]);

  /**
   * 清空当前展示的迁移提醒列表。
   */
  const clearTransferWarnings = (): void => {
    setTransferWarnings([]);
  };

  /**
   * 导出当前全部配置为 JSON 文件。
   * @returns 异步导出完成后的 Promise
   */
  const handleExport = async (): Promise<void> => {
    try {
      exportConfigurationToFile(groups, await getEnabled());
      setTransferMessage(t('app.transfer.exportSuccess'));
      setTransferWarnings([]);
    } catch {
      setTransferMessage(t('app.transfer.exportFailure'));
    }
  };

  /**
   * 校验 JSON 文本、迁移历史版本并整体替换当前配置，同时汇总展示迁移警告。
   * @param content 文件上传或直接粘贴的 JSON 文本
   * @returns 是否完成导入；用户取消覆盖确认时返回 false
   */
  const handleImport = async (content: string): Promise<boolean> => {
    try {
      /** 已通过结构与 schema 校验的配置及迁移提醒列表。 */
      const { configuration, warnings } = parseConfigurationExportWithReport(t, content);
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
      setTransferWarnings(warnings.map((warning) => formatMigrationWarning(t, warning)));
      closeImportDialog();
      return true;
    } catch (error) {
      /** 便于用户定位问题的导入错误。 */
      const message = error instanceof Error ? error.message : t('app.transfer.importParseFailure');
      throw new Error(t('app.transfer.importFailure', { message }));
    }
  };

  /**
   * 把 HAR 批量规则一次追加到新分组或现有分组；若包含 DNR 规则同步重分配全局唯一 `dnr.id`。
   * @param commit 批量保存参数
   * @returns 异步提交完成后的 Promise
   */
  const handleCommitHarImport = async (commit: HarImportCommit): Promise<void> => {
    /** 提交前重新读取的最新分组，避免覆盖 popup 同期修改。 */
    const latestGroups = await getGroups();
    /** 本次提交时间。 */
    const updatedAt = new Date().toISOString();
    /** 本批次已分配数字 ID 的 DNR 规则列表，用于避免同批导入规则撞号。 */
    const allocatedDnrRules: DnrRule[] = [];
    /** 为最终落库重新生成 UUID（及 DNR 数字 ID）的规则。 */
    const importedRules = commit.rules.map((rule) => {
      /** 深拷贝后的候选规则。 */
      const cloned = structuredClone(rule);
      /** 导入后该规则的初始启用状态。 */
      const enabled =
        commit.targetGroupId === HAR_IMPORT_NEW_GROUP ? true : commit.enableImmediately;
      if (isDnrRule(cloned)) {
        /** 为追加导入的 DNR 规则分配的新数字 ID（复用核心层统一分配逻辑）。 */
        const nextDnrId = allocateNextDnrRuleId([
          ...latestGroups,
          { id: '', name: '', enabled: false, updatedAt, rules: allocatedDnrRules },
        ]);
        /** 分配好唯一 ID 的 DNR 规则实例。 */
        const nextRule: DnrRule = {
          ...cloned,
          id: crypto.randomUUID(),
          enabled,
          dnr: { ...cloned.dnr, id: nextDnrId },
        };
        allocatedDnrRules.push(nextRule);
        return nextRule;
      }
      return {
        ...cloned,
        id: crypto.randomUUID(),
        enabled,
      };
    });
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
    setTransferWarnings([]);
    closeImportDialog();
    setTransferMessage(t('ruleImport.har.success', { count: importedRules.length }));
  };

  return {
    transferMessage,
    transferWarnings,
    clearTransferWarnings,
    handleExport,
    handleImport,
    handleCommitHarImport,
  };
}
