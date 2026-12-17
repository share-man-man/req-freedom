import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import {
  DnrRuleActionType,
  InsertScriptCodeType,
  InsertScriptTiming,
  MatchType,
  McpErrorCode,
  McpRpcMethod,
  MockBodyType,
  MockResponseDelivery,
  MockResponseMode,
  PagePatchTarget,
  RuleActionType,
  RuleExecutionChannel,
  RuleHitOutcome,
  RuleHitSkipReason,
  type RuleHitLog,
} from '@req-freedom/shared';
import type { BridgeStatusSnapshot, McpBridgeClient } from './bridge-client';
import { createReqFreedomMcpServer } from './mcp-tools';

/**
 * 构造可配置响应与策略开关的内存 Mock Bridge 客户端。
 * @param options 模拟的扩展策略与 RPC 处理函数
 * @returns 满足 `McpBridgeClient` 接口的桩对象
 */
function createMockBridge(options: {
  allowDynamicJs?: boolean;
  onCall?: (method: McpRpcMethod, params?: Record<string, unknown>) => unknown;
}): McpBridgeClient & { calls: Array<{ method: McpRpcMethod; params?: Record<string, unknown> }> } {
  /** 记录所有成功下发到扩展层的 RPC 调用。 */
  const calls: Array<{ method: McpRpcMethod; params?: Record<string, unknown> }> = [];
  return {
    calls,
    async start() {
      // 测试桩无需启动端口
    },
    async close() {
      // 测试桩无需关闭端口
    },
    async getStatus(): Promise<BridgeStatusSnapshot> {
      return {
        role: 'leader',
        host: '127.0.0.1',
        port: 4319,
        configPath: '/tmp/bridge.json',
        bridgeConnected: true,
        extension: {
          extensionId: 'mock-ext-id',
          extensionVersion: '0.12.0',
          allowDynamicJs: options.allowDynamicJs ?? false,
          connectedAt: 1700000000000,
        },
      };
    },
    async call<T = unknown>(method: McpRpcMethod, params?: Record<string, unknown>): Promise<T> {
      calls.push({ method, params });
      return (options.onCall ? options.onCall(method, params) : { ok: true }) as T;
    },
  };
}

/**
 * 将 MCP Server 与测试 Client 通过内存双工通道连接起来。
 * @param bridge 内存 Mock Bridge 客户端
 * @returns 已连接就绪的 MCP Client 与清理函数
 */
