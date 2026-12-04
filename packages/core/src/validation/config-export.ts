import type {
  BodyMatcher,
  ConfigurationExport,
  HeaderModification,
  RequestBodyModification,
  RequestHeaderModification,
  Rule,
  RuleAction,
  RuleGroup,
  RuleScope,
  ScopeTarget,
  SseEvent,
} from '@req-freedom/shared';
import {
  BodyMatchType,
  CONFIG_EXPORT_FILE_NAME_PREFIX,
  CONFIG_EXPORT_SCHEMA_VERSION,
  ConfigExportErrorCode,
  ConfigExportLabelKey,
  DEFAULT_MOCK_STATUS,
  HTTP_STATUS_MAX,
  HTTP_STATUS_MIN,
  HeaderOperation,
  HeaderTarget,
  HttpMethod,
  InsertScriptCodeType,
  InsertScriptTiming,
  MatchType,
  MockBodyType,
  MockResponseDelivery,
  MockResponseMode,
  NetworkThrottlePreset,
  RequestBodyMode,
  RequestBodySourceMode,
  RuleActionType,
  RuleExecutionChannel,
  RuleScopeType,
  SUPPORTED_CONFIG_EXPORT_SCHEMA_VERSIONS,
  SseEndBehavior,
  SseSendMode,
  isPlainRecord,
  parseSseEvent,
} from '@req-freedom/shared';
import { isAllUrlsRule } from '../engine';
import {
  createMigratedModifyRequestAction,
  isLegacyModifyRequestBodyAction,
} from '../migration';
import {
  hasBodylessMethod,
  hasModifyRequestBody,
  isDnrAction,
  isExclusiveDnrAction,
  tryParseJson,
} from '../utils';

/** 运行时待校验的普通对象。 */
type UnknownRecord = Record<string, unknown>;

/** 错误文案中 `{{label}}` 占位符的结构化描述，供扩展端按当前语言本地化。 */
export interface ConfigExportLabelDescriptor {
  /** 字段标签键，对应 `configTransfer.label.*`。 */
  key: ConfigExportLabelKey;
  /** 标签插值参数（如分组序号、规则 ID）。 */
  params?: Record<string, string | number>;
}

/** 配置导入解析失败时抛出的结构化错误，不耦合任何 UI 翻译框架。 */
export class ConfigExportError extends Error {
  /** 稳定的错误码，对应 `configTransfer.*`。 */
  readonly code: ConfigExportErrorCode;
  /** 错误文案插值参数（不含 label）。 */
  readonly params?: Record<string, string | number>;
  /** 需要本地化后填入 `{{label}}` 的字段描述。 */
  readonly label?: ConfigExportLabelDescriptor;

  /**
   * 构造结构化配置导入错误。
   * @param code 稳定的错误码
   * @param options 可选的插值参数与字段标签描述
   */
  constructor(
    code: ConfigExportErrorCode,
    options?: {
      /** 错误文案插值参数。 */
      params?: Record<string, string | number>;
      /** 错误涉及的字段标签描述。 */
      label?: ConfigExportLabelDescriptor;
    },
  ) {
    super(`configTransfer.${code}`);
    this.name = 'ConfigExportError';
    this.code = code;
    this.params = options?.params;
    this.label = options?.label;
  }
}

/**
 * 创建可导出的完整配置快照。
 * @param groups 当前规则分组
 * @param enabled 当前全局开关状态
 * @returns 带 schema 版本与导出时间的配置文件内容
 */
export function createConfigurationExport(
  groups: RuleGroup[],
  enabled: boolean,
): ConfigurationExport {
  return {
    schemaVersion: CONFIG_EXPORT_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    enabled,
    groups,
  };
}

/**
 * 生成配置下载文件名。
 * @param exportedAt 导出时间（ISO 8601）
 * @returns 含时间戳的 JSON 文件名
 */
export function getConfigurationExportFileName(exportedAt: string): string {
  /** 文件系统友好的时间戳。 */
  const timestamp = exportedAt.replace(/[:.]/g, '-');
  return `${CONFIG_EXPORT_FILE_NAME_PREFIX}-${timestamp}.json`;
}

/**
 * 校验普通对象。
 * @param value 待校验值
 * @param label 出错时定位的字段标签描述
 * @returns 已确认是普通对象的值
 */
