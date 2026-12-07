import type {
  HeaderModification,
  RequestBodyModification,
  RequestHeaderModification,
  Rule,
  RuleAction,
} from '@req-freedom/shared';
import {
  BodyMatchType,
  DEFAULT_DYNAMIC_MOCK_FUNCTION_CODE,
  DEFAULT_DYNAMIC_REQUEST_BODY_FUNCTION_CODE,
  DEFAULT_MOCK_BODY_TYPE,
  DEFAULT_MOCK_JSON_BODY,
  DEFAULT_MOCK_RESPONSE_DELIVERY,
  DEFAULT_MOCK_RESPONSE_MODE,
  DEFAULT_MOCK_STATUS,
  DEFAULT_NETWORK_THROTTLE_PRESET,
  DEFAULT_REDIRECT_URL,
  DEFAULT_REQUEST_BODY_SOURCE_MODE,
  HeaderOperation,
  HeaderTarget,
  HttpMethod,
  InsertScriptCodeType,
  InsertScriptTiming,
  MatchType,
  MockResponseDelivery,
  MockResponseMode,
  NETWORK_THROTTLE_PRESET_SETTINGS,
  NetworkThrottlePreset,
  RequestBodyMode,
  RequestBodySourceMode,
  RuleActionType,
  RuleExecutionChannel,
  RuleScopeType,
  RuleValidationCode,
  SseEndBehavior,
  SseSendMode,
  isAppendableRequestHeader,
  isAsciiString,
  isValidHttpHeaderName,
  isValidHttpHeaderValue,
  isValidHttpStatusCode,
  parseSseEvent,
} from '@req-freedom/shared';
import { isAllUrlsRule } from '../engine';
import {
  countRegexCaptureGroups,
  getMaxRegexCaptureRef,
  hasBodylessMethod,
  hasModifyRequestBody,
  isAbsoluteHttpUrl,
  isDnrAction,
  isExclusiveDnrAction,
} from '../utils';
import { resolveDynamicVariables } from '../variables';

/** 规则同步校验结果：包含出错字段锚点 key 与结构化错误码。 */
export interface RuleValidationIssue {
  /** 出错字段的锚点 key：'actions' / 'name' / 'pattern' / 'methods' / 'bodyMatch' / 'scope' 或 `action:<类型>`。 */
  field: string;
  /** 稳定的校验错误码，与扩展端 `ruleEditor.validation.*` 对应。 */
  code: RuleValidationCode;
  /** 当 `code` 为 `ScopeTargetRequired` 时附带的作用域类型，用于拼装本地化名词。 */
  scopeType?: Exclude<RuleScopeType, RuleScopeType.AllTabs>;
}

