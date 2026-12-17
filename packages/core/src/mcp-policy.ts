import type {
  DnrRegistrationIssues,
  DnrRule,
  McpConfigSummary,
  McpDynamicJsViolation,
  McpGroupSummary,
  McpRuleSummary,
  Rule,
  RuleGroup,
} from '@req-freedom/shared';
import {
  DNR_MAX_INT32,
  DNR_MIN_RULE_ID,
  InsertScriptCodeType,
  McpDynamicJsViolationReason,
  MockResponseDelivery,
  MockResponseMode,
  RequestBodySourceMode,
  RuleActionType,
  isDnrRule,
  isDocumentPagePatchRule,
} from '@req-freedom/shared';
import { allocateNextDnrRuleId } from './dnr/normalize';
import { validateDnrRuleIdUniqueness } from './dnr/validate';
import {
  normalizeRuleDraft,
  validateRuleDraft,
  type RuleValidationIssue,
} from './validation/rule-draft';

/** 创建或更新分组元信息时的入参。 */
export interface McpUpsertGroupInput {
  /** 可选分组 ID；省略时自动生成新分组，传入已有 ID 时更新该分组。 */
  id?: string;
  /** 分组名称（必填且非空）。 */
  name: string;
  /** 分组启用状态；新建时默认 `true`，更新时缺省保持原值。 */
  enabled?: boolean;
}

/**
 * 检查单条规则是否包含可在页面上下文执行任意 JavaScript 代码的动作。
 *
 * 覆盖三类动态 JS 能力：
 * 1. 文档级页面补丁注入 JS 脚本（`insert-script` 且 `codeType === 'js'`；CSS 样式注入安全放行）；
 * 2. 响应 Mock 使用动态 JS 函数（`mock-response` 且 `mode === 'dynamic'`）；
 * 3. 请求改写使用动态 JS 生成请求体（`modify-request` 且 `body.sourceMode === 'dynamic'`）。
 * @param rule 待检查的业务规则
 * @returns 违规明细列表；不包含动态 JS 能力时返回空数组
 */
export function findDynamicJsViolationsInRule(rule: Rule): McpDynamicJsViolation[] {
  if (isDnrRule(rule)) {
    return [];
  }
  /** 收集到的动态 JS 违规明细。 */
  const violations: McpDynamicJsViolation[] = [];
  if (isDocumentPagePatchRule(rule)) {
    /** 文档级注入动作。 */
    const { action } = rule.pagePatch;
    if (
      action.type === RuleActionType.InsertScript &&
      action.codeType === InsertScriptCodeType.JavaScript
    ) {
      violations.push({
        ruleId: rule.id,
        ruleName: rule.name,
        reason: McpDynamicJsViolationReason.InsertScriptJs,
        field: 'pagePatch.action',
      });
    }
    return violations;
  }

  for (let index = 0; index < rule.pagePatch.actions.length; index += 1) {
    /** 当前请求级动作。 */
    const action = rule.pagePatch.actions[index];
    if (!action) {
      continue;
    }
    if (
      action.type === RuleActionType.MockResponse &&
      action.delivery === MockResponseDelivery.Buffered &&
      action.mode === MockResponseMode.Dynamic
    ) {
      violations.push({
        ruleId: rule.id,
        ruleName: rule.name,
        reason: McpDynamicJsViolationReason.DynamicMockResponse,
        field: `pagePatch.actions[${index}]`,
      });
    } else if (
      action.type === RuleActionType.ModifyRequest &&
      action.body?.sourceMode === RequestBodySourceMode.Dynamic
    ) {
      violations.push({
        ruleId: rule.id,
        ruleName: rule.name,
        reason: McpDynamicJsViolationReason.DynamicRequestBody,
        field: `pagePatch.actions[${index}].body`,
      });
    }
  }
  return violations;
}

/**
 * 检查全部分组内的规则是否包含动态 JS 执行能力。
 * @param groups 待检查的规则分组列表
 * @returns 所有触发动态 JS 安全拦截的违规明细
 */
