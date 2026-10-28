import { beforeEach, describe, expect, it, vi } from 'vitest';
import { filterRulesByBody, filterRulesByScope, findMatchedRules, isAllUrlsRule } from '@req-freedom/core';
import { toDnrCondition } from './dnr';
import { createConfigurationExport, parseConfigurationExport } from './config-transfer';
import type { TFunction } from 'i18next';
import type { Rule } from '@req-freedom/shared';
import {
  ALL_URLS_PATTERN,
  BodyMatchType,
  HeaderOperation,
  HeaderTarget,
  HttpMethod,
  InsertScriptCodeType,
  InsertScriptTiming,
  MockResponseMode,
  RequestBodyMode,
  RequestBodySourceMode,
  RuleScopeType,
  MatchType,
  RuleActionType,
  RuleExecutionChannel,
} from '@req-freedom/shared';
import { normalizeRuleDraft, validateRule, validateRuleForSave, validateRulePattern } from '@/entrypoints/options/RuleEditor';

/** 浏览器正则支持接口的可控返回值。 */
const regexSupport = vi.hoisted(() => vi.fn());
vi.mock('wxt/browser', () => ({ browser: { declarativeNetRequest: { isRegexSupported: regexSupport } } }));

beforeEach(() => {
  regexSupport.mockReset().mockResolvedValue({ isSupported: true });
});

