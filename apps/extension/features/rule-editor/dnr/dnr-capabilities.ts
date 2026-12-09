/** `condition.responseHeaders` / `excludedResponseHeaders` 所需的最低 Chrome 主版本号。 */
const DNR_RESPONSE_HEADERS_MIN_CHROME = 128;

/** `condition.topDomains` / `excludedTopDomains` 所需的最低 Chrome 主版本号。 */
const DNR_TOP_DOMAINS_MIN_CHROME = 145;

/** `RuleConditionKeys` 枚举中对应 `responseHeaders` 能力的键名。 */
const RULE_CONDITION_KEY_RESPONSE_HEADERS = 'RESPONSE_HEADERS';

/** `RuleConditionKeys` 枚举中对应 `topDomains` 能力的键名。 */
const RULE_CONDITION_KEY_TOP_DOMAINS = 'TOP_DOMAINS';

/** 仅匹配 Chromium / Google Chrome 品牌名，避免 Opera / Edge / Vivaldi 自身版本号误判。 */
const CHROMIUM_BRAND_PATTERN = /^(?:chromium|google chrome)$/i;

/** 从 `navigator.userAgent` 提取 Chromium / Chrome 主版本号的正则。 */
const CHROMIUM_UA_MAJOR_PATTERN = /Chrom(?:e|ium)\/(\d+)/;

/** 提取版本号文本开头主版本整数的正则。 */
const LEADING_DIGITS_PATTERN = /^(\d+)/;

/** 无法探测运行环境（如 SSR 或非 Chromium 测试环境）时的默认能力快照。 */
const DEFAULT_CAPABILITIES: DnrBrowserCapabilities = {
  responseHeaders: true,
  topDomains: true,
};

/** 当前浏览器对高版本 Chrome DNR 条件字段的支持能力。 */
export interface DnrBrowserCapabilities {
  /** 是否支持 `condition.responseHeaders` / `excludedResponseHeaders`（Chrome 128+）。 */
  responseHeaders: boolean;
  /** 是否支持 `condition.topDomains` / `excludedTopDomains`（Chrome 145+）。 */
  topDomains: boolean;
}

/** 单个 UA Client Hints 品牌版本条目。 */
interface UserAgentBrandEntry {
  /** 浏览器或内核品牌名称。 */
  brand: string;
  /** 品牌主版本号或完整版本字符串。 */
  version: string;
}

/** 可选的浏览器能力探测环境快照（供 SSR 安全隔离与单元测试注入）。 */
interface DnrBrowserCapabilityEnv {
  /** 浏览器暴露的 `declarativeNetRequest.RuleConditionKeys` 枚举对象（Chrome 145+）。 */
  ruleConditionKeys?: Readonly<Record<string, unknown>> | null;
  /** `navigator.userAgentData`（UA Client Hints）快照。 */
  userAgentData?: {
    /** 品牌与主版本列表。 */
    brands?: readonly UserAgentBrandEntry[];
  } | null;
  /** `navigator.userAgent` 字符串。 */
  userAgent?: string | null;
}

/** 带有 `declarativeNetRequest.RuleConditionKeys` 扩展命名空间的最小全局视图。 */
interface ExtensionApiNamespace {
  /** `declarativeNetRequest` 命名空间。 */
  declarativeNetRequest?: {
    /** Chrome 145+ 提供的条件字段键名枚举对象。 */
    RuleConditionKeys?: Readonly<Record<string, unknown>>;
  };
}

/** 扩展全局对象最小类型视图（兼容 WebExtension `browser` 与 Chrome MV3 `chrome`）。 */
interface GlobalExtensionScope {
  /** 标准 WebExtension 全局对象。 */
  browser?: ExtensionApiNamespace;
  /** Chromium 原生扩展全局对象。 */
  chrome?: ExtensionApiNamespace;
}

/** 含可选 `userAgentData` 的 `Navigator` 最小类型视图。 */
interface NavigatorWithUserAgentData {
  /** UA Client Hints 对象。 */
  userAgentData?: {
    /** 品牌与主版本列表。 */
    brands?: readonly UserAgentBrandEntry[];
  };
  /** 传统 User-Agent 字符串。 */
  userAgent?: string;
}

/**
 * 安全读取当前运行时的扩展 API 枚举与 `navigator` 版本信息（SSR 安全，零第三方依赖）。
 * @returns 当前运行时环境快照
 */
