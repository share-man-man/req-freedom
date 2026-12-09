import type { DnrRule, PagePatchRule, Rule } from '@req-freedom/shared';
import {
  BodyMatchType,
  DEFAULT_MOCK_BODY_TYPE,
  DEFAULT_MOCK_JSON_BODY,
  DEFAULT_MOCK_STATUS,
  DEFAULT_REDIRECT_URL,
  DNR_RULE_ID_OFFSET,
  DnrRequestMethod,
  DnrRuleActionType,
  HttpMethod,
  MatchType,
  MockResponseDelivery,
  MockResponseMode,
  PagePatchTarget,
  RuleActionType,
  RuleExecutionChannel,
  RuleImportErrorCode,
} from '@req-freedom/shared';
import {
  extractFirstGraphQlOperationName,
  parseHttpMethod,
  parseHttpUrl,
  type CreateRuleFromCurlOptions,
  type CurlRuleTarget,
  type ImportedHttpRequest,
} from './shared';

/** cURL 中表示请求体载荷的参数名集合。 */
const CURL_DATA_FLAGS = new Set([
  '-d',
  '--data',
  '--data-raw',
  '--data-binary',
  '--data-urlencode',
]);

/**
 * 将 shell 风格的 cURL 文本切分为参数，不执行任何命令或变量展开。
 * @param input 用户粘贴的 cURL 文本
 * @returns 已解除引号的参数列表
 */
function tokenizeCurl(input: string): string[] {
  /** 去掉反斜杠换行后的命令文本。 */
  const command = input.replace(/\\\r?\n/g, ' ').trim();
  if (!command) {
    throw new Error(RuleImportErrorCode.CurlEmpty);
  }
  /** 参数列表。 */
  const tokens: string[] = [];
  /** 当前参数缓冲。 */
  let current = '';
  /** 当前引号状态。 */
  let quote: "'" | '"' | null = null;
  /** 当前是否正在转义下一个字符。 */
  let escaped = false;
  /** 当前参数是否已经开始。 */
  let started = false;

  for (const character of command) {
    if (escaped) {
      current += character;
      started = true;
      escaped = false;
      continue;
    }
    if (character === '\\' && quote !== "'") {
      escaped = true;
      started = true;
      continue;
    }
    if (quote) {
      if (character === quote) {
        quote = null;
      } else {
        current += character;
      }
      started = true;
      continue;
    }
    if (character === "'" || character === '"') {
      quote = character;
      started = true;
      continue;
    }
    if (/\s/.test(character)) {
      if (started) {
        tokens.push(current);
        current = '';
        started = false;
      }
      continue;
    }
    if ('|;&><`'.includes(character) || character === '$') {
      throw new Error(RuleImportErrorCode.CurlShellSyntaxUnsupported);
    }
    current += character;
    started = true;
  }

  if (escaped || quote) {
    throw new Error(RuleImportErrorCode.CurlQuoteUnclosed);
  }
  if (started) {
    tokens.push(current);
  }
  return tokens;
}

/**
 * 解析单条 `Name: Value` 格式的 cURL Header 文本并写入请求头映射。
 * @param headers 目标请求头映射
 * @param rawHeader 原始 Header 文本
 */
function appendCurlHeader(headers: Record<string, string>, rawHeader: string): void {
  /** Header 名和值的分隔位置。 */
  const separator = rawHeader.indexOf(':');
  if (separator <= 0) {
    return;
  }
  /** 清理空白后的 Header 名。 */
  const name = rawHeader.slice(0, separator).trim();
  if (name) {
    headers[name] = rawHeader.slice(separator + 1).trim();
  }
}

/**
 * 解析 Chrome 等工具复制出的常见 cURL 请求。
 * @param input cURL 命令文本
 * @returns 请求快照
 */
