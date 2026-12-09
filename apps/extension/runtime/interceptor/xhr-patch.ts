import type { RequestPagePatchRule } from '@req-freedom/shared';
import {
  HTTP_HEADER_CONTENT_TYPE,
  HttpMethod,
  isForbiddenPageResponseHeader,
  LOG_PREFIX,
  MockResponseDelivery,
  MockResponseMode,
  RuleActionType,
} from '@req-freedom/shared';
import {
  applyRequestHeaderModifications,
  filterRulesByBody,
  getNetworkRequestDelayMs,
  headerEntriesToRecord,
  isPassthroughMock,
  mergePageResponseHeaders,
  methodSupportsRequestBody,
  resolveDynamicVariables,
  resolvePagePlan,
  resolveSyncXhrSkippedHits,
  rulesNeedBody,
  type HeaderEntry,
  type PagePlan,
} from '@req-freedom/core';
import { toAbsoluteUrl, type InterceptorBridgePort } from './bridge-port';
import {
  buildMockResponseHeaders,
  createDynamicRequestContext,
  createDynamicResponseContext,
  executeDynamicMock,
  parseRawResponseHeaders,
  resolveMockBody,
} from './dynamic-runtime';
import {
  getRequestBodyByteLength,
  readXhrBodyText,
  resolveModifiedRequestBody,
} from './request-body';

/** XHR 在 open / setRequestHeader 阶段收集的请求元信息。 */
interface XhrRequestMetadata {
  /** 请求的绝对 URL。 */
  url: string;
  /** open 调用传入的 HTTP 方法。 */
  method: string;
  /** open 调用是否使用异步模式；同步 XHR 无法承载页面补丁的异步处理。 */
  isAsync: boolean;
  /** 页面在 send 前通过 setRequestHeader 缓存的有序请求头列表。 */
  headerEntries: HeaderEntry[];
  /** 是否已经把最终请求头写入当前 XHR 实例，防止重复写入。 */
  headersFlushed: boolean;
}

/** XHR Mock 完成后供只读属性与响应头 API 查询的响应快照。 */
interface XhrMockResponseState {
  /** Mock 请求对应的最终 URL。 */
  url: string;
  /** HTTP 状态码。 */
  status: number;
  /** HTTP 状态说明。 */
  statusText: string;
  /** 已解析动态变量并补齐 Content-Type 的响应头。 */
  headers: Record<string, string>;
  /** Mock 响应体文本。 */
  body: string;
}

/** 安装 XHR 补丁所需的运行时依赖。 */
interface XhrPatchDeps {
  /** 桥接端口与规则检索门面。 */
  bridge: InterceptorBridgePort;
}

/**
 * 从 XHR 规则快照中移除 SSE Mock 动作。
 *
 * XHR 没有可替换的增量响应流；忽略 SSE Mock，但保留同一规则内可正常执行的限速与改请求体动作。
 * @param rules XHR 初筛命中的规则
 * @returns 不含 SSE Mock 动作的规则列表
 */
function withoutSseMockActions(rules: RequestPagePatchRule[]): RequestPagePatchRule[] {
  return rules
    .map((rule) => ({
      ...rule,
      pagePatch: {
        ...rule.pagePatch,
        actions: rule.pagePatch.actions.filter(
          (action) =>
            action.type !== RuleActionType.MockResponse ||
            action.delivery !== MockResponseDelivery.Sse,
        ),
      },
    }))
    .filter((rule) => rule.pagePatch.actions.length > 0);
}

/**
 * 按请求体改写规则算出 XHR 最终要发送的请求体；未命中或方法不允许带请求体时原样返回。
 * @param modifyRequestBodyRule 命中的请求体改写配置
 * @param body send 收到的原始请求体
 * @param requestHeaders 应用请求头改写后的请求头快照
 * @param url 绝对化后的请求 URL
 * @param method 本次请求实际使用的 HTTP 方法
 * @returns 可直接传给原始 send 的请求体
 */
