import type {
  DelayAction,
  DynamicPassthroughMockResponseAction,
  MockResponseAction,
} from '@req-freedom/shared';
import {
  DEFAULT_MOCK_STATUS,
  HttpMethod,
  MockResponseDelivery,
  MockResponseMode,
  NULL_BODY_STATUSES,
  RuleHitSkipReason,
  SseDebugClient,
  SseSendMode,
} from '@req-freedom/shared';
import {
  applyRequestHeaderModifications,
  filterRulesByBody,
  getNetworkRequestDelayMs,
  getSseEventCount,
  headerEntriesToRecord,
  isPassthroughMock,
  methodSupportsRequestBody,
  resolveDynamicVariables,
  resolvePagePlan,
  rulesNeedBody,
  sleep,
  type PagePlan,
} from '@req-freedom/core';
import { createManualSseReadableStream, createSseReadableStream } from '@/runtime/interceptor/sse';
import { toAbsoluteUrl, type InterceptorBridgePort } from './bridge-port';
import {
  buildMockResponseHeaders,
  buildPassthroughFetchHeaders,
  createDynamicRequestContext,
  createDynamicResponseContext,
  entriesToBrowserHeaders,
  executeDynamicMock,
  headersToEntries,
  headersToRecord,
  resolveMockBody,
  toBrowserHeaders,
} from './dynamic-runtime';
import {
  getFetchBodyByteLength,
  readFetchBodyText,
  resolveModifiedRequestBody,
} from './request-body';
import type { ManualSseRuntimeSession, ManualSseSessionManager } from './sse-sessions';
import { throttleResponse } from './throttle';

/** 安装 fetch 补丁所需的运行时依赖。 */
interface FetchPatchDeps {
  /** 桥接端口与规则检索门面。 */
  bridge: InterceptorBridgePort;
  /** 手动 SSE 会话状态机。 */
  sseSessions: ManualSseSessionManager;
}

/**
 * 获取 fetch 实际会使用的 HTTP 方法。
 * @param input fetch 的第一个参数
 * @param init fetch 的可选初始化参数
 * @returns 大写 HTTP 方法
 */
function getFetchMethod(input: RequestInfo | URL, init?: RequestInit): string {
  return (init?.method ?? (input instanceof Request ? input.method : HttpMethod.Get)).toUpperCase();
}

/**
 * 获取 fetch 实际会使用的请求头。
 *
 * 遵循 Fetch 规范：当 init.headers 显式提供时整体替代 Request 输入自带的 headers，
 * 避免改写请求头时把调用方刻意移除的 Request 原头重新带回来。
 * @param input fetch 的第一个参数
 * @param init fetch 的可选初始化参数
 * @returns 当前 fetch 实际使用的 Headers 对象
 */
function getFetchHeaders(input: RequestInfo | URL, init?: RequestInit): Headers {
  return new Headers(
    init?.headers !== undefined
      ? init.headers
      : input instanceof Request
        ? input.headers
        : undefined,
  );
}

/**
 * 构造带有规则状态码、Mock 响应头并叠加下行限速的 Response 实例。
 * @param body 响应体（文本或 SSE ReadableStream）
 * @param mockRule 命中的 Mock 动作
 * @param delayRule 命中的网络限速动作
 * @returns 可直接返回给页面代码的 Response
 */
function createThrottledMockResponse(
  body: BodyInit | null,
  mockRule: Exclude<MockResponseAction, DynamicPassthroughMockResponseAction>,
  delayRule: DelayAction | undefined,
): Response {
  /** SSE 交付固定使用 HTTP 200；其余缓冲模式读取规则配置的状态码。 */
  const statusCode =
    mockRule.delivery === MockResponseDelivery.Sse ? DEFAULT_MOCK_STATUS : mockRule.statusCode;
  /** 可选 HTTP 状态说明（仅缓冲模式支持）。 */
  const statusText =
    mockRule.delivery === MockResponseDelivery.Sse ? undefined : mockRule.statusText;
  /** 204 / 205 / 304 等空体状态码在 Fetch Response 构造器中必须传入 null，否则会抛出 TypeError。 */
  const responseBody = NULL_BODY_STATUSES.has(statusCode) ? null : body;
  /** 包装状态码、自定义响应头与响应体的 Mock 响应。 */
  const response = new Response(responseBody, {
    status: statusCode,
    statusText,
    headers: toBrowserHeaders(buildMockResponseHeaders(mockRule)),
  });
  return throttleResponse(response, delayRule);
}

/**
 * 按请求改写计划算出最终要传给原始 fetch 的初始化参数及生效请求头。
 *
 * 未命中请求头或请求体改写时原样返回 init；若命中请求头改写，先改写请求头再把最新头传给动态请求体函数。
 * @param modifyRequestHeaders 命中的请求头修改项列表
 * @param modifyRequestBodyRule 命中的请求体改写配置
 * @param input fetch 的第一个参数
 * @param init fetch 的可选初始化参数
 * @param url 绝对化后的请求 URL
 * @param method 本次请求实际使用的 HTTP 方法
 * @returns 最终 fetch 初始化参数及可供动态函数读取的请求头快照
 */