function requireRecord(value: unknown, label: ConfigExportLabelDescriptor): UnknownRecord {
  if (!isPlainRecord(value)) {
    throw new ConfigExportError(ConfigExportErrorCode.MustBeObject, { label });
  }
  return value;
}

/**
 * 校验非空字符串字段。
 * @param value 待校验值
 * @param label 出错时定位的字段标签描述
 * @returns 已确认的非空字符串
 */
function requireString(value: unknown, label: ConfigExportLabelDescriptor): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new ConfigExportError(ConfigExportErrorCode.RequiredNonEmpty, { label });
  }
  return value;
}

/**
 * 校验有限非负数字。
 * @param value 待校验值
 * @param label 出错时定位的字段标签描述
 * @returns 已确认的非负数字
 */
function requireNumber(value: unknown, label: ConfigExportLabelDescriptor): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new ConfigExportError(ConfigExportErrorCode.MustBeNonNegativeNumber, { label });
  }
  return value;
}

/**
 * 校验一组字符串键值对。
 * @param value 待校验值
 * @param label 出错时定位的字段标签描述
 * @returns 已校验的字符串键值映射
 */
function parseStringRecord(
  value: unknown,
  label: ConfigExportLabelDescriptor,
): Record<string, string> {
  /** 输入对象。 */
  const record = requireRecord(value, label);
  if (Object.values(record).some((item) => typeof item !== 'string')) {
    throw new ConfigExportError(ConfigExportErrorCode.ValuesMustBeStrings, { label });
  }
  return record as Record<string, string>;
}

/**
 * 校验规则作用域条件。
 *
 * AllTabs 归一化为「无作用域」（返回 undefined，等价于不限制）；其余类型要求至少一个合法目标对象。
 * 目标对象的 id 是浏览器运行时数字 ID，导入到其他会话后可能已失效，运行时按 fail-closed 处理，无需在此拦截。
 * @param value 待校验的作用域条件
 * @param ruleId 所属规则 ID
 * @returns 已校验的作用域条件；AllTabs 时为 undefined
 */
function parseScope(value: unknown, ruleId: string): RuleScope | undefined {
  /** 作用域对象。 */
  const scope = requireRecord(value, {
    key: ConfigExportLabelKey.RuleScope,
    params: { ruleId },
  });
  if (!Object.values(RuleScopeType).includes(scope.type as RuleScopeType)) {
    throw new ConfigExportError(ConfigExportErrorCode.InvalidScopeType, { params: { ruleId } });
  }
  /** 作用域类型。 */
  const type = scope.type as RuleScopeType;
  if (type === RuleScopeType.AllTabs) {
    return undefined;
  }
  if (!Array.isArray(scope.targets) || scope.targets.length === 0) {
    throw new ConfigExportError(ConfigExportErrorCode.ScopeTargetsRequired, { params: { ruleId } });
  }
  /** 已校验的目标对象列表。 */
  const targets: ScopeTarget[] = scope.targets.map((target) => {
    /** 单个目标对象。 */
    const record = requireRecord(target, {
      key: ConfigExportLabelKey.ScopeTarget,
      params: { ruleId },
    });
    if (typeof record.id !== 'number' || !Number.isInteger(record.id)) {
      throw new ConfigExportError(ConfigExportErrorCode.ScopeTargetIdMustBeInteger, {
        params: { ruleId },
      });
    }
    return {
      id: record.id,
      label: typeof record.label === 'string' ? record.label : String(record.id),
    };
  });
  return { type, targets };
}

/**
 * 校验请求体匹配条件。
 * @param value 待校验的请求体匹配条件
 * @param ruleId 所属规则 ID
 * @param channel 规则执行通道（请求体条件仅页面补丁通道可用）
 * @returns 已校验的请求体匹配条件
 */
function parseBodyMatch(
  value: unknown,
  ruleId: string,
  channel: RuleExecutionChannel,
): BodyMatcher {
  if (channel !== RuleExecutionChannel.PagePatch) {
    throw new ConfigExportError(ConfigExportErrorCode.BodyMatchChannelInvalid, {
      params: { ruleId },
    });
  }
  /** 请求体匹配对象。 */
  const bodyMatch = requireRecord(value, {
    key: ConfigExportLabelKey.RuleBodyMatch,
    params: { ruleId },
  });
  if (!Object.values(BodyMatchType).includes(bodyMatch.type as BodyMatchType)) {
    throw new ConfigExportError(ConfigExportErrorCode.InvalidBodyMatchType, { params: { ruleId } });
  }
  /** 匹配值。 */
  const matchValue = requireString(bodyMatch.value, {
    key: ConfigExportLabelKey.RuleBodyMatchValue,
    params: { ruleId },
  });
  if (bodyMatch.type === BodyMatchType.Regex) {
    try {
      new RegExp(matchValue);
    } catch {
      throw new ConfigExportError(ConfigExportErrorCode.InvalidBodyMatchRegex, {
        params: { ruleId },
      });
    }
  }
  return { type: bodyMatch.type as BodyMatchType, value: matchValue };
}

