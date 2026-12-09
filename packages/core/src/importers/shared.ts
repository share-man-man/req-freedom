import type { PagePatchRule, Rule } from '@req-freedom/shared';
import {
  DnrRuleActionType,
  HttpMethod,
  RuleActionType,
  RuleImportErrorCode,
  RuleImportWarningCode,
} from '@req-freedom/shared';
import { extractGraphQlOperationNames } from '../matcher';

/** cURL 解析出的平台无关请求快照。 */
export interface ImportedHttpRequest {
  /** 不含 URL fragment 的绝对地址。 */
  url: string;
  /** 请求方法。 */
  method: HttpMethod;
  /** 解析出的请求头；仅用于提示，不会自动改写请求。 */
  headers: Record<string, string>;
  /** 可选请求体。 */
  body?: string;
}

/** 可由 UI 进一步编辑或批量提交的规则候选（默认泛型为 `PagePatchRule`）。 */
export interface RuleImportCandidate<TRule extends Rule = PagePatchRule> {
  /** 来源中的稳定索引。 */
  sourceIndex: number;
  /** 建议规则名。 */
  suggestedName: string;
  /** 已补齐运行时 ID 的规则草稿。 */
  rule: TRule;
  /** 不阻止导入的警告代码。 */
  warnings: RuleImportWarningCode[];
  /** 用于识别重复 URL + 方法的指纹。 */
  fingerprint: string;
  /** 原始响应体的 UTF-8 字节数。 */
  bodyBytes: number;
}

/** cURL 转换的目标动作（页面补丁 Mock 或网络层 DNR 重定向）。 */
export type CurlRuleTarget = RuleActionType.MockResponse | DnrRuleActionType.Redirect;

/** `createRuleFromCurl` 生成 DNR 规则时的可选参数。 */
export interface CreateRuleFromCurlOptions {
  /** 重定向目标 URL，默认 `DEFAULT_REDIRECT_URL`。 */
  redirectUrl?: string;
  /** 分配给新 DNR 规则的数字 ID，默认 `DNR_RULE_ID_OFFSET`（`1000`）。 */
  nextDnrId?: number;
}

/**
 * 把字符串转换成受支持的 HTTP 方法枚举。
 * @param value 原始方法名
 * @returns 统一的 HTTP 方法枚举值
 */
export function parseHttpMethod(value: string): HttpMethod {
  /** 规范化后的方法名。 */
  const normalized = value.toUpperCase();
  /** 受支持的方法枚举。 */
  const method = Object.values(HttpMethod).find((item) => item === normalized);
  if (!method) {
    throw new Error(RuleImportErrorCode.HttpMethodUnsupported);
  }
  return method;
}

/**
 * 解析绝对 HTTP(S) URL 并清空 fragment，非 HTTP(S) 或非法地址返回 `undefined`。
 * @param rawUrl 原始 URL 字符串
 * @returns 规范化后的 URL 对象；不合法时返回 `undefined`
 */
export function parseHttpUrl(rawUrl: string): URL | undefined {
  /** 解析后的 URL 实例。 */
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return undefined;
  }
  url.hash = '';
  return url;
}

/**
 * 从请求体中提取首个非空的 GraphQL `operationName`。
 * @param body 请求体文本
 * @returns 首个非空操作名；非 GraphQL JSON 请求体返回 `undefined`
 */
export function extractFirstGraphQlOperationName(body: string | undefined): string | undefined {
  if (!body) {
    return undefined;
  }
  return extractGraphQlOperationNames(body).find((name) => name.length > 0);
}