export function findDynamicJsViolationsInGroups(
  groups: readonly RuleGroup[],
): McpDynamicJsViolation[] {
  /** 跨全部分组汇总的动态 JS 违规明细。 */
  const violations: McpDynamicJsViolation[] = [];
  for (const group of groups) {
    for (const rule of group.rules) {
      violations.push(...findDynamicJsViolationsInRule(rule));
    }
  }
  return violations;
}

/**
 * 为单条规则生成紧凑的匹配条件简述，避免摘要接口携带冗长正文。
 * @param rule 目标规则
 * @returns 简洁的匹配条件说明
 */
function summarizeRuleMatch(rule: Rule): string {
  if (isDnrRule(rule)) {
    /** 原生 DNR 条件对象。 */
    const { condition } = rule.dnr;
    if (condition.urlFilter) {
      return `urlFilter:${condition.urlFilter}`;
    }
    if (condition.regexFilter) {
      return `regexFilter:${condition.regexFilter}`;
    }
    if (condition.requestDomains && condition.requestDomains.length > 0) {
      return `requestDomains:${condition.requestDomains.join(',')}`;
    }
    return '*';
  }
  /** 页面补丁匹配条件。 */
  const { condition } = rule.pagePatch;
  return `${condition.matchType}:${condition.pattern}`;
}

/**
 * 为单条规则生成动作类型简述列表。
 * @param rule 目标规则
 * @returns 动作标识列表
 */
function summarizeRuleActions(rule: Rule): string[] {
  if (isDnrRule(rule)) {
    return [rule.dnr.action.type];
  }
  if (isDocumentPagePatchRule(rule)) {
    return [`${rule.pagePatch.action.type}(${rule.pagePatch.action.codeType})`];
  }
  return rule.pagePatch.actions.map((action) => {
    if (action.type === RuleActionType.MockResponse) {
      return action.delivery === MockResponseDelivery.Sse
        ? `${action.type}(sse:${action.sseSendMode})`
        : `${action.type}(${action.mode})`;
    }
    if (action.type === RuleActionType.ModifyRequest && action.body) {
      return `${action.type}(body:${action.body.sourceMode})`;
    }
    return action.type;
  });
}

/**
 * 构建面向 AI 的紧凑配置摘要，省略大体积响应体与注入代码正文以节省上下文窗口。
 * @param groups 全部规则分组
 * @param enabled 全局开关状态
 * @param dnrIssues 当前 DNR 注册失败映射
 * @param allowDynamicJs 当前是否允许 MCP 写入动态 JS 规则
 * @returns 紧凑配置摘要对象
 */
export function buildMcpConfigSummary(
  groups: readonly RuleGroup[],
  enabled: boolean,
  dnrIssues: DnrRegistrationIssues,
  allowDynamicJs: boolean,
): McpConfigSummary {
  /** 规则总数。 */
  let ruleCount = 0;
  /** 实际处于启用态（分组与规则均启用）的规则数。 */
  let enabledRuleCount = 0;
  /** 分组摘要列表。 */
  const groupSummaries: McpGroupSummary[] = groups.map((group) => {
    /** 当前分组下的规则摘要列表。 */
    const ruleSummaries: McpRuleSummary[] = group.rules.map((rule) => {
      ruleCount += 1;
      if (group.enabled && rule.enabled) {
        enabledRuleCount += 1;
      }
      return {
        id: rule.id,
        name: rule.name,
        enabled: rule.enabled,
        channel: rule.channel,
        ...(isDnrRule(rule) ? { dnrId: rule.dnr.id } : {}),
        matchSummary: summarizeRuleMatch(rule),
        actionSummary: summarizeRuleActions(rule),
        hasDnrIssue: rule.id in dnrIssues,
      };
    });
    return {
      id: group.id,
      name: group.name,
      enabled: group.enabled,
      updatedAt: group.updatedAt,
      rules: ruleSummaries,
    };
  });

  return {
    enabled,
    groupCount: groups.length,
    ruleCount,
    enabledRuleCount,
    dnrIssueCount: Object.keys(dnrIssues).length,
    allowDynamicJs,
    groups: groupSummaries,
  };
}

