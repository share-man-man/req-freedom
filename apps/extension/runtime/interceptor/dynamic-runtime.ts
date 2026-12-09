import type {
  DynamicMockResponseAction,
  MockResponseAction,
  SseMockResponseAction,
} from '@req-freedom/shared';
import {
  CACHE_CONTROL_NO_CACHE,
  DEFAULT_MOCK_CONTENT_TYPE,
  HTTP_HEADER_CACHE_CONTROL,
  HTTP_HEADER_CONTENT_TYPE,
  isForbiddenPageResponseHeader,
  LOG_PREFIX,
  MOCK_BODY_TYPE_CONTENT_TYPES,
  MockResponseDelivery,
  MockResponseMode,
  SSE_CONTENT_TYPE,
} from '@req-freedom/shared';
import {
  resolveDynamicVariables,
  resolveDynamicVariablesInRecord,
  tryParseJson,
  type HeaderEntry,
} from '@req-freedom/core';

/** 动态 Mock 与动态改请求体函数可读取的请求快照。 */
export interface DynamicRequestContext {
  /** 请求的绝对 URL。 */
  url: string;
  /** HTTP 方法（大写）。 */
  method: string;
  /** 页面代码在请求发出前设置的请求头。 */
  headers: Record<string, string>;
  /** URL 查询参数；同名参数保留最后一个值。 */
  query: Record<string, string>;
  /** 请求体的文本形式；无法读取的流式请求体回退为空字符串。 */
  body: string;
  /** 请求体为合法 JSON 时的解析结果。 */
  json?: unknown;
}

/**
 * 「基于真实响应」的 Mock 中，动态函数额外获得的响应快照。
 *
 * 仅在 Mock 动作开启 passthrough 时提供；短路 Mock 不产生真实请求，该入参为 undefined。
 */
export interface DynamicResponseContext {
  /** 真实响应的最终 URL（重定向后的地址）。 */
  url: string;
  /** HTTP 状态码；网络失败时为 0。 */
  status: number;
  /** HTTP 状态说明。 */
  statusText: string;
  /** 状态码是否落在 2xx。 */
  ok: boolean;
  /** 真实响应头，键为小写 Header 名。 */
  headers: Record<string, string>;
  /** 响应体的文本形式。 */
  body: string;
  /** 响应体为合法 JSON 时的解析结果。 */
  json?: unknown;
}

/**
 * 将 Headers 转为可安全传给动态函数的普通对象。
 * @param headers 浏览器 Headers 对象
 * @returns 小写 Header 名称与值组成的普通对象
 */
export function headersToRecord(headers: Headers): Record<string, string> {
  /** 动态函数可读取的请求头映射。 */
  const record: Record<string, string> = {};
  headers.forEach((value, name) => {
    record[name] = value;
  });
  return record;
}

/**
 * 将浏览器 Headers 转换为可供核心引擎改写的有序请求头列表。
 * @param headers 浏览器 Headers 对象
 * @returns 有序请求头条目数组
 */
export function headersToEntries(headers: Headers): HeaderEntry[] {
  /** 转换得到的请求头条目数组。 */
  const entries: HeaderEntry[] = [];
  headers.forEach((value, name) => {
    entries.push({ name, value });
  });
  return entries;
}

/**
 * 将改写后的有序请求头列表组装为浏览器 Headers 对象。
 * @param entries 有序请求头列表
 * @returns 可传给 fetch 的 Headers 实例
 */
export function entriesToBrowserHeaders(entries: readonly HeaderEntry[]): Headers {
  /** 最终写入 fetch init 的浏览器 Headers 实例。 */
  const headers = new Headers();
  for (const entry of entries) {
    try {
      headers.append(entry.name, entry.value);
    } catch {
      // 忽略包含非法字符的请求头条目，不影响其余请求头正常发送。
    }
  }
  return headers;
}

/**
 * 把 XHR 的原始响应头文本解析成普通对象。
 * @param raw getAllResponseHeaders 返回的 CRLF 分隔文本
 * @returns 小写 Header 名与值组成的映射
 */
export function parseRawResponseHeaders(raw: string): Record<string, string> {
  /** 解析后的响应头映射。 */
  const record: Record<string, string> = {};
  for (const line of raw.split('\r\n')) {
    /** Header 名与值的分隔位置。 */
    const separatorIndex = line.indexOf(':');
    if (separatorIndex <= 0) {
      continue;
    }
    record[line.slice(0, separatorIndex).trim().toLowerCase()] = line
      .slice(separatorIndex + 1)
      .trim();
  }
  return record;
}

/**
 * 构造传给动态函数的请求快照。
 * @param url 请求的绝对 URL
 * @param method HTTP 方法
 * @param headers 请求头映射
 * @param body 请求体文本
 * @param baseUrl 解析相对 URL 时使用的基准地址；浏览器中默认使用当前页面地址
 * @returns 供用户函数读取的请求信息
 */
