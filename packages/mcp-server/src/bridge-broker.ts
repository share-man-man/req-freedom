import { randomUUID, timingSafeEqual } from 'node:crypto';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import {
  MCP_ALLOWED_EXTENSION_ORIGIN_PREFIXES,
  MCP_BRIDGE_DEFAULT_HOST,
  MCP_BRIDGE_HEALTH_PATH,
  MCP_BRIDGE_PROTOCOL_VERSION,
  MCP_BRIDGE_REQUEST_TIMEOUT_MS,
  MCP_BRIDGE_RPC_PATH,
  MCP_BRIDGE_WS_PATH,
  McpErrorCode,
  McpRpcMethod,
  isPlainRecord,
  type McpRpcError,
  type McpWsFrame,
} from '@req-freedom/shared';

/** WebSocket 自定义关闭码：握手认证失败（Token 无效或协议版本不兼容）。 */
export const WS_CLOSE_CODE_UNAUTHORIZED = 4001;

/** WebSocket 自定义关闭码：被同一扩展的新会话接管。 */
const WS_CLOSE_CODE_REPLACED = 4002;

/** 单条待扩展回传响应的挂起 RPC 记录。 */
interface PendingRpcCall {
  /** 解析 RPC 正常结果的回调。 */
  resolve: (value: unknown) => void;
  /** 拒绝 RPC 异常结果的回调。 */
  reject: (error: BridgeRpcError) => void;
  /** 超时保护定时器。 */
  timer: ReturnType<typeof setTimeout>;
}

/** 已通过握手认证的 Chrome 扩展会话元信息。 */
export interface ConnectedExtensionSession {
  /** 当前连接的 WebSocket 实例。 */
  socket: WebSocket;
  /** 服务端生成的本次连接会话 ID。 */
  sessionId: string;
  /** 连接方浏览器扩展 ID。 */
  extensionId: string;
  /** 连接方扩展版本号。 */
  extensionVersion: string;
  /** 扩展端当前是否开启允许动态 JS 规则开关。 */
  allowDynamicJs: boolean;
  /** 建立认证连接时的毫秒级时间戳。 */
  connectedAt: number;
}

/** Broker 向调用方暴露的健康与连接快照。 */
export interface BrokerHealthSnapshot {
  /** Broker 进程健康状态。 */
  ok: true;
  /** 协议版本。 */
  protocolVersion: number;
  /** MCP Server 版本号。 */
  serverVersion: string;
  /** 当前是否有已认证的 Chrome 扩展连接。 */
  bridgeConnected: boolean;
  /** 已连接扩展的元信息（未连接时为 `null`）。 */
  extension: {
    /** 扩展 ID。 */
    extensionId: string;
    /** 扩展版本号。 */
    extensionVersion: string;
    /** 扩展侧当前是否允许 MCP 写入动态 JS 规则。 */
    allowDynamicJs: boolean;
    /** 连接建立时间戳（毫秒）。 */
    connectedAt: number;
  } | null;
}

/** `BridgeBroker` 构造参数。 */
export interface BridgeBrokerOptions {
  /** 监听端口（支持 `0` 由系统分配随机端口用于测试）。 */
  port: number;
  /** 监听主机，固定默认回环地址 `127.0.0.1`。 */
  host?: string;
  /** 返回当前有效配对 Token 的函数（便于热刷新配置）。 */
  getToken: () => string;
  /** MCP Server 版本号。 */
  serverVersion: string;
  /** 单次 RPC 调用超时时间（毫秒）。 */
  requestTimeoutMs?: number;
}

/** MCP Bridge 与扩展 RPC 执行失败时抛出的结构化异常。 */
export class BridgeRpcError extends Error {
  /** 稳定错误码。 */
  readonly code: McpErrorCode;
  /** 可选的结构化错误明细。 */
  readonly details?: unknown;

  /**
   * 构造结构化 Bridge RPC 错误。
   * @param code 稳定错误码
   * @param message 错误描述
   * @param details 可选错误明细
   */
  constructor(code: McpErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = 'BridgeRpcError';
    this.code = code;
    this.details = details;
  }
}

