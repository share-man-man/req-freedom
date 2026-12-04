import { useMemo } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import {
  BodyMatchType,
  HeaderOperation,
  HeaderTarget,
  InsertScriptCodeType,
  InsertScriptTiming,
  MatchType,
  MockBodyType,
  MockResponseMode,
  NetworkThrottlePreset,
  RequestBodyMode,
  RequestBodySourceMode,
  RuleActionType,
  RuleExecutionChannel,
  RuleHitSkipReason,
  RuleScopeType,
} from '@req-freedom/shared';
import { RuleTemplateCategory } from '@/utils/templates';

/**
 * 把规则的请求方法列表格式化成展示文案。
 *
 * 空数组在协议里表示「不限方法」，各处展示都要还原成「全部」文案，故收敛在此。
 * @param t 当前语言下的翻译函数
 * @param methods 规则上的请求方法列表
 * @returns 用 ` / ` 连接的方法名，或「全部」文案
 */
export function formatRuleMethods(t: TFunction, methods: readonly string[]): string {
  return methods.length > 0 ? methods.join(' / ') : t('ruleEditor.methodPicker.all');
}

/**
 * 按当前语言构建全部枚举展示名 Record。
 *
 * 纯函数场景（如校验器、摘要文案生成）可直接传入 `t` 调用；
 * React 组件请优先使用 `useLabels()`，按 `t` 引用记忆化避免高频列表反复构造对象。
 * @param t 当前语言下的翻译函数
 * @returns 各枚举 → 展示文案的映射集合
 */