function readRuntimeCapabilityEnv(): DnrBrowserCapabilityEnv {
  /** 探测到的 `RuleConditionKeys` 枚举对象。 */
  let ruleConditionKeys: Readonly<Record<string, unknown>> | undefined;
  try {
    /** 全局扩展 API 视图。 */
    const scope = globalThis as unknown as GlobalExtensionScope;
    /** 优先读取 `browser` 命名空间，Chrome MV3 未注入 `browser` 时回退 `chrome`。 */
    const browserKeys =
      typeof scope.browser !== 'undefined'
        ? scope.browser?.declarativeNetRequest?.RuleConditionKeys
        : undefined;
    /** Chromium 原生 `chrome.declarativeNetRequest.RuleConditionKeys`。 */
    const chromeKeys =
      typeof scope.chrome !== 'undefined'
        ? scope.chrome?.declarativeNetRequest?.RuleConditionKeys
        : undefined;
    ruleConditionKeys = browserKeys ?? chromeKeys;
  } catch {
    ruleConditionKeys = undefined;
  }

  /** 当前环境的 `navigator` 视图（SSR 下可能不存在）。 */
  const nav =
    typeof navigator !== 'undefined' ? (navigator as unknown as NavigatorWithUserAgentData) : null;
  return {
    ruleConditionKeys,
    userAgentData: nav?.userAgentData ?? null,
    userAgent: typeof nav?.userAgent === 'string' ? nav.userAgent : null,
  };
}

/**
 * 将版本字符串开头解析为正整数主版本号。
 * @param rawVersion 原始版本字符串（如 `'128'` 或 `'128.0.0.0'`）
 * @returns 合法正整数主版本号；无法解析时返回 `null`
 */
function parsePositiveMajor(rawVersion: string): number | null {
  /** 匹配到的前导数字片段。 */
  const matched = LEADING_DIGITS_PATTERN.exec(rawVersion.trim());
  /** 捕获组中的主版本数字文本。 */
  const digits = matched?.[1];
  if (!digits) {
    return null;
  }
  /** 转换后的十进制整数。 */
  const major = Number.parseInt(digits, 10);
  return Number.isSafeInteger(major) && major > 0 ? major : null;
}

/**
 * 从 UA Client Hints 或 `userAgent` 中提取 Chromium 主版本号。
 * @param env 能力探测环境快照
 * @returns Chromium 主版本号；无法识别时返回 `null`
 */
function parseChromiumMajorVersion(env: DnrBrowserCapabilityEnv): number | null {
  /** UA Client Hints 品牌列表。 */
  const brands = env.userAgentData?.brands;
  if (Array.isArray(brands)) {
    for (const entry of brands) {
      if (typeof entry.brand !== 'string' || typeof entry.version !== 'string') {
        continue;
      }
      if (!CHROMIUM_BRAND_PATTERN.test(entry.brand.trim())) {
        continue;
      }
      /** 解析出的 Chromium 主版本号。 */
      const major = parsePositiveMajor(entry.version);
      if (major !== null) {
        return major;
      }
    }
  }

  if (typeof env.userAgent === 'string') {
    /** UA 字符串中的 `Chrome/xxx` 或 `Chromium/xxx` 匹配结果。 */
    const matched = CHROMIUM_UA_MAJOR_PATTERN.exec(env.userAgent);
    /** 捕获组中的主版本数字文本。 */
    const majorText = matched?.[1];
    if (majorText) {
      return parsePositiveMajor(majorText);
    }
  }

  return null;
}

/**
 * 探测当前浏览器对高版本 Chrome DNR 条件字段（`responseHeaders` / `topDomains`）的支持情况：
 * 1. API 特性探测：仅当 `RuleConditionKeys` 枚举对象实际存在时判定 `RESPONSE_HEADERS` / `TOP_DOMAINS`；
 *    Chrome 145 以下无该枚举对象，此时必须回退版本检测，避免误判不支持 `responseHeaders`；
 * 2. Chromium 主版本号兜底：优先读 `userAgentData.brands` 中的 `Chromium` / `Google Chrome`，再回退 `userAgent`；
 * 3. 无法探测（SSR 或未知测试环境）时默认全部支持。
 * @param env 可选的注入环境快照；传入时严格隔离全局状态以便单元测试
 * @returns 高版本 DNR 条件字段支持能力布尔表
 */
export function detectDnrBrowserCapabilities(
  env?: DnrBrowserCapabilityEnv,
): DnrBrowserCapabilities {
  /** 本次探测实际使用的环境快照。 */
  const runtimeEnv = env ?? readRuntimeCapabilityEnv();
  /** Chrome 145+ 提供的原生条件键枚举对象。 */
  const ruleConditionKeys = runtimeEnv.ruleConditionKeys;

  // 关键步骤：仅在枚举对象存在时按 API 特性判定；undefined/null 表示低版本无该枚举，需回退版本检测。
  if (ruleConditionKeys !== null && typeof ruleConditionKeys === 'object') {
    return {
      responseHeaders: ruleConditionKeys[RULE_CONDITION_KEY_RESPONSE_HEADERS] !== undefined,
      topDomains: ruleConditionKeys[RULE_CONDITION_KEY_TOP_DOMAINS] !== undefined,
    };
  }

  /** 解析出的 Chromium 主版本号。 */
  const chromiumMajor = parseChromiumMajorVersion(runtimeEnv);
  if (chromiumMajor !== null) {
    return {
      responseHeaders: chromiumMajor >= DNR_RESPONSE_HEADERS_MIN_CHROME,
      topDomains: chromiumMajor >= DNR_TOP_DOMAINS_MIN_CHROME,
    };
  }

  return { ...DEFAULT_CAPABILITIES };
}
