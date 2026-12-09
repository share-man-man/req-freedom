import type { MockResponseAction, PagePatchRule } from '@req-freedom/shared';
import {
  BodyMatchType,
  DEFAULT_MOCK_STATUS,
  HttpMethod,
  isForbiddenPageResponseHeader,
  isPlainRecord,
  isValidHttpHeaderName,
  isValidHttpHeaderValue,
  isValidHttpStatusCode,
  MatchType,
  MockBodyType,
  MockResponseDelivery,
  MockResponseMode,
  PagePatchTarget,
  RuleActionType,
  RuleExecutionChannel,
  RuleImportErrorCode,
  RuleImportWarningCode,
} from '@req-freedom/shared';
import { tryParseJson } from '../utils';
import {
  extractFirstGraphQlOperationName,
  parseHttpMethod,
  parseHttpUrl,
  type RuleImportCandidate,
} from './shared';

/** 单次导入允许处理的 HAR 最大条目数，避免超大文件阻塞扩展页。 */
const HAR_IMPORT_MAX_ENTRIES = 1000;

/** 单条静态响应允许导入的最大文本字节数。 */
const HAR_IMPORT_MAX_BODY_BYTES = 1024 * 1024;

/** 不应随重建响应继续使用的传输层响应头集合。 */
const HAR_BLOCKED_RESPONSE_HEADERS = new Set([
  'connection',
  'content-encoding',
  'content-length',
  'transfer-encoding',
]);

/** 允许导入的 Chrome HAR 扩展资源类型集合。 */
const HAR_ALLOWED_RESOURCE_TYPES = new Set(['fetch', 'xhr']);

/** 查询串中常见敏感凭据参数匹配模式。 */
const SENSITIVE_QUERY_PATTERN = /[?&](?:access_token|api[_-]?key|token|signature|auth)=/i;

/**
 * 将 HAR Header 数组转换为字符串映射。
 * @param value HAR headers 字段
 * @returns Header 映射
 */
function parseHarHeaders(value: unknown): Record<string, string> {
  if (!Array.isArray(value)) {
    return {};
  }
  /** Header 映射。 */
  const headers: Record<string, string> = {};
  for (const item of value) {
    if (!isPlainRecord(item) || typeof item.name !== 'string' || typeof item.value !== 'string') {
      continue;
    }
    /** 统一后的 Header 名。 */
    const name = item.name.trim();
    if (name) {
      headers[name] = headers[name] ? `${headers[name]}, ${item.value}` : item.value;
    }
  }
  return headers;
}

/**
 * 根据 MIME 类型推断现有 MockBodyType。
 * @param mimeType HAR MIME 类型
 * @returns 支持的文本类型，二进制返回 undefined
 */
function inferMockBodyType(mimeType: string): MockBodyType | undefined {
  /** 去掉 charset 等参数后的 MIME。 */
  const normalized = mimeType.split(';', 1)[0]?.trim().toLowerCase() ?? '';
  if (normalized.includes('json') || normalized.endsWith('+json')) return MockBodyType.Json;
  if (normalized === 'text/html') return MockBodyType.Html;
  if (normalized.includes('xml') || normalized.endsWith('+xml')) return MockBodyType.Xml;
  if (normalized.includes('javascript') || normalized.includes('ecmascript')) {
    return MockBodyType.JavaScript;
  }
  if (normalized === 'text/css') return MockBodyType.Css;
  if (normalized.startsWith('text/')) return MockBodyType.Text;
  return undefined;
}

/**
 * 解码 HAR 中 base64 编码的 UTF-8 响应体。
 * @param value base64 文本
 * @returns UTF-8 字符串
 */
function decodeBase64Text(value: string): string {
  /** 解码后的二进制字符串。 */
  const binary = atob(value);
  /** UTF-8 字节数组。 */
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

/**
 * 过滤不能安全重放的响应头。
 * @param headers HAR 响应头
 * @returns 可写入 Mock 动作的响应头
 */
function filterMockResponseHeaders(headers: Record<string, string>): Record<string, string> {
  /** 安全响应头。 */
  const result: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (
      !HAR_BLOCKED_RESPONSE_HEADERS.has(name.toLowerCase()) &&
      !isForbiddenPageResponseHeader(name) &&
      isValidHttpHeaderName(name) &&
      isValidHttpHeaderValue(value)
    ) {
      result[name] = value;
    }
  }
  return result;
}

/**
 * 从 HAR 1.2 JSON 生成静态 Mock 候选规则。
 * @param content HAR 文件文本
 * @returns 可批量预览的候选规则
 */