export function createDynamicRequestContext(
  url: string,
  method: string,
  headers: Record<string, string>,
  body: string,
  baseUrl = typeof window !== 'undefined' ? window.location.href : undefined,
): DynamicRequestContext {
  /** 当前 URL 的查询参数映射。 */
  const query: Record<string, string> = {};
  try {
    /** 解析后的请求 URL。 */
    const parsedUrl = baseUrl ? new URL(url, baseUrl) : new URL(url);
    parsedUrl.searchParams.forEach((value, name) => {
      query[name] = value;
    });
  } catch {
    // URL 已在匹配前绝对化；这里仅防御性回退为空查询参数。
  }
  /** 请求体 JSON 解析结果。 */
  const parsedBody = body ? tryParseJson(body) : { ok: false as const };
  return {
    url,
    method: method.toUpperCase(),
    headers,
    query,
    body,
    ...(parsedBody.ok ? { json: parsedBody.value } : {}),
  };
}

/**
 * 构造传给动态函数的响应快照。
 * @param url 真实响应的最终 URL
 * @param status HTTP 状态码
 * @param statusText HTTP 状态说明
 * @param headers 真实响应头（键为小写 Header 名）
 * @param body 响应体文本
 * @returns 供用户函数读取的响应信息
 */
export function createDynamicResponseContext(
  url: string,
  status: number,
  statusText: string,
  headers: Record<string, string>,
  body: string,
): DynamicResponseContext {
  /** 响应体 JSON 解析结果。 */
  const parsedBody = body ? tryParseJson(body) : { ok: false as const };
  return {
    url,
    status,
    statusText,
    ok: status >= 200 && status < 300,
    headers,
    body,
    ...(parsedBody.ok ? { json: parsedBody.value } : {}),
  };
}

/**
 * 在当前 JS 执行上下文中编译并调用用户填写的完整 JavaScript 函数表达式。
 *
 * 用户代码刻意在 MAIN world 执行，以便拥有与页面脚本一致的上下文；只应执行用户信任的代码。
 * @param paramNames 函数形参名称列表（如 `['req', 'res']`）
 * @param functionCode 用户填写的完整函数代码（兼容普通与 async 函数）
 * @param args 传递给用户函数的实参列表
 * @returns 用户函数执行结果（若返回 Promise 会自动等待）
 */
async function executeDynamicFunction<TArgs extends readonly unknown[]>(
  paramNames: readonly string[],
  functionCode: string,
  args: TArgs,
): Promise<unknown> {
  // 括号包成函数表达式后立即调用，兼容普通函数、箭头函数与 async 函数
  /** 由用户函数体编译得到的调用入口。 */
  const execute = new Function(
    ...paramNames,
    `"use strict"; return (\n${functionCode}\n)(${paramNames.join(', ')});`,
  ) as (...fnArgs: TArgs) => unknown;
  return execute(...args);
}

/**
 * 运行动态 Mock 函数并将返回值转换为响应体文本。
 *
 * 基于真实响应改写时，函数异常或未返回值都保留真实响应体，避免一处笔误就把页面数据打空；
 * 短路 Mock 没有可回退的真实响应，仍以结构化错误对象暴露问题。
 * @param rule 命中的动态 Mock 规则
 * @param request 传入用户代码的请求快照
 * @param response 「基于真实响应」模式下的真实响应快照；短路 Mock 为 undefined
 * @returns 字符串响应体；对象与其他 JSON 值会自动序列化
 */
export async function executeDynamicMock(
  rule: DynamicMockResponseAction,
  request: DynamicRequestContext,
  response?: DynamicResponseContext,
): Promise<string> {
  try {
    /** 用户函数返回的原始值。 */
    const result = await executeDynamicFunction(['req', 'res'], rule.functionCode, [
      request,
      response,
    ]);
    if (typeof result === 'string') {
      return result;
    }
    // 基于真实响应时，不返回值约定为「不改写」，与动态改请求体的语义保持一致
    if (result === undefined && response) {
      return response.body;
    }
    /** JSON.stringify(undefined) 会返回 undefined，响应体应稳定回退为空文本。 */
    const serialized = JSON.stringify(result);
    return serialized ?? '';
  } catch (error) {
    /** 便于开发者在页面控制台定位函数执行错误。 */
    const message = error instanceof Error ? error.message : String(error);
    console.error(`${LOG_PREFIX} 动态 Mock 函数执行失败：`, error);
    if (response) {
      return response.body;
    }
    return JSON.stringify({ error: 'ReqFreedom dynamic mock execution failed', message });
  }
}

/**
 * 根据 Mock 规则生成响应体；静态模式不执行任何用户代码。
 * @param rule 命中的 Mock 规则
 * @param request 动态模式使用的请求快照
 * @returns 可直接传给 Response / XHR 的响应体文本
 */
export async function resolveMockBody(
  rule: Exclude<MockResponseAction, SseMockResponseAction>,
  request: DynamicRequestContext,
): Promise<string> {
  return rule.mode === MockResponseMode.Dynamic
    ? executeDynamicMock(rule, request)
    : resolveDynamicVariables(rule.body);
}