/**
 * 常量时间比较两个密钥字符串，防止本地侧信道时序泄露。
 * @param provided 调用方传入的 Token
 * @param expected 服务端期望的 Token
 * @returns 两者完全相等时返回 `true`
 */
export function isTokenEqual(provided: string, expected: string): boolean {
  if (!provided || !expected) {
    return false;
  }
  /** 传入密钥的 UTF-8 字节缓冲。 */
  const left = Buffer.from(provided, 'utf8');
  /** 期望密钥的 UTF-8 字节缓冲。 */
  const right = Buffer.from(expected, 'utf8');
  if (left.length !== right.length) {
    return false;
  }
  return timingSafeEqual(left, right);
}

/**
 * 判断 HTTP 升级请求的 `Origin` 是否来自合法浏览器扩展上下文（防网页 CSWSH 劫持）。
 * @param origin 请求头中的 `Origin` 字段
 * @returns 为受信任扩展来源时返回 `true`
 */
function isAllowedExtensionOrigin(origin: string | undefined): boolean {
  if (typeof origin !== 'string') {
    return false;
  }
  return MCP_ALLOWED_EXTENSION_ORIGIN_PREFIXES.some(
    (prefix) => origin.startsWith(prefix) && origin.length > prefix.length,
  );
}

/**
 * 从 HTTP 请求体读取并解析 JSON（限制最大体积避免本地内存滥用）。
 * @param request Node HTTP 请求对象
 * @param maxBytes 允许读取的最大字节数
 * @returns 解析后的未知 JSON 值
 */
async function readJsonBody(request: IncomingMessage, maxBytes = 4 * 1024 * 1024): Promise<unknown> {
  /** 收集的字节块列表。 */
  const chunks: Buffer[] = [];
  /** 累计已读取字节数。 */
  let totalBytes = 0;
  for await (const chunk of request) {
    /** 当前数据块缓冲。 */
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buffer.length;
    if (totalBytes > maxBytes) {
      throw new BridgeRpcError(McpErrorCode.InvalidParams, 'RPC payload exceeds maximum size.');
    }
    chunks.push(buffer);
  }
  /** 完整请求体 UTF-8 文本。 */
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text.trim()) {
    return {};
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new BridgeRpcError(McpErrorCode.InvalidParams, 'Invalid JSON body in RPC request.');
  }
}

/**
 * 向 HTTP 响应写出 JSON 载荷。
 * @param response Node HTTP 响应对象
 * @param statusCode HTTP 状态码
 * @param body 可序列化 JSON 数据
 */
function writeJsonResponse(response: ServerResponse, statusCode: number, body: unknown): void {
  /** 序列化后的响应文本。 */
  const serialized = JSON.stringify(body);
  response.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  response.end(serialized);
}

/**
 * 校验本地进程访问内部 HTTP 接口（`/health`、`/rpc`）的鉴权头并拒绝浏览器跨站请求。
 * @param request HTTP 请求对象
 * @param expectedToken 期望的配对 Token
 * @returns 鉴权通过返回 `true`
 */
function verifyInternalHttpAuth(request: IncomingMessage, expectedToken: string): boolean {
  // 关键步骤：任何携带 Origin 头的请求均视为来自浏览器页面上下文，一律拒绝。
  if (request.headers.origin !== undefined) {
    return false;
  }
  /** `Authorization` 请求头原文。 */
  const authHeader = request.headers.authorization;
  if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
    return false;
  }
  /** 剥离 `Bearer ` 前缀后的 Token。 */
  const providedToken = authHeader.slice('Bearer '.length).trim();
  return isTokenEqual(providedToken, expectedToken);
}

/**
 * 安全发送 WebSocket JSON 帧。
 * @param socket 目标 WebSocket 实例
 * @param frame 待发送协议帧
 */
function sendWsFrame(socket: WebSocket, frame: McpWsFrame): void {
  if (socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(frame));
  }
}

