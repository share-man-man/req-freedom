import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DnrNativeRule } from '@req-freedom/shared';

/** 被观测请求的完整字段，覆盖 `onBeforeRequest` 与 `onHeadersReceived`。 */
interface ObservedDetails {
  /** 完整请求 URL。 */
  url: string;
  /** 请求方法。 */
  method: string;
  /** 发起请求的标签页。 */
  tabId: number;
  /** 请求 ID；同一次导航的重定向跳保持不变。 */
  requestId: string;
  /** 资源类型。 */
  type: string;
  /** 发起请求的 origin。 */
  initiator?: string;
  /** 服务端返回的响应头列表。 */
  responseHeaders?: { name: string; value?: string }[];
}

/** 模拟 `webRequest` 事件注册项。 */
interface RegisteredListener {
  /** 监听器本体。 */
  listener: (details: never) => unknown;
  /** 过滤条件；省略 `types` 表示全部资源类型。 */
  filter: { urls: string[]; types?: string[] };
  /** 额外选项（如 `['responseHeaders']`）。 */
  extraInfoSpec?: string[];
}

/** 由 mock 与用例共享的 `webRequest` 假实现状态。 */
const webRequest = vi.hoisted(() => ({
  /** `onBeforeRequest` 监听器列表。 */
  beforeRequestListeners: [] as RegisteredListener[],
  /** `onHeadersReceived` 监听器列表。 */
  headersReceivedListeners: [] as RegisteredListener[],
}));

vi.mock('wxt/browser', () => ({
  browser: {
    webRequest: {
      onBeforeRequest: {
        addListener: (
          listener: (details: never) => unknown,
          filter: { urls: string[]; types?: string[] },
        ): void => {
          webRequest.beforeRequestListeners.push({ listener, filter });
        },
        removeListener: (listener: (details: never) => unknown): void => {
          /** 待注销监听器的索引。 */
          const index = webRequest.beforeRequestListeners.findIndex(
            (entry) => entry.listener === listener,
          );
          if (index >= 0) {
            webRequest.beforeRequestListeners.splice(index, 1);
          }
        },
      },
      onHeadersReceived: {
        addListener: (
          listener: (details: never) => unknown,
          filter: { urls: string[]; types?: string[] },
          extraInfoSpec?: string[],
        ): void => {
          webRequest.headersReceivedListeners.push({ listener, filter, extraInfoSpec });
        },
        removeListener: (listener: (details: never) => unknown): void => {
          /** 待注销监听器的索引。 */
          const index = webRequest.headersReceivedListeners.findIndex(
            (entry) => entry.listener === listener,
          );
          if (index >= 0) {
            webRequest.headersReceivedListeners.splice(index, 1);
          }
        },
      },
    },
  },
}));

import {
  DnrDomainType,
  DnrRequestMethod,
  DnrResourceType,
  DnrRuleActionType,
  DnrRuleTarget,
  HeaderOperation,
  RuleHitOutcome,
} from '@req-freedom/shared';
import type { CompiledDnrEntry } from '@req-freedom/core';
import { toRuleHits } from './dnr-observer';
import type { ActiveDnrRuleSnapshot } from './active-rules-cache';

/**
 * 构造一条已注册的 DNR 编译条目。
 * @param ruleId 业务规则 ID
 * @param dnr 原生 DNR 规则
 * @param target 目标规则集，默认 `Dynamic`
 * @returns 编译条目
 */
function entry(
  ruleId: string,
  dnr: DnrNativeRule,
  target: DnrRuleTarget = DnrRuleTarget.Dynamic,
): CompiledDnrEntry {
  return {
    ruleId,
    ruleName: ruleId,
    actionType: dnr.action.type,
    target,
    dnrRule: dnr,
  };
}

/**
 * 构造观测快照。
 * @param entries 已实际注册成功的 DNR 编译条目
 * @returns 观测快照
 */
function snapshot(entries: CompiledDnrEntry[]): ActiveDnrRuleSnapshot {
  return { entries };
}

