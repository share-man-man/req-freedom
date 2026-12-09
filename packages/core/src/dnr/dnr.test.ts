import { describe, expect, it } from 'vitest';
import type { DnrRule, RuleGroup } from '@req-freedom/shared';
import {
  DNR_ALLOWED_TRANSFORM_SCHEMES,
  DNR_MAX_INT32,
  DNR_TAB_ID_NONE,
  DnrDomainType,
  DnrRequestMethod,
  DnrResourceType,
  DnrRuleActionType,
  DnrRuleTarget,
  DnrRuleWarningCode,
  HeaderOperation,
  RuleExecutionChannel,
  RuleValidationCode,
} from '@req-freedom/shared';
import {
  allocateNextDnrRuleId,
  canonicalizeUrlForDnr,
  compileDnrRule,
  compileDnrRuleSets,
  compileHeaderValuePattern,
  getDnrRuleTarget,
  matchDnrCondition,
  normalizeDnrRuleDraft,
  trimDnrRuleFields,
  validateDnrRuleDraft,
  validateDnrRuleDraftAll,
  validateDnrRuleIdUniqueness,
} from './index';

/**
 * 构造用于 DNR 单元测试的 `DnrRule`。
 * @param overrides 覆盖 `dnr` 字段
 * @param meta 覆盖外层业务元信息
 * @returns 完整 `DnrRule`
 */
function makeDnrRule(
  overrides: Partial<DnrRule['dnr']> = {},
  meta: Partial<Pick<DnrRule, 'id' | 'name' | 'enabled'>> = {},
): DnrRule {
  return {
    id: meta.id ?? 'rule-1',
    name: meta.name ?? 'DNR Rule',
    enabled: meta.enabled ?? true,
    channel: RuleExecutionChannel.Dnr,
    dnr: {
      id: 1000,
      action: { type: DnrRuleActionType.Block },
      condition: {},
      ...overrides,
    },
  };
}

/**
 * 将规则列表包装成单个 `RuleGroup`。
 * @param rules 规则列表
 * @returns 单元素分组数组
 */
function wrapGroup(rules: DnrRule[]): RuleGroup[] {
  return [
    {
      id: 'g1',
      name: 'Group 1',
      enabled: true,
      updatedAt: '2026-01-01T00:00:00.000Z',
      rules,
    },
  ];
}

