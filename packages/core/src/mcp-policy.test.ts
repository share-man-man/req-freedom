import { describe, expect, it } from 'vitest';
import {
  DnrRuleActionType,
  InsertScriptCodeType,
  InsertScriptTiming,
  MatchType,
  McpDynamicJsViolationReason,
  MockBodyType,
  MockResponseDelivery,
  MockResponseMode,
  PagePatchTarget,
  RequestBodyMode,
  RequestBodySourceMode,
  RuleActionType,
  RuleExecutionChannel,
  type DnrRule,
  type PagePatchRule,
  type RuleGroup,
} from '@req-freedom/shared';
import {
  buildMcpConfigSummary,
  deleteGroupFromList,
  deleteRuleFromGroups,
  findDynamicJsViolationsInGroups,
  findDynamicJsViolationsInRule,
  prepareRuleForMcpUpsert,
  setRuleEnabledInGroups,
  upsertGroupInList,
  upsertRuleInGroups,
} from './mcp-policy';

/** 构造一条合法 DNR 拦截规则。 */
function createDnrRule(id: string, dnrId: number, name = 'Block API'): DnrRule {
  return {
    id,
    name,
    enabled: true,
    channel: RuleExecutionChannel.Dnr,
    dnr: {
      id: dnrId,
      action: { type: DnrRuleActionType.Block },
      condition: { urlFilter: '||example.com/api' },
    },
  };
}

