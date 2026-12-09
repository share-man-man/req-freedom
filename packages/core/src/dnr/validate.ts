import type {
  DnrHeaderInfo,
  DnrModifyHeaderInfo,
  DnrNativeRule,
  DnrRule,
  DnrRuleCondition,
  DnrRuleWarning,
  DnrTransformScheme,
  RuleGroup,
} from '@req-freedom/shared';
import {
  DNR_ALLOW_ALL_REQUESTS_RESOURCE_TYPES,
  DNR_ALLOWED_REDIRECT_PROTOCOLS,
  DNR_ALLOWED_TRANSFORM_SCHEMES,
  DNR_MAX_INT32,
  DNR_MIN_PRIORITY,
  DNR_MIN_RULE_ID,
  DNR_TAB_ID_NONE,
  DnrDomainType,
  DnrRequestMethod,
  DnrResourceType,
  DnrRuleActionType,
  DnrRuleTarget,
  DnrRuleWarningCode,
  HeaderOperation,
  RuleValidationCode,
  hasResponseHeaderCondition,
  isAppendableRequestHeader,
  isAsciiString,
  isDnrRule,
  isPlainRecord,
  isValidDnrDomain,
  isValidDnrTransformHost,
  isValidDnrTransformPort,
  isValidHttpHeaderName,
  isValidHttpHeaderValue,
} from '@req-freedom/shared';
import { countRegexCaptureGroups, getMaxRegexCaptureRef } from '../utils';
import type { RuleValidationIssue } from '../validation/rule-draft';
import { getDnrRuleTarget, type DnrRuleIdConflict } from './compile';

/** `validateDnrRuleDraftAll` 返回的完整校验报告（含全部阻塞错误与非阻塞警告）。 */
interface DnrRuleValidationReport {
  /** 阻塞保存/导入的结构化错误列表（含精确带下标 `field` 路径）。 */
  issues: RuleValidationIssue[];
  /** 非阻塞告警列表（如 RE2 前瞻断言、响应头条件搭配 `requestHeaders`）。 */
  warnings: DnrRuleWarning[];
}

/** DNR 数字 ID 唯一性检查模式：保存时强制全局唯一，运行时/导入可按目标池区分。 */
type DnrRuleIdUniquenessMode = 'global' | 'per-target';

/** `validateDnrRuleIdUniqueness` 的返回结果。 */
interface DnrRuleIdUniquenessResult {
  /** 违反当前模式的重复 ID 冲突列表。 */
  conflicts: DnrRuleIdConflict[];
  /** `per-target` 模式下跨 `dynamic` / `session` 规则集共享 ID 的非阻塞警告。 */
  crossTargetWarnings: DnrRuleWarning[];
}

/** 合法 DNR 动作类型集合。 */
const VALID_ACTION_TYPES = new Set<string>(Object.values(DnrRuleActionType));

/** 合法 DNR 域名关系枚举集合。 */
const VALID_DOMAIN_TYPES = new Set<string>(Object.values(DnrDomainType));

/** 合法 DNR 资源类型枚举集合（15 项）。 */
const VALID_RESOURCE_TYPES = new Set<string>(Object.values(DnrResourceType));

/** 合法 DNR 请求方法枚举集合（9 项小写）。 */
const VALID_REQUEST_METHODS = new Set<string>(Object.values(DnrRequestMethod));

/** 合法 Header 操作枚举集合。 */
const VALID_HEADER_OPERATIONS = new Set<string>(Object.values(HeaderOperation));

/** `allowAllRequests` 允许的资源类型集合。 */
const ALLOW_ALL_REQUESTS_TYPES = new Set<string>(DNR_ALLOW_ALL_REQUESTS_RESOURCE_TYPES);

/** `URLTransform.scheme` 允许协议集合。 */
const ALLOWED_TRANSFORM_SCHEMES = new Set<string>(DNR_ALLOWED_TRANSFORM_SCHEMES);

/** `redirect.url` 允许协议集合。 */
const ALLOWED_REDIRECT_PROTOCOLS = new Set<string>(DNR_ALLOWED_REDIRECT_PROTOCOLS);

/** `redirect` 四选一互斥键名列表。 */
const REDIRECT_MODE_KEYS = ['url', 'extensionPath', 'regexSubstitution', 'transform'] as const;

/** `URLTransform` 全部 9 个子字段键名列表。 */
const TRANSFORM_SUBFIELD_KEYS = [
  'scheme',
  'host',
  'port',
  'path',
  'username',
  'password',
  'fragment',
  'query',
  'queryTransform',
] as const;

/** URL / extensionPath 禁止包含的空白字符模式。 */
const FORBIDDEN_URL_WHITESPACE_PATTERN = /\s/;

/** `URLTransform` 中仅需校验字符串类型（允许 `""` 清空）的自由文本字段名列表。 */
const TRANSFORM_PLAIN_STRING_FIELDS = ['path', 'username', 'password'] as const;