describe('DNR 归一化与 ID 分配（normalize.ts）', () => {
  it('excludedResourceTypes: [] 是唯一保留的空排除数组，其余 excluded* 空数组均省略', () => {
    /** 包含全部空 excluded* 数组的 DNR 规则。 */
    const rule = makeDnrRule({
      condition: {
        excludedResourceTypes: [],
        excludedInitiatorDomains: [],
        excludedRequestDomains: [],
        excludedTopDomains: [],
        excludedDomains: [],
        excludedRequestMethods: [],
        excludedTabIds: [],
        excludedResponseHeaders: [],
      },
    });
    /** 归一化结果。 */
    const normalized = normalizeDnrRuleDraft(rule);

    expect(normalized.dnr.condition.excludedResourceTypes).toEqual([]);
    expect(normalized.dnr.condition).toEqual({ excludedResourceTypes: [] });
  });

  it('严格保留 transform 6 个可清空字段的 ""，并剥离空的 queryTransform: {}', () => {
    /** 含 6 个清空串的规则。 */
    const clearAll = makeDnrRule({
      action: {
        type: DnrRuleActionType.Redirect,
        redirect: {
          transform: {
            port: '',
            path: '',
            username: '',
            password: '',
            fragment: '',
            query: '',
          },
        },
      },
    });
    expect(normalizeDnrRuleDraft(clearAll).dnr.action).toEqual(clearAll.dnr.action);

    /** 含空 removeParams 与 addOrReplaceParams 的 queryTransform。 */
    const emptyQt = makeDnrRule({
      action: {
        type: DnrRuleActionType.Redirect,
        redirect: {
          transform: {
            host: 'API.Example.COM',
            queryTransform: { removeParams: [], addOrReplaceParams: [] },
          },
        },
      },
    });
    expect(normalizeDnrRuleDraft(emptyQt).dnr.action).toEqual({
      type: DnrRuleActionType.Redirect,
      redirect: { transform: { host: 'api.example.com' } },
    });
  });

  it('HeaderInfo 头名归一化转小写且保留 values 中的空串 ""', () => {
    /** 含大写头名、空串值与空 excludedValues 的规则。 */
    const rule = makeDnrRule({
      condition: {
        responseHeaders: [
          { header: ' Content-Type ', values: ['', '*json*'], excludedValues: [] },
        ],
      },
    });
    expect(normalizeDnrRuleDraft(rule).dnr.condition.responseHeaders).toEqual([
      { header: 'content-type', values: ['', '*json*'] },
    ]);
    // trimDnrRuleFields 保留空 excludedValues 且不吞 remove.value
    /** 含 remove.value 的规则。 */
    const removeRule = makeDnrRule({
      action: {
        type: DnrRuleActionType.ModifyHeaders,
        requestHeaders: [
          { header: ' X-Old ', operation: HeaderOperation.Remove, value: 'stale' } as never,
        ],
      },
    });
    expect(
      (trimDnrRuleFields(removeRule).dnr.action as { requestHeaders: Array<{ value?: string }> })
        .requestHeaders[0]?.value,
    ).toBe('stale');
    expect(
      'value' in
        (normalizeDnrRuleDraft(removeRule).dnr.action as { requestHeaders: Array<object> })
          .requestHeaders[0]!,
    ).toBe(false);
  });

  it('allocateNextDnrRuleId 从 1000 起确定性分配全局唯一正整数 ID', () => {
    expect(allocateNextDnrRuleId([])).toBe(1000);
    expect(
      allocateNextDnrRuleId(
        wrapGroup([
          makeDnrRule({ id: 1000 }, { id: 'a' }),
          makeDnrRule({ id: 1001 }, { id: 'b' }),
          makeDnrRule({ id: 1005 }, { id: 'c' }),
          makeDnrRule({ id: DNR_MAX_INT32 }, { id: 'd' }),
        ]),
      ),
    ).toBe(1002);
  });
});

