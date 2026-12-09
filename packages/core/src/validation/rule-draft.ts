import type {
  DelayAction,
  DnrRule,
  MockResponseAction,
  ModifyRequestAction,
  PagePatchAction,
  PagePatchActionType,
  PagePatchDocumentCondition,
  PagePatchRequestAction,
  PagePatchRequestActionType,
  PagePatchRule,
  RequestHeaderModification,
  Rule,
  StaticRequestBodyModification,
} from '@req-freedom/shared';
import {
  BodyMatchType,
  DEFAULT_MOCK_BODY_TYPE,
  DEFAULT_MOCK_JSON_BODY,
  DEFAULT_MOCK_STATUS,
  DEFAULT_NETWORK_THROTTLE_PRESET,
  HeaderOperation,
  HttpMethod,
  InsertScriptCodeType,
  InsertScriptTiming,
  MatchType,
  MockBodyType,
  MockResponseDelivery,
  MockResponseMode,
  NetworkThrottlePreset,
  PagePatchTarget,
  RequestBodyMode,
  RequestBodySourceMode,
  RuleActionType,
  RuleExecutionChannel,
  RuleScopeType,
  RuleValidationCode,
  SseEndBehavior,
  SseSendMode,
  isDnrRule,
  isDocumentPagePatchRule,
  isPlainRecord,
  isValidHttpHeaderName,
  isValidHttpHeaderValue,
  isValidHttpStatusCode,
  parseSseEvent,
} from '@req-freedom/shared';
import { normalizeDnrRuleDraft, trimDnrRuleFields } from '../dnr/normalize';
import { validateDnrRuleDraft } from '../dnr/validate';
import { isAllUrlsRule } from '../engine';
import { hasBodylessMethod, hasModifyRequestBody, isAbsoluteHttpUrl } from '../utils';

/** 规则同步校验结果：包含出错字段精确路径与结构化错误码。 */
export interface RuleValidationIssue {
  /**
   * 出错字段的精确路径：
   * - 页面补丁：`'name'`、`'pagePatch.condition.pattern'`、`'pagePatch.actions[0].headers[0].header'`、`'pagePatch.action.code'` 等；
   * - DNR：`'name'`、`'dnr.id'`、`'dnr.action.requestHeaders[0].header'` 等。
   */
  field: string;
  /** 稳定的校验错误码，与扩展端 `ruleEditor.validation.*` 对应。 */
  code: RuleValidationCode;
  /** 当 `code` 为 `ScopeTargetRequired` 时附带的作用域类型，用于拼装本地化名词。 */
  scopeType?: Exclude<RuleScopeType, RuleScopeType.AllTabs>;
}

/** 合法请求级页面补丁动作类型集合。 */
const VALID_REQUEST_ACTION_TYPES = new Set<string>([
  RuleActionType.MockResponse,
  RuleActionType.Delay,
  RuleActionType.ModifyRequest,
]);

/** 合法大写 HTTP 方法集合。 */
const VALID_HTTP_METHODS = new Set<string>(Object.values(HttpMethod));

/** 合法顶层键白名单（请求级 `pagePatch`）。 */
const REQUEST_PAGE_PATCH_KEYS = new Set(['target', 'condition', 'actions']);

/** 合法顶层键白名单（文档级 `pagePatch`）。 */
const DOCUMENT_PAGE_PATCH_KEYS = new Set(['target', 'condition', 'action']);

/** 合法条件键白名单（请求级 `condition`）。 */
const REQUEST_CONDITION_KEYS = new Set(['matchType', 'pattern', 'methods', 'bodyMatch', 'scope']);

/** 合法条件键白名单（文档级 `condition`）。 */
const DOCUMENT_CONDITION_KEYS = new Set(['matchType', 'pattern', 'scope']);

/** 静态一次性 Mock 允许的键集合。 */
const STATIC_BUFFERED_MOCK_KEYS = new Set([
  'type',
  'delivery',
  'mode',
  'statusCode',
  'statusText',
  'bodyType',
  'body',
  'responseHeaders',
]);

/** 动态短路一次性 Mock 允许的键集合。 */
const DYNAMIC_BUFFERED_MOCK_KEYS = new Set([
  'type',
  'delivery',
  'mode',
  'passthrough',
  'statusCode',
  'statusText',
  'functionCode',
  'responseHeaders',
]);

/** 基于真实响应的动态 Mock 允许的键集合。 */
const DYNAMIC_PASSTHROUGH_MOCK_KEYS = new Set([
  'type',
  'delivery',
  'mode',
  'passthrough',
  'functionCode',
  'responseHeaders',
]);

