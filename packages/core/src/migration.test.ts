import { describe, expect, it } from 'vitest';
import type { DnrRule, PagePatchRule, RuleGroup } from '@req-freedom/shared';
import {
  ALL_URLS_PATTERN,
  DnrRequestMethod,
  DnrRuleActionType,
  HeaderOperation,
  HttpMethod,
  MAX_RULE_ID_LENGTH,
  MatchType,
  MigrationWarningCode,
  MockResponseMode,
  RuleActionType,
  RuleExecutionChannel,
  RuleScopeType,
} from '@req-freedom/shared';
import { migrateRuleGroups } from './migration';

describe('migrateRuleGroups v2–v4 -> v5 幂等迁移', () => {
  it('双轮扫描先收集已有 v5 dnr.id，确定性拆分多动作旧规则并确保二次迁移 migrated=false', () => {
    /** 混有已有 v5 DNR 规则、多动作旧 DNR 规则与页面补丁规则的分组列表。 */
    const rawGroups = [
      {
        id: 'g1',
        name: 'Mixed',
        enabled: true,
        updatedAt: '2026-08-01T00:00:00.000Z',
        rules: [
          {
            id: 'legacy-multi',
            name: '映射并加头',
            enabled: true,
            channel: RuleExecutionChannel.Dnr,
            methods: [HttpMethod.Get, HttpMethod.Post],
            matchType: MatchType.Regex,
            pattern: '^https://cdn\\.example\\.com/(.*)$',
            actions: [
              { type: 'redirect', redirectUrl: 'https://local.test/\\1?id={{uuid}}' },
              {
                type: 'modify-headers',
                headers: [
                  { target: 'response', operation: HeaderOperation.Set, header: 'Cache-Control', value: 'no-store' },
                  { target: 'request', operation: HeaderOperation.Remove, header: 'X-Old', value: 'drop' },
                ],
              },
            ],
          },
          {
            id: 'already-v5',
            name: 'V5 Existing',
            enabled: true,
            channel: RuleExecutionChannel.Dnr,
            dnr: {
              id: 1000,
              action: { type: DnrRuleActionType.Allow },
              condition: { urlFilter: '/health' },
            },
          },
          {
            id: 'page-v4',
            name: 'Page Patch',
            enabled: true,
            channel: RuleExecutionChannel.PagePatch,
            methods: [HttpMethod.Get],
            matchType: MatchType.Equals,
            pattern: 'https://api.example.com/ok',
            actions: [
              {
                type: RuleActionType.MockResponse,
                mode: MockResponseMode.Static,
                statusCode: 200,
                body: 'ok',
              },
            ],
          },
        ],
      },
    ] as unknown as RuleGroup[];

    /** 首次迁移结果。 */
    const first = migrateRuleGroups(rawGroups);
    expect(first.migrated).toBe(true);
    /** 首次迁移后的组内规则列表。 */
    const rules = first.groups[0]!.rules;
    expect(rules).toHaveLength(4);

    /** 拆分出的第 1 条（保留原 ID，避开已有 v5 ID 1000 -> 1001）。 */
    const splitFirst = rules[0] as DnrRule;
    /** 拆分出的第 2 条（确定性 ID，dnr.id -> 1002）。 */
    const splitSecond = rules[1] as DnrRule;
    expect(splitFirst.id).toBe('legacy-multi');
    expect(splitFirst.dnr.id).toBe(1001);
    expect(splitFirst.dnr.condition).toEqual({
      regexFilter: '^https://cdn\\.example\\.com/(.*)$',
      requestMethods: [DnrRequestMethod.Get, DnrRequestMethod.Post],
    });
    expect(splitFirst.dnr.action).toEqual({
      type: DnrRuleActionType.Redirect,
      redirect: { regexSubstitution: 'https://local.test/\\1?id={{uuid}}' },
    });

    expect(splitSecond.id).toBe('legacy-multi__modify-headers');
    expect(splitSecond.dnr.id).toBe(1002);
    expect(splitSecond.dnr.action).toEqual({
      type: DnrRuleActionType.ModifyHeaders,
      requestHeaders: [{ header: 'X-Old', operation: HeaderOperation.Remove }],
      responseHeaders: [
        { header: 'Cache-Control', operation: HeaderOperation.Set, value: 'no-store' },
      ],
    });

    // 已有 v5 DNR 与 v4 PagePatch 保持原样
    expect((rules[2] as DnrRule).dnr.id).toBe(1000);
    expect((rules[3] as PagePatchRule).pattern).toBe('https://api.example.com/ok');

    expect(first.warnings).toContainEqual({
      code: MigrationWarningCode.DnrMultiActionSplit,
      sourceRuleId: 'legacy-multi',
      generatedRuleIds: ['legacy-multi', 'legacy-multi__modify-headers'],
    });
    expect(first.warnings).toContainEqual({
      code: MigrationWarningCode.DnrDynamicVariablesRemoved,
      ruleId: 'legacy-multi',
      fields: ['dnr.action.redirect.regexSubstitution'],
    });

    // 二次迁移必须严格幂等
    /** 第二次迁移结果。 */
    const second = migrateRuleGroups(first.groups);
    expect(second.migrated).toBe(false);
    expect(second.warnings).toEqual([]);
    expect(second.groups).toEqual(first.groups);
  });

  it('超长 rule.id（256 字符）拆分时安全截断且避免与已有 ID 冲突', () => {
    /** 恰好达到上限 256 字符的旧规则 ID。 */
    const longId = 'a'.repeat(MAX_RULE_ID_LENGTH);
    /** 预先占位，强制触发 `-2` 消歧后缀。 */
    const collidingId = `${'a'.repeat(MAX_RULE_ID_LENGTH - '__modify-headers'.length)}__modify-headers`;
    /** 含超长多动作旧规则与占位规则的分组。 */
    const rawGroups = [
      {
        id: 'g1',
        name: 'Long',
        enabled: true,
        updatedAt: '2026-08-01T00:00:00.000Z',
        rules: [
          {
            id: longId,
            name: 'Long',
            enabled: true,
            channel: RuleExecutionChannel.Dnr,
            methods: [],
            matchType: MatchType.Wildcard,
            pattern: ALL_URLS_PATTERN,
            actions: [
              { type: 'block' },
              {
                type: 'modify-headers',
                headers: [{ target: 'request', operation: HeaderOperation.Set, header: 'X-A', value: '1' }],
              },
            ],
          },
          {
            id: collidingId,
            name: 'Occupied',
            enabled: true,
            channel: RuleExecutionChannel.Dnr,
            dnr: { id: 2000, action: { type: DnrRuleActionType.Allow }, condition: {} },
          },
        ],
      },
    ] as unknown as RuleGroup[];

    /** 迁移结果。 */
    const migrated = migrateRuleGroups(rawGroups);
    /** 拆分出的次条规则 ID。 */
    const secondId = migrated.groups[0]!.rules[1]!.id;
    expect(secondId.length).toBeLessThanOrEqual(MAX_RULE_ID_LENGTH);
    expect(secondId).not.toBe(collidingId);
    expect(secondId.endsWith('__modify-headers-2')).toBe(true);
    // 全量 URL `*` 迁移为省略 urlFilter / regexFilter
    expect((migrated.groups[0]!.rules[0] as DnrRule).dnr.condition).toEqual({});
  });

  it('迁移旧 scope（tab -> tabIds；window/tab-group fail-closed 停用）、||*、非 ASCII 与误挂 bodyMatch', () => {
    /** 覆盖多类迁移边界的旧 DNR 分组。 */
    const rawGroups = [
      {
        id: 'g1',
        name: 'Edge',
        enabled: true,
        updatedAt: '2026-08-01T00:00:00.000Z',
        rules: [
          {
            id: 'r-tab',
            name: 'Tab',
            enabled: true,
            channel: RuleExecutionChannel.Dnr,
            methods: [],
            matchType: MatchType.Equals,
            pattern: 'https://example.com/a',
            scope: {
              type: RuleScopeType.Tab,
              targets: [
                { id: 7, label: 'Tab 7' },
                { id: 7, label: 'Dup' },
              ],
            },
            bodyMatch: { type: 'contains', value: 'ignored' },
            actions: [{ type: 'block' }],
          },
          {
            id: 'r-group-scope',
            name: 'TabGroup',
            enabled: true,
            channel: RuleExecutionChannel.Dnr,
            methods: [],
            matchType: MatchType.Wildcard,
            pattern: '||*中文.example.com/*',
            scope: { type: RuleScopeType.TabGroup, targets: [{ id: 3, label: 'Work' }] },
            actions: [{ type: 'inject-params', params: { trace: '{{timestamp}}' } }],
          },
        ],
      },
    ] as unknown as RuleGroup[];

    /** 迁移结果。 */
    const result = migrateRuleGroups(rawGroups);
    /** tab 作用域迁移结果。 */
    const tabRule = result.groups[0]!.rules[0] as DnrRule;
    expect(tabRule.enabled).toBe(true);
    expect(tabRule.dnr.condition).toEqual({
      urlFilter: '|https://example.com/a|',
      tabIds: [7],
    });
    expect('bodyMatch' in tabRule).toBe(false);

    /** tab-group 作用域迁移结果（必须 fail-closed 停用）。 */
    const groupScopeRule = result.groups[0]!.rules[1] as DnrRule;
    expect(groupScopeRule.enabled).toBe(false);
    expect(groupScopeRule.dnr.condition.tabIds).toBeUndefined();

    expect(result.warnings).toEqual(
      expect.arrayContaining([
        { code: MigrationWarningCode.DnrBodyMatchStripped, ruleId: 'r-tab' },
        {
          code: MigrationWarningCode.DnrWildcardSubstringSemantics,
          ruleId: 'r-group-scope',
          pattern: '||*中文.example.com/*',
        },
        {
          code: MigrationWarningCode.DnrUrlFilterInvalidPrefix,
          ruleId: 'r-group-scope',
          pattern: '||*中文.example.com/*',
        },
        {
          code: MigrationWarningCode.DnrPatternNonAscii,
          ruleId: 'r-group-scope',
          pattern: '||*中文.example.com/*',
        },
        {
          code: MigrationWarningCode.DnrScopeWindowOrGroupDisabled,
          ruleId: 'r-group-scope',
          scopeType: RuleScopeType.TabGroup,
        },
        {
          code: MigrationWarningCode.DnrDynamicVariablesRemoved,
          ruleId: 'r-group-scope',
          fields: ['dnr.action.redirect.transform.queryTransform.addOrReplaceParams[0].value'],
        },
      ]),
    );
  });
});
