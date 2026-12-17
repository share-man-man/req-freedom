import { browser } from 'wxt/browser';
import {
  MCP_AUDIT_LOG_MAX_ENTRIES,
  MCP_BRIDGE_DEFAULT_PORT,
  MCP_BRIDGE_MAX_PORT,
  MCP_BRIDGE_MIN_PORT,
  McpConnectionStatus,
  RUNTIME_MSG_MCP_RECONNECT,
  STORAGE_KEY_MCP_RUNTIME_STATE,
  STORAGE_KEY_MCP_SETTINGS,
  isPlainRecord,
  type McpAuditLogEntry,
  type McpBridgeRuntimeState,
  type McpBridgeSettings,
  type RuntimeMessage,
} from '@req-freedom/shared';
import { watchStorageKey } from './storage';

/** 默认 MCP 桥接设置（默认关闭且默认禁止动态 JS 规则）。 */
export const DEFAULT_MCP_BRIDGE_SETTINGS: McpBridgeSettings = {
  enabled: false,
  port: MCP_BRIDGE_DEFAULT_PORT,
  token: '',
  allowDynamicJs: false,
};

/** 默认 MCP 运行态快照。 */
export const DEFAULT_MCP_BRIDGE_RUNTIME_STATE: McpBridgeRuntimeState = {
  status: McpConnectionStatus.Disabled,
  auditLog: [],
};

/**
 * 净化从 storage 读出的 MCP 桥接设置，异常字段一律回落至安全默认值。
 * @param value storage 中保存的未知值
 * @returns 合法的 `McpBridgeSettings`
 */
export function parseMcpBridgeSettings(value: unknown): McpBridgeSettings {
  if (!isPlainRecord(value)) {
    return { ...DEFAULT_MCP_BRIDGE_SETTINGS };
  }
  /** 合法端口号（越界或非整数回落默认端口）。 */
  const port =
    typeof value.port === 'number' &&
    Number.isInteger(value.port) &&
    value.port >= MCP_BRIDGE_MIN_PORT &&
    value.port <= MCP_BRIDGE_MAX_PORT
      ? value.port
      : MCP_BRIDGE_DEFAULT_PORT;
  return {
    enabled: value.enabled === true,
    port,
    token: typeof value.token === 'string' ? value.token.trim() : '',
    allowDynamicJs: value.allowDynamicJs === true,
  };
}

/**
 * 净化从 `storage.session` 读出的 MCP 运行态快照。
 * @param value storage 中保存的未知值
 * @returns 合法的 `McpBridgeRuntimeState`
 */
function parseMcpBridgeRuntimeState(value: unknown): McpBridgeRuntimeState {
  if (!isPlainRecord(value)) {
    return { ...DEFAULT_MCP_BRIDGE_RUNTIME_STATE, auditLog: [] };
  }
  /** 合法的连接状态值。 */
  const status = Object.values(McpConnectionStatus).includes(value.status as McpConnectionStatus)
    ? (value.status as McpConnectionStatus)
    : McpConnectionStatus.Disabled;
  /** 净化后的审计日志条目列表。 */
  const auditLog: McpAuditLogEntry[] = Array.isArray(value.auditLog)
    ? (value.auditLog as McpAuditLogEntry[]).slice(0, MCP_AUDIT_LOG_MAX_ENTRIES)
    : [];
  return {
    status,
    ...(typeof value.connectedAt === 'number' ? { connectedAt: value.connectedAt } : {}),
    ...(typeof value.lastError === 'string' ? { lastError: value.lastError } : {}),
    ...(typeof value.lastErrorCode === 'string'
      ? { lastErrorCode: value.lastErrorCode as McpBridgeRuntimeState['lastErrorCode'] }
      : {}),
    ...(typeof value.serverVersion === 'string' ? { serverVersion: value.serverVersion } : {}),
    auditLog,
  };
}

/**
 * 使用浏览器安全随机数生成器创建 64 位十六进制高熵配对 Token。
 * @returns 随机十六进制 Token
 */
export function generateMcpToken(): string {
  /** 32 字节安全随机数缓冲区。 */
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * 读取持久化的 MCP 桥接设置。
 * @returns 已净化的 MCP 设置
 */
export async function getMcpSettings(): Promise<McpBridgeSettings> {
  /** storage 查询结果。 */
  const result = await browser.storage.local.get(STORAGE_KEY_MCP_SETTINGS);
  return parseMcpBridgeSettings(result[STORAGE_KEY_MCP_SETTINGS]);
}

/**
 * 持久化 MCP 桥接设置（触发 background 监听自动应用连接与策略变更）。
 * @param settings 待保存的完整设置
 * @returns 写入完成后的 Promise
 */
export async function saveMcpSettings(settings: McpBridgeSettings): Promise<void> {
  /** 净化后再落库的配置对象。 */
  const normalized = parseMcpBridgeSettings(settings);
  await browser.storage.local.set({ [STORAGE_KEY_MCP_SETTINGS]: normalized });
}

/**
 * 订阅 MCP 桥接设置变化。
 * @param onChange 设置变化回调
 * @returns 取消订阅函数
 */
export function watchMcpSettings(onChange: (settings: McpBridgeSettings) => void): () => void {
  return watchStorageKey('local', STORAGE_KEY_MCP_SETTINGS, (newValue) => {
    onChange(parseMcpBridgeSettings(newValue));
  });
}

/**
 * 读取当前会话的 MCP 桥接实时运行状态与审计记录。
 * @returns 运行态快照
 */
export async function getMcpRuntimeState(): Promise<McpBridgeRuntimeState> {
  /** storage.session 查询结果。 */
  const result = await browser.storage.session.get(STORAGE_KEY_MCP_RUNTIME_STATE);
  return parseMcpBridgeRuntimeState(result[STORAGE_KEY_MCP_RUNTIME_STATE]);
}

/**
 * 写入当前会话的 MCP 桥接实时运行状态，供 Options 页订阅展示。
 * @param state 最新运行态快照
 * @returns 写入完成后的 Promise
 */
export async function saveMcpRuntimeState(state: McpBridgeRuntimeState): Promise<void> {
  try {
    await browser.storage.session.set({
      [STORAGE_KEY_MCP_RUNTIME_STATE]: {
        ...state,
        auditLog: state.auditLog.slice(0, MCP_AUDIT_LOG_MAX_ENTRIES),
      },
    });
  } catch {
    // session 不可写或配额满时不阻断核心桥接逻辑
  }
}

/**
 * 订阅 MCP 桥接实时运行状态与审计日志变化。
 * @param onChange 状态变化回调
 * @returns 取消订阅函数
 */
export function watchMcpRuntimeState(
  onChange: (state: McpBridgeRuntimeState) => void,
): () => void {
  return watchStorageKey('session', STORAGE_KEY_MCP_RUNTIME_STATE, (newValue) => {
    onChange(parseMcpBridgeRuntimeState(newValue));
  });
}

/**
 * 通知 background 立即重新尝试连接本地 MCP WebSocket Bridge。
 * @returns 消息发送完成后的 Promise
 */
export async function requestMcpReconnect(): Promise<void> {
  /** 重连请求消息。 */
  const message: RuntimeMessage = { type: RUNTIME_MSG_MCP_RECONNECT };
  await browser.runtime.sendMessage(message).catch(() => undefined);
}
