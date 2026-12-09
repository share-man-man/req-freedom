import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  createActionValues,
  isAllUrlsRule,
  matchDnrCondition,
  normalizeDnrRuleDraft,
  normalizeRuleDraft,
} from '@req-freedom/core';
import type {
  DnrRule,
  DocumentPagePatchRule,
  PagePatchAction,
  PagePatchActionType,
  PagePatchRule,
  RequestPagePatchRule,
  RuleGroup,
} from '@req-freedom/shared';
import {
  ALL_URLS_PATTERN,
  BodyMatchType,
  DNR_ALLOW_ALL_REQUESTS_RESOURCE_TYPES,
  DNR_MAX_INT32,
  DNR_TAB_ID_NONE,
  DnrDomainType,
  DnrRequestMethod,
  DnrResourceType,
  DnrRuleActionType,
  HeaderOperation,
  HttpMethod,
  InsertScriptCodeType,
  InsertScriptTiming,
  MatchType,
  MockBodyType,
  MockResponseDelivery,
  MockResponseMode,
  PagePatchTarget,
  RuleActionType,
  RuleExecutionChannel,
  RuleScopeType,
} from '@req-freedom/shared';
import { Dialog } from '@/components/ui/dialog';
import type { ValidationError } from '@/lib/rule-validation';
import enLocale from '../../locales/en.json';
import zhCnLocale from '../../locales/zh-CN.json';
import { ActionWorkbench } from './ActionWorkbench';
import { MethodPicker } from './MethodPicker';
import RuleEditor from './RuleEditor';
import { DnrMatchTester, guessDnrTestUrl } from './dnr/DnrMatchTester';
import { DnrRuleEditor } from './dnr/DnrRuleEditor';
import {
  DNR_RULE_DOC_URL,
  DnrRuleDocPopover,
  MASKED_CREDENTIAL,
  formatDnrRulePreviewJson,
} from './dnr/DnrRuleJsonPreview';
import { filterTabSelectOptions } from './dnr/DnrTabConditionCard';
import {
  detectDnrBrowserCapabilities,
  type DnrBrowserCapabilities,
} from './dnr/dnr-capabilities';
import {
  hasAdvancedDnrFieldError,
  isAdvancedDnrField,
  resolveErrorScrollTarget,
} from './dnr/dnr-error-paths';
import {
  buildDnrRuleFromDraft,
  createDnrDraftSlots,
  isValidTabIdToken,
  resolveManagedDnrRuleId,
  transitionDnrActionType,
  type DnrDraftSlots,
} from './dnr/useDnrRuleDraft';
import { PagePatchRuleEditor } from './page-patch/PagePatchRuleEditor';
import { formatPagePatchPreviewJson } from './page-patch/PagePatchRuleJsonPreview';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  Trans: ({ i18nKey }: { i18nKey: string }) => i18nKey,
}));

/**
 * 渲染页面补丁动作工作台静态 HTML，用于断言单选/多选行交互结构与未勾选预览禁用态。
 * @param selectedTypes 当前已勾选的动作类型列表
 * @param actionValues 全部页面补丁动作的表单值表
 * @param focusedType 当前聚焦查看的动作类型（允许指向未勾选动作）
 * @returns 静态 HTML 字符串
 */
function renderActionWorkbenchMarkup(
  selectedTypes: readonly PagePatchActionType[],
  actionValues: Readonly<Record<PagePatchActionType, PagePatchAction>>,
  focusedType: PagePatchActionType | null,
): string {
  return renderToStaticMarkup(
    createElement(ActionWorkbench, {
      selectedTypes,
      actionValues,
      focusedType,
      getActionPath: (type) => {
        if (!selectedTypes.includes(type)) {
          return undefined;
        }
        return type === RuleActionType.InsertScript
          ? 'pagePatch.action'
          : `pagePatch.actions[${selectedTypes.indexOf(type)}]`;
      },
      showAdvancedFields: false,
      onToggle: vi.fn(),
      onFocus: vi.fn(),
      onChange: vi.fn(),
      onRemove: vi.fn(),
      error: null,
      registerField: () => () => undefined,
    }),
  );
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
  /** 正则捕获出的控件 id。 */
  const controlId = matched?.[1];
  expect(controlId).toBeTruthy();
  if (!controlId) {
    throw new Error(`Expected action control id for ${actionType}`);
  }
  return controlId;
}

/** `renderRuleEditorMarkup` 的可选渲染控制参数。 */
interface RenderRuleEditorOptions {
  /** 是否处于新建规则模式。 */
  isNew?: boolean;
  /** 是否处于 HAR 批量嵌入模式。 */
  embedded?: boolean;
  /** 当前全部规则分组。 */
  allGroups?: readonly RuleGroup[];
  /** 模拟传入的外部校验错误。 */
  externalError?: ValidationError | null;
  /** 覆盖 DNR 初始全槽位草稿（用于断言底栏同步计数）。 */
  initialDnrSlots?: DnrDraftSlots;
  /** 可选浏览器高版本 DNR 能力覆写。 */
  browserCapabilities?: DnrBrowserCapabilities;
  /** DNR「高级配置」开关初始展开态。 */
  showAllFields?: boolean;
}

/**
 * 在 Radix `Dialog` 上下文中渲染单条 `RuleEditor` 静态 HTML。
 * @param rule 待渲染规则
 * @param options 编辑器可选配置
 * @returns 静态 HTML 字符串
 */
function renderRuleEditorMarkup(
  rule: DnrRule | PagePatchRule,
  options: RenderRuleEditorOptions = {},
): string {
  /** 编辑器元素。 */
  const editorElement = createElement(RuleEditor, {
    rule,
    isNew: options.isNew ?? false,
    groups: [{ id: 'g-1', name: 'Default' }],
    groupId: 'g-1',
    embedded: options.embedded ?? false,
    allGroups: options.allGroups ?? [],
    externalError: options.externalError ?? null,
    initialDnrSlots: options.initialDnrSlots,
    browserCapabilities: options.browserCapabilities,
    defaultShowAllFields: options.showAllFields ?? false,
    onSave: vi.fn(),
    onCancel: vi.fn(),
  });
  return renderToStaticMarkup(
    options.embedded ? editorElement : createElement(Dialog, { open: true }, editorElement),
  );
}

/** `renderDnrEditorMarkup` 的可选渲染控制参数。 */
interface RenderDnrEditorOptions {
  /** 是否开启桌面宽屏并排 JSON 预览。 */
  splitPreview?: boolean;
  /** 是否默认展开「全部字段」开关。 */
  showAllFields?: boolean;
  /** 是否强制展开 `tabIds` 下拉列表以便断言 `-1` 置顶项。 */
  tabIdsDropdownOpen?: boolean;
  /** 模拟传入的提交校验错误。 */
  error?: ValidationError | null;
  /** 可选初始全槽位草稿（用于覆盖前导零优先级等输入态）。 */
  initialSlots?: DnrDraftSlots;
  /** 可选浏览器高版本 DNR 能力覆写。 */
  browserCapabilities?: DnrBrowserCapabilities;
}

/**
 * 渲染独立的 `DnrRuleEditor` 静态 HTML。
 * @param rule 待渲染 DNR 规则
 * @param options 预览与展开态可选参数
 * @returns 静态 HTML 字符串
 */
function renderDnrEditorMarkup(
  rule: DnrRule,
  options: RenderDnrEditorOptions = {},
): string {
  return renderToStaticMarkup(
    createElement(DnrRuleEditor, {
      initialRule: rule,
      initialSlots: options.initialSlots,
      baseMeta: { id: rule.id, name: rule.name, enabled: rule.enabled },
      allGroups: [],
      embedded: false,
      splitPreview: options.splitPreview ?? false,
      onSplitPreviewChange: vi.fn(),
      onDraftChange: vi.fn(),
      error: options.error ?? null,
      revealRequest: null,
      registerField: () => () => undefined,
      browserCapabilities: options.browserCapabilities,
      showAllFields: options.showAllFields ?? false,
      defaultTabIdsDropdownOpen: options.tabIdsDropdownOpen ?? false,
    }),
  );
}

