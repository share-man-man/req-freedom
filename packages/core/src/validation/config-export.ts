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
  RuleValidationCode,
  SUPPORTED_CONFIG_EXPORT_SCHEMA_VERSIONS,
  SseEndBehavior,
  SseSendMode,
  isPlainRecord,
  parseSseEvent,
} from '@req-freedom/shared';
import {
  createMigratedModifyRequestAction,
  isLegacyModifyRequestBodyAction,
} from '../migration';
import { tryParseJson } from '../utils';
import {
  trimRuleFields,
  validateRuleDraft,
  type RuleValidationIssue,
} from './rule-draft';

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
  /** 复用统一规则语义校验失败时的原始问题（仅 `RuleSemanticInvalid` 时附带）。 */
  readonly validationIssue?: RuleValidationIssue;

  /**
   * 构造结构化配置导入错误。
   * @param code 稳定的错误码
   * @param options 可选的插值参数、字段标签描述与统一语义校验问题
   */
  constructor(
    code: ConfigExportErrorCode,
    options?: {
      /** 错误文案插值参数。 */
      params?: Record<string, string | number>;
      /** 错误涉及的字段标签描述。 */
      label?: ConfigExportLabelDescriptor;
      /** 统一规则语义校验返回的结构化问题。 */
      validationIssue?: RuleValidationIssue;
    },
  ) {
    super(`configTransfer.${code}`);
    this.name = 'ConfigExportError';
    this.code = code;
    this.params = options?.params;
    this.label = options?.label;
    this.validationIssue = options?.validationIssue;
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
 * 校验请求体匹配条件的结构与字段类型（通道与正则语义由 `validateRuleDraft` 统一校验）。
 * @param value 待校验的请求体匹配条件
 * @param ruleId 所属规则 ID
 * @returns 已通过结构守卫的请求体匹配条件
 */
function parseBodyMatch(value: unknown, ruleId: string): BodyMatcher {
  /** 请求体匹配对象。 */
  const bodyMatch = requireRecord(value, {
    key: ConfigExportLabelKey.RuleBodyMatch,
    params: { ruleId },
  });
  if (!Object.values(BodyMatchType).includes(bodyMatch.type as BodyMatchType)) {
    throw new ConfigExportError(ConfigExportErrorCode.InvalidBodyMatchType, { params: { ruleId } });
  }
  /** 匹配值（先确保为非空字符串）。 */
  const matchValue = requireString(bodyMatch.value, {
    key: ConfigExportLabelKey.RuleBodyMatchValue,
    params: { ruleId },
  });
  return { type: bodyMatch.type as BodyMatchType, value: matchValue };
}

/**
 * 净化 SSE Mock 的事件列表（非空约束由 `validateRuleDraft` 统一校验）。
 * @param value 待校验事件列表
 * @param ruleId 所属规则 ID
 * @returns 已净化的事件列表
 */
function parseSseEvents(value: unknown, ruleId: string): SseEvent[] {
  if (!Array.isArray(value)) {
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
 * 校验页面补丁中的请求体改写结构（同时服务于新动作与历史 modify-request-body 迁移）。
 * @param record 待校验的请求体配置对象
 * @param ruleId 所属规则 ID
 * @returns 已通过结构守卫的请求体改写配置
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
  if (record.functionCode !== undefined && typeof record.functionCode !== 'string') {
    throw new ConfigExportError(ConfigExportErrorCode.InvalidRequestBodyConfig, {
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
 * 校验页面补丁请求改写中的请求头修改项结构，移除 `remove` 操作的历史残留 `value`。
 * @param value 待校验数组
 * @returns 已通过结构守卫的请求头修改项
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
    /** 请求头操作类型。 */
    const operation = header.operation as HeaderOperation;
    if (
      operation !== HeaderOperation.Remove &&
      header.value !== undefined &&
      typeof header.value !== 'string'
    ) {
      throw new ConfigExportError(ConfigExportErrorCode.InvalidHeaderTargetOrOperation);
    }
    /** 请求头名称。 */
    const name = requireString(header.header, { key: ConfigExportLabelKey.HeaderName });
    if (operation === HeaderOperation.Remove) {
      return { operation, header: name };
    }
    return {
      operation,
      header: name,
      ...(typeof header.value === 'string' ? { value: header.value } : {}),
    };
  });
}

/**
 * 校验 DNR Header 改写项结构，兼容剥离历史导出中 `remove` 操作残留的 `value`。
 * @param value 待校验数组
 * @returns 已通过结构守卫的 Header 修改项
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
    /** Header 操作类型。 */
    const operation = header.operation as HeaderOperation;
    if (
      operation !== HeaderOperation.Remove &&
      header.value !== undefined &&
      typeof header.value !== 'string'
    ) {
      throw new ConfigExportError(ConfigExportErrorCode.InvalidHeaderTargetOrOperation);
    }
    /** Header 名称。 */
    const name = requireString(header.header, { key: ConfigExportLabelKey.HeaderName });
    if (operation === HeaderOperation.Remove) {
      return { target: header.target as HeaderTarget, operation, header: name };
    }
    return {
      target: header.target as HeaderTarget,
      operation,
      header: name,
      ...(typeof header.value === 'string' ? { value: header.value } : {}),
    };
  });
}

