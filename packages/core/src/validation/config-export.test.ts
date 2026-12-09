import { describe, expect, it } from 'vitest';
import type {
  DnrRule,
  ModifyRequestAction,
  PagePatchRule,
  RequestPagePatchRule,
  SseMockResponseAction,
} from '@req-freedom/shared';
import {
  BodyMatchType,
  CONFIG_EXPORT_SCHEMA_VERSION,
  ConfigExportErrorCode,
  ConfigExportLabelKey,
  DnrRequestMethod,
  DnrResourceType,
  DnrRuleActionType,
  HeaderOperation,
  HttpMethod,
  InsertScriptCodeType,
  InsertScriptTiming,
  LEGACY_MODIFY_REQUEST_BODY_ACTION_TYPE,
  MatchType,
  MigrationWarningCode,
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
  getPagePatchActions,
  isDnrRule,
} from '@req-freedom/shared';
import configurationV4Complete from '../../../../apps/docs/docs/public/examples/configuration-v4.complete.json';
import configurationV5Complete from '../../../../apps/docs/docs/public/examples/configuration-v5.complete.json';
import configurationV6Complete from '../../../../apps/docs/docs/public/examples/configuration-v6.complete.json';
import requestLabConfiguration from '../../../../fixtures/request-lab/req-freedom-config.json';
import {
  ConfigExportError,
  createConfigurationExport,
  getConfigurationExportFileName,
  parseConfigurationExport,
  parseConfigurationExportWithReport,
} from './config-export';

/**
 * 构造包含一条 SSE Mock 的完整 v5 配置文档。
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
            pagePatch: {
              target: PagePatchTarget.Request,
              condition: {
                matchType: MatchType.Contains,
                pattern: '/events',
              },
              actions: [
                {
                  type: RuleActionType.MockResponse,
                  delivery: MockResponseDelivery.Sse,
                  sseEvents: [{ event: 'update', data: 'hello', id: '1', retryMs: 1000, delayMs: 50 }],
                  sseEndBehavior: SseEndBehavior.KeepOpen,
                  sseSendMode: SseSendMode.Manual,
                  ...actionOverrides,
                },
              ],
            },
          },
        ],
      },
    ],
  };
}

/**
 * 构造只含单条 v5 规则的配置文档。
 * @param rule 待放入分组的规则对象
 * @param schemaVersion 配置版本号（默认 5）
 * @returns 可序列化配置对象
 */
function singleRuleDoc(
  rule: Record<string, unknown>,
  schemaVersion = CONFIG_EXPORT_SCHEMA_VERSION,
): Record<string, unknown> {
  return {
    schemaVersion,
    exportedAt: '2026-08-12T00:00:00.000Z',
    enabled: true,
    groups: [
      {
        id: 'g1',
        name: 'Group',
        enabled: true,
        updatedAt: '2026-08-12T00:00:00.000Z',
        rules: [rule],
      },
    ],
  };
}

/**
 * 捕获 `parseConfigurationExport` 抛出的 `ConfigExportError`。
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
  it('生成 schemaVersion=6 与合法文件名的导出快照', () => {
    /** 构造的导出快照。 */
    const exported = createConfigurationExport([], true);
    expect(exported.schemaVersion).toBe(6);
    expect(exported.enabled).toBe(true);
    expect(exported.groups).toEqual([]);
    expect(getConfigurationExportFileName('2026-08-12T01:02:03.456Z')).toBe(
      'req-freedom-config-2026-08-12T01-02-03-456Z.json',
    );
  });
});