/**
 * 按规则 ID 在全部分组中查找单条规则及其所属分组。
 * @param groups 全部规则分组
 * @param ruleId 目标规则 ID
 * @returns 匹配的规则与分组；不存在时返回 `null`
 */
export function findRuleWithGroup(
  groups: readonly RuleGroup[],
  ruleId: string,
): { group: RuleGroup; rule: Rule } | null {
  for (const group of groups) {
    /** 当前分组内匹配目标 ID 的规则。 */
    const matchedRule = group.rules.find((rule) => rule.id === ruleId);
    if (matchedRule) {
      return { group, rule: matchedRule };
    }
  }
  return null;
}

/**
 * 为 MCP 传入的 DNR 规则确保内部数字 ID 合法且全局唯一。
 *
 * 若更新已有规则且未提供合法新 ID，优先沿用同业务 UUID 原先的 `dnr.id`；
 * 若仍缺失或与其它规则撞号，则自动分配全局唯一的新 ID。
 * @param rule 待处理的 DNR 规则
 * @param existingGroups 当前已有全部规则分组
 * @returns 具有合法且唯一 `dnr.id` 的 DNR 规则
 */
function ensureUniqueMcpDnrRuleId(rule: DnrRule, existingGroups: readonly RuleGroup[]): DnrRule {
  /** 同业务 ID 的既有规则（更新场景复用原数字 ID）。 */
  const existing = findRuleWithGroup(existingGroups, rule.id)?.rule;
  /** 优先尝试的候选数字 ID。 */
  const candidateId =
    Number.isInteger(rule.dnr.id) &&
    rule.dnr.id >= DNR_MIN_RULE_ID &&
    rule.dnr.id <= DNR_MAX_INT32
      ? rule.dnr.id
      : existing && isDnrRule(existing)
        ? existing.dnr.id
        : undefined;

  if (candidateId !== undefined) {
    /** 填入候选数字 ID 后的临时规则副本。 */
    const candidateRule: DnrRule = {
      ...rule,
      dnr: { ...rule.dnr, id: candidateId },
    };
    /** 排除同业务 UUID 自身后的全局唯一性校验结果。 */
    const { conflicts } = validateDnrRuleIdUniqueness(existingGroups, candidateRule, {
      mode: 'global',
    });
    /** 当前规则自身是否与其他规则撞号。 */
    const hasSelfConflict = conflicts.some((conflict) => conflict.ruleIds.includes(rule.id));
    if (!hasSelfConflict) {
      return candidateRule;
    }
  }

  return {
    ...rule,
    dnr: {
      ...rule.dnr,
      id: allocateNextDnrRuleId(existingGroups),
    },
  };
}

/**
 * 对 MCP 提交的单条规则执行规范化、DNR ID 托管分配与全量业务语义校验。
 * @param rawRule 原始规则对象（DNR 规则可省略 `dnr.id`，业务 `id` 可省略由调用方或此处生成）
 * @param existingGroups 当前已有的全部规则分组
 * @returns 归一化后的规则与校验问题（合法时 `issue` 为 `null`）
 */
export function prepareRuleForMcpUpsert(
  rawRule: Rule,
  existingGroups: readonly RuleGroup[],
): { rule: Rule; issue: RuleValidationIssue | null } {
  /** 补齐业务 UUID 后的规则草稿。 */
  const ruleWithId: Rule = {
    ...rawRule,
    id: typeof rawRule.id === 'string' && rawRule.id.trim() ? rawRule.id.trim() : crypto.randomUUID(),
  };
  /** DNR 通道自动托管数字 ID 后的规则。 */
  const ruleWithDnrId: Rule = isDnrRule(ruleWithId)
    ? ensureUniqueMcpDnrRuleId(ruleWithId, existingGroups)
    : ruleWithId;
  /** 清理空白与无效残留字段后的规范规则。 */
  const normalized = normalizeRuleDraft(ruleWithDnrId);
  /** 统一语义与变体字段严格校验结果。 */
  const issue = validateRuleDraft(normalized);
  return { rule: normalized, issue };
}

