import type { TFunction } from 'i18next';
import { ConfigExportErrorCode, type ConfigurationExport } from '@req-freedom/shared';
import {
  ConfigExportError,
  parseConfigurationExport as parseConfigurationExportCore,
} from '@req-freedom/core';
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
 * 解析并校验统一规则模型的配置文件，将结构化校验错误翻译为当前界面语言。
 * @param t 当前语言下的翻译函数
 * @param content 用户选择或粘贴的 JSON 文本
 * @returns 可安全写入 storage 的配置数据
 */
export function parseConfigurationExport(t: TFunction, content: string): ConfigurationExport {
  try {
    return parseConfigurationExportCore(content);
  } catch (error) {
    if (error instanceof ConfigExportError) {
      throw new Error(formatConfigExportError(t, error));
    }
    throw error;
  }
}
