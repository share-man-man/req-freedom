import type { DnrHeaderInfo, DnrRuleCondition } from '@req-freedom/shared';
import { DnrDomainType, DnrRequestMethod, DnrResourceType } from '@req-freedom/shared';
import { escapeRegExp } from '../utils';

/** 响应头观测项（兼容 `chrome.webRequest.HttpHeader` 形状）。 */
export interface DnrMatchHeader {
  /** 响应头名称。 */
  name: string;
  /** 响应头值；缺省按空串处理。 */
  value?: string;
}

/**
 * 一次 DNR 条件命中判定的输入请求。
 *
 * 除 `url` 外其余维度均为可选：传 `undefined` 表示当前调用场景不提供该维度（如仅验 URL 的气泡测试），
 * 对应条件会跳过；`initiatorUrl` / `topUrl` 显式传 `null` 表示请求确实没有发起方或顶层文档。
 */
interface DnrMatchRequest {
  /** 完整请求 URL。 */
  url: string;
  /** 请求方法（大小写不敏感；不在 8 个具名方法内时归入 `'other'`）。 */
  method?: string;
  /** 资源类型（15 种原生枚举值之一）。 */
  resourceType?: DnrResourceType;
  /** 发起请求的上下文 URL（`null` 表示无发起方，如地址栏直接导航）。 */
  initiatorUrl?: string | null;
  /** 关联顶层文档的 URL（缺省或 `null` 时按 Chrome 规范回退至 `initiatorUrl`）。 */
  topUrl?: string | null;
  /** 可选的第一方判定覆盖值；省略时按 `url` 与 `initiatorUrl` 主机启发式比对。 */
  isFirstParty?: boolean;
  /** 发起请求的标签页 ID（支持 `-1` 表示非标签页请求）。 */
  tabId?: number;
  /** 服务端返回的响应头列表（用于 Chrome 128+ 响应头条件）。 */
  responseHeaders?: readonly DnrMatchHeader[];
}

/**
 * DNR `urlFilter` 中分隔符 `^` 对应的正则字符类。
 *
 * 分隔符指「字母、数字、`_`、`-`、`.`、`%` 之外的任意字符」，且 URL 末尾也算分隔符。
 */
const SEPARATOR_PATTERN = '(?:[^a-zA-Z0-9_\\-.%]|$)';

/** 已编译正则的缓存上限，防止规则反复编辑时无界增长。 */
const DNR_REGEXP_CACHE_LIMIT = 500;

/** 具名 DNR HTTP 方法集合（其余 HTTP 方法统一映射为 `DnrRequestMethod.Other`）。 */
const NAMED_DNR_METHODS = new Set<string>(
  Object.values(DnrRequestMethod).filter((method) => method !== DnrRequestMethod.Other),
);

/** 已编译 `urlFilter` 的缓存（键含大小写敏感标记）。 */
const urlFilterCache = new Map<string, RegExp>();

/** 已编译 `regexFilter` 的缓存（键含大小写敏感标记；非法正则缓存为 `undefined`）。 */
const regexFilterCache = new Map<string, RegExp | undefined>();

/** 已编译 `HeaderInfo` 值 glob 模式的缓存。 */
const headerValuePatternCache = new Map<string, RegExp>();

/** 常见 IPv4 形式检测模式，用于第一方站点归并时避免错误截取末两段。 */
const IPV4_PATTERN = /^(?:\d{1,3}\.){3}\d{1,3}$/;

/** 需转义的正则元字符集合（供 `HeaderInfo` glob 编译器逐字符处理）。 */
const HEADER_REGEX_META_CHARS = new Set([
  '.',
  '+',
  '^',
  '$',
  '{',
  '}',
  '(',
  ')',
  '|',
  '[',
  ']',
]);

/**
 * 按 Chrome DNR 规范标准化 URL：主机名转 punycode，非 ASCII 路径/查询字符按 UTF-8 百分号编码。
 * @param url 原始 URL
 * @returns 标准化后的 URL；无法解析时原样返回
 */
export function canonicalizeUrlForDnr(url: string): string {
  try {
    return new URL(url).href;
  } catch {
    return url;
  }
}

/**
 * 安全解析 URL 对象。
 * @param url 原始 URL
 * @returns 解析后的 `URL`；失败时返回 `undefined`
 */