async function resolveFetchRequest(
  modifyRequestHeaders: PagePlan['modifyRequestHeaders'],
  modifyRequestBodyRule: PagePlan['modifyRequestBody'],
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  url: string,
  method: string,
): Promise<{
  /** 最终传给原始 fetch 的初始化参数。 */
  init: RequestInit | undefined;
  /** 应用请求头改写后的请求头快照。 */
  headers: Record<string, string>;
}> {
  /** 页面原本准备发送的有序请求头列表。 */
  const baseEntries = headersToEntries(getFetchHeaders(input, init));
  /** 是否需要对请求头执行改写。 */
  const hasHeaderModifications =
    modifyRequestHeaders !== undefined && modifyRequestHeaders.length > 0;
  /** 应用请求头改写后的有序请求头列表。 */
  const nextEntries = hasHeaderModifications
    ? applyRequestHeaderModifications(
        baseEntries,
        modifyRequestHeaders,
        resolveDynamicVariables,
      )
    : baseEntries;
  /** 应用请求头改写后的请求头快照。 */
  const effectiveHeaders = headerEntriesToRecord(nextEntries);
  /** 是否需要对请求体执行改写。 */
  const shouldModifyBody =
    modifyRequestBodyRule !== undefined && methodSupportsRequestBody(method);
  if (!hasHeaderModifications && !shouldModifyBody) {
    return { init, headers: effectiveHeaders };
  }
  /** 需要叠加回原始 fetch init 的变更字段。 */
  const nextInit: RequestInit = { ...init };
  if (hasHeaderModifications) {
    // 即使 input 是 Request，显式传入 init.headers 也会按 Fetch 规范完整替换其请求头，保证 Remove 生效。
    nextInit.headers = entriesToBrowserHeaders(nextEntries);
  }
  if (shouldModifyBody && modifyRequestBodyRule) {
    nextInit.body = await resolveModifiedRequestBody(modifyRequestBodyRule, {
      url,
      method,
      headers: effectiveHeaders,
      readOriginalBody: () => readFetchBodyText(input, init),
    });
  }
  return { init: nextInit, headers: effectiveHeaders };
}

/**
 * 安装 `window.fetch` 拦截补丁，承载页面补丁通道的返回 Mock、网络限速与请求改写。
 * @param deps 桥接端口与手动 SSE 会话管理器
 */
