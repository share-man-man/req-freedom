import { describe, expect, it } from 'vitest';
import type { MockResponseAction, ModifyRequestAction } from '@req-freedom/shared';
import {
  BodyMatchType,
  CONFIG_EXPORT_SCHEMA_VERSION,
  ConfigExportErrorCode,
  ConfigExportLabelKey,
  HeaderOperation,
  HeaderTarget,
  HttpMethod,
  InsertScriptCodeType,
  InsertScriptTiming,
  LEGACY_MODIFY_REQUEST_BODY_ACTION_TYPE,
  MatchType,
  MockResponseDelivery,
  MockResponseMode,
  RequestBodyMode,
  RequestBodySourceMode,
  RuleActionType,
  RuleExecutionChannel,
  RuleValidationCode,
  SseEndBehavior,
  SseSendMode,
} from '@req-freedom/shared';
import requestLabConfiguration from '../../../../fixtures/request-lab/req-freedom-config.json';
import {
  ConfigExportError,
  createConfigurationExport,
  getConfigurationExportFileName,
  parseConfigurationExport,
} from './config-export';

/**
 * 构造包含一条 SSE Mock 的完整配置文档。
 * @param actionOverrides 要覆盖的 Mock 动作字段
 * @returns 可序列化的配置对象
 */
function configuration(actionOverrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: CONFIG_EXPORT_SCHEMA_VERSION,
    exportedAt: '2026-08-12T00:00:00.000Z',
    enabled: true,
    groups: [
      {
        id: 'group',
        name: 'SSE',
        enabled: true,
        updatedAt: '2026-08-12T00:00:00.000Z',
        rules: [
          {
            id: 'rule',
            name: 'SSE Mock',
            enabled: true,
            channel: RuleExecutionChannel.PagePatch,
            methods: [],
            matchType: MatchType.Contains,
            pattern: '/events',
            actions: [
              {
                type: RuleActionType.MockResponse,
                mode: MockResponseMode.Static,
                delivery: MockResponseDelivery.Sse,
                statusCode: 200,
                body: '',
                sseEvents: [{ event: 'update', data: 'hello', id: '1', retryMs: 1000, delayMs: 50 }],
                sseEndBehavior: SseEndBehavior.KeepOpen,
                sseSendMode: SseSendMode.Manual,
                ...actionOverrides,
              },
            ],
          },
        ],
      },
    ],
  };
}

/**
 * 捕获 `parseConfigurationExport` 抛出的 `ConfigExportError` 便于断言结构化字段。
 * @param content 待解析的 JSON 文本
 * @returns 抛出的结构化错误
 */
function expectConfigError(content: string): ConfigExportError {
  try {
    parseConfigurationExport(content);
  } catch (error) {
    expect(error).toBeInstanceOf(ConfigExportError);
    return error as ConfigExportError;
  }
  throw new Error('Expected ConfigExportError to be thrown');
}

describe('createConfigurationExport & getConfigurationExportFileName', () => {
  it('生成带当前 schemaVersion 与合法文件名的导出快照', () => {
    /** 构造的导出快照。 */
    const exported = createConfigurationExport([], true);
    expect(exported.schemaVersion).toBe(CONFIG_EXPORT_SCHEMA_VERSION);
    expect(exported.enabled).toBe(true);
    expect(exported.groups).toEqual([]);
    expect(getConfigurationExportFileName('2026-08-12T01:02:03.456Z')).toBe(
      'req-freedom-config-2026-08-12T01-02-03-456Z.json',
    );
  });
});