/** SSE 流式 Mock 允许的键集合。 */
const SSE_MOCK_KEYS = new Set([
  'type',
  'delivery',
  'sseSendMode',
  'sseEvents',
  'sseEndBehavior',
  'responseHeaders',
]);

/** 预设档位限速动作允许的键集合。 */
const PRESET_DELAY_KEYS = new Set(['type', 'throttlePreset']);

/** 自定义档位限速动作允许的键集合。 */
const CUSTOM_DELAY_KEYS = new Set([
  'type',
  'throttlePreset',
  'latencyMs',
  'downloadKbps',
  'uploadKbps',
]);

/** 请求改写动作允许的键集合。 */
const MODIFY_REQUEST_KEYS = new Set(['type', 'headers', 'body']);

/** 静态请求体改写允许的键集合。 */
const STATIC_REQUEST_BODY_KEYS = new Set(['sourceMode', 'mode', 'content']);

/** 动态请求体改写允许的键集合。 */
const DYNAMIC_REQUEST_BODY_KEYS = new Set(['sourceMode', 'functionCode']);

/** 脚本注入动作允许的键集合。 */
const INSERT_SCRIPT_KEYS = new Set(['type', 'codeType', 'timing', 'code']);

/** 校验完全相等匹配 URL 时的显式协议与主机前缀模式。 */
const EXACT_HTTP_URL_PREFIX_PATTERN = /^https?:\/\/[^/?#]+(?:[/?#]|$)/i;

/** URL 中不允许直接出现的空白与反斜杠字符模式。 */
const EXACT_URL_FORBIDDEN_CHARS_PATTERN = /[\s\\]/;

/**
 * 判断对象是否存在不在白名单内的已定义自有键（忽略值为 `undefined` 的属性）。
 * @param record 待检查对象
 * @param allowedKeys 允许出现的键名集合
 * @returns 存在多余键时返回 `true`
 */
function hasUnexpectedKeys(record: object, allowedKeys: ReadonlySet<string>): boolean {
  return Object.entries(record).some(
    ([key, value]) => value !== undefined && !allowedKeys.has(key),
  );
}

/**
 * 创建请求体改写的默认静态草稿。
 * @returns 预填示例的静态请求体改写配置
 */
export function createDefaultRequestBody(): StaticRequestBodyModification {
  return {
    sourceMode: RequestBodySourceMode.Static,
    mode: RequestBodyMode.MergeJson,
    content: '{\n  "injectedBy": "req-freedom"\n}',
  };
}

/**
 * 创建单个页面补丁动作类型的默认严格变体草稿。
 * @param type 页面补丁动作类型
 * @returns 对应的动作默认草稿
 */
function createDefaultPagePatchAction(type: PagePatchActionType): PagePatchAction {
  switch (type) {
    case RuleActionType.MockResponse:
      return {
        type,
        delivery: MockResponseDelivery.Buffered,
        mode: MockResponseMode.Static,
        statusCode: DEFAULT_MOCK_STATUS,
        bodyType: DEFAULT_MOCK_BODY_TYPE,
        body: DEFAULT_MOCK_JSON_BODY,
      };
    case RuleActionType.Delay:
      return {
        type,
        throttlePreset: DEFAULT_NETWORK_THROTTLE_PRESET,
      };
    case RuleActionType.ModifyRequest:
      return {
        type,
        headers: [{ operation: HeaderOperation.Set, header: 'X-Req-Freedom', value: '1' }],
      };
    case RuleActionType.InsertScript:
      return {
        type,
        codeType: InsertScriptCodeType.JavaScript,
        timing: InsertScriptTiming.DocumentEnd,
        code: "console.log('injected by req-freedom');",
      };
  }
}

/**
 * 构建页面补丁全量动作表单值表：以 4 类默认配置打底，并用规则已有动作覆盖。
 * @param actions 页面补丁规则当前的动作列表
 * @returns 以动作类型为键的完整动作表单值映射
 */
export function createActionValues(
  actions: readonly PagePatchAction[],
): Record<PagePatchActionType, PagePatchAction> {
  /** 全部页面补丁动作类型的默认表单值表。 */
  const values = Object.fromEntries(
    Object.values(RuleActionType).map((type) => [type, createDefaultPagePatchAction(type)]),
  ) as Record<PagePatchActionType, PagePatchAction>;
  for (const action of actions) {
    values[action.type] = structuredClone(action);
  }
  return values;
}

/**
 * 判断数值是否为非负有限数。
 * @param value 待检查数值
 * @returns 为非负有限数时返回 `true`
 */
function isNonNegativeFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/**
 * 校验完全相等匹配的完整 HTTP(S) URL，避免 URL 构造器自动补正缺失斜杠或吞掉空白。
 * @param value 已移除首尾空白的匹配内容
 * @returns 是否具有显式协议、主机和合法 URL 结构
 */
export function isExactMatchUrl(value: string): boolean {
  return (
    EXACT_HTTP_URL_PREFIX_PATTERN.test(value) &&
    !EXACT_URL_FORBIDDEN_CHARS_PATTERN.test(value) &&
    isAbsoluteHttpUrl(value)
  );
}

/**
 * 仅对页面补丁条件的 URL 匹配内容做同步校验，避免其他未填写字段遮挡输入期间的即时提示。
 * @param condition 包含匹配方式与匹配内容的页面补丁条件草稿
 * @returns 匹配内容的同步校验问题；合法时返回 `null`
 */
export function validateRulePatternSync(
  condition: Pick<PagePatchDocumentCondition, 'matchType' | 'pattern'>,
): RuleValidationIssue | null {
  /** 与保存时保持一致的匹配内容。 */
  const pattern = condition.pattern.trim();
  if (!pattern) {
    return { field: 'pagePatch.condition.pattern', code: RuleValidationCode.PatternRequired };
  }
  if (condition.matchType === MatchType.Equals && !isExactMatchUrl(pattern)) {
    return { field: 'pagePatch.condition.pattern', code: RuleValidationCode.PatternUrlAbsolute };
  }
  if (condition.matchType === MatchType.Regex) {
    try {
      new RegExp(pattern);
    } catch {
      return {
        field: 'pagePatch.condition.pattern',
        code: RuleValidationCode.PatternRegexInvalid,
      };
    }
  }
  return null;
}

/**
 * 校验页面补丁共享的响应头键值表（忽略空白键名，由归一化负责清理）。
 * @param responseHeaders 附加响应头映射
 * @param fieldPath 错误定位路径
 * @returns 首个校验问题；合法时返回 `null`
 */
function validateResponseHeadersRecord(
  responseHeaders: Readonly<Record<string, string>> | undefined,
  fieldPath: string,
): RuleValidationIssue | null {
  if (!responseHeaders) {
    return null;
  }
  for (const [name, value] of Object.entries(responseHeaders)) {
    if (!name.trim()) {
      continue;
    }
    if (!isValidHttpHeaderName(name)) {
      return { field: fieldPath, code: RuleValidationCode.HeaderNameInvalid };
    }
    if (!isValidHttpHeaderValue(value)) {
      return { field: fieldPath, code: RuleValidationCode.HeaderValueInvalid };
    }
  }
  return null;
}

/**
 * 校验单条 v6 `MockResponseAction` 的变体字段完整性与互斥约束。
 * @param action 待校验 Mock 动作
 * @param actionPath 该动作在规则中的精确路径（如 `pagePatch.actions[0]`）
 * @returns 首个校验问题；合法时返回 `null`
 */
function validateMockResponseAction(
  action: MockResponseAction,
  actionPath: string,
): RuleValidationIssue | null {
  /** 响应头校验结果。 */
  const headersIssue = validateResponseHeadersRecord(
    action.responseHeaders,
    `${actionPath}.responseHeaders`,
  );
  if (headersIssue) {
    return headersIssue;
  }
  if (action.delivery === MockResponseDelivery.Sse) {
    if (hasUnexpectedKeys(action, SSE_MOCK_KEYS)) {
      return { field: actionPath, code: RuleValidationCode.PagePatchUnexpectedFields };
    }
    if (
      action.sseSendMode !== SseSendMode.Auto &&
      action.sseSendMode !== SseSendMode.Manual
    ) {
      return { field: `${actionPath}.sseSendMode`, code: RuleValidationCode.MockSseConfigInvalid };
    }
    /** 读取未收窄的结束行为，拦住绕过类型系统的手动 Loop 组合。 */
    const rawEndBehavior: unknown = action.sseEndBehavior;
    if (
      !Object.values(SseEndBehavior).includes(action.sseEndBehavior) ||
      (action.sseSendMode === SseSendMode.Manual && rawEndBehavior === SseEndBehavior.Loop)
    ) {
      return {
        field: `${actionPath}.sseEndBehavior`,
        code: RuleValidationCode.MockSseConfigInvalid,
      };
    }
    if (!Array.isArray(action.sseEvents) || action.sseEvents.length === 0) {
      return { field: `${actionPath}.sseEvents`, code: RuleValidationCode.SseEventsRequired };
    }
    for (let eventIndex = 0; eventIndex < action.sseEvents.length; eventIndex += 1) {
      if (!parseSseEvent(action.sseEvents[eventIndex])) {
        return {
          field: `${actionPath}.sseEvents[${eventIndex}]`,
          code: RuleValidationCode.MockSseConfigInvalid,
        };
      }
    }
    return null;
  }

  if (action.delivery !== MockResponseDelivery.Buffered) {
    return { field: `${actionPath}.delivery`, code: RuleValidationCode.MockSseConfigInvalid };
  }

  if (action.mode === MockResponseMode.Dynamic) {
    if (action.passthrough === true) {
      if (hasUnexpectedKeys(action, DYNAMIC_PASSTHROUGH_MOCK_KEYS)) {
        return { field: actionPath, code: RuleValidationCode.PagePatchUnexpectedFields };
      }
    } else {
      /** 原始 `passthrough` 值（保留宽类型以防运行时绕过 TS 传入非布尔值）。 */
      const rawPassthrough: unknown = action.passthrough;
      if (rawPassthrough !== undefined && rawPassthrough !== false) {
        return {
          field: `${actionPath}.passthrough`,
          code: RuleValidationCode.MockPassthroughRequiresDynamic,
        };
      }
      if (hasUnexpectedKeys(action, DYNAMIC_BUFFERED_MOCK_KEYS)) {
        return { field: actionPath, code: RuleValidationCode.PagePatchUnexpectedFields };
      }
      if (!isValidHttpStatusCode(action.statusCode)) {
        return { field: `${actionPath}.statusCode`, code: RuleValidationCode.MockStatusCodeRange };
      }
      if (action.statusText !== undefined && !isValidHttpHeaderValue(action.statusText)) {
        return {
          field: `${actionPath}.statusText`,
          code: RuleValidationCode.MockStatusTextInvalid,
        };
      }
    }
    // 扩展页禁用 eval，保存时无法编译动态函数；运行期错误由拦截器兜底
    if (typeof action.functionCode !== 'string' || !action.functionCode.trim()) {
      return {
        field: `${actionPath}.functionCode`,
        code: RuleValidationCode.DynamicMockFunctionRequired,
      };
    }
    return null;
  }

  if (action.mode === MockResponseMode.Static) {
    if ((action as { passthrough?: unknown }).passthrough === true) {
      return {
        field: `${actionPath}.passthrough`,
        code: RuleValidationCode.MockPassthroughRequiresDynamic,
      };
    }
    if (hasUnexpectedKeys(action, STATIC_BUFFERED_MOCK_KEYS)) {
      return { field: actionPath, code: RuleValidationCode.PagePatchUnexpectedFields };
    }
    if (!isValidHttpStatusCode(action.statusCode)) {
      return { field: `${actionPath}.statusCode`, code: RuleValidationCode.MockStatusCodeRange };
    }
    if (action.statusText !== undefined && !isValidHttpHeaderValue(action.statusText)) {
      return {
        field: `${actionPath}.statusText`,
        code: RuleValidationCode.MockStatusTextInvalid,
      };
    }
    if (!Object.values(MockBodyType).includes(action.bodyType) || typeof action.body !== 'string') {
      return { field: actionPath, code: RuleValidationCode.PagePatchUnexpectedFields };
    }
    return null;
  }

  return { field: `${actionPath}.mode`, code: RuleValidationCode.PagePatchUnexpectedFields };
}

/**
 * 校验单条 v6 `DelayAction` 的预设/自定义变体约束。
 * @param action 待校验限速动作
 * @param actionPath 该动作在规则中的精确路径
 * @returns 首个校验问题；合法时返回 `null`
 */
function validateDelayAction(action: DelayAction, actionPath: string): RuleValidationIssue | null {
  if (
    action.throttlePreset === NetworkThrottlePreset.Fast3G ||
    action.throttlePreset === NetworkThrottlePreset.Slow3G
  ) {
    return hasUnexpectedKeys(action, PRESET_DELAY_KEYS)
      ? { field: actionPath, code: RuleValidationCode.PagePatchUnexpectedFields }
      : null;
  }
  if (action.throttlePreset !== NetworkThrottlePreset.Custom) {
    return { field: `${actionPath}.throttlePreset`, code: RuleValidationCode.DelayConfigInvalid };
  }
  if (hasUnexpectedKeys(action, CUSTOM_DELAY_KEYS)) {
    return { field: actionPath, code: RuleValidationCode.PagePatchUnexpectedFields };
  }
  if (!isNonNegativeFiniteNumber(action.latencyMs)) {
    return { field: `${actionPath}.latencyMs`, code: RuleValidationCode.DelayConfigInvalid };
  }
  if (!isNonNegativeFiniteNumber(action.downloadKbps)) {
    return { field: `${actionPath}.downloadKbps`, code: RuleValidationCode.DelayConfigInvalid };
  }
  if (!isNonNegativeFiniteNumber(action.uploadKbps)) {
    return { field: `${actionPath}.uploadKbps`, code: RuleValidationCode.DelayConfigInvalid };
  }
  return null;
}

/**
 * 校验单条 v6 `ModifyRequestAction` 的请求头与请求体变体约束。
 * @param action 待校验请求改写动作
 * @param actionPath 该动作在规则中的精确路径
 * @returns 首个校验问题；合法时返回 `null`
 */
function validateModifyRequestAction(
  action: ModifyRequestAction,
  actionPath: string,
): RuleValidationIssue | null {
  if (hasUnexpectedKeys(action, MODIFY_REQUEST_KEYS)) {
    return { field: actionPath, code: RuleValidationCode.PagePatchUnexpectedFields };
  }
  if (action.headers !== undefined) {
    if (action.headers.length === 0) {
      return { field: `${actionPath}.headers`, code: RuleValidationCode.DnrHeaderArrayEmpty };
    }
    for (let headerIndex = 0; headerIndex < action.headers.length; headerIndex += 1) {
      /** 当前请求头修改项。 */
      const item = action.headers[headerIndex];
      if (!item) {
        continue;
      }
      /** 当前修改项精确路径。 */
      const itemPath = `${actionPath}.headers[${headerIndex}]`;
      if (!item.header.trim()) {
        return { field: `${itemPath}.header`, code: RuleValidationCode.RequestHeaderNameRequired };
      }
      if (!isValidHttpHeaderName(item.header)) {
        return { field: `${itemPath}.header`, code: RuleValidationCode.HeaderNameInvalid };
      }
      if (item.operation === HeaderOperation.Remove) {
        if ((item as { value?: unknown }).value !== undefined) {
          return {
            field: `${itemPath}.value`,
            code: RuleValidationCode.DnrHeaderRemoveValueForbidden,
          };
        }
        continue;
      }
      if (typeof item.value !== 'string') {
        return { field: `${itemPath}.value`, code: RuleValidationCode.DnrHeaderValueRequired };
      }
      if (!isValidHttpHeaderValue(item.value)) {
        return { field: `${itemPath}.value`, code: RuleValidationCode.HeaderValueInvalid };
      }
    }
  }
  if (action.headers === undefined && action.body === undefined) {
    return { field: actionPath, code: RuleValidationCode.ModifyRequestEmpty };
  }
  if (action.body !== undefined) {
    if (action.body.sourceMode === RequestBodySourceMode.Static) {
      if (hasUnexpectedKeys(action.body, STATIC_REQUEST_BODY_KEYS)) {
        return { field: `${actionPath}.body`, code: RuleValidationCode.PagePatchUnexpectedFields };
      }
      if (!Object.values(RequestBodyMode).includes(action.body.mode)) {
        return {
          field: `${actionPath}.body.mode`,
          code: RuleValidationCode.PagePatchUnexpectedFields,
        };
      }
      if (typeof action.body.content !== 'string' || !action.body.content.trim()) {
        return {
          field: `${actionPath}.body.content`,
          code: RuleValidationCode.RequestBodyContentRequired,
        };
      }
    } else if (action.body.sourceMode === RequestBodySourceMode.Dynamic) {
      if (hasUnexpectedKeys(action.body, DYNAMIC_REQUEST_BODY_KEYS)) {
        return { field: `${actionPath}.body`, code: RuleValidationCode.PagePatchUnexpectedFields };
      }
      if (typeof action.body.functionCode !== 'string' || !action.body.functionCode.trim()) {
        return {
          field: `${actionPath}.body.functionCode`,
          code: RuleValidationCode.RequestBodyFunctionRequired,
        };
      }
    } else {
      return {
        field: `${actionPath}.body.sourceMode`,
        code: RuleValidationCode.PagePatchUnexpectedFields,
      };
    }
  }
  return null;
}

/**
 * 同步校验 v6 `PagePatchRule` 的全部业务语义与判别变体字段约束，返回精确路径。
 * @param rule 待校验的页面补丁规则
 * @returns 首个结构化校验问题；合法时返回 `null`
 */
export function validatePagePatchRuleDraft(rule: PagePatchRule): RuleValidationIssue | null {
  if (rule.channel !== RuleExecutionChannel.PagePatch) {
    return { field: 'pagePatch', code: RuleValidationCode.ActionChannelMismatch };
  }
  /** 当前页面补丁纯数据配置。 */
  const { pagePatch } = rule;
  if (!isPlainRecord(pagePatch)) {
    return { field: 'pagePatch', code: RuleValidationCode.PagePatchUnexpectedFields };
  }
  if (
    pagePatch.target !== PagePatchTarget.Request &&
    pagePatch.target !== PagePatchTarget.Document
  ) {
    return { field: 'pagePatch.target', code: RuleValidationCode.ActionChannelMismatch };
  }

  /** 是否为文档注入变体。 */
  const isDocument = isDocumentPagePatchRule(rule);
  if (hasUnexpectedKeys(pagePatch, isDocument ? DOCUMENT_PAGE_PATCH_KEYS : REQUEST_PAGE_PATCH_KEYS)) {
    return { field: 'pagePatch', code: RuleValidationCode.PagePatchUnexpectedFields };
  }
  if (
    hasUnexpectedKeys(
      pagePatch.condition,
      isDocument ? DOCUMENT_CONDITION_KEYS : REQUEST_CONDITION_KEYS,
    )
  ) {
    return { field: 'pagePatch.condition', code: RuleValidationCode.PagePatchUnexpectedFields };
  }

  if (!isDocument) {
    /** 请求级动作列表。 */
    const { actions } = rule.pagePatch;
    if (actions.length === 0) {
      return { field: 'pagePatch.actions', code: RuleValidationCode.ActionsRequired };
    }
    /** 已出现的请求级动作类型集合，用于拦截同规则内的重复动作。 */
    const seenActionTypes = new Set<PagePatchRequestActionType>();
    for (const action of actions) {
      if ((action as { type: string }).type === RuleActionType.InsertScript) {
        return {
          field: 'pagePatch.actions',
          code: RuleValidationCode.InsertScriptMustBeStandalone,
        };
      }
      if (!VALID_REQUEST_ACTION_TYPES.has(action.type)) {
        return { field: 'pagePatch.actions', code: RuleValidationCode.ActionChannelMismatch };
      }
      if (seenActionTypes.has(action.type)) {
        return { field: 'pagePatch.actions', code: RuleValidationCode.DuplicateActionType };
      }
      seenActionTypes.add(action.type);
    }
  } else {
    /** 文档级注入动作。 */
    const { action } = rule.pagePatch;
    if (action.type !== RuleActionType.InsertScript) {
      return { field: 'pagePatch.action.type', code: RuleValidationCode.ActionChannelMismatch };
    }
    if (hasUnexpectedKeys(action, INSERT_SCRIPT_KEYS)) {
      return { field: 'pagePatch.action', code: RuleValidationCode.PagePatchUnexpectedFields };
    }
  }

  if (!rule.name.trim()) {
    return { field: 'name', code: RuleValidationCode.NameRequired };
  }
  if (!Object.values(MatchType).includes(pagePatch.condition.matchType)) {
    return {
      field: 'pagePatch.condition.matchType',
      code: RuleValidationCode.PagePatchUnexpectedFields,
    };
  }
  /** 匹配内容同步校验结果。 */
  const patternIssue = validateRulePatternSync(pagePatch.condition);
  if (patternIssue) {
    return patternIssue;
  }

  if (!isDocument) {
    /** 请求级条件与动作。 */
    const { condition, actions } = rule.pagePatch;
    if (condition.methods !== undefined) {
      if (condition.methods.length === 0) {
        return {
          field: 'pagePatch.condition.methods',
          code: RuleValidationCode.PagePatchMethodsEmpty,
        };
      }
      if (condition.methods.some((method) => !VALID_HTTP_METHODS.has(method))) {
        return {
          field: 'pagePatch.condition.methods',
          code: RuleValidationCode.PagePatchUnexpectedFields,
        };
      }
    }
    /** 缺省方法列表视作匹配全部 HTTP 方法。 */
    const effectiveMethods = condition.methods ?? [];
    if (
      !(isAllUrlsRule(condition) && effectiveMethods.length === 0) &&
      hasBodylessMethod(effectiveMethods) &&
      hasModifyRequestBody(actions)
    ) {
      return {
        field: 'pagePatch.condition.methods',
        code: RuleValidationCode.BodyMethodsRequired,
      };
    }
    if (condition.bodyMatch !== undefined) {
      if (!Object.values(BodyMatchType).includes(condition.bodyMatch.type)) {
        return {
          field: 'pagePatch.condition.bodyMatch.type',
          code: RuleValidationCode.PagePatchUnexpectedFields,
        };
      }
      if (!condition.bodyMatch.value.trim()) {
        return {
          field: 'pagePatch.condition.bodyMatch.value',
          code: RuleValidationCode.BodyMatchValueRequired,
        };
      }
      if (condition.bodyMatch.type === BodyMatchType.Regex) {
        try {
          new RegExp(condition.bodyMatch.value);
        } catch {
          return {
            field: 'pagePatch.condition.bodyMatch.value',
            code: RuleValidationCode.BodyMatchRegexInvalid,
          };
        }
      }
    }
  }

  // 作用域限定了范围（非全部标签页）时，必须至少选中一个目标对象，否则规则永远命不中
  if (
    pagePatch.condition.scope !== undefined &&
    pagePatch.condition.scope.type !== RuleScopeType.AllTabs &&
    pagePatch.condition.scope.targets.length === 0
  ) {
    return {
      field: 'pagePatch.condition.scope.targets',
      code: RuleValidationCode.ScopeTargetRequired,
      scopeType: pagePatch.condition.scope.type,
    };
  }

  // 关键步骤：按目标变体逐一校验动作必填参数与浏览器边界约束
  if (isDocument) {
    /** 文档级注入动作。 */
    const { action } = rule.pagePatch;
    if (
      !Object.values(InsertScriptCodeType).includes(action.codeType) ||
      !Object.values(InsertScriptTiming).includes(action.timing)
    ) {
      return { field: 'pagePatch.action', code: RuleValidationCode.PagePatchUnexpectedFields };
    }
    if (!action.code.trim()) {
      return { field: 'pagePatch.action.code', code: RuleValidationCode.InsertScriptCodeRequired };
    }
    return null;
  }

  for (let index = 0; index < rule.pagePatch.actions.length; index += 1) {
    /** 当前请求级动作。 */
    const action = rule.pagePatch.actions[index];
    if (!action) {
      continue;
    }
    /** 当前动作精确路径前缀。 */
    const actionPath = `pagePatch.actions[${index}]`;
    /** 当前动作校验结果。 */
    let actionIssue: RuleValidationIssue | null = null;
    if (action.type === RuleActionType.MockResponse) {
      actionIssue = validateMockResponseAction(action, actionPath);
    } else if (action.type === RuleActionType.Delay) {
      actionIssue = validateDelayAction(action, actionPath);
    } else if (action.type === RuleActionType.ModifyRequest) {
      actionIssue = validateModifyRequestAction(action, actionPath);
    }
    if (actionIssue) {
      return actionIssue;
    }
  }
  return null;
}

/**
 * 同步校验统一规则的全部业务语义与静态约束，按 `rule.channel` 分发到对应通道校验器。
 * @param rule 待校验的规则（`DnrRule` 或 `PagePatchRule`）
 * @returns 首个结构化校验问题；合法时返回 `null`
 */
export function validateRuleDraft(rule: Rule): RuleValidationIssue | null {
  return isDnrRule(rule) ? validateDnrRuleDraft(rule) : validatePagePatchRuleDraft(rule);
}

/**
 * 清理键值表中的名称，保留值的原始空白。
 * @param values 参数或响应头键值表
 * @returns 去掉空名称和名称首尾空白的副本
 */
export function normalizeRecordNames(values: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(values)
      .filter(([name]) => name.trim())
      .map(([name, value]) => [name.trim(), value]),
  );
}