export function installFetchPatch({ bridge, sseSessions }: FetchPatchDeps): void {
  /** 页面原始 fetch，补丁未命中时回落使用。 */
  const originalFetch = window.fetch.bind(window);

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    /** 请求 URL（统一为字符串）。 */
    const url = toAbsoluteUrl(
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url,
    );
    /** 当前 fetch 实际使用的 HTTP 方法。 */
    const method = getFetchMethod(input, init);
    /** URL + 方法初筛命中的页面补丁规则。 */
    const candidateRules = bridge.resolveCandidateRules(url, method);
    // 含请求体匹配条件时，读取一次请求体后按条件二次过滤；否则沿用初筛结果，避免多余读取
    /** 经过请求体二次过滤后的生效规则。 */
    const activeRules = rulesNeedBody(candidateRules)
      ? filterRulesByBody(candidateRules, await readFetchBodyText(input, init))
      : candidateRules;
    /** 本次请求的执行计划；命中记录与执行动作同源，不再事后推导。 */
    const plan = resolvePagePlan(activeRules, url, method, Date.now());
    const {
      mock: mockRule,
      delay: delayRule,
      modifyRequestHeaders,
      modifyRequestBody: modifyRequestBodyRule,
    } = plan;
    // 限速与请求改写计划成立即执行，可立即上报；Mock 等确认结果后再报
    bridge.reportRuleHits(plan.hits);

    // 关键步骤：在请求实际发出前模拟网络往返延迟与上行传输时间
    if (delayRule) {
      /** 由请求体大小和网络档位共同计算的请求前等待时间。 */
      const requestDelayMs = getNetworkRequestDelayMs(
        delayRule,
        getFetchBodyByteLength(input, init),
      );
      await sleep(requestDelayMs);
    }

    // 关键步骤：基于真实响应的 Mock 仍会发出真实请求，把响应体交给动态函数改写并叠加自定义响应头
    if (mockRule && isPassthroughMock(mockRule)) {
      /** 在真实请求发出前读取原始请求体，避免 Request 的 body 被消费后无法克隆。 */
      const originalRequestBody = await readFetchBodyText(input, init);
      /** 应用请求头与请求体改写后的真实 fetch 参数及生效请求头。 */
      const resolvedRequest = await resolveFetchRequest(
        modifyRequestHeaders,
        modifyRequestBodyRule,
        input,
        init,
        url,
        method,
      );
      /** 供动态 Mock 函数读取的请求快照（携带请求改写后的最终请求头与原始/改写后请求体）。 */
      const requestContext = createDynamicRequestContext(
        url,
        method,
        resolvedRequest.headers,
        typeof resolvedRequest.init?.body === 'string'
          ? resolvedRequest.init.body
          : originalRequestBody,
      );
      /** 真实网络响应（已应用请求头与请求体改写）。 */
      const realResponse = await originalFetch(input, resolvedRequest.init);
      // 不透明响应（no-cors / opaqueredirect）读不到 body 也无法重建，原样放行
      if (
        realResponse.type === 'opaque' ||
        realResponse.type === 'opaqueredirect' ||
        realResponse.status === 0
      ) {
        bridge.reportMockHit(plan.mockHit, RuleHitSkipReason.OpaqueResponse);
        return throttleResponse(realResponse, delayRule);
      }
      /** 真实响应体文本；读取失败时按空串处理，交由动态函数决定如何降级。 */
      const originalResponseBody = await realResponse.text().catch(() => '');
      /** 动态函数改写后的响应体。 */
      const mockBody = await executeDynamicMock(
        mockRule,
        requestContext,
        createDynamicResponseContext(
          realResponse.url,
          realResponse.status,
          realResponse.statusText,
          headersToRecord(realResponse.headers),
          originalResponseBody,
        ),
      );
      /** 沿用真实响应状态码、叠加自定义响应头并替换响应体的最终响应。 */
      const response = new Response(
        NULL_BODY_STATUSES.has(realResponse.status) ? null : mockBody,
        {
          status: realResponse.status,
          statusText: realResponse.statusText,
          headers: buildPassthroughFetchHeaders(realResponse.headers, mockRule.responseHeaders),
        },
      );
      // Response 构造器无法接收 url / redirected；显式覆盖以保持调用方可观察到的元数据不变。
      Object.defineProperties(response, {
        url: { value: realResponse.url },
        redirected: { value: realResponse.redirected },
      });
      bridge.reportMockHit(plan.mockHit);
      return throttleResponse(response, delayRule);
    }

    // 关键步骤：命中 Mock 时直接构造响应，不发起真实请求
    if (mockRule) {
      // 短路 Mock 必定应用：响应完全由规则构造，没有会失败的执行环节
      bridge.reportMockHit(plan.mockHit);
      if (mockRule.delivery === MockResponseDelivery.Sse) {
        /** 命中 Mock 动作所属的业务规则 ID。 */
        const ruleId = plan.mockHit?.ruleId;
        if (mockRule.sseSendMode === SseSendMode.Manual && ruleId) {
          /** 流取消回调需要在句柄创建后补齐的运行时会话。 */
          let session: ManualSseRuntimeSession | undefined;
          /** 只接受调试命令写入的手动 SSE 字节流。 */
          const manualStream = createManualSseReadableStream(resolveDynamicVariables, {
            onCancel: () => {
              if (session) {
                sseSessions.handleTransportClosed(session.snapshot.id);
              }
            },
          });
          if (!sseSessions.isRuleActive(ruleId)) {
            manualStream.close();
            return createThrottledMockResponse(manualStream.stream, mockRule, delayRule);
          }
          session = sseSessions.register(
            ruleId,
            url,
            SseDebugClient.Fetch,
            getSseEventCount(mockRule),
            manualStream,
          );
          return createThrottledMockResponse(manualStream.stream, mockRule, delayRule);
        }
        return createThrottledMockResponse(
          createSseReadableStream(mockRule, resolveDynamicVariables),
          mockRule,
          delayRule,
        );
      }
      /** 动态模式读取请求快照后生成响应；静态模式使用配置中的 body 并解析其中的动态变量。 */
      const mockBody =
        mockRule.mode === MockResponseMode.Dynamic
          ? await resolveMockBody(
              mockRule,
              createDynamicRequestContext(
                url,
                method,
                headersToRecord(getFetchHeaders(input, init)),
                await readFetchBodyText(input, init),
              ),
            )
          : resolveDynamicVariables(mockRule.body);
      return createThrottledMockResponse(mockBody, mockRule, delayRule);
    }

    // 关键步骤：命中请求改写规则时，在真实请求发出前改写请求头和/或请求体（短路 Mock 不发真实请求，故置于其后）
    if (
      (modifyRequestHeaders && modifyRequestHeaders.length > 0) ||
      (modifyRequestBodyRule && methodSupportsRequestBody(method))
    ) {
      /** 请求头与请求体已按规则改写的最终 fetch 参数。 */
      const resolvedRequest = await resolveFetchRequest(
        modifyRequestHeaders,
        modifyRequestBodyRule,
        input,
        init,
        url,
        method,
      );
      /** 改写请求后拿到的真实网络响应。 */
      const response = await originalFetch(input, resolvedRequest.init);
      return throttleResponse(response, delayRule);
    }

    /** 真实网络响应在响应流层面按下行带宽向页面交付。 */
    const response = await originalFetch(input, init);
    return throttleResponse(response, delayRule);
  };
}
