import { browser } from 'wxt/browser';
import {
  LOG_PREFIX,
  MCP_AUDIT_LOG_MAX_ENTRIES,
  MCP_BRIDGE_DEFAULT_HOST,
  MCP_BRIDGE_HEARTBEAT_INTERVAL_MS,
  MCP_BRIDGE_PROTOCOL_VERSION,
  MCP_BRIDGE_RECONNECT_BASE_MS,
  MCP_BRIDGE_RECONNECT_MAX_MS,
  MCP_BRIDGE_WS_PATH,
  McpConnectionStatus,
  McpErrorCode,
  isPlainRecord,
  type McpAuditLogEntry,
  type McpBridgeRuntimeState,
  type McpBridgeSettings,
  type McpWsFrame,
} from '@req-freedom/shared';
import {
  DEFAULT_MCP_BRIDGE_RUNTIME_STATE,
  DEFAULT_MCP_BRIDGE_SETTINGS,
  getMcpRuntimeState,
  getMcpSettings,
  saveMcpRuntimeState,
} from '@/lib/mcp-storage';
import {
  executeMcpRpcCommand,
  type McpCommandDependencies,
} from './mcp-command-handler';

/** Broker 告知握手认证失败时返回的自定义 WebSocket 关闭码。 */
const WS_CLOSE_CODE_UNAUTHORIZED = 4001;

/** Broker 告知连接被新会话接管时返回的自定义 WebSocket 关闭码。 */
const WS_CLOSE_CODE_REPLACED = 4002;

/**
 * 扩展后台运行的本地 MCP WebSocket 客户端：
 * - 严格仅连接 `ws://127.0.0.1:<port>/ws`；
 * - 认证成功后每 20s 发送应用层 `ping` 保持 MV3 Service Worker 长连接活跃；
 * - 断线后按指数退避重连，Token 错误（4001）时停止重试并向 UI 报告明确错误。
 */
export class ExtensionMcpBridgeClient {
  /** 执行 MCP RPC 所需的后台运行时依赖。 */
  private readonly deps: McpCommandDependencies;
  /** 当前缓存的最新 MCP 设置。 */
  private settings: McpBridgeSettings = { ...DEFAULT_MCP_BRIDGE_SETTINGS };
  /** 当前内存中的运行态快照与审计记录。 */
  private state: McpBridgeRuntimeState = { ...DEFAULT_MCP_BRIDGE_RUNTIME_STATE, auditLog: [] };
  /** 当前活跃的 WebSocket 实例。 */
  private socket: WebSocket | null = null;
  /** 应用层心跳定时器。 */
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  /** 断线指数退避重连定时器。 */
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  /** 当前连续重连尝试次数。 */
  private reconnectAttempt = 0;
  /** 标记客户端是否已主动停止（用于过滤旧 socket 的延迟 close 事件）。 */
  private generation = 0;

  /**
   * 构造后台 MCP WebSocket Bridge 客户端。
   * @param deps 命令执行依赖集合
   */
  constructor(deps: McpCommandDependencies) {
    this.deps = deps;
  }

  /**
   * Service Worker 启动时恢复运行态并按持久化设置决定是否发起连接。
   * @returns 初始化完成后的 Promise
   */
  async init(): Promise<void> {
    /** 并行读取历史审计日志与持久化桥接设置。 */
    const [storedState, storedSettings] = await Promise.all([
      getMcpRuntimeState(),
      getMcpSettings(),
    ]);
    this.state = { ...storedState };
    await this.applySettings(storedSettings);
  }

  /**
   * 应用最新的 MCP 桥接设置（开关、端口、Token 或动态 JS 策略变化时调用）。
   * @param nextSettings 最新设置
   * @returns 状态同步完成后的 Promise
   */
  async applySettings(nextSettings: McpBridgeSettings): Promise<void> {
    /** 上一份设置快照，用于判断是否需要重建连接或仅刷新 `hello` 元数据。 */
    const previous = this.settings;
    this.settings = { ...nextSettings };

    if (!nextSettings.enabled || !nextSettings.token) {
      this.disconnectInternal();
      await this.updateState({
        status: McpConnectionStatus.Disabled,
        connectedAt: undefined,
        lastError: undefined,
        lastErrorCode: undefined,
        serverVersion: undefined,
      });
      return;
    }

    /** 仅 `allowDynamicJs` 发生变化且当前已连上时，无需重连，重发 `hello` 同步策略即可。 */
    const sameEndpointAndToken =
      previous.enabled === true &&
      previous.port === nextSettings.port &&
      previous.token === nextSettings.token;
    if (
      sameEndpointAndToken &&
      this.socket &&
      this.socket.readyState === WebSocket.OPEN &&
      this.state.status === McpConnectionStatus.Connected
    ) {
      this.sendHelloFrame(this.socket);
      return;
    }

    this.reconnectAttempt = 0;
    this.connectNow();
  }

