import { APPENDABLE_REQUEST_HEADERS, HTTP_STATUS_MAX, HTTP_STATUS_MIN } from '../constants/http';

/** RFC 9110 HTTP Header 名称（token）合法字符模式。 */
const HTTP_HEADER_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

/** HTTP Header 值与 statusText 禁止包含的控制字符（NUL / CR / LF）。 */
const HTTP_HEADER_VALUE_FORBIDDEN_PATTERN = /[\0\r\n]/;

/** 非 Latin-1（超出 Fetch ByteString 范围 `U+0000..U+00FF`）字符模式。 */
const NON_LATIN1_PATTERN = /[^\u0000-\u00ff]/;

/** 非 ASCII（超出 `U+0000..U+007F`，会被 Chrome DNR `urlFilter`/`regexFilter` 拒绝）字符模式。 */
const NON_ASCII_PATTERN = /[^\u0000-\u007f]/;

/**
 * 浏览器 Fetch / XHR 规范禁止页面脚本修改的请求头名称（全部小写）。
 *
 * 页面内补丁运行在 MAIN world，对这些请求头的增删改会被浏览器静默忽略或拒绝；
 * 需要修改此类请求头时应使用网络层（DNR）通道。
 * 参考：https://fetch.spec.whatwg.org/#forbidden-request-header
 */
const FORBIDDEN_PAGE_REQUEST_HEADERS: readonly string[] = [
  'accept-charset',
  'accept-encoding',
  'access-control-request-headers',
  'access-control-request-method',
  'connection',
  'content-length',
  'cookie',
  'cookie2',
  'date',
  'dnt',
  'expect',
  'host',
  'keep-alive',
  'origin',
  'referer',
  'set-cookie',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'via',
];

/** 浏览器规范禁止页面脚本修改的请求头名称前缀（全部小写）。 */
const FORBIDDEN_PAGE_REQUEST_HEADER_PREFIXES = ['proxy-', 'sec-'] as const;

/**
 * 浏览器规范禁止页面脚本伪造或经 XHR 读取的响应头名称（全部小写）。
 *
 * 在页面内补丁构造的 Response / 伪造 XHR 中写入这些头无法写入浏览器 Cookie 存储，
 * 且 XHR 的 getResponseHeader / getAllResponseHeaders 按规范会屏蔽它们。
 */
const FORBIDDEN_PAGE_RESPONSE_HEADERS: readonly string[] = [
  'set-cookie',
  'set-cookie2',
];

/**
 * 判断某个请求头是否允许在 DNR 通道执行 append（大小写不敏感）。
 * @param header 请求头名称
 * @returns 该请求头是否在 append 白名单内
 */
export function isAppendableRequestHeader(header: string): boolean {
  return APPENDABLE_REQUEST_HEADERS.includes(header.trim().toLowerCase());
}

/**
 * 判断某个请求头是否属于浏览器禁止页面脚本修改的受保护请求头（大小写不敏感）。
 * @param header 请求头名称
 * @returns 该请求头在页面内补丁中无法生效时返回 true
 */
export function isForbiddenPageRequestHeader(header: string): boolean {
  /** 去除首尾空白并转小写的请求头名称。 */
  const normalized = header.trim().toLowerCase();
  if (!normalized) {
    return false;
  }
  return (
    FORBIDDEN_PAGE_REQUEST_HEADERS.includes(normalized) ||
    FORBIDDEN_PAGE_REQUEST_HEADER_PREFIXES.some((prefix) => normalized.startsWith(prefix))
  );
}

/**
 * 判断某个响应头是否属于页面内补丁无法生效的受保护响应头（大小写不敏感）。
 * @param header 响应头名称
 * @returns 属于页面内补丁受限响应头时返回 true
 */
export function isForbiddenPageResponseHeader(header: string): boolean {
  /** 去除首尾空白并转小写的响应头名称。 */
  const normalized = header.trim().toLowerCase();
  return normalized !== '' && FORBIDDEN_PAGE_RESPONSE_HEADERS.includes(normalized);
}

/**
 * 判断字符串是否仅包含 ASCII 字符（Chrome DNR `urlFilter` / `regexFilter` 要求纯 ASCII）。
 * @param value 待检查文本
 * @returns 全部为 ASCII 字符时返回 true
 */
export function isAsciiString(value: string): boolean {
  return !NON_ASCII_PATTERN.test(value);
}

/**
 * 判断 HTTP Header 名称是否符合 RFC 9110 token 规范（对齐浏览器 `Headers` 与 DNR 校验）。
 * @param header Header 名称
 * @returns 去除首尾空白后非空且仅含合法 token 字符时返回 true
 */
export function isValidHttpHeaderName(header: string): boolean {
  /** 去除首尾空白后的 Header 名称。 */
  const trimmed = header.trim();
  return trimmed !== '' && HTTP_HEADER_NAME_PATTERN.test(trimmed);
}

/**
 * 判断 HTTP Header 值或 `statusText` 是否满足浏览器 ByteString 与无换行/空字符约束。
 * @param value 待检查文本
 * @returns 不含 NUL/CR/LF 且全部码点不超过 U+00FF 时返回 true
 */
export function isValidHttpHeaderValue(value: string): boolean {
  return !HTTP_HEADER_VALUE_FORBIDDEN_PATTERN.test(value) && !NON_LATIN1_PATTERN.test(value);
}

/**
 * 判断 HTTP Mock 响应状态码是否为浏览器 `new Response` 可接受的整数范围（200-599）。
 * @param statusCode 待检查状态码
 * @returns 为 `[HTTP_STATUS_MIN, HTTP_STATUS_MAX]` 内的整数时返回 true
 */
export function isValidHttpStatusCode(statusCode: unknown): statusCode is number {
  return (
    typeof statusCode === 'number' &&
    Number.isInteger(statusCode) &&
    statusCode >= HTTP_STATUS_MIN &&
    statusCode <= HTTP_STATUS_MAX
  );
}
