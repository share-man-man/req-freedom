import type { PagePatchActionType, PagePatchRule } from '@req-freedom/shared';
import {
  isDocumentPagePatchRule,
  MockResponseDelivery,
  MockResponseMode,
  RuleActionType,
  RuleScopeType,
} from '@req-freedom/shared';
import type { ValidationError } from '@/lib/rule-validation';

/** 匹配 `pagePatch.actions[index].statusText` 高级字段路径的正则。 */
const MOCK_STATUS_TEXT_PATH_PATTERN = /^pagePatch\.actions\[\d+\]\.statusText$/;

/** 从精确字段路径提取请求级动作数组下标的正则。 */
const REQUEST_ACTION_INDEX_PATTERN = /^pagePatch\.actions\[(\d+)\](?:$|\.|\[)/;

/**
 * 判断错误路径是否命中页面补丁默认收起的高级字段（`bodyMatch`、`scope` 或 Mock `statusText`）。
 * @param field 校验错误定位字段路径
 * @returns 命中高级字段时返回 `true`
 */
export function isAdvancedPagePatchField(field: string): boolean {
  return (
    field === 'pagePatch.condition.bodyMatch' ||
    field.startsWith('pagePatch.condition.bodyMatch.') ||
    field === 'pagePatch.condition.scope' ||
    field.startsWith('pagePatch.condition.scope.') ||
    MOCK_STATUS_TEXT_PATH_PATTERN.test(field)
  );
}

/**
 * 判断当前校验错误是否落在页面补丁高级字段中（用于底栏红点提醒）。
 * @param error 当前校验错误
 * @returns 高级字段有错时返回 `true`
 */
export function hasAdvancedPagePatchFieldError(error: ValidationError | null): boolean {
  return error !== null && isAdvancedPagePatchField(error.field);
}

/**
 * 统计当前页面补丁规则已配置的高级字段数量（`bodyMatch`、`scope` 与非空 Mock `statusText`）。
 * @param rule 当前页面补丁规则草稿
 * @returns 已配置高级字段数
 */
export function countConfiguredPagePatchAdvancedFields(rule: PagePatchRule): number {
  /** 已配置高级字段计数。 */
  let count = 0;
  /** 当前规则的匹配条件。 */
  const { condition } = rule.pagePatch;
  if (condition.scope !== undefined && condition.scope.type !== RuleScopeType.AllTabs) {
    count += 1;
  }
  if (isDocumentPagePatchRule(rule)) {
    return count;
  }
  if (rule.pagePatch.condition.bodyMatch !== undefined) {
    count += 1;
  }
  /** 已选中的返回值 Mock 动作。 */
  const mockAction = rule.pagePatch.actions.find(
    (action) => action.type === RuleActionType.MockResponse,
  );
  if (
    mockAction &&
    mockAction.type === RuleActionType.MockResponse &&
    mockAction.delivery === MockResponseDelivery.Buffered &&
    !(mockAction.mode === MockResponseMode.Dynamic && mockAction.passthrough === true) &&
    mockAction.statusText !== undefined &&
    mockAction.statusText.length > 0
  ) {
    count += 1;
  }
  return count;
}

/**
 * 根据精确错误路径反查所属的页面补丁动作类型，以便主从工作台自动聚焦到出错动作。
 * @param rule 当前页面补丁规则草稿
 * @param field 校验错误字段路径
 * @returns 命中的动作类型；不属于具体动作时返回 `null`
 */
export function resolvePagePatchActionErrorType(
  rule: PagePatchRule,
  field: string,
): PagePatchActionType | null {
  if (field === 'pagePatch.action' || field.startsWith('pagePatch.action.')) {
    return RuleActionType.InsertScript;
  }
  if (isDocumentPagePatchRule(rule)) {
    return null;
  }
  /** 路径中的数组下标匹配结果。 */
  const match = REQUEST_ACTION_INDEX_PATTERN.exec(field);
  if (!match) {
    return null;
  }
  /** 对应的请求级动作下标。 */
  const index = Number(match[1]);
  return rule.pagePatch.actions[index]?.type ?? null;
}

/**
 * 判断当前校验错误是否落在指定动作路径自身或其任意子字段下。
 * @param error 当前校验错误
 * @param actionPath 动作精确路径（未勾选预览态为 `undefined`）
 * @returns 命中时返回 `true`
 */
export function hasActionPathError(
  error: ValidationError | null,
  actionPath: string | undefined,
): boolean {
  if (!error || !actionPath) {
    return false;
  }
  return (
    error.field === actionPath ||
    error.field.startsWith(`${actionPath}.`) ||
    error.field.startsWith(`${actionPath}[`)
  );
}