function tryParseUrl(url: string): URL | undefined {
  try {
    return new URL(url);
  } catch {
    return undefined;
  }
}

/**
 * 将请求方法字符串归一化为 9 种 `DnrRequestMethod` 之一。
 * @param method 原始请求方法
 * @returns 小写 `DnrRequestMethod`
 */
function normalizeDnrMethod(method: string): DnrRequestMethod {
  /** 去除空白并转小写后的方法名。 */
  const lower = method.trim().toLowerCase();
  return NAMED_DNR_METHODS.has(lower) ? (lower as DnrRequestMethod) : DnrRequestMethod.Other;
}

/**
 * 判断主机名是否命中指定域名列表（大小写不敏感，含子域名匹配）。
 * @param hostname 小写主机名
 * @param domains 域名列表
 * @returns 精确相等或为任一列表项的子域名时返回 true
 */
function hostMatchesDomainList(hostname: string, domains: readonly string[]): boolean {
  return domains.some((rawDomain) => {
    /** 规范化的小写目标域名。 */
    const domain = rawDomain.toLowerCase();
    return hostname === domain || hostname.endsWith(`.${domain}`);
  });
}

/**
 * 按正向列表与 `excluded*` 列表（排除优先）判定主机名是否匹配。
 * @param hostname 当前维度的主机名；`null` 表示明确不存在（如无发起方）
 * @param included 正向包含域名列表
 * @param excluded 反向排除域名列表
 * @returns 是否通过该域名维度过滤
 */
function matchDomainPair(
  hostname: string | null,
  included: readonly string[] | undefined,
  excluded: readonly string[] | undefined,
): boolean {
  if (excluded && excluded.length > 0 && hostname !== null && hostMatchesDomainList(hostname, excluded)) {
    return false;
  }
  if (included !== undefined) {
    return hostname !== null && hostMatchesDomainList(hostname, included);
  }
  return true;
}

/**
 * 提取用于第一方 / 第三方启发式判定的站点键（无 Public Suffix List 依赖）。
 * @param hostname 小写主机名
 * @returns IP / 单标签主机返回自身，其余返回末两段标签
 */
function extractHeuristicSite(hostname: string): string {
  if (!hostname.includes('.') || hostname.startsWith('[') || IPV4_PATTERN.test(hostname)) {
    return hostname;
  }
  /** 去掉尾部点号后的域名标签列表。 */
  const labels = hostname.replace(/\.$/, '').split('.');
  return labels.slice(-2).join('.');
}

/**
 * 将 Chrome DNR `urlFilter` 表达式编译为等价 `RegExp`。
 * @param urlFilter `urlFilter` 表达式
 * @param caseSensitive 是否区分大小写（Chrome 118+ 默认 `false`）
 * @returns 编译后的正则对象
 */
function compileUrlFilter(urlFilter: string, caseSensitive: boolean): RegExp {
  /** 是否为域名锚定（`||` 开头）。 */
  const domainAnchored = urlFilter.startsWith('||');
  /** 是否为左端 URL 锚定（单个 `|` 开头）。 */
  const startAnchored = !domainAnchored && urlFilter.startsWith('|');
  /** 模式主体起始下标。 */
  const bodyStart = domainAnchored ? 2 : startAnchored ? 1 : 0;
  /** 是否为右端 URL 锚定（不重复消费开头锚定符）。 */
  const endAnchored = urlFilter.endsWith('|') && urlFilter.length > bodyStart;
  /** 去掉首尾锚定符后的模式主体。 */
  const body = urlFilter.slice(bodyStart, endAnchored ? -1 : undefined);
  /** 转义正则元字符并还原 `^` 与 `*` 的主体源码。 */
  const compiledBody = escapeRegExp(body)
    .replace(/\\\^/g, SEPARATOR_PATTERN)
    .replace(/\*/g, '.*');
  /** 锚定前缀：域名锚定支持可选的 `user:pass@` 与子域名前缀。 */
  const prefix = domainAnchored
    ? '^[a-zA-Z][a-zA-Z0-9+.\\-]*://(?:[^/?#@]*@)?(?:[^/?#]*\\.)?'
    : startAnchored
      ? '^'
      : '';
  return new RegExp(`${prefix}${compiledBody}${endAnchored ? '$' : ''}`, caseSensitive ? '' : 'i');
}

