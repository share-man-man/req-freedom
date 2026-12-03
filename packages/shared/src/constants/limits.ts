/** 单次浏览器会话最多保留的配置快照数量。 */
export const MAX_CONFIGURATION_HISTORY_ENTRIES = 50;

/**
 * 配置历史在 storage.session 中允许占用的字节上限。
 *
 * storage.session 总配额为 10MB 且与命中日志等其他会话数据共享，
 * 单份配置可能包含大体积 Mock 响应体，因此历史必须按字节而非仅按条数裁剪。
 */
export const MAX_CONFIGURATION_HISTORY_BYTES = 4 * 1024 * 1024;

/** 单个页面最多同时保留的可控制 SSE 连接数。 */
export const MAX_SSE_DEBUG_SESSIONS_PER_PAGE = 50;

/** bridge 等待 MAIN world 返回单步命令结果的最长时间（毫秒）。 */
export const SSE_DEBUG_COMMAND_TIMEOUT_MS = 5000;

/** 单个标签页最多保留的命中条数，超出后丢弃最早的记录。 */
export const MAX_RULE_HITS_PER_TAB = 1000;

/**
 * 同时保留命中日志的标签页上限，超出后丢弃最久未更新的标签页。
 *
 * 单标签页的条数上限约束不了标签页数量，而 storage.session 的配额（约 10MB）是全局的：
 * 长时间开着大量标签页调试时镜像会逼近配额，写入失败只能静默降级。
 */
export const MAX_TRACKED_TABS = 30;

/** 单条跨上下文消息最多接受的命中条数。 */
export const MAX_HITS_PER_MESSAGE = 100;

/** 命中记录中业务规则 ID 的最大长度。 */
export const MAX_RULE_ID_LENGTH = 256;

/** 命中记录中请求 URL 的最大长度。 */
export const MAX_URL_LENGTH = 2048;

/** 命中记录中请求方法的最大长度。 */
export const MAX_METHOD_LENGTH = 16;

/** 命中日志镜像写回 storage.session 的防抖窗口（毫秒）。 */
export const RULE_HIT_MIRROR_DEBOUNCE_MS = 1000;

/** 标签事件风暴触发 DNR session 规则重算的防抖窗口（毫秒）。 */
export const DNR_SESSION_RESYNC_DEBOUNCE_MS = 100;

/** 运行时控制台日志统一前缀。 */
export const LOG_PREFIX = '[req-freedom]';