/**
 * 仅清理请求级动作中的名称首尾空白，保留空数组、`remove.value` 与多余键供严格校验拦截。
 * @param action 原始请求级页面补丁动作
 * @returns 轻量清理后的动作副本
 */
function trimPagePatchRequestAction(action: PagePatchRequestAction): PagePatchRequestAction {
  if (action.type === RuleActionType.MockResponse && action.responseHeaders) {
    return {
      ...action,
      responseHeaders: normalizeRecordNames(action.responseHeaders),
    };
  }
  if (action.type === RuleActionType.ModifyRequest && action.headers) {
    return {
      ...action,
      headers: action.headers.map((item) => ({
        ...item,
        header: item.header.trim(),
      })) as RequestHeaderModification[],
    };
  }
  return action;
}

/**
 * 保存前归一化请求级动作：移除空响应头对象、空 `statusText`、`passthrough: false` 与空 `headers`。
 * @param action 已 trim 的请求级页面补丁动作
 * @returns 可落库的规范化动作副本
 */
function normalizePagePatchRequestAction(action: PagePatchRequestAction): PagePatchRequestAction {
  if (action.type === RuleActionType.MockResponse) {
    /** 拷贝后的动作记录副本。 */
    const next = { ...action } as Record<string, unknown>;
    if (action.responseHeaders) {
      /** 清理空白头名后的响应头映射。 */
      const normalizedHeaders = normalizeRecordNames(action.responseHeaders);
      if (Object.keys(normalizedHeaders).length > 0) {
        next.responseHeaders = normalizedHeaders;
      } else {
        delete next.responseHeaders;
      }
    }
    if (next.statusText === '') {
      delete next.statusText;
    }
    if (next.passthrough === false) {
      delete next.passthrough;
    }
    return next as unknown as MockResponseAction;
  }
  if (action.type === RuleActionType.ModifyRequest) {
    /** 归一化后的请求头修改项列表（`remove` 省略 `value`）。 */
    const headers = action.headers?.map((item): RequestHeaderModification => {
      /** 去除首尾空白后的请求头名称。 */
      const header = item.header.trim();
      return item.operation === HeaderOperation.Remove
        ? { operation: item.operation, header }
        : { operation: item.operation, header, value: item.value ?? '' };
    });
    return {
      type: action.type,
      ...(headers && headers.length > 0 ? { headers } : {}),
      ...(action.body ? { body: action.body } : {}),
    };
  }
  return action;
}

