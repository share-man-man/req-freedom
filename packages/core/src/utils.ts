import type { Rule, RuleAction } from '@req-freedom/shared';
import {
  DNR_ACTION_TYPES,
  EXCLUSIVE_DNR_ACTION_TYPES,
  HttpMethod,
  RuleActionType,
  RuleExecutionChannel,
} from '@req-freedom/shared';

/** 正则元字符匹配模式（`*` 除外，由通配模式按需替换）。 */
const REGEXP_SPECIAL_CHARS_WITHOUT_STAR = /[.+?^${}()|[\]\\]/g;

/** `tryParseJson` 的解析结果判别联合。 */
export type JsonParseResult =
  | {
      /** JSON 解析成功。 */
      ok: true;
      /** 解析得到的未知 JSON 值。 */
      value: unknown;
    }
  | {
      /** JSON 解析失败。 */
      ok: false;
    };

/**
 * 转义正则元字符（保留 `*` 以便调用方继续按通配符语义展开）。
 * @param value 原始文本
 * @returns 转义后的文本
 */
export function escapeRegExp(value: string): string {
  return value.replace(REGEXP_SPECIAL_CHARS_WITHOUT_STAR, '\\$&');
}

/**
 * 安全解析 JSON 字符串，不抛出异常。
 * @param value 待解析文本
 * @returns 带 `ok` 标记的解析结果
 */
export function tryParseJson(value: string): JsonParseResult {
  try {
    return { ok: true, value: JSON.parse(value) as unknown };
  } catch {
    return { ok: false };
  }
}

/**
 * 判断字符串是否为带 `http:` 或 `https:` 协议的绝对 URL。
 * @param value 待判断字符串
 * @returns 是合法的绝对 HTTP(S) URL 时返回 true
 */
export function isAbsoluteHttpUrl(value: string): boolean {
  try {
    /** 解析后的绝对 URL 对象。 */
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * 判断给定的 HTTP 方法是否允许携带请求体（排除 GET / HEAD）。
 * @param method HTTP 方法（大小写不敏感）
 * @returns 允许携带请求体时返回 true
 */
export function methodSupportsRequestBody(method: string): boolean {
  /** 规范化后的大写 HTTP 方法名。 */
  const normalized = method.toUpperCase();
  return normalized !== HttpMethod.Get && normalized !== HttpMethod.Head;
}

/**
 * 判断方法列表是否包含不允许携带请求体的方法（空数组代表全部方法，含 GET / HEAD）。
 * @param methods 规则选择的 HTTP 方法列表
 * @returns 包含 GET / HEAD 或不限方法时返回 true
 */
export function hasBodylessMethod(methods: readonly HttpMethod[]): boolean {
  return (
    methods.length === 0 ||
    methods.includes(HttpMethod.Get) ||
    methods.includes(HttpMethod.Head)
  );
}

/**
 * 判断动作列表中是否存在开启了「改写请求体」的请求改写动作。
 * @param actions 规则动作列表
 * @returns 存在请求体改写时返回 true
 */
export function hasModifyRequestBody(actions: readonly RuleAction[]): boolean {
  return actions.some(
    (action) => action.type === RuleActionType.ModifyRequest && action.body !== undefined,
  );
}

/**
 * 判断动作类型是否归属 DNR 网络层通道。
 * @param type 动作类型
 * @returns 属于 DNR 动作时返回 true
 */
export function isDnrAction(type: RuleActionType): boolean {
  return (DNR_ACTION_TYPES as readonly RuleActionType[]).includes(type);
}

/**
 * 判断动作类型是否为互斥的 DNR 路由动作（拦截 / 重定向 / 参数注入）。
 * @param type 动作类型
 * @returns 属于互斥 DNR 动作时返回 true
 */
export function isExclusiveDnrAction(type: RuleActionType): boolean {
  return (EXCLUSIVE_DNR_ACTION_TYPES as readonly RuleActionType[]).includes(type);
}

/**
 * 按动作类型解析其所属执行通道。
 * @param type 动作类型
 * @returns 对应的执行通道枚举值
 */
export function getActionChannel(type: RuleActionType): RuleExecutionChannel {
  return isDnrAction(type) ? RuleExecutionChannel.Dnr : RuleExecutionChannel.PagePatch;
}

/**
 * 提取 DNR `regexSubstitution` 模板中未转义的最大捕获组引用编号（`\1` ~ `\9`）。
 *
 * 遇到 `\\` 时视为字面量反斜杠，避免把 `\\1` 误判为捕获组引用。
 * @param template 重定向目标模板
 * @returns 最大捕获组编号；未引用任何捕获组时返回 0
 */
export function getMaxRegexCaptureRef(template: string): number {
  /** 已发现的最大捕获组引用编号。 */
  let maxRef = 0;
  for (let index = 0; index < template.length - 1; index += 1) {
    if (template[index] !== '\\') {
      continue;
    }
    /** 反斜杠后的下一个字符。 */
    const next = template[index + 1] ?? '';
    if (next >= '1' && next <= '9') {
      maxRef = Math.max(maxRef, Number(next));
    }
    // 跳过已消费的转义字符（包含 `\\` 自身）。
    index += 1;
  }
  return maxRef;
}

/**
 * 统计正则表达式源码中的捕获组数量（忽略转义括号、字符类与非捕获分组）。
 * @param pattern 正则表达式源码
 * @returns 捕获组总数
 */
export function countRegexCaptureGroups(pattern: string): number {
  /** 累计捕获组数量。 */
  let count = 0;
  /** 当前是否处于 `[...]` 字符类内部。 */
  let inCharClass = false;
  for (let index = 0; index < pattern.length; index += 1) {
    /** 当前扫描字符。 */
    const char = pattern[index];
    if (char === '\\') {
      index += 1;
      continue;
    }
    if (inCharClass) {
      if (char === ']') {
        inCharClass = false;
      }
      continue;
    }
    if (char === '[') {
      inCharClass = true;
      continue;
    }
    if (char !== '(') {
      continue;
    }
    if (pattern[index + 1] !== '?') {
      count += 1;
      continue;
    }
    /** `(?` 后的第三个字符，用于识别命名捕获组。 */
    const qualifier = pattern[index + 2];
    if (qualifier === '<') {
      /** `(?<` 后的字符，排除后行断言 `(?<=` 与 `(?<!`。 */
      const lookbehindMarker = pattern[index + 3];
      if (lookbehindMarker !== '=' && lookbehindMarker !== '!') {
        count += 1;
      }
    } else if (qualifier === 'P' && pattern[index + 3] === '<') {
      count += 1;
    }
  }
  return count;
}

/**
 * 判断规则中的重定向动作是否引用了正则捕获组（如 `\1`）。
 * @param rule 规则或包含动作列表的草稿
 * @returns 需要浏览器正则引擎支持捕获组时返回 true
 */
export function ruleRequiresRegexCapturing(rule: Pick<Rule, 'actions'>): boolean {
  return rule.actions.some(
    (action) =>
      action.type === RuleActionType.Redirect &&
      getMaxRegexCaptureRef(action.redirectUrl) > 0,
  );
}