/** 显式 `scheme://host` 前缀模式，防止 `new URL('https:example.com')` 自动补斜杠。 */
const EXPLICIT_HIERARCHICAL_URL_PREFIX = /^(?:https?|chrome-extension):\/\/[^/?#]+(?:[/?#]|$)/i;

/**
 * 判断 URL 或 `extensionPath` 是否包含空白或 ASCII 控制字符（`0x00–0x1f`、`0x7f`）。
 * 采用码元检查以避免正则字面量触发控制字符 lint 告警。
 * @param value 待检测字符串
 * @returns 包含空白或控制字符时返回 true
 */
function hasForbiddenUrlChar(value: string): boolean {
  if (FORBIDDEN_URL_WHITESPACE_PATTERN.test(value)) {
    return true;
  }
  for (let index = 0; index < value.length; index += 1) {
    /** 当前字符的 UTF-16 码元。 */
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

/**
 * 判断数值是否为合法的 Chrome DNR `tabId`（`[DNR_TAB_ID_NONE, DNR_MAX_INT32]` 内的安全整数）。
 * @param value 待判断值
 * @returns 满足范围与整数约束时返回 true
 */
function isValidDnrTabId(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= DNR_TAB_ID_NONE &&
    value <= DNR_MAX_INT32
  );
}

/**
 * 判断数值是否为 `[min, DNR_MAX_INT32]` 内的安全整数。
 * @param value 待判断值
 * @param min 合法下限
 * @returns 满足范围与整数约束时返回 true
 */
function isValidDnrPositiveInt(value: unknown, min: number): value is number {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= min &&
    value <= DNR_MAX_INT32
  );
}

/**
 * 判断字符串是否为允许的 `redirect.url`（仅接受 `http:` / `https:` / `chrome-extension:` 绝对地址）。
 * @param value 待校验 URL
 * @returns 合法时返回 true
 */
function isValidDnrRedirectUrl(value: string): boolean {
  if (
    !value ||
    hasForbiddenUrlChar(value) ||
    !EXPLICIT_HIERARCHICAL_URL_PREFIX.test(value)
  ) {
    return false;
  }
  try {
    /** 解析后的绝对 URL 对象。 */
    const parsed = new URL(value);
    return ALLOWED_REDIRECT_PROTOCOLS.has(parsed.protocol) && parsed.host !== '';
  } catch {
    return false;
  }
}

/**
 * 检测正则表达式源码中是否包含 Chrome RE2 不支持的前瞻 / 后瞻断言（忽略转义与字符类）。
 * @param pattern 正则表达式源码
 * @returns 检测到 `(?=` / `(?!` / `(?<=` / `(?<!` 时返回 true
 */
function hasUnsupportedRe2Lookaround(pattern: string): boolean {
  /** 当前是否位于 `[...]` 字符类内部。 */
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
    if (char !== '(' || pattern[index + 1] !== '?') {
      continue;
    }
    /** `(?` 后的第三个字符。 */
    const third = pattern[index + 2];
    if (third === '=' || third === '!') {
      return true;
    }
    if (third === '<') {
      /** `(?<` 后的第四个字符。 */
      const fourth = pattern[index + 3];
      if (fourth === '=' || fourth === '!') {
        return true;
      }
    }
  }
  return false;
}

/**
 * 判断 DNR 规则在调用 `chrome.declarativeNetRequest.isRegexSupported` 时是否需要开启 `requireCapturing`。
 *
 * 对齐 Chromium 行为：只要 `action.type === 'redirect'` 且指定了 `regexSubstitution` 即返回 `true`
 * （含 `\0` 或无反向引用但含捕获组的复杂正则，避免预校验漏报 `memoryLimitExceeded`）。
 * @param dnr DNR 原生规则
 * @returns 需要正则捕获能力时返回 true
 */
export function dnrRuleRequiresRegexCapturing(dnr: DnrNativeRule): boolean {
  return (
    dnr.action.type === DnrRuleActionType.Redirect &&
    isPlainRecord(dnr.action.redirect) &&
    typeof dnr.action.redirect.regexSubstitution === 'string'
  );
}

/**
 * 校验单侧 Header 修改项列表（`requestHeaders` 或 `responseHeaders`）。
 * @param headers 修改项列表
 * @param targetField 锚点路径前缀（如 `dnr.action.requestHeaders`）
 * @param isRequest 是否为请求头侧（用于 `append` 21 项白名单校验）
 * @param issues 错误累积数组
 */
function validateModifyHeaderList(
  headers: readonly DnrModifyHeaderInfo[],
  targetField: string,
  isRequest: boolean,
  issues: RuleValidationIssue[],
): void {
  if (headers.length === 0) {
    issues.push({ field: targetField, code: RuleValidationCode.DnrHeaderArrayEmpty });
    return;
  }
  headers.forEach((item, index) => {
    /** 当前项的带下标路径前缀。 */
    const itemPath = `${targetField}[${index}]`;
    if (!isPlainRecord(item)) {
      issues.push({ field: itemPath, code: RuleValidationCode.HeaderNameRequired });
      return;
    }
    /** 原始记录视图，兼容检查非法字段。 */
    const raw = item as unknown as Record<string, unknown>;
    /** Header 名称。 */
    const header = typeof raw.header === 'string' ? raw.header.trim() : '';
    if (!header) {
      issues.push({ field: `${itemPath}.header`, code: RuleValidationCode.HeaderNameRequired });
    } else if (!isValidHttpHeaderName(header)) {
      issues.push({ field: `${itemPath}.header`, code: RuleValidationCode.HeaderNameInvalid });
    }
    /** 操作类型。 */
    const operation = raw.operation;
    if (typeof operation !== 'string' || !VALID_HEADER_OPERATIONS.has(operation)) {
      issues.push({
        field: `${itemPath}.operation`,
        code: RuleValidationCode.DnrActionTypeInvalid,
      });
      return;
    }
    if (operation === HeaderOperation.Remove) {
      if (raw.value !== undefined) {
        issues.push({
          field: `${itemPath}.value`,
          code: RuleValidationCode.DnrHeaderRemoveValueForbidden,
        });
      }
      return;
    }
    if (
      isRequest &&
      operation === HeaderOperation.Append &&
      header &&
      isValidHttpHeaderName(header) &&
      !isAppendableRequestHeader(header)
    ) {
      issues.push({
        field: `${itemPath}.header`,
        code: RuleValidationCode.DnrAppendHeaderUnsupported,
      });
    }
    if (typeof raw.value !== 'string') {
      issues.push({ field: `${itemPath}.value`, code: RuleValidationCode.DnrHeaderValueRequired });
    } else if (!isValidHttpHeaderValue(raw.value)) {
      issues.push({ field: `${itemPath}.value`, code: RuleValidationCode.HeaderValueInvalid });
    }
  });
}

