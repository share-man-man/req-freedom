import type { RuleGroup } from '@req-freedom/shared';

/** 切换分组启用态后的返回结果。 */
interface ToggleGroupResult {
  /** 更新后的分组列表。 */
  nextGroups: RuleGroup[];
  /** 目标分组切换前的启用态；未找到目标分组时为 undefined。 */
  previousEnabled: boolean | undefined;
}

/** 切换规则启用态后的返回结果。 */
interface ToggleRuleResult {
  /** 更新后的分组列表。 */
  nextGroups: RuleGroup[];
  /** 被切换规则所属的分组 ID；未找到目标规则时为 undefined。 */
  ownerGroupId: string | undefined;
}

/**
 * 为受影响的分组写入统一的最近更新时间。
 * @param groups 待写入时间的分组列表
 * @param updatedGroupIds 需要刷新 `updatedAt` 的分组 ID 列表
 * @param updatedAt 可选的 ISO 时间戳；默认使用当前时刻
 * @returns 附带最新更新时间的分组列表
 */
export function stampGroupsUpdatedAt(
  groups: readonly RuleGroup[],
  updatedGroupIds: readonly string[],
  updatedAt: string = new Date().toISOString(),
): RuleGroup[] {
  if (updatedGroupIds.length === 0) {
    return [...groups];
  }
  /** 需要刷新摘要时间的分组 ID 集合。 */
  const updatedGroupIdSet = new Set(updatedGroupIds);
  return groups.map((group) =>
    updatedGroupIdSet.has(group.id) ? { ...group, updatedAt } : group,
  );
}

/**
 * 不可变地切换指定分组的启用状态。
 * @param groups 当前分组列表
 * @param groupId 目标分组 ID
 * @returns 更新后的分组列表及切换前的分组启用态
 */
export function toggleGroupInList(
  groups: readonly RuleGroup[],
  groupId: string,
): ToggleGroupResult {
  /** 目标分组切换前的启用态。 */
  let previousEnabled: boolean | undefined;
  /** 切换目标分组后的新列表。 */
  const nextGroups = groups.map((group) => {
    if (group.id !== groupId) {
      return group;
    }
    previousEnabled = group.enabled;
    return { ...group, enabled: !group.enabled };
  });
  return { nextGroups, previousEnabled };
}

/**
 * 不可变地切换指定规则的启用状态，并返回其所属分组 ID。
 * @param groups 当前分组列表
 * @param ruleId 目标规则 ID
 * @returns 更新后的分组列表及所属分组 ID
 */
export function toggleRuleInList(
  groups: readonly RuleGroup[],
  ruleId: string,
): ToggleRuleResult {
  /** 被切换规则所在的分组 ID。 */
  let ownerGroupId: string | undefined;
  /** 切换目标规则后的新分组列表。 */
  const nextGroups = groups.map((group) => {
    /** 当前分组是否包含目标规则。 */
    const containsRule = group.rules.some((rule) => rule.id === ruleId);
    if (!containsRule) {
      return group;
    }
    ownerGroupId = group.id;
    return {
      ...group,
      rules: group.rules.map((rule) =>
        rule.id === ruleId ? { ...rule, enabled: !rule.enabled } : rule,
      ),
    };
  });
  return { nextGroups, ownerGroupId };
}
