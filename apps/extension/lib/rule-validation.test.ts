import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TFunction } from 'i18next';
import type {
  DnrNativeRule,
  DnrRule,
  PagePatchRequestCondition,
  PagePatchRule,
  RequestPagePatch,
  RequestPagePatchRule,
  RuleGroup,
} from '@req-freedom/shared';
import {
  DnrRuleActionType,
  MatchType,
  MockBodyType,
  MockResponseDelivery,
  MockResponseMode,
  PagePatchTarget,
  RuleActionType,
  RuleExecutionChannel,
  RuleScopeType,
} from '@req-freedom/shared';
import { normalizeRuleDraft } from '@req-freedom/core';
import {
  validateDnrRegexAsync,
  validateRule,
  validateRuleForSave,
  validateRulePattern,
} from './rule-validation';

/** 浏览器正则支持接口的可控返回值。 */
const regexSupport = vi.hoisted(() => vi.fn());
vi.mock('wxt/browser', () => ({
  browser: { declarativeNetRequest: { isRegexSupported: regexSupport } },
}));

/** 校验失败时直接返回稳定翻译键与参数的测试翻译函数。 */
const translate = ((key: string, params?: Record<string, unknown>) =>
  params ? `${key}:${JSON.stringify(params)}` : key) as TFunction;

/**
 * 创建测试用 v5 DNR 规则草稿。
 * @param dnrOverrides 需要覆盖的 `dnr` 字段
 * @param ruleOverrides 需要覆盖的顶层业务规则字段
 * @returns 完整的 `DnrRule`
 */
function dnrDraft(
  dnrOverrides: Partial<DnrNativeRule> = {},
  ruleOverrides: Partial<Omit<DnrRule, 'channel' | 'dnr'>> = {},
): DnrRule {
  return {
    id: 'dnr-1',
    name: '网络规则',
    enabled: true,
    channel: RuleExecutionChannel.Dnr,
    dnr: {
      id: 1000,
      action: { type: DnrRuleActionType.Block },
      condition: { urlFilter: '/api' },
      ...dnrOverrides,
    },
    ...ruleOverrides,
  };
}

/**
 * 创建测试用 v6 请求级页面补丁规则草稿。
 * @param conditionOverrides 需要覆盖的 `pagePatch.condition` 字段
 * @param pagePatchOverrides 需要覆盖的 `pagePatch` 字段
 * @param ruleOverrides 需要覆盖的顶层业务规则字段
 * @returns 完整的 `RequestPagePatchRule`
 */