/**
 * 校验 SSE Mock 的事件列表。
 * @param value 待校验事件列表
 * @param ruleId 所属规则 ID
 * @returns 已净化的非空事件列表
 */
function parseSseEvents(value: unknown, ruleId: string): SseEvent[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new ConfigExportError(ConfigExportErrorCode.InvalidMockConfig, { params: { ruleId } });
  }
  return value.map((item) => {
    /** 共享协议净化后的单条 SSE 事件。 */
    const event = parseSseEvent(item);
    if (!event) {
      throw new ConfigExportError(ConfigExportErrorCode.InvalidMockConfig, { params: { ruleId } });
    }
    return event;
  });
}

/**
 * 校验页面补丁中的请求体改写配置（同时服务于新动作与历史 modify-request-body 迁移）。
 * @param record 待校验的请求体配置对象
 * @param ruleId 所属规则 ID
 * @returns 已校验的请求体改写配置
 */
function parseRequestBodyModification(
  record: UnknownRecord,
  ruleId: string,
): RequestBodyModification {
  if (
    !Object.values(RequestBodySourceMode).includes(record.sourceMode as RequestBodySourceMode) ||
    !Object.values(RequestBodyMode).includes(record.mode as RequestBodyMode) ||
    typeof record.content !== 'string'
  ) {
    throw new ConfigExportError(ConfigExportErrorCode.InvalidRequestBodyConfig, {
      params: { ruleId },
    });
  }
  if (
    record.sourceMode === RequestBodySourceMode.Dynamic &&
    (typeof record.functionCode !== 'string' || !record.functionCode.trim())
  ) {
    throw new ConfigExportError(ConfigExportErrorCode.DynamicRequestBodyFunctionRequired, {
      params: { ruleId },
    });
  }
  return {
    sourceMode: record.sourceMode as RequestBodySourceMode,
    mode: record.mode as RequestBodyMode,
    content: record.content,
    ...(typeof record.functionCode === 'string' ? { functionCode: record.functionCode } : {}),
  };
}

/**
 * 校验页面补丁请求改写中的请求头修改项列表。
 * @param value 待校验数组
 * @returns 已校验的请求头修改项
 */
function parseRequestHeaders(value: unknown): RequestHeaderModification[] {
  if (!Array.isArray(value)) {
    throw new ConfigExportError(ConfigExportErrorCode.HeadersMustBeArray);
  }
  return value.map((item) => {
    /** 单条请求头修改对象。 */
    const header = requireRecord(item, { key: ConfigExportLabelKey.HeaderModification });
    if (!Object.values(HeaderOperation).includes(header.operation as HeaderOperation)) {
      throw new ConfigExportError(ConfigExportErrorCode.InvalidHeaderTargetOrOperation);
    }
    return {
      operation: header.operation as HeaderOperation,
      header: requireString(header.header, { key: ConfigExportLabelKey.HeaderName }),
      ...(typeof header.value === 'string' ? { value: header.value } : {}),
    };
  });
}

/**
 * 校验 DNR Header 改写项。
 * @param value 待校验数组
 * @returns 已校验的 Header 修改项
 */
function parseHeaders(value: unknown): HeaderModification[] {
  if (!Array.isArray(value)) {
    throw new ConfigExportError(ConfigExportErrorCode.HeadersMustBeArray);
  }
  return value.map((item) => {
    /** Header 修改对象。 */
    const header = requireRecord(item, { key: ConfigExportLabelKey.HeaderModification });
    if (
      !Object.values(HeaderTarget).includes(header.target as HeaderTarget) ||
      !Object.values(HeaderOperation).includes(header.operation as HeaderOperation)
    ) {
      throw new ConfigExportError(ConfigExportErrorCode.InvalidHeaderTargetOrOperation);
    }
    return {
      target: header.target as HeaderTarget,
      operation: header.operation as HeaderOperation,
      header: requireString(header.header, { key: ConfigExportLabelKey.HeaderName }),
      ...(typeof header.value === 'string' ? { value: header.value } : {}),
    };
  });
}

