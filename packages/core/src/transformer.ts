import {
  HeaderOperation,
  RequestBodyMode,
  isForbiddenPageRequestHeader,
  isForbiddenPageResponseHeader,
  type RequestHeaderModification,
} from '@req-freedom/shared';

/** 有序的单条 HTTP Header 键值对。 */
export interface HeaderEntry {
  /** Header 名称。 */
  name: string;
  /** Header 值。 */
  value: string;
}

/**
 * 判断值是否为可深合并的普通对象（排除数组与 null）
 * @param value 待判断的值
 * @returns 是普通对象时返回 true
 */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * 深合并两个 JSON 值：对象递归合并，数组与基本类型由补丁整体覆盖。
 * @param base 原始值
 * @param patch 补丁值
 * @returns 合并后的新值
 */
function deepMergeJson(base: unknown, patch: unknown): unknown {
  // 任一侧不是普通对象时无从逐键合并，直接以补丁覆盖
  if (!isPlainObject(base) || !isPlainObject(patch)) {
    return patch;
  }
  /** 合并结果：先浅拷贝原对象，再逐键写入补丁。 */
  const merged: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    merged[key] = key in merged ? deepMergeJson(merged[key], value) : value;
  }
  return merged;
}

/**
 * 按改写模式生成新的请求体文本。
 * @param mode 改写模式
 * @param content 规则配置的改写内容（Replace 为新请求体；MergeJson 为 JSON 补丁）
 * @param originalBody 原始请求体文本（Replace 模式忽略）
 * @returns 改写后的请求体文本；MergeJson 模式在 JSON 解析失败时回退为原始请求体
 */
export function modifyRequestBody(
  mode: RequestBodyMode,
  content: string,
  originalBody: string,
): string {
  if (mode === RequestBodyMode.Replace) {
    return content;
  }
  try {
    /** 解析后的原始请求体，空体按空对象处理以便合并。 */
    const base = originalBody.trim() ? JSON.parse(originalBody) : {};
    /** 解析后的 JSON 补丁。 */
    const patch = JSON.parse(content) as unknown;
    return JSON.stringify(deepMergeJson(base, patch));
  } catch {
    // 原始体或补丁不是合法 JSON 时不做改写，保持请求原样发出
    return originalBody;
  }
}

/**
 * 按页面补丁的请求头修改项依次改写请求头列表。
 *
 * Header 名称按大小写不敏感匹配；空白名称和浏览器禁止页面脚本修改的受保护请求头会被忽略，
 * 避免产生必然失效或触发异常的设置调用。
 * @param initial 页面原始设置的有序请求头列表
 * @param modifications 请求头修改项列表
 * @param resolveValue 可选的值解析函数（如解析动态变量占位符）
 * @returns 改写后的有序请求头列表
 */
export function applyRequestHeaderModifications(
  initial: readonly HeaderEntry[],
  modifications: readonly RequestHeaderModification[],
  resolveValue: (value: string) => string = (value) => value,
): HeaderEntry[] {
  /** 逐步应用改写后的请求头列表。 */
  let entries: HeaderEntry[] = initial.map((entry) => ({ ...entry }));
  for (const modification of modifications) {
    /** 清理首尾空白后的目标请求头名称。 */
    const headerName = modification.header.trim();
    if (!headerName || isForbiddenPageRequestHeader(headerName)) {
      continue;
    }
    /** 大小写不敏感比对用的小写头名。 */
    const normalizedName = headerName.toLowerCase();
    if (modification.operation === HeaderOperation.Remove) {
      entries = entries.filter((entry) => entry.name.toLowerCase() !== normalizedName);
      continue;
    }
    /** 经过值解析后的目标请求头值。 */
    const resolvedValue = resolveValue(modification.value ?? '');
    if (modification.operation === HeaderOperation.Set) {
      entries = entries.filter((entry) => entry.name.toLowerCase() !== normalizedName);
      entries.push({ name: headerName, value: resolvedValue });
      continue;
    }
    if (modification.operation === HeaderOperation.Append) {
      entries.push({ name: headerName, value: resolvedValue });
    }
  }
  return entries;
}

/**
 * 将有序请求头列表折叠为小写键映射，同名多值按 HTTP / XHR 语义以 `, ` 拼接。
 * @param entries 有序请求头列表
 * @returns 供动态函数读取的请求头普通对象
 */
export function headerEntriesToRecord(entries: readonly HeaderEntry[]): Record<string, string> {
  /** 折叠后的请求头映射。 */
  const record: Record<string, string> = {};
  for (const entry of entries) {
    /** 规范化的小写头名。 */
    const lowerName = entry.name.toLowerCase();
    record[lowerName] = lowerName in record ? `${record[lowerName]}, ${entry.value}` : entry.value;
  }
  return record;
}

/**
 * 将 Mock 规则中的自定义响应头覆盖或追加到基础响应头上（用于「基于真实响应改写」）。
 *
 * 匹配按头名大小写不敏感；空头名与浏览器禁止页面脚本伪造的响应头（Set-Cookie 等）会被跳过。
 * @param baseHeaders 真实响应头映射
 * @param overrides 规则配置的附加响应头
 * @param resolveValue 可选的值解析函数（如解析动态变量占位符）
 * @returns 合并后的响应头映射（键为小写，便于统一读取与去重）
 */
export function mergePageResponseHeaders(
  baseHeaders: Readonly<Record<string, string>>,
  overrides: Readonly<Record<string, string>> | undefined,
  resolveValue: (value: string) => string = (value) => value,
): Record<string, string> {
  /** 以小写键归一化的基础响应头副本。 */
  const merged: Record<string, string> = {};
  for (const [name, value] of Object.entries(baseHeaders)) {
    /** 清理后的头名。 */
    const trimmedName = name.trim();
    if (!trimmedName) {
      continue;
    }
    merged[trimmedName.toLowerCase()] = value;
  }
  if (!overrides) {
    return merged;
  }
  for (const [name, value] of Object.entries(overrides)) {
    /** 清理后的自定义响应头名称。 */
    const trimmedName = name.trim();
    if (!trimmedName || isForbiddenPageResponseHeader(trimmedName)) {
      continue;
    }
    merged[trimmedName.toLowerCase()] = resolveValue(value);
  }
  return merged;
}

/**
 * 延迟指定毫秒数
 * @param ms 延迟时长（毫秒），小于等于 0 时立即返回
 */
export function sleep(ms: number): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolve) => setTimeout(resolve, ms));
}