describe('parseConfigurationExport SSE Mock（v6 判别联合与旧版兼容）', () => {
  it('保留已校验的事件字段、空事件 ID 与缺省延迟语义', () => {
    /** 解析后的请求级页面补丁规则。 */
    const rule = parseConfigurationExport(JSON.stringify(configuration())).groups[0]
      ?.rules[0] as RequestPagePatchRule;
    /** 解析后的 SSE Mock 动作。 */
    const action = rule.pagePatch.actions[0] as SseMockResponseAction;

    expect(action).toEqual({
      type: RuleActionType.MockResponse,
      delivery: MockResponseDelivery.Sse,
      sseEndBehavior: SseEndBehavior.KeepOpen,
      sseSendMode: SseSendMode.Manual,
      sseEvents: [{ event: 'update', data: 'hello', id: '1', retryMs: 1000, delayMs: 50 }],
    });

    /** 不应补写 delayMs 的 SSE Mock 动作。 */
    const resetRule = parseConfigurationExport(
      JSON.stringify(configuration({ sseEvents: [{ data: 'reset', id: '' }] })),
    ).groups[0]?.rules[0] as RequestPagePatchRule;
    /** 对应动作。 */
    const resetAction = resetRule.pagePatch.actions[0] as SseMockResponseAction;
    expect(resetAction.sseEvents).toEqual([{ data: 'reset', id: '' }]);
    expect(resetAction.sseEvents[0]).not.toHaveProperty('delayMs');
  });

  it('旧配置缺省为自动发送并迁移为 v6，v6 拒绝非法发送方式、多余变体字段与空事件列表', () => {
    /** 不含发送方式的 v2 SSE 配置。 */
    const legacyConfiguration = singleRuleDoc(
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
            sseEvents: [{ data: 'hello' }],
            sseEndBehavior: SseEndBehavior.KeepOpen,
          },
        ],
      },
      2,
    );
    /** 迁移后的页面补丁规则。 */
    const legacyRule = parseConfigurationExport(JSON.stringify(legacyConfiguration)).groups[0]
      ?.rules[0] as RequestPagePatchRule;
    expect(legacyRule.pagePatch.actions[0]).toEqual({
      type: RuleActionType.MockResponse,
      delivery: MockResponseDelivery.Sse,
      sseSendMode: SseSendMode.Auto,
      sseEndBehavior: SseEndBehavior.KeepOpen,
      sseEvents: [{ data: 'hello' }],
    });

    for (const overrides of [
      { sseSendMode: 'unknown' },
      { sseSendMode: SseSendMode.Manual, sseEndBehavior: SseEndBehavior.Loop },
      { sseEvents: [] },
    ]) {
      /** 捕获到的结构化错误。 */
      const error = expectConfigError(JSON.stringify(configuration(overrides)));
      expect(error.code).toBe(ConfigExportErrorCode.InvalidMockConfig);
    }

    for (const overrides of [
      { mode: MockResponseMode.Dynamic, functionCode: 'function mock() {}' },
      { statusCode: 204 },
    ]) {
      /** v6 SSE 携带缓冲变体多余字段时必须被拒绝。 */
      const error = expectConfigError(JSON.stringify(configuration(overrides)));
      expect(error.code).toBe(ConfigExportErrorCode.RuleSemanticInvalid);
      expect(error.validationIssue?.code).toBe(RuleValidationCode.PagePatchUnexpectedFields);
    }
  });
});

