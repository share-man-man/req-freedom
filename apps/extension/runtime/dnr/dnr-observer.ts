import { browser } from 'wxt/browser';
import type { RuleHit } from '@req-freedom/shared';
import {
  DNR_DEFAULT_PRIORITY,
  DnrResourceType,
  DnrRuleActionType,
  hasResponseHeaderCondition,
} from '@req-freedom/shared';
import {
  createAppliedHit,
  matchDnrCondition,
  type CompiledDnrEntry,
  type DnrMatchHeader,
} from '@req-freedom/core';
import { getActiveDnrRules, type ActiveDnrRuleSnapshot } from './active-rules-cache';

/** DNR 命中观测评估阶段：`request` 为 `onBeforeRequest`，`response` 为 `onHeadersReceived`。 */
export type DnrObservationPhase = 'request' | 'response';

/** 逐请求匹配所需的最小请求信息，便于把观测逻辑与浏览器类型解耦。 */
export interface ObservedRequest {
  /** 完整请求 URL。 */
  url: string;
  /** 请求方法。 */
  method: string;
  /** 发起请求的标签页；非标签页请求为 -1（首期命中日志仅记录 `tabId >= 0`）。 */
  tabId: number;
  /** `webRequest` 报告的资源类型；缺失时跳过资源类型判定，未知值归入 `other`。 */
  type?: string;
  /** 发起请求的 origin / URL；缺失或 `'null'` 表示无发起方 / 不透明源。 */
  initiator?: string;
  /** 关联顶层文档的 URL；由调用方显式传入（测试或外部缓存覆盖）。 */
  topUrl?: string | null;
  /** 服务端返回的响应头列表（仅 `onHeadersReceived` 阶段提供）。 */
  responseHeaders?: readonly DnrMatchHeader[];
}

/** 合法的 15 种 DNR 原生资源类型集合，用于将 `webRequest.ResourceType` 安全收敛。 */
const VALID_DNR_RESOURCE_TYPES = new Set<string>(Object.values(DnrResourceType));

/**
 * 同 `priority` 下非 `modifyHeaders` 路由动作的 Chrome DNR 决胜权重（数值越大越优先）。
 *
 * 对齐 Chrome 官方规范：`allow` > `allowAllRequests` > `block` > `upgradeScheme` > `redirect`。
 */
const ROUTING_ACTION_PRECEDENCE: Record<
  Exclude<DnrRuleActionType, DnrRuleActionType.ModifyHeaders>,
  number
> = {
  [DnrRuleActionType.Allow]: 5,
  [DnrRuleActionType.AllowAllRequests]: 4,
  [DnrRuleActionType.Block]: 3,
  [DnrRuleActionType.UpgradeScheme]: 2,
  [DnrRuleActionType.Redirect]: 1,
};

/** 顶层文档请求的资源类型。 */
const MAIN_FRAME_TYPE = DnrResourceType.MainFrame;

/** 各标签页最近一次顶层导航的 `requestId`，用于识别同一次导航的重定向跳。 */
const lastTopLevelRequestIdByTab = new Map<number, string>();

/** 各标签页最近一次 `main_frame` 的请求 URL，用于近似 `topDomains` / `excludedTopDomains` 条件。 */
const topUrlByTab = new Map<number, string>();

/** 命中观测所需的回调，由 background 注入以更新存储与图标。 */
export interface RuleHitObserverHandlers {
  /** 新的顶层导航开始，需重置该标签页的命中日志。 */
  onNavigationReset: (tabId: number) => void;
  /** 本次请求预测出了命中。 */
  onRuleHits: (tabId: number, hits: RuleHit[]) => void;
}

/** 当前回调；`initRuleHitObserver` 注入前为空实现，便于监听器持有稳定引用。 */
let handlers: RuleHitObserverHandlers = {
  onNavigationReset: () => undefined,
  onRuleHits: () => undefined,
};

/** 子资源 `onBeforeRequest` 监听当前是否已注册。 */
let subResourceListenerRegistered = false;

/** 响应头阶段 `onHeadersReceived` 监听当前是否已注册（仅在存在响应头条件规则时按需挂载）。 */
let responseHeadersListenerRegistered = false;