/**
 * 解析并校验单个规则动作的类型结构，并对历史 `modify-request-body` 动作执行统一迁移。
 *
 * 跨字段业务语义与浏览器限制交由 `validateRuleDraft` 统一校验。
 * @param value 待校验动作
 * @param ruleId 所属规则 ID
 * @param index 动作下标
 * @returns 已通过结构守卫的动作
 */
function parseAction(value: unknown, ruleId: string, index: number): RuleAction {
  /** 动作对象。 */
  const action = requireRecord(value, {
    key: ConfigExportLabelKey.NthActionInRule,
    params: { ruleId, n: index + 1 },
  });
  // 兼容导入 v2 / v3 中的历史 modify-request-body 动作，校验后通过 migration 统一构造为 modify-request。
  if (isLegacyModifyRequestBodyAction(action)) {
    return createMigratedModifyRequestAction(parseRequestBodyModification(action, ruleId));
  }
  if (!Object.values(RuleActionType).includes(action.type as RuleActionType)) {
    throw new ConfigExportError(ConfigExportErrorCode.InvalidActionType, { params: { ruleId } });
  }
  /** 动作类型。 */
  const type = action.type as RuleActionType;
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
      if (action.passthrough !== undefined && typeof action.passthrough !== 'boolean') {
        throw new ConfigExportError(ConfigExportErrorCode.InvalidMockPassthrough, {
          params: { ruleId },
        });
      }
      if (action.functionCode !== undefined && typeof action.functionCode !== 'string') {
        throw new ConfigExportError(ConfigExportErrorCode.InvalidMockConfig, {
          params: { ruleId },
        });
      }
      if (action.statusText !== undefined && typeof action.statusText !== 'string') {
        throw new ConfigExportError(ConfigExportErrorCode.InvalidMockConfig, {
          params: { ruleId },
        });
      }
      /** Mock 的响应交付方式，缺省为历史的一次性交付。 */
      const delivery =
        (action.delivery as MockResponseDelivery | undefined) ?? MockResponseDelivery.Buffered;
      /** SSE 模式下已净化的事件列表。 */
      const sseEvents =
        delivery === MockResponseDelivery.Sse ? parseSseEvents(action.sseEvents, ruleId) : undefined;
      /** Mock 动作的公共可选字段。 */
      const sharedOptionalFields = {
        ...(typeof action.statusText === 'string' ? { statusText: action.statusText } : {}),
        ...(Object.values(MockBodyType).includes(action.bodyType as MockBodyType)
          ? { bodyType: action.bodyType as MockBodyType }
          : {}),
        ...(typeof action.functionCode === 'string' ? { functionCode: action.functionCode } : {}),
        ...(action.delayMs !== undefined
          ? { delayMs: requireNumber(action.delayMs, { key: ConfigExportLabelKey.MockDelay }) }
          : {}),
        ...(action.responseHeaders !== undefined
          ? {
              responseHeaders: parseStringRecord(action.responseHeaders, {
                key: ConfigExportLabelKey.MockResponseHeaders,
              }),
            }
          : {}),
      };
      if (delivery === MockResponseDelivery.Sse) {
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
        return {
          type,
          mode: action.mode as MockResponseMode,
          delivery,
          sseEvents,
          sseEndBehavior,
          sseSendMode,
          statusCode: action.statusCode,
          body: action.body,
          ...(action.passthrough === true ? { passthrough: true } : {}),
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
      /** 已通过结构守卫的页面请求头修改项列表。 */
      const headers = action.headers === undefined ? undefined : parseRequestHeaders(action.headers);
      /** 已通过结构守卫的请求体改写配置。 */
      const body =
        action.body === undefined
          ? undefined
          : parseRequestBodyModification(
              requireRecord(action.body, { key: ConfigExportLabelKey.RequestBody }),
              ruleId,
            );
      return {
        type,
        ...(headers && headers.length > 0 ? { headers } : {}),
        ...(body ? { body } : {}),
      };
    }
  }
}

