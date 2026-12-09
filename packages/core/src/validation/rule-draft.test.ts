import { describe, expect, it } from 'vitest';
import type { DnrRule, PagePatchAction, PagePatchRule } from '@req-freedom/shared';
import {
  ALL_URLS_PATTERN,
  BodyMatchType,
  DnrRuleActionType,
  HeaderOperation,
  HttpMethod,
  InsertScriptCodeType,
  InsertScriptTiming,
  MatchType,
  MockResponseDelivery,
  MockResponseMode,
  NetworkThrottlePreset,
  RequestBodyMode,
  RequestBodySourceMode,
  RuleActionType,
  RuleExecutionChannel,
  RuleScopeType,
  RuleValidationCode,
  SseEndBehavior,
  SseSendMode,
} from '@req-freedom/shared';
import { filterRulesByBody, filterRulesByScope, findMatchedRules, isAllUrlsRule } from '../engine';
import {
  createActionValues,
  createConfigurationExport,
  createDefaultRequestBody,
  normalizeRuleDraft,
  parseConfigurationExport,
  validateRuleDraft,
  validateRulePatternSync,
} from './index';

/**
 * 创建用于归一化与同步校验测试的页面补丁规则草稿。
 * @param overrides 需要覆盖的规则字段
 * @returns 完整页面补丁规则草稿
 */
function pageDraft(overrides: Partial<PagePatchRule> = {}): PagePatchRule {
  return {
    id: 'global-rule',
    name: '  规则名称  ',
    enabled: true,
    channel: RuleExecutionChannel.PagePatch,
    matchType: MatchType.Wildcard,
    pattern: ALL_URLS_PATTERN,
    methods: [],
    actions: [
      {
        type: RuleActionType.MockResponse,
        mode: MockResponseMode.Static,
        statusCode: 200,
        body: 'ok',
      },
    ],
    ...overrides,
  };
}

/**
 * 创建用于分发测试的最小 DNR 规则草稿。
 * @param overrides 需要覆盖的 DNR 规则字段
 * @returns 完整 DNR 规则草稿
 */
function dnrDraft(overrides: Partial<DnrRule> = {}): DnrRule {
  return {
    id: 'dnr-rule',
    name: '  DNR 规则  ',
    enabled: true,
    channel: RuleExecutionChannel.Dnr,
    dnr: {
      id: 1000,
      action: { type: DnrRuleActionType.Block },
      condition: { urlFilter: '/api' },
    },
    ...overrides,
  };
}