describe('parseConfigurationExport SSE Mock', () => {
  it('保留已校验的事件字段和结束行为', () => {
    /** 解析后的 SSE Mock 动作。 */
    const action = parseConfigurationExport(JSON.stringify(configuration())).groups[0]?.rules[0]
      ?.actions[0] as MockResponseAction;

    expect(action).toMatchObject({
      delivery: MockResponseDelivery.Sse,
      statusCode: 200,
      sseEndBehavior: SseEndBehavior.KeepOpen,
      sseSendMode: SseSendMode.Manual,
      sseEvents: [{ event: 'update', data: 'hello', id: '1', retryMs: 1000, delayMs: 50 }],
    });
  });

  it('保留空事件 ID 与缺省发送延迟的 SSE 协议语义', () => {
    /** 解析后不应补写 delayMs 的 SSE Mock 动作。 */
    const action = parseConfigurationExport(
      JSON.stringify(configuration({ sseEvents: [{ data: 'reset', id: '' }] })),
    ).groups[0]?.rules[0]?.actions[0] as MockResponseAction;

    expect(action).toMatchObject({ sseEvents: [{ data: 'reset', id: '' }] });
    expect(action.sseEvents?.[0]).not.toHaveProperty('delayMs');
  });

  it('旧配置缺省为自动发送，并拒绝非法发送方式及手动循环组合', () => {
    /** 不含发送方式的历史 SSE 配置。 */
    const legacyConfiguration = {
      ...configuration({ sseSendMode: undefined }),
      schemaVersion: 2,
    };
    /** 历史配置解析后的 SSE Mock 动作。 */
    const legacyAction = parseConfigurationExport(JSON.stringify(legacyConfiguration)).groups[0]
      ?.rules[0]?.actions[0];

    expect(legacyAction).toMatchObject({ sseSendMode: SseSendMode.Auto });
    for (const overrides of [
      { sseSendMode: 'unknown' },
      { sseSendMode: SseSendMode.Manual, sseEndBehavior: SseEndBehavior.Loop },
    ]) {
      /** 捕获到的结构化错误。 */
      const error = expectConfigError(JSON.stringify(configuration(overrides)));
      expect(error.code).toBe(ConfigExportErrorCode.InvalidMockConfig);
      expect(error.params).toEqual({ ruleId: 'rule' });
    }
  });

  it('拒绝动态 SSE、非 200 状态码与空事件列表', () => {
    for (const overrides of [
      { mode: MockResponseMode.Dynamic, functionCode: 'function mock() {}' },
      { statusCode: 204 },
      { sseEvents: [] },
    ]) {
      /** 捕获到的结构化错误。 */
      const error = expectConfigError(JSON.stringify(configuration(overrides)));
      expect(error.code).toBe(ConfigExportErrorCode.InvalidMockConfig);
    }
  });
});