/**
 * 将统一规则语义校验问题映射为配置导入错误，复用既有 `ConfigExportErrorCode` 契约，
 * 新增语义错误通过 `RuleSemanticInvalid` 透传 `validationIssue` 复用单源本地化文案。
 * @param issue `validateRuleDraft` 返回的结构化校验问题
 * @param ruleId 所属规则 ID
 * @returns 对应的 `ConfigExportError`
 */
function toConfigExportError(issue: RuleValidationIssue, ruleId: string): ConfigExportError {
  switch (issue.code) {
    case RuleValidationCode.ActionsRequired:
      return new ConfigExportError(ConfigExportErrorCode.RuleActionsRequired, {
        params: { id: ruleId },
      });
    case RuleValidationCode.ActionChannelMismatch:
      return new ConfigExportError(ConfigExportErrorCode.ActionChannelMismatch, {
        params: { ruleId },
      });
    case RuleValidationCode.NameRequired:
      return new ConfigExportError(ConfigExportErrorCode.RequiredNonEmpty, {
        label: { key: ConfigExportLabelKey.RuleName, params: { id: ruleId } },
      });
    case RuleValidationCode.PatternRequired:
      return new ConfigExportError(ConfigExportErrorCode.RequiredNonEmpty, {
        label: { key: ConfigExportLabelKey.RulePattern, params: { id: ruleId } },
      });
    case RuleValidationCode.PatternRegexInvalid:
      return new ConfigExportError(ConfigExportErrorCode.InvalidRuleRegex, {
        params: { id: ruleId },
      });
    case RuleValidationCode.BodyMethodsRequired:
      return new ConfigExportError(ConfigExportErrorCode.GetHeadCannotModifyBody, {
        params: { id: ruleId },
      });
    case RuleValidationCode.BodyMatchChannelInvalid:
      return new ConfigExportError(ConfigExportErrorCode.BodyMatchChannelInvalid, {
        params: { ruleId },
      });
    case RuleValidationCode.BodyMatchValueRequired:
      return new ConfigExportError(ConfigExportErrorCode.RequiredNonEmpty, {
        label: { key: ConfigExportLabelKey.RuleBodyMatchValue, params: { ruleId } },
      });
    case RuleValidationCode.BodyMatchRegexInvalid:
      return new ConfigExportError(ConfigExportErrorCode.InvalidBodyMatchRegex, {
        params: { ruleId },
      });
    case RuleValidationCode.ScopeTargetRequired:
      return new ConfigExportError(ConfigExportErrorCode.ScopeTargetsRequired, {
        params: { ruleId },
      });
    case RuleValidationCode.ExclusiveDnrActions:
      return new ConfigExportError(ConfigExportErrorCode.ExclusiveActionsConflict, {
        params: { id: ruleId },
      });
    case RuleValidationCode.RedirectUrlRequired:
      return new ConfigExportError(ConfigExportErrorCode.RequiredNonEmpty, {
        label: { key: ConfigExportLabelKey.RedirectUrl },
      });
    case RuleValidationCode.HeaderNameRequired:
    case RuleValidationCode.RequestHeaderNameRequired:
      return new ConfigExportError(ConfigExportErrorCode.RequiredNonEmpty, {
        label: { key: ConfigExportLabelKey.HeaderName },
      });
    case RuleValidationCode.InsertScriptCodeRequired:
      return new ConfigExportError(ConfigExportErrorCode.RequiredNonEmpty, {
        label: { key: ConfigExportLabelKey.InsertScriptCode },
      });
    case RuleValidationCode.MockStatusCodeRange:
    case RuleValidationCode.MockStatusTextInvalid:
    case RuleValidationCode.SseEventsRequired:
    case RuleValidationCode.MockSseConfigInvalid:
      return new ConfigExportError(ConfigExportErrorCode.InvalidMockConfig, {
        params: { ruleId },
      });
    case RuleValidationCode.MockDelayInvalid:
      return new ConfigExportError(ConfigExportErrorCode.MustBeNonNegativeNumber, {
        label: { key: ConfigExportLabelKey.MockDelay },
      });
    case RuleValidationCode.MockPassthroughRequiresDynamic:
      return new ConfigExportError(ConfigExportErrorCode.MockPassthroughRequiresDynamic, {
        params: { ruleId },
      });
    case RuleValidationCode.DynamicMockFunctionRequired:
      return new ConfigExportError(ConfigExportErrorCode.DynamicMockFunctionRequired, {
        params: { ruleId },
      });
    case RuleValidationCode.ModifyRequestEmpty:
      return new ConfigExportError(ConfigExportErrorCode.InvalidModifyRequestConfig, {
        params: { ruleId },
      });
    case RuleValidationCode.RequestBodyFunctionRequired:
      return new ConfigExportError(ConfigExportErrorCode.DynamicRequestBodyFunctionRequired, {
        params: { ruleId },
      });
    default:
      return new ConfigExportError(ConfigExportErrorCode.RuleSemanticInvalid, {
        params: { ruleId },
        validationIssue: issue,
      });
  }
}

