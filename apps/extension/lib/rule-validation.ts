import type { TFunction } from 'i18next';
import { browser } from 'wxt/browser';
import type {
  DnrNativeRule,
  PagePatchDocumentCondition,
  Rule,
  RuleGroup,
} from '@req-freedom/shared';
import {
  RuleScopeType,
  RuleValidationCode,
  isDnrRule,
} from '@req-freedom/shared';
import {
  dnrRuleRequiresRegexCapturing,
  validateDnrRuleIdUniqueness,
  validateRuleDraft,
  validateRulePatternSync,
  type RuleValidationIssue,
} from '@req-freedom/core';

/** 校验错误：定位到具体表单项的锚点 key 与本地化提示文案。 */
export interface ValidationError {
  /** 出错字段的锚点 key，用于标红与滚动定位（如 `'name'`、`'pattern'`、`action:<类型>` 或 `'dnr.action.requestHeaders[0].header'`）。 */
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
 * @param rule 待校验的规则草稿（`DnrRule` 或 `PagePatchRule`）
 * @returns 首个本地化校验错误；合法时返回 `null`
 */
export function validateRule(t: TFunction, rule: Rule): ValidationError | null {
  /** 核心层同步校验结果。 */
  const issue = validateRuleDraft(rule);
  return issue ? formatRuleValidationIssue(t, issue) : null;
}

/**
 * 异步调用 `browser.declarativeNetRequest.isRegexSupported` 检查 DNR `regexFilter`。
 *
 * 关键兼容性：
 * - `RegexOptions.isCaseSensitive` 在 Chrome 中默认 `true`，而 `RuleCondition.isUrlFilterCaseSensitive`
 *   自 Chrome 118 起默认 `false`，此处必须显式传入 `dnr.condition.isUrlFilterCaseSensitive ?? false`；
 * - 只要 `action.type === 'redirect'` 且存在 `regexSubstitution`，`requireCapturing` 即传 `true`。
 * @param t 当前语言下的翻译函数
 * @param dnr DNR 原生规则配置
 * @returns 浏览器明确拒绝时返回锚定到 `dnr.condition.regexFilter` 的错误；支持、未设正则或 API 不可用时返回 `null`
 */
export async function validateDnrRegexAsync(
  t: TFunction,
  dnr: DnrNativeRule,
): Promise<ValidationError | null> {
  /** 去除首尾空白后的正则过滤表达式。 */
  const regex = dnr.condition.regexFilter?.trim();
  if (!regex) {
    return null;
  }
  try {
    /** 浏览器原生 RE2 引擎兼容性检查结果。 */
    const result = await browser.declarativeNetRequest.isRegexSupported({
      regex,
      isCaseSensitive: dnr.condition.isUrlFilterCaseSensitive ?? false,
      requireCapturing: dnrRuleRequiresRegexCapturing(dnr),
    });
    if (result.isSupported) {
      return null;
    }
    return {
      field: 'dnr.condition.regexFilter',
      message: t(
        result.reason === 'memoryLimitExceeded'
          ? 'ruleEditor.dnrRegex.memoryLimitExceeded'
          : 'ruleEditor.dnrRegex.syntaxError',
      ),
    };
  } catch {
    // 浏览器缺少 API 或查询失败不等于拒绝该正则，沿用实际注册时的错误反馈。
    return null;
  }
}

/**
 * 页面补丁规则匹配内容的即时校验（输入停顿 / 失焦共用）。
 * @param t 当前语言下的翻译函数
 * @param condition 当前页面补丁规则的 URL 匹配条件
 * @returns 匹配内容的本地化校验错误；合法时返回 `null`
 */
export async function validateRulePattern(
  t: TFunction,
  condition: Pick<PagePatchDocumentCondition, 'matchType' | 'pattern'>,
): Promise<ValidationError | null> {
  /** 核心层同步校验问题。 */
  const syncIssue = validateRulePatternSync(condition);
  return syncIssue ? formatRuleValidationIssue(t, syncIssue) : null;
}

/**
 * 单条与批量提交共用的最终校验：
 * - `DnrRule`：同步校验 →（若传入 `allGroups`）全局 `dnr.id` 唯一性校验 → `isRegexSupported` 异步校验；
 * - `PagePatchRule`：同步校验 → 匹配内容校验（保持原有行为）。
 * @param t 当前语言下的翻译函数
 * @param rule 已归一化的待保存规则
 * @param allGroups 可选的全部规则分组，用于保存时强制校验 DNR 数字 ID 全局唯一
 * @returns 首个同步或浏览器校验错误；合法时返回 `null`
 */
export async function validateRuleForSave(
  t: TFunction,
  rule: Rule,
  allGroups?: readonly RuleGroup[],
): Promise<ValidationError | null> {
  /** 基础同步校验结果。 */
  const validation = validateRule(t, rule);
  if (validation) {
    return validation;
  }
  if (isDnrRule(rule)) {
    if (allGroups !== undefined) {
      /** 跨 dynamic / session 规则集的全局 `dnr.id` 唯一性结果。 */
      const { conflicts } = validateDnrRuleIdUniqueness(allGroups, rule, { mode: 'global' });
      /** 仅拦截当前待保存规则自身参与的冲突，避免被其他历史重号规则阻断。 */
      const hasSelfConflict = conflicts.some((conflict) => conflict.ruleIds.includes(rule.id));
      if (hasSelfConflict) {
        return formatRuleValidationIssue(t, {
          field: 'dnr.id',
          code: RuleValidationCode.DnrRuleIdDuplicate,
        });
      }
    }
    return validateDnrRegexAsync(t, rule.dnr);
  }
  return validateRulePattern(t, rule.pagePatch.condition);
}
