/** 本地 MCP WebSocket Bridge 默认监听的回环主机地址（严禁监听非回环网卡）。 */
export const MCP_BRIDGE_DEFAULT_HOST = '127.0.0.1';

/** 本地 MCP WebSocket Bridge 默认监听端口。 */
export const MCP_BRIDGE_DEFAULT_PORT = 4319;

/** 允许用户配置的最小本地回环端口（避开特权端口）。 */
export const MCP_BRIDGE_MIN_PORT = 1024;

/** 允许用户配置的最大本地回环端口。 */
export const MCP_BRIDGE_MAX_PORT = 65535;

/** 扩展 WebSocket 客户端连接的路径。 */
export const MCP_BRIDGE_WS_PATH = '/ws';

/** 本地多 MCP 进程（Proxy -> Leader Broker）内部 HTTP RPC 转发路径。 */
export const MCP_BRIDGE_RPC_PATH = '/rpc';

/** 本地 Broker 健康探测路径。 */
export const MCP_BRIDGE_HEALTH_PATH = '/health';

/** 可选 Streamable HTTP MCP 服务端点路径。 */
export const MCP_HTTP_ENDPOINT_PATH = '/mcp';

/** 扩展向本机 Broker 发送应用层心跳的间隔（毫秒；小于 MV3 SW 30s 休眠阈值以保持长连接活跃）。 */
export const MCP_BRIDGE_HEARTBEAT_INTERVAL_MS = 20_000;

/** 单次 RPC 请求等待扩展回传响应的超时时间（毫秒）。 */
export const MCP_BRIDGE_REQUEST_TIMEOUT_MS = 15_000;

/** 扩展端断线重连的初始退避延迟（毫秒）。 */
export const MCP_BRIDGE_RECONNECT_BASE_MS = 1_500;

/** 扩展端断线重连的最大退避延迟（毫秒）。 */
export const MCP_BRIDGE_RECONNECT_MAX_MS = 30_000;

/** WS Bridge 握手协议版本号。 */
export const MCP_BRIDGE_PROTOCOL_VERSION = 1;

/** 扩展端保留的最近 MCP 操作审计日志最大条数。 */
export const MCP_AUDIT_LOG_MAX_ENTRIES = 30;

/** 允许接入本地 WS Bridge 的浏览器扩展 Origin 前缀列表。 */
export const MCP_ALLOWED_EXTENSION_ORIGIN_PREFIXES = [
  'chrome-extension://',
  'moz-extension://',
] as const;

/** MCP 修改配置后写入撤销历史栈的操作标签前缀。 */
export const MCP_HISTORY_LABEL_PREFIX = 'MCP';
