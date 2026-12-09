import type {
  DnrNativeRule,
  DnrRule,
  DnrRuleActionType,
  DnrRuleWarning,
} from '@req-freedom/shared';
import { DnrRuleTarget, DnrRuleWarningCode } from '@req-freedom/shared';
import { cloneDnrNativeRule } from './normalize';

/** 单条业务 DNR 规则编译出的目标条目（1 业务规则严格对应 1 条 Chrome DNR 规则）。 */
export interface CompiledDnrEntry {
  /** 源业务规则 UUID。 */
  ruleId: string;
  /** 源业务规则名称（用于日志与错误提示）。 */
  ruleName: string;
  /** 源规则的 DNR 原生动作类型。 */
  actionType: DnrRuleActionType;
  /** 规则归属的目标规则集（`dynamic` 或 `session`）。 */
  target: DnrRuleTarget;
  /** 纯 JSON 可序列化、与 `chrome.declarativeNetRequest.Rule` 1:1 对应的规则对象。 */
  dnrRule: DnrNativeRule;
}

/** 同目标规则集（或全局校验）下发现的 `dnr.id` 重复冲突记录。 */
export interface DnrRuleIdConflict {
  /** 发生重复的 DNR 数字规则 ID。 */
  dnrId: number;
  /** 冲突发生的目标规则集；全局跨池模式下取首个冲突规则的目标或 `'global'`。 */
  target: DnrRuleTarget | 'global';
  /** 共享该 `dnr.id` 的全部业务规则 ID（按出现顺序，首条在编译时保留，其余记为冲突跳过）。 */
  ruleIds: string[];
  /** 除首条外需要隔离上报的重复业务规则 ID。 */
  duplicateRuleIds: string[];
}

/** 批量编译 DNR 规则集的分流结果。 */
export interface CompiledDnrRuleSets {
  /** 提交给 `updateDynamicRules` 的条目列表。 */
  dynamic: CompiledDnrEntry[];
  /** 提交给 `updateSessionRules` 的条目列表。 */
  session: CompiledDnrEntry[];
  /** 同规则集内 `dnr.id` 重复的冲突列表（重复的后续条目已从 `dynamic`/`session` 隔离，避免整批失败）。 */
  conflicts: DnrRuleIdConflict[];
  /** 跨 `dynamic` 与 `session` 规则集共享同一 `dnr.id` 的非阻塞警告（兼容手工导入 JSON）。 */
  crossTargetWarnings: DnrRuleWarning[];
}

/**
 * 判定一条 DNR 原生规则应提交到 `dynamic` 还是 `session` 规则集。
 *
 * Chrome 仅允许 session 规则携带 `tabIds` / `excludedTabIds`；空 `excludedTabIds: []`
 * 等价于不排除任何标签，归一化省略后仍留在 `dynamic` 规则集，避免无谓挤占 session 配额。
 * @param dnr DNR 原生规则
 * @returns 目标规则集枚举值
 */
export function getDnrRuleTarget(dnr: DnrNativeRule): DnrRuleTarget {
  /** 标签页正向与反向条件。 */
  const { tabIds, excludedTabIds } = dnr.condition;
  /** 是否存在有效的标签页过滤条件。 */
  const hasTabCondition =
    (tabIds !== undefined && tabIds.length > 0) ||
    (excludedTabIds !== undefined && excludedTabIds.length > 0);
  return hasTabCondition ? DnrRuleTarget.Session : DnrRuleTarget.Dynamic;
}

/**
 * 将单条业务 `DnrRule` 编译为纯原生 `CompiledDnrEntry`（不再执行动态变量替换，保持所见即所得）。
 * @param rule 业务 DNR 规则
 * @returns 可直接传给扩展 `updateDynamicRules` / `updateSessionRules` 的编译条目
 */
export function compileDnrRule(rule: DnrRule): CompiledDnrEntry {
  /** 归一化后的纯净 DNR 原生规则副本（保留 `excludedResourceTypes: []` 与 `transform` 中的 `""`）。 */
  const dnrRule = cloneDnrNativeRule(rule.dnr, true);
  /** 该规则对应的目标规则集。 */
  const target = getDnrRuleTarget(dnrRule);
  return {
    ruleId: rule.id,
    ruleName: rule.name,
    actionType: dnrRule.action.type,
    target,
    dnrRule,
  };
}

/**
 * 批量编译 DNR 规则并分流到 `dynamic` 与 `session` 规则集。
 *
 * - **同规则集重号**：保留首次出现的规则，将后续同 ID 规则隔离进 `conflicts`，防止 Chrome 原子拒绝整批；
 * - **跨规则集重号**：Chrome 允许 `dynamic` 与 `session` 独立命名空间存在同 ID，两者均保留并输出 `crossTargetWarnings`。
 * @param rules 待编译的生效 DNR 业务规则列表
 * @returns 分流后的动态/会话条目、同池冲突与跨池警告
 */
export function compileDnrRuleSets(rules: readonly DnrRule[]): CompiledDnrRuleSets {
  /** 动态规则集待提交条目。 */
  const dynamic: CompiledDnrEntry[] = [];
  /** 会话规则集待提交条目。 */
  const session: CompiledDnrEntry[] = [];
  /** 动态规则集已登记的 `dnr.id -> ruleIds[]`。 */
  const dynamicRuleIdsByDnrId = new Map<number, string[]>();
  /** 会话规则集已登记的 `dnr.id -> ruleIds[]`。 */
  const sessionRuleIdsByDnrId = new Map<number, string[]>();

  // 关键步骤：逐条编译、分流并隔离同规则集内的重复 dnr.id
  for (const rule of rules) {
    /** 当前规则的编译条目。 */
    const entry = compileDnrRule(rule);
    /** 目标规则集对应的 ID 登记表。 */
    const registry =
      entry.target === DnrRuleTarget.Session ? sessionRuleIdsByDnrId : dynamicRuleIdsByDnrId;
    /** 该 `dnr.id` 在同规则集内已出现的业务规则列表。 */
    const existing = registry.get(entry.dnrRule.id);
    if (existing) {
      existing.push(entry.ruleId);
      continue;
    }
    registry.set(entry.dnrRule.id, [entry.ruleId]);
    if (entry.target === DnrRuleTarget.Session) {
      session.push(entry);
    } else {
      dynamic.push(entry);
    }
  }

  /** 同规则集内的重号冲突列表。 */
  const conflicts: DnrRuleIdConflict[] = [];
  for (const [target, registry] of [
    [DnrRuleTarget.Dynamic, dynamicRuleIdsByDnrId],
    [DnrRuleTarget.Session, sessionRuleIdsByDnrId],
  ] as const) {
    for (const [dnrId, ruleIds] of registry) {
      if (ruleIds.length > 1) {
        conflicts.push({
          dnrId,
          target,
          ruleIds,
          duplicateRuleIds: ruleIds.slice(1),
        });
      }
    }
  }

  /** 跨 dynamic / session 规则集的重号非阻塞警告。 */
  const crossTargetWarnings: DnrRuleWarning[] = [];
  for (const [dnrId, dynamicIds] of dynamicRuleIdsByDnrId) {
    /** 同时出现在 session 规则集中的业务规则 ID 列表。 */
    const sessionIds = sessionRuleIdsByDnrId.get(dnrId);
    if (sessionIds) {
      crossTargetWarnings.push({
        field: 'dnr.id',
        code: DnrRuleWarningCode.CrossTargetDuplicateId,
        dnrId,
        ruleIds: [...dynamicIds, ...sessionIds],
      });
    }
  }

  return { dynamic, session, conflicts, crossTargetWarnings };
}
