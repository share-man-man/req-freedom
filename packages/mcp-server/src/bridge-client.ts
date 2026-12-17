import {
  MCP_BRIDGE_DEFAULT_HOST,
  MCP_BRIDGE_HEALTH_PATH,
  MCP_BRIDGE_PROTOCOL_VERSION,
  MCP_BRIDGE_REQUEST_TIMEOUT_MS,
  MCP_BRIDGE_RPC_PATH,
  McpErrorCode,
  McpRpcMethod,
  isPlainRecord,
  type McpRpcError,
} from '@req-freedom/shared';
import {
  BridgeBroker,
  BridgeRpcError,
  type BrokerHealthSnapshot,
} from './bridge-broker';

/** 当前 MCP 进程在多客户端协同中的运行角色。 */
export type BridgeClientRole = 'leader' | 'proxy' | 'stopped';

/** 暴露给 MCP Tool 的完整桥接运行态诊断信息。 */
export interface BridgeStatusSnapshot {
  /** 当前进程角色（`leader` 持有 WS 端口；`proxy` 转发至同机 Leader）。 */
  role: BridgeClientRole;
  /** 桥接监听主机（固定 `127.0.0.1`）。 */
  host: string;
  /** 桥接端口号。 */
  port: number;
  /** 本机配置文件路径。 */
  configPath: string;
  /** Chrome 扩展当前是否在线。 */
  bridgeConnected: boolean;
  /** 已连接的扩展信息（离线时为 `null`）。 */
  extension: BrokerHealthSnapshot['extension'];
}

/** MCP Tools 依赖的最小桥接客户端接口（便于单测 mock）。 */
export interface McpBridgeClient {
  /** 启动桥接客户端（自动选举 Leader 或接入 Proxy）。 */
  start(): Promise<void>;
  /** 停止桥接客户端并释放端口资源。 */
  close(): Promise<void>;
  /** 获取当前桥接连接与扩展元信息快照。 */
  getStatus(): Promise<BridgeStatusSnapshot>;
  /** 调用扩展侧 RPC 方法。 */
  call<T = unknown>(method: McpRpcMethod, params?: Record<string, unknown>): Promise<T>;
}

/** `AutoBridgeClient` 构造参数。 */
export interface AutoBridgeClientOptions {
  /** 桥接主机（默认 `127.0.0.1`）。 */
  host?: string;
  /** 目标监听端口。 */
  port: number;
  /** 获取当前有效配对 Token 的回调。 */
  getToken: () => string;
  /** 配置文件路径（仅用于状态提示）。 */
  configPath: string;
  /** MCP Server 版本号。 */
  serverVersion: string;
  /** 单次 RPC 调用超时时间（毫秒）。 */
  requestTimeoutMs?: number;
}

/**
 * 向同机运行的 Leader Broker 发起健康探测。
 * @param host 回环主机地址
 * @param port 监听端口
 * @param token 共享配对 Token
 * @returns 合法健康响应快照；不可达或鉴权失败时返回 `null`
 */
