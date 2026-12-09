import { describe, expect, it } from 'vitest';
import type { TFunction } from 'i18next';
import { validateRuleDraft } from '@req-freedom/core';
import type { DnrRule, PagePatchRule, RuleGroup } from '@req-freedom/shared';
import {
  DNR_MAX_INT32,
  DNR_MIN_RULE_ID,
  DNR_RULE_ID_OFFSET,
  DnrDomainType,
  DnrRegistrationIssueCode,
  DnrRequestMethod,
  DnrResourceType,
  DnrRuleActionType,
  DnrRuleTarget,
  HeaderOperation,
  HttpMethod,
  MatchType,
  MockBodyType,
  MockResponseDelivery,
  MockResponseMode,
  PagePatchTarget,
  RuleActionType,
  RuleExecutionChannel,
  isDnrRule,
} from '@req-freedom/shared';
import {
  createDefaultDnrRule,
  createSampleRule,
  duplicateRule,
  ensureUniqueDnrRuleId,
  instantiateRuleTemplate,
} from './factories';
import { formatDnrRegistrationIssue } from './labels';
import { formatRuleMethodsSummary, getRuleSearchTokens, summarizeRule } from './rule-summary';
import { RULE_TEMPLATES } from './templates';

/** 返回稳定翻译键与插值参数的测试翻译函数。 */
const translate = ((key: string, params?: Record<string, unknown>) =>
  params ? `${key}:${JSON.stringify(params)}` : key) as TFunction;

describe('rule-summary 通道感知摘要与搜索索引', () => {
  it('正确摘要 DNR 规则的优先级、session 标记、重定向子类型与排除方法，且不暴露内部 dnr.id', () => {
    /** 仅包含 queryTransform 且含 tabIds 的 session DNR 规则。 */
    const queryRule: DnrRule = {
      id: 'r-query',
      name: '追加参数',
      enabled: true,
      channel: RuleExecutionChannel.Dnr,
      dnr: {
        id: 1050,
        priority: 8,
        action: {
          type: DnrRuleActionType.Redirect,
          redirect: {
            transform: {
              queryTransform: {
                addOrReplaceParams: [{ key: 'debug', value: '1' }],
              },
            },
          },
        },
        condition: {
          urlFilter: '||api.example.com/',
          excludedRequestMethods: [DnrRequestMethod.Options],
          excludedResourceTypes: [],
          tabIds: [12],
          domainType: DnrDomainType.FirstParty,
        },
      },
    };

    /** 生成的列表展示摘要。 */
    const summary = summarizeRule(translate, queryRule);
    expect('dnrId' in summary).toBe(false);
    expect(summary.priority).toBe(8);
    expect(summary.isSessionDnr).toBe(true);
    expect(summary.actions).toEqual([
      {
        action: DnrRuleActionType.Redirect,
        label: 'label.ruleActionType.redirect · ruleList.redirectKind.queryTransform',
      },
    ]);
    expect(summary.matchModeLabel).toBe('ruleList.matchMode.urlFilter');
    expect(summary.methodsLabel).toBe('ruleList.methods.excluded:{"methods":"OPTIONS"}');
    expect(summary.methodsCompactLabel).toBe(
      'ruleList.methods.excludedShort:{"methods":"OPTIONS"}',
    );
    expect(summary.patternTitle).toContain('ruleList.condition.allResourceTypes');
    expect(summary.patternTitle).toContain('ruleList.condition.domainTypeFirstParty');

    /** 无 URL 条件、仅靠域名匹配的默认优先级规则。 */
    const domainOnlyRule: DnrRule = {
      id: 'r-dom',
      name: '按域名放行',
      enabled: true,
      channel: RuleExecutionChannel.Dnr,
      dnr: {
        id: 1051,
        priority: 1,
        action: { type: DnrRuleActionType.Allow },
        condition: {
          requestDomains: ['a.example', 'b.example', 'c.example'],
        },
      },
    };
    /** 域名条件规则摘要。 */
    const domainSummary = summarizeRule(translate, domainOnlyRule);
    expect(domainSummary.priority).toBeUndefined();
    expect(domainSummary.isSessionDnr).toBe(false);
    expect(domainSummary.matchModeLabel).toBe('ruleList.matchMode.conditions');
    expect(domainSummary.patternText).toBe(
      'ruleList.condition.requestDomains:{"value":"a.example, b.example ruleList.condition.extraCount:{\\"count\\":1}"}',
    );
  });

  it('保持页面补丁规则摘要与方法展示行为不变', () => {
    /** 页面补丁规则。 */
    const pageRule: PagePatchRule = {
      id: 'r-page',
      name: '延迟接口',
      enabled: true,
      channel: RuleExecutionChannel.PagePatch,
      pagePatch: {
        target: PagePatchTarget.Request,
        condition: {
          matchType: MatchType.Contains,
          pattern: '/slow',
          methods: [HttpMethod.Get, HttpMethod.Post],
        },
        actions: [
          {
            type: RuleActionType.MockResponse,
            mode: MockResponseMode.Static,
            delivery: MockResponseDelivery.Buffered,
            bodyType: MockBodyType.Json,
            statusCode: 200,
            body: '{}',
          },
        ],
      },
    };

    /** 生成的摘要。 */
    const summary = summarizeRule(translate, pageRule);
    expect('dnrId' in summary).toBe(false);
    expect(summary.isSessionDnr).toBe(false);
    expect(summary.patternText).toBe('/slow');
    expect(summary.methodsLabel).toBe('GET / POST');
    expect(formatRuleMethodsSummary(translate, pageRule, true)).toBe('GET / POST');
  });

  it('getRuleSearchTokens 覆盖域名、响应头条件、变换参数与改写头名，且不索引内部 dnr.id', () => {
    /** 包含多类条件与 Header 动作的 DNR 规则。 */
    const headerRule: DnrRule = {
      id: 'r-hdr',
      name: '改头规则',
      enabled: true,
      channel: RuleExecutionChannel.Dnr,
      dnr: {
        id: 2048,
        action: {
          type: DnrRuleActionType.ModifyHeaders,
          requestHeaders: [{ header: 'X-Custom-Req', operation: HeaderOperation.Set, value: '1' }],
          responseHeaders: [{ header: 'X-Custom-Resp', operation: HeaderOperation.Remove }],
        },
        condition: {
          regexFilter: '^https://api\\.test/',
          topDomains: ['top.test'],
          resourceTypes: [DnrResourceType.XmlHttpRequest],
          tabIds: [33],
          responseHeaders: [{ header: 'content-type' }],
        },
      },
    };

    /** 索引出的搜索词列表。 */
    const tokens = getRuleSearchTokens(headerRule);
    expect(tokens).toEqual(
      expect.arrayContaining([
        '改头规则',
        DnrRuleActionType.ModifyHeaders,
        '^https://api\\.test/',
        'top.test',
        DnrResourceType.XmlHttpRequest,
        '33',
        'content-type',
        'X-Custom-Req',
        'X-Custom-Resp',
      ]),
    );
    expect(tokens).not.toContain('2048');
    expect(tokens).not.toContain('#2048');
  });
});