/**
 * 取得带缓存的 `urlFilter` 正则。
 * @param urlFilter `urlFilter` 表达式
 * @param caseSensitive 是否区分大小写
 * @returns 编译后的正则
 */
function getUrlFilterRegExp(urlFilter: string, caseSensitive: boolean): RegExp {
  /** 含大小写标记的缓存键。 */
  const key = `${caseSensitive ? 'cs' : 'ci'}:${urlFilter}`;
  /** 缓存命中项。 */
  const cached = urlFilterCache.get(key);
  if (cached) {
    return cached;
  }
  if (urlFilterCache.size >= DNR_REGEXP_CACHE_LIMIT) {
    urlFilterCache.clear();
  }
  /** 本次编译结果。 */
  const compiled = compileUrlFilter(urlFilter, caseSensitive);
  urlFilterCache.set(key, compiled);
  return compiled;
}

/**
 * 取得带缓存的 `regexFilter` 正则；语法不被 JS 引擎接受时缓存为 `undefined`。
 * @param regexFilter `regexFilter` 表达式
 * @param caseSensitive 是否区分大小写
 * @returns 编译后的正则或 `undefined`
 */
function getRegexFilterRegExp(regexFilter: string, caseSensitive: boolean): RegExp | undefined {
  /** 含大小写标记的缓存键。 */
  const key = `${caseSensitive ? 'cs' : 'ci'}:${regexFilter}`;
  if (regexFilterCache.has(key)) {
    return regexFilterCache.get(key);
  }
  if (regexFilterCache.size >= DNR_REGEXP_CACHE_LIMIT) {
    regexFilterCache.clear();
  }
  /** 本次编译结果。 */
  let compiled: RegExp | undefined;
  try {
    compiled = new RegExp(regexFilter, caseSensitive ? '' : 'i');
  } catch {
    compiled = undefined;
  }
  regexFilterCache.set(key, compiled);
  return compiled;
}

/**
 * 将 Chrome DNR `HeaderInfo` 值匹配模式编译为大小写不敏感的全串正则。
 *
 * 严格遵循 Chrome 规范：
 * - `*` 匹配任意数量字符（`.*`）；
 * - `?` 匹配 **0 或 1 个字符**（`.?`，绝非 `.`）；
 * - `\*`、`\?`、`\\` 按反斜杠转义为字面量；
 * - 空串 `""` 编译为 `/^$/i`，合法匹配空响应头值。
 * @param pattern 响应头值匹配模式
 * @returns 编译后的大小写不敏感正则
 */
export function compileHeaderValuePattern(pattern: string): RegExp {
  /** 缓存命中项。 */
  const cached = headerValuePatternCache.get(pattern);
  if (cached) {
    return cached;
  }
  if (headerValuePatternCache.size >= DNR_REGEXP_CACHE_LIMIT) {
    headerValuePatternCache.clear();
  }
  /** 逐步拼接的正则源码。 */
  let source = '^';
  for (let index = 0; index < pattern.length; index += 1) {
    /** 当前字符。 */
    const char = pattern[index] ?? '';
    if (char === '\\') {
      /** 反斜杠后的下一个字符。 */
      const next = pattern[index + 1];
      if (next === '*' || next === '?' || next === '\\') {
        source += `\\${next}`;
        index += 1;
      } else {
        source += '\\\\';
      }
      continue;
    }
    if (char === '*') {
      source += '.*';
      continue;
    }
    if (char === '?') {
      // Chrome HeaderInfo 中 `?` 表示 0 或 1 个字符。
      source += '.?';
      continue;
    }
    source += HEADER_REGEX_META_CHARS.has(char) ? `\\${char}` : char;
  }
  source += '$';
  /** 编译结果。 */
  const compiled = new RegExp(source, 'i');
  headerValuePatternCache.set(pattern, compiled);
  return compiled;
}

/**
 * 判断一组响应头是否命中单条 `DnrHeaderInfo` 条件。
 *
 * 若响应头不存在，即使仅配置了 `excludedValues` 也返回 `false`（匹配「头不存在」需放进 `excludedResponseHeaders`）。
 * @param info 单条响应头条件
 * @param responseHeaders 服务端返回的响应头列表
 * @returns 是否命中
 */
