import {
  HttpMethod,
  MockResponseDelivery,
  SseDebugClient,
  SseSendMode,
} from '@req-freedom/shared';
import {
  filterRulesByBody,
  getNetworkRequestDelayMs,
  getSseEventCount,
  resolveDynamicVariables,
  resolvePagePlan,
  rulesNeedBody,
} from '@req-freedom/core';
import { createManualMockEventSource, createMockEventSource } from '@/runtime/interceptor/sse';
import { toAbsoluteUrl, type InterceptorBridgePort } from './bridge-port';
import type { ManualSseRuntimeSession, ManualSseSessionManager } from './sse-sessions';

/** 安装 EventSource 补丁所需的运行时依赖。 */
interface EventSourcePatchDeps {
  /** 桥接端口与规则检索门面。 */
  bridge: InterceptorBridgePort;
  /** 手动 SSE 会话状态机。 */
  sseSessions: ManualSseSessionManager;
}

/**
 * 安装 `window.EventSource` 代理，在命中 SSE Mock 规则时返回本地事件源，未命中时完整回落原生实现。
 * @param deps 桥接端口与手动 SSE 会话管理器
 */
export function installEventSourcePatch({ bridge, sseSessions }: EventSourcePatchDeps): void {
  /** 页面原始 EventSource 构造器，未命中 SSE Mock 时完整回落原生实现。 */
  const OriginalEventSource = window.EventSource;
  /** 仅在命中 SSE Mock 时返回本地事件源的代理构造器。 */
  const PatchedEventSource = new Proxy(OriginalEventSource, {
    construct(target, args) {
      /** 构造器收到的原始 URL。 */
      const rawUrl = args[0] as string | URL;
      /** 绝对化后的事件流 URL。 */
      const url = toAbsoluteUrl(rawUrl.toString());
      /** EventSource 的可选初始化参数。 */
      const eventSourceInit = args[1] as EventSourceInit | undefined;
      /** GET 请求初筛命中的页面补丁规则。 */
      const candidateRules = bridge.resolveCandidateRules(url, HttpMethod.Get);
      /** EventSource 没有请求体，带请求体条件的规则只可能按空文本匹配。 */
      const activeRules = rulesNeedBody(candidateRules)
        ? filterRulesByBody(candidateRules, '')
        : candidateRules;
      /** 复用页面补丁计划，确保动作优先级与 fetch / XHR 一致。 */
      const plan = resolvePagePlan(activeRules, url, HttpMethod.Get, Date.now());
      /** 本次计划命中的 Mock 动作。 */
      const mockRule = plan.mock;
      if (!mockRule || mockRule.delivery !== MockResponseDelivery.Sse) {
        return Reflect.construct(target, args) as EventSource;
      }
      // EventSource 只执行 SSE Mock；普通 Mock、请求体改写和仅限 fetch/XHR 的计划不改变原生连接。
      bridge.reportRuleHits(plan.hits);
      bridge.reportMockHit(plan.mockHit);
      /** 网络限速规则在 EventSource 上可模拟的首包等待时间。 */
      const networkDelayMs = plan.delay ? getNetworkRequestDelayMs(plan.delay, 0) : 0;
      /** 命中 Mock 动作所属的业务规则 ID。 */
      const ruleId = plan.mockHit?.ruleId;
      if (mockRule.sseSendMode === SseSendMode.Manual && ruleId) {
        /** open 或 close 回调需要引用的手动 EventSource 控制句柄。 */
        let manualSource: ReturnType<typeof createManualMockEventSource> | undefined;
        /** open 后才存在、可上报为已连接的运行时会话。 */
        let session: ManualSseRuntimeSession | undefined;
        manualSource = createManualMockEventSource(
          url,
          eventSourceInit,
          mockRule,
          resolveDynamicVariables,
          {
            initialDelayMs: networkDelayMs + (mockRule.delayMs ?? 0),
            onOpen: () => {
              if (!manualSource || !sseSessions.isRuleActive(ruleId)) {
                manualSource?.close();
                return;
              }
              session = sseSessions.register(
                ruleId,
                url,
                SseDebugClient.EventSource,
                getSseEventCount(mockRule),
                manualSource,
              );
            },
            onClose: () => {
              if (session) {
                sseSessions.handleTransportClosed(session.snapshot.id);
              }
            },
          },
        );
        return manualSource.eventSource;
      }
      return createMockEventSource(
        url,
        eventSourceInit,
        mockRule,
        resolveDynamicVariables,
        { initialDelayMs: networkDelayMs + (mockRule.delayMs ?? 0) },
      );
    },
  });
  window.EventSource = PatchedEventSource;
}
