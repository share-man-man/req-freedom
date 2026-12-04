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

/** 重定向目标中引用正则捕获组（`\1` ~ `\9`）的模式。 */
const REGEX_CAPTURING_REF_PATTERN = /\\[1-9]/;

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
 * 判断规则中的重定向动作是否引用了正则捕获组（如 `\1`）。
 * @param rule 规则或包含动作列表的草稿
 * @returns 需要浏览器正则引擎支持捕获组时返回 true
 */
export function ruleRequiresRegexCapturing(rule: Pick<Rule, 'actions'>): boolean {
  return rule.actions.some(
    (action) =>
      action.type === RuleActionType.Redirect &&
      REGEX_CAPTURING_REF_PATTERN.test(action.redirectUrl),
  );
}