/**
 * 将 WebSocket 原始消息数据解码为合法的 `McpWsFrame`。
 * @param raw WebSocket 收到的原始数据
 * @returns 解析后的帧对象；结构非法时返回 `null`
 */
function parseWsFrame(raw: RawData): McpWsFrame | null {
  try {
    /** UTF-8 字符串形式的消息文本。 */
    const text =
      typeof raw === 'string'
        ? raw
        : Array.isArray(raw)
          ? Buffer.concat(raw).toString('utf8')
          : Buffer.from(raw as ArrayBuffer).toString('utf8');
    /** 解析后的未知 JSON。 */
    const parsed = JSON.parse(text) as unknown;
    if (!isPlainRecord(parsed) || typeof parsed.type !== 'string') {
      return null;
    }
    return parsed as unknown as McpWsFrame;
  } catch {
    return null;
  }
}

/** 合法 `McpRpcMethod` 枚举值集合，供内部 `/rpc` 入口校验。 */
const VALID_RPC_METHODS = new Set<string>(Object.values(McpRpcMethod));

/**
 * 本地 MCP Bridge Leader Broker：
 * - 监听 `127.0.0.1:<port>` 的 WebSocket `/ws`，维护与 Chrome 扩展的唯一认证连接；
 * - 监听同端口内部 HTTP `/health` 与 `/rpc`，供并发启动的其它 stdio MCP Proxy 透明复用。
 */
export class BridgeBroker {
  /** 监听主机地址（恒定回环地址）。 */
  private readonly host: string;
  /** 期望监听的端口号。 */
  private readonly requestedPort: number;
  /** 实际绑定的端口号（支持 `port: 0`）。 */
  private boundPort: number;
  /** 获取当前有效配对 Token 的回调。 */
  private readonly getToken: () => string;
  /** MCP Server 版本号。 */
  private readonly serverVersion: string;
  /** 单次 RPC 请求超时时间（毫秒）。 */
  private readonly requestTimeoutMs: number;
  /** 底层 HTTP 服务实例。 */
  private httpServer: http.Server | null = null;
  /** 底层 WebSocket 服务实例。 */
  private wsServer: WebSocketServer | null = null;
  /** 当前已认证的扩展会话。 */
  private activeSession: ConnectedExtensionSession | null = null;
  /** 所有尚未收到响应的在途 RPC 调用表。 */
  private readonly pendingCalls = new Map<string, PendingRpcCall>();

  /**
   * 创建本地 Bridge Broker 实例。
   * @param options 端口、鉴权回调与超时配置
   */
  constructor(options: BridgeBrokerOptions) {
    this.host = options.host ?? MCP_BRIDGE_DEFAULT_HOST;
    this.requestedPort = options.port;
    this.boundPort = options.port;
    this.getToken = options.getToken;
    this.serverVersion = options.serverVersion;
    this.requestTimeoutMs = options.requestTimeoutMs ?? MCP_BRIDGE_REQUEST_TIMEOUT_MS;
  }

  /**
   * 获取当前实际监听的端口号。
   * @returns 绑定的端口号
   */
  getPort(): number {
    return this.boundPort;
  }

  /**
   * 获取当前 Broker 的健康与扩展连接快照。
   * @returns 健康快照对象
   */
  getHealthSnapshot(): BrokerHealthSnapshot {
    /** 当前活跃扩展会话。 */
    const session = this.activeSession;
    return {
      ok: true,
      protocolVersion: MCP_BRIDGE_PROTOCOL_VERSION,
      serverVersion: this.serverVersion,
      bridgeConnected: session !== null && session.socket.readyState === WebSocket.OPEN,
      extension:
        session && session.socket.readyState === WebSocket.OPEN
          ? {
              extensionId: session.extensionId,
              extensionVersion: session.extensionVersion,
              allowDynamicJs: session.allowDynamicJs,
              connectedAt: session.connectedAt,
            }
          : null,
    };
  }