/**
 * 校验单个规则动作，并对历史 `modify-request-body` 动作执行统一迁移。
 * @param value 待校验动作
 * @param ruleId 所属规则 ID
 * @param index 动作下标
 * @param channel 所属执行通道
 * @returns 已校验动作
 */
function parseAction(
  value: unknown,
  ruleId: string,
  index: number,
  channel: RuleExecutionChannel,
): RuleAction {
  /** 动作对象。 */
  const action = requireRecord(value, {
    key: ConfigExportLabelKey.NthActionInRule,
    params: { ruleId, n: index + 1 },
  });
  // 兼容导入 v2 / v3 中的历史 modify-request-body 动作，校验后通过 migration 统一构造为 modify-request。
  if (isLegacyModifyRequestBodyAction(action)) {
    if (channel !== RuleExecutionChannel.PagePatch) {
      throw new ConfigExportError(ConfigExportErrorCode.ActionChannelMismatch, {
        params: { ruleId },
      });
    }
    return createMigratedModifyRequestAction(parseRequestBodyModification(action, ruleId));
  }
  if (!Object.values(RuleActionType).includes(action.type as RuleActionType)) {
    throw new ConfigExportError(ConfigExportErrorCode.InvalidActionType, { params: { ruleId } });
  }
  /** 动作类型。 */
  const type = action.type as RuleActionType;
  /** 当前动作是否归属 DNR 网络层通道。 */
  const belongsToDnr = isDnrAction(type);
  if (
    (belongsToDnr && channel !== RuleExecutionChannel.Dnr) ||
    (!belongsToDnr && channel !== RuleExecutionChannel.PagePatch)
  ) {
    throw new ConfigExportError(ConfigExportErrorCode.ActionChannelMismatch, {
      params: { ruleId },
    });
  }
  switch (type) {
    case RuleActionType.Block:
      return { type };
    case RuleActionType.Redirect:
      return {
        type,
        redirectUrl: requireString(action.redirectUrl, { key: ConfigExportLabelKey.RedirectUrl }),
      };
    case RuleActionType.InjectParams:
      return {
        type,
        params: parseStringRecord(action.params, { key: ConfigExportLabelKey.Params }),
      };
    case RuleActionType.ModifyHeaders:
      return { type, headers: parseHeaders(action.headers) };
    case RuleActionType.MockResponse: {
      if (
        !Object.values(MockResponseMode).includes(action.mode as MockResponseMode) ||
        typeof action.statusCode !== 'number' ||
        action.statusCode < HTTP_STATUS_MIN ||
        action.statusCode > HTTP_STATUS_MAX ||
        typeof action.body !== 'string'
      ) {
        throw new ConfigExportError(ConfigExportErrorCode.InvalidMockConfig, {
          params: { ruleId },
        });
      }
      if (
        action.delivery !== undefined &&
        !Object.values(MockResponseDelivery).includes(action.delivery as MockResponseDelivery)
      ) {
        throw new ConfigExportError(ConfigExportErrorCode.InvalidMockConfig, {
          params: { ruleId },
        });
      }
      /** Mock 的响应交付方式，缺省为历史的一次性交付。 */
      const delivery =
        (action.delivery as MockResponseDelivery | undefined) ?? MockResponseDelivery.Buffered;
      if (
        action.mode === MockResponseMode.Dynamic &&
        (typeof action.functionCode !== 'string' || !action.functionCode.trim())
      ) {
        throw new ConfigExportError(ConfigExportErrorCode.DynamicMockFunctionRequired, {
          params: { ruleId },
        });
      }
      if (action.passthrough !== undefined && typeof action.passthrough !== 'boolean') {
        throw new ConfigExportError(ConfigExportErrorCode.InvalidMockPassthrough, {
          params: { ruleId },
        });
      }
      // 基于真实响应改写依赖动态函数的 res 入参，静态模式发真实请求再整体丢弃没有意义
      if (action.passthrough === true && action.mode !== MockResponseMode.Dynamic) {
        throw new ConfigExportError(ConfigExportErrorCode.MockPassthroughRequiresDynamic, {
          params: { ruleId },
        });
      }
      /** SSE 模式下已校验并净化的事件列表。 */
      const sseEvents =
        delivery === MockResponseDelivery.Sse ? parseSseEvents(action.sseEvents, ruleId) : undefined;
      /** Mock 动作的公共可选字段。 */
      const sharedOptionalFields = {
        ...(typeof action.statusText === 'string' ? { statusText: action.statusText } : {}),
        ...(Object.values(MockBodyType).includes(action.bodyType as MockBodyType)
          ? { bodyType: action.bodyType as MockBodyType }
          : {}),
        ...(typeof action.functionCode === 'string' ? { functionCode: action.functionCode } : {}),
        ...(typeof action.delayMs === 'number'
          ? { delayMs: requireNumber(action.delayMs, { key: ConfigExportLabelKey.MockDelay }) }
          : {}),
        ...(action.responseHeaders
          ? {
              responseHeaders: parseStringRecord(action.responseHeaders, {
                key: ConfigExportLabelKey.MockResponseHeaders,
              }),
            }
          : {}),
      };
      if (delivery === MockResponseDelivery.Sse) {
        if (
          action.mode !== MockResponseMode.Static ||
          action.passthrough === true ||
          action.statusCode !== DEFAULT_MOCK_STATUS
        ) {
          throw new ConfigExportError(ConfigExportErrorCode.InvalidMockConfig, {
            params: { ruleId },
          });
        }
        if (
          action.sseEndBehavior !== undefined &&
          !Object.values(SseEndBehavior).includes(action.sseEndBehavior as SseEndBehavior)
        ) {
          throw new ConfigExportError(ConfigExportErrorCode.InvalidMockConfig, {
            params: { ruleId },
          });
        }
        if (
          action.sseSendMode !== undefined &&
          !Object.values(SseSendMode).includes(action.sseSendMode as SseSendMode)
        ) {
          throw new ConfigExportError(ConfigExportErrorCode.InvalidMockConfig, {
            params: { ruleId },
          });
        }
        /** 导入规则使用的 SSE 发送方式；旧配置缺省为自动发送。 */
        const sseSendMode = (action.sseSendMode as SseSendMode | undefined) ?? SseSendMode.Auto;
        /** 导入规则使用的 SSE 结束行为。 */
        const sseEndBehavior =
          (action.sseEndBehavior as SseEndBehavior | undefined) ?? SseEndBehavior.Close;
        if (sseSendMode === SseSendMode.Manual && sseEndBehavior === SseEndBehavior.Loop) {
          throw new ConfigExportError(ConfigExportErrorCode.InvalidMockConfig, {
            params: { ruleId },
          });
        }
        return {
          type,
          mode: action.mode as MockResponseMode,
          delivery,
          sseEvents,
          sseEndBehavior,
          sseSendMode,
          statusCode: action.statusCode,
          body: action.body,
          ...sharedOptionalFields,
        };
      }
      return {
        type,
        mode: action.mode as MockResponseMode,
        statusCode: action.statusCode,
        body: action.body,
        ...(action.passthrough === true ? { passthrough: true } : {}),
        ...sharedOptionalFields,
      };
    }
    case RuleActionType.Delay:
      if (
        !Object.values(NetworkThrottlePreset).includes(
          action.throttlePreset as NetworkThrottlePreset,
        )
      ) {
        throw new ConfigExportError(ConfigExportErrorCode.InvalidThrottlePreset, {
          params: { ruleId },
        });
      }
      return {
        type,
        throttlePreset: action.throttlePreset as NetworkThrottlePreset,
        latencyMs: requireNumber(action.latencyMs, { key: ConfigExportLabelKey.NetworkLatency }),
        downloadKbps: requireNumber(action.downloadKbps, {
          key: ConfigExportLabelKey.DownloadBandwidth,
        }),
        uploadKbps: requireNumber(action.uploadKbps, { key: ConfigExportLabelKey.UploadBandwidth }),
      };
    case RuleActionType.InsertScript:
      if (
        !Object.values(InsertScriptCodeType).includes(action.codeType as InsertScriptCodeType) ||
        !Object.values(InsertScriptTiming).includes(action.timing as InsertScriptTiming)
      ) {
        throw new ConfigExportError(ConfigExportErrorCode.InvalidInsertScriptConfig, {
          params: { ruleId },
        });
      }
      return {
        type,
        codeType: action.codeType as InsertScriptCodeType,
        timing: action.timing as InsertScriptTiming,
        code: requireString(action.code, { key: ConfigExportLabelKey.InsertScriptCode }),
      };
    case RuleActionType.ModifyRequest: {
      /** 已校验的页面请求头修改项列表。 */
      const headers = action.headers === undefined ? undefined : parseRequestHeaders(action.headers);
      /** 已校验的请求体改写配置。 */
      const body =
        action.body === undefined
          ? undefined
          : parseRequestBodyModification(
              requireRecord(action.body, { key: ConfigExportLabelKey.RequestBody }),
              ruleId,
            );
      if ((!headers || headers.length === 0) && body === undefined) {
        throw new ConfigExportError(ConfigExportErrorCode.InvalidModifyRequestConfig, {
          params: { ruleId },
        });
      }
      return {
        type,
        ...(headers && headers.length > 0 ? { headers } : {}),
        ...(body ? { body } : {}),
      };
    }
  }
}

