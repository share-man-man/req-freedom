import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TFunction } from 'i18next';
import type { Rule } from '@req-freedom/shared';
import {
  ALL_URLS_PATTERN,
  MatchType,
  MockResponseMode,
  RuleActionType,
  RuleExecutionChannel,
  RuleScopeType,
} from '@req-freedom/shared';
import { normalizeRuleDraft } from '@req-freedom/core';
import { validateRule, validateRuleForSave, validateRulePattern } from './rule-validation';

/** 浏览器正则支持接口的可控返回值。 */
const regexSupport = vi.hoisted(() => vi.fn());
vi.mock('wxt/browser', () => ({ browser: { declarativeNetRequest: { isRegexSupported: regexSupport } } }));

/** 校验失败时直接返回稳定翻译键与参数的测试翻译函数。 */
const translate = ((key: string, params?: Record<string, unknown>) =>
  params ? `${key}:${JSON.stringify(params)}` : key) as TFunction;

/**
 * 创建测试用规则草稿。
 * @param overrides 需要覆盖的规则字段
 * @returns 完整规则草稿
 */
function draft(overrides: Partial<Rule> = {}): Rule {
  return {
    id: 'rule-1',
    name: '规则名称',
    enabled: true,
    channel: RuleExecutionChannel.Dnr,
    matchType: MatchType.Wildcard,
    pattern: ALL_URLS_PATTERN,
    methods: [],
    actions: [{ type: RuleActionType.Block }],
    ...overrides,
  };
}

beforeEach(() => {
  regexSupport.mockReset().mockResolvedValue({ isSupported: true });
});

describe('rule-validation 扩展端适配与浏览器 DNR 正则校验', () => {
  it('把核心层作用域错误码格式化为带 scopeNoun 插值的文案', () => {
    expect(
      validateRule(translate, draft({ scope: { type: RuleScopeType.TabGroup, targets: [] } })),
    ).toEqual({
      field: 'scope',
      message:
        'ruleEditor.validation.scopeTargetRequired:{"scopeNoun":"ruleEditor.validation.scopeNoun.tabGroup"}',
    });
  });

  it.each(['syntaxError', 'memoryLimitExceeded'])('阻止浏览器明确拒绝的正则：%s', async (reason) => {
    regexSupport.mockResolvedValue({ isSupported: false, reason });
    expect(
      await validateRuleForSave(
        translate,
        draft({ channel: RuleExecutionChannel.Dnr, matchType: MatchType.Regex, pattern: '(?=api)' }),
      ),
    ).toEqual({ field: 'pattern', message: `ruleEditor.dnrRegex.${reason}` });
  });

  it('提交时使用 trim 后的正则及捕获组参数重新询问浏览器', async () => {
    /** 带捕获组重定向的待保存规则。 */
    const rule = normalizeRuleDraft(
      draft({
        channel: RuleExecutionChannel.Dnr,
        matchType: MatchType.Regex,
        pattern: '  ^https://example.com/(.*)$  ',
        actions: [{ type: RuleActionType.Redirect, redirectUrl: 'https://other.example/\\1' }],
      }),
    );
    expect(await validateRuleForSave(translate, rule)).toBeNull();
    expect(regexSupport).toHaveBeenCalledWith({
      regex: '^https://example.com/(.*)$',
      isCaseSensitive: false,
      requireCapturing: true,
    });
    regexSupport.mockResolvedValue({ isSupported: false, reason: 'syntaxError' });
    expect((await validateRuleForSave(translate, rule))?.field).toBe('pattern');
    expect(regexSupport).toHaveBeenCalledTimes(2);
  });

  it('同步校验失败、非正则与页面补丁均不调用 DNR 校验', async () => {
    expect(
      (
        await validateRuleForSave(
          translate,
          draft({ channel: RuleExecutionChannel.Dnr, matchType: MatchType.Regex, pattern: '[' }),
        )
      )?.message,
    ).toBe('ruleEditor.validation.patternRegexInvalid');
    expect(await validateRuleForSave(translate, draft({ channel: RuleExecutionChannel.Dnr }))).toBeNull();
    expect(
      await validateRuleForSave(
        translate,
        draft({
          channel: RuleExecutionChannel.PagePatch,
          matchType: MatchType.Regex,
          pattern: '(?=api)',
          actions: [
            { type: RuleActionType.MockResponse, mode: MockResponseMode.Static, statusCode: 200, body: '{}' },
          ],
        }),
      ),
    ).toBeNull();
    expect(
      (
        await validateRuleForSave(
          translate,
          draft({ channel: RuleExecutionChannel.Dnr, matchType: MatchType.Regex, pattern: '/api/用户' }),
        )
      )?.message,
    ).toBe('ruleEditor.validation.patternAsciiOnly');
    expect(regexSupport).not.toHaveBeenCalled();
  });

  it('浏览器查询失败不当作明确拒绝，保留实际注册校验', async () => {
    regexSupport.mockRejectedValue(new Error('API unavailable'));
    expect(
      await validateRuleForSave(
        translate,
        draft({ channel: RuleExecutionChannel.Dnr, matchType: MatchType.Regex, pattern: 'api' }),
      ),
    ).toBeNull();
  });

  it('批量校验保留每条规则的错误，不受异步完成顺序影响', async () => {
    regexSupport.mockImplementation(async ({ regex }: { regex: string }) => ({
      isSupported: regex !== '(?=api)',
      reason: 'syntaxError',
    }));
    /** 批量导入中的三个候选规则。 */
    const rules = [
      draft({ channel: RuleExecutionChannel.Dnr, matchType: MatchType.Regex, pattern: '(?=api)' }),
      draft({ matchType: MatchType.Equals, pattern: '/api' }),
      draft({ channel: RuleExecutionChannel.Dnr, matchType: MatchType.Regex, pattern: 'api' }),
    ];
    expect(await Promise.all(rules.map((rule) => validateRuleForSave(translate, rule)))).toEqual([
      { field: 'pattern', message: 'ruleEditor.dnrRegex.syntaxError' },
      { field: 'pattern', message: 'ruleEditor.validation.patternUrlAbsolute' },
      null,
    ]);
  });

  it('validateRulePattern 独立反馈匹配内容问题并与最终提交一致', async () => {
    /** 尚未选择动作和填写名称的新增草稿。 */
    const incomplete = draft({ name: '', actions: [], matchType: MatchType.Equals, pattern: '/api' });
    expect(await validateRulePattern(translate, incomplete)).toEqual({
      field: 'pattern',
      message: 'ruleEditor.validation.patternUrlAbsolute',
    });
    expect(await validateRulePattern(translate, { ...incomplete, pattern: '  https://example.com/api  ' })).toBeNull();
    expect(incomplete.pattern).toBe('/api');

    regexSupport.mockResolvedValue({ isSupported: false, reason: 'syntaxError' });
    /** JavaScript 合法但被网络层拒绝的正则草稿。 */
    const dnrRegexRule = draft({
      channel: RuleExecutionChannel.Dnr,
      matchType: MatchType.Regex,
      pattern: '  (?=api)  ',
    });
    expect(await validateRulePattern(translate, dnrRegexRule)).toEqual(
      await validateRuleForSave(translate, normalizeRuleDraft(dnrRegexRule)),
    );
    expect(regexSupport).toHaveBeenCalledWith({
      regex: '(?=api)',
      isCaseSensitive: false,
      requireCapturing: false,
    });
  });
});
