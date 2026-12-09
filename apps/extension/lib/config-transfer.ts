import type { TFunction } from 'i18next';
import {
  ConfigExportErrorCode,
  MigrationWarningCode,
  type ConfigurationExport,
  type MigrationWarning,
} from '@req-freedom/shared';
import {
  ConfigExportError,
  parseConfigurationExportWithReport as parseConfigurationExportWithReportCore,
  type ConfigurationExportParseResult,
} from '@req-freedom/core';
import { getLabels } from './labels';
import { formatRuleValidationIssue } from './rule-validation';

/**
 * 把核心层抛出的结构化配置导入错误格式化为当前语言的提示文案。
 * @param t 当前语言下的翻译函数
 * @param error 结构化配置导入错误
 * @returns 面向用户的本地化错误消息
 */
function formatConfigExportError(t: TFunction, error: ConfigExportError): string {
  if (error.code === ConfigExportErrorCode.RuleSemanticInvalid && error.validationIssue) {
    /** 复用统一规则校验文案格式化后的具体失败原因。 */
    const reason = formatRuleValidationIssue(t, error.validationIssue).message;
    return t(`configTransfer.${error.code}`, { ...error.params, reason });
  }
  /** 需要嵌入错误文案的本地化字段标签。 */
  const label = error.label
    ? t(`configTransfer.label.${error.label.key}`, error.label.params)
    : undefined;
  return t(`configTransfer.${error.code}`, {
    ...error.params,
    ...(label !== undefined ? { label } : {}),
  });
}

/**
 * 将核心层返回的 `MigrationWarning` 格式化为面向用户的本地化提醒文案。
 * @param t 当前语言下的翻译函数
 * @param warning 结构化迁移警告
 * @returns 本地化提醒文本
 */
export function formatMigrationWarning(t: TFunction, warning: MigrationWarning): string {
  switch (warning.code) {
    case MigrationWarningCode.DnrMultiActionSplit:
      return t('migration.dnrMultiActionSplit', {
        ruleId: warning.sourceRuleId,
        count: warning.generatedRuleIds.length,
      });
    case MigrationWarningCode.DnrScopeWindowOrGroupDisabled: {
      /** 本地化作用域类型名称。 */
      const scopeLabel = getLabels(t).RULE_SCOPE_TYPE_LABELS[warning.scopeType];
      return t('migration.dnrScopeWindowOrGroupDisabled', {
        ruleId: warning.ruleId,
        scopeLabel,
      });
    }
    case MigrationWarningCode.DnrBodyMatchStripped:
      return t('migration.dnrBodyMatchStripped', { ruleId: warning.ruleId });
    case MigrationWarningCode.DnrWildcardSubstringSemantics:
      return t('migration.dnrWildcardSubstringSemantics', {
        ruleId: warning.ruleId,
        pattern: warning.pattern,
      });
    case MigrationWarningCode.DnrUrlFilterInvalidPrefix:
      return t('migration.dnrUrlFilterInvalidPrefix', {
        ruleId: warning.ruleId,
        pattern: warning.pattern,
      });
    case MigrationWarningCode.DnrPatternNonAscii:
      return t('migration.dnrPatternNonAscii', {
        ruleId: warning.ruleId,
        pattern: warning.pattern,
      });
    case MigrationWarningCode.DnrDynamicVariablesRemoved:
      return t('migration.dnrDynamicVariablesRemoved', {
        ruleId: warning.ruleId,
        fields: warning.fields.join(', '),
      });
    case MigrationWarningCode.DnrDeprecatedDomainsMigrated:
      return t('migration.dnrDeprecatedDomainsMigrated', { ruleId: warning.ruleId });
    case MigrationWarningCode.PagePatchMockDelayMigrated:
      return t('migration.pagePatchMockDelayMigrated', {
        ruleId: warning.ruleId,
        delayMs: warning.delayMs,
      });
  }
}

/**
 * 解析并校验配置文件，同时返回非阻塞迁移提醒列表（`MigrationWarning[]`）。
 * @param t 当前语言下的翻译函数
 * @param content 用户选择或粘贴的 JSON 文本
 * @returns 已迁移至最新 schema 的配置对象与提醒列表
 */
export function parseConfigurationExportWithReport(
  t: TFunction,
  content: string,
): ConfigurationExportParseResult {
  try {
    return parseConfigurationExportWithReportCore(content);
  } catch (error) {
    if (error instanceof ConfigExportError) {
      throw new Error(formatConfigExportError(t, error));
    }
    throw error;
  }
}

/**
 * 解析并校验配置文件，仅返回配置对象（保留历史兼容签名）。
 * @param t 当前语言下的翻译函数
 * @param content 用户选择或粘贴的 JSON 文本
 * @returns 可安全写入 storage 的配置数据
 */
export function parseConfigurationExport(t: TFunction, content: string): ConfigurationExport {
  return parseConfigurationExportWithReport(t, content).configuration;
}
