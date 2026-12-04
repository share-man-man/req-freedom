import { describe, expect, it } from 'vitest';
import type { Rule } from '@req-freedom/shared';
import {
  ALL_URLS_PATTERN,
  BodyMatchType,
  HeaderOperation,
  HeaderTarget,
  HttpMethod,
  InsertScriptCodeType,
  InsertScriptTiming,
  MatchType,
  MockResponseMode,
  RequestBodyMode,
  RequestBodySourceMode,
  RuleActionType,
  RuleExecutionChannel,
  RuleScopeType,
  RuleValidationCode,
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
 * 创建用于归一化与同步校验测试的规则草稿。
 * @param overrides 需要覆盖的规则字段
 * @returns 完整规则草稿
 */
function draft(overrides: Partial<Rule> = {}): Rule {
  return {
    id: 'global-rule',
    name: '  规则名称  ',
    enabled: true,
    channel: RuleExecutionChannel.PagePatch,
    matchType: MatchType.Wildcard,
    pattern: ALL_URLS_PATTERN,
    methods: [],
    actions: [{ type: RuleActionType.Block }],
    ...overrides,
  };
}

describe('normalizeRuleDraft', () => {
  it('保存前自动移除匹配内容首尾的空白且不修改原草稿', () => {
    /** 带有首尾空白的规则草稿。 */
    const rule: Rule = {
      id: 'rule-1',
      name: '测试规则',
      enabled: true,
      channel: RuleExecutionChannel.Dnr,
      methods: [HttpMethod.Get],
      matchType: MatchType.Contains,
      pattern: '  /api/users  \n',
      actions: [{ type: RuleActionType.Block }],
    };

    expect(normalizeRuleDraft(rule).pattern).toBe('/api/users');
    expect(rule.pattern).toBe('  /api/users  \n');
  });

  it('清理名称与地址，保留所有载荷值且不修改原草稿', () => {
    /** 带有首尾空白的各类动作配置。 */
    const rule = draft({
      actions: [
        { type: RuleActionType.Redirect, redirectUrl: '  https://example.com/path  ' },
        { type: RuleActionType.InjectParams, params: { ' token ': '  value  ' } },
        {
          type: RuleActionType.ModifyHeaders,
          headers: [
            {
              target: HeaderTarget.Request,
              operation: HeaderOperation.Set,
              header: ' X-Test ',
              value: '  header value  ',
            },
          ],
        },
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
          headers: [{ operation: HeaderOperation.Set, header: ' X-Page ', value: '  page value  ' }],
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
      { ...rule.actions[0], redirectUrl: 'https://example.com/path' },
      { ...rule.actions[1], params: { token: '  value  ' } },
      {
        ...rule.actions[2],
        headers: [
          {
            target: HeaderTarget.Request,
            operation: HeaderOperation.Set,
            header: 'X-Test',
            value: '  header value  ',
          },
        ],
      },
      { ...rule.actions[3], responseHeaders: { 'X-Mock': '  mock value  ' } },
      {
        ...rule.actions[4],
        headers: [{ operation: HeaderOperation.Set, header: 'X-Page', value: '  page value  ' }],
      },
      rule.actions[5],
    ]);
    expect(rule).toEqual(original);
  });

  it.each([BodyMatchType.Contains, BodyMatchType.Regex, BodyMatchType.GraphQlOperation])(
    '按请求体条件 %s 决定是否 trim',
    (type) => {
      /** 包含有意义空白的请求体条件。 */
      const rule = draft({ bodyMatch: { type, value: '  GetUsers  ' } });
      expect(normalizeRuleDraft(rule).bodyMatch?.value).toBe(
        type === BodyMatchType.GraphQlOperation ? 'GetUsers' : '  GetUsers  ',
      );
    },
  );
});

describe('validateRuleDraft & validateRulePatternSync', () => {
  it('空白名称与目标地址清理后仍触发必填校验', () => {
    expect(validateRuleDraft(normalizeRuleDraft(draft({ name: '  ' })))).toEqual({
      field: 'name',
      code: RuleValidationCode.NameRequired,
    });
    expect(
      validateRuleDraft(
        normalizeRuleDraft(draft({ actions: [{ type: RuleActionType.Redirect, redirectUrl: '  ' }] })),
      ),
    ).toEqual({
      field: 'action:redirect',
      code: RuleValidationCode.RedirectUrlRequired,
    });
  });

  it('全部 URL 规则在保存、匹配和导入导出时保留方法及高级条件', () => {
    /** 同时限定方法、请求体和标签页的全部 URL 规则。 */
    const rule = normalizeRuleDraft(
      draft({
        methods: [HttpMethod.Post],
        bodyMatch: { type: BodyMatchType.Contains, value: 'needle' },
        scope: { type: RuleScopeType.Tab, targets: [{ id: 7, label: 'test tab' }] },
        actions: [
          {
            type: RuleActionType.MockResponse,
            mode: MockResponseMode.Static,
            statusCode: 200,
            body: 'ok',
          },
        ],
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
      draft({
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
      draft({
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
    expect(validateRuleDraft(draft({ actions: [{ type: RuleActionType.ModifyRequest }] }))).toEqual({
      field: 'action:modify-request',
      code: RuleValidationCode.ModifyRequestEmpty,
    });
    expect(
      validateRuleDraft(
        draft({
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
    expect(validateRuleDraft(normalizeRuleDraft(draft({ matchType: MatchType.Equals, pattern })))).toEqual({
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
    expect(validateRuleDraft(normalizeRuleDraft(draft({ matchType: MatchType.Equals, pattern })))).toBeNull();
  });

  it('validateRulePatternSync 按匹配方式独立校验 pattern', () => {
    expect(validateRulePatternSync({ matchType: MatchType.Equals, pattern: '  ' })).toEqual({
      field: 'pattern',
      code: RuleValidationCode.PatternRequired,
    });
    expect(validateRulePatternSync({ matchType: MatchType.Regex, pattern: '[' })).toEqual({
      field: 'pattern',
      code: RuleValidationCode.PatternRegexInvalid,
    });
    expect(validateRulePatternSync({ matchType: MatchType.Contains, pattern: '/api/*' })).toBeNull();
  });

  it('作用域未选目标时返回携带 scopeType 的校验错误', () => {
    expect(
      validateRuleDraft(
        draft({ scope: { type: RuleScopeType.Window, targets: [] } }),
      ),
    ).toEqual({
      field: 'scope',
      code: RuleValidationCode.ScopeTargetRequired,
      scopeType: RuleScopeType.Window,
    });
  });
});

describe('createActionValues & createDefaultRequestBody', () => {
  it('为所有动作类型补齐默认值并深拷贝覆盖规则已有动作', () => {
    /** 原动作列表。 */
    const originalActions: Rule['actions'] = [
      {
        type: RuleActionType.MockResponse,
        mode: MockResponseMode.Static,
        statusCode: 503,
        body: '{"cached":true}',
      },
    ];
    /** 全量动作值表。 */
    const values = createActionValues(originalActions);

    expect(Object.keys(values)).toHaveLength(Object.values(RuleActionType).length);
    expect(values[RuleActionType.MockResponse]).toEqual(originalActions[0]);
    expect(values[RuleActionType.MockResponse]).not.toBe(originalActions[0]);
    expect(createDefaultRequestBody().mode).toBe(RequestBodyMode.MergeJson);
  });
});