/**
 * 校验一条统一规则。
 * @param value 待校验规则
 * @param groupId 所属分组 ID
 * @param index 规则下标
 * @param ruleIds 已使用规则 ID 集合
 * @returns 已校验规则
 */
function parseRule(
  value: unknown,
  groupId: string,
  index: number,
  ruleIds: Set<string>,
): Rule {
  /** 规则对象。 */
  const rule = requireRecord(value, {
    key: ConfigExportLabelKey.NthRuleInGroup,
    params: { groupId, n: index + 1 },
  });
  /** 规则 ID。 */
  const id = requireString(rule.id, { key: ConfigExportLabelKey.RuleId });
  if (ruleIds.has(id)) {
    throw new ConfigExportError(ConfigExportErrorCode.DuplicateRuleId, { params: { id } });
  }
  ruleIds.add(id);
  if (
    typeof rule.enabled !== 'boolean' ||
    !Object.values(MatchType).includes(rule.matchType as MatchType)
  ) {
    throw new ConfigExportError(ConfigExportErrorCode.InvalidRuleBaseFields, { params: { id } });
  }
  if (!Object.values(RuleExecutionChannel).includes(rule.channel as RuleExecutionChannel)) {
    throw new ConfigExportError(ConfigExportErrorCode.InvalidRuleChannel, { params: { id } });
  }
  if (
    !Array.isArray(rule.methods) ||
    !rule.methods.every((method) => Object.values(HttpMethod).includes(method as HttpMethod))
  ) {
    throw new ConfigExportError(ConfigExportErrorCode.InvalidRuleMethods, { params: { id } });
  }
  if (!Array.isArray(rule.actions) || rule.actions.length === 0) {
    throw new ConfigExportError(ConfigExportErrorCode.RuleActionsRequired, { params: { id } });
  }
  /** 匹配内容。 */
  const pattern = requireString(rule.pattern, {
    key: ConfigExportLabelKey.RulePattern,
    params: { id },
  });
  if (rule.matchType === MatchType.Regex) {
    try {
      new RegExp(pattern);
    } catch {
      throw new ConfigExportError(ConfigExportErrorCode.InvalidRuleRegex, { params: { id } });
    }
  }
  /** 执行通道。 */
  const channel = rule.channel as RuleExecutionChannel;
  /** 已校验的请求体匹配条件（缺省表示不按请求体收敛）。 */
  const bodyMatch =
    rule.bodyMatch === undefined ? undefined : parseBodyMatch(rule.bodyMatch, id, channel);
  /** 已校验的作用域条件（缺省或 AllTabs 表示不限制生效范围）。 */
  const scope = rule.scope === undefined ? undefined : parseScope(rule.scope, id);
  /** 已校验动作。 */
  const actions = rule.actions.map((action, actionIndex) =>
    parseAction(action, id, actionIndex, channel),
  );
  /** 不能同时执行的 DNR 路由动作数量。 */
  const exclusiveActionCount = actions.filter((action) => isExclusiveDnrAction(action.type)).length;
  if (exclusiveActionCount > 1) {
    throw new ConfigExportError(ConfigExportErrorCode.ExclusiveActionsConflict, {
      params: { id },
    });
  }
  /** 规则选择的 HTTP 方法列表。 */
  const methods = rule.methods as HttpMethod[];
  /** 完成类型校验后的规则；全部 URL 且不限方法时，运行时会跳过 GET / HEAD 的请求体改写。 */
  const parsed: Rule = {
    id,
    name: requireString(rule.name, { key: ConfigExportLabelKey.RuleName, params: { id } }),
    enabled: rule.enabled,
    channel,
    methods,
    matchType: rule.matchType as MatchType,
    ...(bodyMatch ? { bodyMatch } : {}),
    ...(scope ? { scope } : {}),
    pattern,
    actions,
  };
  if (
    !(isAllUrlsRule(parsed) && methods.length === 0) &&
    hasBodylessMethod(methods) &&
    hasModifyRequestBody(actions)
  ) {
    throw new ConfigExportError(ConfigExportErrorCode.GetHeadCannotModifyBody, { params: { id } });
  }
  return parsed;
}