  /**
   * 启动本地 HTTP + WebSocket 监听。
   * @returns 绑定成功后解析为实际监听端口
   */
  async start(): Promise<number> {
    if (this.httpServer) {
      return this.boundPort;
    }

    /** 承载内部 `/health`、`/rpc` 与 `/ws` 升级的本地 HTTP 服务。 */
    const server = http.createServer((request, response) => {
      void this.handleHttpRequest(request, response);
    });

    /** 无独立端口的 WebSocketServer，由 HTTP `upgrade` 鉴权后手动移交。 */
    const wss = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024 * 1024 });

    server.on('upgrade', (request, socket, head) => {
      /** 解析请求路径（忽略查询参数）。 */
      const pathname = new URL(request.url ?? '/', `http://${this.host}`).pathname;
      if (pathname !== MCP_BRIDGE_WS_PATH) {
        socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
      // 关键步骤：仅放行浏览器扩展 Origin，彻底拦截普通网页发起的跨站 WebSocket 劫持。
      if (!isAllowedExtensionOrigin(request.headers.origin)) {
        socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
      wss.handleUpgrade(request, socket, head, (ws) => {
        this.handleWsConnection(ws);
      });
    });

    await new Promise<void>((resolve, reject) => {
      /** 启动阶段监听失败回调。 */
      const onError = (error: Error): void => {
        server.off('listening', onListening);
        reject(error);
      };
      /** 启动阶段绑定成功回调。 */
      const onListening = (): void => {
        server.off('error', onError);
        resolve();
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(this.requestedPort, this.host);
    });

    /** 实际绑定地址信息。 */
    const address = server.address();
    if (address && typeof address === 'object') {
      this.boundPort = address.port;
    }
    this.httpServer = server;
    this.wsServer = wss;
    return this.boundPort;
  }

  /**
   * 关闭 Broker，断开所有扩展连接并立即失败清理在途 RPC。
   * @returns 关闭完成后的 Promise
   */
  async close(): Promise<void> {
    this.rejectAllPending(
      new BridgeRpcError(McpErrorCode.BridgeDisconnected, 'MCP Bridge Broker is shutting down.'),
    );

    if (this.activeSession) {
      try {
        this.activeSession.socket.close(1001, 'Broker shutting down');
      } catch {
        // 忽略关闭阶段连接已断开异常
      }
      this.activeSession = null;
    }

    if (this.wsServer) {
      /** 待关闭的 WebSocket 服务。 */
      const wss = this.wsServer;
      this.wsServer = null;
      for (const client of wss.clients) {
        try {
          client.terminate();
        } catch {
          // 忽略已终止的客户端
        }
      }
      await new Promise<void>((resolve) => wss.close(() => resolve()));
    }

    if (this.httpServer) {
      /** 待关闭的 HTTP 服务。 */
      const server = this.httpServer;
      this.httpServer = null;
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }

  /**
   * 通过当前已认证的 Chrome 扩展 WebSocket 发起一次 RPC 调用。
   * @param method RPC 方法名
   * @param params 可选参数对象
   * @returns 扩展侧返回的结果载荷
   */
  async callExtension<T = unknown>(
    method: McpRpcMethod,
    params?: Record<string, unknown>,
  ): Promise<T> {
    /** 当前活跃的扩展会话。 */
    const session = this.activeSession;
    if (!session || session.socket.readyState !== WebSocket.OPEN) {
      throw new BridgeRpcError(
        McpErrorCode.BridgeDisconnected,
        'ReqFreedom Chrome extension is not connected. Open ReqFreedom Options -> MCP Bridge, enable it, and paste your local pairing token.',
      );
    }

    /** 单次 RPC 请求的唯一关联 ID。 */
    const requestId = randomUUID();
    return await new Promise<T>((resolve, reject) => {
      /** 防止扩展无响应导致调用永久挂起的超时定时器。 */
      const timer = setTimeout(() => {
        this.pendingCalls.delete(requestId);
        reject(
          new BridgeRpcError(
            McpErrorCode.RequestTimeout,
            `Timed out waiting for extension response to "${method}" after ${this.requestTimeoutMs}ms.`,
          ),
        );
      }, this.requestTimeoutMs);

      this.pendingCalls.set(requestId, {
        resolve: resolve as (value: unknown) => void,
        reject,
        timer,
      });

      try {
        sendWsFrame(session.socket, {
          type: 'rpc-request',
          id: requestId,
          method,
          ...(params !== undefined ? { params } : {}),
        });
      } catch (error) {
        clearTimeout(timer);
        this.pendingCalls.delete(requestId);
        reject(
          new BridgeRpcError(
            McpErrorCode.BridgeDisconnected,
            error instanceof Error ? error.message : 'Failed to send frame to extension.',
          ),
        );
      }
    });
  }

  /**
   * 处理内部 HTTP 请求（`/health` 探活与 `/rpc` 代理转发）。
   * @param request HTTP 请求
   * @param response HTTP 响应
   */
  private async handleHttpRequest(
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    if (!verifyInternalHttpAuth(request, this.getToken())) {
      writeJsonResponse(response, 403, {
        ok: false,
        error: {
          code: McpErrorCode.Unauthorized,
          message: 'Forbidden: invalid token or browser origin.',
        } satisfies McpRpcError,
      });
      return;
    }

    /** 解析后的请求路径。 */
    const pathname = new URL(request.url ?? '/', `http://${this.host}`).pathname;

    if (request.method === 'GET' && pathname === MCP_BRIDGE_HEALTH_PATH) {
      writeJsonResponse(response, 200, this.getHealthSnapshot());
      return;
    }

    if (request.method === 'POST' && pathname === MCP_BRIDGE_RPC_PATH) {
      try {
        /** 解析后的 RPC 代理请求体。 */
        const body = await readJsonBody(request);
        if (
          !isPlainRecord(body) ||
          typeof body.method !== 'string' ||
          !VALID_RPC_METHODS.has(body.method)
        ) {
          throw new BridgeRpcError(McpErrorCode.InvalidParams, 'Invalid or missing RPC method.');
        }
        /** 可选 RPC 参数对象。 */
        const params = isPlainRecord(body.params) ? body.params : undefined;
        /** 转发给扩展执行后的结果。 */
        const result = await this.callExtension(body.method as McpRpcMethod, params);
        writeJsonResponse(response, 200, { ok: true, result });
      } catch (error) {
        /** 归一化后的结构化 RPC 错误。 */
        const rpcError: McpRpcError =
          error instanceof BridgeRpcError
            ? {
                code: error.code,
                message: error.message,
                ...(error.details !== undefined ? { details: error.details } : {}),
              }
            : {
                code: McpErrorCode.InternalError,
                message: error instanceof Error ? error.message : 'Unexpected broker error.',
              };
        writeJsonResponse(response, 200, { ok: false, error: rpcError });
      }
      return;
    }

    writeJsonResponse(response, 404, {
      ok: false,
      error: {
        code: McpErrorCode.NotFound,
        message: 'Unknown broker endpoint.',
      } satisfies McpRpcError,
    });
  }

  /**
   * 接管一条新的扩展 WebSocket 连接，强制要求在超时窗口内完成 `hello` Token 握手。
   * @param socket 新建立的 WebSocket 连接
   */
  private handleWsConnection(socket: WebSocket): void {
    /** 是否已通过首帧握手认证。 */
    let authenticated = false;
    /** 握手超时保护（5 秒内未发送合法 `hello` 则强制关闭）。 */
    const authTimer = setTimeout(() => {
      if (!authenticated) {
        socket.close(WS_CLOSE_CODE_UNAUTHORIZED, 'Handshake timeout');
      }
    }, 5_000);

    socket.on('message', (rawData) => {
      /** 解析后的协议帧。 */
      const frame = parseWsFrame(rawData);
      if (!frame) {
        return;
      }

      if (!authenticated) {
        if (frame.type !== 'hello') {
          clearTimeout(authTimer);
          socket.close(WS_CLOSE_CODE_UNAUTHORIZED, 'Expected hello frame');
          return;
        }
        if (
          frame.protocolVersion !== MCP_BRIDGE_PROTOCOL_VERSION ||
          !isTokenEqual(frame.token, this.getToken())
        ) {
          clearTimeout(authTimer);
          socket.close(WS_CLOSE_CODE_UNAUTHORIZED, 'Invalid pairing token or protocol version');
          return;
        }
        clearTimeout(authTimer);
        authenticated = true;
        this.activateSession(socket, {
          extensionId: frame.extensionId,
          extensionVersion: frame.extensionVersion,
          allowDynamicJs: Boolean(frame.allowDynamicJs),
        });
        return;
      }

      if (frame.type === 'ping') {
        sendWsFrame(socket, { type: 'pong', ts: frame.ts });
        return;
      }

      if (frame.type === 'hello') {
        // 允许扩展在设置变更（如切换 allowDynamicJs）时重发 hello 刷新元数据
        if (isTokenEqual(frame.token, this.getToken()) && this.activeSession?.socket === socket) {
          this.activeSession.allowDynamicJs = Boolean(frame.allowDynamicJs);
          this.activeSession.extensionVersion = frame.extensionVersion;
          sendWsFrame(socket, {
            type: 'hello-ack',
            protocolVersion: MCP_BRIDGE_PROTOCOL_VERSION,
            serverVersion: this.serverVersion,
            sessionId: this.activeSession.sessionId,
          });
        }
        return;
      }

      if (frame.type === 'rpc-response') {
        /** 对应请求 ID 的挂起记录。 */
        const pending = this.pendingCalls.get(frame.id);
        if (!pending) {
          return;
        }
        clearTimeout(pending.timer);
        this.pendingCalls.delete(frame.id);
        if (frame.ok) {
          pending.resolve(frame.result);
        } else {
          pending.reject(
            new BridgeRpcError(
              frame.error.code,
              frame.error.message,
              frame.error.details,
            ),
          );
        }
      }
    });

    socket.on('close', () => {
      clearTimeout(authTimer);
      if (this.activeSession?.socket === socket) {
        this.activeSession = null;
        this.rejectAllPending(
          new BridgeRpcError(
            McpErrorCode.BridgeDisconnected,
            'ReqFreedom Chrome extension disconnected during request.',
          ),
        );
      }
    });

    socket.on('error', () => {
      clearTimeout(authTimer);
    });
  }

  /**
   * 激活新认证的扩展会话，如存在旧会话则平滑替换并回传 `hello-ack`。
   * @param socket 已通过认证的 WebSocket 连接
   * @param meta 扩展上报的元数据
   */
  private activateSession(
    socket: WebSocket,
    meta: { extensionId: string; extensionVersion: string; allowDynamicJs: boolean },
  ): void {
    /** 先前活跃的扩展会话（若存在则主动关闭替换）。 */
    const previous = this.activeSession;
    /** 本次新会话的唯一 ID。 */
    const sessionId = randomUUID();
    this.activeSession = {
      socket,
      sessionId,
      extensionId: meta.extensionId,
      extensionVersion: meta.extensionVersion,
      allowDynamicJs: meta.allowDynamicJs,
      connectedAt: Date.now(),
    };

    if (previous && previous.socket !== socket) {
      try {
        previous.socket.close(WS_CLOSE_CODE_REPLACED, 'Replaced by newer extension session');
      } catch {
        // 忽略旧连接已断开的异常
      }
    }

    sendWsFrame(socket, {
      type: 'hello-ack',
      protocolVersion: MCP_BRIDGE_PROTOCOL_VERSION,
      serverVersion: this.serverVersion,
      sessionId,
    });
  }

  /**
   * 拒绝并清空所有在途 RPC 请求。
   * @param error 统一回传的错误对象
   */
  private rejectAllPending(error: BridgeRpcError): void {
    for (const pending of this.pendingCalls.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pendingCalls.clear();
  }
}
