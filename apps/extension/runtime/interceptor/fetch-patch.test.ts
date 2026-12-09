import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RequestPagePatchRule } from '@req-freedom/shared';
import {
  MatchType,
  MockBodyType,
  MockResponseDelivery,
  MockResponseMode,
  PagePatchTarget,
  RuleActionType,
  RuleExecutionChannel,
} from '@req-freedom/shared';
import type { InterceptorBridgePort } from './bridge-port';
import { installFetchPatch } from './fetch-patch';
import type { ManualSseSessionManager } from './sse-sessions';

/** 原始全局 window 描述符，便于测试结束后恢复。 */
const originalWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');

afterEach(() => {
  if (originalWindowDescriptor) {
    Object.defineProperty(globalThis, 'window', originalWindowDescriptor);
  } else {
    delete (globalThis as { window?: unknown }).window;
  }
});

describe('installFetchPatch 短路 Mock 空响应体状态码', () => {
  it.each([204, 205, 304])('状态码 %s 构造 Response 时传入 null 响应体而不抛 TypeError', async (statusCode) => {
    /** 模拟未命中的原始 fetch。 */
    const originalFetch = vi.fn();
    /** 挂在 globalThis.window 上的最小宿主对象。 */
    const fakeWindow = {
      fetch: originalFetch,
      location: { href: 'https://example.com/' },
    };
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: fakeWindow,
    });

    /** 命中空响应体状态码的静态 Mock 规则（携带非空 body 文本）。 */
    const mockRule: RequestPagePatchRule = {
      id: `mock-${statusCode}`,
      name: `Mock ${statusCode}`,
      enabled: true,
      channel: RuleExecutionChannel.PagePatch,
      pagePatch: {
        target: PagePatchTarget.Request,
        condition: {
          matchType: MatchType.Contains,
          pattern: '/api/empty',
        },
        actions: [
          {
            type: RuleActionType.MockResponse,
            mode: MockResponseMode.Static,
            delivery: MockResponseDelivery.Buffered,
            bodyType: MockBodyType.Json,
            statusCode,
            body: '{"ignored":true}',
          },
        ],
      },
    };
    /** 最小桥接桩，始终返回目标 Mock 规则。 */
    const bridge: InterceptorBridgePort = {
      getState: () => ({ enabled: true, rules: [mockRule] }),
      resolveCandidateRules: () => [mockRule],
      reportRuleHits: vi.fn(),
      reportMockHit: vi.fn(),
      reportSseSession: vi.fn(),
      start: vi.fn(),
    };
    /** 最小 SSE 会话管理器桩。 */
    const sseSessions = {} as ManualSseSessionManager;

    installFetchPatch({ bridge, sseSessions });

    /** 经补丁返回的 Mock Response 实例。 */
    const response = await fakeWindow.fetch('https://example.com/api/empty');
    expect(response.status).toBe(statusCode);
    expect(response.body).toBeNull();
    expect(originalFetch).not.toHaveBeenCalled();
  });
});