describe('DNR 全量字段校验与 6 处关键语义（validate.ts）', () => {
  it('校验 id / priority 范围（1..2147483647 安全整数）', () => {
    for (const badId of [0, -1, 1.5, Number.NaN, DNR_MAX_INT32 + 1]) {
      expect(validateDnrRuleDraft(makeDnrRule({ id: badId }))).toEqual({
        field: 'dnr.id',
        code: RuleValidationCode.DnrRuleIdInvalid,
      });
    }
    expect(validateDnrRuleDraft(makeDnrRule({ priority: 0 }))).toEqual({
      field: 'dnr.priority',
      code: RuleValidationCode.DnrPriorityInvalid,
    });
    expect(validateDnrRuleDraft(makeDnrRule({ id: DNR_MAX_INT32, priority: 10 }))).toBeNull();
  });

  it('禁止 urlFilter 以 ||* 开头、禁空串、禁非 ASCII、与 regexFilter 互斥', () => {
    expect(validateDnrRuleDraft(makeDnrRule({ condition: { urlFilter: '||*example.com' } }))).toEqual({
      field: 'dnr.condition.urlFilter',
      code: RuleValidationCode.DnrUrlFilterInvalidPrefix,
    });
    expect(validateDnrRuleDraft(makeDnrRule({ condition: { urlFilter: '' } }))).toEqual({
      field: 'dnr.condition.urlFilter',
      code: RuleValidationCode.DnrUrlFilterEmpty,
    });
    expect(validateDnrRuleDraft(makeDnrRule({ condition: { urlFilter: '/中文' } }))).toEqual({
      field: 'dnr.condition.urlFilter',
      code: RuleValidationCode.PatternAsciiOnly,
    });
    expect(
      validateDnrRuleDraft(
        makeDnrRule({ condition: { urlFilter: '/a', regexFilter: '^/a$' } }),
      ),
    ).toEqual({
      field: 'dnr.condition.urlFilter',
      code: RuleValidationCode.DnrUrlFilterConflict,
    });
    // RE2 内联标志 (?i) 不应被同步校验误杀；前瞻断言仅产出非阻塞 warning
    expect(validateDnrRuleDraft(makeDnrRule({ condition: { regexFilter: '(?i)^https://a\\.com' } }))).toBeNull();
    /** 含 RE2 前瞻断言的校验报告。 */
    const lookaheadReport = validateDnrRuleDraftAll(
      makeDnrRule({ condition: { regexFilter: '/api/probe(?=\\.json)' } }),
    );
    expect(lookaheadReport.issues).toEqual([]);
    expect(lookaheadReport.warnings).toEqual([
      {
        field: 'dnr.condition.regexFilter',
        code: DnrRuleWarningCode.RegexLookaroundUnsupported,
      },
    ]);
  });

  it('禁止同一规则跨对混用 {domains, excludedDomains} 与 {initiatorDomains, excludedInitiatorDomains}', () => {
    /** 4 种新旧域名对混用组合。 */
    const pairs = [
      { domains: ['a.com'], initiatorDomains: ['b.com'] },
      { domains: ['a.com'], excludedInitiatorDomains: ['b.com'] },
      { excludedDomains: ['a.com'], initiatorDomains: ['b.com'] },
      { excludedDomains: ['a.com'], excludedInitiatorDomains: ['b.com'] },
    ];
    for (const condition of pairs) {
      expect(validateDnrRuleDraft(makeDnrRule({ condition }))).toEqual({
        field: 'dnr.condition.domains',
        code: RuleValidationCode.DnrDomainsConflict,
      });
    }
    // 域名拒绝首/尾 `.`、`..`、非 ASCII、通配符、协议与非法 IPv4
    for (const badDomain of ['.a.com', 'a.com.', 'a..b.com', '*.a.com', 'https://a.com', '中文.com', '999.1.1.1']) {
      expect(
        validateDnrRuleDraft(makeDnrRule({ condition: { requestDomains: [badDomain] } })),
      ).toEqual({
        field: 'dnr.condition.requestDomains[0]',
        code: RuleValidationCode.DnrDomainInvalid,
      });
    }
    expect(
      validateDnrRuleDraft(
        makeDnrRule({
          condition: {
            requestDomains: ['xn--p1ai', 'localhost', '127.0.0.1'],
            excludedRequestDomains: ['sub.xn--p1ai'],
          },
        }),
      ),
    ).toBeNull();
    expect(validateDnrRuleDraft(makeDnrRule({ condition: { topDomains: [] } }))).toEqual({
      field: 'dnr.condition.topDomains',
      code: RuleValidationCode.DnrDomainArrayEmpty,
    });
  });

  it('校验 redirect 四选一、协议白名单、transform（含 ftp 与 port 1–65535）与 regexSubstitution', () => {
    expect(DNR_ALLOWED_TRANSFORM_SCHEMES).toEqual(['http', 'https', 'chrome-extension', 'ftp']);

    // 四选一冲突
    expect(
      validateDnrRuleDraft(
        makeDnrRule({
          action: {
            type: DnrRuleActionType.Redirect,
            redirect: { url: 'https://a.com', extensionPath: '/a.js' } as never,
          },
        }),
      ),
    ).toEqual({
      field: 'dnr.action.redirect',
      code: RuleValidationCode.DnrRedirectModeConflict,
    });

    // redirect.url 允许 http/https/chrome-extension，禁止 javascript/ftp/data
    expect(
      validateDnrRuleDraft(
        makeDnrRule({
          action: {
            type: DnrRuleActionType.Redirect,
            redirect: { url: 'chrome-extension://abcdef/page.html' },
          },
        }),
      ),
    ).toBeNull();
    for (const badUrl of ['javascript:alert(1)', 'data:text/plain,hi', 'ftp://a.com/x', 'https:a.com']) {
      expect(
        validateDnrRuleDraft(
          makeDnrRule({
            action: { type: DnrRuleActionType.Redirect, redirect: { url: badUrl } },
          }),
        ),
      ).toEqual({
        field: 'dnr.action.redirect.url',
        code: RuleValidationCode.DnrRedirectUrlInvalid,
      });
    }

    // extensionPath 必以 / 开头
    expect(
      validateDnrRuleDraft(
        makeDnrRule({
          action: { type: DnrRuleActionType.Redirect, redirect: { extensionPath: 'local.js' } },
        }),
      ),
    ).toEqual({
      field: 'dnr.action.redirect.extensionPath',
      code: RuleValidationCode.DnrRedirectExtensionPathInvalid,
    });

    // regexSubstitution 依赖 regexFilter 且允许 \0
    expect(
      validateDnrRuleDraft(
        makeDnrRule({
          action: {
            type: DnrRuleActionType.Redirect,
            redirect: { regexSubstitution: 'https://b.com/\\0' },
          },
        }),
      ),
    ).toEqual({
      field: 'dnr.action.redirect.regexSubstitution',
      code: RuleValidationCode.DnrRegexSubstitutionRequiresFilter,
    });
    expect(
      validateDnrRuleDraft(
        makeDnrRule({
          action: {
            type: DnrRuleActionType.Redirect,
            redirect: { regexSubstitution: 'https://b.com/\\0/\\1' },
          },
          condition: { regexFilter: '^https://a\\.com/(.*)$' },
        }),
      ),
    ).toBeNull();

    // transform 空对象、port、scheme、fragment、query 与 queryTransform 互斥
    expect(
      validateDnrRuleDraft(
        makeDnrRule({
          action: { type: DnrRuleActionType.Redirect, redirect: { transform: {} } },
        }),
      ),
    ).toEqual({
      field: 'dnr.action.redirect.transform',
      code: RuleValidationCode.DnrTransformEmpty,
    });
    for (const badPort of ['0', '65536', '+80', '-80', ' 80', '80 ', '080', 'abc']) {
      expect(
        validateDnrRuleDraft(
          makeDnrRule({
            action: {
              type: DnrRuleActionType.Redirect,
              redirect: { transform: { port: badPort } },
            },
          }),
        ),
      ).toEqual({
        field: 'dnr.action.redirect.transform.port',
        code: RuleValidationCode.DnrTransformPortInvalid,
      });
    }
    expect(
      validateDnrRuleDraft(
        makeDnrRule({
          action: {
            type: DnrRuleActionType.Redirect,
            redirect: { transform: { scheme: 'ftp', host: '[::1]', port: '65535', fragment: '#top', query: '?a=1' } },
          },
        }),
      ),
    ).toBeNull();
    expect(
      validateDnrRuleDraft(
        makeDnrRule({
          action: {
            type: DnrRuleActionType.Redirect,
            redirect: {
              transform: {
                query: '?a=1',
                queryTransform: { removeParams: ['b'] },
              } as never,
            },
          },
        }),
      ),
    ).toEqual({
      field: 'dnr.action.redirect.transform.query',
      code: RuleValidationCode.DnrTransformQueryConflict,
    });
  });

  it('校验 transform 非字符串字段、URL/extensionPath 控制字符与 tabIds int32 上限', () => {
    /** 需强制字符串类型的 transform 自由文本字段列表。 */
    const plainStringFields = ['path', 'username', 'password'] as const;
    for (const field of plainStringFields) {
      /** 含非字符串值的 transform 规则。 */
      const badTransformRule = makeDnrRule({
        action: {
          type: DnrRuleActionType.Redirect,
          redirect: { transform: { [field]: 123 } as never },
        },
      });
      expect(validateDnrRuleDraft(badTransformRule)).toEqual({
        field: `dnr.action.redirect.transform.${field}`,
        code: RuleValidationCode.DnrActionUnexpectedFields,
      });
    }

    /** 含非字符串 addOrReplaceParams[].value 的规则。 */
    const badParamValueRule = makeDnrRule({
      action: {
        type: DnrRuleActionType.Redirect,
        redirect: {
          transform: {
            queryTransform: {
              addOrReplaceParams: [{ key: 'debug', value: 1 as unknown as string }],
            },
          },
        },
      },
    });
    expect(validateDnrRuleDraft(badParamValueRule)).toEqual({
      field: 'dnr.action.redirect.transform.queryTransform.addOrReplaceParams[0].value',
      code: RuleValidationCode.DnrActionUnexpectedFields,
    });

    /** 允许空串清空语义的合法 transform 规则。 */
    const clearableRule = makeDnrRule({
      action: {
        type: DnrRuleActionType.Redirect,
        redirect: { transform: { path: '', username: '', password: '' } },
      },
    });
    expect(validateDnrRuleDraft(clearableRule)).toBeNull();

    /** 典型 ASCII 控制字符样本（含 NUL、BEL、US 与 DEL）。 */
    const controlChars = ['\x00', '\x07', '\x1f', '\x7f'] as const;
    for (const controlChar of controlChars) {
      expect(
        validateDnrRuleDraft(
          makeDnrRule({
            action: {
              type: DnrRuleActionType.Redirect,
              redirect: { url: `https://example.com/a${controlChar}b` },
            },
          }),
        ),
      ).toEqual({
        field: 'dnr.action.redirect.url',
        code: RuleValidationCode.DnrRedirectUrlInvalid,
      });
      expect(
        validateDnrRuleDraft(
          makeDnrRule({
            action: {
              type: DnrRuleActionType.Redirect,
              redirect: { extensionPath: `/page${controlChar}.html` },
            },
          }),
        ),
      ).toEqual({
        field: 'dnr.action.redirect.extensionPath',
        code: RuleValidationCode.DnrRedirectExtensionPathInvalid,
      });
    }

    expect(
      validateDnrRuleDraft(
        makeDnrRule({
          condition: { tabIds: [DNR_TAB_ID_NONE, DNR_MAX_INT32], excludedTabIds: [DNR_MAX_INT32] },
        }),
      ),
    ).toBeNull();
    expect(
      validateDnrRuleDraft(makeDnrRule({ condition: { tabIds: [DNR_MAX_INT32 + 1] } })),
    ).toEqual({
      field: 'dnr.condition.tabIds[0]',
      code: RuleValidationCode.DnrTabIdInvalid,
    });
    expect(
      validateDnrRuleDraft(makeDnrRule({ condition: { excludedTabIds: [DNR_MAX_INT32 + 1] } })),
    ).toEqual({
      field: 'dnr.condition.excludedTabIds[0]',
      code: RuleValidationCode.DnrTabIdInvalid,
    });
  });

  it('校验 allowAllRequests、modifyHeaders 带下标路径及响应头条件搭配 requestHeaders 警告', () => {
    expect(
      validateDnrRuleDraft(
        makeDnrRule({
          action: { type: DnrRuleActionType.AllowAllRequests },
          condition: { resourceTypes: [DnrResourceType.Script] },
        }),
      ),
    ).toEqual({
      field: 'dnr.condition.resourceTypes',
      code: RuleValidationCode.DnrAllowAllRequestsResourceTypesInvalid,
    });
    expect(
      validateDnrRuleDraft(
        makeDnrRule({
          action: { type: DnrRuleActionType.AllowAllRequests },
          condition: { excludedResourceTypes: [] },
        }),
      ),
    ).toEqual({
      field: 'dnr.condition.excludedResourceTypes',
      code: RuleValidationCode.DnrAllowAllRequestsResourceTypesInvalid,
    });
    expect(
      validateDnrRuleDraft(
        makeDnrRule({
          action: { type: DnrRuleActionType.AllowAllRequests },
          condition: { resourceTypes: [DnrResourceType.MainFrame, DnrResourceType.SubFrame] },
        }),
      ),
    ).toBeNull();

    // modifyHeaders 带下标路径
    expect(
      validateDnrRuleDraft(
        makeDnrRule({
          action: {
            type: DnrRuleActionType.ModifyHeaders,
            requestHeaders: [
              { header: 'Cookie', operation: HeaderOperation.Append, value: 'a=1' },
              { header: 'X-Custom', operation: HeaderOperation.Append, value: '2' },
            ],
          },
        }),
      ),
    ).toEqual({
      field: 'dnr.action.requestHeaders[1].header',
      code: RuleValidationCode.DnrAppendHeaderUnsupported,
    });

    // 响应头条件 + requestHeaders 非阻塞警告
    /** 含响应头条件与请求头改写的校验报告。 */
    const report = validateDnrRuleDraftAll(
      makeDnrRule({
        action: {
          type: DnrRuleActionType.ModifyHeaders,
          requestHeaders: [{ header: 'X-Test', operation: HeaderOperation.Set, value: '1' }],
        },
        condition: {
          responseHeaders: [{ header: 'content-type', values: [''] }],
        },
      }),
    );
    expect(report.issues).toEqual([]);
    expect(report.warnings).toEqual([
      {
        field: 'dnr.action.requestHeaders',
        code: DnrRuleWarningCode.ResponseHeadersWithRequestHeaders,
      },
    ]);
  });

  it('校验 tabIds 允许 -1、禁止 -2 与空数组，以及全局/按池 ID 唯一性', () => {
    expect(
      validateDnrRuleDraft(makeDnrRule({ condition: { tabIds: [DNR_TAB_ID_NONE, 3] } })),
    ).toBeNull();
    expect(validateDnrRuleDraft(makeDnrRule({ condition: { tabIds: [-2] } }))).toEqual({
      field: 'dnr.condition.tabIds[0]',
      code: RuleValidationCode.DnrTabIdInvalid,
    });
    expect(validateDnrRuleDraft(makeDnrRule({ condition: { tabIds: [] } }))).toEqual({
      field: 'dnr.condition.tabIds',
      code: RuleValidationCode.DnrTabIdsEmpty,
    });

    /** 跨池共享 id=1000 的规则组。 */
    const groups = wrapGroup([
      makeDnrRule({ id: 1000 }, { id: 'dyn' }),
      makeDnrRule({ id: 1000, condition: { tabIds: [1] } }, { id: 'sess' }),
    ]);
    expect(validateDnrRuleIdUniqueness(groups).conflicts).toHaveLength(1);
    /** 按池模式检查结果。 */
    const perTarget = validateDnrRuleIdUniqueness(groups, undefined, { mode: 'per-target' });
    expect(perTarget.conflicts).toEqual([]);
    expect(perTarget.crossTargetWarnings).toHaveLength(1);
  });
});

