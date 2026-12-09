import type { TFunction } from 'i18next';
import { allocateNextDnrRuleId, validateDnrRuleIdUniqueness } from '@req-freedom/core';
import type {
  BaseRule,
  DnrRule,
  PagePatchRule,
  Rule,
  RuleGroup,
} from '@req-freedom/shared';
import {
  DNR_MAX_INT32,
  DNR_MIN_RULE_ID,
  DnrRuleActionType,
  MatchType,
  PagePatchTarget,
  RuleExecutionChannel,
  isDnrRule,
} from '@req-freedom/shared';
import type { RuleTemplate } from '@/lib/templates';

/**
 * 创建一个空的规则分组。
 *
 * 分组名是写入 storage 的用户数据，缺省名称在创建瞬间用当前语言翻译后落库（快照），
 * 不随后续切换界面语言联动改变。
 * @param t 当前语言下的翻译函数
 * @param name 分组名称，缺省使用当前语言下的默认名
 * @returns 预填充好的新分组
 */
export function createRuleGroup(t: TFunction, name?: string): RuleGroup {
  /** 新分组的创建时间，同时作为首次更新时间。 */
  const createdAt = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    name: name ?? t('group.defaultName'),
    enabled: true,
    updatedAt: createdAt,
    rules: [],
  };
}

/**
 * 确保 DNR 规则的内部数字 `dnr.id` 合法且在全部分组（排除同业务 UUID 自身）中全局唯一。
 *
 * 规则 ID 已从 UI 彻底隐藏并完全交由程序托管：若当前 `dnr.id` 合法且未与其他规则冲突则原样返回；
 * 否则自动调用 `allocateNextDnrRuleId(groups)` 分配新唯一 ID，避免用户被不可见的重号阻塞。
 * @param rule 待检查的 DNR 业务规则
 * @param groups 当前全部规则分组
 * @returns 保证 `dnr.id` 合法且全局唯一的 DNR 规则（无冲突时返回原引用）
 */
export function ensureUniqueDnrRuleId(rule: DnrRule, groups: readonly RuleGroup[]): DnrRule {
  /** 当前规则持有的内部 DNR 数字 ID。 */
  const currentId = rule.dnr.id;
  /** 当前 ID 是否满足 Chrome `1..2147483647` 整数范围约束。 */
  const isValidId =
    Number.isInteger(currentId) &&
    currentId >= DNR_MIN_RULE_ID &&
    currentId <= DNR_MAX_INT32;
  if (isValidId) {
    /** 排除同业务 UUID 自身后的全局唯一性检查结果。 */
    const { conflicts } = validateDnrRuleIdUniqueness(groups, rule, { mode: 'global' });
    /** 仅关注当前规则自身是否参与冲突，避免被其他历史重号规则误触发重分配。 */
    const hasSelfConflict = conflicts.some((conflict) => conflict.ruleIds.includes(rule.id));
    if (!hasSelfConflict) {
      return rule;
    }
  }
  return {
    ...rule,
    dnr: {
      ...rule.dnr,
      id: allocateNextDnrRuleId(groups),
    },
  };
}

/**
 * 创建一条默认网络层（DNR）规则草稿，自动分配全局唯一的 `dnr.id`（默认从 `1000` 起）。
 * @param groups 当前全部规则分组，用于避开已占用的 `dnr.id`
 * @param base 可选的公共元信息覆盖（`id` / `name` / `enabled`）
 * @returns 默认拦截动作、空条件的原生 `DnrRule`
 */
export function createDefaultDnrRule(
  groups: readonly RuleGroup[],
  base?: Partial<BaseRule>,
): DnrRule {
  return {
    id: base?.id ?? crypto.randomUUID(),
    name: base?.name ?? '',
    enabled: base?.enabled ?? true,
    channel: RuleExecutionChannel.Dnr,
    dnr: {
      id: allocateNextDnrRuleId(groups),
      action: { type: DnrRuleActionType.Block },
      condition: {},
    },
  };
}

/**
 * 创建一条默认请求级页面补丁（PagePatch）规则草稿。
 * @param base 可选的公共元信息覆盖（`id` / `name` / `enabled`）
 * @returns 默认 v6 `PagePatchRule` 草稿
 */