/**
 * 将 `webRequest` 资源类型归一化为 `DnrResourceType`。
 * @param rawType `webRequest` 提供的原始资源类型
 * @returns 对应的 `DnrResourceType`；未提供时返回 `undefined`
 */
function normalizeObservedResourceType(rawType: string | undefined): DnrResourceType | undefined {
  if (rawType === undefined) {
    return undefined;
  }
  return VALID_DNR_RESOURCE_TYPES.has(rawType)
    ? (rawType as DnrResourceType)
    : DnrResourceType.Other;
}

/**
 * 将 `webRequest.initiator` 规范化为 `matchDnrCondition` 约定的 `initiatorUrl`。
 *
 * Chrome 对不透明源传递字符串 `'null'`，地址栏直接导航时省略该字段；两者均映射为 `null`
 * （表示「确实没有发起方」，而非 `undefined` 的「跳过该条件」）。
 * @param initiator `webRequest` 提供的原始发起方字符串
 * @returns 合法发起方 URL 或 `null`
 */
function normalizeInitiatorUrl(initiator: string | undefined): string | null {
  if (!initiator || initiator === 'null') {
    return null;
  }
  return initiator;
}

/**
 * 读取一条编译条目的有效优先级（省略时按 Chrome 规范取 `1`）。
 * @param entry DNR 编译条目
 * @returns 正整数优先级
 */
function getEffectivePriority(entry: CompiledDnrEntry): number {
  return entry.dnrRule.priority ?? DNR_DEFAULT_PRIORITY;
}

/**
 * 在同一评估阶段内按 Chrome DNR 统一优先级空间筛选最终生效的条目。
 *
 * - `dynamic` 与 `session` 共享同一优先级空间；
 * - 路由动作（`allow`/`allowAllRequests`/`block`/`upgradeScheme`/`redirect`）按
 *   `(priority DESC, actionPrecedence DESC)` 取单一赢家；
 * - 若赢家是 `allow` / `allowAllRequests`，仅**严格更高**优先级（`priority > winner.priority`）的
 *   `modifyHeaders` 规则会继续生效（`>=` 含相等时即被抑制）；
 * - 若赢家是 `block` / `upgradeScheme` / `redirect`，`modifyHeaders` 不在本次请求上生效。
 * @param matched 命中的所有候选编译条目
 * @returns 预测会实际生效的条目列表
 */
function selectWinningEntries(matched: readonly CompiledDnrEntry[]): CompiledDnrEntry[] {
  if (matched.length <= 1) {
    return [...matched];
  }
  /** 命中的非 `modifyHeaders` 路由动作条目。 */
  const routingEntries = matched.filter(
    (entry) => entry.actionType !== DnrRuleActionType.ModifyHeaders,
  );
  /** 命中的 `modifyHeaders` 条目。 */
  const headerEntries = matched.filter(
    (entry) => entry.actionType === DnrRuleActionType.ModifyHeaders,
  );
  if (routingEntries.length === 0) {
    return headerEntries;
  }
  /** 按优先级与动作决胜序排序后的路由动作赢家。 */
  const winner = [...routingEntries].sort((left, right) => {
    /** 优先级差值（大者优先）。 */
    const priorityDiff = getEffectivePriority(right) - getEffectivePriority(left);
    if (priorityDiff !== 0) {
      return priorityDiff;
    }
    /** 左侧路由动作的决胜权重。 */
    const leftScore =
      ROUTING_ACTION_PRECEDENCE[
        left.actionType as Exclude<DnrRuleActionType, DnrRuleActionType.ModifyHeaders>
      ];
    /** 右侧路由动作的决胜权重。 */
    const rightScore =
      ROUTING_ACTION_PRECEDENCE[
        right.actionType as Exclude<DnrRuleActionType, DnrRuleActionType.ModifyHeaders>
      ];
    return rightScore - leftScore;
  })[0];
  if (!winner) {
    return headerEntries;
  }
  if (
    winner.actionType === DnrRuleActionType.Allow ||
    winner.actionType === DnrRuleActionType.AllowAllRequests
  ) {
    /** 放行规则的有效优先级；`modifyHeaders` 必须严格高于该值才能生效。 */
    const allowPriority = getEffectivePriority(winner);
    return [
      winner,
      ...headerEntries.filter((entry) => getEffectivePriority(entry) > allowPriority),
    ];
  }
  return [winner];
}