describe('factories 与全部 5 个 v5 DNR 预设模板', () => {
  it('createDefaultDnrRule 与 duplicateRule 自动分配全局唯一 dnr.id（即使省略 groups）', () => {
    /** 初始空分组下创建的默认 DNR 规则。 */
    const first = createDefaultDnrRule([]);
    expect(first.dnr.id).toBe(DNR_RULE_ID_OFFSET);

    /** 已包含 first 的分组列表。 */
    const groups: RuleGroup[] = [
      {
        id: 'g-1',
        name: 'G1',
        enabled: true,
        updatedAt: '2026-08-12T00:00:00.000Z',
        rules: [first],
      },
    ];
    /** 同组内创建的示例规则。 */
    const second = createSampleRule(translate, groups);
    expect(isDnrRule(second) && second.dnr.id).toBe(DNR_RULE_ID_OFFSET + 1);

    /** 未传 groups 时复制 first，仍不会与源规则撞号。 */
    const copyWithoutGroups = duplicateRule(translate, first);
    expect(isDnrRule(copyWithoutGroups)).toBe(true);
    if (isDnrRule(copyWithoutGroups)) {
      expect(copyWithoutGroups.dnr.id).not.toBe(first.dnr.id);
    }
  });

  it('ensureUniqueDnrRuleId 在合法且唯一时原样返回，在冲突或非法时自动分配全局唯一 ID', () => {
    /** 已落库的 dynamic 规则 #1000。 */
    const existingDynamic: DnrRule = {
      id: 'rule-dyn',
      name: 'Dynamic',
      enabled: true,
      channel: RuleExecutionChannel.Dnr,
      dnr: { id: 1000, action: { type: DnrRuleActionType.Block }, condition: { urlFilter: '/a' } },
    };
    /** 已落库的 session 规则 #1001。 */
    const existingSession: DnrRule = {
      id: 'rule-sess',
      name: 'Session',
      enabled: true,
      channel: RuleExecutionChannel.Dnr,
      dnr: { id: 1001, action: { type: DnrRuleActionType.Allow }, condition: { tabIds: [7] } },
    };
    /** 历史遗留的两条互相撞号（#2000）的无关规则。 */
    const legacyConflictA: DnrRule = {
      id: 'legacy-a',
      name: 'Legacy A',
      enabled: true,
      channel: RuleExecutionChannel.Dnr,
      dnr: { id: 2000, action: { type: DnrRuleActionType.Block }, condition: { urlFilter: '/x' } },
    };
    /** 第二条历史撞号规则。 */
    const legacyConflictB: DnrRule = {
      id: 'legacy-b',
      name: 'Legacy B',
      enabled: true,
      channel: RuleExecutionChannel.Dnr,
      dnr: { id: 2000, action: { type: DnrRuleActionType.Block }, condition: { tabIds: [8] } },
    };
    /** 含上述规则的测试分组列表。 */
    const groups: RuleGroup[] = [
      {
        id: 'g-1',
        name: 'G1',
        enabled: true,
        updatedAt: '2026-08-12T00:00:00.000Z',
        rules: [existingDynamic, existingSession, legacyConflictA, legacyConflictB],
      },
    ];

    // 编辑自身且 ID 唯一（即使组内存在其他无关历史冲突）→ 原样返回原引用
    expect(ensureUniqueDnrRuleId(existingDynamic, groups)).toBe(existingDynamic);

    /** 新规则且 ID 全局唯一。 */
    const uniqueNew: DnrRule = {
      ...existingDynamic,
      id: 'rule-unique-new',
      dnr: { ...existingDynamic.dnr, id: 1002 },
    };
    expect(ensureUniqueDnrRuleId(uniqueNew, groups)).toBe(uniqueNew);

    /** 与 session #1001 跨池撞号的新 dynamic 规则。 */
    const crossTargetDup: DnrRule = {
      ...existingDynamic,
      id: 'rule-dup',
      dnr: { ...existingDynamic.dnr, id: 1001 },
    };
    /** 自动消重后的规则对象。 */
    const deduped = ensureUniqueDnrRuleId(crossTargetDup, groups);
    expect(deduped).not.toBe(crossTargetDup);
    expect([1000, 1001, 2000]).not.toContain(deduped.dnr.id);
    expect(deduped.dnr.id).toBeGreaterThanOrEqual(DNR_RULE_ID_OFFSET);

    // 编辑已参与历史冲突的规则本身也会自动消重
    expect([1000, 1001, 2000]).not.toContain(ensureUniqueDnrRuleId(legacyConflictA, groups).dnr.id);

    // 非法 ID（0 / 负数 / 小数 / NaN / 超出 int32 上限）均自动重分配
    for (const invalidId of [0, -5, 1.5, Number.NaN, DNR_MAX_INT32 + 1]) {
      /** 携带非法数字 ID 的规则。 */
      const invalidRule: DnrRule = {
        ...existingDynamic,
        id: `invalid-${String(invalidId)}`,
        dnr: { ...existingDynamic.dnr, id: invalidId },
      };
      /** 修复后的规则。 */
      const repaired = ensureUniqueDnrRuleId(invalidRule, groups);
      expect(Number.isInteger(repaired.dnr.id)).toBe(true);
      expect(repaired.dnr.id).toBeGreaterThanOrEqual(DNR_MIN_RULE_ID);
      expect(repaired.dnr.id).toBeLessThanOrEqual(DNR_MAX_INT32);
      expect([1000, 1001, 2000]).not.toContain(repaired.dnr.id);
    }
  });

  it('全部预设模板均可实例化为通过同步校验的原生 DNR 规则且无动态变量', () => {
    expect(RULE_TEMPLATES).toHaveLength(5);
    /** 累加分组用于确认连续实例化不会撞号。 */
    const groups: RuleGroup[] = [
      {
        id: 'g-tpl',
        name: 'Templates',
        enabled: true,
        updatedAt: '2026-08-12T00:00:00.000Z',
        rules: [],
      },
    ];
    /** 已分配的 DNR 数字 ID 集合。 */
    const assignedIds = new Set<number>();

    for (const template of RULE_TEMPLATES) {
      /** 实例化后的规则对象。 */
      const created = instantiateRuleTemplate(translate, template, groups);
      expect(isDnrRule(created)).toBe(true);
      expect(validateRuleDraft(created)).toBeNull();
      expect(JSON.stringify(created)).not.toContain('{{');
      if (isDnrRule(created)) {
        expect(assignedIds.has(created.dnr.id)).toBe(false);
        assignedIds.add(created.dnr.id);
      }
      groups[0]?.rules.push(created);
    }

    /** 强制 HTTPS 模板应使用原生 upgradeScheme 并包含 main_frame。 */
    const forceHttps = groups[0]?.rules.find((rule) => rule.name === 'template.forceHttps.name');
    expect(forceHttps && isDnrRule(forceHttps)).toBe(true);
    if (forceHttps && isDnrRule(forceHttps)) {
      expect(forceHttps.dnr.action.type).toBe(DnrRuleActionType.UpgradeScheme);
      expect(forceHttps.dnr.condition.excludedResourceTypes).toEqual([]);
    }
  });
});

