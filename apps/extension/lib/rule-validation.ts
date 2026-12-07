import type { TFunction } from 'i18next';
import { browser } from 'wxt/browser';
import type { Rule } from '@req-freedom/shared';
import {
  MatchType,
  RuleExecutionChannel,
  RuleScopeType,
  RuleValidationCode,
} from '@req-freedom/shared';
import {
  ruleRequiresRegexCapturing,
  validateRuleDraft,
  validateRulePatternSync,
  type RuleValidationIssue,
} from '@req-freedom/core';

/** 校验错误：定位到具体表单项的锚点 key 与本地化提示文案。 */
export interface ValidationError {
  /** 出错字段的锚点 key，用于标红与滚动定位。'actions' / 'name' / 'pattern' / 'methods' 或 `action:<类型>`。 */
  field: string;
  /** 展示给用户的错误说明。 */
  message: string;
}

/** 作用域类型到校验名词文案键的映射。 */
const SCOPE_NOUN_KEYS: Record<Exclude<RuleScopeType, RuleScopeType.AllTabs>, string> = {
  [RuleScopeType.Tab]: 'ruleEditor.validation.scopeNoun.tab',
  [RuleScopeType.Window]: 'ruleEditor.validation.scopeNoun.window',
  [RuleScopeType.TabGroup]: 'ruleEditor.validation.scopeNoun.tabGroup',
};

/**
 * 将核心层返回的结构化校验问题转换为当前语言的错误提示。
 * @param t 当前语言下的翻译函数
 * @param issue 核心层返回的同步校验问题
 * @returns 带锚点字段与本地化消息的校验错误
 */
export function formatRuleValidationIssue(t: TFunction, issue: RuleValidationIssue): ValidationError {
  if (issue.code === RuleValidationCode.ScopeTargetRequired && issue.scopeType) {
    return {
      field: issue.field,
      message: t(`ruleEditor.validation.${issue.code}`, {
        scopeNoun: t(SCOPE_NOUN_KEYS[issue.scopeType]),
      }),
    };
  }
  return {
    field: issue.field,
    message: t(`ruleEditor.validation.${issue.code}`),
  };
}

/**
 * 同步校验规则草稿并返回本地化后的首个错误。
 * @param t 当前语言下的翻译函数
 * @param rule 待校验的规则草稿
 * @returns 首个本地化校验错误；合法时返回 null
 */
export function validateRule(t: TFunction, rule: Rule): ValidationError | null {
  /** 核心层同步校验结果。 */
  const issue = validateRuleDraft(rule);
  return issue ? formatRuleValidationIssue(t, issue) : null;
}

/**
 * 询问浏览器是否支持待保存的网络层正则。
 * @param t 当前语言下的翻译函数
 * @param rule 已归一化的规则草稿
 * @returns 浏览器明确拒绝时的错误；支持、不适用或 API 不可用时为 null
 */
async function getDnrRegexIssue(t: TFunction, rule: Rule): Promise<string | null> {
  if (
    rule.channel !== RuleExecutionChannel.Dnr ||
    rule.matchType !== MatchType.Regex ||
    !rule.pattern
  ) {
    return null;
  }
  try {
    /** 与规则注册保持一致的浏览器校验结果。 */
    const result = await browser.declarativeNetRequest.isRegexSupported({
      regex: rule.pattern,
      isCaseSensitive: false,
      requireCapturing: ruleRequiresRegexCapturing(rule),
    });
    return result.isSupported
      ? null
      : t(
          result.reason === 'memoryLimitExceeded'
            ? 'ruleEditor.dnrRegex.memoryLimitExceeded'
            : 'ruleEditor.dnrRegex.syntaxError',
        );
  } catch {
    // 浏览器缺少 API 或查询失败不等于拒绝该正则，沿用实际注册时的错误反馈。
    return null;
  }
}

/**
 * 输入期间与最终提交共用的匹配内容校验，包含网络层正则兼容性检查。
 * @param t 当前语言下的翻译函数
 * @param rule 当前规则草稿，匹配内容会按保存规则 trim
 * @returns 匹配内容的错误，不校验名称和动作等其他字段
 */
export async function validateRulePattern(
  t: TFunction,
  rule: Rule,
): Promise<ValidationError | null> {
  /** 核心层同步校验问题。 */
  const syncIssue = validateRulePatternSync(rule);
  if (syncIssue) {
    return formatRuleValidationIssue(t, syncIssue);
  }
  /** 浏览器 DNR 正则兼容性检查结果。 */
  const dnrIssue = await getDnrRegexIssue(t, { ...rule, pattern: rule.pattern.trim() });
  return dnrIssue ? { field: 'pattern', message: dnrIssue } : null;
}

/**
 * 单条与批量提交共用的最终校验，直接检查本次草稿，不复用输入期间的异步提示。
 * @param t 当前语言下的翻译函数
 * @param rule 已归一化的待保存规则
 * @returns 首个同步或浏览器校验错误
 */
export async function validateRuleForSave(
  t: TFunction,
  rule: Rule,
): Promise<ValidationError | null> {
  /** 基础表单校验结果。 */
  const validation = validateRule(t, rule);
  if (validation) {
    return validation;
  }
  return validateRulePattern(t, rule);
}
