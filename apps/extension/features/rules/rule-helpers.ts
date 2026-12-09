import type { TFunction } from 'i18next';
import type { Rule, RuleGroup } from '@req-freedom/shared';
import { FILTER_ALL, RuleExecutionChannel, RuleStatusFilter } from '@req-freedom/shared';
import { createRuleGroup, duplicateRule } from '@/lib/factories';
import { getRuleSearchTokens } from '@/lib/rule-summary';

/**
 * 无分组时新建规则用的「默认分组」占位 ID。
 * 只在编辑器里临时代表尚未创建的默认分组；只有在规则真正保存时才落地建组。
 */
export const DEFAULT_GROUP_SENTINEL = '__req-freedom:default-group__';

/**
 * 在嵌套分组结构中定位某条规则所属的分组。
 * @param groups 全部分组
 * @param ruleId 规则 ID
 * @returns 含该规则的分组；找不到时为 undefined
 */
export function findRuleOwnerGroup(
  groups: readonly RuleGroup[],
  ruleId: string,
): RuleGroup | undefined {
  return groups.find((group) => group.rules.some((rule) => rule.id === ruleId));
}

/**
 * 按搜索词、分组启用状态与规则通道派生可见分组列表，不修改原始 storage 顺序。
 * @param groups 全部规则分组
 * @param searchQuery 原始搜索词
 * @param statusFilter 分组启用状态筛选
 * @param channelFilter 规则执行通道筛选
 * @returns 过滤后的分组及其可见规则列表
 */
export function filterVisibleGroups(
  groups: readonly RuleGroup[],
  searchQuery: string,
  statusFilter: RuleStatusFilter,
  channelFilter: RuleExecutionChannel | typeof FILTER_ALL,
): RuleGroup[] {
  /** 标准化后的小写搜索词。 */
  const normalizedQuery = searchQuery.trim().toLocaleLowerCase();
  return groups.reduce<RuleGroup[]>((result, group) => {
    /** 当前分组是否匹配启用状态筛选。 */
    const matchesStatus =
      statusFilter === RuleStatusFilter.All ||
      (statusFilter === RuleStatusFilter.Enabled && group.enabled) ||
      (statusFilter === RuleStatusFilter.Disabled && !group.enabled);
    if (!matchesStatus) {
      return result;
    }
    /** 搜索词是否命中分组名称。 */
    const matchesGroupName =
      !normalizedQuery || group.name.toLocaleLowerCase().includes(normalizedQuery);
    /** 当前视图中需要展示的组内规则。 */
    const matchingRules = group.rules.filter((rule) => {
      /** 规则通道是否命中筛选条件。 */
      const matchesChannel = channelFilter === FILTER_ALL || rule.channel === channelFilter;
      /** 搜索词是否命中规则名称、DNR ID、URL/域名/Header 等通道感知检索片段。 */
      const matchesRuleSearch =
        matchesGroupName ||
        !normalizedQuery ||
        getRuleSearchTokens(rule).some((token) =>
          token.toLocaleLowerCase().includes(normalizedQuery),
        );
      return matchesChannel && matchesRuleSearch;
    });
    /** 空分组在无搜索、无通道筛选时保留；有筛选时仅展示含命中规则的分组。 */
    const shouldShowGroup =
      matchingRules.length > 0 ||
      (group.rules.length === 0 && !normalizedQuery && channelFilter === FILTER_ALL);
    if (shouldShowGroup) {
      result.push({ ...group, rules: matchingRules });
    }
    return result;
  }, []);
}

/**
 * 将新建、编辑或跨组移动的规则合并进分组列表，并返回需刷新时间的分组 ID。
 * @param groups 当前全部分组
 * @param rule 保存后的规则
 * @param targetGroupId 目标分组 ID（可为 DEFAULT_GROUP_SENTINEL）
 * @param t 翻译函数（自动建默认分组时取默认名）
 * @returns 更新后的分组列表与受影响的分组 ID 列表
 */
export function mergeSavedRule(
  groups: readonly RuleGroup[],
  rule: Rule,
  targetGroupId: string,
  t: TFunction,
): { nextGroups: RuleGroup[]; updatedGroupIds: string[] } {
  if (targetGroupId === DEFAULT_GROUP_SENTINEL) {
    return {
      nextGroups: [...groups, { ...createRuleGroup(t, t('group.autoDefaultName')), rules: [rule] }],
      updatedGroupIds: [],
    };
  }
  /** 原规则所属分组 ID，跨分组移动时也应刷新其更新时间。 */
  const sourceGroupId = findRuleOwnerGroup(groups, rule.id)?.id;
  /** 应用增删改与跨组移动后的新分组列表。 */
  const nextGroups = groups.map((group) => {
    /** 移除旧规则后的组内规则。 */
    const withoutRule = group.rules.filter((item) => item.id !== rule.id);
    if (group.id !== targetGroupId) {
      return { ...group, rules: withoutRule };
    }
    /** 目标分组是否已含该规则。 */
    const existed = group.rules.some((item) => item.id === rule.id);
    return {
      ...group,
      rules: existed
        ? group.rules.map((item) => (item.id === rule.id ? rule : item))
        : [...withoutRule, rule],
    };
  });
  return {
    nextGroups,
    updatedGroupIds: sourceGroupId ? [sourceGroupId, targetGroupId] : [targetGroupId],
  };
}

/**
 * 在原规则所在分组内紧随原规则之后插入一份副本。
 * @param groups 当前全部分组
 * @param ruleId 被复制规则 ID
 * @param t 翻译函数（生成副本名）
 * @returns 复制后的新分组列表与所属分组 ID；未找到目标规则时返回 null
 */
export function duplicateRuleInGroups(
  groups: readonly RuleGroup[],
  ruleId: string,
  t: TFunction,
): { nextGroups: RuleGroup[]; ownerGroupId: string } | null {
  /** 被复制规则所属的分组。 */
  const owner = findRuleOwnerGroup(groups, ruleId);
  if (!owner) {
    return null;
  }
  /** 原规则在组内的下标，副本插入其后。 */
  const index = owner.rules.findIndex((rule) => rule.id === ruleId);
  /** 待复制的源规则对象。 */
  const sourceRule = owner.rules[index];
  if (!sourceRule) {
    return null;
  }
  /** 换了新 UUID、副本名与全局唯一 DNR ID 的规则拷贝。 */
  const copy = duplicateRule(t, sourceRule, groups);
  return {
    ownerGroupId: owner.id,
    nextGroups: groups.map((group) =>
      group.id === owner.id
        ? {
            ...group,
            rules: [...group.rules.slice(0, index + 1), copy, ...group.rules.slice(index + 1)],
          }
        : group,
    ),
  };
}