/** 构造一条静态响应 Mock 页面补丁规则。 */
function createStaticMockRule(id: string): PagePatchRule {
  return {
    id,
    name: 'Static Mock',
    enabled: true,
    channel: RuleExecutionChannel.PagePatch,
    pagePatch: {
      target: PagePatchTarget.Request,
      condition: { matchType: MatchType.Contains, pattern: '/api/user' },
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
  };
}

describe('mcp-policy', () => {
  it('blocks all three dynamic JS capabilities while allowing DNR, static mock, and CSS injection', () => {
    /** 合法 DNR 规则。 */
    const dnrRule = createDnrRule('r-dnr', 1000);
    /** 合法静态 Mock 规则。 */
    const staticMockRule = createStaticMockRule('r-static');
    /** 合法 CSS 文档注入规则。 */
    const cssRule: PagePatchRule = {
      id: 'r-css',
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
          code: 'body { color: red; }',
        },
      },
    };
    /** 触发拦截的 JS 注入规则。 */
    const jsInjectRule: PagePatchRule = {
      id: 'r-js',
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
          code: 'window.__hacked = true;',
        },
      },
    };
    /** 触发拦截的动态 Mock + 动态请求体组合规则。 */
    const dynamicRequestRule: PagePatchRule = {
      id: 'r-dyn',
      name: 'Dynamic Request & Mock',
      enabled: true,
      channel: RuleExecutionChannel.PagePatch,
      pagePatch: {
        target: PagePatchTarget.Request,
        condition: { matchType: MatchType.Contains, pattern: '/api/order' },
        actions: [
          {
            type: RuleActionType.MockResponse,
            delivery: MockResponseDelivery.Buffered,
            mode: MockResponseMode.Dynamic,
            statusCode: 200,
            functionCode: 'return { ok: true };',
          },
          {
            type: RuleActionType.ModifyRequest,
            body: {
              sourceMode: RequestBodySourceMode.Dynamic,
              functionCode: 'return JSON.stringify({ patched: true });',
            },
          },
        ],
      },
    };

    expect(findDynamicJsViolationsInRule(dnrRule)).toEqual([]);
    expect(findDynamicJsViolationsInRule(staticMockRule)).toEqual([]);
    expect(findDynamicJsViolationsInRule(cssRule)).toEqual([]);
    expect(findDynamicJsViolationsInRule(jsInjectRule)).toEqual([
      {
        ruleId: 'r-js',
        ruleName: 'Inject JS',
        reason: McpDynamicJsViolationReason.InsertScriptJs,
        field: 'pagePatch.action',
      },
    ]);
    expect(findDynamicJsViolationsInRule(dynamicRequestRule)).toEqual([
      {
        ruleId: 'r-dyn',
        ruleName: 'Dynamic Request & Mock',
        reason: McpDynamicJsViolationReason.DynamicMockResponse,
        field: 'pagePatch.actions[0]',
      },
      {
        ruleId: 'r-dyn',
        ruleName: 'Dynamic Request & Mock',
        reason: McpDynamicJsViolationReason.DynamicRequestBody,
        field: 'pagePatch.actions[1].body',
      },
    ]);

    /** 汇总整组检测。 */
    const groups: RuleGroup[] = [
      {
        id: 'g-1',
        name: 'Group 1',
        enabled: true,
        updatedAt: '2026-01-01T00:00:00.000Z',
        rules: [dnrRule, staticMockRule, cssRule, jsInjectRule, dynamicRequestRule],
      },
    ];
    expect(findDynamicJsViolationsInGroups(groups)).toHaveLength(3);
  });

  it('allows static request body modification', () => {
    /** 静态请求体改写规则。 */
    const staticBodyRule: PagePatchRule = {
      id: 'r-body',
      name: 'Static Body Patch',
      enabled: true,
      channel: RuleExecutionChannel.PagePatch,
      pagePatch: {
        target: PagePatchTarget.Request,
        condition: { matchType: MatchType.Contains, pattern: '/api/submit' },
        actions: [
          {
            type: RuleActionType.ModifyRequest,
            body: {
              sourceMode: RequestBodySourceMode.Static,
              mode: RequestBodyMode.MergeJson,
              content: '{"source":"mcp"}',
            },
          },
        ],
      },
    };
    expect(findDynamicJsViolationsInRule(staticBodyRule)).toEqual([]);
  });

  it('auto-allocates unique DNR IDs and preserves existing ID on same-rule update', () => {
    /** 现有分组（占用 dnr.id = 1000）。 */
    const groups: RuleGroup[] = [
      {
        id: 'g-1',
        name: 'Default',
        enabled: true,
        updatedAt: '2026-01-01T00:00:00.000Z',
        rules: [createDnrRule('r-1', 1000)],
      },
    ];
    /** 故意传入冲突 dnr.id = 1000 的新规则。 */
    const conflictingNewRule = createDnrRule('r-2', 1000, 'Second Rule');
    /** 预处理结果。 */
    const preparedNew = prepareRuleForMcpUpsert(conflictingNewRule, groups);
    expect(preparedNew.issue).toBeNull();
    expect(preparedNew.rule.channel).toBe(RuleExecutionChannel.Dnr);
    if (preparedNew.rule.channel === RuleExecutionChannel.Dnr) {
      expect(preparedNew.rule.dnr.id).toBe(1001);
    }

    /** 更新同业务 ID 规则时保留原 dnr.id = 1000。 */
    const updatedSameRule = createDnrRule('r-1', 0, 'Renamed Rule');
    /** 更新预处理结果。 */
    const preparedUpdate = prepareRuleForMcpUpsert(updatedSameRule, groups);
    expect(preparedUpdate.issue).toBeNull();
    if (preparedUpdate.rule.channel === RuleExecutionChannel.Dnr) {
      expect(preparedUpdate.rule.dnr.id).toBe(1000);
    }
  });

  it('performs immutable group & rule CRUD and builds compact summary', () => {
    /** 新建分组结果。 */
    const createdGroup = upsertGroupInList([], { name: 'API Mocks' }, '2026-01-02T00:00:00.000Z');
    expect(createdGroup.created).toBe(true);
    expect(createdGroup.nextGroups).toHaveLength(1);

    /** 往分组添加规则。 */
    const rule = createStaticMockRule('r-mock');
    /** 插入规则后的结果。 */
    const inserted = upsertRuleInGroups(
      createdGroup.nextGroups,
      rule,
      createdGroup.groupId,
      'Default',
      '2026-01-02T00:01:00.000Z',
    );
    expect(inserted).not.toBeNull();
    expect(inserted?.created).toBe(true);

    /** 关闭单条规则。 */
    const toggled = setRuleEnabledInGroups(
      inserted!.nextGroups,
      'r-mock',
      false,
      '2026-01-02T00:02:00.000Z',
    );
    expect(toggled?.rule.enabled).toBe(false);

    /** 生成配置摘要。 */
    const summary = buildMcpConfigSummary(toggled!.nextGroups, true, {}, false);
    expect(summary.groupCount).toBe(1);
    expect(summary.ruleCount).toBe(1);
    expect(summary.enabledRuleCount).toBe(0);
    expect(summary.allowDynamicJs).toBe(false);
    expect(summary.groups[0]?.rules[0]?.actionSummary).toEqual(['mock-response(static)']);

    /** 删除规则与分组。 */
    const afterRuleDelete = deleteRuleFromGroups(toggled!.nextGroups, 'r-mock');
    expect(afterRuleDelete?.deletedRule.id).toBe('r-mock');
    expect(afterRuleDelete?.nextGroups[0]?.rules).toHaveLength(0);

    /** 删除分组。 */
    const afterGroupDelete = deleteGroupFromList(afterRuleDelete!.nextGroups, createdGroup.groupId);
    expect(afterGroupDelete.deletedGroup?.id).toBe(createdGroup.groupId);
    expect(afterGroupDelete.nextGroups).toHaveLength(0);
  });
});