export function parseCurlRequest(input: string): ImportedHttpRequest {
  /** 切分后的参数。 */
  const tokens = tokenizeCurl(input);
  if (tokens[0] !== 'curl') {
    throw new Error(RuleImportErrorCode.CurlCommandRequired);
  }
  /** 请求头映射。 */
  const headers: Record<string, string> = {};
  /** 收集到的 data 参数。 */
  const dataParts: string[] = [];
  /** 显式请求方法。 */
  let explicitMethod: string | undefined;
  /** 请求 URL。 */
  let rawUrl: string | undefined;
  /** 是否使用 GET 查询参数模式。 */
  let useGet = false;

  /**
   * 读取指定下标后的必需参数。
   * @param index 当前选项下标
   * @returns 下一项参数
   */
  const requireNext = (index: number): string => {
    /** 当前选项后的参数。 */
    const value = tokens[index + 1];
    if (value === undefined) {
      throw new Error(RuleImportErrorCode.CurlOptionValueRequired);
    }
    return value;
  };

  // 关键步骤：逐个扫描参数，提取方法、请求头、请求体与目标 URL
  for (let index = 1; index < tokens.length; index += 1) {
    /** 当前参数。 */
    const token = tokens[index] ?? '';
    if (token === '-X' || token === '--request') {
      explicitMethod = requireNext(index);
      index += 1;
      continue;
    }
    if (token.startsWith('-X') && token.length > 2) {
      explicitMethod = token.slice(2);
      continue;
    }
    if (token === '-H' || token === '--header') {
      appendCurlHeader(headers, requireNext(index));
      index += 1;
      continue;
    }
    if (token.startsWith('-H') && token.length > 2) {
      appendCurlHeader(headers, token.slice(2));
      continue;
    }
    if (CURL_DATA_FLAGS.has(token)) {
      /** data 选项值。 */
      const value = requireNext(index);
      if (value.startsWith('@')) {
        throw new Error(RuleImportErrorCode.CurlFileInputUnsupported);
      }
      dataParts.push(value);
      index += 1;
      continue;
    }
    if (token === '--url') {
      rawUrl = requireNext(index);
      index += 1;
      continue;
    }
    if (token === '-G' || token === '--get') {
      useGet = true;
      continue;
    }
    if (token === '--config' || token === '-K') {
      throw new Error(RuleImportErrorCode.CurlConfigUnsupported);
    }
    if (token.startsWith('-')) {
      continue;
    }
    rawUrl ??= token;
  }

  if (!rawUrl) {
    throw new Error(RuleImportErrorCode.CurlUrlRequired);
  }
  /** 规范化后的绝对 HTTP(S) URL。 */
  const url = parseHttpUrl(rawUrl);
  if (!url) {
    throw new Error(RuleImportErrorCode.CurlUrlInvalid);
  }
  if (useGet && dataParts.length > 0) {
    /** 合并后的查询串。 */
    const query = dataParts.join('&');
    /** cURL 的 -G 会把 data 追加到查询参数。 */
    const extra = new URLSearchParams(query);
    extra.forEach((value, key) => url.searchParams.append(key, value));
  }
  /** 最终请求方法。 */
  const method = parseHttpMethod(
    explicitMethod ?? (useGet || dataParts.length === 0 ? HttpMethod.Get : HttpMethod.Post),
  );
  /** 非 GET 模式下的请求体。 */
  const body = !useGet && dataParts.length > 0 ? dataParts.join('&') : undefined;
  return { url: url.toString(), method, headers, ...(body !== undefined ? { body } : {}) };
}

/**
 * 根据 cURL 请求生成可交给单条编辑器继续完善的规则草稿。
 *
 * - `MockResponse`：产出 `PagePatchRule`（GraphQL 请求自动附带 `bodyMatch`）；
 * - `DnrRuleActionType.Redirect`：产出原生 `DnrRule`（预填 ``urlFilter: `|${url}|` `` 与小写 `requestMethods`，
 *   不挂载页面补丁专属的 `bodyMatch`）。
 * @param request 已解析请求
 * @param target 目标动作
 * @param options 可选的 DNR 数字 ID 与重定向目标地址
 * @returns 新规则草稿
 */
export function createRuleFromCurl(
  request: ImportedHttpRequest,
  target: RuleActionType.MockResponse,
  options?: CreateRuleFromCurlOptions,
): PagePatchRule;
export function createRuleFromCurl(
  request: ImportedHttpRequest,
  target: DnrRuleActionType.Redirect,
  options?: CreateRuleFromCurlOptions,
): DnrRule;
export function createRuleFromCurl(
  request: ImportedHttpRequest,
  target: CurlRuleTarget,
  options?: CreateRuleFromCurlOptions,
): Rule;
export function createRuleFromCurl(
  request: ImportedHttpRequest,
  target: CurlRuleTarget,
  options?: CreateRuleFromCurlOptions,
): Rule {
  /** URL 对象，用于提取路径生成可读名称。 */
  const url = new URL(request.url);
  /** GraphQL 请求体中的 operationName。 */
  const operationName = extractFirstGraphQlOperationName(request.body);
  /** 规则默认展示名称。 */
  const name = `${request.method} ${operationName ?? url.pathname}`;

  if (target === DnrRuleActionType.Redirect) {
    /** 目标重定向地址。 */
    const redirectUrl = options?.redirectUrl ?? DEFAULT_REDIRECT_URL;
    /** 分配给新 DNR 规则的数字 ID。 */
    const dnrId = options?.nextDnrId ?? DNR_RULE_ID_OFFSET;
    /** 对应的小写 DNR 请求方法。 */
    const requestMethod = request.method.toLowerCase() as DnrRequestMethod;
    return {
      id: crypto.randomUUID(),
      name,
      enabled: true,
      channel: RuleExecutionChannel.Dnr,
      dnr: {
        id: dnrId,
        action: {
          type: DnrRuleActionType.Redirect,
          redirect: { url: redirectUrl },
        },
        condition: {
          urlFilter: `|${request.url}|`,
          requestMethods: [requestMethod],
        },
      },
    };
  }

  return {
    id: crypto.randomUUID(),
    name,
    enabled: true,
    channel: RuleExecutionChannel.PagePatch,
    pagePatch: {
      target: PagePatchTarget.Request,
      condition: {
        matchType: MatchType.Equals,
        pattern: request.url,
        methods: [request.method],
        ...(operationName
          ? { bodyMatch: { type: BodyMatchType.GraphQlOperation, value: operationName } }
          : {}),
      },
      actions: [
        {
          type: RuleActionType.MockResponse,
          delivery: MockResponseDelivery.Buffered,
          mode: MockResponseMode.Static,
          bodyType: DEFAULT_MOCK_BODY_TYPE,
          statusCode: DEFAULT_MOCK_STATUS,
          body: DEFAULT_MOCK_JSON_BODY,
        },
      ],
    },
  };
}