/** 校验完全相等匹配 URL 时的显式协议与主机前缀模式。 */
const EXACT_HTTP_URL_PREFIX_PATTERN = /^https?:\/\/[^/?#]+(?:[/?#]|$)/i;

/** URL 中不允许直接出现的空白与反斜杠字符模式。 */
const EXACT_URL_FORBIDDEN_CHARS_PATTERN = /[\s\\]/;

/**
 * 生成动作卡片的校验错误锚点 key。
 * @param type 动作类型
 * @returns 与编辑器字段锚点一致的 key
 */
export function actionFieldKey(type: RuleActionType): string {
  return `action:${type}`;
}

/**
 * 创建请求体改写的默认草稿。
 * @returns 预填示例的请求体改写配置
 */
export function createDefaultRequestBody(): RequestBodyModification {
  return {
    sourceMode: DEFAULT_REQUEST_BODY_SOURCE_MODE,
    mode: RequestBodyMode.MergeJson,
    content: '{\n  "injectedBy": "req-freedom"\n}',
    functionCode: DEFAULT_DYNAMIC_REQUEST_BODY_FUNCTION_CODE,
  };
}

/**
 * 创建单个动作类型的默认配置草稿。
 * @param type 动作类型
 * @returns 对应的动作默认草稿
 */
function createDefaultAction(type: RuleActionType): RuleAction {
  /** 默认限速档位对应的固定参数。 */
  const defaultPresetSettings = NETWORK_THROTTLE_PRESET_SETTINGS[DEFAULT_NETWORK_THROTTLE_PRESET];
  switch (type) {
    case RuleActionType.Block:
      return { type };
    case RuleActionType.Redirect:
      return { type, redirectUrl: DEFAULT_REDIRECT_URL };
    case RuleActionType.InjectParams:
      return { type, params: { debug: '1' } };
    case RuleActionType.ModifyHeaders:
      return {
        type,
        headers: [
          {
            target: HeaderTarget.Request,
            operation: HeaderOperation.Set,
            header: 'X-Req-Freedom',
            value: '1',
          },
        ],
      };
    case RuleActionType.MockResponse:
      return {
        type,
        mode: DEFAULT_MOCK_RESPONSE_MODE,
        delivery: DEFAULT_MOCK_RESPONSE_DELIVERY,
        bodyType: DEFAULT_MOCK_BODY_TYPE,
        statusCode: DEFAULT_MOCK_STATUS,
        body: DEFAULT_MOCK_JSON_BODY,
        functionCode: DEFAULT_DYNAMIC_MOCK_FUNCTION_CODE,
      };
    case RuleActionType.Delay:
      return { type, throttlePreset: DEFAULT_NETWORK_THROTTLE_PRESET, ...defaultPresetSettings };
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
 * 构建全量动作表单值表：以各类动作默认配置打底，并用规则已有动作覆盖。
 * @param actions 规则当前的动作列表
 * @returns 以动作类型为键的完整动作表单值映射
 */
export function createActionValues(actions: readonly RuleAction[]): Record<RuleActionType, RuleAction> {
  /** 全部动作类型的默认表单值表。 */
  const values = Object.fromEntries(
    Object.values(RuleActionType).map((type) => [type, createDefaultAction(type)]),
  ) as Record<RuleActionType, RuleAction>;
  for (const action of actions) {
    values[action.type] = structuredClone(action);
  }
  return values;
}

/**
 * 判断数值是否为非负有限数。
 * @param value 待检查数值
 * @returns 为非负有限数时返回 true
 */
function isNonNegativeFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/**
 * 校验完全相等匹配的完整 HTTP(S) URL，避免 URL 构造器自动补正缺失斜杠或吞掉空白。
 * @param value 已移除首尾空白的匹配内容
 * @returns 是否具有显式协议、主机和合法 URL 结构
 */
function isExactMatchUrl(value: string): boolean {
  return (
    EXACT_HTTP_URL_PREFIX_PATTERN.test(value) &&
    !EXACT_URL_FORBIDDEN_CHARS_PATTERN.test(value) &&
    isAbsoluteHttpUrl(value)
  );
}

/**
 * 仅对 URL 匹配内容做同步校验，避免其他未填写字段遮挡输入期间的即时提示。
 * @param rule 包含匹配方式、匹配内容与可选执行通道的规则草稿
 * @returns 匹配内容的同步校验问题；合法时返回 null
 */
export function validateRulePatternSync(
  rule: Pick<Rule, 'matchType' | 'pattern'> & Partial<Pick<Rule, 'channel'>>,
): RuleValidationIssue | null {
  /** 与保存时保持一致的匹配内容。 */
  const pattern = rule.pattern.trim();
  if (!pattern) {
    return { field: 'pattern', code: RuleValidationCode.PatternRequired };
  }
  if (rule.matchType === MatchType.Equals && !isExactMatchUrl(pattern)) {
    return { field: 'pattern', code: RuleValidationCode.PatternUrlAbsolute };
  }
  if (rule.matchType === MatchType.Regex) {
    try {
      new RegExp(pattern);
    } catch {
      return { field: 'pattern', code: RuleValidationCode.PatternRegexInvalid };
    }
  }
  // Chrome DNR 的 urlFilter 与 regexFilter 仅接受 ASCII 字符，非 ASCII 会被浏览器拒绝注册。
  if (rule.channel === RuleExecutionChannel.Dnr && !isAsciiString(pattern)) {
    return { field: 'pattern', code: RuleValidationCode.PatternAsciiOnly };
  }
  return null;
}

/**
 * 同步校验规则的全部业务语义、动作组合与浏览器静态限制。
 *
 * 表单提交、HAR 批量导入与 JSON 整库导入共用此函数，确保规则语义校验单一真源。
 * @param rule 待校验的规则
 * @returns 首个结构化校验问题；合法时返回 null
 */
export function validateRuleDraft(rule: Rule): RuleValidationIssue | null {
  if (rule.actions.length === 0) {
    return { field: 'actions', code: RuleValidationCode.ActionsRequired };
  }
  /** 已出现的动作类型集合，用于拦截同规则内的重复动作。 */
  const seenActionTypes = new Set<RuleActionType>();
  for (const action of rule.actions) {
    /** 当前动作是否归属 DNR 网络层通道。 */
    const belongsToDnr = isDnrAction(action.type);
    if (
      (belongsToDnr && rule.channel !== RuleExecutionChannel.Dnr) ||
      (!belongsToDnr && rule.channel !== RuleExecutionChannel.PagePatch)
    ) {
      return { field: 'actions', code: RuleValidationCode.ActionChannelMismatch };
    }
    if (seenActionTypes.has(action.type)) {
      return { field: 'actions', code: RuleValidationCode.DuplicateActionType };
    }
    seenActionTypes.add(action.type);
  }
  /** 规则是否包含按文档 URL 独立执行的脚本注入动作。 */
  const hasInsertScript = seenActionTypes.has(RuleActionType.InsertScript);
  if (hasInsertScript && rule.actions.length > 1) {
    return { field: 'actions', code: RuleValidationCode.InsertScriptMustBeStandalone };
  }
  if (!rule.name.trim()) {
    return { field: 'name', code: RuleValidationCode.NameRequired };
  }
  /** 输入提示与最终提交共用的匹配内容同步校验结果。 */
  const patternIssue = validateRulePatternSync(rule);
  if (patternIssue) {
    return patternIssue;
  }
  // 脚本注入运行时固定按 HttpMethod.Get 匹配顶层页面 URL，排除 GET 后规则永远不会触发。
  if (hasInsertScript && rule.methods.length > 0 && !rule.methods.includes(HttpMethod.Get)) {
    return { field: 'methods', code: RuleValidationCode.InsertScriptMethodInvalid };
  }
  if (
    !(isAllUrlsRule(rule) && rule.methods.length === 0) &&
    hasBodylessMethod(rule.methods) &&
    hasModifyRequestBody(rule.actions)
  ) {
    return { field: 'methods', code: RuleValidationCode.BodyMethodsRequired };
  }
  if (rule.bodyMatch !== undefined) {
    if (rule.channel !== RuleExecutionChannel.PagePatch || hasInsertScript) {
      return { field: 'bodyMatch', code: RuleValidationCode.BodyMatchChannelInvalid };
    }
    if (!rule.bodyMatch.value.trim()) {
      return { field: 'bodyMatch', code: RuleValidationCode.BodyMatchValueRequired };
    }
    if (rule.bodyMatch.type === BodyMatchType.Regex) {
      try {
        new RegExp(rule.bodyMatch.value);
      } catch {
        return { field: 'bodyMatch', code: RuleValidationCode.BodyMatchRegexInvalid };
      }
    }
  }
  // 作用域限定了范围（非全部标签页）时，必须至少选中一个目标对象，否则规则永远命不中
  if (
    rule.scope !== undefined &&
    rule.scope.type !== RuleScopeType.AllTabs &&
    rule.scope.targets.length === 0
  ) {
    return {
      field: 'scope',
      code: RuleValidationCode.ScopeTargetRequired,
      scopeType: rule.scope.type,
    };
  }
  /** 当前选择的 DNR 互斥路由动作数量。 */
  const exclusiveDnrCount = rule.actions.filter((action) => isExclusiveDnrAction(action.type)).length;
  if (exclusiveDnrCount > 1) {
    return { field: 'actions', code: RuleValidationCode.ExclusiveDnrActions };
  }

  /** 去除首尾空白后的 URL 匹配模式，用于正则捕获组校验。 */
  const trimmedPattern = rule.pattern.trim();
  // 关键步骤：逐个校验每个动作的必填参数与浏览器边界约束
  for (const action of rule.actions) {
    /** 当前动作对应的错误定位锚点。 */
    const field = actionFieldKey(action.type);
    if (action.type === RuleActionType.Redirect) {
      /** 去除首尾空白后的重定向目标。 */
      const trimmedRedirectUrl = action.redirectUrl.trim();
      if (!trimmedRedirectUrl) {
        return { field, code: RuleValidationCode.RedirectUrlRequired };
      }
      if (rule.matchType === MatchType.Regex) {
        /** 目标模板中未转义的最大捕获组引用编号。 */
        const maxCaptureRef = getMaxRegexCaptureRef(trimmedRedirectUrl);
        if (maxCaptureRef > countRegexCaptureGroups(trimmedPattern)) {
          return { field, code: RuleValidationCode.RedirectCaptureGroupOutOfRange };
        }
      } else if (!isAbsoluteHttpUrl(resolveDynamicVariables(trimmedRedirectUrl))) {
        // 运行时先替换动态变量再提交 DNR，校验也按替换后的值判定，避免主机/端口含占位符被误拒。
        return { field, code: RuleValidationCode.RedirectUrlAbsolute };
      }
    }
    if (action.type === RuleActionType.InjectParams) {
      /** 去除空白键后的有效参数数量。 */
      const validParamCount = Object.keys(action.params).filter((key) => key.trim() !== '').length;
      if (validParamCount === 0) {
        return { field, code: RuleValidationCode.InjectParamsEmpty };
      }
    }
    if (action.type === RuleActionType.ModifyHeaders) {
      if (action.headers.length === 0) {
        return { field, code: RuleValidationCode.ModifyHeadersEmpty };
      }
      for (const item of action.headers) {
        if (!item.header.trim()) {
          return { field, code: RuleValidationCode.HeaderNameRequired };
        }
        if (!isValidHttpHeaderName(item.header)) {
          return { field, code: RuleValidationCode.HeaderNameInvalid };
        }
        if (
          item.target === HeaderTarget.Request &&
          item.operation === HeaderOperation.Append &&
          !isAppendableRequestHeader(item.header)
        ) {
          return { field, code: RuleValidationCode.DnrAppendHeaderUnsupported };
        }
        if (
          item.operation !== HeaderOperation.Remove &&
          !isValidHttpHeaderValue(item.value ?? '')
        ) {
          return { field, code: RuleValidationCode.HeaderValueInvalid };
        }
      }
    }
    if (action.type === RuleActionType.InsertScript && !action.code.trim()) {
      return { field, code: RuleValidationCode.InsertScriptCodeRequired };
    }
    if (action.type === RuleActionType.MockResponse) {
      if (!isValidHttpStatusCode(action.statusCode)) {
        return { field, code: RuleValidationCode.MockStatusCodeRange };
      }
      if (action.statusText !== undefined && !isValidHttpHeaderValue(action.statusText)) {
        return { field, code: RuleValidationCode.MockStatusTextInvalid };
      }
      if (action.delayMs !== undefined && !isNonNegativeFiniteNumber(action.delayMs)) {
        return { field, code: RuleValidationCode.MockDelayInvalid };
      }
      if (action.passthrough === true && action.mode !== MockResponseMode.Dynamic) {
        return { field, code: RuleValidationCode.MockPassthroughRequiresDynamic };
      }
      if (action.responseHeaders) {
        for (const [name, value] of Object.entries(action.responseHeaders)) {
          if (!name.trim()) {
            continue;
          }
          if (!isValidHttpHeaderName(name)) {
            return { field, code: RuleValidationCode.HeaderNameInvalid };
          }
          if (!isValidHttpHeaderValue(value)) {
            return { field, code: RuleValidationCode.HeaderValueInvalid };
          }
        }
      }
      if (action.delivery === MockResponseDelivery.Sse) {
        if (!action.sseEvents || action.sseEvents.length === 0) {
          return { field, code: RuleValidationCode.SseEventsRequired };
        }
        if (
          action.mode !== MockResponseMode.Static ||
          action.passthrough === true ||
          action.statusCode !== DEFAULT_MOCK_STATUS ||
          (action.sseSendMode === SseSendMode.Manual &&
            action.sseEndBehavior === SseEndBehavior.Loop) ||
          action.sseEvents.some((event) => !parseSseEvent(event))
        ) {
          return { field, code: RuleValidationCode.MockSseConfigInvalid };
        }
      }
      // 扩展页禁用 eval，无法在保存时静态执行/编译校验动态函数；运行期错误由运行时兜底
      if (action.mode === MockResponseMode.Dynamic && !action.functionCode?.trim()) {
        return { field, code: RuleValidationCode.DynamicMockFunctionRequired };
      }
    }
    if (action.type === RuleActionType.Delay) {
      if (
        !Object.values(NetworkThrottlePreset).includes(action.throttlePreset) ||
        !isNonNegativeFiniteNumber(action.latencyMs) ||
        !isNonNegativeFiniteNumber(action.downloadKbps) ||
        !isNonNegativeFiniteNumber(action.uploadKbps)
      ) {
        return { field, code: RuleValidationCode.DelayConfigInvalid };
      }
    }
    if (action.type === RuleActionType.ModifyRequest) {
      /** 请求改写中的请求头列表。 */
      const headers = action.headers ?? [];
      for (const item of headers) {
        if (!item.header.trim()) {
          return { field, code: RuleValidationCode.RequestHeaderNameRequired };
        }
        if (!isValidHttpHeaderName(item.header)) {
          return { field, code: RuleValidationCode.HeaderNameInvalid };
        }
        if (
          item.operation !== HeaderOperation.Remove &&
          !isValidHttpHeaderValue(item.value ?? '')
        ) {
          return { field, code: RuleValidationCode.HeaderValueInvalid };
        }
      }
      if (headers.length === 0 && action.body === undefined) {
        return { field, code: RuleValidationCode.ModifyRequestEmpty };
      }
      if (action.body) {
        if (action.body.sourceMode === RequestBodySourceMode.Static && !action.body.content.trim()) {
          return { field, code: RuleValidationCode.RequestBodyContentRequired };
        }
        if (
          action.body.sourceMode === RequestBodySourceMode.Dynamic &&
          !action.body.functionCode?.trim()
        ) {
          return { field, code: RuleValidationCode.RequestBodyFunctionRequired };
        }
      }
    }
  }
  return null;
}

/**
 * 归一化单条 DNR Header 修改项：trim 名称，`remove` 移除残留 `value`，`set`/`append` 补齐空串。
 * @param item 原始 Header 修改项
 * @returns 符合 Chrome DNR `ModifyHeaderInfo` 形状的副本
 */
function normalizeDnrHeaderItem(item: HeaderModification): HeaderModification {
  /** 去除首尾空白后的 Header 名称。 */
  const header = item.header.trim();
  if (item.operation === HeaderOperation.Remove) {
    return { target: item.target, operation: item.operation, header };
  }
  return { target: item.target, operation: item.operation, header, value: item.value ?? '' };
}

/**
 * 归一化单条页面补丁请求头修改项：trim 名称，`remove` 省略 `value`。
 * @param item 原始请求头修改项
 * @returns 归一化后的副本
 */
function normalizePageRequestHeaderItem(
  item: RequestHeaderModification,
): RequestHeaderModification {
  /** 去除首尾空白后的请求头名称。 */
  const header = item.header.trim();
  if (item.operation === HeaderOperation.Remove) {
    return { operation: item.operation, header };
  }
  return { operation: item.operation, header, value: item.value ?? '' };
}

/**
 * 清理键值表中的名称，保留值的原始空白。
 * @param values 参数或响应头键值表
 * @returns 去掉空名称和名称首尾空白的副本
 */
function normalizeRecordNames(values: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(values)
      .filter(([name]) => name.trim())
      .map(([name, value]) => [name.trim(), value]),
  );
}

/**
 * 清理动作中的地址和名称字段，保留请求和响应的原始载荷数据。
 * @param action 待保存的动作
 * @returns 归一化后的动作副本
 */
function normalizeActionDraft(action: RuleAction): RuleAction {
  switch (action.type) {
    case RuleActionType.Redirect:
      return { ...action, redirectUrl: action.redirectUrl.trim() };
    case RuleActionType.InjectParams:
      return { ...action, params: normalizeRecordNames(action.params) };
    case RuleActionType.ModifyHeaders:
      return {
        ...action,
        headers: action.headers.map(normalizeDnrHeaderItem),
      };
    case RuleActionType.MockResponse: {
      if (!action.responseHeaders) {
        return action;
      }
      /** 清理空名称与首尾空白后的响应头表。 */
      const normalizedHeaders = normalizeRecordNames(action.responseHeaders);
      if (Object.keys(normalizedHeaders).length > 0) {
        return { ...action, responseHeaders: normalizedHeaders };
      }
      /** 省略空响应头映射后的动作副本。 */
      const { responseHeaders: _unused, ...rest } = action;
      return rest;
    }
    case RuleActionType.ModifyRequest: {
      /** 清理请求头名称首尾空白并剥离 remove 残留值后的列表。 */
      const headers = action.headers?.map(normalizePageRequestHeaderItem);
      return {
        type: action.type,
        ...(headers && headers.length > 0 ? { headers } : {}),
        ...(action.body ? { body: action.body } : {}),
      };
    }
    default:
      return action;
  }
}

/**
 * 清理规则名称、匹配模式与动作中的地址/头名首尾空白，不剥离 `bodyMatch`。
 *
 * 供配置导入在调用 `validateRuleDraft` 前执行，确保非法 `bodyMatch` 通道仍会被显式拦截。
 * @param rule 待清理的规则
 * @returns 已清理空白的规则副本
 */
export function trimRuleFields(rule: Rule): Rule {
  return {
    ...rule,
    name: rule.name.trim(),
    pattern: rule.pattern.trim(),
    actions: rule.actions.map(normalizeActionDraft),
    ...(rule.bodyMatch?.type === BodyMatchType.GraphQlOperation
      ? { bodyMatch: { ...rule.bodyMatch, value: rule.bodyMatch.value.trim() } }
      : {}),
  };
}

/**
 * 保存前清理名称与地址的首尾空白，并剥离不适用于当前动作组合的隐藏条件。
 * @param rule 待归一化规则
 * @returns 可安全校验和落库的规则副本
 */
export function normalizeRuleDraft(rule: Rule): Rule {
  /** 清理空白后的规则副本。 */
  const normalized: Rule = trimRuleFields(rule);
  /** 当前动作组合是否支持请求体匹配。 */
  const supportsBodyMatch =
    rule.channel === RuleExecutionChannel.PagePatch &&
    !rule.actions.some((action) => action.type === RuleActionType.InsertScript);
  if (!supportsBodyMatch) {
    delete normalized.bodyMatch;
  }
  if (normalized.scope?.type === RuleScopeType.AllTabs) {
    delete normalized.scope;
  }
  return normalized;
}
