import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { createActionValues, isAllUrlsRule, normalizeRuleDraft } from '@req-freedom/core';
import type { Rule, RuleAction } from '@req-freedom/shared';
import {
  ALL_URLS_PATTERN,
  HeaderOperation,
  HttpMethod,
  MatchType,
  MockResponseMode,
  RuleActionType,
  RuleExecutionChannel,
} from '@req-freedom/shared';
import { ActionWorkbench } from './ActionWorkbench';
import { toDnrCondition } from '@/runtime/dnr/dnr';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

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
  return renderToStaticMarkup(
    createElement(ActionWorkbench, {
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

describe('全部 URL DNR 条件编译衔接', () => {
  it('归一化后的全部 URL 规则可编译为对应的 DNR condition', () => {
    /** 无方法限制的全部 URL 规则。 */
    const allMethodsRule: Rule = normalizeRuleDraft({
      id: 'all-urls',
      name: '  全局规则  ',
      enabled: true,
      channel: RuleExecutionChannel.Dnr,
      matchType: MatchType.Wildcard,
      pattern: ALL_URLS_PATTERN,
      methods: [],
      actions: [{ type: RuleActionType.Block }],
    });
    expect(isAllUrlsRule(allMethodsRule)).toBe(true);
    expect(toDnrCondition(allMethodsRule)).toEqual({ urlFilter: ALL_URLS_PATTERN });
    expect(toDnrCondition({ ...allMethodsRule, methods: [HttpMethod.Post] })).toEqual({
      urlFilter: ALL_URLS_PATTERN,
      requestMethods: ['post'],
    });
  });
});

describe('动作工作台范式化状态与统一交互结构', () => {
  it('页面内补丁的单选与多选均不通过 label 联动表单控件，多选行不渲染删除图标', () => {
    /** 已勾选 Mock 响应的初始动作列表。 */
    const actions: RuleAction[] = [
      { type: RuleActionType.MockResponse, mode: MockResponseMode.Static, statusCode: 200, body: '{}' },
    ];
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
    expect(selectedHtml).not.toContain('ruleEditor.deleteActionSr');
    expect(selectedHtml).toContain('<fieldset class="min-w-0 border-0 p-0">');
    expect(selectedHtml).not.toContain('<fieldset disabled=""');
  });

  it('切换到未勾选的多选或单选项时，不勾选控件、右侧置灰禁用并直接展示 actionValues 中的值', () => {
    /** 含自定义 Mock 状态码的全量表单值表（当前仅勾选网络层的拦截请求）。 */
    const actionValues = createActionValues([
      { type: RuleActionType.Block },
      {
        type: RuleActionType.MockResponse,
        mode: MockResponseMode.Static,
        statusCode: 503,
        body: '{"cached":true}',
      },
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