/**
 * 校验 `action.redirect.transform`（含 `query` / `queryTransform` 互斥与至少 1 个子字段约束）。
 * @param transform 原始变换记录
 * @param issues 错误累积数组
 */
function validateUrlTransform(
  transform: Record<string, unknown>,
  issues: RuleValidationIssue[],
): void {
  /** `transform` 锚点路径前缀。 */
  const basePath = 'dnr.action.redirect.transform';
  /** 已定义的子字段数量（`""` 视为已定义，用于清空对应 URL 段）。 */
  const definedCount = TRANSFORM_SUBFIELD_KEYS.filter((key) => transform[key] !== undefined).length;
  if (definedCount === 0) {
    issues.push({ field: basePath, code: RuleValidationCode.DnrTransformEmpty });
    return;
  }
  if (transform.scheme !== undefined) {
    if (
      typeof transform.scheme !== 'string' ||
      !ALLOWED_TRANSFORM_SCHEMES.has(transform.scheme as DnrTransformScheme)
    ) {
      issues.push({
        field: `${basePath}.scheme`,
        code: RuleValidationCode.DnrTransformSchemeInvalid,
      });
    }
  }
  if (transform.host !== undefined) {
    if (typeof transform.host !== 'string' || !isValidDnrTransformHost(transform.host)) {
      issues.push({
        field: `${basePath}.host`,
        code: RuleValidationCode.DnrTransformHostInvalid,
      });
    }
  }
  if (transform.port !== undefined) {
    if (typeof transform.port !== 'string' || !isValidDnrTransformPort(transform.port)) {
      issues.push({
        field: `${basePath}.port`,
        code: RuleValidationCode.DnrTransformPortInvalid,
      });
    }
  }
  for (const field of TRANSFORM_PLAIN_STRING_FIELDS) {
    if (transform[field] !== undefined && typeof transform[field] !== 'string') {
      issues.push({
        field: `${basePath}.${field}`,
        code: RuleValidationCode.DnrActionUnexpectedFields,
      });
    }
  }
  if (transform.fragment !== undefined) {
    if (
      typeof transform.fragment !== 'string' ||
      (transform.fragment !== '' && !transform.fragment.startsWith('#'))
    ) {
      issues.push({
        field: `${basePath}.fragment`,
        code: RuleValidationCode.DnrTransformFragmentInvalid,
      });
    }
  }
  if (transform.query !== undefined && transform.queryTransform !== undefined) {
    issues.push({
      field: `${basePath}.query`,
      code: RuleValidationCode.DnrTransformQueryConflict,
    });
  }
  if (transform.query !== undefined) {
    if (
      typeof transform.query !== 'string' ||
      (transform.query !== '' && !transform.query.startsWith('?'))
    ) {
      issues.push({
        field: `${basePath}.query`,
        code: RuleValidationCode.DnrTransformQueryInvalid,
      });
    }
  }
  if (transform.queryTransform !== undefined) {
    /** `queryTransform` 锚点路径。 */
    const qtPath = `${basePath}.queryTransform`;
    if (!isPlainRecord(transform.queryTransform)) {
      issues.push({ field: qtPath, code: RuleValidationCode.DnrQueryTransformEmpty });
      return;
    }
    /** `removeParams` 字段值。 */
    const removeParams = transform.queryTransform.removeParams;
    /** `addOrReplaceParams` 字段值。 */
    const addOrReplaceParams = transform.queryTransform.addOrReplaceParams;
    /** 是否包含至少一项 `removeParams`。 */
    const hasRemove = Array.isArray(removeParams) && removeParams.length > 0;
    /** 是否包含至少一项 `addOrReplaceParams`。 */
    const hasAddOrReplace = Array.isArray(addOrReplaceParams) && addOrReplaceParams.length > 0;
    if (!hasRemove && !hasAddOrReplace) {
      issues.push({ field: qtPath, code: RuleValidationCode.DnrQueryTransformEmpty });
      return;
    }
    if (Array.isArray(removeParams)) {
      removeParams.forEach((param, index) => {
        if (typeof param !== 'string' || param.trim() === '') {
          issues.push({
            field: `${qtPath}.removeParams[${index}]`,
            code: RuleValidationCode.DnrQueryParamKeyRequired,
          });
        }
      });
    }
    if (Array.isArray(addOrReplaceParams)) {
      addOrReplaceParams.forEach((entry, index) => {
        if (!isPlainRecord(entry)) {
          issues.push({
            field: `${qtPath}.addOrReplaceParams[${index}].key`,
            code: RuleValidationCode.DnrQueryParamKeyRequired,
          });
          return;
        }
        if (typeof entry.key !== 'string' || entry.key.trim() === '') {
          issues.push({
            field: `${qtPath}.addOrReplaceParams[${index}].key`,
            code: RuleValidationCode.DnrQueryParamKeyRequired,
          });
        }
        if (typeof entry.value !== 'string') {
          issues.push({
            field: `${qtPath}.addOrReplaceParams[${index}].value`,
            code: RuleValidationCode.DnrActionUnexpectedFields,
          });
        }
      });
    }
  }
}