describe('toRuleHits 条件匹配与优先级裁决', () => {
  it('遵循 main_frame 默认排除语义，仅在 excludedResourceTypes: [] 或显式包含时命中主文档', () => {
    /** 省略资源类型的规则（默认不含 `main_frame`）。 */
    const defaultSubOnly = entry('sub-only', {
      id: 1000,
      action: { type: DnrRuleActionType.Block },
      condition: { urlFilter: '/api' },
    });
    /** 显式 `excludedResourceTypes: []` 的规则（包含 `main_frame`）。 */
    const allTypes = entry('all-types', {
      id: 1001,
      action: { type: DnrRuleActionType.UpgradeScheme },
      condition: { urlFilter: '/api', excludedResourceTypes: [] },
    });

    /** 主文档请求命中结果。 */
    const mainHits = toRuleHits(
      { url: 'http://x.test/api', method: 'GET', tabId: 7, type: DnrResourceType.MainFrame },
      snapshot([defaultSubOnly, allTypes]),
      10,
    );
    expect(mainHits).toEqual([
      {
        ruleId: 'all-types',
        action: DnrRuleActionType.UpgradeScheme,
        url: 'http://x.test/api',
        method: 'GET',
        at: 10,
        outcome: RuleHitOutcome.Applied,
      },
    ]);

    /** 子资源请求命中结果（`block` 同优先级胜过 `upgradeScheme`）。 */
    const xhrHits = toRuleHits(
      { url: 'http://x.test/api', method: 'GET', tabId: 7, type: DnrResourceType.XmlHttpRequest },
      snapshot([defaultSubOnly, allTypes]),
      20,
    );
    expect(xhrHits.map((item) => item.ruleId)).toEqual(['sub-only']);
  });

  it('支持 isUrlFilterCaseSensitive、requestMethods / excludedRequestMethods、initiatorDomains、topDomains 与 tabIds', () => {
    /** 大小写敏感、排除 POST、限定 initiator/top/tab 的规则。 */
    const strictEntry = entry(
      'strict',
      {
        id: 1002,
        action: { type: DnrRuleActionType.Block },
        condition: {
          regexFilter: '^https://api\\.example\\.com/Users',
          isUrlFilterCaseSensitive: true,
          excludedRequestMethods: [DnrRequestMethod.Post],
          initiatorDomains: ['app.example.com'],
          topDomains: ['example.com'],
          tabIds: [42],
        },
      },
      DnrRuleTarget.Session,
    );

    expect(
      toRuleHits(
        {
          url: 'https://api.example.com/Users/1',
          method: 'GET',
          tabId: 42,
          type: DnrResourceType.XmlHttpRequest,
          initiator: 'https://app.example.com',
          topUrl: 'https://portal.example.com/home',
        },
        snapshot([strictEntry]),
        1,
      ),
    ).toHaveLength(1);

    // 小写路径不匹配（大小写敏感）
    expect(
      toRuleHits(
        {
          url: 'https://api.example.com/users/1',
          method: 'GET',
          tabId: 42,
          type: DnrResourceType.XmlHttpRequest,
          initiator: 'https://app.example.com',
          topUrl: 'https://portal.example.com/home',
        },
        snapshot([strictEntry]),
        1,
      ),
    ).toEqual([]);

    // 不透明源 'null' 归一化为 null，不匹配 initiatorDomains
    expect(
      toRuleHits(
        {
          url: 'https://api.example.com/Users/1',
          method: 'GET',
          tabId: 42,
          type: DnrResourceType.XmlHttpRequest,
          initiator: 'null',
          topUrl: 'https://portal.example.com/home',
        },
        snapshot([strictEntry]),
        1,
      ),
    ).toEqual([]);

    // 被排除的 POST 方法与非目标 tab 不命中
    expect(
      toRuleHits(
        {
          url: 'https://api.example.com/Users/1',
          method: 'POST',
          tabId: 42,
          type: DnrResourceType.XmlHttpRequest,
          initiator: 'https://app.example.com',
          topUrl: 'https://portal.example.com/home',
        },
        snapshot([strictEntry]),
        1,
      ),
    ).toEqual([]);
    expect(
      toRuleHits(
        {
          url: 'https://api.example.com/Users/1',
          method: 'GET',
          tabId: 9,
          type: DnrResourceType.XmlHttpRequest,
          initiator: 'https://app.example.com',
          topUrl: 'https://portal.example.com/home',
        },
        snapshot([strictEntry]),
        1,
      ),
    ).toEqual([]);
  });

  it('遵循统一优先级空间与 allow/modifyHeaders 抑制规则（同优先级被抑制，严格更高优先级继续生效）', () => {
    /** 同优先级 5 的 allow 规则（应胜过 block，并抑制 priority <= 5 的 modifyHeaders）。 */
    const allowRule = entry('allow-5', {
      id: 1000,
      priority: 5,
      action: { type: DnrRuleActionType.Allow },
      condition: { urlFilter: '/api' },
    });
    /** 同优先级 5 的 block 规则。 */
    const blockRule = entry('block-5', {
      id: 1001,
      priority: 5,
      action: { type: DnrRuleActionType.Block },
      condition: { urlFilter: '/api' },
    });
    /** 同优先级 5 的 modifyHeaders 规则（应被 allow 抑制）。 */
    const headerEqual = entry('hdr-5', {
      id: 1002,
      priority: 5,
      action: {
        type: DnrRuleActionType.ModifyHeaders,
        requestHeaders: [{ header: 'X-Eq', operation: HeaderOperation.Set, value: '1' }],
      },
      condition: { urlFilter: '/api' },
    });
    /** 严格更高优先级 6 的 modifyHeaders 规则（应继续生效）。 */
    const headerHigher = entry('hdr-6', {
      id: 1003,
      priority: 6,
      action: {
        type: DnrRuleActionType.ModifyHeaders,
        requestHeaders: [{ header: 'X-Hi', operation: HeaderOperation.Set, value: '1' }],
      },
      condition: { urlFilter: '/api' },
    });

    /** 命中结果列表。 */
    const hits = toRuleHits(
      { url: 'https://x.test/api', method: 'GET', tabId: 1, type: DnrResourceType.XmlHttpRequest },
      snapshot([blockRule, headerEqual, allowRule, headerHigher]),
      1,
    );
    expect(hits.map((item) => item.ruleId)).toEqual(['allow-5', 'hdr-6']);
  });

  it('redirect 胜出时抑制 modifyHeaders', () => {
    /** 重定向规则。 */
    const redirectRule = entry('redir', {
      id: 1000,
      priority: 2,
      action: { type: DnrRuleActionType.Redirect, redirect: { url: 'https://y.test/api' } },
      condition: { urlFilter: '/api' },
    });
    /** 更高优先级的改头规则（在 redirect 本次请求上不生效）。 */
    const headerRule = entry('hdr', {
      id: 1001,
      priority: 10,
      action: {
        type: DnrRuleActionType.ModifyHeaders,
        requestHeaders: [{ header: 'X-A', operation: HeaderOperation.Set, value: '1' }],
      },
      condition: { urlFilter: '/api' },
    });

    /** 命中结果列表。 */
    const hits = toRuleHits(
      { url: 'https://x.test/api', method: 'GET', tabId: 1, type: DnrResourceType.XmlHttpRequest },
      snapshot([redirectRule, headerRule]),
      1,
    );
    expect(hits.map((item) => item.ruleId)).toEqual(['redir']);
  });

  it('request 与 response 两阶段严格隔离，避免含响应头条件的规则重复计数', () => {
    /** 请求阶段规则。 */
    const reqRule = entry('req', {
      id: 1000,
      action: { type: DnrRuleActionType.Block },
      condition: { urlFilter: '/api' },
    });
    /** 响应头阶段规则（Chrome 128+）。 */
    const respRule = entry('resp', {
      id: 1001,
      action: {
        type: DnrRuleActionType.ModifyHeaders,
        responseHeaders: [{ header: 'X-Hit', operation: HeaderOperation.Set, value: '1' }],
      },
      condition: {
        urlFilter: '/api',
        responseHeaders: [{ header: 'content-type', values: ['application/json*'] }],
      },
    });
    /** 共享快照。 */
    const active = snapshot([reqRule, respRule]);

    expect(
      toRuleHits(
        { url: 'https://x.test/api', method: 'GET', tabId: 1, type: DnrResourceType.XmlHttpRequest },
        active,
        1,
        'request',
      ).map((item) => item.ruleId),
    ).toEqual(['req']);
    expect(
      toRuleHits(
        {
          url: 'https://x.test/api',
          method: 'GET',
          tabId: 1,
          type: DnrResourceType.XmlHttpRequest,
          responseHeaders: [{ name: 'Content-Type', value: 'application/json; charset=utf-8' }],
        },
        active,
        2,
        'response',
      ).map((item) => item.ruleId),
    ).toEqual(['resp']);
  });

  it('区分不透明发起方 initiator="null"（第三方）与缺失 initiator（第一方）', () => {
    /** 仅匹配第一方请求的规则。 */
    const firstPartyRule = entry('fp', {
      id: 1010,
      action: { type: DnrRuleActionType.Allow },
      condition: { urlFilter: '/api', domainType: DnrDomainType.FirstParty },
    });
    /** 仅匹配第三方请求的规则。 */
    const thirdPartyRule = entry('tp', {
      id: 1011,
      action: { type: DnrRuleActionType.Block },
      condition: { urlFilter: '/api', domainType: DnrDomainType.ThirdParty },
    });
    /** 共享快照。 */
    const active = snapshot([firstPartyRule, thirdPartyRule]);

    expect(
      toRuleHits(
        {
          url: 'https://x.test/api',
          method: 'GET',
          tabId: 1,
          type: DnrResourceType.XmlHttpRequest,
          initiator: 'null',
        },
        active,
        1,
      ).map((item) => item.ruleId),
    ).toEqual(['tp']);

    expect(
      toRuleHits(
        {
          url: 'https://x.test/api',
          method: 'GET',
          tabId: 1,
          type: DnrResourceType.XmlHttpRequest,
        },
        active,
        2,
      ).map((item) => item.ruleId),
    ).toEqual(['fp']);
  });

  it('首期命中日志忽略 tabId < 0 的非标签页请求', () => {
    /** 包含 tabId=-1 的会话规则。 */
    const bgRule = entry(
      'bg',
      {
        id: 1000,
        action: { type: DnrRuleActionType.Block },
        condition: { urlFilter: '/api', tabIds: [-1] },
      },
      DnrRuleTarget.Session,
    );
    expect(toRuleHits({ url: 'https://x.test/api', method: 'GET', tabId: -1 }, snapshot([bgRule]), 1)).toEqual([]);
  });
});

