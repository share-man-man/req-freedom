import { describe, expect, it, vi } from 'vitest';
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
  type McpBridgeSettings,
  type McpMutationResult,
  type RuleGroup,
} from '@req-freedom/shared';
import type { ConfigurationHistoryStatus, ConfigurationSnapshot } from '@req-freedom/core';
import {
  executeMcpRpcCommand,
  type McpCommandDependencies,
} from './mcp-command-handler';

/**
 * 构建带内存状态与历史栈模拟的扩展命令测试夹具。
 * @param allowDynamicJs 初始是否允许动态 JS 规则
 * @returns 可观察内部状态与调用记录的测试环境
 */
function createCommandHarness(allowDynamicJs = false) {
  /** 当前内存规则分组。 */
  let groups: RuleGroup[] = [];
  /** 当前内存全局开关。 */
  let enabled = true;
  /** 历史快照栈（用于测试 undo/redo）。 */
  const snapshots: Array<{ snapshot: ConfigurationSnapshot; label: string }> = [
    { snapshot: { enabled: true, groups: [] }, label: 'init' },
  ];
  /** 当前历史游标。 */
  let cursor = 0;
  /** 模拟的扩展 MCP 设置。 */
  const settings: McpBridgeSettings = {
    enabled: true,
    port: 4319,
    token: 'a'.repeat(32),
    allowDynamicJs,
  };
  /** DNR 同步间谍函数。 */
  const syncDnrRuleSets = vi.fn(async () => undefined);
  /** 图标同步间谍函数。 */
  const syncActionIcons = vi.fn(async () => undefined);

  /** 计算当前历史栈按钮状态。 */
  const getHistoryStatus = (): ConfigurationHistoryStatus => ({
    canUndo: cursor > 0,
    canRedo: cursor < snapshots.length - 1,
    undoLabel: cursor > 0 ? (snapshots[cursor]?.label ?? null) : null,
    redoLabel: cursor < snapshots.length - 1 ? (snapshots[cursor + 1]?.label ?? null) : null,
  });

  /** 传给 `executeMcpRpcCommand` 的依赖对象。 */
  const deps: McpCommandDependencies = {
    getGroups: async () => structuredClone(groups),
    getEnabled: async () => enabled,
    getDnrIssues: async () => ({}),
    getSettings: async () => ({ ...settings }),
    commitConfiguration: async (snapshot, label) => {
      groups = structuredClone(snapshot.groups);
      enabled = snapshot.enabled;
      snapshots.splice(cursor + 1);
      snapshots.push({ snapshot: structuredClone(snapshot), label });
      cursor = snapshots.length - 1;
      return getHistoryStatus();
    },
    undoConfiguration: async () => {
      if (cursor <= 0) {
        return null;
      }
      cursor -= 1;
      /** 目标历史快照。 */
      const target = snapshots[cursor]!;
      groups = structuredClone(target.snapshot.groups);
      enabled = target.snapshot.enabled;
      return { snapshot: structuredClone(target.snapshot), status: getHistoryStatus() };
    },
    redoConfiguration: async () => {
      if (cursor >= snapshots.length - 1) {
        return null;
      }
      cursor += 1;
      /** 目标历史快照。 */
      const target = snapshots[cursor]!;
      groups = structuredClone(target.snapshot.groups);
      enabled = target.snapshot.enabled;
      return { snapshot: structuredClone(target.snapshot), status: getHistoryStatus() };
    },
    syncDnrRuleSets,
    syncActionIcons,
    listTabs: async () => [
      {
        tabId: 10,
        windowId: 1,
        title: 'App',
        url: 'https://example.com',
        active: true,
      },
    ],
    listHitTabs: () => [{ tabId: 10, total: 1, lastHitAt: 1700000000000 }],
    getHitSummary: () => ({ ruleIds: ['r-1'], skippedRuleIds: {}, truncated: false }),
    getHitLog: () => ({
      truncated: false,
      hits: [
        {
          ruleId: 'r-1',
          action: DnrRuleActionType.Block,
          url: 'https://example.com/api',
          method: 'GET',
          outcome: RuleHitOutcome.Applied,
          at: 1700000000000,
        },
      ],
    }),
    clearHits: () => ({ ruleIds: [], skippedRuleIds: {}, truncated: false }),
    listSseSessions: async () => [],
    sendSseNext: async () => {
      throw new Error('no session');
    },
  };

  return {
    deps,
    settings,
    syncDnrRuleSets,
    getState: () => ({ groups, enabled }),
  };
}