/**
 * 清理规则名称、匹配模式与动作中的头名首尾空白，不剥离空数组、`remove.value` 或非法多余字段。
 * @param rule 待清理的规则
 * @returns 已清理空白的规则副本
 */
export function trimRuleFields(rule: DnrRule): DnrRule;
export function trimRuleFields(rule: PagePatchRule): PagePatchRule;
export function trimRuleFields(rule: Rule): Rule;
export function trimRuleFields(rule: Rule): Rule {
  if (isDnrRule(rule)) {
    return trimDnrRuleFields(rule);
  }
  if (isDocumentPagePatchRule(rule)) {
    return {
      ...rule,
      name: rule.name.trim(),
      pagePatch: {
        ...rule.pagePatch,
        condition: {
          ...rule.pagePatch.condition,
          pattern: rule.pagePatch.condition.pattern.trim(),
        },
      },
    };
  }
  /** 当前请求级条件。 */
  const { condition, actions } = rule.pagePatch;
  return {
    ...rule,
    name: rule.name.trim(),
    pagePatch: {
      ...rule.pagePatch,
      condition: {
        ...condition,
        pattern: condition.pattern.trim(),
        ...(condition.bodyMatch?.type === BodyMatchType.GraphQlOperation
          ? { bodyMatch: { ...condition.bodyMatch, value: condition.bodyMatch.value.trim() } }
          : {}),
      },
      actions: actions.map(trimPagePatchRequestAction),
    },
  };
}