async function resolveXhrRequestBody(
  modifyRequestBodyRule: PagePlan['modifyRequestBody'],
  body: Document | XMLHttpRequestBodyInit | null | undefined,
  requestHeaders: Record<string, string>,
  url: string,
  method: string,
): Promise<Document | XMLHttpRequestBodyInit | null | undefined> {
  if (!modifyRequestBodyRule || !methodSupportsRequestBody(method)) {
    return body;
  }
  return resolveModifiedRequestBody(modifyRequestBodyRule, {
    url,
    method,
    headers: requestHeaders,
    readOriginalBody: () => readXhrBodyText(body),
  });
}

/**
 * 安装 `XMLHttpRequest` 拦截补丁，承载异步 XHR 的返回 Mock、影子请求、延迟与请求改写；
 * 同步 XHR 保持 fail-open 原样放行并上报跳过记录。
 * @param deps 桥接端口与规则检索门面
 */
export function installXhrPatch({ bridge }: XhrPatchDeps): void {
  /** 记录每个 XHR 实例在 open / setRequestHeader 阶段的请求信息，供 send 阶段匹配与动态 Mock 使用。 */
  const xhrRequestMap = new WeakMap<XMLHttpRequest, XhrRequestMetadata>();
  /** 原始 open 方法。 */
  const originalOpen = XMLHttpRequest.prototype.open;
  /** 原始 setRequestHeader 方法。 */
  const originalSetRequestHeader = XMLHttpRequest.prototype.setRequestHeader;
  /** 原始 send 方法。 */
  const originalSend = XMLHttpRequest.prototype.send;
  /** 原始单个响应头读取方法。 */
  const originalGetResponseHeader = XMLHttpRequest.prototype.getResponseHeader;
  /** 原始全部响应头读取方法。 */
  const originalGetAllResponseHeaders = XMLHttpRequest.prototype.getAllResponseHeaders;
  /** 每个被 Mock 的 XHR 响应状态。 */
  const xhrMockResponseMap = new WeakMap<XMLHttpRequest, XhrMockResponseState>();

  /**
   * 将最终请求头列表统一写入目标 XHR 实例。
   *
   * XHR 没有删除或覆盖已设请求头的原生 API，因此页面调用 setRequestHeader 时先缓存，
   * 等到 send 阶段完成规则匹配与请求头改写后再通过此处一次性回放。
   * @param xhr 目标 XMLHttpRequest 实例
   * @param metadata 当前 XHR 的请求元信息
   * @param entries 最终要发送的有序请求头列表
   */
  const flushXhrHeaders = (
    xhr: XMLHttpRequest,
    metadata: XhrRequestMetadata | undefined,
    entries: readonly HeaderEntry[],
  ): void => {
    if (!metadata || metadata.headersFlushed || xhr.readyState !== XMLHttpRequest.OPENED) {
      return;
    }
    metadata.headersFlushed = true;
    for (const entry of entries) {
      try {
        originalSetRequestHeader.call(xhr, entry.name, entry.value);
      } catch {
        // 跳过浏览器禁止改写或包含非法字符的请求头，不影响其余请求头正常发送
      }
    }
  };

  /**
   * 用影子 XHR 发出真实请求，供「基于真实响应」的 Mock 读取原始响应。
   *
   * 页面持有的那个 XHR 全程不会真正 send：XHR 的 readystatechange / load 由原生同步派发，
   * 一旦放行就会抢在异步的动态函数之前把响应交给页面代码。改由影子实例承载真实请求后，
   * 外层 XHR 只在动态函数返回后才被伪造成完成态，事件顺序完全可控。
   * 影子实例刻意不设置 responseType，保证 responseText 始终可读。
   * @param metadata open / setRequestHeader 阶段记录的请求元信息
   * @param headerEntries 应用请求头改写后的有序请求头列表
   * @param requestBody 最终要发送的请求体
   * @param source 页面持有的 XHR，用于抄取 withCredentials / timeout 等发送前设置
   * @returns 真实响应快照；网络失败、超时或被中断时以 status 0 返回
   */
  const sendShadowXhr = (
    metadata: XhrRequestMetadata | undefined,
    headerEntries: readonly HeaderEntry[],
    requestBody: Document | XMLHttpRequestBodyInit | null | undefined,
    source: XMLHttpRequest,
  ): Promise<XhrMockResponseState> =>
    new Promise((resolve) => {
      /** 绕开自身补丁的影子实例：open / send / 响应头读取一律走原始方法。 */
      const shadow = new XMLHttpRequest();
      /** 成功与失败路径共用的收敛回调。 */
      const settle = (): void => {
        /** 影子实例读到的响应体文本；responseType 为默认值时始终可读。 */
        let responseBody = '';
        try {
          responseBody = shadow.responseText;
        } catch {
          // 理论上不会发生（未设置 responseType），保险起见按空响应体处理
        }
        resolve({
          url: shadow.responseURL || (metadata?.url ?? ''),
          status: shadow.status,
          statusText: shadow.statusText,
          headers: parseRawResponseHeaders(originalGetAllResponseHeaders.call(shadow)),
          body: responseBody,
        });
      };
      shadow.addEventListener('load', settle);
      shadow.addEventListener('error', settle);
      shadow.addEventListener('abort', settle);
      shadow.addEventListener('timeout', settle);
      originalOpen.call(shadow, metadata?.method ?? HttpMethod.Get, metadata?.url ?? '', true);
      // 发送前设置直接从页面实例抄取，无需劫持原型描述符即可保持凭证与超时语义一致
      shadow.withCredentials = source.withCredentials;
      shadow.timeout = source.timeout;
      for (const entry of headerEntries) {
        try {
          originalSetRequestHeader.call(shadow, entry.name, entry.value);
        } catch {
          // 页面可能设置了浏览器禁止改写的 Header 名，跳过该项即可，不影响其余请求头
        }
      }
      originalSend.call(shadow, requestBody ?? null);
    });

  XMLHttpRequest.prototype.getResponseHeader = function getResponseHeader(
    this: XMLHttpRequest,
    name: string,
  ): string | null {
    /** 当前实例的 Mock 响应。 */
    const mockResponse = xhrMockResponseMap.get(this);
    if (!mockResponse) {
      return originalGetResponseHeader.call(this, name);
    }
    if (this.readyState < XMLHttpRequest.HEADERS_RECEIVED) {
      return null;
    }
    /** 规范化后的查询 Header 名。 */
    const normalizedName = name.toLowerCase();
    if (isForbiddenPageResponseHeader(normalizedName)) {
      return null;
    }
    /** 忽略大小写命中的响应头。 */
    const entry = Object.entries(mockResponse.headers).find(
      ([headerName]) => headerName.toLowerCase() === normalizedName,
    );
    return entry?.[1] ?? null;
  };

  XMLHttpRequest.prototype.getAllResponseHeaders = function getAllResponseHeaders(
    this: XMLHttpRequest,
  ): string {
    /** 当前实例的 Mock 响应。 */
    const mockResponse = xhrMockResponseMap.get(this);
    if (!mockResponse) {
      return originalGetAllResponseHeaders.call(this);
    }
    if (this.readyState < XMLHttpRequest.HEADERS_RECEIVED) {
      return '';
    }
    return Object.entries(mockResponse.headers)
      .filter(([name]) => !isForbiddenPageResponseHeader(name))
      .map(([name, value]) => `${name.toLowerCase()}: ${value}\r\n`)
      .join('');
  };

  XMLHttpRequest.prototype.open = function open(
    this: XMLHttpRequest,
    method: string,
    url: string | URL,
    isAsync: boolean = true,
    username?: string | null,
    password?: string | null,
  ) {
    // 记录 URL、方法与空请求头，send 阶段才能拿到完整上下文；重复 open 会重置此前收集的数据。
    xhrRequestMap.set(this, {
      url: toAbsoluteUrl(String(url)),
      method: method.toUpperCase(),
      // XHR 规范按 ToBoolean 处理该参数，这里保持一致，避免 0 / '' 等假值被当成异步
      isAsync: Boolean(isAsync),
      headerEntries: [],
      headersFlushed: false,
    });
    return originalOpen.call(this, method, url, isAsync, username, password);
  };

  XMLHttpRequest.prototype.setRequestHeader = function setRequestHeader(
    this: XMLHttpRequest,
    name: string,
    value: string,
  ) {
    /** 当前 XHR 的请求元信息。 */
    const request = xhrRequestMap.get(this);
    // 非 OPENED 状态或未记录上下文时透传原生方法，保留浏览器的 InvalidStateError 等异常语义
    if (!request || this.readyState !== XMLHttpRequest.OPENED) {
      return originalSetRequestHeader.call(this, name, value);
    }
    // 关键步骤：先缓存请求头，等 send 阶段完成规则匹配与 set/append/remove 改写后再统一回放
    request.headerEntries.push({ name: String(name), value: String(value) });
  };

  XMLHttpRequest.prototype.send = function send(
    this: XMLHttpRequest,
    body?: Document | XMLHttpRequestBodyInit | null,
  ) {
    if (this.readyState !== XMLHttpRequest.OPENED) {
      return originalSend.call(this, body);
    }
    /** open / setRequestHeader 阶段记录的请求上下文。 */
    const requestMetadata = xhrRequestMap.get(this);
    /** open 阶段记录的请求 URL。 */
    const url = requestMetadata?.url ?? '';
    /** open 阶段记录的请求方法。 */
    const method = requestMetadata?.method ?? HttpMethod.Get;
    /** URL + 方法初筛命中的页面补丁规则。 */
    const candidateRules = withoutSseMockActions(bridge.resolveCandidateRules(url, method));

    // 关键步骤：同步 XHR 必须在 send 返回前拿到响应，而页面补丁处理全为异步；
    // 先原样回放页面设置的请求头再放行，宁可规则不生效也不破坏页面。
    if (requestMetadata && !requestMetadata.isAsync) {
      flushXhrHeaders(this, requestMetadata, requestMetadata.headerEntries);
      if (candidateRules.length > 0) {
        console.warn(`${LOG_PREFIX} 同步 XMLHttpRequest 不支持页面补丁规则，已原样放行：`, url);
        bridge.reportRuleHits(resolveSyncXhrSkippedHits(candidateRules, url, method, Date.now()));
      }
      return originalSend.call(this, body);
    }

    /**
     * 依据（已完成请求体二次过滤的）命中规则执行 Mock / 延迟 / 请求改写 / 真实发送。
     * @param activeRules 请求体条件也已命中的规则集
     */
    const proceed = (activeRules: RequestPagePatchRule[]): void => {
      /** 本次请求的执行计划；命中记录与执行动作同源，不再事后推导。 */
      const plan = resolvePagePlan(activeRules, url, method, Date.now());
      const {
        mock: mockRule,
        delay: delayRule,
        modifyRequestHeaders,
        modifyRequestBody: modifyRequestBodyRule,
      } = plan;
      // XHR 无 no-cors 语义，影子请求失败也会照常把响应交给动态函数改写，Mock 必定应用
      bridge.reportRuleHits([...plan.hits, ...(plan.mockHit ? [plan.mockHit] : [])]);
      /** 延迟规则对应的请求前等待时长。XHR 不暴露可替换的响应流，因此仅模拟网络延迟与上行带宽。 */
      const totalDelayMs = delayRule
        ? getNetworkRequestDelayMs(delayRule, getRequestBodyByteLength(body))
        : 0;
      /** 页面原始设置的有序请求头列表。 */
      const baseHeaderEntries = requestMetadata?.headerEntries ?? [];
      /** 应用请求头改写后的最终有序请求头列表。 */
      const finalHeaderEntries =
        modifyRequestHeaders && modifyRequestHeaders.length > 0
          ? applyRequestHeaderModifications(
              baseHeaderEntries,
              modifyRequestHeaders,
              resolveDynamicVariables,
            )
          : baseHeaderEntries;
      /** 供动态函数读取的最终请求头映射。 */
      const finalHeaderRecord = headerEntriesToRecord(finalHeaderEntries);

      // 关键步骤：命中非 SSE Mock 时伪造 XHR 完成态并派发事件，短路 Mock 不发起真实请求
      if (mockRule && mockRule.delivery === MockResponseDelivery.Buffered) {
        /**
         * 让伪造的 XHR 完成，并保持与静态 Mock 相同的事件顺序。
         * @param mockBody 最终交给页面代码的响应体
         * @param realResponse 「基于真实响应」模式下影子实例拿到的真实响应；短路 Mock 为 undefined
         */
        const dispatchMockResponse = (
          mockBody: string,
          realResponse?: XhrMockResponseState,
        ): void => {
          setTimeout(() => {
            // 基于真实响应时，状态码沿用真实响应，规则配置的响应头覆盖/追加到真实响应头之上
            /** 当前 Mock 的完整响应状态。 */
            const mockResponse: XhrMockResponseState =
              realResponse || isPassthroughMock(mockRule)
                ? {
                    ...(realResponse ?? { url, status: 0, statusText: '', headers: {}, body: '' }),
                    headers: mergePageResponseHeaders(
                      realResponse?.headers ?? {},
                      mockRule.responseHeaders,
                      resolveDynamicVariables,
                    ),
                    body: mockBody,
                  }
                : {
                    url,
                    status: mockRule.statusCode,
                    statusText: mockRule.statusText ?? '',
                    headers: buildMockResponseHeaders(mockRule),
                    body: mockBody,
                  };
            xhrMockResponseMap.set(this, mockResponse);
            Object.defineProperty(this, 'readyState', {
              configurable: true,
              value: XMLHttpRequest.HEADERS_RECEIVED,
            });
            Object.defineProperty(this, 'status', {
              configurable: true,
              value: mockResponse.status,
            });
            Object.defineProperty(this, 'statusText', {
              configurable: true,
              value: mockResponse.statusText,
            });
            Object.defineProperty(this, 'responseURL', {
              configurable: true,
              value: mockResponse.url,
            });
            this.dispatchEvent(new Event('readystatechange'));
            Object.defineProperty(this, 'readyState', {
              configurable: true,
              value: XMLHttpRequest.LOADING,
            });
            this.dispatchEvent(new Event('readystatechange'));
            /** 按 responseType 转换后的响应值。 */
            let response: unknown = mockBody;
            if (this.responseType === 'json') {
              try {
                response = JSON.parse(mockBody) as unknown;
              } catch {
                response = null;
              }
            } else if (this.responseType === 'blob') {
              // 规则构造的响应头用规范大小写，真实响应头一律小写，因此按忽略大小写查找
              response = new Blob([mockBody], {
                type:
                  Object.entries(mockResponse.headers).find(
                    ([headerName]) => headerName.toLowerCase() === HTTP_HEADER_CONTENT_TYPE,
                  )?.[1] ?? '',
              });
            } else if (this.responseType === 'arraybuffer') {
              response = new TextEncoder().encode(mockBody).buffer;
            } else if (this.responseType === 'document') {
              response = null;
            }
            Object.defineProperty(this, 'readyState', { value: XMLHttpRequest.DONE });
            if (this.responseType === '' || this.responseType === 'text') {
              Object.defineProperty(this, 'responseText', {
                configurable: true,
                value: mockBody,
              });
            }
            Object.defineProperty(this, 'response', {
              configurable: true,
              value: response,
            });
            Object.defineProperty(this, 'responseXML', {
              configurable: true,
              value: null,
            });
            this.dispatchEvent(new Event('readystatechange'));
            this.dispatchEvent(new Event('load'));
            this.dispatchEvent(new Event('loadend'));
          }, totalDelayMs);
        };
        // 基于真实响应：由影子实例发出真实请求，拿到响应后再交给动态函数改写
        if (isPassthroughMock(mockRule)) {
          void readXhrBodyText(body).then(async (requestBody) => {
            /** 经过请求体改写后的最终请求体。 */
            const resolvedBody = await resolveXhrRequestBody(
              modifyRequestBodyRule,
              body,
              finalHeaderRecord,
              url,
              method,
            );
            /** 影子实例拿到的真实响应（已应用请求头与请求体改写）。 */
            const realResponse = await sendShadowXhr(
              requestMetadata,
              finalHeaderEntries,
              resolvedBody,
              this,
            );
            /** 动态函数改写后的响应体。 */
            const mockBody = await executeDynamicMock(
              mockRule,
              createDynamicRequestContext(
                url,
                method,
                finalHeaderRecord,
                typeof resolvedBody === 'string' ? resolvedBody : requestBody,
              ),
              createDynamicResponseContext(
                realResponse.url,
                realResponse.status,
                realResponse.statusText,
                realResponse.headers,
                realResponse.body,
              ),
            );
            dispatchMockResponse(mockBody, realResponse);
          });
          return;
        }
        if (mockRule.mode === MockResponseMode.Dynamic) {
          void readXhrBodyText(body).then(async (requestBody) => {
            /** 动态 Mock 函数生成的响应体。 */
            const mockBody = await resolveMockBody(
              mockRule,
              createDynamicRequestContext(
                url,
                requestMetadata?.method ?? HttpMethod.Get,
                headerEntriesToRecord(baseHeaderEntries),
                requestBody,
              ),
            );
            dispatchMockResponse(mockBody);
          });
        } else {
          dispatchMockResponse(resolveDynamicVariables(mockRule.body));
        }
        return;
      }

      /** 当前 XHR 实例引用，供异步回调内回放请求头并调用原始 send。 */
      const xhr = this;
      /**
       * 写入最终请求头并调用原始 send；若等待期间实例已被中断则放弃发送。
       * @param realBody 最终请求体
       */
      const sendWithHeaders = (realBody?: Document | XMLHttpRequestBodyInit | null): void => {
        if (xhr.readyState !== XMLHttpRequest.OPENED) {
          return;
        }
        flushXhrHeaders(xhr, requestMetadata, finalHeaderEntries);
        originalSend.call(xhr, realBody);
      };
      /**
       * 按累计延迟发出真实请求。
       * @param realBody 最终请求体
       */
      const dispatchSend = (realBody?: Document | XMLHttpRequestBodyInit | null): void => {
        if (totalDelayMs > 0) {
          setTimeout(() => sendWithHeaders(realBody), totalDelayMs);
        } else {
          sendWithHeaders(realBody);
        }
      };

      // 关键步骤：命中请求体改写规则时，算出新请求体后再回放请求头并发送
      if (modifyRequestBodyRule && methodSupportsRequestBody(method)) {
        void resolveXhrRequestBody(
          modifyRequestBodyRule,
          body,
          finalHeaderRecord,
          url,
          method,
        ).then(dispatchSend);
        return;
      }

      dispatchSend(body);
    };

    // 含请求体匹配条件时，先读取一次请求体做二次过滤再执行；否则直接沿用初筛结果
    if (rulesNeedBody(candidateRules)) {
      void readXhrBodyText(body).then((bodyText) =>
        proceed(filterRulesByBody(candidateRules, bodyText)),
      );
      return;
    }
    proceed(candidateRules);
  };
}