export function getLabels(t: TFunction) {
  /** 静态 Mock 响应体类型的展示名，同时供代码编辑器语言名映射复用。 */
  const mockBodyTypeLabels: Record<MockBodyType, string> = {
    [MockBodyType.Json]: 'JSON',
    [MockBodyType.Text]: t('label.mockBodyType.text'),
    [MockBodyType.Html]: 'HTML',
    [MockBodyType.Xml]: 'XML',
    [MockBodyType.JavaScript]: 'JavaScript',
    [MockBodyType.Css]: 'CSS',
  };

  return {
    /** 规则执行通道的简短展示名（用于规则行、模板卡片徽标）。 */
    RULE_EXECUTION_CHANNEL_LABELS: {
      [RuleExecutionChannel.Dnr]: 'DNR',
      [RuleExecutionChannel.PagePatch]: t('templateLibrary.channelPagePatch'),
    } satisfies Record<RuleExecutionChannel, string>,

    /** 规则执行通道的完整展示名（用于工具栏筛选下拉）。 */
    RULE_EXECUTION_CHANNEL_FILTER_LABELS: {
      [RuleExecutionChannel.Dnr]: t('dashboard.toolbar.channelDnr'),
      [RuleExecutionChannel.PagePatch]: t('dashboard.toolbar.channelPagePatch'),
    } satisfies Record<RuleExecutionChannel, string>,

    /** 常用规则模板归类的展示名。 */
    RULE_TEMPLATE_CATEGORY_LABELS: {
      [RuleTemplateCategory.Cors]: t('label.ruleTemplateCategory.cors'),
      [RuleTemplateCategory.Cache]: t('label.ruleTemplateCategory.cache'),
      [RuleTemplateCategory.Protocol]: t('label.ruleTemplateCategory.protocol'),
      [RuleTemplateCategory.UserAgent]: t('label.ruleTemplateCategory.userAgent'),
    } satisfies Record<RuleTemplateCategory, string>,

    /** 规则动作类型的展示名。 */
    RULE_ACTION_TYPE_LABELS: {
      [RuleActionType.Block]: t('label.ruleActionType.block'),
      [RuleActionType.Redirect]: t('label.ruleActionType.redirect'),
      [RuleActionType.InjectParams]: t('label.ruleActionType.injectParams'),
      [RuleActionType.ModifyHeaders]: t('label.ruleActionType.modifyHeaders'),
      [RuleActionType.MockResponse]: t('label.ruleActionType.mockResponse'),
      [RuleActionType.Delay]: t('label.ruleActionType.delay'),
      [RuleActionType.ModifyRequest]: t('label.ruleActionType.modifyRequest'),
      [RuleActionType.InsertScript]: t('label.ruleActionType.insertScript'),
    } satisfies Record<RuleActionType, string>,

    /** 规则匹配上却未能应用时，各跳过原因的展示名。 */
    RULE_HIT_SKIP_REASON_LABELS: {
      [RuleHitSkipReason.OpaqueResponse]: t('label.ruleHitSkipReason.opaqueResponse'),
      [RuleHitSkipReason.SyncXhr]: t('label.ruleHitSkipReason.syncXhr'),
    } satisfies Record<RuleHitSkipReason, string>,

    /** 请求体改写模式的展示名。 */
    REQUEST_BODY_MODE_LABELS: {
      [RequestBodyMode.Replace]: t('label.requestBodyMode.replace'),
      [RequestBodyMode.MergeJson]: t('label.requestBodyMode.mergeJson'),
    } satisfies Record<RequestBodyMode, string>,

    /** 请求体内容来源的展示名。 */
    REQUEST_BODY_SOURCE_MODE_LABELS: {
      [RequestBodySourceMode.Static]: t('label.requestBodySourceMode.static'),
      [RequestBodySourceMode.Dynamic]: t('label.requestBodySourceMode.dynamic'),
    } satisfies Record<RequestBodySourceMode, string>,

    /** Mock 响应生成方式的展示名。 */
    MOCK_RESPONSE_MODE_LABELS: {
      [MockResponseMode.Static]: t('label.mockResponseMode.static'),
      [MockResponseMode.Dynamic]: t('label.mockResponseMode.dynamic'),
    } satisfies Record<MockResponseMode, string>,

    /** 静态 Mock 响应体类型的展示名。 */
    MOCK_BODY_TYPE_LABELS: mockBodyTypeLabels,

    /** 内嵌代码编辑器支持语言的展示名（复用 MockBodyType 映射）。 */
    CODE_EDITOR_LANGUAGE_LABELS: {
      json: mockBodyTypeLabels[MockBodyType.Json],
      javascript: mockBodyTypeLabels[MockBodyType.JavaScript],
      css: mockBodyTypeLabels[MockBodyType.Css],
      text: mockBodyTypeLabels[MockBodyType.Text],
    } as const,

    /** 网络限速档位的展示文案。 */
    NETWORK_THROTTLE_PRESET_LABELS: {
      [NetworkThrottlePreset.Fast3G]: 'Fast 3G',
      [NetworkThrottlePreset.Slow3G]: 'Slow 3G',
      [NetworkThrottlePreset.Custom]: t('label.networkThrottlePreset.custom'),
    } satisfies Record<NetworkThrottlePreset, string>,

    /** 注入代码类型的展示名。 */
    INSERT_SCRIPT_CODE_TYPE_LABELS: {
      [InsertScriptCodeType.JavaScript]: 'JavaScript',
      [InsertScriptCodeType.Css]: 'CSS',
    } satisfies Record<InsertScriptCodeType, string>,

    /** 注入时机的展示名。 */
    INSERT_SCRIPT_TIMING_LABELS: {
      [InsertScriptTiming.DocumentStart]: t('label.insertScriptTiming.documentStart'),
      [InsertScriptTiming.DocumentEnd]: t('label.insertScriptTiming.documentEnd'),
    } satisfies Record<InsertScriptTiming, string>,

    /** 请求体匹配方式的展示名。 */
    BODY_MATCH_TYPE_LABELS: {
      [BodyMatchType.Contains]: t('label.bodyMatchType.contains'),
      [BodyMatchType.Regex]: t('label.bodyMatchType.regex'),
      [BodyMatchType.GraphQlOperation]: t('label.bodyMatchType.graphqlOperation'),
    } satisfies Record<BodyMatchType, string>,

    /** 请求体匹配值输入框的占位提示，随匹配方式变化。 */
    BODY_MATCH_VALUE_PLACEHOLDERS: {
      [BodyMatchType.Contains]: t('label.bodyMatchValuePlaceholder.contains'),
      [BodyMatchType.Regex]: t('label.bodyMatchValuePlaceholder.regex'),
      [BodyMatchType.GraphQlOperation]: t('label.bodyMatchValuePlaceholder.graphqlOperation'),
    } satisfies Record<BodyMatchType, string>,

    /** 规则作用域类型的展示名。 */
    RULE_SCOPE_TYPE_LABELS: {
      [RuleScopeType.AllTabs]: t('label.ruleScopeType.allTabs'),
      [RuleScopeType.Tab]: t('label.ruleScopeType.tab'),
      [RuleScopeType.Window]: t('label.ruleScopeType.window'),
      [RuleScopeType.TabGroup]: t('label.ruleScopeType.tabGroup'),
    } satisfies Record<RuleScopeType, string>,

    /** 作用域为空（未选择任何目标对象）时各类型的提示文案。 */
    RULE_SCOPE_EMPTY_HINTS: {
      [RuleScopeType.AllTabs]: '',
      [RuleScopeType.Tab]: t('label.ruleScopeEmptyHint.tab'),
      [RuleScopeType.Window]: t('label.ruleScopeEmptyHint.window'),
      [RuleScopeType.TabGroup]: t('label.ruleScopeEmptyHint.tabGroup'),
    } satisfies Record<RuleScopeType, string>,

    /** 匹配方式的展示名。 */
    MATCH_TYPE_LABELS: {
      [MatchType.Contains]: t('label.matchType.contains'),
      [MatchType.Equals]: t('label.matchType.equals'),
      [MatchType.Wildcard]: t('label.matchType.wildcard'),
      [MatchType.Regex]: t('label.matchType.regex'),
    } satisfies Record<MatchType, string>,

    /** Header 作用目标的展示名。 */
    HEADER_TARGET_LABELS: {
      [HeaderTarget.Request]: t('label.headerTarget.request'),
      [HeaderTarget.Response]: t('label.headerTarget.response'),
    } satisfies Record<HeaderTarget, string>,

    /** Header 操作的展示名。 */
    HEADER_OPERATION_LABELS: {
      [HeaderOperation.Set]: t('label.headerOperation.set'),
      [HeaderOperation.Append]: t('label.headerOperation.append'),
      [HeaderOperation.Remove]: t('label.headerOperation.remove'),
    } satisfies Record<HeaderOperation, string>,
  };
}

/**
 * 记忆化获取当前语言下的全部枚举展示名映射，供 React 组件直接消费。
 * @returns 按 `t` 记忆化的枚举文案集合
 */
export function useLabels() {
  const { t } = useTranslation();
  return useMemo(() => getLabels(t), [t]);
}