describe('parseConfigurationExportWithReport 旧版 v2–v4 兼容迁移', () => {
  it('导入文档站 v4 完整示例并自动拆分双动作 DNR 规则且输出迁移提醒', () => {
    /** 导入并迁移后的 v4 示例配置与警告列表。 */
    const { configuration: parsed, warnings } = parseConfigurationExportWithReport(
      JSON.stringify(configurationV4Complete),
    );

    expect(parsed.schemaVersion).toBe(6);
    expect(parsed.groups).toHaveLength(configurationV4Complete.groups.length);
    /** 迁移后的 DNR 分组规则（原 3 条，因 rule-redirect-assets 含 2 个动作拆为 4 条）。 */
    const dnrRules = parsed.groups[0]?.rules ?? [];
    expect(dnrRules).toHaveLength(4);
    expect(dnrRules.map((item) => item.id)).toEqual([
      'rule-block-tracker',
      'rule-redirect-assets',
      'rule-redirect-assets__modify-headers',
      'rule-inject-query',
    ]);
    expect(warnings).toContainEqual({
      code: MigrationWarningCode.DnrMultiActionSplit,
      sourceRuleId: 'rule-redirect-assets',
      generatedRuleIds: ['rule-redirect-assets', 'rule-redirect-assets__modify-headers'],
    });
    expect(warnings).toContainEqual(
      expect.objectContaining({
        code: MigrationWarningCode.DnrWildcardSubstringSemantics,
        ruleId: 'rule-block-tracker',
      }),
    );
    expect(warnings).toContainEqual(
      expect.objectContaining({
        code: MigrationWarningCode.DnrDynamicVariablesRemoved,
        ruleId: 'rule-inject-query',
      }),
    );
    expect(parsed.groups[1]?.rules).toHaveLength(configurationV4Complete.groups[1]!.rules.length);
    expect((parsed.groups[1]?.rules[0] as PagePatchRule).pagePatch.target).toBe(
      PagePatchTarget.Request,
    );
  });

  it('导入 v3 modify-request-body 与 v4 含动态变量/window 作用域的旧 DNR 规则并返回对应 warnings', () => {
    /** 混合历史页面补丁与旧 DNR 规则的 v3 文档。 */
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
              id: 'r-page',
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
            {
              id: 'r-dnr-dyn',
              name: 'Legacy Dynamic Redirect',
              enabled: true,
              channel: RuleExecutionChannel.Dnr,
              methods: [HttpMethod.Get],
              matchType: MatchType.Contains,
              pattern: '/api/v1',
              scope: { type: RuleScopeType.Window, targets: [{ id: 12, label: 'Win 1' }] },
              actions: [
                {
                  type: 'redirect',
                  redirectUrl: 'https://{{randomString(6)}}.example.com/ok',
                },
              ],
            },
            {
              id: 'r-dnr-headers',
              name: '  Header Rule  ',
              enabled: true,
              channel: RuleExecutionChannel.Dnr,
              methods: [],
              matchType: MatchType.Contains,
              pattern: '  /api/headers  ',
              actions: [
                {
                  type: 'modify-headers',
                  headers: [
                    { target: 'request', operation: HeaderOperation.Remove, header: ' X-Old ', value: 'legacy' },
                    { target: 'response', operation: HeaderOperation.Set, header: ' X-New ', value: '  keep  ' },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };
    /** 迁移结果。 */
    const { configuration: parsed, warnings } = parseConfigurationExportWithReport(
      JSON.stringify(legacy),
    );
    expect(parsed.schemaVersion).toBe(6);
    /** 迁移后的页面补丁规则。 */
    const pageRule = parsed.groups[0]?.rules[0] as RequestPagePatchRule;
    expect(pageRule.pagePatch.actions[0]).toEqual({
      type: RuleActionType.ModifyRequest,
      body: {
        sourceMode: RequestBodySourceMode.Static,
        mode: RequestBodyMode.MergeJson,
        content: '{"debug":true}',
      },
    } satisfies ModifyRequestAction);

    /** 迁移后的 window 作用域旧 DNR 规则：fail-closed 停用且保留动态变量字面量。 */
    const dynRule = parsed.groups[0]?.rules[1] as DnrRule;
    expect(dynRule.enabled).toBe(false);
    expect(dynRule.dnr.id).toBe(1000);
    expect(dynRule.dnr.action).toEqual({
      type: DnrRuleActionType.Redirect,
      redirect: { url: 'https://{{randomString(6)}}.example.com/ok' },
    });
    expect(warnings).toContainEqual({
      code: MigrationWarningCode.DnrScopeWindowOrGroupDisabled,
      ruleId: 'r-dnr-dyn',
      scopeType: RuleScopeType.Window,
    });
    expect(warnings).toContainEqual({
      code: MigrationWarningCode.DnrDynamicVariablesRemoved,
      ruleId: 'r-dnr-dyn',
      fields: ['dnr.action.redirect.url'],
    });

    /** 迁移后的改头 DNR 规则：清理空白并剥离历史 remove.value。 */
    const headerRule = parsed.groups[0]?.rules[2] as DnrRule;
    expect(headerRule.name).toBe('Header Rule');
    expect(headerRule.dnr.id).toBe(1001);
    expect(headerRule.dnr.condition.urlFilter).toBe('/api/headers');
    expect(headerRule.dnr.action).toEqual({
      type: DnrRuleActionType.ModifyHeaders,
      requestHeaders: [{ header: 'X-Old', operation: HeaderOperation.Remove }],
      responseHeaders: [{ header: 'X-New', operation: HeaderOperation.Set, value: '  keep  ' }],
    });
  });

  it('导入旧版 v4 非法 DNR 规则仍按历史错误码拦截', () => {
    /** 各类非法 v4 DNR 规则覆盖项与期望语义码。 */
    const cases: Array<[Record<string, unknown>, RuleValidationCode]> = [
      [{ matchType: MatchType.Equals, pattern: '/api/relative' }, RuleValidationCode.PatternUrlAbsolute],
      [{ pattern: '/api/中文' }, RuleValidationCode.PatternAsciiOnly],
      [{ actions: [{ type: 'redirect', redirectUrl: '/relative' }] }, RuleValidationCode.RedirectUrlAbsolute],
      [
        {
          matchType: MatchType.Regex,
          pattern: '^https://example.com/(.*)$',
          actions: [{ type: 'redirect', redirectUrl: 'https://other.test/\\2' }],
        },
        RuleValidationCode.RedirectCaptureGroupOutOfRange,
      ],
      [
        {
          actions: [
            {
              type: 'modify-headers',
              headers: [{ target: 'request', operation: HeaderOperation.Append, header: 'X-Custom', value: '1' }],
            },
          ],
        },
        RuleValidationCode.DnrAppendHeaderUnsupported,
      ],
      [{ actions: [{ type: 'inject-params', params: {} }] }, RuleValidationCode.InjectParamsEmpty],
      [{ actions: [{ type: 'block' }, { type: 'block' }] }, RuleValidationCode.DuplicateActionType],
    ];
    for (const [overrides, expectedCode] of cases) {
      /** 捕获到的结构化错误。 */
      const error = expectConfigError(
        JSON.stringify(
          singleRuleDoc(
            {
              id: 'r1',
              name: 'Rule 1',
              enabled: true,
              channel: RuleExecutionChannel.Dnr,
              methods: [HttpMethod.Get],
              matchType: MatchType.Contains,
              pattern: '/api/test',
              actions: [{ type: 'block' }],
              ...overrides,
            },
            4,
          ),
        ),
      );
      expect(error.code).toBe(ConfigExportErrorCode.RuleSemanticInvalid);
      expect(error.validationIssue?.code).toBe(expectedCode);
    }

    /** 顶层非对象时返回带标签的结构化错误。 */
    const rootError = expectConfigError('[]');
    expect(rootError.code).toBe(ConfigExportErrorCode.MustBeObject);
    expect(rootError.label).toEqual({ key: ConfigExportLabelKey.ConfigRoot });
  });
});

describe('parseConfigurationExportWithReport v5 原生 DNR 协议', () => {
  it('导入 Request Lab v5 fixture 自动升至 v6、保留 9 条 DNR 规则与 RE2 前瞻正则', () => {
    /** 解析后的 Request Lab 配置与警告列表。 */
    const { configuration: parsed, warnings } = parseConfigurationExportWithReport(
      JSON.stringify(requestLabConfiguration),
    );

    expect(warnings).toEqual([]);
    expect(parsed.schemaVersion).toBe(6);
    expect(parsed.groups[0]).toEqual(requestLabConfiguration.groups[0]);
    /** DNR 分组下的全部规则。 */
    const dnrRules = parsed.groups[0]?.rules ?? [];
    expect(dnrRules).toHaveLength(9);
    expect(dnrRules.map((item) => item.id)).toContain('rule-inject-params');
    expect(dnrRules.map((item) => item.id)).toContain('rule-inject-params__modify-headers');
    /** 保留给浏览器注册期隔离的 RE2 前瞻正则规则。 */
    const invalidRegexRule = dnrRules.find((item) => item.id === 'rule-invalid-regex') as DnrRule;
    expect(invalidRegexRule.dnr.condition.regexFilter).toBe('/api/registration-probe(?=\\.json)');
  });

  it('导入文档站 v5 与 v6 完整示例零 warning，v6 往返一致并覆盖全部动作', () => {
    /** 解析后的 v5 完整示例配置与警告列表。 */
    const migratedV5 = parseConfigurationExportWithReport(JSON.stringify(configurationV5Complete));
    expect(migratedV5.warnings).toEqual([]);
    expect(migratedV5.configuration.schemaVersion).toBe(6);

    /** 解析后的 v6 完整示例配置与警告列表。 */
    const { configuration: parsedV6, warnings: warningsV6 } = parseConfigurationExportWithReport(
      JSON.stringify(configurationV6Complete),
    );
    expect(warningsV6).toEqual([]);
    expect(parsedV6.schemaVersion).toBe(6);
    expect(parsedV6).toEqual(configurationV6Complete);

    /** 示例覆盖的 DNR 动作类型集合。 */
    const dnrActions = new Set<DnrRuleActionType>();
    /** 示例覆盖的页面补丁动作类型集合。 */
    const pageActions = new Set<RuleActionType>();
    for (const group of migratedV5.configuration.groups) {
      for (const rule of group.rules) {
        if (isDnrRule(rule)) {
          dnrActions.add(rule.dnr.action.type);
        } else {
          for (const action of getPagePatchActions(rule)) {
            pageActions.add(action.type);
          }
        }
      }
    }
    expect([...dnrActions].sort()).toEqual(Object.values(DnrRuleActionType).sort());
    expect([...pageActions].sort()).toEqual(Object.values(RuleActionType).sort());

    /** 显式保留 excludedResourceTypes: [] 的强制 HTTPS 规则。 */
    const upgradeRule = migratedV5.configuration.groups[0]?.rules.find(
      (item) => item.id === 'rule-upgrade-scheme',
    ) as DnrRule;
    expect(upgradeRule.dnr.condition.excludedResourceTypes).toEqual([]);
  });

  it('完整解析 v5 DNR 规则，保留 excludedResourceTypes: []、transform 空串与 HeaderInfo.values: [""]', () => {
    /** 全字段 v5 DNR 规则。 */
    const doc = singleRuleDoc({
      id: 'r-v5',
      name: '  Full DNR  ',
      enabled: true,
      channel: RuleExecutionChannel.Dnr,
      dnr: {
        id: 1000,
        priority: 5,
        action: {
          type: DnrRuleActionType.Redirect,
          redirect: {
            transform: {
              scheme: 'ftp',
              host: 'CDN.Example.COM',
              port: '',
              path: '',
              query: '',
              fragment: '',
            },
          },
        },
        condition: {
          urlFilter: '  ||example.com/a  ',
          isUrlFilterCaseSensitive: true,
          excludedResourceTypes: [],
          excludedRequestMethods: [DnrRequestMethod.Options],
          excludedTabIds: [],
          responseHeaders: [{ header: 'X-Empty', values: [''] }],
          excludedResponseHeaders: [{ header: 'X-Skip', excludedValues: [] }],
        },
      },
    });
    /** 解析结果。 */
    const { configuration: parsed, warnings } = parseConfigurationExportWithReport(
      JSON.stringify(doc),
    );
    expect(warnings).toEqual([]);
    /** 解析后的 DNR 规则。 */
    const rule = parsed.groups[0]?.rules[0] as DnrRule;
    expect(rule).toEqual({
      id: 'r-v5',
      name: 'Full DNR',
      enabled: true,
      channel: RuleExecutionChannel.Dnr,
      dnr: {
        id: 1000,
        priority: 5,
        action: {
          type: DnrRuleActionType.Redirect,
          redirect: {
            transform: {
              scheme: 'ftp',
              host: 'cdn.example.com',
              port: '',
              path: '',
              query: '',
              fragment: '',
            },
          },
        },
        condition: {
          urlFilter: '||example.com/a',
          isUrlFilterCaseSensitive: true,
          excludedResourceTypes: [],
          excludedRequestMethods: [DnrRequestMethod.Options],
          responseHeaders: [{ header: 'x-empty', values: [''] }],
          excludedResponseHeaders: [{ header: 'x-skip' }],
        },
      },
    });
  });

  it('v5 自动迁移未混用的 domains / excludedDomains 并输出 warning，混用时报错拦截', () => {
    /** 仅含废弃 domains / excludedDomains 的 v5 配置。 */
    const unmixed = singleRuleDoc({
      id: 'r-legacy-domains',
      name: 'Deprecated Domains',
      enabled: true,
      channel: RuleExecutionChannel.Dnr,
      dnr: {
        id: 1000,
        action: { type: DnrRuleActionType.Block },
        condition: {
          domains: ['Example.COM'],
          excludedDomains: ['Sub.Example.COM'],
        },
      },
    });
    /** 解析与迁移结果。 */
    const result = parseConfigurationExportWithReport(JSON.stringify(unmixed));
    /** 迁移后的 DNR 规则。 */
    const migratedRule = result.configuration.groups[0]?.rules[0] as DnrRule;
    expect(migratedRule.dnr.condition).toEqual({
      initiatorDomains: ['example.com'],
      excludedInitiatorDomains: ['sub.example.com'],
    });
    expect(result.warnings).toEqual([
      { code: MigrationWarningCode.DnrDeprecatedDomainsMigrated, ruleId: 'r-legacy-domains' },
    ]);

    /** 跨对混用 domains 与 excludedInitiatorDomains 必须报错拦截。 */
    const mixed = singleRuleDoc({
      id: 'r-mixed-domains',
      name: 'Mixed Domains',
      enabled: true,
      channel: RuleExecutionChannel.Dnr,
      dnr: {
        id: 1000,
        action: { type: DnrRuleActionType.Block },
        condition: {
          domains: ['a.com'],
          excludedInitiatorDomains: ['b.com'],
        },
      },
    });
    /** 捕获到的跨对冲突错误。 */
    const mixedError = expectConfigError(JSON.stringify(mixed));
    expect(mixedError.code).toBe(ConfigExportErrorCode.RuleSemanticInvalid);
    expect(mixedError.validationIssue?.code).toBe(RuleValidationCode.DnrDomainsConflict);
  });

  it('v5 拒绝旧混合字段、remove 携带 value、空 queryTransform、同池重复 dnr.id，并允许跨池同 dnr.id', () => {
    /** 携带旧混合字段 pattern 的非法 v5 DNR 规则。 */
    const withLegacy = singleRuleDoc({
      id: 'r-bad-legacy',
      name: 'Bad',
      enabled: true,
      channel: RuleExecutionChannel.Dnr,
      pattern: '/api',
      dnr: { id: 1, action: { type: DnrRuleActionType.Block }, condition: {} },
    });
    expect(expectConfigError(JSON.stringify(withLegacy)).code).toBe(
      ConfigExportErrorCode.LegacyDnrFieldsNotAllowed,
    );

    /** remove 携带 value 在 v5 导入时必须报错。 */
    const removeWithValue = singleRuleDoc({
      id: 'r-bad-remove',
      name: 'Bad Remove',
      enabled: true,
      channel: RuleExecutionChannel.Dnr,
      dnr: {
        id: 1,
        action: {
          type: DnrRuleActionType.ModifyHeaders,
          requestHeaders: [{ header: 'X-Old', operation: HeaderOperation.Remove, value: 'x' }],
        },
        condition: {},
      },
    });
    expect(expectConfigError(JSON.stringify(removeWithValue)).validationIssue?.code).toBe(
      RuleValidationCode.DnrHeaderRemoveValueForbidden,
    );

    /** 空 queryTransform: {} 在 v5 导入时必须报错。 */
    const emptyQt = singleRuleDoc({
      id: 'r-empty-qt',
      name: 'Empty QT',
      enabled: true,
      channel: RuleExecutionChannel.Dnr,
      dnr: {
        id: 1,
        action: {
          type: DnrRuleActionType.Redirect,
          redirect: { transform: { queryTransform: {} } },
        },
        condition: {},
      },
    });
    expect(expectConfigError(JSON.stringify(emptyQt)).validationIssue?.code).toBe(
      RuleValidationCode.DnrQueryTransformEmpty,
    );

    /** 同规则集（均为 dynamic）重复 dnr.id 被拒绝。 */
    const samePoolDup = {
      schemaVersion: 5,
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
              name: 'D1',
              enabled: true,
              channel: RuleExecutionChannel.Dnr,
              dnr: { id: 1000, action: { type: DnrRuleActionType.Block }, condition: {} },
            },
            {
              id: 'r2',
              name: 'D2',
              enabled: true,
              channel: RuleExecutionChannel.Dnr,
              dnr: {
                id: 1000,
                action: { type: DnrRuleActionType.Allow },
                condition: { resourceTypes: [DnrResourceType.Script] },
              },
            },
          ],
        },
      ],
    };
    expect(expectConfigError(JSON.stringify(samePoolDup)).code).toBe(
      ConfigExportErrorCode.DuplicateDnrRuleId,
    );

    /** 跨规则集（dynamic vs session）相同 dnr.id 兼容导入。 */
    const crossPoolDup = structuredClone(samePoolDup);
    (crossPoolDup.groups[0]!.rules[1]!.dnr.condition as Record<string, unknown>).tabIds = [1];
    expect(parseConfigurationExport(JSON.stringify(crossPoolDup)).groups[0]?.rules).toHaveLength(2);
  });

  it('v5 页面补丁仍拒绝 InsertScript 携带 bodyMatch 与 GET 改请求体，v6 拒绝旧平铺字段与跨变体多余键', () => {
    /** v5 携带 bodyMatch 的脚本注入规则。 */
    const scriptWithBody = singleRuleDoc(
      {
        id: 'r-script',
        name: 'Script',
        enabled: true,
        channel: RuleExecutionChannel.PagePatch,
        methods: [HttpMethod.Get],
        matchType: MatchType.Contains,
        pattern: '/app',
        bodyMatch: { type: BodyMatchType.Contains, value: 'x' },
        actions: [
          {
            type: RuleActionType.InsertScript,
            codeType: InsertScriptCodeType.JavaScript,
            timing: InsertScriptTiming.DocumentEnd,
            code: 'console.log(1)',
          },
        ],
      },
      5,
    );
    expect(expectConfigError(JSON.stringify(scriptWithBody)).code).toBe(
      ConfigExportErrorCode.BodyMatchChannelInvalid,
    );

    /** v5 Mock 携带 delayMs 时自动迁移合并进同规则 delay 动作并输出 warning。 */
    const v5WithMockDelay = singleRuleDoc(
      {
        id: 'r-mock-delay',
        name: 'Delayed Mock',
        enabled: true,
        channel: RuleExecutionChannel.PagePatch,
        methods: [HttpMethod.Get],
        matchType: MatchType.Contains,
        pattern: '/api/slow',
        actions: [
          {
            type: RuleActionType.MockResponse,
            mode: MockResponseMode.Static,
            statusCode: 200,
            body: 'ok',
            delayMs: 180,
          },
        ],
      },
      5,
    );
    /** 迁移结果。 */
    const migratedDelay = parseConfigurationExportWithReport(JSON.stringify(v5WithMockDelay));
    expect(migratedDelay.warnings).toEqual([
      {
        code: MigrationWarningCode.PagePatchMockDelayMigrated,
        ruleId: 'r-mock-delay',
        delayMs: 180,
      },
    ]);
    expect(
      (migratedDelay.configuration.groups[0]?.rules[0] as RequestPagePatchRule).pagePatch.actions[1],
    ).toEqual({
      type: RuleActionType.Delay,
      throttlePreset: NetworkThrottlePreset.Custom,
      latencyMs: 180,
      downloadKbps: 0,
      uploadKbps: 0,
    });

    /** v6 携带旧平铺字段被拒绝。 */
    const v6Flat = singleRuleDoc({
      id: 'r-v6-flat',
      name: 'Flat',
      enabled: true,
      channel: RuleExecutionChannel.PagePatch,
      pattern: '/api',
      pagePatch: {
        target: PagePatchTarget.Request,
        condition: { matchType: MatchType.Contains, pattern: '/api' },
        actions: [{ type: RuleActionType.Delay, throttlePreset: NetworkThrottlePreset.Fast3G }],
      },
    });
    expect(expectConfigError(JSON.stringify(v6Flat)).code).toBe(
      ConfigExportErrorCode.LegacyPagePatchFieldsNotAllowed,
    );

    /** v6 文档注入携带 methods 被拒绝。 */
    const v6DocWithMethods = singleRuleDoc({
      id: 'r-v6-doc',
      name: 'Doc',
      enabled: true,
      channel: RuleExecutionChannel.PagePatch,
      pagePatch: {
        target: PagePatchTarget.Document,
        condition: { matchType: MatchType.Contains, pattern: '/app', methods: [HttpMethod.Get] },
        action: {
          type: RuleActionType.InsertScript,
          codeType: InsertScriptCodeType.Css,
          timing: InsertScriptTiming.DocumentEnd,
          code: 'body {}',
        },
      },
    });
    expect(expectConfigError(JSON.stringify(v6DocWithMethods)).validationIssue?.code).toBe(
      RuleValidationCode.PagePatchUnexpectedFields,
    );

    /** v6 静态 Mock 携带已废弃 delayMs 被拒绝。 */
    const v6MockDelayMs = singleRuleDoc({
      id: 'r-v6-delayms',
      name: 'DelayMs',
      enabled: true,
      channel: RuleExecutionChannel.PagePatch,
      pagePatch: {
        target: PagePatchTarget.Request,
        condition: { matchType: MatchType.Contains, pattern: '/api' },
        actions: [
          {
            type: RuleActionType.MockResponse,
            delivery: MockResponseDelivery.Buffered,
            mode: MockResponseMode.Static,
            statusCode: 200,
            bodyType: MockBodyType.Text,
            body: 'ok',
            delayMs: 100,
          },
        ],
      },
    });
    expect(expectConfigError(JSON.stringify(v6MockDelayMs)).validationIssue?.code).toBe(
      RuleValidationCode.PagePatchUnexpectedFields,
    );

    /** v6 GET 下配置请求体改写被拒绝。 */
    const getBody = singleRuleDoc({
      id: 'r-body',
      name: 'Body',
      enabled: true,
      channel: RuleExecutionChannel.PagePatch,
      pagePatch: {
        target: PagePatchTarget.Request,
        condition: {
          matchType: MatchType.Contains,
          pattern: '/api',
          methods: [HttpMethod.Get],
        },
        actions: [
          {
            type: RuleActionType.ModifyRequest,
            body: {
              sourceMode: RequestBodySourceMode.Static,
              mode: RequestBodyMode.Replace,
              content: '{}',
            },
          },
        ],
      },
    });
    expect(expectConfigError(JSON.stringify(getBody)).code).toBe(
      ConfigExportErrorCode.GetHeadCannotModifyBody,
    );
  });
});