/**
 * 把一次被观测到的请求转换成预测的 DNR 命中记录。
 *
 * - 这是基于 `packages/core` `matchDnrCondition` 的预测而非浏览器事实回调；
 * - 仅评估当前已实际注册成功的 `snapshot.entries`；
 * - `phase = 'request'` 仅评估不含响应头条件的规则，`phase = 'response'` 仅评估含响应头条件的规则，避免重复计数；
 * - 首期命中日志保持仅记录 `tabId >= 0` 的标签页内请求（`tabId = -1` 规则本身正常下发至 Chrome `session` 池）。
 * @param request 被观测的请求
 * @param snapshot DNR 通道生效规则快照
 * @param at 记录时间戳（毫秒）
 * @param phase 评估阶段，默认 `'request'`
 * @returns 本次请求预测产生的命中记录
 */
export function toRuleHits(
  request: ObservedRequest,
  snapshot: ActiveDnrRuleSnapshot,
  at: number,
  phase: DnrObservationPhase = 'request',
): RuleHit[] {
  if (request.tabId < 0) {
    return [];
  }
  /** 归一化后的资源类型。 */
  const resourceType = normalizeObservedResourceType(request.type);
  /** 归一化后的发起方 URL（无发起方或不透明源为 `null`）。 */
  const initiatorUrl = normalizeInitiatorUrl(request.initiator);
  /** 是否为不透明发起方（如 sandboxed iframe，Chrome `webRequest` 传递 `'null'`；应按第三方处理）。 */
  const isOpaqueInitiator = request.initiator === 'null';
  /** 顶层文档 URL：优先使用显式入参，其次 `main_frame` 取自身 URL，否则读取标签页缓存。 */
  const topUrl =
    request.topUrl !== undefined
      ? request.topUrl
      : resourceType === DnrResourceType.MainFrame
        ? request.url
        : (topUrlByTab.get(request.tabId) ?? null);
  /** 属于当前评估阶段且命中全部 DNR 条件的条目列表。 */
  const matched = snapshot.entries.filter((entry) => {
    /** 当前规则是否属于响应头评估阶段（Chrome 128+）。 */
    const isResponseRule = hasResponseHeaderCondition(entry.dnrRule.condition);
    if (phase === 'response' ? !isResponseRule : isResponseRule) {
      return false;
    }
    return matchDnrCondition(entry.dnrRule.condition, {
      url: request.url,
      method: request.method,
      resourceType,
      initiatorUrl,
      ...(isOpaqueInitiator ? { isFirstParty: false } : {}),
      topUrl,
      tabId: request.tabId,
      ...(phase === 'response' ? { responseHeaders: request.responseHeaders ?? [] } : {}),
    });
  });

  return selectWinningEntries(matched).map((entry) =>
    createAppliedHit(entry.ruleId, entry.actionType, {
      url: request.url,
      method: request.method,
      at,
    }),
  );
}

/**
 * 记录一个被观测请求在指定阶段预测出的命中。
 * @param request 被观测的请求
 * @param phase 评估阶段
 */
function recordRequestHits(request: ObservedRequest, phase: DnrObservationPhase): void {
  /** 本次请求预测出的命中记录。 */
  const hits = toRuleHits(request, getActiveDnrRules(), Date.now(), phase);
  if (hits.length > 0) {
    handlers.onRuleHits(request.tabId, hits);
  }
}

/**
 * 处理顶层文档请求：先按需重置，再刷新标签页 `topUrl` 缓存并记录本次请求自身的命中。
 *
 * 重置与记录必须留在同一个回调里顺序执行，避免依赖多个 `webRequest` 监听器的派发顺序；
 * 主文档重定向时 `requestId` 保持不变，不重置上一跳刚记下的命中，但会更新 `topUrl` 缓存。
 * @param details 被观测的顶层文档请求
 * @returns 始终为 `undefined`（纯观测，不参与阻断）
 */