/**
 * 校验单条响应头条件列表（`condition.responseHeaders` 或 `excludedResponseHeaders`）。
 * @param list 响应头条件列表
 * @param basePath 锚点路径前缀
 * @param positive 是否为正向列表（正向禁止 `[]`）
 * @param issues 错误累积数组
 */
function validateHeaderInfoList(
  list: readonly DnrHeaderInfo[],
  basePath: string,
  positive: boolean,
  issues: RuleValidationIssue[],
): void {
  if (positive && list.length === 0) {
    issues.push({ field: basePath, code: RuleValidationCode.DnrResponseHeadersEmpty });
    return;
  }
  list.forEach((item, index) => {
    /** 当前响应头条件路径前缀。 */
    const itemPath = `${basePath}[${index}]`;
    if (!isPlainRecord(item)) {
      issues.push({ field: `${itemPath}.header`, code: RuleValidationCode.HeaderNameRequired });
      return;
    }
    /** 清理空白后的头名。 */
    const header = typeof item.header === 'string' ? item.header.trim() : '';
    if (!header) {
      issues.push({ field: `${itemPath}.header`, code: RuleValidationCode.HeaderNameRequired });
    } else if (!isValidHttpHeaderName(header)) {
      issues.push({ field: `${itemPath}.header`, code: RuleValidationCode.HeaderNameInvalid });
    }
    if (item.values !== undefined) {
      if (!Array.isArray(item.values) || item.values.length === 0) {
        issues.push({
          field: `${itemPath}.values`,
          code: RuleValidationCode.DnrResponseHeaderValuesEmpty,
        });
      } else {
        item.values.forEach((value, valueIndex) => {
          // 关键步骤：空字符串 `""` 合法（匹配空响应头值），isValidHttpHeaderValue('') 返回 true。
          if (typeof value !== 'string' || !isValidHttpHeaderValue(value)) {
            issues.push({
              field: `${itemPath}.values[${valueIndex}]`,
              code: RuleValidationCode.HeaderValueInvalid,
            });
          }
        });
      }
    }
    if (item.excludedValues !== undefined && Array.isArray(item.excludedValues)) {
      item.excludedValues.forEach((value, valueIndex) => {
        if (typeof value !== 'string' || !isValidHttpHeaderValue(value)) {
          issues.push({
            field: `${itemPath}.excludedValues[${valueIndex}]`,
            code: RuleValidationCode.HeaderValueInvalid,
          });
        }
      });
    }
  });
}

/**
 * 校验一条 `DnrRule` 的全部字段与 Chrome DNR 语义约束，返回完整错误与非阻塞警告列表。
 *
 * `field` 路径采用精确带下标格式（如 `dnr.action.requestHeaders[0].header`），
 * 便于 UI 按逐级前缀回退定位字段与所属折叠区。
 * @param rule 待校验的 DNR 业务规则
 * @returns 包含 `issues` 与 `warnings` 的校验报告
 */