/** 可同时命中主文档与子资源的拦截规则条目。 */
const ALL_TYPES_BLOCK_ENTRY = entry('block-all', {
  id: 1000,
  action: { type: DnrRuleActionType.Block },
  condition: { urlFilter: '/api', excludedResourceTypes: [] },
});

/** 请求观测的测试夹具。 */
interface ObserverHarness {
  /** 回调发生顺序。 */
  events: string[];
  /** 更新当前活跃 DNR 规则快照。 */
  setEntries: (entries: CompiledDnrEntry[]) => void;
  /** 派发 `onBeforeRequest` 事件。 */
  dispatchBeforeRequest: (details: ObservedDetails, options?: { reverse?: boolean }) => void;
  /** 派发 `onHeadersReceived` 事件。 */
  dispatchHeadersReceived: (details: ObservedDetails) => void;
  /** 清除指定标签页的导航与 `topUrl` 缓存。 */
  forgetTab: (tabId: number) => void;
  /** 按需挂载/卸载子资源监听。 */
  syncSubResourceListener: (hasActiveRules: boolean) => void;
  /** 按需挂载/卸载响应头监听。 */
  syncResponseHeadersListener: (hasResponseHeaderRules: boolean) => void;
}

/**
 * 构造顶层文档请求详情。
 * @param tabId 标签页 ID
 * @param requestId 请求 ID
 * @param url 请求 URL
 * @returns 顶层文档请求详情
 */