describe('normalizeRuleDraft', () => {
  it('保存前自动移除页面补丁匹配内容首尾空白且不修改原草稿', () => {
    /** 带有首尾空白的页面补丁规则草稿。 */
    const rule: PagePatchRule = pageDraft({
      id: 'rule-1',
      name: '测试规则',
      methods: [HttpMethod.Get],
      matchType: MatchType.Contains,
      pattern: '  /api/users  \n',
    });

    expect(normalizeRuleDraft(rule).pattern).toBe('/api/users');
    expect(rule.pattern).toBe('  /api/users  \n');
  });

  it('清理页面补丁名称与头名，保留所有载荷值且不修改原草稿', () => {
    /** 带有首尾空白的各类页面补丁动作配置。 */
    const rule = pageDraft({
      actions: [
        {
          type: RuleActionType.MockResponse,
          mode: MockResponseMode.Dynamic,
          statusCode: 200,
          responseHeaders: { ' X-Mock ': '  mock value  ' },
          body: '  body \n',
          functionCode: '  function mock() {}\n',
          sseEvents: [{ data: '  data  ', id: ' id ', event: ' event ' }],
        },
        {
          type: RuleActionType.ModifyRequest,
          headers: [
            { operation: HeaderOperation.Set, header: ' X-Page ', value: '  page value  ' },
            { operation: HeaderOperation.Remove, header: ' X-Old ', value: 'stale' },
          ],
          body: {
            mode: RequestBodyMode.Replace,
            sourceMode: RequestBodySourceMode.Dynamic,
            content: '  content \n',
            functionCode: '  function body() {}\n',
          },
        },
        {
          type: RuleActionType.InsertScript,
          codeType: InsertScriptCodeType.JavaScript,
          timing: InsertScriptTiming.DocumentStart,
          code: '  console.log(1);\n',
        },
      ],
    });
    /** 用于确认归一化没有修改嵌套对象的原始副本。 */
    const original = structuredClone(rule);
    /** 保存前归一化结果。 */
    const normalized = normalizeRuleDraft(rule);

    expect(normalized.name).toBe('规则名称');
    expect(normalized.actions).toEqual([
      { ...rule.actions[0], responseHeaders: { 'X-Mock': '  mock value  ' } },
      {
        ...rule.actions[1],
        headers: [
          { operation: HeaderOperation.Set, header: 'X-Page', value: '  page value  ' },
          { operation: HeaderOperation.Remove, header: 'X-Old' },
        ],
      },
      rule.actions[2],
    ]);
    expect(rule).toEqual(original);
  });

  it('按通道分发归一化 DNR 规则并保留 excludedResourceTypes: [] 与 transform 空串', () => {
    /** 含首尾空白、excludedResourceTypes: [] 与清空串的 DNR 规则。 */
    const rule = dnrDraft({
      dnr: {
        id: 1001,
        action: {
          type: DnrRuleActionType.Redirect,
          redirect: { transform: { port: '', query: '' } },
        },
        condition: {
          urlFilter: '  /api/users  ',
          excludedResourceTypes: [],
          excludedTabIds: [],
        },
      },
    });
    /** 归一化后的 DNR 规则。 */
    const normalized = normalizeRuleDraft(rule);

    expect(normalized.name).toBe('DNR 规则');
    expect(normalized.dnr.condition.urlFilter).toBe('/api/users');
    expect(normalized.dnr.condition.excludedResourceTypes).toEqual([]);
    expect('excludedTabIds' in normalized.dnr.condition).toBe(false);
    expect(normalized.dnr.action).toEqual({
      type: DnrRuleActionType.Redirect,
      redirect: { transform: { port: '', query: '' } },
    });
  });

  it.each([BodyMatchType.Contains, BodyMatchType.Regex, BodyMatchType.GraphQlOperation])(
    '按请求体条件 %s 决定是否 trim',
    (type) => {
      /** 包含有意义空白的请求体条件。 */
      const rule = pageDraft({ bodyMatch: { type, value: '  GetUsers  ' } });
      expect(normalizeRuleDraft(rule).bodyMatch?.value).toBe(
        type === BodyMatchType.GraphQlOperation ? 'GetUsers' : '  GetUsers  ',
      );
    },
  );
});