export function validateDnrRuleDraftAll(rule: DnrRule): DnrRuleValidationReport {
  /** 累积的阻塞错误列表。 */
  const issues: RuleValidationIssue[] = [];
  /** 累积的非阻塞警告列表。 */
  const warnings: DnrRuleWarning[] = [];

  if (!rule.name.trim()) {
    issues.push({ field: 'name', code: RuleValidationCode.NameRequired });
  }

  /** 原生 DNR 规则配置。 */
  const dnr = rule.dnr;
  if (!isValidDnrPositiveInt(dnr.id, DNR_MIN_RULE_ID)) {
    issues.push({ field: 'dnr.id', code: RuleValidationCode.DnrRuleIdInvalid });
  }
  if (dnr.priority !== undefined && !isValidDnrPositiveInt(dnr.priority, DNR_MIN_PRIORITY)) {
    issues.push({ field: 'dnr.priority', code: RuleValidationCode.DnrPriorityInvalid });
  }

  /** 原始动作对象记录。 */
  const actionRaw = (isPlainRecord(dnr.action) ? dnr.action : {}) as Record<string, unknown>;
  /** 原始条件对象。 */
  const condition = (isPlainRecord(dnr.condition) ? dnr.condition : {}) as DnrRuleCondition;
  /** 动作类型。 */
  const actionType = actionRaw.type;

  // 关键步骤 1：校验 action 及其专属字段与多余字段
  if (typeof actionType !== 'string' || !VALID_ACTION_TYPES.has(actionType)) {
    issues.push({ field: 'dnr.action.type', code: RuleValidationCode.DnrActionTypeInvalid });
  } else {
    /** 当前动作类型允许出现的键名集合。 */
    const allowedActionKeys = new Set<string>(['type']);
    if (actionType === DnrRuleActionType.Redirect) {
      allowedActionKeys.add('redirect');
    } else if (actionType === DnrRuleActionType.ModifyHeaders) {
      allowedActionKeys.add('requestHeaders');
      allowedActionKeys.add('responseHeaders');
    }
    /** 出现在动作对象上但不属于当前动作类型的多余键。 */
    const unexpectedKeys = Object.entries(actionRaw)
      .filter(([key, value]) => value !== undefined && !allowedActionKeys.has(key))
      .map(([key]) => key);
    if (unexpectedKeys.length > 0) {
      issues.push({
        field: unexpectedKeys.includes('redirect') ? 'dnr.action.redirect' : 'dnr.action',
        code: RuleValidationCode.DnrActionUnexpectedFields,
      });
    }

    if (actionType === DnrRuleActionType.Redirect) {
      if (!isPlainRecord(actionRaw.redirect)) {
        issues.push({
          field: 'dnr.action.redirect',
          code: RuleValidationCode.DnrRedirectModeConflict,
        });
      } else {
        /** 重定向配置记录。 */
        const redirect = actionRaw.redirect;
        /** 已定义的重定向分支键列表（Chrome 要求精确四选一）。 */
        const activeModes = REDIRECT_MODE_KEYS.filter((key) => redirect[key] !== undefined);
        if (activeModes.length !== 1) {
          issues.push({
            field: 'dnr.action.redirect',
            code: RuleValidationCode.DnrRedirectModeConflict,
          });
        } else {
          /** 唯一选中的重定向模式键。 */
          const mode = activeModes[0];
          if (mode === 'url') {
            /** 目标 URL。 */
            const targetUrl = typeof redirect.url === 'string' ? redirect.url.trim() : '';
            if (!targetUrl) {
              issues.push({
                field: 'dnr.action.redirect.url',
                code: RuleValidationCode.RedirectUrlRequired,
              });
            } else if (!isValidDnrRedirectUrl(targetUrl)) {
              issues.push({
                field: 'dnr.action.redirect.url',
                code: RuleValidationCode.DnrRedirectUrlInvalid,
              });
            }
          } else if (mode === 'extensionPath') {
            /** 扩展相对路径。 */
            const extensionPath =
              typeof redirect.extensionPath === 'string' ? redirect.extensionPath : '';
            if (
              !extensionPath.startsWith('/') ||
              hasForbiddenUrlChar(extensionPath)
            ) {
              issues.push({
                field: 'dnr.action.redirect.extensionPath',
                code: RuleValidationCode.DnrRedirectExtensionPathInvalid,
              });
            }
          } else if (mode === 'regexSubstitution') {
            /** 正则替换模板。 */
            const substitution =
              typeof redirect.regexSubstitution === 'string'
                ? redirect.regexSubstitution.trim()
                : '';
            if (!substitution) {
              issues.push({
                field: 'dnr.action.redirect.regexSubstitution',
                code: RuleValidationCode.DnrRegexSubstitutionRequired,
              });
            } else if (typeof condition.regexFilter !== 'string' || !condition.regexFilter.trim()) {
              issues.push({
                field: 'dnr.action.redirect.regexSubstitution',
                code: RuleValidationCode.DnrRegexSubstitutionRequiresFilter,
              });
            } else {
              /** 模板中未转义的最大捕获组引用编号（`\0` 不算越界）。 */
              const maxRef = getMaxRegexCaptureRef(substitution);
              if (maxRef > countRegexCaptureGroups(condition.regexFilter.trim())) {
                issues.push({
                  field: 'dnr.action.redirect.regexSubstitution',
                  code: RuleValidationCode.RedirectCaptureGroupOutOfRange,
                });
              }
            }
          } else if (mode === 'transform') {
            if (!isPlainRecord(redirect.transform)) {
              issues.push({
                field: 'dnr.action.redirect.transform',
                code: RuleValidationCode.DnrTransformEmpty,
              });
            } else {
              validateUrlTransform(redirect.transform, issues);
            }
          }
        }
      }
    }

    if (actionType === DnrRuleActionType.ModifyHeaders) {
      /** 请求头修改项列表。 */
      const requestHeaders = actionRaw.requestHeaders;
      /** 响应头修改项列表。 */
      const responseHeaders = actionRaw.responseHeaders;
      if (requestHeaders === undefined && responseHeaders === undefined) {
        issues.push({ field: 'dnr.action', code: RuleValidationCode.ModifyHeadersEmpty });
      }
      if (requestHeaders !== undefined) {
        if (Array.isArray(requestHeaders)) {
          validateModifyHeaderList(
            requestHeaders as DnrModifyHeaderInfo[],
            'dnr.action.requestHeaders',
            true,
            issues,
          );
        } else {
          issues.push({
            field: 'dnr.action.requestHeaders',
            code: RuleValidationCode.DnrHeaderArrayEmpty,
          });
        }
      }
      if (responseHeaders !== undefined) {
        if (Array.isArray(responseHeaders)) {
          validateModifyHeaderList(
            responseHeaders as DnrModifyHeaderInfo[],
            'dnr.action.responseHeaders',
            false,
            issues,
          );
        } else {
          issues.push({
            field: 'dnr.action.responseHeaders',
            code: RuleValidationCode.DnrHeaderArrayEmpty,
          });
        }
      }
    }
  }

  // 关键步骤 2：校验 condition 的 URL 过滤（互斥、非空、纯 ASCII、禁 `||*`）
  if (condition.urlFilter !== undefined && condition.regexFilter !== undefined) {
    issues.push({ field: 'dnr.condition.urlFilter', code: RuleValidationCode.DnrUrlFilterConflict });
  }
  if (condition.urlFilter !== undefined) {
    if (typeof condition.urlFilter !== 'string' || condition.urlFilter === '') {
      issues.push({ field: 'dnr.condition.urlFilter', code: RuleValidationCode.DnrUrlFilterEmpty });
    } else {
      if (!isAsciiString(condition.urlFilter)) {
        issues.push({
          field: 'dnr.condition.urlFilter',
          code: RuleValidationCode.PatternAsciiOnly,
        });
      }
      if (condition.urlFilter.startsWith('||*')) {
        issues.push({
          field: 'dnr.condition.urlFilter',
          code: RuleValidationCode.DnrUrlFilterInvalidPrefix,
        });
      }
    }
  }
  if (condition.regexFilter !== undefined) {
    if (typeof condition.regexFilter !== 'string' || condition.regexFilter === '') {
      issues.push({
        field: 'dnr.condition.regexFilter',
        code: RuleValidationCode.DnrUrlFilterEmpty,
      });
    } else {
      if (!isAsciiString(condition.regexFilter)) {
        issues.push({
          field: 'dnr.condition.regexFilter',
          code: RuleValidationCode.PatternAsciiOnly,
        });
      }
      // 同步层不调用 JS `new RegExp()` 拦截，避免误杀 RE2 合法内联标志 `(?i)` / `(?P<name>...)`
      // 并保留 Request Lab `rule-invalid-regex` 注册期隔离测试契约；仅给出非阻塞告警。
      if (hasUnsupportedRe2Lookaround(condition.regexFilter)) {
        warnings.push({
          field: 'dnr.condition.regexFilter',
          code: DnrRuleWarningCode.RegexLookaroundUnsupported,
        });
      }
    }
  }
  if (
    condition.isUrlFilterCaseSensitive !== undefined &&
    typeof condition.isUrlFilterCaseSensitive !== 'boolean'
  ) {
    issues.push({
      field: 'dnr.condition.isUrlFilterCaseSensitive',
      code: RuleValidationCode.DnrCaseSensitiveInvalid,
    });
  }

  // 关键步骤 3：校验 9 个域名条件字段（含旧对/新对整对互斥）
  /** 是否使用了已废弃的 `{domains, excludedDomains}` 域名对。 */
  const hasLegacyDomainsPair =
    condition.domains !== undefined || condition.excludedDomains !== undefined;
  /** 是否使用了 `{initiatorDomains, excludedInitiatorDomains}` 域名对。 */
  const hasNewInitiatorPair =
    condition.initiatorDomains !== undefined || condition.excludedInitiatorDomains !== undefined;
  if (hasLegacyDomainsPair && hasNewInitiatorPair) {
    issues.push({ field: 'dnr.condition.domains', code: RuleValidationCode.DnrDomainsConflict });
  }

  /** 需校验的 8 个域名数组字段及其是否为正向列表。 */
  const domainFields: ReadonlyArray<{
    key:
      | 'initiatorDomains'
      | 'excludedInitiatorDomains'
      | 'requestDomains'
      | 'excludedRequestDomains'
      | 'topDomains'
      | 'excludedTopDomains'
      | 'domains'
      | 'excludedDomains';
    positive: boolean;
  }> = [
    { key: 'initiatorDomains', positive: true },
    { key: 'excludedInitiatorDomains', positive: false },
    { key: 'requestDomains', positive: true },
    { key: 'excludedRequestDomains', positive: false },
    { key: 'topDomains', positive: true },
    { key: 'excludedTopDomains', positive: false },
    { key: 'domains', positive: true },
    { key: 'excludedDomains', positive: false },
  ];
  for (const { key, positive } of domainFields) {
    /** 当前域名列表值。 */
    const list = condition[key];
    if (list === undefined) {
      continue;
    }
    /** 当前域名字段路径。 */
    const fieldPath = `dnr.condition.${key}`;
    if (!Array.isArray(list)) {
      issues.push({ field: fieldPath, code: RuleValidationCode.DnrDomainInvalid });
      continue;
    }
    if (positive && list.length === 0) {
      issues.push({ field: fieldPath, code: RuleValidationCode.DnrDomainArrayEmpty });
      continue;
    }
    list.forEach((domain, index) => {
      if (typeof domain !== 'string' || !isValidDnrDomain(domain)) {
        issues.push({
          field: `${fieldPath}[${index}]`,
          code: RuleValidationCode.DnrDomainInvalid,
        });
      }
    });
  }
  if (condition.domainType !== undefined && !VALID_DOMAIN_TYPES.has(condition.domainType)) {
    issues.push({
      field: 'dnr.condition.domainType',
      code: RuleValidationCode.DnrDomainTypeInvalid,
    });
  }

  // 关键步骤 4：校验资源类型（互斥 + `excludedResourceTypes: []` 合法 + `allowAllRequests` 强约束）
  if (condition.resourceTypes !== undefined && condition.excludedResourceTypes !== undefined) {
    issues.push({
      field: 'dnr.condition.resourceTypes',
      code: RuleValidationCode.DnrResourceTypesConflict,
    });
  }
  if (condition.resourceTypes !== undefined) {
    if (!Array.isArray(condition.resourceTypes) || condition.resourceTypes.length === 0) {
      issues.push({
        field: 'dnr.condition.resourceTypes',
        code: RuleValidationCode.DnrResourceTypesEmpty,
      });
    } else {
      condition.resourceTypes.forEach((type, index) => {
        if (typeof type !== 'string' || !VALID_RESOURCE_TYPES.has(type)) {
          issues.push({
            field: `dnr.condition.resourceTypes[${index}]`,
            code: RuleValidationCode.DnrResourceTypeInvalid,
          });
        }
      });
    }
  }
  if (condition.excludedResourceTypes !== undefined) {
    if (!Array.isArray(condition.excludedResourceTypes)) {
      issues.push({
        field: 'dnr.condition.excludedResourceTypes',
        code: RuleValidationCode.DnrResourceTypeInvalid,
      });
    } else {
      condition.excludedResourceTypes.forEach((type, index) => {
        if (typeof type !== 'string' || !VALID_RESOURCE_TYPES.has(type)) {
          issues.push({
            field: `dnr.condition.excludedResourceTypes[${index}]`,
            code: RuleValidationCode.DnrResourceTypeInvalid,
          });
        }
      });
    }
  }
  if (actionType === DnrRuleActionType.AllowAllRequests) {
    if (condition.excludedResourceTypes !== undefined) {
      issues.push({
        field: 'dnr.condition.excludedResourceTypes',
        code: RuleValidationCode.DnrAllowAllRequestsResourceTypesInvalid,
      });
    }
    /** `resourceTypes` 是否合法且仅包含 `main_frame` / `sub_frame`。 */
    const validAllowAllTypes =
      Array.isArray(condition.resourceTypes) &&
      condition.resourceTypes.length > 0 &&
      condition.resourceTypes.every((type) => ALLOW_ALL_REQUESTS_TYPES.has(type));
    if (!validAllowAllTypes) {
      issues.push({
        field: 'dnr.condition.resourceTypes',
        code: RuleValidationCode.DnrAllowAllRequestsResourceTypesInvalid,
      });
    }
  }

  // 关键步骤 5：校验请求方法（互斥 + 正向非空）
  if (condition.requestMethods !== undefined && condition.excludedRequestMethods !== undefined) {
    issues.push({
      field: 'dnr.condition.requestMethods',
      code: RuleValidationCode.DnrRequestMethodsConflict,
    });
  }
  if (condition.requestMethods !== undefined) {
    if (!Array.isArray(condition.requestMethods) || condition.requestMethods.length === 0) {
      issues.push({
        field: 'dnr.condition.requestMethods',
        code: RuleValidationCode.DnrRequestMethodsEmpty,
      });
    } else {
      condition.requestMethods.forEach((method, index) => {
        if (typeof method !== 'string' || !VALID_REQUEST_METHODS.has(method)) {
          issues.push({
            field: `dnr.condition.requestMethods[${index}]`,
            code: RuleValidationCode.DnrRequestMethodInvalid,
          });
        }
      });
    }
  }
  if (condition.excludedRequestMethods !== undefined) {
    if (!Array.isArray(condition.excludedRequestMethods)) {
      issues.push({
        field: 'dnr.condition.excludedRequestMethods',
        code: RuleValidationCode.DnrRequestMethodInvalid,
      });
    } else {
      condition.excludedRequestMethods.forEach((method, index) => {
        if (typeof method !== 'string' || !VALID_REQUEST_METHODS.has(method)) {
          issues.push({
            field: `dnr.condition.excludedRequestMethods[${index}]`,
            code: RuleValidationCode.DnrRequestMethodInvalid,
          });
        }
      });
    }
  }

  // 关键步骤 6：校验标签页 ID（允许共存，`-1` 合法，正向非空）
  if (condition.tabIds !== undefined) {
    if (!Array.isArray(condition.tabIds) || condition.tabIds.length === 0) {
      issues.push({ field: 'dnr.condition.tabIds', code: RuleValidationCode.DnrTabIdsEmpty });
    } else {
      condition.tabIds.forEach((tabId, index) => {
        if (!isValidDnrTabId(tabId)) {
          issues.push({
            field: `dnr.condition.tabIds[${index}]`,
            code: RuleValidationCode.DnrTabIdInvalid,
          });
        }
      });
    }
  }
  if (condition.excludedTabIds !== undefined) {
    if (!Array.isArray(condition.excludedTabIds)) {
      issues.push({
        field: 'dnr.condition.excludedTabIds',
        code: RuleValidationCode.DnrTabIdInvalid,
      });
    } else {
      condition.excludedTabIds.forEach((tabId, index) => {
        if (!isValidDnrTabId(tabId)) {
          issues.push({
            field: `dnr.condition.excludedTabIds[${index}]`,
            code: RuleValidationCode.DnrTabIdInvalid,
          });
        }
      });
    }
  }

  // 关键步骤 7：校验响应头条件（Chrome 128+）及与 `action.requestHeaders` 的非阻塞提示
  if (condition.responseHeaders !== undefined) {
    if (!Array.isArray(condition.responseHeaders)) {
      issues.push({
        field: 'dnr.condition.responseHeaders',
        code: RuleValidationCode.DnrResponseHeadersEmpty,
      });
    } else {
      validateHeaderInfoList(condition.responseHeaders, 'dnr.condition.responseHeaders', true, issues);
    }
  }
  if (condition.excludedResponseHeaders !== undefined) {
    if (Array.isArray(condition.excludedResponseHeaders)) {
      validateHeaderInfoList(
        condition.excludedResponseHeaders,
        'dnr.condition.excludedResponseHeaders',
        false,
        issues,
      );
    } else {
      issues.push({
        field: 'dnr.condition.excludedResponseHeaders',
        code: RuleValidationCode.HeaderNameRequired,
      });
    }
  }
  if (
    hasResponseHeaderCondition(condition) &&
    actionType === DnrRuleActionType.ModifyHeaders &&
    Array.isArray(actionRaw.requestHeaders) &&
    actionRaw.requestHeaders.length > 0
  ) {
    warnings.push({
      field: 'dnr.action.requestHeaders',
      code: DnrRuleWarningCode.ResponseHeadersWithRequestHeaders,
    });
  }

  return { issues, warnings };
}