function mainFrame(tabId: number, requestId: string, url = 'https://x.test/api'): ObservedDetails {
  return { url, method: 'GET', tabId, requestId, type: DnrResourceType.MainFrame };
}

/**
 * 构造子资源请求详情。
 * @param tabId 标签页 ID
 * @param requestId 请求 ID
 * @param url 请求 URL
 * @returns 子资源请求详情
 */
function subResource(
  tabId: number,
  requestId: string,
  url = 'https://x.test/api',
): ObservedDetails {
  return { url, method: 'GET', tabId, requestId, type: DnrResourceType.XmlHttpRequest };
}

/**
 * 加载全新观测模块并注册监听器。
 * @returns 测试夹具
 */
async function loadObserver(): Promise<ObserverHarness> {
  vi.resetModules();
  webRequest.beforeRequestListeners.length = 0;
  webRequest.headersReceivedListeners.length = 0;
  /** 全新加载的观测模块。 */
  const observer = await import('./dnr-observer');
  /** 同一模块图中的快照缓存模块。 */
  const cache = await import('./active-rules-cache');
  cache.setActiveDnrRules(snapshot([ALL_TYPES_BLOCK_ENTRY]));
  /** 回调事件序列。 */
  const events: string[] = [];
  observer.initRuleHitObserver({
    onNavigationReset: (tabId) => events.push(`reset:${tabId}`),
    onRuleHits: (tabId, hits) => events.push(`hits:${tabId}:${hits.map((item) => item.ruleId).join(',')}`),
  });
  observer.syncSubResourceListener(true);
  return {
    events,
    setEntries: (entries) => cache.setActiveDnrRules(snapshot(entries)),
    dispatchBeforeRequest: (details, options) => {
      /** 接受当前资源类型的监听器。 */
      const matched = webRequest.beforeRequestListeners.filter(
        (item) => !item.filter.types || item.filter.types.includes(details.type),
      );
      /** 派发顺序（支持反序验证顺序无关性）。 */
      const listeners = options?.reverse ? [...matched].reverse() : matched;
      for (const { listener } of listeners) {
        listener(details as never);
      }
    },
    dispatchHeadersReceived: (details) => {
      for (const { listener } of webRequest.headersReceivedListeners) {
        listener(details as never);
      }
    },
    forgetTab: observer.forgetTab,
    syncSubResourceListener: observer.syncSubResourceListener,
    syncResponseHeadersListener: observer.syncResponseHeadersListener,
  };
}