/**
 * 校验一条统一规则：先执行未知 JSON 结构守卫与空白清理，再复用 `validateRuleDraft` 执行语义校验。
 * @param value 待校验规则
 * @param groupId 所属分组 ID
 * @param index 规则下标
 * @param ruleIds 已使用规则 ID 集合
 * @returns 已校验并清理空白的规则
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
  const id = requireString(rule.id, { key: ConfigExportLabelKey.RuleId }).trim();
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
  if (!Array.isArray(rule.actions)) {
    throw new ConfigExportError(ConfigExportErrorCode.RuleActionsRequired, { params: { id } });
  }
  /** 匹配内容。 */
  const pattern = requireString(rule.pattern, {
    key: ConfigExportLabelKey.RulePattern,
    params: { id },
  });
  /** 规则名称。 */
  const name = requireString(rule.name, {
    key: ConfigExportLabelKey.RuleName,
    params: { id },
  });
  /** 已通过结构守卫的请求体匹配条件（缺省表示不按请求体收敛）。 */
  const bodyMatch = rule.bodyMatch === undefined ? undefined : parseBodyMatch(rule.bodyMatch, id);
  /** 已通过结构守卫的作用域条件（缺省或 AllTabs 表示不限制生效范围）。 */
  const scope = rule.scope === undefined ? undefined : parseScope(rule.scope, id);
  /** 已通过结构守卫并完成历史迁移的动作列表。 */
  const actions = rule.actions.map((action, actionIndex) => parseAction(action, id, actionIndex));
  /** 清理名称与地址首尾空白后的候选规则（保留 bodyMatch 以便统一校验通道限制）。 */
  const normalized = trimRuleFields({
    id,
    name,
    enabled: rule.enabled,
    channel: rule.channel as RuleExecutionChannel,
    methods: rule.methods as HttpMethod[],
    matchType: rule.matchType as MatchType,
    ...(bodyMatch ? { bodyMatch } : {}),
    ...(scope ? { scope } : {}),
    pattern,
    actions,
  });
  // 关键步骤：复用核心统一规则语义校验，确保 JSON 导入与编辑器/HAR 批量导入约束一致。
  /** 统一语义校验问题。 */
  const issue = validateRuleDraft(normalized);
  if (issue) {
    throw toConfigExportError(issue, id);
  }
  return normalized;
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