/**
 * 执行动态改请求体函数并将返回值转换为最终请求体文本。
 *
 * 函数异常、未返回值或无法序列化时均保留原请求体，避免调试规则意外发送空请求。
 * @param functionCode 用户填写的完整 JavaScript 函数（如 function modify(req){...}）
 * @param request 传入用户代码的请求快照
 * @param originalBody 原始请求体文本
 * @returns 最终要发送的请求体文本
 */
export async function executeDynamicRequestBody(
  functionCode: string,
  request: DynamicRequestContext,
  originalBody: string,
): Promise<string> {
  try {
    /** 用户函数返回的原始值。 */
    const result = await executeDynamicFunction(['req'], functionCode, [request]);
    if (result === undefined) {
      return originalBody;
    }
    if (typeof result === 'string') {
      return result;
    }
    /** 对象与其他 JSON 值使用标准序列化，无法序列化时回退原请求体。 */
    const serialized = JSON.stringify(result);
    return serialized ?? originalBody;
  } catch (error) {
    console.error(`${LOG_PREFIX} 动态改请求体函数执行失败：`, error);
    return originalBody;
  }
}

/**
 * 构造 Fetch 与 XHR 共用的 Mock 响应头。
 * @param rule 命中的 Mock 动作
 * @returns 补齐默认 Content-Type 并解析动态变量后的响应头
 */
export function buildMockResponseHeaders(rule: MockResponseAction): Record<string, string> {
  /** 静态模式按响应体类型推导 Content-Type，动态模式回落到默认 JSON。 */
  const contentType =
    rule.delivery === MockResponseDelivery.Sse
      ? SSE_CONTENT_TYPE
      : rule.mode === MockResponseMode.Static
        ? MOCK_BODY_TYPE_CONTENT_TYPES[rule.bodyType]
        : DEFAULT_MOCK_CONTENT_TYPE;
  /** 解析动态变量后的显式响应头。 */
  const resolvedHeaders = rule.responseHeaders
    ? resolveDynamicVariablesInRecord(rule.responseHeaders)
    : {};
  /** 显式配置的 Content-Type，忽略 Header 名大小写。 */
  const explicitContentType = Object.entries(resolvedHeaders).find(
    ([name]) => name.toLowerCase() === HTTP_HEADER_CONTENT_TYPE,
  )?.[1];
  /** 过滤空白头名与受保护响应头、并移除不同大小写 Content-Type 后的其余响应头。 */
  const remainingHeaders = Object.fromEntries(
    Object.entries(resolvedHeaders)
      .map(([name, value]) => [name.trim(), value] as const)
      .filter(
        ([name]) =>
          name !== '' &&
          !isForbiddenPageResponseHeader(name) &&
          name.toLowerCase() !== HTTP_HEADER_CONTENT_TYPE,
      ),
  );
  return {
    ...remainingHeaders,
    ...(rule.delivery === MockResponseDelivery.Sse &&
    !Object.keys(remainingHeaders).some((name) => name.toLowerCase() === HTTP_HEADER_CACHE_CONTROL)
      ? { 'Cache-Control': CACHE_CONTROL_NO_CACHE }
      : {}),
    'Content-Type':
      rule.delivery === MockResponseDelivery.Sse ? contentType : (explicitContentType ?? contentType),
  };
}

/**
 * 将普通响应头键值表安全转为浏览器 Headers 对象，跳过受保护头与非法条目。
 * @param record 响应头键值映射
 * @returns 可直接传给 Response 构造器的 Headers 对象
 */
export function toBrowserHeaders(record: Readonly<Record<string, string>>): Headers {
  /** 最终写入 Response 的浏览器 Headers 实例。 */
  const headers = new Headers();
  for (const [name, value] of Object.entries(record)) {
    /** 清理首尾空白后的响应头名称。 */
    const trimmedName = name.trim();
    if (!trimmedName || isForbiddenPageResponseHeader(trimmedName)) {
      continue;
    }
    try {
      headers.set(trimmedName, value);
    } catch {
      // 忽略包含非法字符的响应头条目，避免单条配置错误导致整个 Mock 响应构造失败。
    }
  }
  return headers;
}

/**
 * 在「基于真实响应改写」模式下，把规则配置的响应头覆盖或追加到真实 fetch 响应头上。
 * @param realHeaders 服务端返回的原始 Headers
 * @param overrides 规则配置的附加响应头
 * @returns 合并后的 Headers 对象
 */
export function buildPassthroughFetchHeaders(
  realHeaders: Headers,
  overrides: Readonly<Record<string, string>> | undefined,
): Headers {
  /** 克隆自真实响应的 Headers 副本。 */
  const merged = new Headers(realHeaders);
  if (!overrides) {
    return merged;
  }
  /** 解析动态变量后的附加响应头映射。 */
  const resolved = resolveDynamicVariablesInRecord(overrides);
  for (const [name, value] of Object.entries(resolved)) {
    /** 清理首尾空白后的响应头名称。 */
    const trimmedName = name.trim();
    if (!trimmedName || isForbiddenPageResponseHeader(trimmedName)) {
      continue;
    }
    try {
      merged.set(trimmedName, value);
    } catch {
      // 忽略浏览器拒绝的响应头名称或值，保持其余响应头正常生效。
    }
  }
  return merged;
}
