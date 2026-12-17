import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import {
  MCP_BRIDGE_DEFAULT_HOST,
  MCP_BRIDGE_PROTOCOL_VERSION,
  MCP_BRIDGE_RPC_PATH,
  MCP_BRIDGE_WS_PATH,
  McpErrorCode,
  McpRpcMethod,
  type McpWsFrame,
} from '@req-freedom/shared';
import {
  BridgeBroker,
  BridgeRpcError,
  WS_CLOSE_CODE_UNAUTHORIZED,
} from './bridge-broker';
import { AutoBridgeClient } from './bridge-client';

/** 固定测试配对 Token（32 字符以上）。 */
const TEST_TOKEN = '0123456789abcdef0123456789abcdef';
/** 模拟 Chrome 扩展的 Origin 请求头。 */
const EXTENSION_ORIGIN = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop';

/**
 * 打开一条模拟 Chrome 扩展的 WebSocket 并完成 `hello` 握手。
 * @param port 目标本地端口
 * @param options 握手参数与 RPC 处理回调
 * @returns 已完成认证的 WebSocket 实例
 */
async function connectMockExtension(
  port: number,
  options: {
    token?: string;
    origin?: string;
    allowDynamicJs?: boolean;
    onRpc?: (method: McpRpcMethod, params?: Record<string, unknown>) => unknown;
  } = {},
): Promise<WebSocket> {
  /** 模拟扩展侧 WebSocket 客户端。 */
  const ws = new WebSocket(`ws://${MCP_BRIDGE_DEFAULT_HOST}:${port}${MCP_BRIDGE_WS_PATH}`, {
    origin: options.origin ?? EXTENSION_ORIGIN,
  });

  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => {
      /** 握手帧。 */
      const hello: McpWsFrame = {
        type: 'hello',
        protocolVersion: MCP_BRIDGE_PROTOCOL_VERSION,
        token: options.token ?? TEST_TOKEN,
        extensionId: 'test-ext-id',
        extensionVersion: '0.12.0',
        allowDynamicJs: options.allowDynamicJs ?? false,
      };
      ws.send(JSON.stringify(hello));
    });
    ws.once('error', reject);
    ws.on('message', (raw) => {
      /** 收到的协议帧。 */
      const frame = JSON.parse(raw.toString('utf8')) as McpWsFrame;
      if (frame.type === 'hello-ack') {
        resolve();
        return;
      }
      if (frame.type === 'rpc-request') {
        try {
          /** RPC 处理返回值。 */
          const result = options.onRpc ? options.onRpc(frame.method, frame.params) : { ok: true };
          /** 成功响应帧。 */
          const reply: McpWsFrame = {
            type: 'rpc-response',
            id: frame.id,
            ok: true,
            result,
          };
          ws.send(JSON.stringify(reply));
        } catch (error) {
          /** 失败响应帧。 */
          const reply: McpWsFrame = {
            type: 'rpc-response',
            id: frame.id,
            ok: false,
            error: {
              code: McpErrorCode.InternalError,
              message: error instanceof Error ? error.message : 'mock error',
            },
          };
          ws.send(JSON.stringify(reply));
        }
      }
    });
    ws.once('close', (code) => {
      reject(new Error(`Closed before hello-ack with code ${code}`));
    });
  });

  return ws;
}

