import { DnrRequestMethod, DnrResourceType, DnrRuleActionType } from '../enums/dnr';

/** declarativeNetRequest 自动分配规则 ID 的起始偏移，避免与低位手工 ID 冲突。 */
export const DNR_RULE_ID_OFFSET = 1000;

/** Chrome DNR 规则 ID 合法下限。 */
export const DNR_MIN_RULE_ID = 1;

/** Chrome DNR 规则优先级合法下限。 */
export const DNR_MIN_PRIORITY = 1;

/** Chrome DNR 规则省略 `priority` 时采用的默认优先级。 */
export const DNR_DEFAULT_PRIORITY = 1;

/** Chrome DNR 32 位有符号正整数上限（适用于 `id` 与 `priority`）。 */
export const DNR_MAX_INT32 = 2_147_483_647;

/** 表示非标签页请求（如 Service Worker / 后台请求）的哨兵 ID，对应 `chrome.tabs.TAB_ID_NONE`。 */
export const DNR_TAB_ID_NONE = -1;

/** `URLTransform.port` 非空时允许的最小端口号。 */
export const DNR_PORT_MIN = 1;

/** `URLTransform.port` 非空时允许的最大端口号。 */
export const DNR_PORT_MAX = 65535;

/** `URLTransform.scheme` 允许的目标协议白名单（含 Chrome 原生支持的 `ftp`）。 */
export const DNR_ALLOWED_TRANSFORM_SCHEMES = [
  'http',
  'https',
  'chrome-extension',
  'ftp',
] as const;

/** `redirect.url` 允许的目标 URL 协议白名单（显式排除 `javascript:` 等危险协议）。 */
export const DNR_ALLOWED_REDIRECT_PROTOCOLS = [
  'http:',
  'https:',
  'chrome-extension:',
] as const;

/** `allowAllRequests` 动作唯一允许搭配的资源类型集合。 */
export const DNR_ALLOW_ALL_REQUESTS_RESOURCE_TYPES = [
  DnrResourceType.MainFrame,
  DnrResourceType.SubFrame,
] as const;

/** `URLTransform` 中传入 `""` 表示清空该 URL 段的字段名列表。 */
export const DNR_TRANSFORM_CLEARABLE_FIELDS = [
  'port',
  'path',
  'query',
  'fragment',
  'username',
  'password',
] as const;

/** 全部 15 种 DNR 资源类型有序列表。 */
export const DNR_ALL_RESOURCE_TYPES: readonly DnrResourceType[] = Object.values(DnrResourceType);

/** 全部 9 种 DNR 请求方法有序列表。 */
export const DNR_ALL_REQUEST_METHODS: readonly DnrRequestMethod[] = Object.values(DnrRequestMethod);

/** 全部 6 种 DNR 动作类型有序列表。 */
export const DNR_ALL_ACTION_TYPES: readonly DnrRuleActionType[] = Object.values(DnrRuleActionType);