function onTopLevelRequest(details: ObservedRequest & { requestId: string }): undefined {
  if (details.tabId < 0) {
    return undefined;
  }
  if (lastTopLevelRequestIdByTab.get(details.tabId) !== details.requestId) {
    lastTopLevelRequestIdByTab.set(details.tabId, details.requestId);
    handlers.onNavigationReset(details.tabId);
  }
  topUrlByTab.set(details.tabId, details.url);
  recordRequestHits({ ...details, type: MAIN_FRAME_TYPE, topUrl: details.url }, 'request');
  return undefined;
}

/**
 * 处理子资源请求；顶层文档请求由常驻监听独占，避免重复计数。
 * @param details 被观测的请求
 * @returns 始终为 `undefined`
 */
function onSubResourceRequest(details: ObservedRequest & { type: string }): undefined {
  if (details.type === MAIN_FRAME_TYPE) {
    return undefined;
  }
  recordRequestHits(details, 'request');
  return undefined;
}

/**
 * 处理响应头到达事件（Chrome 128+ `responseHeaders` / `excludedResponseHeaders` 条件专用）。
 * @param details 被观测的响应头详情
 * @returns 始终为 `undefined`
 */
function onHeadersReceivedRequest(details: ObservedRequest & { type: string }): undefined {
  if (details.tabId < 0) {
    return undefined;
  }
  if (details.type === MAIN_FRAME_TYPE) {
    topUrlByTab.set(details.tabId, details.url);
  }
  recordRequestHits(details, 'response');
  return undefined;
}

/**
 * 注入回调并注册常驻的顶层文档监听。
 *
 * 该监听不能跟随子资源监听按需注册：没有启用的 DNR 规则时，导航重置与 `topUrl` 缓存会一并失效。
 * @param nextHandlers 命中与导航重置的处理函数
 */
export function initRuleHitObserver(nextHandlers: RuleHitObserverHandlers): void {
  handlers = nextHandlers;
  browser.webRequest.onBeforeRequest.addListener(onTopLevelRequest, {
    urls: ['<all_urls>'],
    types: [MAIN_FRAME_TYPE],
  });
}

/**
 * 丢弃某个标签页的导航跟踪与顶层 URL 缓存。
 * @param tabId 标签页 ID
 */
export function forgetTab(tabId: number): void {
  lastTopLevelRequestIdByTab.delete(tabId);
  topUrlByTab.delete(tabId);
}

/**
 * 按当前是否存在启用的请求阶段 DNR 规则，注册或注销子资源 `onBeforeRequest` 监听。
 * @param hasActiveRules 是否存在启用的请求阶段 DNR 规则
 */
export function syncSubResourceListener(hasActiveRules: boolean): void {
  if (hasActiveRules === subResourceListenerRegistered) {
    return;
  }
  if (hasActiveRules) {
    browser.webRequest.onBeforeRequest.addListener(onSubResourceRequest, {
      urls: ['<all_urls>'],
    });
  } else {
    browser.webRequest.onBeforeRequest.removeListener(onSubResourceRequest);
  }
  subResourceListenerRegistered = hasActiveRules;
}

/**
 * 按当前是否存在含 `responseHeaders` / `excludedResponseHeaders` 条件的启用规则，
 * 按需注册或注销 `webRequest.onHeadersReceived` 监听，避免无响应头规则时额外唤醒 SW。
 * @param hasResponseHeaderRules 是否存在含响应头条件的启用 DNR 规则
 */
export function syncResponseHeadersListener(hasResponseHeaderRules: boolean): void {
  if (hasResponseHeaderRules === responseHeadersListenerRegistered) {
    return;
  }
  if (hasResponseHeaderRules) {
    browser.webRequest.onHeadersReceived.addListener(
      onHeadersReceivedRequest,
      { urls: ['<all_urls>'] },
      ['responseHeaders'],
    );
  } else {
    browser.webRequest.onHeadersReceived.removeListener(onHeadersReceivedRequest);
  }
  responseHeadersListenerRegistered = hasResponseHeaderRules;
}
