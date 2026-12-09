import type { ValidationError } from '@/lib/rule-validation';

/** 校验错误自动展开/聚焦指令。 */
export interface RevealErrorRequest {
  /** 出错字段路径（支持精确下标，如 `dnr.action.requestHeaders[0].header`）。 */
  field: string;
  /** 递增序号，确保重复提交同一错误时仍能重新展开并滚动。 */
  seq: number;
}

/** 仅在开启顶部「高级配置」开关时展示的高级 DNR 字段路径前缀（含旧 `domains` 兜底路径）。 */
const DNR_ADVANCED_FIELD_PREFIXES = [
  'dnr.priority',
  'dnr.condition.isUrlFilterCaseSensitive',
  'dnr.condition.resourceTypes',
  'dnr.condition.excludedResourceTypes',
  'dnr.condition.requestDomains',
  'dnr.condition.excludedRequestDomains',
  'dnr.condition.initiatorDomains',
  'dnr.condition.excludedInitiatorDomains',
  'dnr.condition.domainType',
  'dnr.condition.topDomains',
  'dnr.condition.excludedTopDomains',
  'dnr.condition.domains',
  'dnr.condition.excludedDomains',
  'dnr.condition.tabIds',
  'dnr.condition.excludedTabIds',
  'dnr.condition.responseHeaders',
  'dnr.condition.excludedResponseHeaders',
] as const;

/**
 * 判断出错字段路径是否命中指定前缀（精确相等，或紧跟 `.` / `[` 分隔符）。
 * @param field 校验错误定位字段路径
 * @param prefix 目标字段前缀
 * @returns 是否命中该前缀
 */
function matchesFieldPrefix(field: string, prefix: string): boolean {
  return field === prefix || field.startsWith(`${prefix}.`) || field.startsWith(`${prefix}[`);
}

/**
 * 按精确路径读取当前校验错误文案。
 * @param error 当前校验错误
 * @param path 精确字段路径
 * @returns 命中时返回错误文案，否则返回 `undefined`
 */
export function getExactFieldError(
  error: ValidationError | null,
  path: string,
): string | undefined {
  return error?.field === path ? error.message : undefined;
}

/**
 * 按前缀列表读取当前校验错误文案（用于列表/子项错误回退显示到容器字段）。
 * @param error 当前校验错误
 * @param prefixes 允许匹配的字段前缀列表
 * @returns 命中任一前缀时返回错误文案，否则返回 `undefined`
 */
export function getPrefixFieldError(
  error: ValidationError | null,
  prefixes: readonly string[],
): string | undefined {
  if (!error) {
    return undefined;
  }
  return prefixes.some((prefix) => matchesFieldPrefix(error.field, prefix))
    ? error.message
    : undefined;
}

/**
 * 判断指定错误字段路径是否属于默认隐藏的高级 DNR 字段（用于提交报错时自动打开「高级配置」开关）。
 * @param field 校验错误字段路径
 * @returns 属于高级字段时返回 `true`
 */
export function isAdvancedDnrField(field: string): boolean {
  return DNR_ADVANCED_FIELD_PREFIXES.some((prefix) => matchesFieldPrefix(field, prefix));
}

/**
 * 判断当前校验错误是否落在默认隐藏的高级 DNR 字段中（用于「高级配置」开关旁红点提醒）。
 * @param error 当前校验错误
 * @returns 高级字段有错时返回 `true`
 */
export function hasAdvancedDnrFieldError(error: ValidationError | null): boolean {
  return error !== null && isAdvancedDnrField(error.field);
}

/**
 * 按逐级前缀回退解析错误字段对应的滚动锚点元素：
 * 例如 `dnr.action.requestHeaders[0].header` → `dnr.action.requestHeaders[0]`
 * → `dnr.action.requestHeaders` → `dnr.action` → `dnr`。
 * @param fieldRefs 已注册的字段 DOM 引用映射
 * @param field 校验错误字段路径
 * @returns 最精确的已挂载 DOM 元素；全部未命中时返回 `null`
 */
export function resolveErrorScrollTarget(
  fieldRefs: Readonly<Record<string, HTMLElement | null>>,
  field: string,
): HTMLElement | null {
  /** 当前尝试匹配的候选路径。 */
  let candidate = field;
  while (candidate.length > 0) {
    /** 候选路径对应的已注册元素。 */
    const element = fieldRefs[candidate];
    if (element) {
      return element;
    }
    /** 最后一个 `.` 分隔符下标。 */
    const dotIndex = candidate.lastIndexOf('.');
    /** 最后一个 `[` 分隔符下标。 */
    const bracketIndex = candidate.lastIndexOf('[');
    /** 较靠后的分隔符下标。 */
    const splitIndex = Math.max(dotIndex, bracketIndex);
    if (splitIndex <= 0) {
      break;
    }
    candidate = candidate.slice(0, splitIndex);
  }
  return null;
}