describe('页面补丁分支：动作工作台范式化状态与独立封装', () => {
  it('全部 URL 页面补丁规则归一化语义保持不变', () => {
    /** 无方法限制的全部 URL 页面补丁规则。 */
    const allUrlsRule: PagePatchRule = normalizeRuleDraft({
      id: 'pp-all-urls',
      name: '  全局 Mock  ',
      enabled: true,
      channel: RuleExecutionChannel.PagePatch,
      pagePatch: {
        target: PagePatchTarget.Request,
        condition: {
          matchType: MatchType.Wildcard,
          pattern: ALL_URLS_PATTERN,
          methods: [],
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
    });
    expect(allUrlsRule.name).toBe('全局 Mock');
    expect(isAllUrlsRule(allUrlsRule.pagePatch.condition)).toBe(true);
    expect(allUrlsRule.pagePatch.target).toBe(PagePatchTarget.Request);
    if (allUrlsRule.pagePatch.target === PagePatchTarget.Request) {
      expect(allUrlsRule.pagePatch.condition.methods).toBeUndefined();
    }
  });

  it('页面补丁编辑器按 condition → actions/action 对齐 v6 字段、高级配置与分栏 JSON 预览', () => {
    /** 带高级条件与 statusText 的请求级页面补丁规则。 */
    const requestRule: RequestPagePatchRule = {
      id: 'pp-request',
      name: '请求级补丁',
      enabled: true,
      channel: RuleExecutionChannel.PagePatch,
      pagePatch: {
        target: PagePatchTarget.Request,
        condition: {
          matchType: MatchType.Contains,
          pattern: '/api/orders',
          methods: [HttpMethod.Post],
          bodyMatch: { type: BodyMatchType.Contains, value: 'orderId' },
          scope: { type: RuleScopeType.Tab, targets: [{ id: 7, label: 'Tab 7' }] },
        },
        actions: [
          {
            type: RuleActionType.MockResponse,
            mode: MockResponseMode.Static,
            delivery: MockResponseDelivery.Buffered,
            bodyType: MockBodyType.Json,
            statusCode: 201,
            statusText: 'Created',
            body: '{"ok":true}',
          },
        ],
      },
    };
    /** 折叠态整窗静态 HTML：底栏展示已配计数 3 与隐藏高级错误红点，但不带 DNR 专属属性。 */
    const collapsedDialogHtml = renderRuleEditorMarkup(requestRule, {
      externalError: { field: 'pagePatch.condition.bodyMatch.value', message: 'invalid bodyMatch' },
    });
    /** 折叠态底栏 HTML 片段。 */
    const footerSlice = collapsedDialogHtml.slice(
      collapsedDialogHtml.indexOf('data-rule-editor-footer=""'),
    );
    expect(footerSlice).toContain('data-advanced-footer-control=""');
    expect(footerSlice).not.toContain('data-dnr-advanced-footer-control=""');
    expect(footerSlice).toContain('data-advanced-count="3"');
    expect(footerSlice).toContain('data-advanced-error-dot=""');
    expect(collapsedDialogHtml).not.toContain('>bodyMatch<');
    expect(collapsedDialogHtml).not.toContain('>scope<');
    expect(collapsedDialogHtml).not.toContain('>statusText<');

    /** 展开高级字段并启用右侧分栏预览时的请求级编辑器 HTML。 */
    const expandedSplitHtml = renderToStaticMarkup(
      createElement(PagePatchRuleEditor, {
        initialRule: requestRule,
        baseMeta: { id: requestRule.id, name: requestRule.name, enabled: requestRule.enabled },
        splitPreview: true,
        onSplitPreviewChange: vi.fn(),
        showAllFields: true,
        onDraftChange: vi.fn(),
        error: null,
        revealRequest: null,
        registerField: () => () => undefined,
      }),
    );
    /** `condition` 容器出现位置。 */
    const conditionPos = expandedSplitHtml.indexOf(
      'data-page-patch-level="1" data-page-patch-field="condition"',
    );
    /** `actions` 容器出现位置。 */
    const actionsPos = expandedSplitHtml.indexOf(
      'data-page-patch-level="1" data-page-patch-field="actions"',
    );
    expect(conditionPos).toBeGreaterThan(-1);
    expect(actionsPos).toBeGreaterThan(conditionPos);
    expect(expandedSplitHtml).toContain('target: request');
    expect(expandedSplitHtml).toContain('>matchType<');
    expect(expandedSplitHtml).toContain('>pattern<');
    expect(expandedSplitHtml).toContain('>methods<');
    expect(expandedSplitHtml).toContain('>bodyMatch<');
    expect(expandedSplitHtml).toContain('>scope<');
    expect(expandedSplitHtml).toContain('>statusText<');
    expect(expandedSplitHtml).toContain('data-page-patch-json-preview=""');

    /** 请求级预览 JSON 对象。 */
    const requestPreview = JSON.parse(formatPagePatchPreviewJson(requestRule.pagePatch));
    expect(Object.keys(requestPreview)).toEqual(['target', 'condition', 'actions']);
    expect(requestPreview.target).toBe(PagePatchTarget.Request);

    /** 文档级脚本注入规则。 */
    const documentRule: DocumentPagePatchRule = {
      id: 'pp-doc',
      name: '注入调试脚本',
      enabled: true,
      channel: RuleExecutionChannel.PagePatch,
      pagePatch: {
        target: PagePatchTarget.Document,
        condition: {
          matchType: MatchType.Contains,
          pattern: 'example.com',
        },
        action: {
          type: RuleActionType.InsertScript,
          codeType: InsertScriptCodeType.JavaScript,
          timing: InsertScriptTiming.DocumentEnd,
          code: 'console.log(1)',
        },
      },
    };
    /** 文档级编辑器静态 HTML。 */
    const documentHtml = renderToStaticMarkup(
      createElement(PagePatchRuleEditor, {
        initialRule: documentRule,
        baseMeta: { id: documentRule.id, name: documentRule.name, enabled: documentRule.enabled },
        showAllFields: false,
        onDraftChange: vi.fn(),
        error: null,
        revealRequest: null,
        registerField: () => () => undefined,
      }),
    );
    expect(documentHtml).toContain('target: document');
    expect(documentHtml).toContain('data-page-patch-level="1" data-page-patch-field="action"');
    expect(documentHtml).not.toContain('data-page-patch-level="1" data-page-patch-field="actions"');
    expect(documentHtml).not.toContain('>methods<');
    /** 文档级预览 JSON 对象。 */
    const documentPreview = JSON.parse(formatPagePatchPreviewJson(documentRule.pagePatch));
    expect(Object.keys(documentPreview)).toEqual(['target', 'condition', 'action']);
  });

  it('页面内补丁的单选与多选均不通过 label 联动表单控件，且已移除双通道 Tab 条', () => {
    /** 已勾选 Mock 响应的初始动作列表。 */
    const actions: PagePatchAction[] = [
      {
        type: RuleActionType.MockResponse,
        mode: MockResponseMode.Static,
        delivery: MockResponseDelivery.Buffered,
        bodyType: MockBodyType.Json,
        statusCode: 200,
        body: '{}',
      },
    ];
    /** 由规则动作初始化的全量页面补丁动作表单值表。 */
    const actionValues = createActionValues(actions);
    /** 聚焦到已勾选 Mock 响应时的静态 HTML。 */
    const selectedHtml = renderActionWorkbenchMarkup(
      [RuleActionType.MockResponse],
      actionValues,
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

    for (const controlId of [mockId, delayId, modifyRequestId, insertScriptId]) {
      expect(selectedHtml).not.toContain(`for="${controlId}"`);
      expect(selectedHtml).toContain(`aria-labelledby="${controlId}-label"`);
      expect(selectedHtml).toContain(`<button type="button" id="${controlId}-label"`);
    }
    expect(selectedHtml).not.toContain('ruleEditor.actionGroup.dnr.title');
    expect(selectedHtml).not.toContain('ruleEditor.deleteActionSr');
    expect(selectedHtml).toContain('<fieldset class="min-w-0 border-0 p-0">');
    expect(selectedHtml).not.toContain('<fieldset disabled=""');
  });

  it('切换到未勾选动作时，右侧置灰禁用并直接预览 actionValues 中的值', () => {
    /** 含自定义 Mock 状态码的全量表单值表。 */
    const actionValues = createActionValues([
      {
        type: RuleActionType.MockResponse,
        mode: MockResponseMode.Static,
        delivery: MockResponseDelivery.Buffered,
        bodyType: MockBodyType.Json,
        statusCode: 503,
        body: '{"cached":true}',
      },
    ]);
    /** 聚焦到未勾选 Mock 响应时的静态 HTML。 */
    const previewHtml = renderActionWorkbenchMarkup([], actionValues, RuleActionType.MockResponse);
    expect(previewHtml).toContain('<fieldset disabled="" inert=""');
    expect(previewHtml).toContain('value="503"');
    expect(previewHtml).toContain('cursor-not-allowed opacity-50');
  });

  it('返回 Mock 展示响应头编辑区，请求改写展示请求头区与受保护头警告', () => {
    /** 同时含请求改写与返回 Mock 的表单值表。 */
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
        delivery: MockResponseDelivery.Buffered,
        bodyType: MockBodyType.Json,
        statusCode: 200,
        responseHeaders: { 'X-Mock-Header': 'ok' },
        body: '{}',
      },
    ]);
    /** 聚焦到请求改写时的静态 HTML。 */
    const requestHtml = renderActionWorkbenchMarkup(
      [RuleActionType.ModifyRequest],
      actionValues,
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
      RuleActionType.MockResponse,
    );
    expect(mockHtml).toContain('ruleEditor.mockActionEditor.responseHeadersLabel');
    expect(mockHtml).toContain('value="X-Mock-Header"');
  });
});

