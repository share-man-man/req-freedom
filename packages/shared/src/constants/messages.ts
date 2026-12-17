/** MAIN world 拦截脚本请求与 ISOLATED world bridge 建立私有 MessagePort 的握手来源。 */
export const PAGE_MESSAGE_CHANNEL_REQUEST_SOURCE = 'req-freedom:page-channel-request';

/** bridge 通过私有 MessagePort 向 MAIN world 推送规则的消息类型。 */
export const PAGE_PORT_MSG_RULES = 'req-freedom:page-rules';

/** MAIN world 通过私有 MessagePort 上报页面补丁命中的消息类型。 */
export const PAGE_PORT_MSG_RULE_HITS = 'req-freedom:page-rule-hits';

/** MAIN world 通过私有端口上报新手动 SSE 连接的消息类型。 */
export const PAGE_PORT_MSG_SSE_SESSION_OPENED = 'req-freedom:sse-session-opened';

/** MAIN world 通过私有端口上报手动 SSE 连接状态变化的消息类型。 */
export const PAGE_PORT_MSG_SSE_SESSION_UPDATED = 'req-freedom:sse-session-updated';

/** bridge 通过私有端口请求 MAIN world 发送下一条 SSE 事件的消息类型。 */
export const PAGE_PORT_MSG_SSE_SEND_NEXT = 'req-freedom:sse-send-next';

/** MAIN world 通过私有端口返回手动 SSE 命令结果的消息类型。 */
export const PAGE_PORT_MSG_SSE_COMMAND_RESULT = 'req-freedom:sse-command-result';

/** 桥接脚本把页面补丁命中转交 background 的消息类型。 */
export const RUNTIME_MSG_RULE_HIT = 'req-freedom:rule-hit';

/** popup 向当前标签页 bridge 查询手动 SSE 会话的消息类型。 */
export const RUNTIME_MSG_LIST_SSE_SESSIONS = 'req-freedom:list-sse-sessions';

/** popup 经当前标签页 bridge 请求手动发送下一条 SSE 事件的消息类型。 */
export const RUNTIME_MSG_SSE_SEND_NEXT = 'req-freedom:sse-send-next';

/** bridge 通知 popup 当前页面的手动 SSE 会话发生变化。 */
export const RUNTIME_MSG_SSE_SESSION_CHANGED = 'req-freedom:sse-session-changed';

/** popup 向 background 查询当前标签页命中摘要的消息类型。 */
export const RUNTIME_MSG_GET_RULE_HIT_SUMMARY = 'req-freedom:get-rule-hit-summary';

/** popup 通知 background 清空当前标签页命中日志的消息类型。 */
export const RUNTIME_MSG_CLEAR_RULE_HITS = 'req-freedom:clear-rule-hits';

/** 请求日志视图向 background 查询某个标签页完整命中日志的消息类型。 */
export const RUNTIME_MSG_GET_RULE_HIT_LOG = 'req-freedom:get-rule-hit-log';

/** 请求日志视图向 background 查询当前仍有命中日志的标签页列表的消息类型。 */
export const RUNTIME_MSG_LIST_RULE_HIT_TABS = 'req-freedom:list-rule-hit-tabs';

/**
 * 桥接内容脚本向 background 请求自身标签上下文（tabId / windowId / groupId）的消息类型。
 *
 * 内容脚本拿不到自己的 tabId，需由 background 从 sender.tab 读取后回传，
 * 才能按规则作用域过滤要推送给页面的规则。
 */
export const RUNTIME_MSG_GET_SCOPE_CONTEXT = 'req-freedom:get-scope-context';

/**
 * background 主动向某个标签推送最新作用域上下文的消息类型。
 *
 * 标签被移入 / 移出分组、或在窗口间移动后，其 groupId / windowId 会变化，
 * background 监听到后把新的上下文推给对应标签，让页面补丁通道的规则过滤保持实时。
 */
export const RUNTIME_MSG_SCOPE_CONTEXT_CHANGED = 'req-freedom:scope-context-changed';

/** options 页面请求 background 立即重新连接本地 MCP WebSocket Bridge 的消息类型。 */
export const RUNTIME_MSG_MCP_RECONNECT = 'req-freedom:mcp-reconnect';