function pageDraft(
  conditionOverrides: Partial<PagePatchRequestCondition> = {},
  pagePatchOverrides: Partial<Omit<RequestPagePatch, 'target' | 'condition'>> = {},
  ruleOverrides: Partial<Omit<RequestPagePatchRule, 'channel' | 'pagePatch'>> = {},
): RequestPagePatchRule {
  return {
    id: 'page-1',
    name: '页面规则',
    enabled: true,
    channel: RuleExecutionChannel.PagePatch,
    pagePatch: {
      target: PagePatchTarget.Request,
      condition: {
        matchType: MatchType.Contains,
        pattern: '/api',
        ...conditionOverrides,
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
      ...pagePatchOverrides,
    },
    ...ruleOverrides,
  };
}

/**
 * 构造包含给定规则列表的单分组数组。
 * @param rules 分组内的规则列表
 * @returns 单分组数组
 */
function wrapInGroup(rules: (DnrRule | PagePatchRule)[]): RuleGroup[] {
  return [
    {
      id: 'g-1',
      name: '默认分组',
      enabled: true,
      updatedAt: '2026-08-12T00:00:00.000Z',
      rules,
    },
  ];
}

beforeEach(() => {
  regexSupport.mockReset().mockResolvedValue({ isSupported: true });
});

describe('rule-validation 扩展端适配与浏览器 DNR 正则校验', () => {
  it('把页面补丁作用域错误码格式化为带 scopeNoun 插值的文案', () => {
    expect(
      validateRule(translate, pageDraft({ scope: { type: RuleScopeType.TabGroup, targets: [] } })),
    ).toEqual({
      field: 'pagePatch.condition.scope.targets',
      message:
        'ruleEditor.validation.scopeTargetRequired:{"scopeNoun":"ruleEditor.validation.scopeNoun.tabGroup"}',
    });
  });

  it.each(['syntaxError', 'memoryLimitExceeded'])(
    '阻止浏览器明确拒绝的 DNR 正则并锚定到 dnr.condition.regexFilter：%s',
    async (reason) => {
      regexSupport.mockResolvedValue({ isSupported: false, reason });
      /** 使用 RE2 不支持前瞻断言的 DNR 规则。 */
      const rule = dnrDraft({ condition: { regexFilter: '(?=api)' } });
      expect(await validateRuleForSave(translate, rule)).toEqual({
        field: 'dnr.condition.regexFilter',
        message: `ruleEditor.dnrRegex.${reason}`,
      });
    },
  );

  it('validateDnrRegexAsync 显式传 isCaseSensitive（默认 false）且只要存在 regexSubstitution 即传 requireCapturing=true', async () => {
    /** 即使 regexSubstitution 不含 \\1，Chrome 也要求 requireCapturing=true。 */
    const staticSubstitution: DnrNativeRule = {
      id: 1000,
      action: {
        type: DnrRuleActionType.Redirect,
        redirect: { regexSubstitution: 'https://other.example/static' },
      },
      condition: { regexFilter: '  ^https://example\\.com/api$  ' },
    };
    expect(await validateDnrRegexAsync(translate, staticSubstitution)).toBeNull();
    expect(regexSupport).toHaveBeenCalledWith({
      regex: '^https://example\\.com/api$',
      isCaseSensitive: false,
      requireCapturing: true,
    });

    /** 显式开启大小写敏感的规则。 */
    const caseSensitiveRule: DnrNativeRule = {
      id: 1001,
      action: { type: DnrRuleActionType.Block },
      condition: { regexFilter: '^https://Example\\.com/', isUrlFilterCaseSensitive: true },
    };
    expect(await validateDnrRegexAsync(translate, caseSensitiveRule)).toBeNull();
    expect(regexSupport).toHaveBeenLastCalledWith({
      regex: '^https://Example\\.com/',
      isCaseSensitive: true,
      requireCapturing: false,
    });
  });

  it('validateRuleForSave 强制校验全局 dnr.id 唯一性，仅拦截自身冲突、忽略其他历史重号规则', async () => {
    /** 历史数据中两条已互相撞号（#2000）的无关规则（分别位于 dynamic 与 session）。 */
    const unrelatedA = dnrDraft({ id: 2000 }, { id: 'old-a' });
    /** 另一条占用 #2000 的历史规则。 */
    const unrelatedB = dnrDraft({ id: 2000, condition: { tabIds: [7] } }, { id: 'old-b' });
    /** 已占用 #1005 的 session 规则。 */
    const occupiedSession = dnrDraft({ id: 1005, condition: { tabIds: [9] } }, { id: 'sess-1' });
    /** 当前分组集合。 */
    const allGroups = wrapInGroup([unrelatedA, unrelatedB, occupiedSession]);

    /** 与 session #1005 跨池撞号的待保存 dynamic 规则（应被全局唯一校验拦截）。 */
    const conflictingRule = dnrDraft({ id: 1005 }, { id: 'new-conflict' });
    expect(await validateRuleForSave(translate, conflictingRule, allGroups)).toEqual({
      field: 'dnr.id',
      message: 'ruleEditor.validation.dnrRuleIdDuplicate',
    });

    /** 使用独立 #1006 的待保存规则（不应被 old-a / old-b 的历史冲突阻断）。 */
    const independentRule = dnrDraft({ id: 1006 }, { id: 'new-ok' });
    expect(await validateRuleForSave(translate, independentRule, allGroups)).toBeNull();

    /** 编辑已存在的 occupiedSession 自身（保持 #1005 不变）应通过。 */
    expect(await validateRuleForSave(translate, occupiedSession, allGroups)).toBeNull();
  });

  it('同步校验失败、非正则与页面补丁均不调用 isRegexSupported', async () => {
    expect(
      (
        await validateRuleForSave(
          translate,
          dnrDraft({ condition: { urlFilter: '/a', regexFilter: '^https://a\\.test/' } }),
        )
      )?.message,
    ).toBe('ruleEditor.validation.dnrUrlFilterConflict');
    expect(
      (await validateRuleForSave(translate, dnrDraft({ condition: { regexFilter: '' } })))?.message,
    ).toBe('ruleEditor.validation.dnrUrlFilterEmpty');
    expect(await validateRuleForSave(translate, dnrDraft())).toBeNull();
    expect(
      await validateRuleForSave(
        translate,
        pageDraft({ matchType: MatchType.Regex, pattern: '(?=api)' }),
      ),
    ).toBeNull();
    expect(
      (await validateRuleForSave(translate, dnrDraft({ condition: { regexFilter: '/api/用户' } })))
        ?.message,
    ).toBe('ruleEditor.validation.patternAsciiOnly');
    expect(regexSupport).not.toHaveBeenCalled();

    // RE2 内联标志不被 JS RegExp 同步误杀，而是交由浏览器 isRegexSupported 裁决
    expect(
      await validateRuleForSave(
        translate,
        dnrDraft({ condition: { regexFilter: '(?i)^https://example\\.com/' } }),
      ),
    ).toBeNull();
    expect(regexSupport).toHaveBeenCalledWith({
      regex: '(?i)^https://example\\.com/',
      isCaseSensitive: false,
      requireCapturing: false,
    });
  });

  it('浏览器查询失败不当作明确拒绝，保留实际注册校验', async () => {
    regexSupport.mockRejectedValue(new Error('API unavailable'));
    expect(
      await validateRuleForSave(translate, dnrDraft({ condition: { regexFilter: 'api' } })),
    ).toBeNull();
  });

  it('validateRulePattern 仅针对页面补丁即时反馈匹配内容问题且不修改原草稿', async () => {
    /** 尚未填写名称与动作的页面补丁草稿。 */
    const incomplete = pageDraft(
      { matchType: MatchType.Equals, pattern: '/api' },
      { actions: [] },
      { name: '' },
    );
    expect(await validateRulePattern(translate, incomplete.pagePatch.condition)).toEqual({
      field: 'pagePatch.condition.pattern',
      message: 'ruleEditor.validation.patternUrlAbsolute',
    });
    expect(
      await validateRulePattern(translate, {
        ...incomplete.pagePatch.condition,
        pattern: '  https://example.com/api  ',
      }),
    ).toBeNull();
    expect(incomplete.pagePatch.condition.pattern).toBe('/api');
    expect(regexSupport).not.toHaveBeenCalled();

    /** 归一化后的合法 DNR 正则规则。 */
    const normalizedDnr = normalizeRuleDraft(
      dnrDraft({ condition: { regexFilter: '  ^https://a\\.test/  ' } }),
    );
    expect(await validateRuleForSave(translate, normalizedDnr)).toBeNull();
    expect(regexSupport).toHaveBeenCalledTimes(1);
  });
});