/**
 * 校验规则分组。
 * @param value 待校验的分组
 * @param index 分组下标
 * @param groupIds 已使用分组 ID 集合
 * @param ruleIds 已使用规则 ID 集合
 * @returns 已校验分组
 */
function parseRuleGroup(
  value: unknown,
  index: number,
  groupIds: Set<string>,
  ruleIds: Set<string>,
): RuleGroup {
  /** 分组对象。 */
  const group = requireRecord(value, {
    key: ConfigExportLabelKey.NthGroup,
    params: { n: index + 1 },
  });
  /** 分组 ID。 */
  const id = requireString(group.id, { key: ConfigExportLabelKey.GroupId });
  if (groupIds.has(id)) {
    throw new ConfigExportError(ConfigExportErrorCode.DuplicateGroupId, { params: { id } });
  }
  groupIds.add(id);
  if (typeof group.enabled !== 'boolean' || !Array.isArray(group.rules)) {
    throw new ConfigExportError(ConfigExportErrorCode.InvalidGroupFormat, { params: { id } });
  }
  if (typeof group.updatedAt !== 'string' || Number.isNaN(Date.parse(group.updatedAt))) {
    throw new ConfigExportError(ConfigExportErrorCode.MissingGroupUpdatedAt, { params: { id } });
  }
  return {
    id,
    name: requireString(group.name, { key: ConfigExportLabelKey.GroupName, params: { id } }),
    enabled: group.enabled,
    updatedAt: group.updatedAt,
    rules: group.rules.map((rule, ruleIndex) => parseRule(rule, id, ruleIndex, ruleIds)),
  };
}