/**
 * 保存前按通道归一化规则，不修改入参：
 * - DNR 规则委托 `normalizeDnrRuleDraft`（保留 `excludedResourceTypes: []` 与 `transform` 中的 `""`）；
 * - 页面补丁规则清理空白、省略 `AllTabs` 作用域、省略空 `methods` 并去重、省略空 `responseHeaders`/`statusText`/`passthrough: false`。
 * @param rule 待归一化规则
 * @returns 可安全校验和落库的规则副本
 */
export function normalizeRuleDraft(rule: DnrRule): DnrRule;
export function normalizeRuleDraft(rule: PagePatchRule): PagePatchRule;
export function normalizeRuleDraft(rule: Rule): Rule;
export function normalizeRuleDraft(rule: Rule): Rule {
  if (isDnrRule(rule)) {
    return normalizeDnrRuleDraft(rule);
  }
  /** 清理空白后的页面补丁规则副本。 */
  const trimmed = trimRuleFields(rule);
  if (isDocumentPagePatchRule(trimmed)) {
    /** 拷贝后的文档匹配条件。 */
    const condition = { ...trimmed.pagePatch.condition };
    if (condition.scope?.type === RuleScopeType.AllTabs) {
      delete condition.scope;
    }
    return {
      ...trimmed,
      pagePatch: {
        ...trimmed.pagePatch,
        condition,
      },
    };
  }
  /** 拷贝后的请求匹配条件。 */
  const condition = { ...trimmed.pagePatch.condition };
  if (condition.scope?.type === RuleScopeType.AllTabs) {
    delete condition.scope;
  }
  if (condition.methods !== undefined) {
    /** 保序去重后的 HTTP 方法列表。 */
    const uniqueMethods = [...new Set(condition.methods)];
    if (uniqueMethods.length > 0) {
      condition.methods = uniqueMethods;
    } else {
      delete condition.methods;
    }
  }
  return {
    ...trimmed,
    pagePatch: {
      ...trimmed.pagePatch,
      condition,
      actions: trimmed.pagePatch.actions.map(normalizePagePatchRequestAction),
    },
  };
}
