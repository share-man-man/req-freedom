import { ALL_URLS_PATTERN, MatchType, RuleExecutionChannel } from '@req-freedom/shared';
import type {
  DnrRule,
  HttpMethod,
  PagePatchAction,
  PagePatchActionType,
  PagePatchRule,
  Rule,
  RuleGroup,
  ScopeContext,
} from '@req-freedom/shared';
import { matchRequestBody, matchScope, matchUrl } from './matcher';

/**
 * 识别页面补丁通道中不限制 URL 的通配规则，方法与高级条件仍独立参与匹配。
 * @param rule 页面补丁规则的 URL 匹配配置
 * @returns 是否匹配全部 URL
 */
export function isAllUrlsRule(rule: Pick<PagePatchRule, 'matchType' | 'pattern'>): boolean {
  return rule.matchType === MatchType.Wildcard && rule.pattern === ALL_URLS_PATTERN;
}

/**
 * 将分组扁平化为「当前生效」的规则列表。
 *
 * 仅保留启用分组（`group.enabled`）下的启用规则（`rule.enabled`），并保持分组顺序与组内顺序。
 * 全局开关（是否整体停用）由调用方在此之外单独判断。
 * @param groups 全部规则分组
 * @returns 扁平化后的生效规则列表
 */
export function collectActiveRules(groups: readonly RuleGroup[]): Rule[] {
  return groups
    .filter((group) => group.enabled)
    .flatMap((group) => group.rules.filter((rule) => rule.enabled));
}

/**
 * 找出命中给定 URL 与 HTTP 方法的所有已启用页面补丁规则。
 * @param url 完整请求 URL
 * @param method 请求方法
 * @param rules 候选页面补丁规则列表
 * @returns 命中的页面补丁规则列表（保持原有顺序）
 */
export function findMatchedRules(
  url: string,
  method: string,
  rules: readonly PagePatchRule[],
): PagePatchRule[] {
  /** 规范化后的大写请求方法。 */
  const normalizedMethod = method.toUpperCase() as HttpMethod;
  return rules.filter(
    (rule) =>
      rule.enabled &&
      matchUrl(url, rule.matchType, rule.pattern) &&
      (rule.methods.length === 0 || rule.methods.includes(normalizedMethod)),
  );
}

/**
 * 判断页面补丁规则列表中是否存在带请求体匹配条件的规则。
 *
 * 读取请求体（clone / 解码）有成本，调用方据此决定是否需要为二次过滤读取请求体。
 * @param rules 候选页面补丁规则列表（一般是 `findMatchedRules` 的结果）
 * @returns 有任意规则配置了请求体匹配条件时返回 true
 */
export function rulesNeedBody(rules: readonly PagePatchRule[]): boolean {
  return rules.some((rule) => rule.bodyMatch !== undefined);
}

/**
 * 按请求体匹配条件对页面补丁规则做二次过滤。
 *
 * 未配置请求体条件的规则一律保留；配置了条件的规则需请求体命中才保留。
 * @param rules URL + 方法已命中的候选页面补丁规则列表
 * @param body 请求体文本（无法读取时传空串）
 * @returns 请求体条件也命中的规则列表（保持原有顺序）
 */
export function filterRulesByBody(
  rules: readonly PagePatchRule[],
  body: string,
): PagePatchRule[] {
  return rules.filter(
    (rule) => rule.bodyMatch === undefined || matchRequestBody(rule.bodyMatch, body),
  );
}

/**
 * 从页面补丁规则列表中挑出第一条指定类型的动作（用于 Mock / 延迟这类“单条生效”的场景）。
 * @param rules 候选页面补丁规则列表
 * @param type 目标页面补丁动作类型
 * @returns 命中的动作，未命中返回 `undefined`
 */
export function pickActionByType<T extends PagePatchActionType>(
  rules: readonly PagePatchRule[],
  type: T,
): Extract<PagePatchAction, { type: T }> | undefined {
  return rules
    .flatMap((rule) => rule.actions)
    .find((action): action is Extract<PagePatchAction, { type: T }> => action.type === type);
}

/**
 * 从页面补丁规则列表中挑出全部指定类型的动作（用于可叠加生效的场景，如脚本注入）。
 * @param rules 候选页面补丁规则列表
 * @param type 目标页面补丁动作类型
 * @returns 命中的同类型动作列表（保持原有顺序）
 */
export function filterActionsByType<T extends PagePatchActionType>(
  rules: readonly PagePatchRule[],
  type: T,
): Extract<PagePatchAction, { type: T }>[] {
  return rules
    .flatMap((rule) => rule.actions)
    .filter((action): action is Extract<PagePatchAction, { type: T }> => action.type === type);
}

/**
 * 按执行通道筛选规则并自动收窄 TypeScript 返回类型。
 * @param rules 候选规则列表
 * @param channel 目标执行通道
 * @returns 属于该通道的规则列表
 */
export function filterRulesByChannel(
  rules: readonly Rule[],
  channel: RuleExecutionChannel.Dnr,
): DnrRule[];
export function filterRulesByChannel(
  rules: readonly Rule[],
  channel: RuleExecutionChannel.PagePatch,
): PagePatchRule[];
export function filterRulesByChannel(rules: readonly Rule[], channel: RuleExecutionChannel): Rule[];
export function filterRulesByChannel(
  rules: readonly Rule[],
  channel: RuleExecutionChannel,
): Rule[] {
  return rules.filter((rule) => rule.channel === channel);
}

/**
 * 按作用域对页面补丁规则做过滤（供内容脚本按自身标签上下文收敛规则）。
 * @param rules 候选页面补丁规则列表
 * @param context 当前标签的运行时上下文
 * @returns 作用域命中当前上下文的规则列表（保持原有顺序）
 */
export function filterRulesByScope(
  rules: readonly PagePatchRule[],
  context: ScopeContext,
): PagePatchRule[] {
  return rules.filter((rule) => matchScope(rule.scope, context));
}
