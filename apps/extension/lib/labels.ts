import { useMemo } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import type { DnrRegistrationIssue, RuleHitAction } from '@req-freedom/shared';
import {
  BodyMatchType,
  DnrRegistrationIssueCode,
  DnrRuleActionType,
  DnrRuleTarget,
  HeaderOperation,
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
import { RuleTemplateCategory } from '@/lib/templates';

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

/** 匹配 Chrome 原始 DNR 报错中的 `Rule with id <n>` / `Rules with ids <n...>` 片段。 */
const CHROME_DNR_RULE_ID_PATTERN =
  /\b(rules?)\s+with\s+ids?\s+\d+(?:(?:\s*,\s*(?:and\s+)?|\s+and\s+)\d+)*/gi;

/** 匹配报错文本中残留的 `rule ID #<n>` / `rule id <n>` / `rule #<n>` 内部编号片段。 */
const INLINE_DNR_RULE_ID_PATTERN = /\b(rule)(?:\s+id\s*#?|\s*#)\d+\b/gi;

/**
 * 去除浏览器原始 DNR 注册报错中的内部数字规则 ID，避免在界面透出由程序托管的 `dnr.id`。
 * @param message 浏览器或同步层记录的原始错误信息
 * @returns 脱敏后的错误文本
 */
function sanitizeDnrIssueMessage(message: string): string {
  return message
    .replace(CHROME_DNR_RULE_ID_PATTERN, (_match, noun: string) => noun)
    .replace(INLINE_DNR_RULE_ID_PATTERN, (_match, noun: string) => noun);
}

/**
 * 按结构化错误码格式化 DNR 注册失败提示文案；无错误码时回退到脱敏后的原始消息。
 * @param t 当前语言下的翻译函数
 * @param issue DNR 注册失败记录
 * @returns 面向用户的本地化失败说明
 */
export function formatDnrRegistrationIssue(t: TFunction, issue: DnrRegistrationIssue): string {
  /** 规则集名称的本地化文本。 */
  const target = issue.target ? t(`label.dnrRuleTarget.${issue.target}`) : '';
  /** 剥离内部数字规则 ID 后的错误详情。 */
  const message = sanitizeDnrIssueMessage(issue.message);
  switch (issue.code) {
    case DnrRegistrationIssueCode.DuplicateRuleId:
      // 不在常规 UI 中暴露内部 Chrome DNR 数字 ID（含原始报错中的 `#id`）
      return t('dnrIssue.duplicateRuleId', { target });
    case DnrRegistrationIssueCode.UnsupportedChromeVersion:
      return t('dnrIssue.unsupportedChromeVersion', { message });
    case DnrRegistrationIssueCode.QuotaExceeded:
      return t('dnrIssue.quotaExceeded', { message });
    case DnrRegistrationIssueCode.InvalidRegex:
      return t('dnrIssue.invalidRegex', { message });
    case DnrRegistrationIssueCode.RuleSetSyncFailed:
      return t('dnrIssue.rulesetSyncFailed', { target, message });
    case DnrRegistrationIssueCode.RegistrationRejected:
      return t('dnrIssue.registrationRejected', { message });
    default:
      return message;
  }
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

    /** DNR 规则目标执行池的展示名。 */
    DNR_RULE_TARGET_LABELS: {
      [DnrRuleTarget.Dynamic]: t('label.dnrRuleTarget.dynamic'),
      [DnrRuleTarget.Session]: t('label.dnrRuleTarget.session'),
    } satisfies Record<DnrRuleTarget, string>,

    /** 常用规则模板归类的展示名。 */
    RULE_TEMPLATE_CATEGORY_LABELS: {
      [RuleTemplateCategory.Cors]: t('label.ruleTemplateCategory.cors'),
      [RuleTemplateCategory.Cache]: t('label.ruleTemplateCategory.cache'),
      [RuleTemplateCategory.Protocol]: t('label.ruleTemplateCategory.protocol'),
      [RuleTemplateCategory.UserAgent]: t('label.ruleTemplateCategory.userAgent'),
    } satisfies Record<RuleTemplateCategory, string>,

    /** 全部 10 种规则动作（6 种 DNR 原生动作 + 4 种页面补丁动作）的展示名。 */
    RULE_ACTION_TYPE_LABELS: {
      [DnrRuleActionType.Block]: t('label.ruleActionType.block'),
      [DnrRuleActionType.Redirect]: t('label.ruleActionType.redirect'),
      [DnrRuleActionType.Allow]: t('label.ruleActionType.allow'),
      [DnrRuleActionType.UpgradeScheme]: t('label.ruleActionType.upgradeScheme'),
      [DnrRuleActionType.ModifyHeaders]: t('label.ruleActionType.modifyHeaders'),
      [DnrRuleActionType.AllowAllRequests]: t('label.ruleActionType.allowAllRequests'),
      [RuleActionType.MockResponse]: t('label.ruleActionType.mockResponse'),
      [RuleActionType.Delay]: t('label.ruleActionType.delay'),
      [RuleActionType.ModifyRequest]: t('label.ruleActionType.modifyRequest'),
      [RuleActionType.InsertScript]: t('label.ruleActionType.insertScript'),
    } satisfies Record<RuleHitAction, string>,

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

    /** 页面补丁匹配方式的展示名。 */
    MATCH_TYPE_LABELS: {
      [MatchType.Contains]: t('label.matchType.contains'),
      [MatchType.Equals]: t('label.matchType.equals'),
      [MatchType.Wildcard]: t('label.matchType.wildcard'),
      [MatchType.Regex]: t('label.matchType.regex'),
    } satisfies Record<MatchType, string>,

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
  /** 当前语言环境对应的翻译函数。 */
  const { t } = useTranslation();
  return useMemo(() => getLabels(t), [t]);
}