describe('validateRuleDraft & validateRulePatternSync', () => {
  it('空白名称在两条通道均触发 NameRequired', () => {
    expect(validateRuleDraft(normalizeRuleDraft(pageDraft({ name: '  ' })))).toEqual({
      field: 'name',
      code: RuleValidationCode.NameRequired,
    });
    expect(validateRuleDraft(normalizeRuleDraft(dnrDraft({ name: '  ' })))).toEqual({
      field: 'name',
      code: RuleValidationCode.NameRequired,
    });
  });

  it('全部 URL 页面补丁规则在保存、匹配和导入导出时保留方法及高级条件', () => {
    /** 同时限定方法、请求体和标签页的全部 URL 规则。 */
    const rule = normalizeRuleDraft(
      pageDraft({
        methods: [HttpMethod.Post],
        bodyMatch: { type: BodyMatchType.Contains, value: 'needle' },
        scope: { type: RuleScopeType.Tab, targets: [{ id: 7, label: 'test tab' }] },
      }),
    );

    expect(isAllUrlsRule(rule)).toBe(true);
    expect(validateRuleDraft(rule)).toBeNull();
    expect(findMatchedRules('https://one.example/a', 'POST', [rule])).toEqual([rule]);
    expect(findMatchedRules('https://one.example/a', 'GET', [rule])).toEqual([]);
    expect(filterRulesByBody([rule], 'needle')).toEqual([rule]);
    expect(filterRulesByBody([rule], 'other')).toEqual([]);
    expect(filterRulesByScope([rule], { tabId: 7 })).toEqual([rule]);
    expect(filterRulesByScope([rule], { tabId: 8 })).toEqual([]);

    /** 需保留全部条件的序列化配置。 */
    const exported = createConfigurationExport(
      [{ id: 'group', name: 'group', enabled: true, updatedAt: '2026-10-28T00:00:00Z', rules: [rule] }],
      true,
    );
    expect(parseConfigurationExport(JSON.stringify(exported)).groups[0]?.rules[0]).toEqual(rule);
  });

  it('请求改写仅改体时拒绝 GET / HEAD，仅改头允许 GET，空改写或空头名被拦截', () => {
    /** 全部 URL 请求体改写规则。 */
    const rule = normalizeRuleDraft(
      pageDraft({
        scope: { type: RuleScopeType.Tab, targets: [{ id: 7, label: 'test tab' }] },
        actions: [
          {
            type: RuleActionType.ModifyRequest,
            body: {
              sourceMode: RequestBodySourceMode.Static,
              mode: RequestBodyMode.Replace,
              content: '  body  ',
            },
          },
        ],
      }),
    );
    expect(validateRuleDraft(rule)).toBeNull();
    expect(validateRuleDraft({ ...rule, pattern: '/api' })).toEqual({
      field: 'methods',
      code: RuleValidationCode.BodyMethodsRequired,
    });
    expect(validateRuleDraft({ ...rule, methods: [HttpMethod.Get] })).toEqual({
      field: 'methods',
      code: RuleValidationCode.BodyMethodsRequired,
    });

    /** 仅改请求头的规则允许配合 GET 方法保存。 */
    const headerOnlyRule = normalizeRuleDraft(
      pageDraft({
        matchType: MatchType.Contains,
        pattern: '/api/items',
        methods: [HttpMethod.Get],
        actions: [
          {
            type: RuleActionType.ModifyRequest,
            headers: [{ operation: HeaderOperation.Set, header: 'X-Debug', value: '1' }],
          },
        ],
      }),
    );
    expect(validateRuleDraft(headerOnlyRule)).toBeNull();
    expect(
      validateRuleDraft(pageDraft({ actions: [{ type: RuleActionType.ModifyRequest }] })),
    ).toEqual({
      field: 'action:modify-request',
      code: RuleValidationCode.ModifyRequestEmpty,
    });
    expect(
      validateRuleDraft(
        pageDraft({
          actions: [
            {
              type: RuleActionType.ModifyRequest,
              headers: [{ operation: HeaderOperation.Set, header: '  ', value: '1' }],
            },
          ],
        }),
      ),
    ).toEqual({
      field: 'action:modify-request',
      code: RuleValidationCode.RequestHeaderNameRequired,
    });
  });

  it.each([
    '/api/users',
    'example.com/api',
    '//example.com/api',
    'https:example.com',
    'https:///example.com',
    'ftp://example.com/a',
    'https://',
    'https://example.com:99999/a',
    'https://example.com/a b',
    'https://example.com/a\nb',
  ])('完全相等拒绝不完整或非法 URL：%s', (pattern) => {
    expect(
      validateRuleDraft(normalizeRuleDraft(pageDraft({ matchType: MatchType.Equals, pattern }))),
    ).toEqual({
      field: 'pattern',
      code: RuleValidationCode.PatternUrlAbsolute,
    });
  });

  it.each([
    'https://example.com/api?q=a%20b#top',
    'http://127.0.0.1:4317/api',
    'https://[::1]:8080/',
    'HTTPS://example.com/',
    '  https://example.com/api  ',
  ])('完全相等接受完整 URL：%s', (pattern) => {
    expect(
      validateRuleDraft(normalizeRuleDraft(pageDraft({ matchType: MatchType.Equals, pattern }))),
    ).toBeNull();
  });

  it('validateRulePatternSync 按页面补丁匹配方式校验 pattern（允许非 ASCII）', () => {
    expect(validateRulePatternSync({ matchType: MatchType.Equals, pattern: '  ' })).toEqual({
      field: 'pattern',
      code: RuleValidationCode.PatternRequired,
    });
    expect(validateRulePatternSync({ matchType: MatchType.Regex, pattern: '[' })).toEqual({
      field: 'pattern',
      code: RuleValidationCode.PatternRegexInvalid,
    });
    expect(validateRulePatternSync({ matchType: MatchType.Contains, pattern: '/api/用户' })).toBeNull();
  });

  it('作用域未选目标时返回携带 scopeType 的校验错误', () => {
    expect(
      validateRuleDraft(pageDraft({ scope: { type: RuleScopeType.Window, targets: [] } })),
    ).toEqual({
      field: 'scope',
      code: RuleValidationCode.ScopeTargetRequired,
      scopeType: RuleScopeType.Window,
    });
  });

  it('校验页面补丁通道一致性、重复动作与脚本注入独立性/方法约束', () => {
    expect(
      validateRuleDraft(
        pageDraft({ actions: [{ type: 'block' } as unknown as PagePatchAction] }),
      ),
    ).toEqual({ field: 'actions', code: RuleValidationCode.ActionChannelMismatch });

    expect(
      validateRuleDraft(
        pageDraft({
          actions: [
            { type: RuleActionType.MockResponse, mode: MockResponseMode.Static, statusCode: 200, body: 'a' },
            { type: RuleActionType.MockResponse, mode: MockResponseMode.Static, statusCode: 200, body: 'b' },
          ],
        }),
      ),
    ).toEqual({ field: 'actions', code: RuleValidationCode.DuplicateActionType });

    /** 同时含脚本注入与 Mock 的非法组合规则。 */
    const mixedScript = pageDraft({
      actions: [
        {
          type: RuleActionType.InsertScript,
          codeType: InsertScriptCodeType.JavaScript,
          timing: InsertScriptTiming.DocumentEnd,
          code: 'console.log(1)',
        },
        { type: RuleActionType.MockResponse, mode: MockResponseMode.Static, statusCode: 200, body: '{}' },
      ],
    });
    expect(validateRuleDraft(mixedScript)).toEqual({
      field: 'actions',
      code: RuleValidationCode.InsertScriptMustBeStandalone,
    });

    /** 排除了 GET 的脚本注入规则。 */
    const postOnlyScript = pageDraft({
      methods: [HttpMethod.Post],
      actions: [
        {
          type: RuleActionType.InsertScript,
          codeType: InsertScriptCodeType.JavaScript,
          timing: InsertScriptTiming.DocumentEnd,
          code: 'console.log(1)',
        },
      ],
    });
    expect(validateRuleDraft(postOnlyScript)).toEqual({
      field: 'methods',
      code: RuleValidationCode.InsertScriptMethodInvalid,
    });
  });

  it('对齐 Fetch 补丁限制：拒绝 1xx/小数/NaN 状态码、非法 Header 值、SSE 冲突与非法 Delay 数值', () => {
    for (const statusCode of [100, 199, 200.5, Number.NaN, 600]) {
      expect(
        validateRuleDraft(
          pageDraft({
            actions: [{ type: RuleActionType.MockResponse, mode: MockResponseMode.Static, statusCode, body: '' }],
          }),
        ),
      ).toEqual({ field: 'action:mock-response', code: RuleValidationCode.MockStatusCodeRange });
    }

    expect(
      validateRuleDraft(
        pageDraft({
          actions: [
            {
              type: RuleActionType.MockResponse,
              mode: MockResponseMode.Static,
              statusCode: 200,
              body: '',
              responseHeaders: { 'X-Msg': '中文' },
            },
          ],
        }),
      ),
    ).toEqual({ field: 'action:mock-response', code: RuleValidationCode.HeaderValueInvalid });

    expect(
      validateRuleDraft(
        pageDraft({
          actions: [
            {
              type: RuleActionType.MockResponse,
              mode: MockResponseMode.Static,
              delivery: MockResponseDelivery.Sse,
              statusCode: 200,
              body: '',
              sseSendMode: SseSendMode.Manual,
              sseEndBehavior: SseEndBehavior.Loop,
              sseEvents: [{ data: 'hi' }],
            },
          ],
        }),
      ),
    ).toEqual({ field: 'action:mock-response', code: RuleValidationCode.MockSseConfigInvalid });

    expect(
      validateRuleDraft(
        pageDraft({
          actions: [
            {
              type: RuleActionType.Delay,
              throttlePreset: NetworkThrottlePreset.Custom,
              latencyMs: -1,
              downloadKbps: 0,
              uploadKbps: 0,
            },
          ],
        }),
      ),
    ).toEqual({ field: 'action:delay', code: RuleValidationCode.DelayConfigInvalid });
  });
});

describe('createActionValues & createDefaultRequestBody', () => {
  it('为全部 4 种页面补丁动作类型补齐默认值并深拷贝覆盖规则已有动作', () => {
    /** 原动作列表。 */
    const originalActions: PagePatchAction[] = [
      {
        type: RuleActionType.MockResponse,
        mode: MockResponseMode.Static,
        statusCode: 503,
        body: '{"cached":true}',
      },
    ];
    /** 全量页面补丁动作值表。 */
    const values = createActionValues(originalActions);

    expect(Object.keys(values)).toHaveLength(4);
    expect(values[RuleActionType.MockResponse]).toEqual(originalActions[0]);
    expect(values[RuleActionType.MockResponse]).not.toBe(originalActions[0]);
    expect(createDefaultRequestBody().mode).toBe(RequestBodyMode.MergeJson);
  });
});