function matchHeaderInfo(info: DnrHeaderInfo, responseHeaders: readonly DnrMatchHeader[]): boolean {
  /** 目标小写头名。 */
  const targetName = info.header.trim().toLowerCase();
  /** 同名响应头的全部值列表。 */
  const matchedValues = responseHeaders
    .filter((entry) => entry.name.toLowerCase() === targetName)
    .map((entry) => entry.value ?? '');
  if (matchedValues.length === 0) {
    return false;
  }
  if (info.excludedValues && info.excludedValues.length > 0) {
    /** 排除值模式正则列表。 */
    const excludedPatterns = info.excludedValues.map(compileHeaderValuePattern);
    if (matchedValues.some((value) => excludedPatterns.some((pattern) => pattern.test(value)))) {
      return false;
    }
  }
  if (info.values !== undefined) {
    /** 包含值模式正则列表。 */
    const includedPatterns = info.values.map(compileHeaderValuePattern);
    return matchedValues.some((value) => includedPatterns.some((pattern) => pattern.test(value)));
  }
  return true;
}

/**
 * 判断一次请求是否命中 Chrome DNR `RuleCondition`（覆盖全部 20 个原生字段）。
 * @param condition DNR 规则条件
 * @param request 待判定的请求上下文
 * @returns 是否命中
 */
