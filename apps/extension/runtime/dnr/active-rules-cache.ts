import type { CompiledDnrEntry } from '@req-freedom/core';

/**
 * Service Worker 内缓存的 DNR 通道生效规则快照。
 *
 * 存在的唯一理由是让逐请求匹配保持同步：`webRequest` 观测每个请求，若每次都
 * `await getGroups()`，会把异步等待引回记录路径。
 *
 * 条目以**实际注册成功**（或提交窗口期乐观预测）的 `CompiledDnrEntry` 为准：
 * 1 条 `DnrRule` 严格对应 1 条原生 Chrome DNR 规则与 1 个动作，被浏览器拒绝或因重号隔离的
 * 规则不会出现在这里，避免误报命中。
 */
export interface ActiveDnrRuleSnapshot {
  /** 当前已注册到 `dynamic` 与 `session` 规则集的编译条目列表。 */
  entries: CompiledDnrEntry[];
}

/** 当前快照；DNR 规则每次同步后由 background 覆盖。 */
let snapshot: ActiveDnrRuleSnapshot = {
  entries: [],
};

/**
 * 覆盖 DNR 通道生效规则快照。
 * @param next 最新快照
 */
export function setActiveDnrRules(next: ActiveDnrRuleSnapshot): void {
  snapshot = next;
}

/**
 * 同步读取 DNR 通道生效规则快照。
 * @returns 当前快照
 */
export function getActiveDnrRules(): ActiveDnrRuleSnapshot {
  return snapshot;
}