  /**
   * 强制重置退避计时并立即重新建立连接（供 Options 页面「重新连接」按钮调用）。
   * @returns 触发连接完成后的 Promise
   */
  async reconnectNow(): Promise<void> {
    /** 重新从 storage 读取最新设置防止缓存陈旧。 */
    const latest = await getMcpSettings();
    this.settings = latest;
    if (!latest.enabled || !latest.token) {
      this.disconnectInternal();
      await this.updateState({
        status: McpConnectionStatus.Disabled,
        connectedAt: undefined,
        lastError: undefined,
        lastErrorCode: undefined,
        serverVersion: undefined,
      });
      return;
    }
    this.reconnectAttempt = 0;
    this.connectNow();
  }

  /**
   * 清理定时器并关闭现有连接，递增连接代数以忽略过时回调。
   */
  private disconnectInternal(): void {
    this.generation += 1;
    if (this.heartbeatTimer !== null) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.socket) {
      /** 待关闭的旧 WebSocket 连接。 */
      const oldSocket = this.socket;
      this.socket = null;
      try {
        oldSocket.close(1000, 'Settings updated');
      } catch {
        // 忽略旧连接已关闭异常
      }
    }
  }

  /**
   * 建立到本机回环 MCP Broker 的 WebSocket 连接并绑定生命周期事件。
   */
  private connectNow(): void {
    this.disconnectInternal();
    /** 本次连接对应的代数标识，防止过时连接回调覆盖最新状态。 */
    const currentGeneration = this.generation;
    /** 目标本地回环 WebSocket 地址。 */
    const endpoint = `ws://${MCP_BRIDGE_DEFAULT_HOST}:${this.settings.port}${MCP_BRIDGE_WS_PATH}`;

    void this.updateState({
      status: McpConnectionStatus.Connecting,
      lastError: undefined,
      lastErrorCode: undefined,
    });

    /** 浏览器原生 WebSocket 实例（Chrome 116+ MV3 SW 原生支持）。 */
    let ws: WebSocket;
    try {
      ws = new WebSocket(endpoint);
    } catch (error) {
      void this.updateState({
        status: McpConnectionStatus.Error,
        lastError: error instanceof Error ? error.message : 'Failed to open WebSocket',
        lastErrorCode: McpErrorCode.BridgeDisconnected,
      });
      this.scheduleReconnect(currentGeneration);
      return;
    }

    this.socket = ws;

    ws.addEventListener('open', () => {
      if (this.generation !== currentGeneration) {
        return;
      }
      this.sendHelloFrame(ws);
    });

    ws.addEventListener('message', (event) => {
      if (this.generation !== currentGeneration) {
        return;
      }
      void this.handleIncomingMessage(ws, event.data);
    });

    ws.addEventListener('close', (event) => {
      if (this.generation !== currentGeneration) {
        return;
      }
      if (this.heartbeatTimer !== null) {
        clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = null;
      }
      this.socket = null;

      if (event.code === WS_CLOSE_CODE_UNAUTHORIZED) {
        // 关键步骤：Token 鉴权失败时明确停在 Error 状态，避免无意义重试刷屏。
        void this.updateState({
          status: McpConnectionStatus.Error,
          connectedAt: undefined,
          serverVersion: undefined,
          lastError: event.reason || 'Invalid pairing token',
          lastErrorCode: McpErrorCode.Unauthorized,
        });
        return;
      }

      if (event.code === WS_CLOSE_CODE_REPLACED) {
        void this.updateState({
          status: McpConnectionStatus.Disconnected,
          connectedAt: undefined,
          serverVersion: undefined,
        });
        return;
      }

      void this.updateState({
        status: McpConnectionStatus.Disconnected,
        connectedAt: undefined,
        serverVersion: undefined,
      });
      this.scheduleReconnect(currentGeneration);
    });

    ws.addEventListener('error', () => {
      if (this.generation !== currentGeneration) {
        return;
      }
      // 浏览器 WebSocket 失败随后必然触发 close，重连统一在 close 中调度
    });
  }

  /**
   * 发送包含配对 Token 与扩展元信息的 `hello` 握手帧。
   * @param ws 目标 WebSocket 连接
   */
  private sendHelloFrame(ws: WebSocket): void {
    if (ws.readyState !== WebSocket.OPEN) {
      return;
    }
    /** 扩展清单版本号。 */
    const manifestVersion = browser.runtime.getManifest().version ?? '0.0.0';
    /** 握手认证帧。 */
    const frame: McpWsFrame = {
      type: 'hello',
      protocolVersion: MCP_BRIDGE_PROTOCOL_VERSION,
      token: this.settings.token,
      extensionId: browser.runtime.id,
      extensionVersion: manifestVersion,
      allowDynamicJs: this.settings.allowDynamicJs,
    };
    ws.send(JSON.stringify(frame));
  }

  /**
   * 处理来自本地 MCP Broker 的协议帧。
   * @param ws 当前 WebSocket 实例
   * @param rawData 收到的原始载荷
   */
  private async handleIncomingMessage(ws: WebSocket, rawData: unknown): Promise<void> {
    if (typeof rawData !== 'string') {
      return;
    }
    /** 解析后的协议帧。 */
    let frame: McpWsFrame;
    try {
      /** 解析后的未知对象。 */
      const parsed = JSON.parse(rawData) as unknown;
      if (!isPlainRecord(parsed) || typeof parsed.type !== 'string') {
        return;
      }
      frame = parsed as unknown as McpWsFrame;
    } catch {
      return;
    }

    if (frame.type === 'hello-ack') {
      this.reconnectAttempt = 0;
      this.startHeartbeat(ws);
      await this.updateState({
        status: McpConnectionStatus.Connected,
        connectedAt: Date.now(),
        serverVersion: frame.serverVersion,
        lastError: undefined,
        lastErrorCode: undefined,
      });
      return;
    }

    if (frame.type === 'ping') {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'pong', ts: frame.ts } satisfies McpWsFrame));
      }
      return;
    }

    if (frame.type === 'rpc-request') {
      /** 执行单条 RPC 命令。 */
      const outcome = await executeMcpRpcCommand(frame.method, frame.params, this.deps);
      /** 回传给本地 Broker 的响应帧。 */
      const responseFrame: McpWsFrame = outcome.ok
        ? { type: 'rpc-response', id: frame.id, ok: true, result: outcome.result }
        : { type: 'rpc-response', id: frame.id, ok: false, error: outcome.error };
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(responseFrame));
      }
      /** 追加到会话审计列表的新记录。 */
      const auditEntry: McpAuditLogEntry = {
        id: frame.id,
        timestamp: Date.now(),
        method: frame.method,
        summary: outcome.auditSummary,
        ok: outcome.ok,
        ...(outcome.ok ? {} : { errorCode: outcome.error.code }),
      };
      await this.appendAuditEntry(auditEntry);
    }
  }

  /**
   * 启动应用层心跳，保持 Chrome MV3 Service Worker 在长连接期间不被 30s 休眠挂起。
   * @param ws 当前已认证的 WebSocket 连接
   */
  private startHeartbeat(ws: WebSocket): void {
    if (this.heartbeatTimer !== null) {
      clearInterval(this.heartbeatTimer);
    }
    this.heartbeatTimer = setInterval(() => {
      if (this.socket !== ws || ws.readyState !== WebSocket.OPEN) {
        if (this.heartbeatTimer !== null) {
          clearInterval(this.heartbeatTimer);
          this.heartbeatTimer = null;
        }
        return;
      }
      try {
        ws.send(JSON.stringify({ type: 'ping', ts: Date.now() } satisfies McpWsFrame));
      } catch (error) {
        console.warn(`${LOG_PREFIX} MCP 心跳发送失败：`, error);
      }
    }, MCP_BRIDGE_HEARTBEAT_INTERVAL_MS);
  }

  /**
   * 按指数退避调度下一次重连（仅在当前代数仍生效且功能开启时触发）。
   * @param expectedGeneration 触发调度时的连接代数
   */
  private scheduleReconnect(expectedGeneration: number): void {
    if (!this.settings.enabled || !this.settings.token) {
      return;
    }
    /** 按退避公式计算的下一次等待毫秒数。 */
    const delayMs = Math.min(
      MCP_BRIDGE_RECONNECT_BASE_MS * 2 ** this.reconnectAttempt,
      MCP_BRIDGE_RECONNECT_MAX_MS,
    );
    this.reconnectAttempt = Math.min(this.reconnectAttempt + 1, 10);
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
    }
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.generation === expectedGeneration && this.settings.enabled && this.settings.token) {
        this.connectNow();
      }
    }, delayMs);
  }

  /**
   * 合并运行态字段并持久化到 `storage.session`。
   * @param patch 待更新的状态字段
   */
  private async updateState(
    patch: Partial<Omit<McpBridgeRuntimeState, 'auditLog'>>,
  ): Promise<void> {
    this.state = {
      ...this.state,
      ...patch,
    };
    await saveMcpRuntimeState(this.state);
  }

  /**
   * 将新的审计记录插入队首并截断至上限后写入 `storage.session`。
   * @param entry 新增审计记录
   */
  private async appendAuditEntry(entry: McpAuditLogEntry): Promise<void> {
    this.state = {
      ...this.state,
      auditLog: [entry, ...this.state.auditLog].slice(0, MCP_AUDIT_LOG_MAX_ENTRIES),
    };
    await saveMcpRuntimeState(this.state);
  }
}