describe('BridgeBroker and AutoBridgeClient', () => {
  /** 每个用例结束后需要清理的回调列表。 */
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      /** 待执行的清理函数。 */
      const cleanup = cleanups.pop();
      await cleanup?.();
    }
  });

  it('rejects non-extension Origin upgrades and invalid pairing tokens', async () => {
    /** 测试用随机端口 Broker。 */
    const broker = new BridgeBroker({
      port: 0,
      getToken: () => TEST_TOKEN,
      serverVersion: '0.1.0',
    });
    /** 绑定的本地端口。 */
    const port = await broker.start();
    cleanups.push(() => broker.close());

    // 1. 普通网页 Origin 必须被 HTTP 403 直接拦截
    /** 伪装成恶意网站的 WS 连接。 */
    const evilWs = new WebSocket(`ws://${MCP_BRIDGE_DEFAULT_HOST}:${port}${MCP_BRIDGE_WS_PATH}`, {
      origin: 'https://evil.example',
    });
    /** 升级阶段收到的 HTTP 错误状态码。 */
    const rejectedStatus = await new Promise<number>((resolve, reject) => {
      evilWs.once('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
      evilWs.once('open', () => reject(new Error('Expected evil origin to be rejected')));
    });
    expect(rejectedStatus).toBe(403);

    // 2. 合法扩展 Origin 但错误 Token 必须在握手阶段被 4001 关闭
    /** 使用错误 Token 的扩展连接。 */
    const badTokenWs = new WebSocket(`ws://${MCP_BRIDGE_DEFAULT_HOST}:${port}${MCP_BRIDGE_WS_PATH}`, {
      origin: EXTENSION_ORIGIN,
    });
    /** 关闭码。 */
    const closeCode = await new Promise<number>((resolve) => {
      badTokenWs.once('open', () => {
        badTokenWs.send(
          JSON.stringify({
            type: 'hello',
            protocolVersion: MCP_BRIDGE_PROTOCOL_VERSION,
            token: 'wrong-token-0000000000000000',
            extensionId: 'test-ext',
            extensionVersion: '0.12.0',
            allowDynamicJs: false,
          } satisfies McpWsFrame),
        );
      });
      badTokenWs.once('close', (code) => resolve(code));
    });
    expect(closeCode).toBe(WS_CLOSE_CODE_UNAUTHORIZED);

    // 3. 内部 /rpc 接口拒绝携带 Origin 请求头的浏览器跨站请求
    /** 模拟网页携带 Origin 调 /rpc 的响应。 */
    const browserRpcResponse = await fetch(
      `http://${MCP_BRIDGE_DEFAULT_HOST}:${port}${MCP_BRIDGE_RPC_PATH}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${TEST_TOKEN}`,
          Origin: 'https://evil.example',
        },
        body: JSON.stringify({ method: McpRpcMethod.ConfigGetSummary }),
      },
    );
    expect(browserRpcResponse.status).toBe(403);
  });

  it('supports multi-client Leader/Proxy sharing and automatic Leader failover', async () => {
    /** 首个启动的 MCP 客户端（应竞选成为 Leader）。 */
    const leaderClient = new AutoBridgeClient({
      port: 0,
      getToken: () => TEST_TOKEN,
      configPath: '/tmp/test-bridge.json',
      serverVersion: '0.1.0',
    });
    await leaderClient.start();
    cleanups.push(() => leaderClient.close());
    expect(leaderClient.getRole()).toBe('leader');

    /** 实际绑定的本地端口。 */
    const port = leaderClient.getPort();

    /** 并发启动的第二个 MCP 客户端（应自动切换为 Proxy）。 */
    const proxyClient = new AutoBridgeClient({
      port,
      getToken: () => TEST_TOKEN,
      configPath: '/tmp/test-bridge.json',
      serverVersion: '0.1.0',
    });
    await proxyClient.start();
    cleanups.push(() => proxyClient.close());
    expect(proxyClient.getRole()).toBe('proxy');

    /** 模拟 Chrome 扩展连入唯一 Leader 端口。 */
    const extWs = await connectMockExtension(port, {
      onRpc: (method, params) => ({ echoMethod: method, params, source: 'ext-1' }),
    });
    cleanups.push(() => {
      extWs.close();
    });

    // Proxy 透明经 Leader 向扩展发起 RPC
    /** Proxy 转发拿到的 RPC 返回。 */
    const proxiedResult = await proxyClient.call(McpRpcMethod.ConfigGetSummary, { ping: 1 });
    expect(proxiedResult).toEqual({
      echoMethod: McpRpcMethod.ConfigGetSummary,
      params: { ping: 1 },
      source: 'ext-1',
    });

    // 关闭原 Leader 进程：Proxy 再次探测状态时应自动选举接管为新 Leader
    await leaderClient.close();
    /** 故障转移后的状态快照。 */
    const failoverStatus = await proxyClient.getStatus();
    expect(failoverStatus.role).toBe('leader');
    expect(proxyClient.getRole()).toBe('leader');

    // 扩展重连到同一端口后，由新 Leader 直接承接 RPC
    /** 模拟扩展断线重连到新 Leader。 */
    const reconnectedWs = await connectMockExtension(port, {
      onRpc: (method) => ({ echoMethod: method, source: 'ext-reconnected' }),
    });
    cleanups.push(() => {
      reconnectedWs.close();
    });

    /** 新 Leader 直接发出的 RPC 结果。 */
    const failoverResult = await proxyClient.call(McpRpcMethod.TabsList);
    expect(failoverResult).toEqual({
      echoMethod: McpRpcMethod.TabsList,
      source: 'ext-reconnected',
    });
  });

  it('rejects RPC cleanly with BridgeDisconnected when no extension is online', async () => {
    /** 未连接任何扩展的 Broker。 */
    const broker = new BridgeBroker({
      port: 0,
      getToken: () => TEST_TOKEN,
      serverVersion: '0.1.0',
    });
    await broker.start();
    cleanups.push(() => broker.close());

    await expect(broker.callExtension(McpRpcMethod.ConfigGetSummary)).rejects.toMatchObject({
      name: BridgeRpcError.name,
      code: McpErrorCode.BridgeDisconnected,
    });
  });
});