export async function probeLocalBroker(
  host: string,
  port: number,
  token: string,
): Promise<BrokerHealthSnapshot | null> {
  /** 探活超时控制器。 */
  const controller = new AbortController();
  /** 2 秒探活超时。 */
  const timer = setTimeout(() => controller.abort(), 2_000);
  try {
    /** 向已有 Broker 发出的健康探测响应。 */
    const response = await fetch(`http://${host}:${port}${MCP_BRIDGE_HEALTH_PATH}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    });
    if (!response.ok) {
      return null;
    }
    /** 解析后的健康快照。 */
    const parsed = (await response.json()) as unknown;
    if (
      !isPlainRecord(parsed) ||
      parsed.ok !== true ||
      parsed.protocolVersion !== MCP_BRIDGE_PROTOCOL_VERSION
    ) {
      return null;
    }
    return parsed as unknown as BrokerHealthSnapshot;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 判断错误是否为端口占用（`EADDRINUSE`）。
 * @param error 捕获的异常对象
 * @returns 属于 `EADDRINUSE` 时返回 `true`
 */
function isAddressInUseError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'EADDRINUSE'
  );
}

/**
 * 多 AI 客户端自适应 Bridge 客户端：
 * - 首个进程绑定 `127.0.0.1:<port>` 成为 Leader Broker，承接 Chrome 扩展唯一 WS 连接；
 * - 后续并发启动的 Codex / Claude / Antigravity 进程探测到健康 Broker 后自动切换为 Proxy 转发；
 * - 若 Leader 退出，Proxy 下一次请求自动触发重新选举接管端口，实现零人工介入故障转移。
 */
export class AutoBridgeClient implements McpBridgeClient {
  /** 回环监听主机。 */
  private readonly host: string;
  /** 目标端口。 */
  private port: number;
  /** 获取最新配对 Token 的回调。 */
  private readonly getToken: () => string;
  /** 配置文件路径（仅用于诊断返回）。 */
  private readonly configPath: string;
  /** MCP Server 版本号。 */
  private readonly serverVersion: string;
  /** 单次 RPC 超时时间（毫秒）。 */
  private readonly requestTimeoutMs: number;
  /** 当本进程作为 Leader 时持有的 Broker 实例。 */
  private broker: BridgeBroker | null = null;
  /** 当前运行角色。 */
  private role: BridgeClientRole = 'stopped';
  /** 串行化选举过程，避免并发调用同时尝试绑定端口。 */
  private electionPromise: Promise<void> | null = null;

  /**
   * 构造自适应多客户端桥接客户端。
   * @param options 监听参数、Token 与超时配置
   */
  constructor(options: AutoBridgeClientOptions) {
    this.host = options.host ?? MCP_BRIDGE_DEFAULT_HOST;
    this.port = options.port;
    this.getToken = options.getToken;
    this.configPath = options.configPath;
    this.serverVersion = options.serverVersion;
    this.requestTimeoutMs = options.requestTimeoutMs ?? MCP_BRIDGE_REQUEST_TIMEOUT_MS;
  }

  /**
   * 获取当前实际使用的端口号（测试中使用 `port: 0` 时可反查分配端口）。
   * @returns 生效端口号
   */
  getPort(): number {
    return this.broker ? this.broker.getPort() : this.port;
  }

  /**
   * 获取当前客户端角色。
   * @returns `leader` / `proxy` / `stopped`
   */
  getRole(): BridgeClientRole {
    return this.role;
  }

  /**
   * 启动并完成首次 Leader / Proxy 角色选举。
   * @returns 角色就绪后的 Promise
   */
  async start(): Promise<void> {
    await this.ensureRole();
  }

  /**
   * 停止当前客户端；若为 Leader 则关闭本地 HTTP/WS 监听。
   * @returns 关闭完成后的 Promise
   */
  async close(): Promise<void> {
    this.role = 'stopped';
    if (this.broker) {
      /** 待关闭的 Broker 实例。 */
      const activeBroker = this.broker;
      this.broker = null;
      await activeBroker.close();
    }
  }

  /**
   * 获取当前桥接运行状态与扩展连接元信息。
   * @returns 状态诊断快照
   */
  async getStatus(): Promise<BridgeStatusSnapshot> {
    if (this.role === 'stopped') {
      await this.ensureRole();
    }

    if (this.role === 'leader' && this.broker) {
      /** 本地 Leader 的实时快照。 */
      const health = this.broker.getHealthSnapshot();
      return {
        role: 'leader',
        host: this.host,
        port: this.broker.getPort(),
        configPath: this.configPath,
        bridgeConnected: health.bridgeConnected,
        extension: health.extension,
      };
    }

    /** 向现有 Leader 探活获取最新连接状态。 */
    const remoteHealth = await probeLocalBroker(this.host, this.port, this.getToken());
    if (remoteHealth) {
      return {
        role: 'proxy',
        host: this.host,
        port: this.port,
        configPath: this.configPath,
        bridgeConnected: remoteHealth.bridgeConnected,
        extension: remoteHealth.extension,
      };
    }

    // 原 Leader 可能已退出：尝试自动重新选举接管端口
    await this.ensureRole(true);
    if (this.role === 'leader' && this.broker) {
      /** 接管成为新 Leader 后的健康快照。 */
      const health = this.broker.getHealthSnapshot();
      return {
        role: 'leader',
        host: this.host,
        port: this.broker.getPort(),
        configPath: this.configPath,
        bridgeConnected: health.bridgeConnected,
        extension: health.extension,
      };
    }

    return {
      role: this.role,
      host: this.host,
      port: this.port,
      configPath: this.configPath,
      bridgeConnected: false,
      extension: null,
    };
  }

  /**
   * 向 Chrome 扩展发起 RPC 调用；若为 Leader 直接走本地 WS，若为 Proxy 经本地 HTTP 转发。
   * @param method RPC 方法名
   * @param params 可选参数对象
   * @returns 扩展返回的结果载荷
   */
  async call<T = unknown>(method: McpRpcMethod, params?: Record<string, unknown>): Promise<T> {
    if (this.role === 'stopped') {
      await this.ensureRole();
    }

    if (this.role === 'leader' && this.broker) {
      return await this.broker.callExtension<T>(method, params);
    }

    try {
      return await this.forwardViaProxy<T>(method, params);
    } catch (error) {
      if (error instanceof BridgeRpcError) {
        throw error;
      }
      // Proxy 传输失败（通常说明原 Leader 进程退出）：尝试重新选举接管端口
      await this.ensureRole(true);
      if (this.role === 'leader' && this.broker) {
        return await this.broker.callExtension<T>(method, params);
      }
      return await this.forwardViaProxy<T>(method, params);
    }
  }

  /**
   * 执行并发安全的 Leader / Proxy 角色选举。
   * @param force 是否忽略当前角色强制重新尝试绑定
   * @returns 选举完成后的 Promise
   */
  private async ensureRole(force = false): Promise<void> {
    if (!force && this.role !== 'stopped') {
      return;
    }
    if (this.electionPromise) {
      await this.electionPromise;
      return;
    }

    /** 本轮选举任务。 */
    const task = (async () => {
      /** 待尝试启动的 Broker 实例。 */
      const candidate = new BridgeBroker({
        host: this.host,
        port: this.port,
        getToken: this.getToken,
        serverVersion: this.serverVersion,
        requestTimeoutMs: this.requestTimeoutMs,
      });
      try {
        /** 绑定成功后的实际监听端口。 */
        const boundPort = await candidate.start();
        this.broker = candidate;
        this.port = boundPort;
        this.role = 'leader';
        return;
      } catch (error) {
        await candidate.close().catch(() => undefined);
        if (!isAddressInUseError(error)) {
          throw error;
        }
      }

      // 端口已被占用：核实是否为同机且同 Token 的 ReqFreedom Broker
      /** 端口占用者的健康探测结果。 */
      const health = await probeLocalBroker(this.host, this.port, this.getToken());
      if (health) {
        this.role = 'proxy';
        return;
      }

      throw new BridgeRpcError(
        McpErrorCode.Unauthorized,
        `Port ${this.port} is already in use by another process or a ReqFreedom broker with a different pairing token. Check ~/.req-freedom/bridge.json or configure another port.`,
      );
    })();

    this.electionPromise = task;
    try {
      await task;
    } finally {
      this.electionPromise = null;
    }
  }

  /**
   * 以 Proxy 身份将 RPC 转发至同机 Leader Broker 的 `/rpc` 端点。
   * @param method RPC 方法名
   * @param params 可选参数对象
   * @returns Leader 返回的扩展执行结果
   */
  private async forwardViaProxy<T>(
    method: McpRpcMethod,
    params?: Record<string, unknown>,
  ): Promise<T> {
    /** 请求超时控制器（比扩展侧超时稍宽 1.5s，优先透传扩展侧精准超时错误）。 */
    const controller = new AbortController();
    /** 超时定时器。 */
    const timer = setTimeout(() => controller.abort(), this.requestTimeoutMs + 1_500);
    try {
      /** 向本地 Leader 发出的 HTTP 转发响应。 */
      const response = await fetch(`http://${this.host}:${this.port}${MCP_BRIDGE_RPC_PATH}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.getToken()}`,
        },
        body: JSON.stringify({ method, ...(params !== undefined ? { params } : {}) }),
        signal: controller.signal,
      });

      /** 解析后的转发响应体。 */
      const payload = (await response.json()) as unknown;
      if (isPlainRecord(payload) && payload.ok === true) {
        return payload.result as T;
      }
      if (isPlainRecord(payload) && payload.ok === false && isPlainRecord(payload.error)) {
        /** Leader 返回的结构化错误。 */
        const rpcError = payload.error as unknown as McpRpcError;
        throw new BridgeRpcError(rpcError.code, rpcError.message, rpcError.details);
      }
      throw new BridgeRpcError(
        McpErrorCode.InternalError,
        `Unexpected response from local ReqFreedom broker (HTTP ${response.status}).`,
      );
    } finally {
      clearTimeout(timer);
    }
  }
}
