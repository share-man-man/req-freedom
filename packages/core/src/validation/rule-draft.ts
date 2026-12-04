import type { RequestBodyModification, Rule, RuleAction } from '@req-freedom/shared';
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
  HTTP_STATUS_MAX,
  HTTP_STATUS_MIN,
  HeaderOperation,
  HeaderTarget,
  InsertScriptCodeType,
  InsertScriptTiming,
  MatchType,
  MockResponseDelivery,
  MockResponseMode,
  NETWORK_THROTTLE_PRESET_SETTINGS,
  RequestBodyMode,
  RequestBodySourceMode,
  RuleActionType,
  RuleExecutionChannel,
  RuleScopeType,
  RuleValidationCode,
} from '@req-freedom/shared';
import { isAllUrlsRule } from '../engine';
import {
  hasBodylessMethod,
  hasModifyRequestBody,
  isAbsoluteHttpUrl,
  isExclusiveDnrAction,
} from '../utils';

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
 * @param rule 包含匹配方式与匹配内容的规则草稿
 * @returns 匹配内容的同步校验问题；合法时返回 null
 */
export function validateRulePatternSync(
  rule: Pick<Rule, 'matchType' | 'pattern'>,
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
  return null;
}

/**
 * 同步校验规则草稿的全部字段与动作组合约束。
 * @param rule 待校验的规则草稿
 * @returns 首个结构化校验问题；合法时返回 null
 */
export function validateRuleDraft(rule: Rule): RuleValidationIssue | null {
  if (rule.actions.length === 0) {
    return { field: 'actions', code: RuleValidationCode.ActionsRequired };
  }
  if (!rule.name.trim()) {
    return { field: 'name', code: RuleValidationCode.NameRequired };
  }
  /** 输入提示与最终提交共用的匹配内容同步校验结果。 */
  const patternIssue = validateRulePatternSync(rule);
  if (patternIssue) {
    return patternIssue;
  }
  if (
    !(isAllUrlsRule(rule) && rule.methods.length === 0) &&
    hasBodylessMethod(rule.methods) &&
    hasModifyRequestBody(rule.actions)
  ) {
    return { field: 'methods', code: RuleValidationCode.BodyMethodsRequired };
  }
  if (rule.bodyMatch !== undefined) {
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

  // 关键步骤：逐个校验每个动作的必填参数与边界约束
  for (const action of rule.actions) {
    if (action.type === RuleActionType.Redirect) {
      if (!action.redirectUrl.trim()) {
        return { field: actionFieldKey(action.type), code: RuleValidationCode.RedirectUrlRequired };
      }
      // 正则匹配可用 \1 等捕获组动态拼装目标，无法静态判定为合法 URL，此处放行
      if (rule.matchType !== MatchType.Regex && !isAbsoluteHttpUrl(action.redirectUrl)) {
        return { field: actionFieldKey(action.type), code: RuleValidationCode.RedirectUrlAbsolute };
      }
    }
    if (action.type === RuleActionType.InsertScript && !action.code.trim()) {
      return {
        field: actionFieldKey(action.type),
        code: RuleValidationCode.InsertScriptCodeRequired,
      };
    }
    if (action.type === RuleActionType.MockResponse) {
      if (action.statusCode < HTTP_STATUS_MIN || action.statusCode > HTTP_STATUS_MAX) {
        return { field: actionFieldKey(action.type), code: RuleValidationCode.MockStatusCodeRange };
      }
      if (
        action.delivery === MockResponseDelivery.Sse &&
        (!action.sseEvents || action.sseEvents.length === 0)
      ) {
        return { field: actionFieldKey(action.type), code: RuleValidationCode.SseEventsRequired };
      }
      // 扩展页禁用 eval，无法在保存时静态执行/编译校验动态函数；运行期错误由运行时兜底
      if (action.mode === MockResponseMode.Dynamic && !action.functionCode?.trim()) {
        return {
          field: actionFieldKey(action.type),
          code: RuleValidationCode.DynamicMockFunctionRequired,
        };
      }
    }
    if (action.type === RuleActionType.ModifyRequest) {
      /** 请求改写中的请求头列表。 */
      const headers = action.headers ?? [];
      if (headers.some((item) => !item.header.trim())) {
        return {
          field: actionFieldKey(action.type),
          code: RuleValidationCode.RequestHeaderNameRequired,
        };
      }
      if (headers.length === 0 && action.body === undefined) {
        return {
          field: actionFieldKey(action.type),
          code: RuleValidationCode.ModifyRequestEmpty,
        };
      }
      if (action.body) {
        if (action.body.sourceMode === RequestBodySourceMode.Static && !action.body.content.trim()) {
          return {
            field: actionFieldKey(action.type),
            code: RuleValidationCode.RequestBodyContentRequired,
          };
        }
        if (
          action.body.sourceMode === RequestBodySourceMode.Dynamic &&
          !action.body.functionCode?.trim()
        ) {
          return {
            field: actionFieldKey(action.type),
            code: RuleValidationCode.RequestBodyFunctionRequired,
          };
        }
      }
    }
  }
  return null;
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
        headers: action.headers.map((header) => ({ ...header, header: header.header.trim() })),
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
      /** 清理请求头名称首尾空白后的列表。 */
      const headers = action.headers?.map((header) => ({
        ...header,
        header: header.header.trim(),
      }));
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
 * 保存前清理名称与地址的首尾空白，并剥离不适用于当前动作组合的隐藏条件。
 * @param rule 待归一化规则
 * @returns 可安全校验和落库的规则副本
 */
export function normalizeRuleDraft(rule: Rule): Rule {
  /** 待归一化的规则副本。 */
  const normalized: Rule = {
    ...rule,
    name: rule.name.trim(),
    pattern: rule.pattern.trim(),
    actions: rule.actions.map(normalizeActionDraft),
    ...(rule.bodyMatch?.type === BodyMatchType.GraphQlOperation
      ? { bodyMatch: { ...rule.bodyMatch, value: rule.bodyMatch.value.trim() } }
      : {}),
  };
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
