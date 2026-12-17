import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  MCP_BRIDGE_DEFAULT_HOST,
  MCP_HTTP_ENDPOINT_PATH,
  McpErrorCode,
} from '@req-freedom/shared';
import { isTokenEqual } from './bridge-broker';
import type { McpBridgeClient } from './bridge-client';
import { createReqFreedomMcpServer } from './mcp-tools';

/** Streamable HTTP MCP 服务端启动配置。 */
export interface StreamableHttpServerOptions {
  /** 监听端口（仅绑定回环地址 `127.0.0.1`）。 */
  port: number;
  /** 底层与 Chrome 扩展通信的 Bridge 客户端。 */
  bridge: McpBridgeClient;
  /** 可选 Bearer Token 校验回调；返回非空串时强制校验 `Authorization: Bearer <token>`。 */
  getToken?: () => string;
}

/**
 * 校验本机 Streamable HTTP MCP 请求安全边界（拒绝携带浏览器 Origin 头并校验可选 Token）。
 * @param request Node HTTP 请求对象
 * @param expectedToken 可选期望 Token
 * @returns 校验通过返回 `true`
 */
function verifyStreamableHttpRequest(
  request: IncomingMessage,
  expectedToken?: string,
): boolean {
  // 关键步骤：禁止任何浏览器页面直接跨域探测或调用本机 MCP HTTP 端点。
  if (request.headers.origin !== undefined) {
    return false;
  }
  if (!expectedToken) {
    return true;
  }
  /** 授权请求头原文。 */
  const authHeader = request.headers.authorization;
  if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
    return false;
  }
  /** 剥离 Bearer 前缀后的 Token。 */
  const provided = authHeader.slice('Bearer '.length).trim();
  return isTokenEqual(provided, expectedToken);
}

/**
 * 写出简洁 JSON 错误响应。
 * @param response Node HTTP 响应对象
 * @param statusCode HTTP 状态码
 * @param code 结构化错误码
 * @param message 错误说明
 */
function writeError(
  response: ServerResponse,
  statusCode: number,
  code: McpErrorCode,
  message: string,
): void {
  response.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  response.end(JSON.stringify({ error: { code, message } }));
}

/**
 * 启动仅限本机回环访问的无状态 Streamable HTTP MCP 服务端（供支持 HTTP MCP 的客户端使用）。
 * @param options 监听端口、Bridge 客户端与可选鉴权回调
 * @returns 实际绑定端口及关闭函数
 */
export async function startStreamableHttpMcpServer(
  options: StreamableHttpServerOptions,
): Promise<{ port: number; close: () => Promise<void> }> {
  /** 承载 `/mcp` 端点的本机 HTTP 服务。 */
  const server = http.createServer(async (request, response) => {
    /** 请求路径。 */
    const pathname = new URL(request.url ?? '/', `http://${MCP_BRIDGE_DEFAULT_HOST}`).pathname;
    if (pathname !== MCP_HTTP_ENDPOINT_PATH) {
      writeError(response, 404, McpErrorCode.NotFound, 'Unknown MCP HTTP endpoint.');
      return;
    }
    if (!verifyStreamableHttpRequest(request, options.getToken?.())) {
      writeError(
        response,
        403,
        McpErrorCode.Unauthorized,
        'Forbidden: invalid token or browser origin.',
      );
      return;
    }
    if (request.method !== 'POST') {
      writeError(
        response,
        405,
        McpErrorCode.InvalidParams,
        'Stateless Streamable HTTP MCP endpoint only accepts POST requests.',
      );
      return;
    }

    /** 本次请求独享的无状态 MCP Server 与 Transport。 */
    const mcpServer = createReqFreedomMcpServer(options.bridge);
    /** 无状态 Streamable HTTP 传输层。 */
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });
    response.on('close', () => {
      void transport.close().catch(() => undefined);
      void mcpServer.close().catch(() => undefined);
    });

    try {
      await mcpServer.connect(transport);
      await transport.handleRequest(request, response);
    } catch (error) {
      if (!response.headersSent) {
        writeError(
          response,
          500,
          McpErrorCode.InternalError,
          error instanceof Error ? error.message : 'Failed to handle MCP HTTP request.',
        );
      }
    }
  });

  await new Promise<void>((resolve, reject) => {
    /** 启动失败监听。 */
    const onError = (error: Error): void => {
      server.off('listening', onListening);
      reject(error);
    };
    /** 启动成功监听。 */
    const onListening = (): void => {
      server.off('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(options.port, MCP_BRIDGE_DEFAULT_HOST);
  });

  /** 实际绑定的端口信息。 */
  const address = server.address();
  /** 最终监听端口号。 */
  const boundPort = address && typeof address === 'object' ? address.port : options.port;

  return {
    port: boundPort,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
