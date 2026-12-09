import { MockBodyType } from '../enums/rule';

/** 合法 HTTP Mock 响应状态码下限（Fetch `new Response` 仅接受 200-599，1xx 会抛 RangeError）。 */
export const HTTP_STATUS_MIN = 200;

/** 合法 HTTP 响应状态码上限。 */
export const HTTP_STATUS_MAX = 599;

/** 不允许携带响应体的 HTTP 状态码，重建 Response 时响应体必须为 null。 */
export const NULL_BODY_STATUSES: ReadonlySet<number> = new Set([204, 205, 304]);

/** SSE 响应必须使用的 MIME 类型。 */
export const SSE_CONTENT_TYPE = 'text/event-stream; charset=utf-8';

/** HTTP 规范中的 Content-Type 头名称（小写，便于忽略大小写比对）。 */
export const HTTP_HEADER_CONTENT_TYPE = 'content-type';

/** HTTP 规范中的 Cache-Control 头名称（小写，便于忽略大小写比对）。 */
export const HTTP_HEADER_CACHE_CONTROL = 'cache-control';

/** HTTP 规范中的 Content-Length 头名称（小写，便于忽略大小写比对）。 */
export const HTTP_HEADER_CONTENT_LENGTH = 'content-length';

/** SSE 响应缺省使用的 Cache-Control 值。 */
export const CACHE_CONTROL_NO_CACHE = 'no-cache';

/** 各静态响应体类型对应的 Content-Type。 */
export const MOCK_BODY_TYPE_CONTENT_TYPES: Record<MockBodyType, string> = {
  [MockBodyType.Json]: 'application/json',
  [MockBodyType.Text]: 'text/plain',
  [MockBodyType.Html]: 'text/html',
  [MockBodyType.Xml]: 'application/xml',
  [MockBodyType.JavaScript]: 'text/javascript',
  [MockBodyType.Css]: 'text/css',
};

/** Mock 响应的默认 Content-Type（缺省 bodyType 与动态模式回落到此）。 */
export const DEFAULT_MOCK_CONTENT_TYPE = MOCK_BODY_TYPE_CONTENT_TYPES[MockBodyType.Json];

/**
 * declarativeNetRequest 允许对「请求头」执行 append 操作的白名单（全部小写）。
 *
 * Chrome 规定：只有这些天然可多值的请求头才能用 append 追加，
 * 其余自定义头（如 X-AA）在 Chromium 校验阶段会被直接拒绝注册，必须改用 set。
 * 参考：https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest#type-HeaderInfo
 */
export const APPENDABLE_REQUEST_HEADERS: readonly string[] = [
  'accept',
  'accept-encoding',
  'accept-language',
  'access-control-request-headers',
  'cache-control',
  'connection',
  'content-language',
  'cookie',
  'forwarded',
  'if-match',
  'if-none-match',
  'keep-alive',
  'range',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'user-agent',
  'via',
  'want-digest',
  'x-forwarded-for',
];