describe('executeMcpRpcCommand', () => {
  it('enforces dynamic JS block on extension side even when called directly', async () => {
    /** 默认禁止动态 JS 的测试环境。 */
    const harness = createCommandHarness(false);

    /** 尝试直接通过 RPC 写入 JS 注入规则。 */
    const blocked = await executeMcpRpcCommand(
      McpRpcMethod.ConfigUpsertRule,
      {
        rule: {
          name: 'Direct JS Inject',
          enabled: true,
          channel: RuleExecutionChannel.PagePatch,
          pagePatch: {
            target: PagePatchTarget.Document,
            condition: { matchType: MatchType.Contains, pattern: 'example.com' },
            action: {
              type: RuleActionType.InsertScript,
              codeType: InsertScriptCodeType.JavaScript,
              timing: InsertScriptTiming.DocumentEnd,
              code: 'alert(1)',
            },
          },
        },
      },
      harness.deps,
    );

    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(blocked.error.code).toBe(McpErrorCode.DynamicJsForbidden);
    }
    expect(harness.getState().groups).toHaveLength(0);

    // 显式在扩展设置里放行后允许写入
    harness.settings.allowDynamicJs = true;
    /** 放行后再次写入结果。 */
    const allowed = await executeMcpRpcCommand(
      McpRpcMethod.ConfigUpsertRule,
      {
        rule: {
          name: 'Direct JS Inject',
          enabled: true,
          channel: RuleExecutionChannel.PagePatch,
          pagePatch: {
            target: PagePatchTarget.Document,
            condition: { matchType: MatchType.Contains, pattern: 'example.com' },
            action: {
              type: RuleActionType.InsertScript,
              codeType: InsertScriptCodeType.JavaScript,
              timing: InsertScriptTiming.DocumentEnd,
              code: 'alert(1)',
            },
          },
        },
      },
      harness.deps,
    );
    expect(allowed.ok).toBe(true);
    expect(harness.getState().groups[0]?.rules).toHaveLength(1);
  });

  it('commits rule mutations to undo history, syncs DNR, and supports undo/redo & hit logs', async () => {
    /** 默认安全策略测试环境。 */
    const harness = createCommandHarness(false);

    // 1. 新建分组
    /** 创建分组返回结果。 */
    const groupRes = await executeMcpRpcCommand(
      McpRpcMethod.ConfigUpsertGroup,
      { name: 'AI Debug' },
      harness.deps,
    );
    expect(groupRes.ok).toBe(true);
    /** 新建分组 ID。 */
    const groupId = groupRes.ok ? (groupRes.result as McpMutationResult).groupId : undefined;
    expect(groupId).toBeTruthy();

    // 2. 新建一条静态 Mock 规则
    /** 创建静态 Mock 规则返回结果。 */
    const ruleRes = await executeMcpRpcCommand(
      McpRpcMethod.ConfigUpsertRule,
      {
        groupId,
        rule: {
          name: 'Mock Profile',
          enabled: true,
          channel: RuleExecutionChannel.PagePatch,
          pagePatch: {
            target: PagePatchTarget.Request,
            condition: { matchType: MatchType.Contains, pattern: '/api/profile' },
            actions: [
              {
                type: RuleActionType.MockResponse,
                delivery: MockResponseDelivery.Buffered,
                mode: MockResponseMode.Static,
                statusCode: 200,
                bodyType: MockBodyType.Json,
                body: '{"name":"ok"}',
              },
            ],
          },
        },
      },
      harness.deps,
    );
    expect(ruleRes.ok).toBe(true);
    expect(harness.syncDnrRuleSets).toHaveBeenCalledTimes(2);
    expect(harness.getState().groups[0]?.rules).toHaveLength(1);

    // 3. 撤销后规则应回滚
    /** 撤销结果。 */
    const undoRes = await executeMcpRpcCommand(McpRpcMethod.ConfigUndo, undefined, harness.deps);
    expect(undoRes.ok).toBe(true);
    expect(harness.getState().groups[0]?.rules).toHaveLength(0);

    // 4. 重做后规则恢复
    /** 重做结果。 */
    const redoRes = await executeMcpRpcCommand(McpRpcMethod.ConfigRedo, undefined, harness.deps);
    expect(redoRes.ok).toBe(true);
    expect(harness.getState().groups[0]?.rules).toHaveLength(1);

    // 5. 查询命中日志与标签页
    /** 命中日志结果。 */
    const hitLogRes = await executeMcpRpcCommand(
      McpRpcMethod.HitsGetLog,
      { tabId: 10 },
      harness.deps,
    );
    expect(hitLogRes.ok).toBe(true);
    if (hitLogRes.ok) {
      expect((hitLogRes.result as { hits: unknown[] }).hits).toHaveLength(1);
    }
  });
});
