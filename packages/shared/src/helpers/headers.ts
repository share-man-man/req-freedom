import { APPENDABLE_REQUEST_HEADERS } from '../constants/http';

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