describe('请求观测与按需监听器', () => {
  /** 当前用例的观测夹具。 */
  let harness: ObserverHarness;

  beforeEach(async () => {
    harness = await loadObserver();
  });

  it('顶层导航先重置再记录，且不依赖监听器派发顺序；同 requestId 重定向不重复重置', () => {
    harness.dispatchBeforeRequest(mainFrame(7, 'r1'), { reverse: true });
    harness.dispatchBeforeRequest(mainFrame(7, 'r1', 'https://x.test/api/next'));
    harness.dispatchBeforeRequest(mainFrame(7, 'r2'));

    expect(harness.events).toEqual([
      'reset:7',
      'hits:7:block-all',
      'hits:7:block-all',
      'reset:7',
      'hits:7:block-all',
    ]);
  });

  it('在 main_frame 导航时缓存 topUrl 供子资源 topDomains 使用，并在 forgetTab 后清空', () => {
    /** 依赖 `topDomains` 的子资源规则。 */
    const topRule = entry('top-only', {
      id: 2000,
      action: { type: DnrRuleActionType.Block },
      condition: { urlFilter: '/track', topDomains: ['news.example'] },
    });
    harness.setEntries([topRule]);

    harness.dispatchBeforeRequest(mainFrame(7, 'nav-1', 'https://www.news.example/article'));
    harness.dispatchBeforeRequest(subResource(7, 'sub-1', 'https://cdn.other.test/track'));
    harness.forgetTab(7);
    harness.dispatchBeforeRequest(subResource(7, 'sub-2', 'https://cdn.other.test/track'));

    expect(harness.events).toEqual(['reset:7', 'hits:7:top-only']);
  });

  it('syncResponseHeadersListener 按需挂载与卸载 onHeadersReceived（带 responseHeaders extraInfoSpec）', () => {
    /** 含响应头条件的规则条目。 */
    const respRule = entry('resp-hit', {
      id: 3000,
      action: { type: DnrRuleActionType.Block },
      condition: {
        urlFilter: '/data',
        responseHeaders: [{ header: 'x-flag', values: ['yes'] }],
      },
    });
    harness.setEntries([respRule]);

    expect(webRequest.headersReceivedListeners).toHaveLength(0);
    harness.syncResponseHeadersListener(true);
    // 幂等重复调用不会重复注册
    harness.syncResponseHeadersListener(true);
    expect(webRequest.headersReceivedListeners).toHaveLength(1);
    expect(webRequest.headersReceivedListeners[0]?.extraInfoSpec).toEqual(['responseHeaders']);

    harness.dispatchHeadersReceived({
      ...subResource(7, 'r-resp', 'https://x.test/data'),
      responseHeaders: [{ name: 'X-Flag', value: 'yes' }],
    });
    expect(harness.events).toEqual(['hits:7:resp-hit']);

    harness.syncResponseHeadersListener(false);
    expect(webRequest.headersReceivedListeners).toHaveLength(0);
  });

  it('注销子资源监听后不再记录子资源命中，但顶层导航仍照常重置与记录', () => {
    harness.syncSubResourceListener(false);
    harness.dispatchBeforeRequest(subResource(7, 'sub-1'));
    harness.dispatchBeforeRequest(mainFrame(7, 'nav-1'));

    expect(harness.events).toEqual(['reset:7', 'hits:7:block-all']);
  });
});