/**
 * 同步校验单条 `DnrRule`，返回首个结构化错误；合法时返回 `null`。
 * @param rule 待校验的 DNR 业务规则
 * @returns 首个校验错误或 `null`
 */
export function validateDnrRuleDraft(rule: DnrRule): RuleValidationIssue | null {
  return validateDnrRuleDraftAll(rule).issues[0] ?? null;
}

/**
 * 校验规则分组（以及可选的待保存候选 DNR 规则）中 `dnr.id` 的唯一性。
 *
 * - `mode: 'global'`（默认，供编辑器保存校验）：跨 `dynamic` 与 `session` 全局唯一，防止增删 `tabIds` 跨池撞号；
 * - `mode: 'per-target'`（供 JSON 导入兼容）：同规则集重号报 `conflicts`，跨规则集重号报 `crossTargetWarnings`。
 * @param groups 当前全部规则分组
 * @param candidate 可选的待保存 DNR 规则草稿（按 `rule.id` 替换分组内已有同 ID 规则）
 * @param options 校验模式选项
 * @returns 冲突列表与跨池警告列表
 */
export function validateDnrRuleIdUniqueness(
  groups: readonly RuleGroup[],
  candidate?: DnrRule,
  options?: {
    /** 唯一性检查模式，默认 `'global'`。 */
    mode?: DnrRuleIdUniquenessMode;
  },
): DnrRuleIdUniquenessResult {
  /** 实际采用的唯一性模式。 */
  const mode: DnrRuleIdUniquenessMode = options?.mode ?? 'global';
  /** 参与检查的全部 DNR 规则（若传入 candidate 则排除同业务 ID 的旧规则再追加 candidate）。 */
  const allDnrRules: DnrRule[] = [];
  for (const group of groups) {
    for (const rule of group.rules) {
      if (!isDnrRule(rule)) {
        continue;
      }
      if (candidate && rule.id === candidate.id) {
        continue;
      }
      allDnrRules.push(rule);
    }
  }
  if (candidate) {
    allDnrRules.push(candidate);
  }

  if (mode === 'global') {
    /** 全局 `dnr.id -> ruleIds[]` 映射。 */
    const byId = new Map<number, string[]>();
    for (const rule of allDnrRules) {
      if (!isValidDnrPositiveInt(rule.dnr.id, DNR_MIN_RULE_ID)) {
        continue;
      }
      /** 已记录的业务规则 ID 列表。 */
      const list = byId.get(rule.dnr.id) ?? [];
      list.push(rule.id);
      byId.set(rule.dnr.id, list);
    }
    /** 全局冲突列表。 */
    const conflicts: DnrRuleIdConflict[] = [];
    for (const [dnrId, ruleIds] of byId) {
      if (ruleIds.length > 1) {
        conflicts.push({
          dnrId,
          target: 'global',
          ruleIds,
          duplicateRuleIds: ruleIds.slice(1),
        });
      }
    }
    return { conflicts, crossTargetWarnings: [] };
  }

  /** 动态池 `dnr.id -> ruleIds[]`。 */
  const dynamicById = new Map<number, string[]>();
  /** 会话池 `dnr.id -> ruleIds[]`。 */
  const sessionById = new Map<number, string[]>();
  for (const rule of allDnrRules) {
    if (!isValidDnrPositiveInt(rule.dnr.id, DNR_MIN_RULE_ID)) {
      continue;
    }
    /** 当前规则所属的目标池映射。 */
    const targetMap =
      getDnrRuleTarget(rule.dnr) === DnrRuleTarget.Session ? sessionById : dynamicById;
    /** 已记录的业务规则 ID 列表。 */
    const list = targetMap.get(rule.dnr.id) ?? [];
    list.push(rule.id);
    targetMap.set(rule.dnr.id, list);
  }

  /** 同池冲突列表。 */
  const conflicts: DnrRuleIdConflict[] = [];
  for (const [target, targetMap] of [
    [DnrRuleTarget.Dynamic, dynamicById],
    [DnrRuleTarget.Session, sessionById],
  ] as const) {
    for (const [dnrId, ruleIds] of targetMap) {
      if (ruleIds.length > 1) {
        conflicts.push({
          dnrId,
          target,
          ruleIds,
          duplicateRuleIds: ruleIds.slice(1),
        });
      }
    }
  }

  /** 跨池重号警告列表。 */
  const crossTargetWarnings: DnrRuleWarning[] = [];
  for (const [dnrId, dynamicIds] of dynamicById) {
    /** 同 ID 在会话池中的业务规则 ID 列表。 */
    const sessionIds = sessionById.get(dnrId);
    if (sessionIds) {
      crossTargetWarnings.push({
        field: 'dnr.id',
        code: DnrRuleWarningCode.CrossTargetDuplicateId,
        dnrId,
        ruleIds: [...dynamicIds, ...sessionIds],
      });
    }
  }

  return { conflicts, crossTargetWarnings };
}