describe('DNR 编译与 dynamic / session 分流（compile.ts）', () => {
  it('不再解析 {{uuid}} 动态变量，按 tabIds/excludedTabIds 分流并隔离同池重号', () => {
    /** 含动态变量占位符的动态规则。 */
    const dynamicRule = makeDnrRule(
      {
        id: 1000,
        action: {
          type: DnrRuleActionType.ModifyHeaders,
          requestHeaders: [{ header: 'X-Id', operation: HeaderOperation.Set, value: '{{uuid}}' }],
        },
        condition: { excludedTabIds: [] },
      },
      { id: 'r-dyn-1' },
    );
    /** 同动态池重号规则。 */
    const dynamicDup = makeDnrRule({ id: 1000 }, { id: 'r-dyn-dup' });
    /** 跨池同 ID 的会话规则（含 -1 非标签页）。 */
    const sessionRule = makeDnrRule(
      {
        id: 1000,
        condition: { tabIds: [DNR_TAB_ID_NONE] },
      },
      { id: 'r-sess-1' },
    );

    expect(getDnrRuleTarget(dynamicRule.dnr)).toBe(DnrRuleTarget.Dynamic);
    expect(getDnrRuleTarget(sessionRule.dnr)).toBe(DnrRuleTarget.Session);
    expect(compileDnrRule(dynamicRule).dnrRule.action).toEqual({
      type: DnrRuleActionType.ModifyHeaders,
      requestHeaders: [{ header: 'X-Id', operation: HeaderOperation.Set, value: '{{uuid}}' }],
    });

    /** 批量分流编译结果。 */
    const compiled = compileDnrRuleSets([dynamicRule, dynamicDup, sessionRule]);
    expect(compiled.dynamic.map((item) => item.ruleId)).toEqual(['r-dyn-1']);
    expect(compiled.session.map((item) => item.ruleId)).toEqual(['r-sess-1']);
    expect(compiled.conflicts).toEqual([
      {
        dnrId: 1000,
        target: DnrRuleTarget.Dynamic,
        ruleIds: ['r-dyn-1', 'r-dyn-dup'],
        duplicateRuleIds: ['r-dyn-dup'],
      },
    ]);
    expect(compiled.crossTargetWarnings).toEqual([
      {
        field: 'dnr.id',
        code: DnrRuleWarningCode.CrossTargetDuplicateId,
        dnrId: 1000,
        ruleIds: ['r-dyn-1', 'r-dyn-dup', 'r-sess-1'],
      },
    ]);
  });
});