/**
 * 不可变地新建或更新单个规则分组元信息。
 * @param groups 当前规则分组列表
 * @param input 分组名称、可选 ID 与启用态
 * @param nowIso 本次操作时间戳（ISO 8601）
 * @returns 更新后的分组列表、受影响分组 ID 及是否为新建
 */
export function upsertGroupInList(
  groups: readonly RuleGroup[],
  input: McpUpsertGroupInput,
  nowIso: string = new Date().toISOString(),
): { nextGroups: RuleGroup[]; groupId: string; created: boolean } {
  /** 清理首尾空白后的分组名称。 */
  const name = input.name.trim();
  /** 规范化后的目标分组 ID。 */
  const targetId = input.id?.trim();
  if (targetId) {
    /** 已有同名 ID 分组的下标。 */
    const existingIndex = groups.findIndex((group) => group.id === targetId);
    if (existingIndex >= 0) {
      /** 更新目标分组元信息后的新列表。 */
      const nextGroups = groups.map((group) =>
        group.id === targetId
          ? {
              ...group,
              name,
              enabled: input.enabled ?? group.enabled,
              updatedAt: nowIso,
            }
          : group,
      );
      return { nextGroups, groupId: targetId, created: false };
    }
  }

  /** 新建分组的唯一 ID。 */
  const createdId = targetId || crypto.randomUUID();
  /** 新建的空分组对象。 */
  const newGroup: RuleGroup = {
    id: createdId,
    name,
    enabled: input.enabled ?? true,
    updatedAt: nowIso,
    rules: [],
  };
  return {
    nextGroups: [...groups, newGroup],
    groupId: createdId,
    created: true,
  };
}

/**
 * 不可变地删除指定规则分组。
 * @param groups 当前规则分组列表
 * @param groupId 待删除的分组 ID
 * @returns 删除后的新分组列表及被删分组（不存在时 `deletedGroup` 为 `null`）
 */
export function deleteGroupFromList(
  groups: readonly RuleGroup[],
  groupId: string,
): { nextGroups: RuleGroup[]; deletedGroup: RuleGroup | null } {
  /** 命中的目标分组。 */
  const deletedGroup = groups.find((group) => group.id === groupId) ?? null;
  if (!deletedGroup) {
    return { nextGroups: [...groups], deletedGroup: null };
  }
  return {
    nextGroups: groups.filter((group) => group.id !== groupId),
    deletedGroup,
  };
}

/**
 * 不可变地将规则插入或更新到指定分组（若跨分组移动则自动从原分组移除）。
 * @param groups 当前规则分组列表
 * @param rule 已通过校验的业务规则
 * @param targetGroupId 目标分组 ID（缺省时：更新沿用原分组，新建落入首个分组或新建默认分组）
 * @param defaultGroupName 无任何分组时自动创建的默认分组名
 * @param nowIso 本次操作时间戳（ISO 8601）
 * @returns 更新后的分组列表、最终归属分组 ID 与动作类型；当显式指定了不存在的 `targetGroupId` 时返回 `null`
 */
