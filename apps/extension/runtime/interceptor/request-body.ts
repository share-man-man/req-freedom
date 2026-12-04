import type { RequestBodyModification } from '@req-freedom/shared';
import {
  HTTP_HEADER_CONTENT_LENGTH,
  RequestBodyMode,
  RequestBodySourceMode,
} from '@req-freedom/shared';
import { modifyRequestBody, resolveDynamicVariables } from '@req-freedom/core';
import { createDynamicRequestContext, executeDynamicRequestBody } from './dynamic-runtime';

/** 改写请求体时提供的上下文与按需读取原请求体的回调。 */
interface ModifyRequestBodyContext {
  /** 绝对化后的请求 URL。 */
  url: string;
  /** 大写 HTTP 方法。 */
  method: string;
  /** 应用请求头改写后的请求头快照。 */
  headers: Record<string, string>;
  /** 仅在 MergeJson 或动态模式下惰性读取原始请求体文本的回调。 */
  readOriginalBody: () => Promise<string>;
}

/**
 * 尽可能计算请求体字节数，以便在发送前模拟上行带宽。
 * 流式请求体和 FormData 的 multipart 编码由浏览器生成，无法在不消费请求体的前提下精确获知，故回退为 0。
 * @param body 任意形式的请求体
 * @returns 可确定的请求体字节数；未知时返回 0
 */
export function getRequestBodyByteLength(body: unknown): number {
  if (typeof body === 'string') {
    return new TextEncoder().encode(body).byteLength;
  }
  if (typeof Blob !== 'undefined' && body instanceof Blob) {
    return body.size;
  }
  if (body instanceof ArrayBuffer) {
    return body.byteLength;
  }
  if (ArrayBuffer.isView(body)) {
    return body.byteLength;
  }
  if (body instanceof URLSearchParams) {
    return new TextEncoder().encode(body.toString()).byteLength;
  }
  return 0;
}

/**
 * 获取 fetch 请求体大小。Request 输入的 body 不可重复读取，优先使用其 Content-Length 头作保守估计。
 * @param input fetch 的第一个参数
 * @param init fetch 的可选初始化参数
 * @returns 可确定的请求体字节数；未知时返回 0
 */
export function getFetchBodyByteLength(input: RequestInfo | URL, init?: RequestInit): number {
  if (init?.body !== undefined) {
    return getRequestBodyByteLength(init.body);
  }
  if (typeof Request !== 'undefined' && input instanceof Request) {
    /** 请求头中声明的请求体大小。 */
    const contentLength = Number(input.headers.get(HTTP_HEADER_CONTENT_LENGTH));
    return Number.isFinite(contentLength) && contentLength > 0 ? contentLength : 0;
  }
  return 0;
}

/**
 * 读取 fetch 请求体的文本形式，供请求体匹配、JSON 深合并与动态函数使用。
 * init.body 优先（字符串直取，其余借 Response 解码）；否则回落到 Request 输入的克隆体，避免消费原请求。
 * @param input fetch 的第一个参数
 * @param init fetch 的可选初始化参数
 * @returns 请求体文本；无法读取时返回空串
 */
export async function readFetchBodyText(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<string> {
  if (init?.body != null) {
    if (typeof init.body === 'string') {
      return init.body;
    }
    try {
      return await new Response(init.body as BodyInit).text();
    } catch {
      return '';
    }
  }
  if (typeof Request !== 'undefined' && input instanceof Request) {
    try {
      // 克隆后再读，保证原始 Request 的 body 不被消费
      return await input.clone().text();
    } catch {
      return '';
    }
  }
  return '';
}

/**
 * 读取 XHR 请求体的文本形式，供请求体匹配、JSON 深合并与动态函数使用。
 * @param body send 收到的请求体
 * @returns 请求体文本；无法读取（如 Document）时返回空串
 */
export async function readXhrBodyText(
  body?: Document | XMLHttpRequestBodyInit | null,
): Promise<string> {
  if (body == null) {
    return '';
  }
  if (typeof body === 'string') {
    return body;
  }
  try {
    return await new Response(body as BodyInit).text();
  } catch {
    return '';
  }
}

/**
 * 统一执行 fetch 与 XHR 的请求体改写（静态 Replace / MergeJson 或动态 JavaScript 函数）。
 *
 * 静态 Replace 模式不会触发 `readOriginalBody`，避免无谓读取或克隆原始请求体。
 * @param rule 命中的请求体改写配置
 * @param context 请求元信息与惰性读取原始请求体的回调
 * @returns 最终要发送的请求体文本
 */
export async function resolveModifiedRequestBody(
  rule: RequestBodyModification,
  context: ModifyRequestBodyContext,
): Promise<string> {
  /** 是否需要读取原始请求体（动态模式或静态 JSON 深合并需要，静态整体替换不需要）。 */
  const needsOriginalBody =
    rule.sourceMode === RequestBodySourceMode.Dynamic || rule.mode === RequestBodyMode.MergeJson;
  /** 原始请求体文本；不需要时直接为空串。 */
  const originalBody = needsOriginalBody ? await context.readOriginalBody() : '';
  if (rule.sourceMode === RequestBodySourceMode.Dynamic) {
    return executeDynamicRequestBody(
      rule.functionCode ?? '',
      createDynamicRequestContext(context.url, context.method, context.headers, originalBody),
      originalBody,
    );
  }
  return modifyRequestBody(rule.mode, resolveDynamicVariables(rule.content), originalBody);
}