export function matchDnrCondition(condition: DnrRuleCondition, request: DnrMatchRequest): boolean {
  /** 标准化后的完整请求 URL（punycode 主机 + UTF-8 百分号编码）。 */
  const canonicalUrl = canonicalizeUrlForDnr(request.url);
  /** 解析后的请求 URL 对象。 */
  const parsedUrl = tryParseUrl(canonicalUrl);
  /** `urlFilter` / `regexFilter` 是否区分大小写（Chrome 118+ 默认 `false`）。 */
  const caseSensitive = condition.isUrlFilterCaseSensitive === true;

  // 关键步骤 1：URL 过滤（两者均省略则匹配全部 URL）
  if (condition.regexFilter !== undefined) {
    if (!getRegexFilterRegExp(condition.regexFilter, caseSensitive)?.test(canonicalUrl)) {
      return false;
    }
  } else if (condition.urlFilter !== undefined) {
    if (!getUrlFilterRegExp(condition.urlFilter, caseSensitive).test(canonicalUrl)) {
      return false;
    }
  }

  // 关键步骤 2：请求方法过滤（仅 `requestMethods` 排除非 HTTP/HTTPS 请求，`excludedRequestMethods` 不排除非 HTTP/HTTPS 请求）
  /** 当前 URL 是否为 HTTP / HTTPS 协议（无法解析 URL 时保守按 true 处理）。 */
  const isHttpOrHttps =
    !parsedUrl || parsedUrl.protocol === 'http:' || parsedUrl.protocol === 'https:';
  if (condition.requestMethods !== undefined) {
    if (!isHttpOrHttps) {
      return false;
    }
    if (
      request.method !== undefined &&
      !condition.requestMethods.includes(normalizeDnrMethod(request.method))
    ) {
      return false;
    }
  } else if (
    isHttpOrHttps &&
    condition.excludedRequestMethods !== undefined &&
    condition.excludedRequestMethods.length > 0 &&
    request.method !== undefined &&
    condition.excludedRequestMethods.includes(normalizeDnrMethod(request.method))
  ) {
    return false;
  }

  // 关键步骤 3：资源类型过滤（`excludedResourceTypes: []` 匹配全 15 类；两者同省才排除 `main_frame`）
  if (request.resourceType !== undefined) {
    if (condition.resourceTypes !== undefined) {
      if (!condition.resourceTypes.includes(request.resourceType)) {
        return false;
      }
    } else if (condition.excludedResourceTypes !== undefined) {
      if (condition.excludedResourceTypes.includes(request.resourceType)) {
        return false;
      }
    } else if (request.resourceType === DnrResourceType.MainFrame) {
      return false;
    }
  }

  // 关键步骤 4：目标请求域名
  if (
    condition.requestDomains !== undefined ||
    (condition.excludedRequestDomains !== undefined && condition.excludedRequestDomains.length > 0)
  ) {
    /** 请求主机名（小写）；无主机时为 null。 */
    const requestHost = parsedUrl?.hostname ? parsedUrl.hostname.toLowerCase() : null;
    if (!matchDomainPair(requestHost, condition.requestDomains, condition.excludedRequestDomains)) {
      return false;
    }
  }

  // 关键步骤 5：发起方域名（兼容历史 `domains` / `excludedDomains`）
  /** 生效的正向发起方域名列表。 */
  const initiatorIncluded = condition.initiatorDomains ?? condition.domains;
  /** 生效的反向排除发起方域名列表。 */
  const initiatorExcluded = condition.excludedInitiatorDomains ?? condition.excludedDomains;
  if (
    request.initiatorUrl !== undefined &&
    (initiatorIncluded !== undefined || (initiatorExcluded !== undefined && initiatorExcluded.length > 0))
  ) {
    /** 发起方主机名（小写）；无发起方时为 null。 */
    const initiatorHost =
      request.initiatorUrl === null
        ? null
        : (tryParseUrl(request.initiatorUrl)?.hostname.toLowerCase() ?? null);
    if (!matchDomainPair(initiatorHost, initiatorIncluded, initiatorExcluded)) {
      return false;
    }
  }

  // 关键步骤 6：顶层文档域名（无关联顶层文档时按 Chrome 规范回退至 `initiatorUrl`）
  if (
    condition.topDomains !== undefined ||
    (condition.excludedTopDomains !== undefined && condition.excludedTopDomains.length > 0)
  ) {
    /** 参与顶层域名判定的参考 URL（`undefined` 表示调用方未提供任何上下文）。 */
    const effectiveTopUrl =
      request.topUrl !== undefined && request.topUrl !== null
        ? request.topUrl
        : request.initiatorUrl !== undefined
          ? request.initiatorUrl
          : request.topUrl;
    if (effectiveTopUrl !== undefined) {
      /** 顶层主机名（小写）。 */
      const topHost =
        effectiveTopUrl === null
          ? null
          : (tryParseUrl(effectiveTopUrl)?.hostname.toLowerCase() ?? null);
      if (!matchDomainPair(topHost, condition.topDomains, condition.excludedTopDomains)) {
        return false;
      }
    }
  }

  // 关键步骤 7：第一方 / 第三方域名关系
  if (condition.domainType !== undefined) {
    /** 当前请求是否为第一方；上下文缺失时为 `undefined` 并跳过。 */
    let isFirstParty = request.isFirstParty;
    if (isFirstParty === undefined && request.initiatorUrl !== undefined) {
      if (request.initiatorUrl === null) {
        isFirstParty = true;
      } else {
        /** 发起方主机名。 */
        const initiatorHost = tryParseUrl(request.initiatorUrl)?.hostname.toLowerCase();
        /** 目标请求主机名。 */
        const requestHost = parsedUrl?.hostname.toLowerCase();
        if (initiatorHost && requestHost) {
          isFirstParty =
            extractHeuristicSite(initiatorHost) === extractHeuristicSite(requestHost);
        }
      }
    }
    if (isFirstParty !== undefined) {
      if (condition.domainType === DnrDomainType.FirstParty && !isFirstParty) {
        return false;
      }
      if (condition.domainType === DnrDomainType.ThirdParty && isFirstParty) {
        return false;
      }
    }
  }

  // 关键步骤 8：标签页 ID（排除优先，支持 `-1` 非标签页请求）
  if (request.tabId !== undefined) {
    if (condition.excludedTabIds?.includes(request.tabId)) {
      return false;
    }
    if (condition.tabIds !== undefined && !condition.tabIds.includes(request.tabId)) {
      return false;
    }
  }

  // 关键步骤 9：响应头条件（Chrome 128+，`excludedResponseHeaders` 优先）
  if (request.responseHeaders !== undefined) {
    /** 当前请求的响应头列表。 */
    const headers = request.responseHeaders;
    if (
      condition.excludedResponseHeaders &&
      condition.excludedResponseHeaders.some((info) => matchHeaderInfo(info, headers))
    ) {
      return false;
    }
    if (
      condition.responseHeaders !== undefined &&
      !condition.responseHeaders.some((info) => matchHeaderInfo(info, headers))
    ) {
      return false;
    }
  }

  return true;
}