export function createDefaultPagePatchRule(base?: Partial<BaseRule>): PagePatchRule {
  return {
    id: base?.id ?? crypto.randomUUID(),
    name: base?.name ?? '',
    enabled: base?.enabled ?? true,
    channel: RuleExecutionChannel.PagePatch,
    pagePatch: {
      target: PagePatchTarget.Request,
      condition: {
        matchType: MatchType.Contains,
        pattern: 'example.com/api',
      },
      actions: [],
    },
  };
}

/**
 * 按指定执行通道创建一条带默认名称的规则草稿。
 * @param t 当前语言下的翻译函数
 * @param groups 当前全部规则分组（用于为 DNR 规则分配全局唯一 `dnr.id`）
 * @param channel 初始执行通道，默认 `Dnr`
 * @returns 可直接在编辑器中完善的新规则
 */
export function createSampleRule(
  t: TFunction,
  groups: readonly RuleGroup[] = [],
  channel: RuleExecutionChannel = RuleExecutionChannel.Dnr,
): Rule {
  /** 公共默认元信息（规则名在创建瞬间按当前语言快照）。 */
  const base: Partial<BaseRule> = { name: t('rule.defaultName'), enabled: true };
  return channel === RuleExecutionChannel.PagePatch
    ? createDefaultPagePatchRule(base)
    : createDefaultDnrRule(groups, base);
}

/**
 * 复制一条已有规则：深拷贝规则内容，换新 UUID `id` 并在名称上标记副本；
 * 若为 `DnrRule`，同时分配新的全局唯一 `dnr.id`（即使未传 `groups` 也保证不与源规则撞号）。
 * @param t 当前语言下的翻译函数
 * @param rule 被复制的原规则
 * @param groups 当前全部规则分组，用于避开已占用的 `dnr.id`
 * @returns 内容一致但标识不冲突的新规则副本
 */
export function duplicateRule(
  t: TFunction,
  rule: Rule,
  groups: readonly RuleGroup[] = [],
): Rule {
  /** 深拷贝后的源规则快照。 */
  const cloned = structuredClone(rule);
  /** 副本的业务 UUID。 */
  const id = crypto.randomUUID();
  /** 副本的本地化名称快照。 */
  const name = t('rule.copiedName', { name: rule.name });

  if (isDnrRule(cloned)) {
    /** 将源规则并入临时分组视图，确保未传 `groups` 时也不会与源规则 `dnr.id` 撞号。 */
    const groupsWithSource: readonly RuleGroup[] = [
      ...groups,
      { id: '', name: '', enabled: false, updatedAt: '', rules: [cloned] },
    ];
    return {
      ...cloned,
      id,
      name,
      dnr: {
        ...cloned.dnr,
        id: allocateNextDnrRuleId(groupsWithSource),
      },
    };
  }

  return { ...cloned, id, name };
}

/**
 * 从常用规则模板实例化一条可落库的规则。
 *
 * 模板 `rule` 不含运行时 `id`、`name`（DNR 模板亦不含 `dnr.id`），
 * 实例化时补齐 UUID、当前语言翻译后的名称以及全局唯一 `dnr.id`。
 * @param t 当前语言下的翻译函数
 * @param template 常用规则模板
 * @param groups 当前全部规则分组，用于为 DNR 模板分配全局唯一 `dnr.id`
 * @returns 可直接交编辑器微调或落库的规则草稿
 */
export function instantiateRuleTemplate(
  t: TFunction,
  template: RuleTemplate,
  groups: readonly RuleGroup[] = [],
): Rule {
  /** 新规则的业务 UUID。 */
  const id = crypto.randomUUID();
  /** 翻译后的规则名称快照。 */
  const name = t(template.nameKey);

  if (template.rule.channel === RuleExecutionChannel.Dnr) {
    return {
      id,
      name,
      enabled: template.rule.enabled,
      channel: RuleExecutionChannel.Dnr,
      dnr: {
        id: allocateNextDnrRuleId(groups),
        ...structuredClone(template.rule.dnr),
      },
    };
  }

  return {
    ...structuredClone(template.rule),
    id,
    name,
  };
}