export function upsertRuleInGroups(
  groups: readonly RuleGroup[],
  rule: Rule,
  targetGroupId?: string,
  defaultGroupName = 'Default Group',
  nowIso: string = new Date().toISOString(),
): { nextGroups: RuleGroup[]; groupId: string; created: boolean } | null {
  /** 当前已存在的同 ID 规则及其原分组。 */
  const existing = findRuleWithGroup(groups, rule.id);
  /** 清理后的显式目标分组 ID。 */
  const explicitGroupId = targetGroupId?.trim();

  if (explicitGroupId) {
    /** 显式目标分组是否存在。 */
    const targetExists = groups.some((group) => group.id === explicitGroupId);
    if (!targetExists) {
      return null;
    }
  }

  /** 最终决定落入的目标分组 ID。 */
  let resolvedGroupId = explicitGroupId ?? existing?.group.id ?? groups[0]?.id;
  /** 操作基准分组列表（若原列表为空则先补建默认分组）。 */
  let workingGroups: RuleGroup[] = [...groups];

  if (!resolvedGroupId) {
    /** 自动创建的默认分组。 */
    const fallbackGroup: RuleGroup = {
      id: crypto.randomUUID(),
      name: defaultGroupName,
      enabled: true,
      updatedAt: nowIso,
      rules: [],
    };
    workingGroups = [fallbackGroup];
    resolvedGroupId = fallbackGroup.id;
  }

  /** 是否属于跨分组迁移。 */
  const movedAcrossGroups = Boolean(existing && existing.group.id !== resolvedGroupId);

  /** 应用规则更新或插入后的新分组列表。 */
  const nextGroups = workingGroups.map((group) => {
    if (group.id === resolvedGroupId) {
      /** 目标分组中是否已存在同 ID 规则。 */
      const alreadyInTarget = group.rules.some((item) => item.id === rule.id);
      /** 更新或追加后的目标分组规则列表。 */
      const nextRules = alreadyInTarget
        ? group.rules.map((item) => (item.id === rule.id ? rule : item))
        : [...group.rules, rule];
      return { ...group, updatedAt: nowIso, rules: nextRules };
    }
    if (movedAcrossGroups && existing && group.id === existing.group.id) {
      return {
        ...group,
        updatedAt: nowIso,
        rules: group.rules.filter((item) => item.id !== rule.id),
      };
    }
    return group;
  });

  return {
    nextGroups,
    groupId: resolvedGroupId,
    created: !existing,
  };
}

/**
 * 不可变地设置指定规则的启用状态。
 * @param groups 当前规则分组列表
 * @param ruleId 目标规则 ID
 * @param enabled 目标启用状态
 * @param nowIso 本次操作时间戳（ISO 8601）
 * @returns 更新后的分组列表与受影响分组 ID；规则不存在时返回 `null`
 */
export function setRuleEnabledInGroups(
  groups: readonly RuleGroup[],
  ruleId: string,
  enabled: boolean,
  nowIso: string = new Date().toISOString(),
): { nextGroups: RuleGroup[]; groupId: string; rule: Rule } | null {
  /** 目标规则及其所属分组。 */
  const existing = findRuleWithGroup(groups, ruleId);
  if (!existing) {
    return null;
  }
  /** 更新启用状态后的规则副本。 */
  const updatedRule: Rule = { ...existing.rule, enabled };
  /** 更新后的分组列表。 */
  const nextGroups = groups.map((group) =>
    group.id === existing.group.id
      ? {
          ...group,
          updatedAt: nowIso,
          rules: group.rules.map((item) => (item.id === ruleId ? updatedRule : item)),
        }
      : group,
  );
  return { nextGroups, groupId: existing.group.id, rule: updatedRule };
}

/**
 * 不可变地删除指定规则。
 * @param groups 当前规则分组列表
 * @param ruleId 待删除规则 ID
 * @param nowIso 本次操作时间戳（ISO 8601）
 * @returns 更新后的分组列表、原所属分组 ID 与被删除规则；不存在时返回 `null`
 */
export function deleteRuleFromGroups(
  groups: readonly RuleGroup[],
  ruleId: string,
  nowIso: string = new Date().toISOString(),
): { nextGroups: RuleGroup[]; groupId: string; deletedRule: Rule } | null {
  /** 待删除规则及其原所属分组。 */
  const existing = findRuleWithGroup(groups, ruleId);
  if (!existing) {
    return null;
  }
  /** 移除目标规则后的分组列表。 */
  const nextGroups = groups.map((group) =>
    group.id === existing.group.id
      ? {
          ...group,
          updatedAt: nowIso,
          rules: group.rules.filter((item) => item.id !== ruleId),
        }
      : group,
  );
  return { nextGroups, groupId: existing.group.id, deletedRule: existing.rule };
}