/**
 * 解析并校验统一规则模型的配置文件，返回升级至最新 schemaVersion 的配置对象。
 * @param content 配置文件的 JSON 原文
 * @returns 可安全写入 storage 的配置数据
 */
export function parseConfigurationExport(content: string): ConfigurationExport {
  /** JSON 解析结果。 */
  const parsedResult = tryParseJson(content);
  if (!parsedResult.ok) {
    throw new ConfigExportError(ConfigExportErrorCode.InvalidJson);
  }
  /** 顶层配置对象。 */
  const document = requireRecord(parsedResult.value, { key: ConfigExportLabelKey.ConfigRoot });
  /** 文件声明的配置协议版本。 */
  const schemaVersion = document.schemaVersion;
  if (
    typeof schemaVersion !== 'number' ||
    !(SUPPORTED_CONFIG_EXPORT_SCHEMA_VERSIONS as readonly number[]).includes(schemaVersion)
  ) {
    throw new ConfigExportError(ConfigExportErrorCode.SchemaVersionUnsupported, {
      params: { version: SUPPORTED_CONFIG_EXPORT_SCHEMA_VERSIONS.join(' / ') },
    });
  }
  if (typeof document.exportedAt !== 'string' || Number.isNaN(Date.parse(document.exportedAt))) {
    throw new ConfigExportError(ConfigExportErrorCode.MissingExportedAt);
  }
  if (typeof document.enabled !== 'boolean' || !Array.isArray(document.groups)) {
    throw new ConfigExportError(ConfigExportErrorCode.InvalidEnabledOrGroups);
  }
  /** 已使用的分组 ID 集合。 */
  const groupIds = new Set<string>();
  /** 已使用的规则 ID 集合。 */
  const ruleIds = new Set<string>();
  // 关键步骤：逐个校验并净化全部分组及其规则
  /** 完成净化的分组数据。 */
  const groups = document.groups.map((group, index) =>
    parseRuleGroup(group, index, groupIds, ruleIds),
  );
  return {
    schemaVersion: CONFIG_EXPORT_SCHEMA_VERSION,
    exportedAt: document.exportedAt,
    enabled: document.enabled,
    groups,
  };
}