describe('formatDnrRegistrationIssue', () => {
  it('按结构化错误码格式化 6 种异常并在无 code 时回退原始消息', () => {
    expect(
      formatDnrRegistrationIssue(translate, {
        action: DnrRuleActionType.Block,
        code: DnrRegistrationIssueCode.DuplicateRuleId,
        dnrId: 1000,
        target: DnrRuleTarget.Dynamic,
        message: 'dup #1000',
      }),
    ).toBe('dnrIssue.duplicateRuleId:{"target":"label.dnrRuleTarget.dynamic"}');
    expect(
      formatDnrRegistrationIssue(translate, {
        action: DnrRuleActionType.Block,
        code: DnrRegistrationIssueCode.UnsupportedChromeVersion,
        message: 'topDomains',
      }),
    ).toBe('dnrIssue.unsupportedChromeVersion:{"message":"topDomains"}');
    expect(
      formatDnrRegistrationIssue(translate, {
        action: DnrRuleActionType.Block,
        code: DnrRegistrationIssueCode.QuotaExceeded,
        message: 'limit',
      }),
    ).toBe('dnrIssue.quotaExceeded:{"message":"limit"}');
    expect(
      formatDnrRegistrationIssue(translate, {
        action: DnrRuleActionType.Block,
        code: DnrRegistrationIssueCode.InvalidRegex,
        message: 're2',
      }),
    ).toBe('dnrIssue.invalidRegex:{"message":"re2"}');
    expect(
      formatDnrRegistrationIssue(translate, {
        action: DnrRuleActionType.Block,
        code: DnrRegistrationIssueCode.RuleSetSyncFailed,
        target: DnrRuleTarget.Session,
        message: 'boom',
      }),
    ).toBe('dnrIssue.rulesetSyncFailed:{"target":"label.dnrRuleTarget.session","message":"boom"}');
    expect(
      formatDnrRegistrationIssue(translate, {
        action: DnrRuleActionType.Block,
        code: DnrRegistrationIssueCode.RegistrationRejected,
        message: 'rejected',
      }),
    ).toBe('dnrIssue.registrationRejected:{"message":"rejected"}');
    expect(
      formatDnrRegistrationIssue(translate, {
        action: DnrRuleActionType.Block,
        message: 'raw fallback',
      }),
    ).toBe('raw fallback');
  });

  it('剥离 Chrome 原始报错中的内部数字规则 ID 且保留配额数字', () => {
    expect(
      formatDnrRegistrationIssue(translate, {
        action: DnrRuleActionType.Block,
        code: DnrRegistrationIssueCode.InvalidRegex,
        dnrId: 1008,
        message: 'Rule with id 1008 specifies an incorrect value for the "regexFilter" key.',
      }),
    ).toBe(
      'dnrIssue.invalidRegex:{"message":"Rule specifies an incorrect value for the \\"regexFilter\\" key."}',
    );
    expect(
      formatDnrRegistrationIssue(translate, {
        action: DnrRuleActionType.Block,
        code: DnrRegistrationIssueCode.RegistrationRejected,
        message: 'Rules with ids 1001, 1002, and 1003 conflict with rule ID #1004.',
      }),
    ).toBe('dnrIssue.registrationRejected:{"message":"Rules conflict with rule."}');
    expect(
      formatDnrRegistrationIssue(translate, {
        action: DnrRuleActionType.Block,
        code: DnrRegistrationIssueCode.QuotaExceeded,
        message: 'Exceeded maximum number of dynamic rules (30000).',
      }),
    ).toBe('dnrIssue.quotaExceeded:{"message":"Exceeded maximum number of dynamic rules (30000)."}');
    expect(
      formatDnrRegistrationIssue(translate, {
        action: DnrRuleActionType.Block,
        message: 'Unexpected error on rule #1009',
      }),
    ).toBe('Unexpected error on rule');
  });
});