describe('DNR 全量 20 键条件匹配器（match.ts）', () => {
  it('URL 匹配前先标准化为 punycode + UTF-8 百分号编码，并遵守 isUrlFilterCaseSensitive', () => {
    expect(canonicalizeUrlForDnr('http://abc.рф?q=ф')).toBe('http://abc.xn--p1ai/?q=%D1%84');
    expect(
      matchDnrCondition(
        { urlFilter: '||xn--p1ai/?q=%d1%84' },
        { url: 'http://abc.рф?q=ф' },
      ),
    ).toBe(true);
    expect(
      matchDnrCondition(
        { urlFilter: '/API/Users', isUrlFilterCaseSensitive: true },
        { url: 'https://example.com/api/users' },
      ),
    ).toBe(false);
    expect(
      matchDnrCondition(
        { urlFilter: '/API/Users', isUrlFilterCaseSensitive: false },
        { url: 'https://example.com/api/users' },
      ),
    ).toBe(true);
  });

  it('区分 resourceTypes/excludedResourceTypes 同省（排除 main_frame）与 excludedResourceTypes: []（含 main_frame）', () => {
    expect(matchDnrCondition({}, { url: 'https://a.com/', resourceType: DnrResourceType.MainFrame })).toBe(false);
    expect(matchDnrCondition({}, { url: 'https://a.com/', resourceType: DnrResourceType.Script })).toBe(true);
    expect(
      matchDnrCondition(
        { excludedResourceTypes: [] },
        { url: 'https://a.com/', resourceType: DnrResourceType.MainFrame },
      ),
    ).toBe(true);
    expect(
      matchDnrCondition(
        { excludedResourceTypes: [DnrResourceType.Image] },
        { url: 'https://a.com/', resourceType: DnrResourceType.MainFrame },
      ),
    ).toBe(true);
  });

  it('仅 requestMethods 排除非 HTTP(S) 请求，excludedRequestMethods 不排除', () => {
    expect(
      matchDnrCondition(
        { requestMethods: [DnrRequestMethod.Get] },
        { url: 'wss://a.com/socket', method: 'GET' },
      ),
    ).toBe(false);
    expect(
      matchDnrCondition(
        { excludedRequestMethods: [DnrRequestMethod.Post] },
        { url: 'wss://a.com/socket', method: 'GET' },
      ),
    ).toBe(true);
    // 非 HTTP(S) 请求即便 webRequest 报告 method: 'GET'，也不应被 excludedRequestMethods: ['get'] 排除
    expect(
      matchDnrCondition(
        { excludedRequestMethods: [DnrRequestMethod.Get] },
        { url: 'wss://a.com/socket', method: 'GET' },
      ),
    ).toBe(true);
    expect(
      matchDnrCondition(
        { excludedRequestMethods: [DnrRequestMethod.Get] },
        { url: 'https://a.com/x', method: 'GET' },
      ),
    ).toBe(false);
    expect(
      matchDnrCondition(
        { requestMethods: [DnrRequestMethod.Other] },
        { url: 'https://a.com/x', method: 'PROPFIND' },
      ),
    ).toBe(true);
  });

  it('HeaderInfo `?` 匹配 0 或 1 个字符、支持 \\* 与 \\? 转义、支持 ""、仅 excludedValues 仍要求头存在', () => {
    /** 编译后的 glob `?`（匹配 0 或 1 个任意字符）模式。 */
    const optionalPattern = compileHeaderValuePattern('colo?r');
    expect(optionalPattern.test('color')).toBe(true);
    expect(optionalPattern.test('colour')).toBe(true);
    expect(optionalPattern.test('coloxr')).toBe(true);
    expect(optionalPattern.test('colouur')).toBe(false);

    /** 转义通配符字面量模式。 */
    const escapedPattern = compileHeaderValuePattern('a\\*b\\?c');
    expect(escapedPattern.test('a*b?c')).toBe(true);
    expect(escapedPattern.test('axbzc')).toBe(false);

    // values: [""] 匹配空响应头值
    expect(
      matchDnrCondition(
        { responseHeaders: [{ header: 'x-empty', values: [''] }] },
        { url: 'https://a.com', responseHeaders: [{ name: 'X-Empty', value: '' }] },
      ),
    ).toBe(true);
    // 仅设 excludedValues 时，头不存在返回 false；头存在且值不命中排除模式返回 true
    expect(
      matchDnrCondition(
        { responseHeaders: [{ header: 'x-flag', excludedValues: ['off'] }] },
        { url: 'https://a.com', responseHeaders: [] },
      ),
    ).toBe(false);
    expect(
      matchDnrCondition(
        { responseHeaders: [{ header: 'x-flag', excludedValues: ['off'] }] },
        { url: 'https://a.com', responseHeaders: [{ name: 'X-Flag', value: 'on' }] },
      ),
    ).toBe(true);
    // excludedResponseHeaders 优先于 responseHeaders
    expect(
      matchDnrCondition(
        {
          responseHeaders: [{ header: 'content-type', values: ['*json*'] }],
          excludedResponseHeaders: [{ header: 'x-bypass' }],
        },
        {
          url: 'https://a.com',
          responseHeaders: [
            { name: 'Content-Type', value: 'application/json' },
            { name: 'X-Bypass', value: '1' },
          ],
        },
      ),
    ).toBe(false);
  });

  it('支持 requestDomains / initiatorDomains / topDomains（无 topUrl 回退 initiatorUrl）/ domainType / tabIds(-1)', () => {
    expect(
      matchDnrCondition(
        {
          requestDomains: ['example.com'],
          excludedRequestDomains: ['admin.example.com'],
          initiatorDomains: ['app.test'],
          topDomains: ['app.test'],
          domainType: DnrDomainType.ThirdParty,
          tabIds: [DNR_TAB_ID_NONE, 5],
        },
        {
          url: 'https://api.example.com/v1',
          initiatorUrl: 'https://sub.app.test/page',
          topUrl: null,
          tabId: DNR_TAB_ID_NONE,
        },
      ),
    ).toBe(true);

    expect(
      matchDnrCondition(
        {
          requestDomains: ['example.com'],
          excludedRequestDomains: ['admin.example.com'],
        },
        { url: 'https://admin.example.com/v1' },
      ),
    ).toBe(false);
  });
});