async function connectTestMcpClient(bridge: McpBridgeClient): Promise<{
  client: Client;
  close: () => Promise<void>;
}> {
  /** 注册全部工具与资源的 MCP Server。 */
  const server = createReqFreedomMcpServer(bridge);
  /** 内存双向传输对。 */
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  /** 测试用 MCP Client。 */
  const client = new Client({ name: 'vitest-client', version: '1.0.0' });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return {
    client,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

describe('ReqFreedom MCP tools & resources', () => {
  it('blocks dynamic JS rules by default and allows CSS injection & static mocks', async () => {
    /** 默认禁止动态 JS 的测试桩。 */
    const bridge = createMockBridge({ allowDynamicJs: false });
    /** 已连接的测试 MCP Client。 */
    const { client, close } = await connectTestMcpClient(bridge);
    try {
      // 1. JS 注入被默认拦截且不转发到扩展
      /** JS 注入调用返回结果。 */
      const jsInjectResult = await client.callTool({
        name: 'upsert_rule',
        arguments: {
          rule: {
            name: 'Inject JS',
            enabled: true,
            channel: RuleExecutionChannel.PagePatch,
            pagePatch: {
              target: PagePatchTarget.Document,
              condition: { matchType: MatchType.Contains, pattern: 'example.com' },
              action: {
                type: RuleActionType.InsertScript,
                codeType: InsertScriptCodeType.JavaScript,
                timing: InsertScriptTiming.DocumentEnd,
                code: 'console.log(1);',
              },
            },
          },
        },
      });
      expect(jsInjectResult.isError).toBe(true);
      expect(JSON.stringify(jsInjectResult.content)).toContain(McpErrorCode.DynamicJsForbidden);
      expect(bridge.calls).toHaveLength(0);

      // 2. 动态 Mock 被默认拦截
      /** 动态 Mock 调用返回结果。 */
      const dynamicMockResult = await client.callTool({
        name: 'upsert_rule',
        arguments: {
          rule: {
            name: 'Dynamic Mock',
            enabled: true,
            channel: RuleExecutionChannel.PagePatch,
            pagePatch: {
              target: PagePatchTarget.Request,
              condition: { matchType: MatchType.Contains, pattern: '/api/items' },
              actions: [
                {
                  type: RuleActionType.MockResponse,
                  delivery: MockResponseDelivery.Buffered,
                  mode: MockResponseMode.Dynamic,
                  statusCode: 200,
                  functionCode: 'return { ok: true };',
                },
              ],
            },
          },
        },
      });
      expect(dynamicMockResult.isError).toBe(true);
      expect(JSON.stringify(dynamicMockResult.content)).toContain(McpErrorCode.DynamicJsForbidden);
      expect(bridge.calls).toHaveLength(0);

      // 3. CSS 注入安全放行并正常透传扩展
      /** CSS 注入调用返回结果。 */
      const cssResult = await client.callTool({
        name: 'upsert_rule',
        arguments: {
          rule: {
            name: 'Inject CSS',
            enabled: true,
            channel: RuleExecutionChannel.PagePatch,
            pagePatch: {
              target: PagePatchTarget.Document,
              condition: { matchType: MatchType.Contains, pattern: 'example.com' },
              action: {
                type: RuleActionType.InsertScript,
                codeType: InsertScriptCodeType.Css,
                timing: InsertScriptTiming.DocumentEnd,
                code: 'body { opacity: 0.9; }',
              },
            },
          },
        },
      });
      expect(cssResult.isError).not.toBe(true);
      expect(bridge.calls).toHaveLength(1);
      expect(bridge.calls[0]?.method).toBe(McpRpcMethod.ConfigUpsertRule);

      // 4. 静态 Mock 放行
      /** 静态 Mock 调用返回结果。 */
      const staticMockResult = await client.callTool({
        name: 'upsert_rule',
        arguments: {
          rule: {
            name: 'Static JSON Mock',
            enabled: true,
            channel: RuleExecutionChannel.PagePatch,
            pagePatch: {
              target: PagePatchTarget.Request,
              condition: { matchType: MatchType.Contains, pattern: '/api/ok' },
              actions: [
                {
                  type: RuleActionType.MockResponse,
                  delivery: MockResponseDelivery.Buffered,
                  mode: MockResponseMode.Static,
                  statusCode: 200,
                  bodyType: MockBodyType.Json,
                  body: '{"ok":true}',
                },
              ],
            },
          },
        },
      });
      expect(staticMockResult.isError).not.toBe(true);
      expect(bridge.calls).toHaveLength(2);
    } finally {
      await close();
    }
  });

  it('allows dynamic JS rules when extension explicitly reports allowDynamicJs=true', async () => {
    /** 显式放行动态 JS 的测试桩。 */
    const bridge = createMockBridge({ allowDynamicJs: true });
    /** 已连接的测试 MCP Client。 */
    const { client, close } = await connectTestMcpClient(bridge);
    try {
      /** 动态 Mock 调用结果。 */
      const result = await client.callTool({
        name: 'upsert_rule',
        arguments: {
          rule: {
            name: 'Dynamic Mock Allowed',
            enabled: true,
            channel: RuleExecutionChannel.PagePatch,
            pagePatch: {
              target: PagePatchTarget.Request,
              condition: { matchType: MatchType.Contains, pattern: '/api/dynamic' },
              actions: [
                {
                  type: RuleActionType.MockResponse,
                  delivery: MockResponseDelivery.Buffered,
                  mode: MockResponseMode.Dynamic,
                  statusCode: 200,
                  functionCode: 'return { ok: true };',
                },
              ],
            },
          },
        },
      });
      expect(result.isError).not.toBe(true);
      expect(bridge.calls).toHaveLength(1);
    } finally {
      await close();
    }
  });

  it('filters hit logs by ruleId, outcome, and limit, and serves v6 schema reference resource', async () => {
    /** 模拟标签页返回的多条命中日志。 */
    const mockHitLog: RuleHitLog = {
      truncated: false,
      hits: [
        {
          ruleId: 'r-1',
          action: DnrRuleActionType.Block,
          url: 'https://example.com/a',
          method: 'GET',
          outcome: RuleHitOutcome.Applied,
          at: 1000,
        },
        {
          ruleId: 'r-2',
          action: RuleActionType.MockResponse,
          url: 'https://example.com/b',
          method: 'POST',
          outcome: RuleHitOutcome.Skipped,
          reason: RuleHitSkipReason.SyncXhr,
          at: 2000,
        },
        {
          ruleId: 'r-1',
          action: DnrRuleActionType.Block,
          url: 'https://example.com/c',
          method: 'GET',
          outcome: RuleHitOutcome.Applied,
          at: 3000,
        },
      ],
    };
    /** 测试桩。 */
    const bridge = createMockBridge({
      onCall: (method) => (method === McpRpcMethod.HitsGetLog ? mockHitLog : { ok: true }),
    });
    /** 已连接的测试 MCP Client。 */
    const { client, close } = await connectTestMcpClient(bridge);
    try {
      /** 按 ruleId 与 limit 过滤查询命中日志。 */
      const response = await client.callTool({
        name: 'get_rule_hit_log',
        arguments: { tabId: 42, ruleId: 'r-1', outcome: RuleHitOutcome.Applied, limit: 1 },
      });
      expect(response.isError).not.toBe(true);
      /** 文本内容数组。 */
      const blocks = response.content as Array<{ type: string; text?: string }>;
      /** 首个文本块。 */
      const firstBlock = blocks[0];
      expect(firstBlock?.type).toBe('text');
      /** 过滤后的日志 JSON。 */
      const parsed = JSON.parse(firstBlock?.text ?? '{}') as {
        matchedCount: number;
        hits: Array<{ url: string; at: number }>;
      };
      expect(parsed.matchedCount).toBe(2);
      expect(parsed.hits).toHaveLength(1);
      expect(parsed.hits[0]?.url).toBe('https://example.com/c');

      /** 读取内建的 v6 规则参考资源。 */
      const resource = await client.readResource({ uri: 'req-freedom://schema/v6-reference' });
      /** 首条资源内容项。 */
      const firstContent = resource.contents[0];
      expect(firstContent && 'text' in firstContent ? firstContent.text : '').toContain(
        'schemaVersion: 6',
      );
    } finally {
      await close();
    }
  });
});