export function parseHarRules(content: string): RuleImportCandidate<PagePatchRule>[] {
  /** HAR 顶层 JSON 解析结果。 */
  const parsedResult = tryParseJson(content);
  if (!parsedResult.ok) {
    throw new Error(RuleImportErrorCode.HarJsonInvalid);
  }
  /** HAR 顶层未知数据。 */
  const parsed = parsedResult.value;
  if (!isPlainRecord(parsed) || !isPlainRecord(parsed.log) || !Array.isArray(parsed.log.entries)) {
    throw new Error(RuleImportErrorCode.HarStructureInvalid);
  }
  /** 受最大数量限制的 HAR 条目。 */
  const entries = parsed.log.entries.slice(0, HAR_IMPORT_MAX_ENTRIES);
  /** 已出现的请求指纹。 */
  const fingerprints = new Set<string>();
  /** 生成的规则候选。 */
  const candidates: RuleImportCandidate<PagePatchRule>[] = [];

  // 关键步骤：逐条过滤并转换合法的文本响应为静态 Mock 候选规则
  entries.forEach((entryValue, sourceIndex) => {
    if (!isPlainRecord(entryValue) || !isPlainRecord(entryValue.request) || !isPlainRecord(entryValue.response)) {
      return;
    }
    /** 请求对象。 */
    const request = entryValue.request;
    /** 响应对象。 */
    const response = entryValue.response;
    /** Chrome HAR 扩展字段中的资源类型。 */
    const resourceType =
      typeof entryValue._resourceType === 'string'
        ? entryValue._resourceType.toLowerCase()
        : undefined;
    if (resourceType && !HAR_ALLOWED_RESOURCE_TYPES.has(resourceType)) {
      return;
    }
    if (typeof request.url !== 'string' || typeof request.method !== 'string') {
      return;
    }
    /** 响应内容对象。 */
    const responseContent = isPlainRecord(response.content) ? response.content : undefined;
    if (!responseContent || typeof responseContent.text !== 'string') {
      return;
    }
    /** 响应 MIME 类型。 */
    const mimeType =
      typeof responseContent.mimeType === 'string' ? responseContent.mimeType : '';
    /** 映射后的响应体类型。 */
    const bodyType = inferMockBodyType(mimeType);
    if (!bodyType) {
      return;
    }
    /** 解析后的请求方法。 */
    let method: HttpMethod;
    try {
      method = parseHttpMethod(request.method);
    } catch {
      return;
    }
    /** 规范化后的请求 URL。 */
    const requestUrl = parseHttpUrl(request.url);
    if (!requestUrl) {
      return;
    }
    /** 解码后的响应体。 */
    let body: string;
    try {
      body =
        responseContent.encoding === 'base64'
          ? decodeBase64Text(responseContent.text)
          : responseContent.text;
    } catch {
      return;
    }
    /** 响应体 UTF-8 字节数。 */
    const bodyBytes = new TextEncoder().encode(body).byteLength;
    if (bodyBytes > HAR_IMPORT_MAX_BODY_BYTES) {
      return;
    }
    /** HAR 请求体对象。 */
    const postData = isPlainRecord(request.postData) ? request.postData : undefined;
    /** 可选 GraphQL operationName。 */
    const operationName =
      postData && typeof postData.text === 'string'
        ? extractFirstGraphQlOperationName(postData.text)
        : undefined;
    /** 请求指纹；GraphQL 操作名可区分同端点下的不同操作。 */
    const fingerprint = `${method} ${requestUrl.toString()} ${operationName ?? ''}`;
    /** 当前候选警告。 */
    const warnings: RuleImportWarningCode[] = [];
    if (fingerprints.has(fingerprint)) {
      warnings.push(RuleImportWarningCode.DuplicateRequest);
    }
    fingerprints.add(fingerprint);
    if (SENSITIVE_QUERY_PATTERN.test(requestUrl.search)) {
      warnings.push(RuleImportWarningCode.SensitiveQuery);
    }
    /** HAR 响应状态码（过滤 1xx 与非整数，对齐 Fetch Response 构造约束）。 */
    const statusCode = isValidHttpStatusCode(response.status)
      ? response.status
      : DEFAULT_MOCK_STATUS;
    /** HAR 响应头。 */
    const responseHeaders = filterMockResponseHeaders(parseHarHeaders(response.headers));
    /** 用于生成规则名的路径。 */
    const pathLabel = operationName ?? requestUrl.pathname;
    /** Mock 动作。 */
    const action: MockResponseAction = {
      type: RuleActionType.MockResponse,
      delivery: MockResponseDelivery.Buffered,
      mode: MockResponseMode.Static,
      statusCode,
      ...(typeof response.statusText === 'string' && response.statusText
        ? { statusText: response.statusText }
        : {}),
      bodyType,
      body,
      ...(Object.keys(responseHeaders).length > 0 ? { responseHeaders } : {}),
    };
    /** 候选规则。 */
    const rule: PagePatchRule = {
      id: crypto.randomUUID(),
      name: `${method} ${pathLabel}`,
      enabled: true,
      channel: RuleExecutionChannel.PagePatch,
      pagePatch: {
        target: PagePatchTarget.Request,
        condition: {
          matchType: MatchType.Equals,
          pattern: requestUrl.toString(),
          methods: [method],
          ...(operationName
            ? { bodyMatch: { type: BodyMatchType.GraphQlOperation, value: operationName } }
            : {}),
        },
        actions: [action],
      },
    };
    candidates.push({
      sourceIndex,
      suggestedName: rule.name,
      rule,
      warnings,
      fingerprint,
      bodyBytes,
    });
  });
  return candidates;
}
