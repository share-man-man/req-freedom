import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { filterRulesByBody, filterRulesByScope, findMatchedRules, isAllUrlsRule } from '@req-freedom/core';
import { toDnrCondition } from './dnr';
import { createConfigurationExport, parseConfigurationExport } from './config-transfer';
import type { TFunction } from 'i18next';
import type { Rule, RuleAction } from '@req-freedom/shared';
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
import { ActionWorkbench, createActionValues, normalizeRuleDraft, validateRule, validateRuleForSave, validateRulePattern } from '@/entrypoints/options/RuleEditor';

/** 浏览器正则支持接口的可控返回值。 */
const regexSupport = vi.hoisted(() => vi.fn());
vi.mock('wxt/browser', () => ({ browser: { declarativeNetRequest: { isRegexSupported: regexSupport } } }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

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
      { type: RuleActionType.ModifyRequest, headers: [{ operation: HeaderOperation.Set, header: ' X-Page ', value: '  page value  ' }], body: { mode: RequestBodyMode.Replace, sourceMode: RequestBodySourceMode.Dynamic, content: '  content \n', functionCode: '  function body() {}\n' } },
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
      { ...rule.actions[4], headers: [{ operation: HeaderOperation.Set, header: 'X-Page', value: '  page value  ' }] },
      rule.actions[5],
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

  it('全部 URL 请求改写能保存和导入导出，仅改请求体时受限规则继续拒绝 GET / HEAD，仅改请求头允许 GET', () => {
    /** 全部 URL 请求体改写规则。 */
    const rule = normalizeRuleDraft(draft({ scope: { type: RuleScopeType.Tab, targets: [{ id: 7, label: 'test tab' }] }, actions: [{ type: RuleActionType.ModifyRequest, body: { sourceMode: RequestBodySourceMode.Static, mode: RequestBodyMode.Replace, content: '  body  ' } }] }));
    expect(validateRule(translate, rule)).toBeNull();
    /** 使用现有版本格式导出的配置。 */
    const exported = createConfigurationExport([{ id: 'group', name: 'group', enabled: true, updatedAt: '2026-10-28T00:00:00Z', rules: [rule] }], true);
    expect(parseConfigurationExport(translate, JSON.stringify(exported)).groups[0].rules[0]).toEqual(rule);
    expect(validateRule(translate, { ...rule, pattern: '/api' })?.field).toBe('methods');
    expect(validateRule(translate, { ...rule, methods: [HttpMethod.Get] })?.field).toBe('methods');
    exported.groups[0].rules[0].pattern = '/api';
    expect(() => parseConfigurationExport(translate, JSON.stringify(exported))).toThrow('configTransfer.getHeadCannotModifyBody');

    /** 仅改请求头的规则允许配合 GET 方法保存。 */
    const headerOnlyRule = normalizeRuleDraft(draft({
      matchType: MatchType.Contains,
      pattern: '/api/items',
      methods: [HttpMethod.Get],
      actions: [{ type: RuleActionType.ModifyRequest, headers: [{ operation: HeaderOperation.Set, header: 'X-Debug', value: '1' }] }],
    }));
    expect(validateRule(translate, headerOnlyRule)).toBeNull();
    /** 既无请求头又无请求体的请求改写应被校验拦截。 */
    expect(validateRule(translate, draft({ actions: [{ type: RuleActionType.ModifyRequest }] }))?.message).toBe('ruleEditor.validation.modifyRequestEmpty');
    /** 请求头名称为空时应被校验拦截。 */
    expect(validateRule(translate, draft({ actions: [{ type: RuleActionType.ModifyRequest, headers: [{ operation: HeaderOperation.Set, header: '  ', value: '1' }] }] }))?.message).toBe('ruleEditor.validation.requestHeaderNameRequired');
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

/**
 * 渲染动作工作台静态 HTML，用于断言单选/多选行交互结构与未勾选预览禁用态。
 * @param selectedTypes 当前已勾选的动作类型列表
 * @param actionValues 全部动作的表单值表
 * @param channelTab 当前展示的通道页签
 * @param focusedType 当前聚焦查看的动作类型（允许指向未勾选动作）
 * @returns 静态 HTML 字符串
 */
function renderActionWorkbenchMarkup(
  selectedTypes: readonly RuleActionType[],
  actionValues: Readonly<Record<RuleActionType, RuleAction>>,
  channelTab: RuleExecutionChannel,
  focusedType: RuleActionType | null,
): string {
  return renderToStaticMarkup(createElement(ActionWorkbench, {
    selectedTypes,
    actionValues,
    focusedType,
    channelTab,
    onChannelTab: vi.fn(),
    onToggle: vi.fn(),
    onFocus: vi.fn(),
    onChange: vi.fn(),
    onRemove: vi.fn(),
    registerField: () => () => undefined,
  }));
}

/**
 * 按动作类型提取选择控件的 id，便于校验其是否与 label 绑定。
 * @param html 工作台渲染出的 HTML
 * @param actionType 目标动作类型
 * @returns 对应 input 元素的 id
 */
function extractActionControlId(html: string, actionType: RuleActionType): string {
  /** 匹配动作选择控件 id 的正则。 */
  const matched = html.match(new RegExp(`id="([^"]*action-choice-[^"]*-${actionType})"`));
  expect(matched?.[1]).toBeTruthy();
  return matched![1];
}

describe('动作工作台范式化状态与统一交互结构', () => {
  it('页面内补丁的单选与多选均不通过 label 联动表单控件，多选行不渲染删除图标', () => {
    /** 已勾选 Mock 响应的初始动作列表。 */
    const actions: RuleAction[] = [{ type: RuleActionType.MockResponse, mode: MockResponseMode.Static, statusCode: 200, body: '{}' }];
    /** 由规则动作初始化的全量动作表单值表。 */
    const actionValues = createActionValues(actions);
    /** 聚焦到已勾选 Mock 响应时的静态 HTML。 */
    const selectedHtml = renderActionWorkbenchMarkup(
      [RuleActionType.MockResponse],
      actionValues,
      RuleExecutionChannel.PagePatch,
      RuleActionType.MockResponse,
    );
    /** Mock 响应多选框 id。 */
    const mockId = extractActionControlId(selectedHtml, RuleActionType.MockResponse);
    /** 网络限速多选框 id。 */
    const delayId = extractActionControlId(selectedHtml, RuleActionType.Delay);
    /** 请求改写多选框 id。 */
    const modifyRequestId = extractActionControlId(selectedHtml, RuleActionType.ModifyRequest);
    /** 脚本注入单选框 id。 */
    const insertScriptId = extractActionControlId(selectedHtml, RuleActionType.InsertScript);

    // 关键步骤：单选与多选统一取消 <label for="..."> 联动，改由按钮切换查看项并保留 aria-labelledby。
    for (const controlId of [mockId, delayId, modifyRequestId, insertScriptId]) {
      expect(selectedHtml).not.toContain(`for="${controlId}"`);
      expect(selectedHtml).toContain(`aria-labelledby="${controlId}-label"`);
      expect(selectedHtml).toContain(`<button type="button" id="${controlId}-label"`);
    }
    // 已勾选的多选动作直接通过多选框取消，不再渲染删除图标。
    expect(selectedHtml).not.toContain('ruleEditor.deleteActionSr');
    // 聚焦到已勾选动作时，右侧表单处于可编辑状态。
    expect(selectedHtml).toContain('<fieldset class="min-w-0 border-0 p-0">');
    expect(selectedHtml).not.toContain('<fieldset disabled=""');
  });

  it('切换到未勾选的多选或单选项时，不勾选控件、右侧置灰禁用并直接展示 actionValues 中的值', () => {
    /** 含自定义 Mock 状态码的全量表单值表（当前仅勾选网络层的拦截请求）。 */
    const actionValues = createActionValues([
      { type: RuleActionType.Block },
      { type: RuleActionType.MockResponse, mode: MockResponseMode.Static, statusCode: 503, body: '{"cached":true}' },
    ]);
    /** 聚焦到未勾选单选项（重定向）时的静态 HTML。 */
    const redirectPreviewHtml = renderActionWorkbenchMarkup(
      [RuleActionType.Block],
      actionValues,
      RuleExecutionChannel.Dnr,
      RuleActionType.Redirect,
    );
    /** 拦截请求单选框 id。 */
    const blockId = extractActionControlId(redirectPreviewHtml, RuleActionType.Block);
    /** 重定向单选框 id。 */
    const redirectId = extractActionControlId(redirectPreviewHtml, RuleActionType.Redirect);
    /** 改写 Header 多选框 id。 */
    const headersId = extractActionControlId(redirectPreviewHtml, RuleActionType.ModifyHeaders);

    for (const controlId of [blockId, redirectId, headersId]) {
      expect(redirectPreviewHtml).not.toContain(`for="${controlId}"`);
      expect(redirectPreviewHtml).toContain(`aria-labelledby="${controlId}-label"`);
      expect(redirectPreviewHtml).toContain(`<button type="button" id="${controlId}-label"`);
    }
    // 已选单选动作（拦截请求）保留删除图标，便于在无法取消单选框时清除。
    expect(redirectPreviewHtml).toContain('ruleEditor.deleteActionSr');
    expect(redirectPreviewHtml).toContain('<fieldset disabled="" inert=""');
    expect(redirectPreviewHtml).toContain('value="https://example.com/target"');

    /** 切回页面内补丁并预览先前修改过的 Mock 响应时的静态 HTML。 */
    const cachedMockPreviewHtml = renderActionWorkbenchMarkup(
      [RuleActionType.Block],
      actionValues,
      RuleExecutionChannel.PagePatch,
      RuleActionType.MockResponse,
    );
    expect(cachedMockPreviewHtml).toContain('<fieldset disabled="" inert=""');
    expect(cachedMockPreviewHtml).toContain('value="503"');
    expect(cachedMockPreviewHtml).toContain('cursor-not-allowed opacity-50');
  });

  it('返回 Mock 展示响应头编辑区，请求改写展示请求头区与受保护头警告', () => {
    /** 同时含请求改写（带受保护请求头）和返回 Mock（带自定义响应头）的表单值表。 */
    const actionValues = createActionValues([
      {
        type: RuleActionType.ModifyRequest,
        headers: [
          { operation: HeaderOperation.Set, header: 'X-Custom', value: '1' },
          { operation: HeaderOperation.Set, header: 'Cookie', value: 'sid=1' },
        ],
      },
      {
        type: RuleActionType.MockResponse,
        mode: MockResponseMode.Static,
        statusCode: 200,
        responseHeaders: { 'X-Mock-Header': 'ok' },
        body: '{}',
      },
    ]);
    /** 聚焦到请求改写时的静态 HTML。 */
    const requestHtml = renderActionWorkbenchMarkup(
      [RuleActionType.ModifyRequest],
      actionValues,
      RuleExecutionChannel.PagePatch,
      RuleActionType.ModifyRequest,
    );
    expect(requestHtml).toContain('ruleEditor.modifyRequestActionEditor.headersSectionLabel');
    expect(requestHtml).toContain('ruleEditor.modifyRequestActionEditor.bodySectionLabel');
    expect(requestHtml).toContain('value="X-Custom"');
    expect(requestHtml).toContain('ruleEditor.modifyRequestActionEditor.forbiddenHeaderWarning');

    /** 聚焦到返回 Mock（已有响应头默认展开）时的静态 HTML。 */
    const mockHtml = renderActionWorkbenchMarkup(
      [RuleActionType.MockResponse],
      actionValues,
      RuleExecutionChannel.PagePatch,
      RuleActionType.MockResponse,
    );
    expect(mockHtml).toContain('ruleEditor.mockActionEditor.responseHeadersLabel');
    expect(mockHtml).toContain('value="X-Mock-Header"');
  });
});
