import { describe, expect, it } from 'vitest';
import type {
  DnrRule,
  DocumentPagePatchRule,
  PagePatchAction,
  PagePatchRequestAction,
  PagePatchRequestCondition,
  RequestHeaderModification,
  RequestPagePatchRule,
} from '@req-freedom/shared';
import {
  ALL_URLS_PATTERN,
  BodyMatchType,
  DnrRuleActionType,
  HeaderOperation,
  HttpMethod,
  InsertScriptCodeType,
  InsertScriptTiming,
  MatchType,
  MockBodyType,
  MockResponseDelivery,
  MockResponseMode,
  NetworkThrottlePreset,
  PagePatchTarget,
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
 * 创建用于归一化与同步校验测试的 v6 请求级页面补丁规则草稿。
 * @param options 需要覆盖的顶层、条件或动作字段
 * @returns 完整 v6 请求级页面补丁规则草稿
 */
function pageDraft(
  options: {
    id?: string;
    name?: string;
    enabled?: boolean;
    condition?: Partial<PagePatchRequestCondition>;
    actions?: PagePatchRequestAction[];
  } = {},
): RequestPagePatchRule {
  return {
    id: options.id ?? 'global-rule',
    name: options.name ?? '  规则名称  ',
    enabled: options.enabled ?? true,
    channel: RuleExecutionChannel.PagePatch,
    pagePatch: {
      target: PagePatchTarget.Request,
      condition: {
        matchType: MatchType.Wildcard,
        pattern: ALL_URLS_PATTERN,
        ...options.condition,
      },
      actions: options.actions ?? [
        {
          type: RuleActionType.MockResponse,
          delivery: MockResponseDelivery.Buffered,
          mode: MockResponseMode.Static,
          statusCode: 200,
          bodyType: MockBodyType.Text,
          body: 'ok',
        },
      ],
    },
  };
}

/**
 * 创建用于校验测试的 v6 文档注入规则草稿。
 * @param code 注入代码文本
 * @returns 完整 v6 文档注入规则草稿
 */
function documentDraft(code = '  console.log(1);\n'): DocumentPagePatchRule {
  return {
    id: 'doc-rule',
    name: '  注入脚本  ',
    enabled: true,
    channel: RuleExecutionChannel.PagePatch,
    pagePatch: {
      target: PagePatchTarget.Document,
      condition: {
        matchType: MatchType.Wildcard,
        pattern: '  https://app.example.com/*  ',
      },
      action: {
        type: RuleActionType.InsertScript,
        codeType: InsertScriptCodeType.JavaScript,
        timing: InsertScriptTiming.DocumentStart,
        code,
      },
    },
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
  it('保存前自动移除页面补丁匹配内容首尾空白、去重/省略空 methods 且不修改原草稿', () => {
    /** 带有首尾空白与重复方法的页面补丁规则草稿。 */
    const rule = pageDraft({
      id: 'rule-1',
      name: '测试规则',
      condition: {
        methods: [HttpMethod.Get, HttpMethod.Get],
        matchType: MatchType.Contains,
        pattern: '  /api/users  \n',
      },
    });

    /** 归一化结果。 */
    const normalized = normalizeRuleDraft(rule) as RequestPagePatchRule;
    expect(normalized.pagePatch.condition.pattern).toBe('/api/users');
    expect(normalized.pagePatch.condition.methods).toEqual([HttpMethod.Get]);
    expect(rule.pagePatch.condition.pattern).toBe('  /api/users  \n');

    /** 空 methods 与 AllTabs 作用域在归一化后省略。 */
    const emptyMethods = normalizeRuleDraft(
      pageDraft({
        condition: {
          methods: [],
          scope: { type: RuleScopeType.AllTabs, targets: [] },
        },
      }),
    ) as RequestPagePatchRule;
    expect('methods' in emptyMethods.pagePatch.condition).toBe(false);
    expect('scope' in emptyMethods.pagePatch.condition).toBe(false);
  });

  it('清理页面补丁名称、头名、空 statusText 与 remove 残留 value，保留所有载荷值且不修改原草稿', () => {
    /** 带有首尾空白的各类页面补丁动作配置。 */
    const rule = pageDraft({
      actions: [
        {
          type: RuleActionType.MockResponse,
          delivery: MockResponseDelivery.Buffered,
          mode: MockResponseMode.Dynamic,
          passthrough: false,
          statusCode: 200,
          statusText: '',
          responseHeaders: { ' X-Mock ': '  mock value  ' },
          functionCode: '  function mock() {}\n',
        },
        {
          type: RuleActionType.ModifyRequest,
          headers: [
            { operation: HeaderOperation.Set, header: ' X-Page ', value: '  page value  ' },
            {
              operation: HeaderOperation.Remove,
              header: ' X-Old ',
              value: 'stale',
            } as unknown as RequestHeaderModification,
          ],
          body: {
            sourceMode: RequestBodySourceMode.Dynamic,
            functionCode: '  function body() {}\n',
          },
        },
      ],
    });
    /** 原始副本。 */
    const original = structuredClone(rule);
    /** 保存前归一化结果。 */
    const normalized = normalizeRuleDraft(rule) as RequestPagePatchRule;

    expect(normalized.name).toBe('规则名称');
    expect(normalized.pagePatch.actions).toEqual([
      {
        type: RuleActionType.MockResponse,
        delivery: MockResponseDelivery.Buffered,
        mode: MockResponseMode.Dynamic,
        statusCode: 200,
        responseHeaders: { 'X-Mock': '  mock value  ' },
        functionCode: '  function mock() {}\n',
      },
      {
        type: RuleActionType.ModifyRequest,
        headers: [
          { operation: HeaderOperation.Set, header: 'X-Page', value: '  page value  ' },
          { operation: HeaderOperation.Remove, header: 'X-Old' },
        ],
        body: {
          sourceMode: RequestBodySourceMode.Dynamic,
          functionCode: '  function body() {}\n',
        },
      },
    ]);
    expect(rule).toEqual(original);

    /** 文档注入规则清理名称与 pattern，保留代码原样空白。 */
    const normalizedDoc = normalizeRuleDraft(documentDraft()) as DocumentPagePatchRule;
    expect(normalizedDoc.name).toBe('注入脚本');
    expect(normalizedDoc.pagePatch.condition.pattern).toBe('https://app.example.com/*');
    expect(normalizedDoc.pagePatch.action.code).toBe('  console.log(1);\n');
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
      const rule = pageDraft({ condition: { bodyMatch: { type, value: '  GetUsers  ' } } });
      /** 归一化结果。 */
      const normalized = normalizeRuleDraft(rule) as RequestPagePatchRule;
      expect(normalized.pagePatch.condition.bodyMatch?.value).toBe(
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
        condition: {
          methods: [HttpMethod.Post],
          bodyMatch: { type: BodyMatchType.Contains, value: 'needle' },
          scope: { type: RuleScopeType.Tab, targets: [{ id: 7, label: 'test tab' }] },
        },
      }),
    ) as RequestPagePatchRule;

    expect(isAllUrlsRule(rule.pagePatch.condition)).toBe(true);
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

  it('请求改写返回精确字段路径：拦截 GET 改体、空改写、空 headers、空头名与 remove.value', () => {
    /** 全部 URL 请求体改写规则。 */
    const rule = normalizeRuleDraft(
      pageDraft({
        condition: {
          scope: { type: RuleScopeType.Tab, targets: [{ id: 7, label: 'test tab' }] },
        },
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
    ) as RequestPagePatchRule;
    expect(validateRuleDraft(rule)).toBeNull();
    expect(
      validateRuleDraft({
        ...rule,
        pagePatch: { ...rule.pagePatch, condition: { ...rule.pagePatch.condition, pattern: '/api' } },
      }),
    ).toEqual({
      field: 'pagePatch.condition.methods',
      code: RuleValidationCode.BodyMethodsRequired,
    });
    expect(
      validateRuleDraft({
        ...rule,
        pagePatch: {
          ...rule.pagePatch,
          condition: { ...rule.pagePatch.condition, methods: [HttpMethod.Get] },
        },
      }),
    ).toEqual({
      field: 'pagePatch.condition.methods',
      code: RuleValidationCode.BodyMethodsRequired,
    });
    expect(validateRuleDraft(pageDraft({ condition: { methods: [] } }))).toEqual({
      field: 'pagePatch.condition.methods',
      code: RuleValidationCode.PagePatchMethodsEmpty,
    });
    expect(
      validateRuleDraft(pageDraft({ actions: [{ type: RuleActionType.ModifyRequest }] })),
    ).toEqual({
      field: 'pagePatch.actions[0]',
      code: RuleValidationCode.ModifyRequestEmpty,
    });
    expect(
      validateRuleDraft(
        pageDraft({ actions: [{ type: RuleActionType.ModifyRequest, headers: [] }] }),
      ),
    ).toEqual({
      field: 'pagePatch.actions[0].headers',
      code: RuleValidationCode.DnrHeaderArrayEmpty,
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
      field: 'pagePatch.actions[0].headers[0].header',
      code: RuleValidationCode.RequestHeaderNameRequired,
    });
    expect(
      validateRuleDraft(
        pageDraft({
          actions: [
            {
              type: RuleActionType.ModifyRequest,
              headers: [
                {
                  operation: HeaderOperation.Remove,
                  header: 'X-Old',
                  value: 'forbidden',
                } as unknown as RequestHeaderModification,
              ],
            },
          ],
        }),
      ),
    ).toEqual({
      field: 'pagePatch.actions[0].headers[0].value',
      code: RuleValidationCode.DnrHeaderRemoveValueForbidden,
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
      validateRuleDraft(
        normalizeRuleDraft(pageDraft({ condition: { matchType: MatchType.Equals, pattern } })),
      ),
    ).toEqual({
      field: 'pagePatch.condition.pattern',
      code: RuleValidationCode.PatternUrlAbsolute,
    });
  });

  it('validateRulePatternSync 按页面补丁匹配方式校验 pattern（允许非 ASCII）', () => {
    expect(validateRulePatternSync({ matchType: MatchType.Equals, pattern: '  ' })).toEqual({
      field: 'pagePatch.condition.pattern',
      code: RuleValidationCode.PatternRequired,
    });
    expect(validateRulePatternSync({ matchType: MatchType.Regex, pattern: '[' })).toEqual({
      field: 'pagePatch.condition.pattern',
      code: RuleValidationCode.PatternRegexInvalid,
    });
    expect(
      validateRulePatternSync({ matchType: MatchType.Contains, pattern: '/api/用户' }),
    ).toBeNull();
  });

  it('作用域未选目标、文档注入空代码、重复动作与跨变体多余键均返回精确路径', () => {
    expect(
      validateRuleDraft(
        pageDraft({ condition: { scope: { type: RuleScopeType.Window, targets: [] } } }),
      ),
    ).toEqual({
      field: 'pagePatch.condition.scope.targets',
      code: RuleValidationCode.ScopeTargetRequired,
      scopeType: RuleScopeType.Window,
    });
    expect(validateRuleDraft(documentDraft('   '))).toEqual({
      field: 'pagePatch.action.code',
      code: RuleValidationCode.InsertScriptCodeRequired,
    });
    expect(
      validateRuleDraft(
        pageDraft({ actions: [{ type: 'block' } as unknown as PagePatchRequestAction] }),
      ),
    ).toEqual({ field: 'pagePatch.actions', code: RuleValidationCode.ActionChannelMismatch });
    expect(
      validateRuleDraft(
        pageDraft({
          actions: [
            {
              type: RuleActionType.Delay,
              throttlePreset: NetworkThrottlePreset.Fast3G,
              latencyMs: 150,
            } as unknown as PagePatchRequestAction,
          ],
        }),
      ),
    ).toEqual({ field: 'pagePatch.actions[0]', code: RuleValidationCode.PagePatchUnexpectedFields });
    expect(
      validateRuleDraft(
        pageDraft({
          actions: [
            {
              type: RuleActionType.MockResponse,
              delivery: MockResponseDelivery.Buffered,
              mode: MockResponseMode.Dynamic,
              passthrough: true,
              statusCode: 200,
              functionCode: 'function mock(req, res) { return res.json; }',
            } as unknown as PagePatchRequestAction,
          ],
        }),
      ),
    ).toEqual({ field: 'pagePatch.actions[0]', code: RuleValidationCode.PagePatchUnexpectedFields });
  });

  it('校验状态码、非法 statusText、非法 Header 值、SSE 手动循环与自定义 Delay 负值', () => {
    for (const statusCode of [100, 199, 200.5, Number.NaN, 600]) {
      expect(
        validateRuleDraft(
          pageDraft({
            actions: [
              {
                type: RuleActionType.MockResponse,
                delivery: MockResponseDelivery.Buffered,
                mode: MockResponseMode.Static,
                statusCode,
                bodyType: MockBodyType.Text,
                body: '',
              },
            ],
          }),
        ),
      ).toEqual({
        field: 'pagePatch.actions[0].statusCode',
        code: RuleValidationCode.MockStatusCodeRange,
      });
    }

    expect(
      validateRuleDraft(
        pageDraft({
          actions: [
            {
              type: RuleActionType.MockResponse,
              delivery: MockResponseDelivery.Buffered,
              mode: MockResponseMode.Static,
              statusCode: 200,
              statusText: '非法\r\n',
              bodyType: MockBodyType.Text,
              body: '',
            },
          ],
        }),
      ),
    ).toEqual({
      field: 'pagePatch.actions[0].statusText',
      code: RuleValidationCode.MockStatusTextInvalid,
    });

    expect(
      validateRuleDraft(
        pageDraft({
          actions: [
            {
              type: RuleActionType.MockResponse,
              delivery: MockResponseDelivery.Buffered,
              mode: MockResponseMode.Static,
              statusCode: 200,
              bodyType: MockBodyType.Text,
              body: '',
              responseHeaders: { 'X-Msg': '中文' },
            },
          ],
        }),
      ),
    ).toEqual({
      field: 'pagePatch.actions[0].responseHeaders',
      code: RuleValidationCode.HeaderValueInvalid,
    });

    expect(
      validateRuleDraft(
        pageDraft({
          actions: [
            {
              type: RuleActionType.MockResponse,
              delivery: MockResponseDelivery.Sse,
              sseSendMode: SseSendMode.Manual,
              sseEndBehavior: SseEndBehavior.Loop,
              sseEvents: [{ data: 'hi' }],
            } as unknown as PagePatchRequestAction,
          ],
        }),
      ),
    ).toEqual({
      field: 'pagePatch.actions[0].sseEndBehavior',
      code: RuleValidationCode.MockSseConfigInvalid,
    });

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
    ).toEqual({
      field: 'pagePatch.actions[0].latencyMs',
      code: RuleValidationCode.DelayConfigInvalid,
    });
  });
});

describe('createActionValues & createDefaultRequestBody', () => {
  it('为全部 4 种页面补丁动作类型补齐严格默认变体并深拷贝覆盖规则已有动作', () => {
    /** 原动作列表。 */
    const originalActions: PagePatchAction[] = [
      {
        type: RuleActionType.MockResponse,
        delivery: MockResponseDelivery.Buffered,
        mode: MockResponseMode.Static,
        statusCode: 503,
        bodyType: MockBodyType.Json,
        body: '{"cached":true}',
      },
    ];
    /** 全量页面补丁动作值表。 */
    const values = createActionValues(originalActions);

    expect(Object.keys(values)).toHaveLength(4);
    expect(values[RuleActionType.MockResponse]).toEqual(originalActions[0]);
    expect(values[RuleActionType.MockResponse]).not.toBe(originalActions[0]);
    expect(values[RuleActionType.Delay]).toEqual({
      type: RuleActionType.Delay,
      throttlePreset: NetworkThrottlePreset.Fast3G,
    });
    expect(createDefaultRequestBody().mode).toBe(RequestBodyMode.MergeJson);
    expect('functionCode' in createDefaultRequestBody()).toBe(false);
  });
});
