import { useCallback, type Dispatch, type SetStateAction } from 'react';
import type { TFunction } from 'i18next';
import type { RuleGroup } from '@req-freedom/shared';
import {
  stampGroupsUpdatedAt,
  toggleGroupInList,
  toggleRuleInList,
} from '@/utils/config-persistence';
import { commitConfiguration } from '@/utils/configuration-history';

/** useConfigPersistence 入参。 */
interface UseConfigPersistenceOptions {
  /** 当前全局开关状态。 */
  enabled: boolean;
  /** 更新本地全局开关状态的方法。 */
  setEnabled: Dispatch<SetStateAction<boolean>>;
  /** 当前规则分组列表。 */
  groups: RuleGroup[];
  /** 更新本地规则分组列表的方法。 */
  setGroups: Dispatch<SetStateAction<RuleGroup[]>>;
  /** 当前语言下的翻译函数，用于生成历史记录操作名称。 */
  t: TFunction;
}

/** useConfigPersistence 返回的配置提交方法集。 */
interface UseConfigPersistenceResult {
  /** 写入受影响分组的更新时间、同步本地状态并提交到配置历史。 */
  persistGroups: (
    nextGroups: RuleGroup[],
    label: string,
    updatedGroupIds?: readonly string[],
  ) => Promise<void>;
  /** 切换全局开关并提交到配置历史。 */
  toggleGlobalEnabled: (next: boolean) => Promise<void>;
  /** 切换整组启用状态并提交到配置历史。 */
  toggleGroup: (groupId: string) => Promise<void>;
  /** 切换单条规则启用状态并提交到配置历史。 */
  toggleRule: (ruleId: string) => Promise<void>;
}

/**
 * 统一封装 options 与 popup 共用的配置持久化操作（写入分组更新时间 + 提交撤销历史）。
 * @param options 当前开关/分组状态、更新器与翻译函数
 * @returns 分组持久化与全局/分组/规则开关提交回调
 */
export function useConfigPersistence({
  enabled,
  setEnabled,
  groups,
  setGroups,
  t,
}: UseConfigPersistenceOptions): UseConfigPersistenceResult {
  /**
   * 更新受影响分组的最近更新时间，立即刷新本地状态并提交到配置历史。
   * @param nextGroups 新的分组列表
   * @param label 本次用户操作名称
   * @param updatedGroupIds 需要刷新最近更新时间的分组 ID
   */
  const persistGroups = useCallback(
    async (
      nextGroups: RuleGroup[],
      label: string,
      updatedGroupIds: readonly string[] = [],
    ): Promise<void> => {
      /** 写入最新更新时间的分组列表。 */
      const stampedGroups = stampGroupsUpdatedAt(nextGroups, updatedGroupIds);
      setGroups(stampedGroups);
      await commitConfiguration({ enabled, groups: stampedGroups }, label);
    },
    [enabled, setGroups],
  );

  /**
   * 切换全局开关并持久化，同步写入配置历史。
   * @param next 切换后的开关值
   */
  const toggleGlobalEnabled = useCallback(
    async (next: boolean): Promise<void> => {
      setEnabled(next);
      /** 与切换结果对应的历史操作名称。 */
      const label = next
        ? t('dashboard.header.globalEnabled')
        : t('dashboard.header.globalDisabled');
      await commitConfiguration({ enabled: next, groups }, label);
    },
    [groups, setEnabled, t],
  );

  /**
   * 切换整组启用状态并持久化。
   * @param groupId 分组 ID
   */
  const toggleGroup = useCallback(
    async (groupId: string): Promise<void> => {
      /** 切换后的新列表与原启用态。 */
      const { nextGroups, previousEnabled } = toggleGroupInList(groups, groupId);
      /** 与切换结果对应的历史操作名称。 */
      const label = previousEnabled ? t('app.disableGroup') : t('app.enableGroup');
      await persistGroups(nextGroups, label, [groupId]);
    },
    [groups, persistGroups, t],
  );

  /**
   * 切换单条规则启用状态并持久化。
   * @param ruleId 规则 ID
   */
  const toggleRule = useCallback(
    async (ruleId: string): Promise<void> => {
      /** 切换后的新列表与规则所属分组 ID。 */
      const { nextGroups, ownerGroupId } = toggleRuleInList(groups, ruleId);
      await persistGroups(nextGroups, t('app.edit'), ownerGroupId ? [ownerGroupId] : []);
    },
    [groups, persistGroups, t],
  );

  return { persistGroups, toggleGlobalEnabled, toggleGroup, toggleRule };
}