describe('RuleEditor 顶层薄壳：通道切换、enabled 开关与 HAR 嵌入锁定', () => {
  it('单条编辑将 enabled 开关置于表单公共元信息区内，标题栏无分栏按钮，DNR「高级配置」开关与说明气泡位于 DialogFooter 左侧', () => {
    /** 已有 DNR 规则。 */
    const dnrRule: DnrRule = {
      id: 'dnr-1',
      name: '拦截跟踪器',
      enabled: true,
      channel: RuleExecutionChannel.Dnr,
      dnr: {
        id: 1001,
        action: { type: DnrRuleActionType.Block },
        condition: { urlFilter: '||tracker.example.com^' },
      },
    };
    /** 单条编辑态静态 HTML。 */
    const html = renderRuleEditorMarkup(dnrRule, { isNew: false });
    /** 对话框标题栏 HTML 片段（位于首个分组字段之前）。 */
    const headerSlice = html.slice(0, html.indexOf('ruleEditor.group'));
    expect(headerSlice).not.toContain('ruleEditor.jsonPreview.toggleSplit');
    expect(headerSlice).not.toContain('ruleEditor.jsonPreview.openSplit');
    expect(headerSlice).not.toContain('ruleEditor.jsonPreview.closeSplit');
    expect(html).not.toContain('ruleEditor.jsonPreview.toggleSplit');

    expect(html).toContain('ruleEditor.enabled.label');
    expect(html).toContain('ruleEditor.enabled.ariaLabel');
    expect(html).toContain('ruleEditor.enabled.on');
    // `enabled` 开关已从标题栏移入表单公共元信息区（位于名称之后、通道切换之前）
    /** 规则名称字段出现位置。 */
    const nameIndex = html.indexOf('ruleEditor.name');
    /** 启用开关出现位置。 */
    const enabledIndex = html.indexOf('ruleEditor.enabled.ariaLabel');
    /** 通道切换控件出现位置。 */
    const channelSwitchIndex = html.indexOf('ruleEditor.channelSwitch.label');
    expect(nameIndex).toBeGreaterThan(-1);
    expect(enabledIndex).toBeGreaterThan(nameIndex);
    expect(channelSwitchIndex).toBeGreaterThan(enabledIndex);

    expect(html).toContain('role="radiogroup"');
    expect(html).toContain('ruleEditor.dnr.channelTitle');
    expect(html).toContain('ruleEditor.actionGroup.pagePatch.title');
    // 规则 ID 完全隐藏，不渲染 #1001 或任何 ID 自定义/重置控件
    expect(html).not.toContain('#1001');
    expect(html).not.toContain('ruleEditor.dnr.basic.idLabel');
    expect(html).not.toContain('ruleEditor.dnr.basic.idCustomize');
    expect(html).not.toContain('ruleEditor.dnr.basic.sectionTitle');
    // 已移除持久/会话状态块及 DNR 区域顶部独立高级横条，`condition` 直接紧跟通道切换
    expect(html).not.toContain('ruleEditor.dnr.target.dynamicBadge');
    expect(html).not.toContain('ruleEditor.dnr.target.dynamicHint');
    expect(html).not.toContain('ruleEditor.dnr.target.sessionBadge');
    expect(html).not.toContain('ruleEditor.dnr.target.sessionHint');
    expect(html).not.toContain('ruleEditor.dnr.toolbar.allFields');
    /** `condition` 顶层块在 HTML 中的位置。 */
    const conditionIndex = html.indexOf('data-dnr-level="1" data-dnr-field="condition"');
    /** `action` 顶层块在 HTML 中的位置。 */
    const actionIndex = html.indexOf('data-dnr-level="1" data-dnr-field="action"');
    /** `DialogFooter` 底栏容器在 HTML 中的位置。 */
    const footerIndex = html.indexOf('data-rule-editor-footer=""');
    expect(conditionIndex).toBeGreaterThan(channelSwitchIndex);
    expect(actionIndex).toBeGreaterThan(conditionIndex);
    expect(footerIndex).toBeGreaterThan(actionIndex);
    /** 通道切换与 `condition` 之间的 HTML 片段（不得再夹杂顶部「高级配置」横条）。 */
    const beforeConditionSlice = html.slice(channelSwitchIndex, conditionIndex);
    expect(beforeConditionSlice).not.toContain('ruleEditor.dnr.toolbar.advanced');
    expect(beforeConditionSlice).not.toContain('role="switch"');

    /** `DialogFooter` HTML 片段：左侧按「文案 → InfoHint → Switch」排布，右侧同容器放置取消与保存按钮。 */
    const footerSlice = html.slice(footerIndex);
    expect(footerSlice).toContain('data-dnr-advanced-footer-control=""');
    expect(footerSlice).toContain('ruleEditor.dnr.toolbar.advanced');
    expect(footerSlice).toContain('infoHint.trigger');
    expect(footerSlice).toContain('role="switch"');
    expect(footerSlice).toContain('aria-checked="false"');
    expect(footerSlice).toContain('ruleEditor.cancel');
    expect(footerSlice).toContain('ruleEditor.save');
    expect(footerSlice.indexOf('ruleEditor.dnr.toolbar.advanced')).toBeLessThan(
      footerSlice.indexOf('infoHint.trigger'),
    );
    expect(footerSlice.indexOf('infoHint.trigger')).toBeLessThan(
      footerSlice.indexOf('role="switch"'),
    );
    expect(footerSlice.indexOf('role="switch"')).toBeLessThan(
      footerSlice.indexOf('ruleEditor.cancel'),
    );
    expect(footerSlice.indexOf('ruleEditor.cancel')).toBeLessThan(
      footerSlice.indexOf('ruleEditor.save'),
    );
    expect(zhCnLocale.ruleEditor.dnr.toolbar.advancedHint).toContain('资源类型');
    expect(enLocale.ruleEditor.dnr.toolbar.advancedHint.toLowerCase()).toContain('resource types');
    // 保留 PagePatch 复用的 `ruleEditor.advanced`，DNR 专用 key 为 `高级配置` / `Advanced settings`
    expect(zhCnLocale.ruleEditor.advanced).toBe('高级');
    expect(enLocale.ruleEditor.advanced).toBe('Advanced');
    expect(zhCnLocale.ruleEditor.dnr.toolbar.advanced).toBe('高级配置');
    expect(enLocale.ruleEditor.dnr.toolbar.advanced).toBe('Advanced settings');
    // 默认关闭态仅展示 condition（URL 与请求方法）与 action，隐藏 resourceTypes、priority 与 isUrlFilterCaseSensitive
    expect(html).toContain('data-dnr-field="condition.requestMethods | excludedRequestMethods"');
    expect(html).not.toContain('condition.resourceTypes');
    expect(html).not.toContain('condition.excludedResourceTypes');
    expect(html).not.toContain('data-dnr-resource-presets=""');
    expect(html).not.toContain('data-dnr-level="1" data-dnr-field="priority"');
    expect(html).not.toContain('data-dnr-field="condition.isUrlFilterCaseSensitive"');
    // 底部规则预览折叠区保留右侧分栏按钮与文档气泡触发器
    expect(html).toContain('ruleEditor.jsonPreview.title');
    expect(html).toContain('ruleEditor.jsonPreview.openSplit');
    expect(html).toContain('data-dnr-rule-doc-trigger=""');
    // 已移除旧轻分割线展开按钮
    expect(html).not.toContain('ruleEditor.dnr.condition.showOptionalFields');
    // 编辑已有规则也允许切换，不禁用另一个通道选项
    expect(html).not.toContain('ruleEditor.channelSwitch.embeddedLockedHint');
    // DNR 分支严禁渲染 DynamicVariableHint
    expect(html).not.toContain('dynamicVariableHint.trigger');
  });

  it('页面补丁通道单条编辑共用表单内 enabled 开关，HAR 批量嵌入模式继续隐藏该开关', () => {
    /** HAR 候选 / 页面补丁规则。 */
    const pageRule: RequestPagePatchRule = {
      id: 'har-1',
      name: 'GET /api/user',
      enabled: false,
      channel: RuleExecutionChannel.PagePatch,
      pagePatch: {
        target: PagePatchTarget.Request,
        condition: {
          matchType: MatchType.Equals,
          pattern: 'https://example.com/api/user',
          methods: [HttpMethod.Get],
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
    /** 单条编辑态静态 HTML（共用表单内 `enabled` 开关与底栏统一高级配置开关，但不带 DNR 专属属性）。 */
    const standaloneHtml = renderRuleEditorMarkup(pageRule, { isNew: false, embedded: false });
    expect(standaloneHtml).toContain('ruleEditor.enabled.label');
    expect(standaloneHtml).toContain('ruleEditor.enabled.off');
    expect(standaloneHtml.indexOf('ruleEditor.enabled.ariaLabel')).toBeGreaterThan(
      standaloneHtml.indexOf('ruleEditor.name'),
    );
    /** PagePatch 模式的底栏 HTML 片段。 */
    const pagePatchFooterSlice = standaloneHtml.slice(
      standaloneHtml.indexOf('data-rule-editor-footer=""'),
    );
    expect(pagePatchFooterSlice).toContain('data-advanced-footer-control=""');
    expect(pagePatchFooterSlice).not.toContain('data-dnr-advanced-footer-control=""');
    expect(pagePatchFooterSlice).toContain('ruleEditor.dnr.toolbar.advanced');
    expect(pagePatchFooterSlice).toContain('role="switch"');
    expect(pagePatchFooterSlice).toContain('ruleEditor.cancel');
    expect(pagePatchFooterSlice).toContain('ruleEditor.save');
    /** 嵌入态静态 HTML。 */
    const html = renderRuleEditorMarkup(pageRule, { isNew: true, embedded: true });
    expect(html).toContain('ruleEditor.channelSwitch.embeddedLockedHint');
    expect(html).not.toContain('ruleEditor.enabled.label');
    expect(html).not.toContain('ruleEditor.enabled.ariaLabel');
    expect(html).not.toContain('data-rule-editor-footer=""');
    expect(html).not.toContain('ruleEditor.dnr.toolbar.advanced');
    expect(html).not.toContain('ruleEditor.jsonPreview.toggleSplit');
  });
});

describe('DNR 分支：草稿保留、关键 Chrome DNR 语义与裁剪字段只读兜底', () => {
  it('excludedResourceTypes: [] 经槽位往返与归一化后严格保留（匹配含 main_frame 的全 15 类）', () => {
    /** 显式设置 `excludedResourceTypes: []` 的 DNR 规则。 */
    const rule: DnrRule = {
      id: 'dnr-all-types',
      name: '强制 HTTPS',
      enabled: true,
      channel: RuleExecutionChannel.Dnr,
      dnr: {
        id: 1002,
        action: { type: DnrRuleActionType.UpgradeScheme },
        condition: {
          urlFilter: '||example.com^',
          excludedResourceTypes: [],
        },
      },
    };
    /** 初始化后的全槽位草稿。 */
    const slots = createDnrDraftSlots(rule);
    expect(slots.resourceTypeMode).toBe('exclude');
    expect(slots.excludedResourceTypes).toEqual([]);
    /** 重建并归一化后的 DNR 规则。 */
    const rebuilt = normalizeDnrRuleDraft(
      buildDnrRuleFromDraft({ id: rule.id, name: rule.name, enabled: rule.enabled }, slots),
    );
    expect(rebuilt.dnr.condition.excludedResourceTypes).toEqual([]);
    expect(
      matchDnrCondition(rebuilt.dnr.condition, {
        url: 'http://example.com/home',
        resourceType: DnrResourceType.MainFrame,
      }),
    ).toBe(true);
  });

  it('transform 可清空字段区分 undefined 与 ""，导入的 username/password 脱敏只读保留不泄漏明文', () => {
    /** 含清空串与导入凭证的 transform 重定向规则。 */
    const rule: DnrRule = {
      id: 'dnr-transform',
      name: 'URL 变换',
      enabled: true,
      channel: RuleExecutionChannel.Dnr,
      dnr: {
        id: 1003,
        action: {
          type: DnrRuleActionType.Redirect,
          redirect: {
            transform: {
              scheme: 'https',
              port: '',
              fragment: '',
              username: 'alice-secret-user',
              password: 'super-secret-password',
              queryTransform: {
                removeParams: ['utm_source'],
                addOrReplaceParams: [{ key: 'env', value: 'staging', replaceOnly: true }],
              },
            },
          },
        },
        condition: {
          requestDomains: ['api.example.com'],
          domainType: DnrDomainType.FirstParty,
          excludedRequestMethods: [DnrRequestMethod.Options],
        },
      },
    };
    /** 初始化后的全槽位草稿。 */
    const slots = createDnrDraftSlots(rule);
    /** 槽位往返重建后的规则对象。 */
    const rebuilt = buildDnrRuleFromDraft(
      { id: rule.id, name: rule.name, enabled: rule.enabled },
      slots,
    );
    expect(rebuilt.dnr.action).toEqual(rule.dnr.action);

    /** 默认关闭「高级配置」时：即使已有 requestDomains 与 domainType 仍保持折叠，并在 `DialogFooter` 同步展示 `已配 2` 徽标。 */
    const compactDialogHtml = renderRuleEditorMarkup(rule);
    expect(compactDialogHtml).toContain('data-dnr-advanced-count="2"');
    /** 独立 `DnrRuleEditor` 折叠态不再渲染顶部高级横条且隐藏 `requestDomains`。 */
    const compactHtml = renderDnrEditorMarkup(rule, { splitPreview: true });
    expect(compactHtml).not.toContain('ruleEditor.dnr.toolbar.advanced');
    expect(compactHtml).not.toContain('data-dnr-field="condition.requestDomains"');
    expect(compactHtml).toContain('ruleEditor.dnr.transform.clearChip');
    expect(zhCnLocale.ruleEditor.dnr.transform.clearChip).toBe('移除原值');
    expect(enLocale.ruleEditor.dnr.transform.clearChip).toBe('Strip');

    /** 展开「全部字段」后的 HTML（含并排 JSON 预览）：不泄漏明文凭证或规则 ID，且嵌套层级 1:1 对齐 JSON。 */
    const html = renderDnrEditorMarkup(rule, { splitPreview: true, showAllFields: true });
    expect(html).toContain('ruleEditor.dnr.transform.credentialsPrunedNotice');
    expect(html).not.toContain('alice-secret-user');
    expect(html).not.toContain('super-secret-password');
    expect(html).not.toContain('#1003');
    expect(html).not.toContain('dynamicVariableHint.trigger');
    expect(html).toContain('ruleEditor.dnr.typeMethod.excludedRequestMethodsNonHttpNotice');
    // 验证 Level 1 渲染顺序：condition -> action -> priority
    /** `condition` 出现位置。 */
    const condPos = html.indexOf('data-dnr-level="1" data-dnr-field="condition"');
    /** `action` 出现位置。 */
    const actPos = html.indexOf('data-dnr-level="1" data-dnr-field="action"');
    /** `priority` 出现位置。 */
    const prioPos = html.indexOf('data-dnr-level="1" data-dnr-field="priority"');
    expect(condPos).toBeGreaterThan(-1);
    expect(actPos).toBeGreaterThan(condPos);
    expect(prioPos).toBeGreaterThan(actPos);
    // 验证 action(L1) -> redirect(L2) -> transform(L3) -> queryTransform(L4) 严格层级标注
    expect(html).toContain('data-dnr-level="2" data-dnr-field="action.redirect"');
    expect(html).toContain('data-dnr-level="3" data-dnr-field="action.redirect.transform"');
    expect(html).toContain(
      'data-dnr-level="4" data-dnr-field="action.redirect.transform.queryTransform"',
    );
    // 展开后 requestDomains / domainType / isUrlFilterCaseSensitive 严格处于扁平 Level 2
    expect(html).toContain('data-dnr-level="2" data-dnr-field="condition.isUrlFilterCaseSensitive"');
    expect(html).toContain('data-dnr-level="2" data-dnr-field="condition.requestDomains"');
    expect(html).toContain('data-dnr-level="2" data-dnr-field="condition.domainType"');
  });

  it('DNR JSON 预览省略顶层 id 且对非空 transform 凭证脱敏掩码，同时保留 "" 与原对象', () => {
    /** 同时含优先级、非空密码与清空用户名的 URL 变换规则。 */
    const mixedRule: DnrRule = {
      id: 'dnr-redact-mixed',
      name: '凭证脱敏校验',
      enabled: true,
      channel: RuleExecutionChannel.Dnr,
      dnr: {
        id: 1006,
        priority: 5,
        action: {
          type: DnrRuleActionType.Redirect,
          redirect: {
            transform: {
              host: 'api.internal.example',
              username: '',
              password: 'top-secret-password',
            },
          },
        },
        condition: { urlFilter: '||api.example.com^' },
      },
    };
    /** 脱敏且省略 `id` 后的预览 JSON 文本。 */
    const mixedJson = formatDnrRulePreviewJson(mixedRule.dnr);
    expect(mixedJson).not.toContain('top-secret-password');
    expect(mixedJson).not.toContain('"id"');
    expect(mixedJson).not.toContain('1006');
    expect(Object.keys(JSON.parse(mixedJson))).toEqual(['condition', 'action', 'priority']);
    expect(JSON.parse(mixedJson)).toEqual({
      condition: { urlFilter: '||api.example.com^' },
      action: {
        type: DnrRuleActionType.Redirect,
        redirect: {
          transform: {
            host: 'api.internal.example',
            username: '',
            password: MASKED_CREDENTIAL,
          },
        },
      },
      priority: 5,
    });
    // 原规则对象的 `id` 与真实凭证必须保持不变，避免影响提交保存
    expect(mixedRule.dnr.id).toBe(1006);
    expect(
      mixedRule.dnr.action.type === DnrRuleActionType.Redirect &&
        mixedRule.dnr.action.redirect.transform?.password,
    ).toBe('top-secret-password');

    /** 用户名与密码均为 ""（显式清空）且省略 `priority` 的 URL 变换规则。 */
    const clearOnlyRule: DnrRule = {
      ...mixedRule,
      id: 'dnr-redact-clear',
      dnr: {
        id: 1007,
        action: {
          type: DnrRuleActionType.Redirect,
          redirect: {
            transform: {
              username: '',
              password: '',
            },
          },
        },
        condition: mixedRule.dnr.condition,
      },
    };
    /** 仅含清空串时的预览 JSON 文本。 */
    const clearOnlyJson = formatDnrRulePreviewJson(clearOnlyRule.dnr);
    expect(Object.keys(JSON.parse(clearOnlyJson))).toEqual(['condition', 'action']);
    expect(JSON.parse(clearOnlyJson).action.redirect.transform).toEqual({
      username: '',
      password: '',
    });
    expect(clearOnlyJson).not.toContain(MASKED_CREDENTIAL);
  });

  it('resolveManagedDnrRuleId 在合法且无冲突时保留原 ID，重号或非法时自动分配全局唯一 ID', () => {
    /** 已保存在分组中的 DNR 规则 A（占用 ID 1001）。 */
    const existingRuleA: DnrRule = {
      id: 'rule-a',
      name: '规则 A',
      enabled: true,
      channel: RuleExecutionChannel.Dnr,
      dnr: {
        id: 1001,
        action: { type: DnrRuleActionType.Block },
        condition: { urlFilter: '||a.example.com^' },
      },
    };
    /** 与规则 A 发生数字 ID 碰撞的规则 B（同为 1001）。 */
    const collidingRuleB: DnrRule = {
      id: 'rule-b',
      name: '规则 B',
      enabled: true,
      channel: RuleExecutionChannel.Dnr,
      dnr: {
        id: 1001,
        action: { type: DnrRuleActionType.Block },
        condition: { urlFilter: '||b.example.com^' },
      },
    };
    /** 携带非法数字 ID（0）的导入规则 C。 */
    const invalidIdRuleC: DnrRule = {
      id: 'rule-c',
      name: '规则 C',
      enabled: true,
      channel: RuleExecutionChannel.Dnr,
      dnr: {
        id: 0,
        action: { type: DnrRuleActionType.Allow },
        condition: { urlFilter: '||c.example.com^' },
      },
    };
    /** 模拟包含规则 A 的规则分组。 */
    const groups: RuleGroup[] = [
      {
        id: 'g-1',
        name: 'Default',
        enabled: true,
        updatedAt: '2026-01-01T00:00:00.000Z',
        rules: [existingRuleA],
      },
    ];

    // 编辑自身且无碰撞时稳定保留原 ID
    expect(resolveManagedDnrRuleId(existingRuleA, groups)).toBe(1001);
    // 与其他规则碰撞时自动分配新的全局唯一 ID
    /** 碰撞消重后的新 ID。 */
    const resolvedB = resolveManagedDnrRuleId(collidingRuleB, groups);
    expect(resolvedB).toBeGreaterThanOrEqual(1);
    expect(resolvedB).not.toBe(1001);
    expect(createDnrDraftSlots(collidingRuleB, groups).managedId).toBe(resolvedB);
    // 非法 ID 自动分配合法正整数 ID
    /** 非法 ID 修复后的新 ID。 */
    const resolvedC = resolveManagedDnrRuleId(invalidIdRuleC, groups);
    expect(resolvedC).toBeGreaterThanOrEqual(1);
    expect(resolvedC).not.toBe(1001);
  });

  it('modifyHeaders 动作以 Level 2 容器展示 requestHeaders / responseHeaders 并在项内标明真实字段键名', () => {
    /** 同时修改请求头与响应头的 DNR 规则。 */
    const rule: DnrRule = {
      id: 'dnr-modify-headers',
      name: '改写请求与响应头',
      enabled: true,
      channel: RuleExecutionChannel.Dnr,
      dnr: {
        id: 1009,
        action: {
          type: DnrRuleActionType.ModifyHeaders,
          requestHeaders: [{ operation: HeaderOperation.Set, header: 'x-trace', value: '1' }],
          responseHeaders: [{ operation: HeaderOperation.Remove, header: 'x-powered-by' }],
        },
        condition: { urlFilter: '||api.example.com^' },
      },
    };
    /** 渲染后的静态 HTML。 */
    const html = renderDnrEditorMarkup(rule);
    expect(html).not.toContain('#1009');
    expect(html).toContain('data-dnr-level="1" data-dnr-field="action"');
    expect(html).toContain('data-dnr-level="2" data-dnr-field="action.requestHeaders"');
    expect(html).toContain('data-dnr-level="2" data-dnr-field="action.responseHeaders"');
    expect(html).toContain('>operation<');
    expect(html).toContain('>header<');
    expect(html).toContain('>value<');
  });

  it('transitionDnrActionType 不可变快照在 StrictMode 双重调用下可无损恢复原资源类型', () => {
    /** 初始配置了 `xmlhttprequest` 的拦截规则。 */
    const rule: DnrRule = {
      id: 'dnr-allow-all-snapshot',
      name: '资源类型快照恢复',
      enabled: true,
      channel: RuleExecutionChannel.Dnr,
      dnr: {
        id: 1008,
        action: { type: DnrRuleActionType.Block },
        condition: {
          urlFilter: '||example.com^',
          resourceTypes: [DnrResourceType.XmlHttpRequest, DnrResourceType.Script],
        },
      },
    };
    /** 初始不可变状态。 */
    const initialState = {
      slots: createDnrDraftSlots(rule),
      savedResourceSnapshot: null,
    };
    /** 模拟 StrictMode 对切入 `allowAllRequests` 的 updater 双重调用。 */
    const enteredFirst = transitionDnrActionType(initialState, DnrRuleActionType.AllowAllRequests);
    /** 第二次使用相同输入调用切入 updater。 */
    const enteredSecond = transitionDnrActionType(initialState, DnrRuleActionType.AllowAllRequests);
    expect(enteredFirst).toEqual(enteredSecond);
    expect(enteredSecond.slots.resourceTypeMode).toBe('include');
    expect(enteredSecond.slots.resourceTypes).toEqual([...DNR_ALLOW_ALL_REQUESTS_RESOURCE_TYPES]);
    expect(enteredSecond.savedResourceSnapshot).toEqual({
      resourceTypeMode: 'include',
      resourceTypes: [DnrResourceType.XmlHttpRequest, DnrResourceType.Script],
    });

    /** 模拟 StrictMode 对切回 `block` 的 updater 双重调用（必须两次都恢复原资源类型）。 */
    const exitedFirst = transitionDnrActionType(enteredSecond, DnrRuleActionType.Block);
    /** 第二次使用相同输入调用切回 updater。 */
    const exitedSecond = transitionDnrActionType(enteredSecond, DnrRuleActionType.Block);
    expect(exitedFirst).toEqual(exitedSecond);
    expect(exitedSecond.slots.resourceTypeMode).toBe('include');
    expect(exitedSecond.slots.resourceTypes).toEqual([
      DnrResourceType.XmlHttpRequest,
      DnrResourceType.Script,
    ]);
    expect(exitedSecond.savedResourceSnapshot).toBeNull();

    /** 若用户手动改过资源类型（快照已清空），切出时保留手动配置。 */
    const afterManualEdit = transitionDnrActionType(
      {
        slots: {
          ...enteredSecond.slots,
          resourceTypes: [DnrResourceType.MainFrame],
        },
        savedResourceSnapshot: null,
      },
      DnrRuleActionType.Block,
    );
    expect(afterManualEdit.slots.resourceTypes).toEqual([DnrResourceType.MainFrame]);
    expect(isValidTabIdToken(String(DNR_TAB_ID_NONE))).toBe(true);
    expect(isValidTabIdToken(String(DNR_TAB_ID_NONE - 1))).toBe(false);
    expect(isValidTabIdToken(String(DNR_MAX_INT32))).toBe(true);
    expect(isValidTabIdToken(String(DNR_MAX_INT32 + 1))).toBe(false);
  });

  it('导入规则包含 extensionPath 时只读提示并原样保留，不静默丢弃', () => {
    /** 含 `redirect.extensionPath` 的导入规则。 */
    const rule: DnrRule = {
      id: 'dnr-ext-path',
      name: '扩展内路径重定向',
      enabled: true,
      channel: RuleExecutionChannel.Dnr,
      dnr: {
        id: 1004,
        action: {
          type: DnrRuleActionType.Redirect,
          redirect: { extensionPath: '/assets/fallback.json' },
        },
        condition: { urlFilter: '/legacy.json' },
      },
    };
    /** 初始化后的全槽位草稿。 */
    const slots = createDnrDraftSlots(rule);
    expect(slots.redirectMode).toBe('extensionPath');
    /** 槽位往返重建后的规则对象。 */
    const rebuilt = buildDnrRuleFromDraft(
      { id: rule.id, name: rule.name, enabled: rule.enabled },
      slots,
    );
    expect(rebuilt.dnr.action).toEqual(rule.dnr.action);

    /** 渲染 HTML 展示只读兼容提示卡。 */
    const html = renderDnrEditorMarkup(rule);
    expect(html).toContain('ruleEditor.dnr.redirect.extensionPathPrunedNotice');
    expect(html).toContain('/assets/fallback.json');
  });

  it('响应头条件 values: [""] 经槽位往返保留，标签页 -1 自动标记 Session 规则集', () => {
    /** 含 `tabIds: [-1]` 与 `responseHeaders.values: [""]` 的规则。 */
    const rule: DnrRule = {
      id: 'dnr-session-rh',
      name: '后台响应头规则',
      enabled: true,
      channel: RuleExecutionChannel.Dnr,
      dnr: {
        id: 1005,
        action: { type: DnrRuleActionType.Block },
        condition: {
          tabIds: [-1],
          responseHeaders: [{ header: 'x-empty', values: [''] }],
          topDomains: ['portal.example.com'],
        },
      },
    };
    /** 初始化后的全槽位草稿。 */
    const slots = createDnrDraftSlots(rule);
    /** 槽位往返并归一化后的规则对象。 */
    const rebuilt = normalizeDnrRuleDraft(
      buildDnrRuleFromDraft({ id: rule.id, name: rule.name, enabled: rule.enabled }, slots),
    );
    expect(rebuilt.dnr.condition.tabIds).toEqual([-1]);
    expect(rebuilt.dnr.condition.responseHeaders).toEqual([{ header: 'x-empty', values: [''] }]);
    expect(rebuilt.dnr.condition.topDomains).toEqual(['portal.example.com']);

    /** 默认关闭「高级配置」开关态：底栏左侧按「高级配置 → InfoHint → Switch → 已配计数 → 含错红点」展示，不再渲染会话状态块。 */
    const collapsedHtml = renderRuleEditorMarkup(rule, {
      externalError: { field: 'dnr.priority', message: 'invalid priority' },
    });
    /** 折叠态底栏 HTML 片段。 */
    const collapsedFooter = collapsedHtml.slice(
      collapsedHtml.indexOf('data-rule-editor-footer=""'),
    );
    expect(collapsedFooter).toContain('ruleEditor.dnr.toolbar.advanced');
    expect(collapsedFooter).toContain('infoHint.trigger');
    expect(collapsedFooter).toContain('role="switch"');
    expect(collapsedFooter).toContain('data-dnr-advanced-count="3"');
    expect(collapsedFooter).toContain('data-dnr-advanced-error-dot=""');
    expect(collapsedHtml).not.toContain('ruleEditor.dnr.target.sessionBadge');
    expect(collapsedHtml).not.toContain('ruleEditor.dnr.target.sessionHint');
    expect(collapsedFooter.indexOf('ruleEditor.dnr.toolbar.advanced')).toBeLessThan(
      collapsedFooter.indexOf('infoHint.trigger'),
    );
    expect(collapsedFooter.indexOf('infoHint.trigger')).toBeLessThan(
      collapsedFooter.indexOf('role="switch"'),
    );
    expect(collapsedFooter.indexOf('role="switch"')).toBeLessThan(
      collapsedFooter.indexOf('data-dnr-advanced-count="3"'),
    );
    expect(collapsedFooter.indexOf('data-dnr-advanced-count="3"')).toBeLessThan(
      collapsedFooter.indexOf('data-dnr-advanced-error-dot=""'),
    );
    expect(collapsedFooter.indexOf('data-dnr-advanced-error-dot=""')).toBeLessThan(
      collapsedFooter.indexOf('ruleEditor.cancel'),
    );
    expect(collapsedHtml).not.toContain('data-dnr-field="condition.tabIds"');

    /** 展开「高级配置」开关时底栏开关为 `aria-checked="true"` 且收起已配计数徽标。 */
    const expandedDialogHtml = renderRuleEditorMarkup(rule, { showAllFields: true });
    /** 展开态底栏 HTML 片段。 */
    const expandedFooter = expandedDialogHtml.slice(
      expandedDialogHtml.indexOf('data-rule-editor-footer=""'),
    );
    expect(expandedFooter).toContain('aria-checked="true"');
    expect(expandedFooter).not.toContain('data-dnr-advanced-count=');

    /** 展开「高级配置」开关并展开 `tabIds` 下拉：展示右侧下拉箭头、置顶 `-1` 选项、单行会话提示与 Level 3 响应头项。 */
    const html = renderDnrEditorMarkup(rule, {
      splitPreview: true,
      showAllFields: true,
      tabIdsDropdownOpen: true,
    });
    expect(html).not.toContain('#1005');
    expect(html).not.toContain('ruleEditor.dnr.toolbar.advanced');
    expect(html).not.toContain('ruleEditor.dnr.target.sessionBadge');
    expect(html).not.toContain('ruleEditor.dnr.target.sessionHint');
    // 高版本支持时零版本徽标噪音
    expect(html).not.toContain('Chrome 128+');
    expect(html).not.toContain('Chrome 145+');
    expect(html).toContain('ruleEditor.dnr.tabs.sessionNotice');
    expect(html).toContain('data-dnr-tab-dropdown-trigger="tabIds"');
    expect(html).toContain('data-dnr-tab-dropdown-trigger="excludedTabIds"');
    expect(html).toContain('role="listbox"');
    expect(html).toContain('ruleEditor.dnr.tabs.nonTabOption');
    expect(html).not.toContain('ruleEditor.dnr.tabs.addNonTab');
    expect(html).toContain('ruleEditor.jsonPreview.title');
    expect(html).toContain('data-dnr-level="2" data-dnr-field="condition.topDomains"');
    expect(html).toContain('data-dnr-level="2" data-dnr-field="condition.tabIds"');
    expect(html).toContain('data-dnr-level="2" data-dnr-field="condition.responseHeaders"');
    expect(html).toContain('data-dnr-level="3" data-dnr-field="condition.responseHeaders[0]"');
    // 确认不再渲染人为中间分组标题
    expect(html).not.toContain('ruleEditor.dnr.domains.sectionTitle');
    expect(html).not.toContain('ruleEditor.dnr.domains.topDomainsSectionTitle');
    expect(html).not.toContain('ruleEditor.dnr.tabs.sectionTitle');
    expect(html).not.toContain('ruleEditor.dnr.responseHeaders.sectionTitle');
  });

  it('标签页多选下拉实时过滤支持 #id、标题、URL 与 -1 非标签页关键字', () => {
    /** 模拟已打开的浏览器标签页列表。 */
    const openTabs = [
      { id: 12, title: 'GitHub Dashboard', url: 'https://github.com/' },
      { id: 42, title: 'API 文档', url: 'https://docs.example.com/api' },
    ];
    /** `-1` 置顶项的本地化关键字。 */
    const nonTabKeywords = ['非标签页请求（后台 / SW）', '非标签页'];

    expect(filterTabSelectOptions('', openTabs, nonTabKeywords)).toEqual({
      showNonTab: true,
      matchedTabs: openTabs,
    });
    expect(filterTabSelectOptions('-1', openTabs, nonTabKeywords)).toEqual({
      showNonTab: true,
      matchedTabs: [],
    });
    expect(filterTabSelectOptions('非标签页', openTabs, nonTabKeywords)).toEqual({
      showNonTab: true,
      matchedTabs: [],
    });
    expect(filterTabSelectOptions('#42', openTabs, nonTabKeywords)).toEqual({
      showNonTab: false,
      matchedTabs: [openTabs[1]],
    });
    expect(filterTabSelectOptions('github.com', openTabs, nonTabKeywords)).toEqual({
      showNonTab: false,
      matchedTabs: [openTabs[0]],
    });
    expect(filterTabSelectOptions('not-found-xyz', openTabs, nonTabKeywords)).toEqual({
      showNonTab: false,
      matchedTabs: [],
    });
  });

  it('错误路径解析正确识别全部隐藏高级字段（含 priority、isUrlFilterCaseSensitive 与 resourceTypes）及逐级前缀回退', () => {
    expect(isAdvancedDnrField('dnr.priority')).toBe(true);
    expect(isAdvancedDnrField('dnr.condition.isUrlFilterCaseSensitive')).toBe(true);
    expect(isAdvancedDnrField('dnr.condition.resourceTypes')).toBe(true);
    expect(isAdvancedDnrField('dnr.condition.resourceTypes[0]')).toBe(true);
    expect(isAdvancedDnrField('dnr.condition.excludedResourceTypes')).toBe(true);
    expect(isAdvancedDnrField('dnr.condition.topDomains[0]')).toBe(true);
    expect(isAdvancedDnrField('dnr.condition.tabIds[1]')).toBe(true);
    expect(isAdvancedDnrField('dnr.condition.responseHeaders[0].values[0]')).toBe(true);
    expect(isAdvancedDnrField('dnr.condition.urlFilter')).toBe(false);
    expect(isAdvancedDnrField('dnr.action.type')).toBe(false);
    expect(hasAdvancedDnrFieldError({ field: 'dnr.priority', message: 'err' })).toBe(true);
    expect(hasAdvancedDnrFieldError({ field: 'dnr.condition.resourceTypes', message: 'err' })).toBe(
      true,
    );
    expect(
      hasAdvancedDnrFieldError({ field: 'dnr.condition.excludedResourceTypes', message: 'err' }),
    ).toBe(true);
    expect(hasAdvancedDnrFieldError({ field: 'dnr.condition.urlFilter', message: 'err' })).toBe(
      false,
    );
    expect(hasAdvancedDnrFieldError(null)).toBe(false);

    /** 模拟已注册的容器锚点节点。 */
    const actionHeadersNode = {} as HTMLElement;
    /** 模拟字段锚点映射表。 */
    const refs: Record<string, HTMLElement | null> = {
      'dnr.action.requestHeaders': actionHeadersNode,
    };
    expect(resolveErrorScrollTarget(refs, 'dnr.action.requestHeaders[2].header')).toBe(
      actionHeadersNode,
    );
    expect(resolveErrorScrollTarget(refs, 'dnr.unknown.path')).toBeNull();
  });

  it('高级字段计数将前导零默认优先级（如 "01"）归一化为默认，不误计为自定义项', () => {
    /** 无额外高级字段的基础 DNR 规则。 */
    const baseRule: DnrRule = {
      id: 'dnr-prio-norm',
      name: '优先级归一化',
      enabled: true,
      channel: RuleExecutionChannel.Dnr,
      dnr: {
        id: 1009,
        action: { type: DnrRuleActionType.Block },
        condition: { urlFilter: '||example.com^' },
      },
    };
    /** 基础草稿槽位。 */
    const baseSlots = createDnrDraftSlots(baseRule);
    /** 输入前导零 `"01"` 时的静态 HTML（等同默认 `1`，底栏不应展示已配徽标）。 */
    const leadingZeroHtml = renderRuleEditorMarkup(baseRule, {
      initialDnrSlots: { ...baseSlots, priorityText: '01' },
    });
    expect(leadingZeroHtml).not.toContain('data-dnr-advanced-count=');
    /** 输入非法 `"0"` 时的静态 HTML（底栏应同步计入 `1` 以便提示存在待校验值）。 */
    const invalidZeroHtml = renderRuleEditorMarkup(baseRule, {
      initialDnrSlots: { ...baseSlots, priorityText: '0' },
    });
    expect(invalidZeroHtml).toContain('data-dnr-advanced-count="1"');
    /** 输入自定义 `"2"` 时的静态 HTML（底栏应同步计入 `1`）。 */
    const customPriorityHtml = renderRuleEditorMarkup(baseRule, {
      initialDnrSlots: { ...baseSlots, priorityText: '2' },
    });
    expect(customPriorityHtml).toContain('data-dnr-advanced-count="1"');
  });

  it('detectDnrBrowserCapabilities 正确覆盖 RuleConditionKeys、Chromium 主版本、多 brand 与 SSR 默认分支', () => {
    // 1. API 特性探测优先于旧 UA 字符串
    expect(
      detectDnrBrowserCapabilities({
        ruleConditionKeys: {
          RESPONSE_HEADERS: 'responseHeaders',
          TOP_DOMAINS: 'topDomains',
        },
        userAgent: 'Mozilla/5.0 Chrome/120.0.0.0 Safari/537.36',
      }),
    ).toEqual({ responseHeaders: true, topDomains: true });
    expect(
      detectDnrBrowserCapabilities({
        ruleConditionKeys: { RESPONSE_HEADERS: 'responseHeaders' },
      }),
    ).toEqual({ responseHeaders: true, topDomains: false });

    // 2. Chrome 145 以下无 RuleConditionKeys 枚举时回退版本号，切勿把 responseHeaders 误判为 false
    expect(
      detectDnrBrowserCapabilities({ userAgent: 'Mozilla/5.0 Chrome/123.0.0.0 Safari/537.36' }),
    ).toEqual({ responseHeaders: false, topDomains: false });
    expect(
      detectDnrBrowserCapabilities({ userAgent: 'Mozilla/5.0 Chrome/127.0.6533.100 Safari/537.36' }),
    ).toEqual({ responseHeaders: false, topDomains: false });
    expect(
      detectDnrBrowserCapabilities({ userAgent: 'Mozilla/5.0 Chrome/128.0.0.0 Safari/537.36' }),
    ).toEqual({ responseHeaders: true, topDomains: false });
    expect(
      detectDnrBrowserCapabilities({ userAgent: 'Mozilla/5.0 Chromium/144.0.0.0 Safari/537.36' }),
    ).toEqual({ responseHeaders: true, topDomains: false });
    expect(
      detectDnrBrowserCapabilities({ userAgent: 'Mozilla/5.0 Chrome/145.0.0.0 Safari/537.36' }),
    ).toEqual({ responseHeaders: true, topDomains: true });

    // 3. 多 brand Client Hints 仅取 Chromium / Google Chrome，忽略 Opera/Edge/Vivaldi 自身版本号
    expect(
      detectDnrBrowserCapabilities({
        userAgentData: {
          brands: [
            { brand: 'Not/A)Brand', version: '99' },
            { brand: 'Opera', version: '114' },
            { brand: 'Chromium', version: '128' },
          ],
        },
      }),
    ).toEqual({ responseHeaders: true, topDomains: false });
    expect(
      detectDnrBrowserCapabilities({
        userAgentData: {
          brands: [
            { brand: 'Vivaldi', version: '7.0' },
            { brand: 'Google Chrome', version: '145' },
          ],
        },
      }),
    ).toEqual({ responseHeaders: true, topDomains: true });
    expect(
      detectDnrBrowserCapabilities({
        userAgentData: {
          brands: [
            { brand: 'Microsoft Edge', version: '127' },
            { brand: 'Chromium', version: '127' },
          ],
        },
      }),
    ).toEqual({ responseHeaders: false, topDomains: false });
    // brands 为空时回退 userAgent
    expect(
      detectDnrBrowserCapabilities({
        userAgentData: { brands: [] },
        userAgent: 'Mozilla/5.0 Chrome/144.0.0.0 Safari/537.36',
      }),
    ).toEqual({ responseHeaders: true, topDomains: false });

    // 4. SSR / 无法探测环境默认全部支持
    expect(detectDnrBrowserCapabilities({})).toEqual({ responseHeaders: true, topDomains: true });
    expect(detectDnrBrowserCapabilities()).toEqual({ responseHeaders: true, topDomains: true });
  });

  it('低版本浏览器自动隐藏空高版本字段；高版本导入规则已有值时展示只读警告条并保留计数，高版本零版本徽标', () => {
    /** 低版本不支持两项高版本字段的能力快照（模拟 Chrome 123–127）。 */
    const legacyCaps: DnrBrowserCapabilities = { responseHeaders: false, topDomains: false };
    /** 仅支持响应头的能力快照（模拟 Chrome 128–144）。 */
    const midCaps: DnrBrowserCapabilities = { responseHeaders: true, topDomains: false };
    /** 未配置高版本字段的基础规则。 */
    const emptyRule: DnrRule = {
      id: 'dnr-cap-empty',
      name: '基础拦截',
      enabled: true,
      channel: RuleExecutionChannel.Dnr,
      dnr: {
        id: 1010,
        action: { type: DnrRuleActionType.Block },
        condition: { urlFilter: '||example.com^' },
      },
    };
    /** 低版本展开态 HTML：彻底隐藏空 `topDomains` 与 `responseHeaders` 且不展示警告条。 */
    const legacyEmptyHtml = renderDnrEditorMarkup(emptyRule, {
      showAllFields: true,
      browserCapabilities: legacyCaps,
    });
    expect(legacyEmptyHtml).not.toContain('data-dnr-field="condition.topDomains"');
    expect(legacyEmptyHtml).not.toContain('data-dnr-field="condition.excludedTopDomains"');
    expect(legacyEmptyHtml).not.toContain('data-dnr-field="condition.responseHeaders"');
    expect(legacyEmptyHtml).not.toContain('data-dnr-field="condition.excludedResponseHeaders"');
    expect(legacyEmptyHtml).not.toContain('data-dnr-unsupported-field=');
    expect(
      renderRuleEditorMarkup(emptyRule, { browserCapabilities: legacyCaps }),
    ).not.toContain('data-dnr-advanced-count=');

    /** Chrome 128–144 展开态 HTML：正常渲染可编辑 `responseHeaders`（无版本徽标），隐藏空 `topDomains`。 */
    const midEmptyHtml = renderDnrEditorMarkup(emptyRule, {
      showAllFields: true,
      browserCapabilities: midCaps,
    });
    expect(midEmptyHtml).toContain('data-dnr-field="condition.responseHeaders"');
    expect(midEmptyHtml).toContain('ruleEditor.dnr.responseHeaders.addInclude');
    expect(midEmptyHtml).not.toContain('Chrome 128+');
    expect(midEmptyHtml).not.toContain('data-dnr-field="condition.topDomains"');

    /** 高版本导入规则（4 项高版本字段均有值）。 */
    const importedRule: DnrRule = {
      id: 'dnr-cap-imported',
      name: '高版本导入规则',
      enabled: true,
      channel: RuleExecutionChannel.Dnr,
      dnr: {
        id: 1011,
        action: { type: DnrRuleActionType.Block },
        condition: {
          topDomains: ['portal.example.com'],
          excludedTopDomains: ['sandbox.example.com'],
          responseHeaders: [{ header: 'content-type', values: ['application/json'] }],
          excludedResponseHeaders: [{ header: 'x-skip' }],
        },
      },
    };
    /** 低版本收起态仍计入 4 项已配高级字段（渲染于底栏左侧）。 */
    const legacyCollapsedHtml = renderRuleEditorMarkup(importedRule, {
      browserCapabilities: legacyCaps,
    });
    expect(legacyCollapsedHtml).toContain('data-dnr-advanced-count="4"');

    /** 低版本展开态渲染只读警告条与移除按钮，不渲染可编辑新增按钮，且不丢失原值。 */
    const legacyPopulatedHtml = renderDnrEditorMarkup(importedRule, {
      showAllFields: true,
      browserCapabilities: legacyCaps,
    });
    expect(legacyPopulatedHtml).toContain('data-dnr-unsupported-field="topDomains"');
    expect(legacyPopulatedHtml).toContain('data-dnr-unsupported-field="responseHeaders"');
    expect(legacyPopulatedHtml).toContain('ruleEditor.dnr.common.unsupportedFieldNotice');
    expect(legacyPopulatedHtml).toContain('ruleEditor.dnr.common.removeField');
    expect(legacyPopulatedHtml).toContain('portal.example.com');
    expect(legacyPopulatedHtml).toContain('sandbox.example.com');
    expect(legacyPopulatedHtml).toContain('content-type');
    expect(legacyPopulatedHtml).toContain('x-skip');
    expect(legacyPopulatedHtml).not.toContain('ruleEditor.dnr.responseHeaders.addInclude');

    // 验证常规文案中无残留 Chrome 版本号或底层 API 名称
    /** 扁平化 `zh-CN` 与 `en` 下 `ruleEditor.dnr` 文案用于正则断言。 */
    const serializedLocales = JSON.stringify([zhCnLocale.ruleEditor.dnr, enLocale.ruleEditor.dnr]);
    expect(serializedLocales).not.toMatch(/Chrome\s*\d+/i);
    expect(serializedLocales).not.toContain('updateDynamicRules');
    expect(serializedLocales).not.toContain('updateSessionRules');
  });

  it('规则预览可点击文档气泡、停靠态关闭分栏、资源类型快捷预设区隔、等宽防抖动与 14 项高级计数完整生效', () => {
    // 1. 本地化文案与官方 DNR Rule 文档 URL 常量校验，确认废弃 `toggleSplit` 已清理
    expect(DNR_RULE_DOC_URL).toBe(
      'https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest#type-Rule',
    );
    expect(zhCnLocale.ruleEditor.jsonPreview.title).toBe('规则预览');
    expect(enLocale.ruleEditor.jsonPreview.title).toBe('Rule preview');
    expect('toggleSplit' in zhCnLocale.ruleEditor.jsonPreview).toBe(false);
    expect('toggleSplit' in enLocale.ruleEditor.jsonPreview).toBe(false);

    /** 展开态的官方规则文档轻气泡 HTML。 */
    const popoverHtml = renderToStaticMarkup(
      createElement(DnrRuleDocPopover, { placement: 'bottom', align: 'center', defaultOpen: true }),
    );
    expect(popoverHtml).toContain(`href="${DNR_RULE_DOC_URL}"`);
    expect(popoverHtml).toContain('target="_blank"');
    expect(popoverHtml).toContain('rel="noopener noreferrer"');
    expect(popoverHtml).toContain('ruleEditor.jsonPreview.docHint');
    expect(popoverHtml).toContain('ruleEditor.jsonPreview.docLinkLabel');
    expect(popoverHtml).toContain('left-1/2 -translate-x-1/2');

    // 2. 配置 `resourceTypes` 与 `requestMethods` 时的折叠隐藏、计数与展开态预设/等宽防抖动样式
    /** 含 `resourceTypes` 与 `requestMethods` 的拦截规则。 */
    const typedRule: DnrRule = {
      id: 'dnr-typed-preview',
      name: '资源类型与方法',
      enabled: true,
      channel: RuleExecutionChannel.Dnr,
      dnr: {
        id: 1012,
        action: { type: DnrRuleActionType.Block },
        condition: {
          urlFilter: '||api.example.com^',
          resourceTypes: [DnrResourceType.XmlHttpRequest],
          requestMethods: [DnrRequestMethod.Post],
        },
      },
    };
    /** 含 `resourceTypes` 错误时的整窗折叠态 HTML（底栏左侧同步展示计数 `1` 与含错红点）。 */
    const collapsedDialogHtml = renderRuleEditorMarkup(typedRule, {
      externalError: { field: 'dnr.condition.resourceTypes', message: 'empty resource types' },
    });
    /** 含错折叠态底栏 HTML 片段。 */
    const typedFooterSlice = collapsedDialogHtml.slice(
      collapsedDialogHtml.indexOf('data-rule-editor-footer=""'),
    );
    expect(typedFooterSlice).toContain('data-dnr-advanced-count="1"');
    expect(typedFooterSlice).toContain('data-dnr-advanced-error-dot=""');

    /** 默认折叠态 HTML（开启右侧分栏预览）。 */
    const collapsedSplitHtml = renderDnrEditorMarkup(typedRule, {
      splitPreview: true,
      error: { field: 'dnr.condition.resourceTypes', message: 'empty resource types' },
    });
    expect(collapsedSplitHtml).not.toContain('data-dnr-field="condition.resourceTypes"');
    expect(collapsedSplitHtml).not.toContain('data-dnr-resource-presets=""');
    // 停靠态头部提供收起分栏按钮、文档气泡与 inline-grid 双态占位复制按钮
    expect(collapsedSplitHtml).toContain('data-dnr-preview-close-split=""');
    expect(collapsedSplitHtml).toContain('ruleEditor.jsonPreview.closeSplit');
    expect(collapsedSplitHtml).toContain('inline-grid');
    expect(collapsedSplitHtml).toContain('ruleEditor.jsonPreview.copy');
    expect(collapsedSplitHtml).toContain('ruleEditor.jsonPreview.copied');
    expect(collapsedSplitHtml).not.toMatch(/<button\b(?:(?!<\/button>).)*<button\b/s);

    /** `excludedResourceTypes: []` 同样属于 `resourceTypeMode !== 'default'`，应计入底栏高级配置数。 */
    const excludedEmptyRule: DnrRule = {
      ...typedRule,
      id: 'dnr-excluded-empty',
      dnr: {
        id: 1013,
        action: { type: DnrRuleActionType.Block },
        condition: {
          urlFilter: '||example.com^',
          excludedResourceTypes: [],
        },
      },
    };
    expect(renderRuleEditorMarkup(excludedEmptyRule)).toContain('data-dnr-advanced-count="1"');

    /** 展开高级配置后的 HTML：展示扁平 Level 2 资源类型、纯文本快捷预设条与恒定边框多选芯片。 */
    const expandedHtml = renderDnrEditorMarkup(typedRule, { showAllFields: true });
    expect(expandedHtml).toContain('data-dnr-level="2" data-dnr-field="condition.resourceTypes"');
    expect(expandedHtml).toContain('data-dnr-resource-presets=""');
    expect(expandedHtml).toContain('ruleEditor.dnr.typeMethod.presetsLabel');
    /** 快捷预设条 HTML 片段。 */
    const presetsMatch = expandedHtml.match(
      /<div data-dnr-resource-presets=""[\s\S]*?<\/div>/,
    );
    /** 快捷预设条匹配文本。 */
    const presetsHtml = presetsMatch?.[0] ?? '';
    for (const presetId of ['all-with-main-frame', 'api', 'navigation', 'static']) {
      expect(presetsHtml).toContain(`data-dnr-preset="${presetId}"`);
    }
    expect(presetsHtml).not.toContain('rounded-full');
    expect(presetsHtml).not.toContain('border-border');
    expect(presetsHtml).toContain('font-normal');
    // 选中态芯片补 1px `border-transparent`，与未选中 `outline` 保持恒定盒宽（Button 先输出 class 再展开 aria-pressed）
    expect(expandedHtml).toMatch(
      /<button class="[^"]*\bborder\b[^"]*\bborder-transparent\b[^"]*"[^>]*aria-pressed="true"[^>]*>xmlhttprequest<\/button>/,
    );
    expect(expandedHtml).toMatch(
      /<button class="[^"]*\bborder\b[^"]*"[^>]*aria-pressed="false"[^>]*>script<\/button>/,
    );
    expect(expandedHtml).toMatch(
      /<button class="[^"]*\bborder\b[^"]*\bborder-transparent\b[^"]*"[^>]*aria-pressed="true"[^>]*>POST<\/button>/,
    );

    // 3. `allowAllRequests` 锁定态展开后隐藏常规 4 项预设，仅保留 `main_frame + sub_frame` 动作链接
    /** `allowAllRequests` 规则。 */
    const allowAllRule: DnrRule = {
      id: 'dnr-allow-all',
      name: '放行子请求',
      enabled: true,
      channel: RuleExecutionChannel.Dnr,
      dnr: {
        id: 1014,
        action: { type: DnrRuleActionType.AllowAllRequests },
        condition: {
          urlFilter: '||trusted.example.com^',
          resourceTypes: [...DNR_ALLOW_ALL_REQUESTS_RESOURCE_TYPES],
        },
      },
    };
    /** `allowAllRequests` 展开态 HTML。 */
    const allowAllExpandedHtml = renderDnrEditorMarkup(allowAllRule, { showAllFields: true });
    expect(allowAllExpandedHtml).not.toContain('data-dnr-preset=');
    expect(allowAllExpandedHtml).toContain('ruleEditor.dnr.action.allowAllRequestsPreset');

    // 4. 全部 14 项高级字段同时配置时，折叠计数徽标应为 14
    /** 填满全部 14 项高级字段的 DNR 规则。 */
    const fullAdvancedRule: DnrRule = {
      id: 'dnr-full-advanced',
      name: '全量高级字段',
      enabled: true,
      channel: RuleExecutionChannel.Dnr,
      dnr: {
        id: 1015,
        priority: 10,
        action: {
          type: DnrRuleActionType.Redirect,
          redirect: { transform: { port: '' } },
        },
        condition: {
          urlFilter: '||example.com^',
          isUrlFilterCaseSensitive: true,
          excludedResourceTypes: [],
          requestDomains: ['a.example.com'],
          excludedRequestDomains: ['b.example.com'],
          initiatorDomains: ['c.example.com'],
          excludedInitiatorDomains: ['d.example.com'],
          domainType: DnrDomainType.FirstParty,
          topDomains: ['e.example.com'],
          excludedTopDomains: ['f.example.com'],
          tabIds: [1],
          excludedTabIds: [2],
          responseHeaders: [{ header: 'x-a' }],
          excludedResponseHeaders: [{ header: 'x-b' }],
        },
      },
    };
    /** 全量高级字段折叠态 HTML（底栏同步计数应为 14）。 */
    const fullAdvancedHtml = renderRuleEditorMarkup(fullAdvancedRule);
    expect(fullAdvancedHtml).toContain('data-dnr-advanced-count="14"');
    // URL 变换的「移除原值」按钮在激活态同样补 `border-transparent` 维持恒定盒宽
    expect(fullAdvancedHtml).toMatch(
      /<button class="[^"]*\bborder\b[^"]*\bborder-transparent\b[^"]*"[^>]*aria-pressed="true"/,
    );

    // 5. `MethodPicker` 选中态按钮同样保留 `border` + `border-transparent`
    /** 仅选中 GET 的页面补丁规则草稿。 */
    const methodDraft: RequestPagePatchRule = {
      id: 'pp-methods',
      name: '方法按钮防抖动',
      enabled: true,
      channel: RuleExecutionChannel.PagePatch,
      pagePatch: {
        target: PagePatchTarget.Request,
        condition: {
          matchType: MatchType.Contains,
          pattern: '/api',
          methods: [HttpMethod.Get],
        },
        actions: [],
      },
    };
    /** 方法选择器静态 HTML。 */
    const methodPickerHtml = renderToStaticMarkup(
      createElement(MethodPicker, {
        draft: methodDraft,
        onToggle: vi.fn(),
        onSelectAll: vi.fn(),
      }),
    );
    expect(methodPickerHtml).toMatch(
      /class="[^"]*\bborder\b[^"]*\bborder-transparent\b[^"]*"[^>]*>GET<\/button>/,
    );
  });

  it('guessDnrTestUrl 对单斜杠路径与相对片段补全占位域名而非当作主机名', () => {
    expect(
      guessDnrTestUrl({
        id: 1000,
        action: { type: DnrRuleActionType.Block },
        condition: { urlFilter: '/assets/tracker.svg' },
      }),
    ).toBe('https://example.com/assets/tracker.svg');
    expect(
      guessDnrTestUrl({
        id: 1001,
        action: { type: DnrRuleActionType.Block },
        condition: { urlFilter: '/assets/tracker.svg', requestDomains: ['cdn.demo.test'] },
      }),
    ).toBe('https://cdn.demo.test/assets/tracker.svg');
    expect(
      guessDnrTestUrl({
        id: 1002,
        action: { type: DnrRuleActionType.Block },
        condition: { urlFilter: '//cdn.demo.test/app.js' },
      }),
    ).toBe('https://cdn.demo.test/app.js');
    expect(
      guessDnrTestUrl({
        id: 1003,
        action: { type: DnrRuleActionType.Block },
        condition: { urlFilter: '||127.0.0.1:4317/api/echo' },
      }),
    ).toBe('https://127.0.0.1:4317/api/echo');
    expect(
      guessDnrTestUrl({
        id: 1004,
        action: { type: DnrRuleActionType.Block },
        condition: { urlFilter: '*/api/users' },
      }),
    ).toBe('https://example.com/api/users');
    expect(
      guessDnrTestUrl({
        id: 1005,
        action: { type: DnrRuleActionType.Block },
        condition: { urlFilter: '?debug=1' },
      }),
    ).toBe('https://example.com/?debug=1');
    expect(
      guessDnrTestUrl({
        id: 1006,
        action: { type: DnrRuleActionType.Block },
        condition: { urlFilter: 'tracker' },
      }),
    ).toBe('https://example.com/tracker');
    expect(
      guessDnrTestUrl({
        id: 1007,
        action: { type: DnrRuleActionType.Block },
        condition: { regexFilter: '^https://api\\.example\\.com/v2/(.*)$' },
      }),
    ).toBe('https://api.example.com/v2/');
    expect(
      guessDnrTestUrl({
        id: 1008,
        action: { type: DnrRuleActionType.Block },
        condition: { regexFilter: '^/api/users\\.json$' },
      }),
    ).toBe('https://example.com/api/users.json');
    /** `DnrMatchTester` 触发器渲染产物（确保组件导出保持正常）。 */
    const triggerHtml = renderToStaticMarkup(
      createElement(DnrMatchTester, {
        dnr: {
          id: 1009,
          action: { type: DnrRuleActionType.Block },
          condition: { urlFilter: '/assets/tracker.svg' },
        },
      }),
    );
    expect(triggerHtml).toContain('ruleEditor.matchTester.trigger');
  });
});