describe('normalizeRuleDraft', () => {
  it('保存前自动移除匹配内容首尾的空白', () => {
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
});

/** 校验失败时直接返回稳定的翻译键。 */
const translate = ((key: string) => key) as TFunction;

/**
 * 创建用于归一化与全部 URL 匹配验证的规则。
 * @param overrides 需要覆盖的规则字段
 * @returns 完整规则草稿
 */
function draft(overrides: Partial<Rule> = {}): Rule {
  return {
    id: 'global-rule', name: '  规则名称  ', enabled: true,
    channel: RuleExecutionChannel.PagePatch, matchType: MatchType.Wildcard,
    pattern: ALL_URLS_PATTERN, methods: [], actions: [{ type: RuleActionType.Block }],
    ...overrides,
  };
}

describe('保存时的空白处理', () => {
  it('清理名称与地址，保留所有载荷值且不修改原草稿', () => {
    /** 带有首尾空白的各类动作配置。 */
    const rule = draft({ actions: [
      { type: RuleActionType.Redirect, redirectUrl: '  https://example.com/path  ' },
      { type: RuleActionType.InjectParams, params: { ' token ': '  value  ' } },
      { type: RuleActionType.ModifyHeaders, headers: [{ target: HeaderTarget.Request, operation: HeaderOperation.Set, header: ' X-Test ', value: '  header value  ' }] },
      { type: RuleActionType.MockResponse, mode: MockResponseMode.Dynamic, statusCode: 200, responseHeaders: { ' X-Mock ': '  mock value  ' }, body: '  body \n', functionCode: '  function mock() {}\n', sseEvents: [{ data: '  data  ', id: ' id ', event: ' event ' }] },
      { type: RuleActionType.ModifyRequestBody, mode: RequestBodyMode.Replace, sourceMode: RequestBodySourceMode.Dynamic, content: '  content \n', functionCode: '  function body() {}\n' },
      { type: RuleActionType.InsertScript, codeType: InsertScriptCodeType.JavaScript, timing: InsertScriptTiming.DocumentStart, code: '  console.log(1);\n' },
    ] });
    /** 用于确认归一化没有修改嵌套对象的原始副本。 */
    const original = structuredClone(rule);
    /** 保存前归一化结果。 */
    const normalized = normalizeRuleDraft(rule);
    expect(normalized.name).toBe('规则名称');
    expect(normalized.actions).toEqual([
      { ...rule.actions[0], redirectUrl: 'https://example.com/path' },
      { ...rule.actions[1], params: { token: '  value  ' } },
      { ...rule.actions[2], headers: [{ target: HeaderTarget.Request, operation: HeaderOperation.Set, header: 'X-Test', value: '  header value  ' }] },
      { ...rule.actions[3], responseHeaders: { 'X-Mock': '  mock value  ' } },
      rule.actions[4], rule.actions[5],
    ]);
    expect(rule).toEqual(original);
  });

  it.each([BodyMatchType.Contains, BodyMatchType.Regex, BodyMatchType.GraphQlOperation])('按请求体条件 %s 决定是否 trim', (type) => {
    /** 包含有意义空白的请求体条件。 */
    const rule = draft({ bodyMatch: { type, value: '  GetUsers  ' } });
    expect(normalizeRuleDraft(rule).bodyMatch?.value).toBe(type === BodyMatchType.GraphQlOperation ? 'GetUsers' : '  GetUsers  ');
  });

  it('空白名称与目标地址清理后仍触发必填校验', () => {
    expect(validateRule(translate, normalizeRuleDraft(draft({ name: '  ' })))?.field).toBe('name');
    expect(validateRule(translate, normalizeRuleDraft(draft({ actions: [{ type: RuleActionType.Redirect, redirectUrl: '  ' }] })))?.field).toBe('action:redirect');
  });
});


describe('全部 URL', () => {
  it('两条通道均匹配不同 URL 和方法，且没有高级条件限制', () => {
    /** 没有附加条件的全部 URL 规则。 */
    const rule = normalizeRuleDraft(draft());
    expect(isAllUrlsRule(rule)).toBe(true);
    expect(toDnrCondition(rule)).toEqual({ urlFilter: ALL_URLS_PATTERN });
    expect(findMatchedRules('https://one.example/a', 'GET', [rule])).toEqual([rule]);
    expect(findMatchedRules('https://two.example/b', 'POST', [rule])).toEqual([rule]);
    expect(filterRulesByBody([rule], '')).toEqual([rule]);
    expect(filterRulesByScope([rule], { tabId: 99 })).toEqual([rule]);
  });

  it('带方法、请求体或作用域时仍识别为全部 URL', () => {
    expect(isAllUrlsRule(draft({ methods: [HttpMethod.Post] }))).toBe(true);
    expect(isAllUrlsRule(draft({ bodyMatch: { type: BodyMatchType.Contains, value: 'x' } }))).toBe(true);
    expect(isAllUrlsRule(draft({ scope: { type: RuleScopeType.Tab, targets: [{ id: 1, label: 'tab' }] } }))).toBe(true);
    expect(isAllUrlsRule(draft({ matchType: MatchType.Contains }))).toBe(false);
  });

  it('保存和导入导出保留方法及高级条件，并继续限制实际命中', () => {
    /** 同时限定方法、请求体和标签页的全部 URL 规则。 */
    const rule = normalizeRuleDraft(draft({
      methods: [HttpMethod.Post],
      bodyMatch: { type: BodyMatchType.Contains, value: 'needle' },
      scope: { type: RuleScopeType.Tab, targets: [{ id: 7, label: 'test tab' }] },
      actions: [{ type: RuleActionType.MockResponse, mode: MockResponseMode.Static, statusCode: 200, body: 'ok' }],
    }));
    expect(isAllUrlsRule(rule)).toBe(true);
    expect(validateRule(translate, rule)).toBeNull();
    expect(toDnrCondition(rule)).toEqual({ urlFilter: ALL_URLS_PATTERN, requestMethods: ['post'] });
    expect(findMatchedRules('https://one.example/a', 'POST', [rule])).toEqual([rule]);
    expect(findMatchedRules('https://two.example/b', 'POST', [rule])).toEqual([rule]);
    expect(findMatchedRules('https://one.example/a', 'GET', [rule])).toEqual([]);
    expect(filterRulesByBody([rule], 'needle')).toEqual([rule]);
    expect(filterRulesByBody([rule], 'other')).toEqual([]);
    expect(filterRulesByScope([rule], { tabId: 7 })).toEqual([rule]);
    expect(filterRulesByScope([rule], { tabId: 8 })).toEqual([]);
    /** 需保留全部条件的序列化配置。 */
    const exported = createConfigurationExport([{ id: 'group', name: 'group', enabled: true, updatedAt: '2026-10-28T00:00:00Z', rules: [rule] }], true);
    expect(parseConfigurationExport(translate, JSON.stringify(exported)).groups[0].rules[0]).toEqual(rule);
  });

  it('全部 URL 改请求体能保存和导入导出，受限规则继续拒绝 GET / HEAD', () => {
    /** 全部 URL 请求体改写规则。 */
    const rule = normalizeRuleDraft(draft({ scope: { type: RuleScopeType.Tab, targets: [{ id: 7, label: 'test tab' }] }, actions: [{ type: RuleActionType.ModifyRequestBody, sourceMode: RequestBodySourceMode.Static, mode: RequestBodyMode.Replace, content: '  body  ' }] }));
    expect(validateRule(translate, rule)).toBeNull();
    /** 使用现有版本格式导出的配置。 */
    const exported = createConfigurationExport([{ id: 'group', name: 'group', enabled: true, updatedAt: '2026-10-28T00:00:00Z', rules: [rule] }], true);
    expect(parseConfigurationExport(translate, JSON.stringify(exported)).groups[0].rules[0]).toEqual(rule);
    expect(validateRule(translate, { ...rule, pattern: '/api' })?.field).toBe('methods');
    expect(validateRule(translate, { ...rule, methods: [HttpMethod.Get] })?.field).toBe('methods');
    exported.groups[0].rules[0].pattern = '/api';
    expect(() => parseConfigurationExport(translate, JSON.stringify(exported))).toThrow('configTransfer.getHeadCannotModifyBody');
  });
});


describe('按匹配方式提交校验', () => {
  it.each(['/api/users', 'example.com/api', '//example.com/api', 'https:example.com', 'https:///example.com', 'ftp://example.com/a', 'https://', 'https://example.com:99999/a', 'https://example.com/a b', 'https://example.com/a\nb'])('完全相等拒绝不完整或非法 URL：%s', (pattern) => {
    expect(validateRule(translate, normalizeRuleDraft(draft({ matchType: MatchType.Equals, pattern })))).toEqual({ field: 'pattern', message: 'ruleEditor.validation.patternUrlAbsolute' });
  });

  it.each(['https://example.com/api?q=a%20b#top', 'http://127.0.0.1:4317/api', 'https://[::1]:8080/', 'HTTPS://example.com/', '  https://example.com/api  '])('完全相等接受完整 URL：%s', (pattern) => {
    expect(validateRule(translate, normalizeRuleDraft(draft({ matchType: MatchType.Equals, pattern })))).toBeNull();
  });

  it.each([MatchType.Contains, MatchType.Wildcard])('完整 URL 校验不影响 %s 的路径片段', (matchType) => {
    expect(validateRule(translate, draft({ matchType, pattern: '/api/*' }))).toBeNull();
  });

  it.each(['syntaxError', 'memoryLimitExceeded'])('阻止浏览器明确拒绝的正则：%s', async (reason) => {
    regexSupport.mockResolvedValue({ isSupported: false, reason });
    expect(await validateRuleForSave(translate, draft({ channel: RuleExecutionChannel.Dnr, matchType: MatchType.Regex, pattern: '(?=api)' }))).toEqual({ field: 'pattern', message: `ruleEditor.dnrRegex.${reason}` });
  });

  it('提交时使用 trim 后的正则及捕获组参数重新询问浏览器', async () => {
    /** 带捕获组重定向的待保存规则。 */
    const rule = normalizeRuleDraft(draft({ channel: RuleExecutionChannel.Dnr, matchType: MatchType.Regex, pattern: '  ^https://example.com/(.*)$  ', actions: [{ type: RuleActionType.Redirect, redirectUrl: 'https://other.example/\\1' }] }));
    expect(await validateRuleForSave(translate, rule)).toBeNull();
    expect(regexSupport).toHaveBeenCalledWith({ regex: '^https://example.com/(.*)$', isCaseSensitive: false, requireCapturing: true });
    regexSupport.mockResolvedValue({ isSupported: false, reason: 'syntaxError' });
    expect((await validateRuleForSave(translate, rule))?.field).toBe('pattern');
    expect(regexSupport).toHaveBeenCalledTimes(2);
  });

  it('同步校验失败、非正则与页面补丁均不调用 DNR 校验', async () => {
    expect((await validateRuleForSave(translate, draft({ channel: RuleExecutionChannel.Dnr, matchType: MatchType.Regex, pattern: '[' })))?.message).toBe('ruleEditor.validation.patternRegexInvalid');
    expect(await validateRuleForSave(translate, draft({ channel: RuleExecutionChannel.Dnr }))).toBeNull();
    expect(await validateRuleForSave(translate, draft({ matchType: MatchType.Regex, pattern: '(?=api)' }))).toBeNull();
    expect(regexSupport).not.toHaveBeenCalled();
  });

  it('浏览器查询失败不当作明确拒绝，保留实际注册校验', async () => {
    regexSupport.mockRejectedValue(new Error('API unavailable'));
    expect(await validateRuleForSave(translate, draft({ channel: RuleExecutionChannel.Dnr, matchType: MatchType.Regex, pattern: 'api' }))).toBeNull();
  });

  it('批量校验保留每条规则的错误，不受异步完成顺序影响', async () => {
    regexSupport.mockImplementation(async ({ regex }: { regex: string }) => ({ isSupported: regex !== '(?=api)', reason: 'syntaxError' }));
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
});


describe('匹配内容输入校验', () => {
  it('单独反馈匹配内容问题，不被尚未填写的规则名称或动作遮挡', async () => {
    /** 尚未选择动作和填写名称的新增草稿。 */
    const rule = draft({ name: '', actions: [], matchType: MatchType.Equals, pattern: '/api' });
    expect(await validateRulePattern(translate, rule)).toEqual({ field: 'pattern', message: 'ruleEditor.validation.patternUrlAbsolute' });
    expect(await validateRulePattern(translate, { ...rule, pattern: 'https://example.com/api' })).toBeNull();
  });

  it('按提交时的 trim 结果检查，但不改变用户正在输入的文本', async () => {
    /** 含首尾空白的编辑中内容。 */
    const rule = draft({ matchType: MatchType.Equals, pattern: '  https://example.com/api  ' });
    expect(await validateRulePattern(translate, rule)).toBeNull();
    expect(rule.pattern).toBe('  https://example.com/api  ');
    expect((await validateRulePattern(translate, { ...rule, pattern: '  ' }))?.message).toBe('ruleEditor.validation.patternRequired');
  });

  it('切换匹配方式后，同一内容立即采用新方式的校验语义', async () => {
    /** 可以作为包含条件、但不是完整 URL 的路径片段。 */
    const rule = draft({ matchType: MatchType.Equals, pattern: '/api/users' });
    expect((await validateRulePattern(translate, rule))?.field).toBe('pattern');
    expect(await validateRulePattern(translate, { ...rule, matchType: MatchType.Contains })).toBeNull();
    expect(await validateRulePattern(translate, { ...rule, matchType: MatchType.Wildcard })).toBeNull();
  });

  it('输入提示与最终提交返回相同的浏览器正则错误', async () => {
    regexSupport.mockResolvedValue({ isSupported: false, reason: 'syntaxError' });
    /** JavaScript 合法但被网络层拒绝的正则草稿。 */
    const rule = draft({ channel: RuleExecutionChannel.Dnr, matchType: MatchType.Regex, pattern: '  (?=api)  ' });
    expect(await validateRulePattern(translate, rule)).toEqual(await validateRuleForSave(translate, normalizeRuleDraft(rule)));
    expect(regexSupport).toHaveBeenCalledWith({ regex: '(?=api)', isCaseSensitive: false, requireCapturing: false });
  });
});