describe('parseConfigurationExport 页面内补丁请求改写与历史迁移', () => {
  it('导入 v2 / v3 的 modify-request-body 自动迁移为 modify-request', () => {
    /** 包含历史 modify-request-body 动作的 v3 配置文档。 */
    const legacy = {
      schemaVersion: 3,
      exportedAt: '2026-08-12T00:00:00.000Z',
      enabled: true,
      groups: [
        {
          id: 'g1',
          name: 'Legacy',
          enabled: true,
          updatedAt: '2026-08-12T00:00:00.000Z',
          rules: [
            {
              id: 'r1',
              name: 'Legacy Body',
              enabled: true,
              channel: RuleExecutionChannel.PagePatch,
              methods: [HttpMethod.Post],
              matchType: MatchType.Contains,
              pattern: '/api/order',
              actions: [
                {
                  type: LEGACY_MODIFY_REQUEST_BODY_ACTION_TYPE,
                  sourceMode: RequestBodySourceMode.Static,
                  mode: RequestBodyMode.MergeJson,
                  content: '{"debug":true}',
                },
              ],
            },
          ],
        },
      ],
    };
    /** 迁移解析后的配置对象。 */
    const parsed = parseConfigurationExport(JSON.stringify(legacy));
    expect(parsed.schemaVersion).toBe(CONFIG_EXPORT_SCHEMA_VERSION);
    expect(parsed.groups[0]?.rules[0]?.actions[0]).toEqual({
      type: RuleActionType.ModifyRequest,
      body: {
        sourceMode: RequestBodySourceMode.Static,
        mode: RequestBodyMode.MergeJson,
        content: '{"debug":true}',
      },
    });
  });

  it('支持仅改请求头（含 GET / 全部方法）与同时改请求头和请求体，拒绝空配置与 GET 改体', () => {
    /** 仅改请求头且匹配 GET 的页面补丁配置。 */
    const headerOnly = {
      schemaVersion: CONFIG_EXPORT_SCHEMA_VERSION,
      exportedAt: '2026-08-12T00:00:00.000Z',
      enabled: true,
      groups: [
        {
          id: 'g1',
          name: 'Headers',
          enabled: true,
          updatedAt: '2026-08-12T00:00:00.000Z',
          rules: [
            {
              id: 'r1',
              name: 'Header only',
              enabled: true,
              channel: RuleExecutionChannel.PagePatch,
              methods: [HttpMethod.Get],
              matchType: MatchType.Contains,
              pattern: '/api/items',
              actions: [
                {
                  type: RuleActionType.ModifyRequest,
                  headers: [
                    { operation: HeaderOperation.Set, header: 'X-Trace', value: '{{uuid}}' },
                    { operation: HeaderOperation.Remove, header: 'X-Old' },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };
    /** 解析后的请求改写动作。 */
    const action = parseConfigurationExport(JSON.stringify(headerOnly)).groups[0]?.rules[0]
      ?.actions[0] as ModifyRequestAction;
    expect(action).toEqual({
      type: RuleActionType.ModifyRequest,
      headers: [
        { operation: HeaderOperation.Set, header: 'X-Trace', value: '{{uuid}}' },
        { operation: HeaderOperation.Remove, header: 'X-Old' },
      ],
    });

    /** 既无请求头又无请求体的非法动作。 */
    const emptyActionConfig = structuredClone(headerOnly);
    emptyActionConfig.groups[0]!.rules[0]!.actions = [{ type: RuleActionType.ModifyRequest } as never];
    expect(expectConfigError(JSON.stringify(emptyActionConfig)).code).toBe(
      ConfigExportErrorCode.InvalidModifyRequestConfig,
    );

    /** GET 下配置请求体改写的非法规则。 */
    const getBodyConfig = structuredClone(headerOnly);
    getBodyConfig.groups[0]!.rules[0]!.actions = [
      {
        type: RuleActionType.ModifyRequest,
        body: {
          sourceMode: RequestBodySourceMode.Static,
          mode: RequestBodyMode.Replace,
          content: '{}',
        },
      } as never,
    ];
    expect(expectConfigError(JSON.stringify(getBodyConfig)).code).toBe(
      ConfigExportErrorCode.GetHeadCannotModifyBody,
    );
  });

  it('基于真实响应改写的动态 Mock 支持保留自定义 responseHeaders，结构错误附带字段标签', () => {
    /** 开启 passthrough 且附带自定义响应头的配置。 */
    const passthroughWithHeaders = configuration({
      delivery: undefined,
      sseEvents: undefined,
      sseEndBehavior: undefined,
      sseSendMode: undefined,
      mode: MockResponseMode.Dynamic,
      passthrough: true,
      functionCode: 'function mock(req, res) { return res.json; }',
      responseHeaders: { 'X-Patched': '1' },
    });
    /** 解析后的动态 Mock 动作。 */
    const action = parseConfigurationExport(JSON.stringify(passthroughWithHeaders)).groups[0]
      ?.rules[0]?.actions[0] as MockResponseAction;
    expect(action.passthrough).toBe(true);
    expect(action.responseHeaders).toEqual({ 'X-Patched': '1' });

    /** 顶层非对象时抛出携带字段标签描述的结构化错误。 */
    const rootError = expectConfigError('[]');
    expect(rootError.code).toBe(ConfigExportErrorCode.MustBeObject);
    expect(rootError.label).toEqual({ key: ConfigExportLabelKey.ConfigRoot });
  });
});

describe('Request Lab 配置 fixture', () => {
  it('符合当前配置导入协议', () => {
    /** 通过正式导入校验器解析后的 Request Lab 配置。 */
    const parsed = parseConfigurationExport(JSON.stringify(requestLabConfiguration));

    expect(parsed.schemaVersion).toBe(CONFIG_EXPORT_SCHEMA_VERSION);
    expect(parsed.groups).toHaveLength(requestLabConfiguration.groups.length);
  });
});

describe('parseConfigurationExport 复用统一规则语义校验', () => {
  /**
   * 构造只含单条可定制规则的配置文档。
   * @param ruleOverrides 覆盖默认 DNR 拦截规则的字段
   * @returns 可序列化配置对象
   */
  function singleRuleConfig(ruleOverrides: Record<string, unknown>): Record<string, unknown> {
    return {
      schemaVersion: CONFIG_EXPORT_SCHEMA_VERSION,
      exportedAt: '2026-08-12T00:00:00.000Z',
      enabled: true,
      groups: [
        {
          id: 'g1',
          name: 'Group',
          enabled: true,
          updatedAt: '2026-08-12T00:00:00.000Z',
          rules: [
            {
              id: 'r1',
              name: 'Rule 1',
              enabled: true,
              channel: RuleExecutionChannel.Dnr,
              methods: [HttpMethod.Get],
              matchType: MatchType.Contains,
              pattern: '/api/test',
              actions: [{ type: RuleActionType.Block }],
              ...ruleOverrides,
            },
          ],
        },
      ],
    };
  }

  it('拦截 Equals 非绝对 URL、非正则 Redirect 非绝对 URL、非 ASCII DNR pattern 与非白名单 append', () => {
    /** 各种预期通过 RuleSemanticInvalid 透传的非法规则用例。 */
    const cases: Array<[Record<string, unknown>, RuleValidationCode]> = [
      [{ matchType: MatchType.Equals, pattern: '/api/relative' }, RuleValidationCode.PatternUrlAbsolute],
      [{ pattern: '/api/中文' }, RuleValidationCode.PatternAsciiOnly],
      [
        { actions: [{ type: RuleActionType.Redirect, redirectUrl: '/relative' }] },
        RuleValidationCode.RedirectUrlAbsolute,
      ],
      [
        {
          matchType: MatchType.Regex,
          pattern: '^https://example.com/(.*)$',
          actions: [{ type: RuleActionType.Redirect, redirectUrl: 'https://other.test/\\2' }],
        },
        RuleValidationCode.RedirectCaptureGroupOutOfRange,
      ],
      [
        {
          actions: [
            {
              type: RuleActionType.ModifyHeaders,
              headers: [
                { target: HeaderTarget.Request, operation: HeaderOperation.Append, header: 'X-Custom', value: '1' },
              ],
            },
          ],
        },
        RuleValidationCode.DnrAppendHeaderUnsupported,
      ],
      [{ actions: [{ type: RuleActionType.InjectParams, params: {} }] }, RuleValidationCode.InjectParamsEmpty],
      [
        { actions: [{ type: RuleActionType.Block }, { type: RuleActionType.Block }] },
        RuleValidationCode.DuplicateActionType,
      ],
      [
        {
          channel: RuleExecutionChannel.PagePatch,
          methods: [HttpMethod.Post],
          actions: [
            {
              type: RuleActionType.ModifyRequest,
              body: { sourceMode: RequestBodySourceMode.Static, mode: RequestBodyMode.Replace, content: '   ' },
            },
          ],
        },
        RuleValidationCode.RequestBodyContentRequired,
      ],
    ];
    for (const [overrides, expectedCode] of cases) {
      /** 捕获到的统一语义错误。 */
      const error = expectConfigError(JSON.stringify(singleRuleConfig(overrides)));
      expect(error.code).toBe(ConfigExportErrorCode.RuleSemanticInvalid);
      expect(error.validationIssue?.code).toBe(expectedCode);
    }
  });

  it('拒绝 1xx / 小数 Mock 状态码以及 InsertScript 携带 bodyMatch', () => {
    for (const statusCode of [100, 199, 200.5]) {
      /** 捕获到的非法 Mock 状态码错误。 */
      const error = expectConfigError(
        JSON.stringify(
          singleRuleConfig({
            channel: RuleExecutionChannel.PagePatch,
            actions: [{ type: RuleActionType.MockResponse, mode: MockResponseMode.Static, statusCode, body: '' }],
          }),
        ),
      );
      expect(error.code).toBe(ConfigExportErrorCode.InvalidMockConfig);
    }

    /** 携带 bodyMatch 的脚本注入规则错误。 */
    const scriptBodyMatchError = expectConfigError(
      JSON.stringify(
        singleRuleConfig({
          channel: RuleExecutionChannel.PagePatch,
          bodyMatch: { type: BodyMatchType.Contains, value: 'needle' },
          actions: [
            {
              type: RuleActionType.InsertScript,
              codeType: InsertScriptCodeType.JavaScript,
              timing: InsertScriptTiming.DocumentEnd,
              code: 'console.log(1)',
            },
          ],
        }),
      ),
    );
    expect(scriptBodyMatchError.code).toBe(ConfigExportErrorCode.BodyMatchChannelInvalid);
  });

  it('导入时清理名称与匹配内容首尾空白，并兼容剥离历史 remove 项残留的 value', () => {
    /** 含首尾空白与历史 remove value 的配置。 */
    const parsed = parseConfigurationExport(
      JSON.stringify(
        singleRuleConfig({
          name: '  Header Rule  ',
          pattern: '  /api/headers  ',
          actions: [
            {
              type: RuleActionType.ModifyHeaders,
              headers: [
                { target: HeaderTarget.Request, operation: HeaderOperation.Remove, header: ' X-Old ', value: 'legacy' },
                { target: HeaderTarget.Response, operation: HeaderOperation.Set, header: ' X-New ', value: '  keep  ' },
              ],
            },
          ],
        }),
      ),
    );
    /** 解析并归一化后的规则。 */
    const rule = parsed.groups[0]?.rules[0];
    expect(rule?.name).toBe('Header Rule');
    expect(rule?.pattern).toBe('/api/headers');
    expect(rule?.actions[0]).toEqual({
      type: RuleActionType.ModifyHeaders,
      headers: [
        { target: HeaderTarget.Request, operation: HeaderOperation.Remove, header: 'X-Old' },
        { target: HeaderTarget.Response, operation: HeaderOperation.Set, header: 'X-New', value: '  keep  ' },
      ],
    });
  });
});
