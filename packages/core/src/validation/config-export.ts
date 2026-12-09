import type {
  BodyMatcher,
  ConfigurationExport,
  DnrHeaderInfo,
  DnrModifyHeaderInfo,
  DnrNativeRule,
  DnrQueryKeyValue,
  DnrQueryTransform,
  DnrRedirect,
  DnrRule,
  DnrRuleAction,
  DnrRuleCondition,
  DnrUrlTransform,
  MigrationWarning,
  PagePatchRule,
  RequestHeaderModification,
  Rule,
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
  DnrDomainType,
  DnrRequestMethod,
  DnrResourceType,
  DnrRuleActionType,
  HeaderOperation,
  HttpMethod,
  InsertScriptCodeType,
  InsertScriptTiming,
  MatchType,
  MigrationWarningCode,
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
  SUPPORTED_CONFIG_EXPORT_SCHEMA_VERSIONS,
  SseEndBehavior,
  SseSendMode,
  isAppendableRequestHeader,
  isAsciiString,
  isPlainRecord,
  isValidHttpHeaderName,
  isValidHttpHeaderValue,
  isValidHttpStatusCode,
  parseSseEvent,
} from '@req-freedom/shared';
import { normalizeDnrRuleDraft, trimDnrRuleFields } from '../dnr/normalize';
import { validateDnrRuleDraft, validateDnrRuleIdUniqueness } from '../dnr/validate';
import {
  LEGACY_DNR_ACTION_TYPES,
  LEGACY_DNR_MIXED_FIELDS,
  LEGACY_EXCLUSIVE_DNR_ACTION_TYPES,
  LegacyDnrActionType,
  LegacyHeaderTarget,
  type LegacyDnrAction,
  type LegacyDnrRule,
  type LegacyHeaderModification,
} from '../legacy-dnr';
import {
  LEGACY_PAGE_PATCH_FLAT_FIELDS,
  type LegacyPagePatchAction,
  type LegacyPagePatchRule,
  type LegacyPageRequestBodyModification,
  type LegacyPageRequestHeaderModification,
} from '../legacy-page-patch';
import {
  createMigratedModifyRequestAction,
  isLegacyModifyRequestBodyAction,
  migrateDeprecatedDnrDomains,
  migrateRuleGroups,
} from '../migration';
import { isAllUrlsRule } from '../engine';
import {
  countRegexCaptureGroups,
  getMaxRegexCaptureRef,
  hasBodylessMethod,
  isAbsoluteHttpUrl,
  tryParseJson,
} from '../utils';
import { resolveDynamicVariables } from '../variables';
import {
  isExactMatchUrl,
  normalizeRecordNames,
  normalizeRuleDraft,
  trimRuleFields,
  validatePagePatchRuleDraft,
  type RuleValidationIssue,
} from './rule-draft';

/** 原生 `dnr: DnrNativeRule` 结构的起始 schema 版本。 */
const DNR_NATIVE_SCHEMA_VERSION = 5;

/** 合法历史页面补丁动作类型集合。 */
const VALID_LEGACY_PAGE_PATCH_ACTION_TYPES = new Set<string>(Object.values(RuleActionType));

/** 运行时待校验的普通对象。 */
type UnknownRecord = Record<string, unknown>;

/** 错误文案中 `{{label}}` 占位符的结构化描述，供扩展端按当前语言本地化。 */
export interface ConfigExportLabelDescriptor {
  /** 字段标签键，对应 `configTransfer.label.*`。 */
  key: ConfigExportLabelKey;
  /** 标签插值参数（如分组序号、规则 ID）。 */
  params?: Record<string, string | number>;
}

/** `parseConfigurationExportWithReport` 的解析与迁移结果。 */
export interface ConfigurationExportParseResult {
  /** 已升级到最新 `schemaVersion` 并通过校验的完整配置对象。 */
  configuration: ConfigurationExport;
  /** 导入旧版或迁移已废弃字段时产生的非阻塞提醒列表。 */
  warnings: MigrationWarning[];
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
 * @param value 待校验的作用域条件
 * @param ruleId 所属规则 ID
 * @returns 已校验的作用域条件；`AllTabs` 时为 `undefined`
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
 * 校验请求体匹配条件的结构与字段类型。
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
 * 净化 SSE Mock 的事件列表。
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
 * 校验页面补丁中的请求体改写结构（同时服务于新动作与历史 `modify-request-body` 迁移）。
 * @param record 待校验的请求体配置对象
 * @param ruleId 所属规则 ID
 * @returns 已通过结构守卫的请求体改写配置
 */
function parseLegacyRequestBodyModification(
  record: UnknownRecord,
  ruleId: string,
): LegacyPageRequestBodyModification {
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
 * 校验历史 v2–v5 页面补丁请求改写中的请求头修改项结构，移除 `remove` 操作的历史残留 `value`。
 * @param value 待校验数组
 * @returns 已通过结构守卫的请求头修改项
 */
function parseLegacyPageRequestHeaders(value: unknown): LegacyPageRequestHeaderModification[] {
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
 * 校验历史 v2–v4 DNR Header 改写项结构，兼容剥离 `remove` 操作残留的 `value`。
 * @param value 待校验数组
 * @returns 已通过结构守卫的历史 Header 修改项
 */
function parseLegacyDnrHeaders(value: unknown): LegacyHeaderModification[] {
  if (!Array.isArray(value)) {
    throw new ConfigExportError(ConfigExportErrorCode.HeadersMustBeArray);
  }
  return value.map((item) => {
    /** Header 修改对象。 */
    const header = requireRecord(item, { key: ConfigExportLabelKey.HeaderModification });
    if (
      !Object.values(LegacyHeaderTarget).includes(header.target as LegacyHeaderTarget) ||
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
      return { target: header.target as LegacyHeaderTarget, operation, header: name };
    }
    return {
      target: header.target as LegacyHeaderTarget,
      operation,
      header: name,
      ...(typeof header.value === 'string' ? { value: header.value } : {}),
    };
  });
}

/**
 * 解析并校验单个页面补丁动作（含历史 `modify-request-body` 自动迁移）。
 * @param value 待校验动作
 * @param ruleId 所属规则 ID
 * @param index 动作下标
 * @returns 已通过结构守卫的页面补丁动作
 */
function parseLegacyPagePatchAction(
  value: unknown,
  ruleId: string,
  index: number,
): LegacyPagePatchAction {
  /** 动作对象。 */
  const action = requireRecord(value, {
    key: ConfigExportLabelKey.NthActionInRule,
    params: { ruleId, n: index + 1 },
  });
  if (isLegacyModifyRequestBodyAction(action)) {
    return createMigratedModifyRequestAction(parseLegacyRequestBodyModification(action, ruleId));
  }
  if (typeof action.type === 'string' && LEGACY_DNR_ACTION_TYPES.has(action.type)) {
    throw new ConfigExportError(ConfigExportErrorCode.ActionChannelMismatch, {
      params: { ruleId },
    });
  }
  if (!Object.values(RuleActionType).includes(action.type as RuleActionType)) {
    throw new ConfigExportError(ConfigExportErrorCode.InvalidActionType, { params: { ruleId } });
  }
  /** 动作类型。 */
  const type = action.type as RuleActionType;
  switch (type) {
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
      /** 已通过结构守卫的历史页面请求头修改项列表。 */
      const headers =
        action.headers === undefined ? undefined : parseLegacyPageRequestHeaders(action.headers);
      /** 已通过结构守卫的历史请求体改写配置。 */
      const body =
        action.body === undefined
          ? undefined
          : parseLegacyRequestBodyModification(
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
 * 解析并校验单个历史 v2–v4 DNR 动作。
 * @param value 待校验动作
 * @param ruleId 所属规则 ID
 * @param index 动作下标
 * @returns 已通过结构守卫的历史 DNR 动作
 */
function parseLegacyDnrAction(value: unknown, ruleId: string, index: number): LegacyDnrAction {
  /** 动作对象。 */
  const action = requireRecord(value, {
    key: ConfigExportLabelKey.NthActionInRule,
    params: { ruleId, n: index + 1 },
  });
  if (
    isLegacyModifyRequestBodyAction(action) ||
    Object.values(RuleActionType).includes(action.type as RuleActionType)
  ) {
    throw new ConfigExportError(ConfigExportErrorCode.ActionChannelMismatch, {
      params: { ruleId },
    });
  }
  if (typeof action.type !== 'string' || !LEGACY_DNR_ACTION_TYPES.has(action.type)) {
    throw new ConfigExportError(ConfigExportErrorCode.InvalidActionType, { params: { ruleId } });
  }
  switch (action.type as LegacyDnrActionType) {
    case LegacyDnrActionType.Block:
      return { type: LegacyDnrActionType.Block };
    case LegacyDnrActionType.Redirect:
      return {
        type: LegacyDnrActionType.Redirect,
        redirectUrl: requireString(action.redirectUrl, { key: ConfigExportLabelKey.RedirectUrl }),
      };
    case LegacyDnrActionType.InjectParams:
      return {
        type: LegacyDnrActionType.InjectParams,
        params: parseStringRecord(action.params, { key: ConfigExportLabelKey.Params }),
      };
    case LegacyDnrActionType.ModifyHeaders:
      return {
        type: LegacyDnrActionType.ModifyHeaders,
        headers: parseLegacyDnrHeaders(action.headers),
      };
  }
}

/**
 * 校验历史 v2–v4 DNR 规则的语义约束（保持既有错误码契约，并对旧备份中 `{{...}}` 重定向 URL 宽容放行）。
 * @param rule 已清理空白的历史 DNR 规则
 * @returns 首个语义问题；合法时返回 `null`
 */
function validateLegacyDnrRule(rule: LegacyDnrRule): RuleValidationIssue | null {
  if (rule.actions.length === 0) {
    return { field: 'actions', code: RuleValidationCode.ActionsRequired };
  }
  /** 已出现的历史动作类型集合。 */
  const seen = new Set<LegacyDnrActionType>();
  for (const action of rule.actions) {
    if (seen.has(action.type)) {
      return { field: 'actions', code: RuleValidationCode.DuplicateActionType };
    }
    seen.add(action.type);
  }
  if (!rule.name.trim()) {
    return { field: 'name', code: RuleValidationCode.NameRequired };
  }
  /** 去除首尾空白后的匹配内容。 */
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
  if (!isAsciiString(pattern)) {
    return { field: 'pattern', code: RuleValidationCode.PatternAsciiOnly };
  }
  if (rule.bodyMatch !== undefined) {
    return { field: 'bodyMatch', code: RuleValidationCode.BodyMatchChannelInvalid };
  }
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
  /** 互斥路由动作计数。 */
  const exclusiveCount = rule.actions.filter((action) =>
    LEGACY_EXCLUSIVE_DNR_ACTION_TYPES.has(action.type),
  ).length;
  if (exclusiveCount > 1) {
    return { field: 'actions', code: RuleValidationCode.ExclusiveDnrActions };
  }
  for (const action of rule.actions) {
    /** 动作错误锚点。 */
    const field = `action:${action.type}`;
    if (action.type === LegacyDnrActionType.Redirect) {
      /** 清理后的重定向目标。 */
      const target = action.redirectUrl.trim();
      if (!target) {
        return { field, code: RuleValidationCode.RedirectUrlRequired };
      }
      if (rule.matchType === MatchType.Regex) {
        if (getMaxRegexCaptureRef(target) > countRegexCaptureGroups(pattern)) {
          return { field, code: RuleValidationCode.RedirectCaptureGroupOutOfRange };
        }
      } else if (!isAbsoluteHttpUrl(resolveDynamicVariables(target))) {
        // 兼容导入历史备份中主机位含 `{{...}}` 的旧 DNR 规则，迁移层会附带提醒。
        return { field, code: RuleValidationCode.RedirectUrlAbsolute };
      }
    } else if (action.type === LegacyDnrActionType.InjectParams) {
      /** 有效参数数量。 */
      const validParamCount = Object.keys(action.params).filter((key) => key.trim() !== '').length;
      if (validParamCount === 0) {
        return { field, code: RuleValidationCode.InjectParamsEmpty };
      }
    } else if (action.type === LegacyDnrActionType.ModifyHeaders) {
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
          item.target === LegacyHeaderTarget.Request &&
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
  }
  return null;
}

/**
 * 将统一规则语义校验问题映射为配置导入错误，复用既有 `ConfigExportErrorCode` 契约。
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
 * 校验未知值是否为纯字符串数组。
 * @param value 待校验值
 * @param ruleId 所属规则 ID
 * @returns 已确认的字符串数组
 */
function requireStringArray(value: unknown, ruleId: string): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new ConfigExportError(ConfigExportErrorCode.InvalidDnrRuleStructure, {
      params: { ruleId },
    });
  }
  return [...value];
}

/**
 * 解析 v5 DNR `ModifyHeaderInfo[]`（保留 `remove` 上的误传 `value` 供 `validateDnrRuleDraft` 严格拦截）。
 * @param value 待校验数组
 * @param ruleId 所属规则 ID
 * @returns 已通过结构守卫的 Header 修改项数组
 */
function parseV5DnrModifyHeaders(value: unknown, ruleId: string): DnrModifyHeaderInfo[] {
  if (!Array.isArray(value)) {
    throw new ConfigExportError(ConfigExportErrorCode.HeadersMustBeArray, { params: { ruleId } });
  }
  return value.map((item) => {
    /** 单条 Header 修改对象。 */
    const record = requireRecord(item, { key: ConfigExportLabelKey.HeaderModification });
    if (
      typeof record.header !== 'string' ||
      !Object.values(HeaderOperation).includes(record.operation as HeaderOperation)
    ) {
      throw new ConfigExportError(ConfigExportErrorCode.InvalidHeaderTargetOrOperation, {
        params: { ruleId },
      });
    }
    if (record.value !== undefined && typeof record.value !== 'string') {
      throw new ConfigExportError(ConfigExportErrorCode.InvalidHeaderTargetOrOperation, {
        params: { ruleId },
      });
    }
    return {
      header: record.header,
      operation: record.operation as HeaderOperation,
      ...(record.value !== undefined ? { value: record.value } : {}),
    } as DnrModifyHeaderInfo;
  });
}

/**
 * 解析 v5 DNR `QueryTransform`。
 * @param value 待校验对象
 * @param ruleId 所属规则 ID
 * @returns 已通过结构守卫的 `DnrQueryTransform`
 */
function parseV5DnrQueryTransform(value: unknown, ruleId: string): DnrQueryTransform {
  /** 查询参数变换对象。 */
  const record = requireRecord(value, {
    key: ConfigExportLabelKey.DnrQueryTransform,
    params: { ruleId },
  });
  /** 构造中的结果。 */
  const result: DnrQueryTransform = {};
  if (record.removeParams !== undefined) {
    result.removeParams = requireStringArray(record.removeParams, ruleId);
  }
  if (record.addOrReplaceParams !== undefined) {
    if (!Array.isArray(record.addOrReplaceParams)) {
      throw new ConfigExportError(ConfigExportErrorCode.InvalidDnrRuleStructure, {
        params: { ruleId },
      });
    }
    result.addOrReplaceParams = record.addOrReplaceParams.map((entry): DnrQueryKeyValue => {
      if (
        !isPlainRecord(entry) ||
        typeof entry.key !== 'string' ||
        typeof entry.value !== 'string' ||
        (entry.replaceOnly !== undefined && typeof entry.replaceOnly !== 'boolean')
      ) {
        throw new ConfigExportError(ConfigExportErrorCode.InvalidDnrRuleStructure, {
          params: { ruleId },
        });
      }
      return {
        key: entry.key,
        value: entry.value,
        ...(entry.replaceOnly !== undefined ? { replaceOnly: entry.replaceOnly } : {}),
      };
    });
  }
  return result;
}

/**
 * 解析 v5 DNR `URLTransform`（保留 `""` 与可能同时出现的 `query` / `queryTransform` 供校验器拦截）。
 * @param value 待校验对象
 * @param ruleId 所属规则 ID
 * @returns 已通过结构守卫的 `DnrUrlTransform`
 */
function parseV5DnrTransform(value: unknown, ruleId: string): DnrUrlTransform {
  /** URL 变换对象。 */
  const record = requireRecord(value, {
    key: ConfigExportLabelKey.DnrTransform,
    params: { ruleId },
  });
  /** 构造中的变换对象。 */
  const result: Record<string, unknown> = {};
  for (const key of [
    'scheme',
    'host',
    'port',
    'path',
    'username',
    'password',
    'fragment',
    'query',
  ] as const) {
    if (record[key] !== undefined) {
      if (typeof record[key] !== 'string') {
        throw new ConfigExportError(ConfigExportErrorCode.InvalidDnrRuleStructure, {
          params: { ruleId },
        });
      }
      result[key] = record[key];
    }
  }
  if (record.queryTransform !== undefined) {
    result.queryTransform = parseV5DnrQueryTransform(record.queryTransform, ruleId);
  }
  return result as unknown as DnrUrlTransform;
}

/**
 * 解析 v5 DNR `Redirect`（保留多选键供 `validateDnrRuleDraft` 报告精确互斥错误）。
 * @param value 待校验对象
 * @param ruleId 所属规则 ID
 * @returns 已通过结构守卫的 `DnrRedirect`
 */
function parseV5DnrRedirect(value: unknown, ruleId: string): DnrRedirect {
  /** 重定向对象。 */
  const record = requireRecord(value, {
    key: ConfigExportLabelKey.DnrRedirect,
    params: { ruleId },
  });
  /** 构造中的重定向对象。 */
  const result: Record<string, unknown> = {};
  for (const key of ['url', 'extensionPath', 'regexSubstitution'] as const) {
    if (record[key] !== undefined) {
      if (typeof record[key] !== 'string') {
        throw new ConfigExportError(ConfigExportErrorCode.InvalidDnrRuleStructure, {
          params: { ruleId },
        });
      }
      result[key] = record[key];
    }
  }
  if (record.transform !== undefined) {
    result.transform = parseV5DnrTransform(record.transform, ruleId);
  }
  return result as unknown as DnrRedirect;
}

/**
 * 解析 v5 DNR `RuleAction`。
 * @param value 待校验动作对象
 * @param ruleId 所属规则 ID
 * @returns 已通过结构守卫的 `DnrRuleAction`
 */
function parseV5DnrAction(value: unknown, ruleId: string): DnrRuleAction {
  /** 动作对象。 */
  const record = requireRecord(value, {
    key: ConfigExportLabelKey.DnrAction,
    params: { ruleId },
  });
  if (typeof record.type !== 'string') {
    throw new ConfigExportError(ConfigExportErrorCode.InvalidActionType, { params: { ruleId } });
  }
  if (!Object.values(DnrRuleActionType).includes(record.type as DnrRuleActionType)) {
    if (Object.values(RuleActionType).includes(record.type as RuleActionType)) {
      throw new ConfigExportError(ConfigExportErrorCode.ActionChannelMismatch, {
        params: { ruleId },
      });
    }
    throw new ConfigExportError(ConfigExportErrorCode.InvalidActionType, { params: { ruleId } });
  }
  /** 构造中的动作对象（保留多余键交由统一校验器报错）。 */
  const result: Record<string, unknown> = { type: record.type };
  if (record.redirect !== undefined) {
    result.redirect = parseV5DnrRedirect(record.redirect, ruleId);
  }
  if (record.requestHeaders !== undefined) {
    result.requestHeaders = parseV5DnrModifyHeaders(record.requestHeaders, ruleId);
  }
  if (record.responseHeaders !== undefined) {
    result.responseHeaders = parseV5DnrModifyHeaders(record.responseHeaders, ruleId);
  }
  for (const [key, entryValue] of Object.entries(record)) {
    if (
      entryValue !== undefined &&
      key !== 'type' &&
      key !== 'redirect' &&
      key !== 'requestHeaders' &&
      key !== 'responseHeaders'
    ) {
      result[key] = entryValue;
    }
  }
  return result as unknown as DnrRuleAction;
}

/**
 * 解析 v5 DNR 响应头条件数组（`HeaderInfo[]`）。
 * @param value 待校验数组
 * @param ruleId 所属规则 ID
 * @returns 已通过结构守卫的 `DnrHeaderInfo[]`
 */
function parseV5DnrHeaderInfoList(value: unknown, ruleId: string): DnrHeaderInfo[] {
  if (!Array.isArray(value)) {
    throw new ConfigExportError(ConfigExportErrorCode.InvalidDnrRuleStructure, {
      params: { ruleId },
    });
  }
  return value.map((item): DnrHeaderInfo => {
    /** 单条响应头条件对象。 */
    const record = requireRecord(item, {
      key: ConfigExportLabelKey.DnrResponseHeaderCondition,
      params: { ruleId },
    });
    if (typeof record.header !== 'string') {
      throw new ConfigExportError(ConfigExportErrorCode.InvalidDnrRuleStructure, {
        params: { ruleId },
      });
    }
    /** 构造中的响应头条件。 */
    const info: DnrHeaderInfo = { header: record.header };
    if (record.values !== undefined) {
      info.values = requireStringArray(record.values, ruleId);
    }
    if (record.excludedValues !== undefined) {
      info.excludedValues = requireStringArray(record.excludedValues, ruleId);
    }
    return info;
  });
}

/**
 * 解析 v5 DNR `RuleCondition` 全部 20 个原生字段。
 * @param value 待校验条件对象
 * @param ruleId 所属规则 ID
 * @returns 已通过结构守卫的 `DnrRuleCondition`
 */
function parseV5DnrCondition(value: unknown, ruleId: string): DnrRuleCondition {
  /** 条件对象。 */
  const record = requireRecord(value, {
    key: ConfigExportLabelKey.DnrCondition,
    params: { ruleId },
  });
  /** 构造中的条件对象。 */
  const condition: DnrRuleCondition = {};

  if (record.urlFilter !== undefined) {
    if (typeof record.urlFilter !== 'string') {
      throw new ConfigExportError(ConfigExportErrorCode.InvalidDnrRuleStructure, {
        params: { ruleId },
      });
    }
    condition.urlFilter = record.urlFilter;
  }
  if (record.regexFilter !== undefined) {
    if (typeof record.regexFilter !== 'string') {
      throw new ConfigExportError(ConfigExportErrorCode.InvalidDnrRuleStructure, {
        params: { ruleId },
      });
    }
    condition.regexFilter = record.regexFilter;
  }
  if (record.isUrlFilterCaseSensitive !== undefined) {
    if (typeof record.isUrlFilterCaseSensitive !== 'boolean') {
      throw new ConfigExportError(ConfigExportErrorCode.InvalidDnrRuleStructure, {
        params: { ruleId },
      });
    }
    condition.isUrlFilterCaseSensitive = record.isUrlFilterCaseSensitive;
  }

  for (const key of [
    'initiatorDomains',
    'excludedInitiatorDomains',
    'requestDomains',
    'excludedRequestDomains',
    'topDomains',
    'excludedTopDomains',
    'domains',
    'excludedDomains',
  ] as const) {
    if (record[key] !== undefined) {
      condition[key] = requireStringArray(record[key], ruleId);
    }
  }

  if (record.domainType !== undefined) {
    if (typeof record.domainType !== 'string') {
      throw new ConfigExportError(ConfigExportErrorCode.InvalidDnrRuleStructure, {
        params: { ruleId },
      });
    }
    condition.domainType = record.domainType as DnrDomainType;
  }

  if (record.resourceTypes !== undefined) {
    condition.resourceTypes = requireStringArray(record.resourceTypes, ruleId) as DnrResourceType[];
  }
  if (record.excludedResourceTypes !== undefined) {
    // 关键步骤：保留显式 `excludedResourceTypes: []`（匹配全 15 类含 main_frame）。
    condition.excludedResourceTypes = requireStringArray(
      record.excludedResourceTypes,
      ruleId,
    ) as DnrResourceType[];
  }
  if (record.requestMethods !== undefined) {
    condition.requestMethods = requireStringArray(
      record.requestMethods,
      ruleId,
    ) as DnrRequestMethod[];
  }
  if (record.excludedRequestMethods !== undefined) {
    condition.excludedRequestMethods = requireStringArray(
      record.excludedRequestMethods,
      ruleId,
    ) as DnrRequestMethod[];
  }

  for (const key of ['tabIds', 'excludedTabIds'] as const) {
    if (record[key] !== undefined) {
      if (!Array.isArray(record[key]) || record[key].some((id) => typeof id !== 'number')) {
        throw new ConfigExportError(ConfigExportErrorCode.InvalidDnrRuleStructure, {
          params: { ruleId },
        });
      }
      condition[key] = [...(record[key] as number[])];
    }
  }

  if (record.responseHeaders !== undefined) {
    condition.responseHeaders = parseV5DnrHeaderInfoList(record.responseHeaders, ruleId);
  }
  if (record.excludedResponseHeaders !== undefined) {
    condition.excludedResponseHeaders = parseV5DnrHeaderInfoList(
      record.excludedResponseHeaders,
      ruleId,
    );
  }

  return condition;
}

/**
 * 解析并校验一条 v5 `DnrRule`（禁止旧混合字段；未混用的 `domains`/`excludedDomains` 自动迁移并记 warning）。
 * @param record 规则原始对象
 * @param id 已校验唯一的业务规则 ID
 * @param name 规则名称
 * @param enabled 规则开关
 * @param warnings 迁移提醒累积数组
 * @returns 已校验并归一化的 v5 `DnrRule`
 */
function parseV5DnrRule(
  record: UnknownRecord,
  id: string,
  name: string,
  enabled: boolean,
  warnings: MigrationWarning[],
): DnrRule {
  if (LEGACY_DNR_MIXED_FIELDS.some((field) => record[field] !== undefined)) {
    throw new ConfigExportError(ConfigExportErrorCode.LegacyDnrFieldsNotAllowed, {
      params: { ruleId: id },
    });
  }
  /** 原始 `dnr` 原生规则对象。 */
  const dnrRecord = requireRecord(record.dnr, {
    key: ConfigExportLabelKey.DnrRule,
    params: { ruleId: id },
  });
  if (
    typeof dnrRecord.id !== 'number' ||
    (dnrRecord.priority !== undefined && typeof dnrRecord.priority !== 'number')
  ) {
    throw new ConfigExportError(ConfigExportErrorCode.InvalidDnrRuleStructure, {
      params: { ruleId: id },
    });
  }
  /** 解析后的原生动作。 */
  const action = parseV5DnrAction(dnrRecord.action, id);
  /** 解析后的原生条件。 */
  const rawCondition = parseV5DnrCondition(dnrRecord.condition, id);
  // 关键步骤：若仅使用了废弃的 domains/excludedDomains（未与新对混用），自动迁移并记录 warning；
  // 若新旧对混用则原样保留，交由 validateDnrRuleDraft 抛出 DnrDomainsConflict。
  /** 废弃域名自动迁移结果。 */
  const migratedDomains = migrateDeprecatedDnrDomains(rawCondition);
  if (migratedDomains.migrated) {
    warnings.push({
      code: MigrationWarningCode.DnrDeprecatedDomainsMigrated,
      ruleId: id,
    });
  }
  /** 构造中的原生 DNR 规则。 */
  const dnr: DnrNativeRule = {
    id: dnrRecord.id,
    ...(dnrRecord.priority !== undefined ? { priority: dnrRecord.priority } : {}),
    action,
    condition: migratedDomains.condition,
  };
  /** 仅做轻量 trim（保留非法空数组、`remove.value` 与空 `queryTransform`）的候选规则。 */
  const trimmed = trimDnrRuleFields({
    id,
    name,
    enabled,
    channel: RuleExecutionChannel.Dnr,
    dnr,
  });
  /** 统一 DNR 语义校验结果。 */
  const issue = validateDnrRuleDraft(trimmed);
  if (issue) {
    throw toConfigExportError(issue, id);
  }
  return normalizeDnrRuleDraft(trimmed);
}

/**
 * 校验历史 v2–v5 平铺页面补丁规则的语义约束（保持历史导入错误契约不变）。
 * @param rule 已清理空白的历史页面补丁规则
 * @returns 首个语义问题；合法时返回 `null`
 */
function validateLegacyPagePatchRule(rule: LegacyPagePatchRule): RuleValidationIssue | null {
  if (rule.actions.length === 0) {
    return { field: 'actions', code: RuleValidationCode.ActionsRequired };
  }
  /** 已出现的历史动作类型集合。 */
  const seenActionTypes = new Set<string>();
  for (const action of rule.actions) {
    if (!VALID_LEGACY_PAGE_PATCH_ACTION_TYPES.has(action.type)) {
      return { field: 'actions', code: RuleValidationCode.ActionChannelMismatch };
    }
    if (seenActionTypes.has(action.type)) {
      return { field: 'actions', code: RuleValidationCode.DuplicateActionType };
    }
    seenActionTypes.add(action.type);
  }
  /** 是否包含脚本注入动作。 */
  const hasInsertScript = seenActionTypes.has(RuleActionType.InsertScript);
  if (hasInsertScript && rule.actions.length > 1) {
    return { field: 'actions', code: RuleValidationCode.InsertScriptMustBeStandalone };
  }
  if (!rule.name.trim()) {
    return { field: 'name', code: RuleValidationCode.NameRequired };
  }
  /** 去除首尾空白后的匹配内容。 */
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
  if (hasInsertScript && rule.methods.length > 0 && !rule.methods.includes(HttpMethod.Get)) {
    return { field: 'methods', code: RuleValidationCode.InsertScriptMethodInvalid };
  }
  /** 是否存在开启请求体改写的动作。 */
  const modifiesRequestBody = rule.actions.some(
    (action) => action.type === RuleActionType.ModifyRequest && action.body !== undefined,
  );
  if (
    !(isAllUrlsRule(rule) && rule.methods.length === 0) &&
    hasBodylessMethod(rule.methods) &&
    modifiesRequestBody
  ) {
    return { field: 'methods', code: RuleValidationCode.BodyMethodsRequired };
  }
  if (rule.bodyMatch !== undefined) {
    if (hasInsertScript) {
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
  for (const action of rule.actions) {
    /** 历史动作错误锚点。 */
    const field = `action:${action.type}`;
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
      if (
        action.delayMs !== undefined &&
        (typeof action.delayMs !== 'number' || !Number.isFinite(action.delayMs) || action.delayMs < 0)
      ) {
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
      if (action.mode === MockResponseMode.Dynamic && !action.functionCode?.trim()) {
        return { field, code: RuleValidationCode.DynamicMockFunctionRequired };
      }
    }
    if (action.type === RuleActionType.Delay) {
      if (
        !Object.values(NetworkThrottlePreset).includes(action.throttlePreset) ||
        !Number.isFinite(action.latencyMs) ||
        action.latencyMs < 0 ||
        !Number.isFinite(action.downloadKbps) ||
        action.downloadKbps < 0 ||
        !Number.isFinite(action.uploadKbps) ||
        action.uploadKbps < 0
      ) {
        return { field, code: RuleValidationCode.DelayConfigInvalid };
      }
    }
    if (action.type === RuleActionType.ModifyRequest) {
      /** 请求头修改项列表。 */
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
        if (
          action.body.sourceMode === RequestBodySourceMode.Static &&
          !action.body.content.trim()
        ) {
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
 * 解析并校验一条历史 v2–v5 平铺 `PagePatchRule`（随后交由 `migrateRuleGroups` 升至 v6）。
 * @param record 规则原始对象
 * @param id 已校验唯一的业务规则 ID
 * @param name 规则名称
 * @param enabled 规则开关
 * @returns 已校验并清理空白的历史页面补丁规则
 */
function parseLegacyPagePatchRule(
  record: UnknownRecord,
  id: string,
  name: string,
  enabled: boolean,
): LegacyPagePatchRule {
  if (!Object.values(MatchType).includes(record.matchType as MatchType)) {
    throw new ConfigExportError(ConfigExportErrorCode.InvalidRuleBaseFields, { params: { id } });
  }
  if (
    !Array.isArray(record.methods) ||
    !record.methods.every((method) => Object.values(HttpMethod).includes(method as HttpMethod))
  ) {
    throw new ConfigExportError(ConfigExportErrorCode.InvalidRuleMethods, { params: { id } });
  }
  if (!Array.isArray(record.actions)) {
    throw new ConfigExportError(ConfigExportErrorCode.RuleActionsRequired, { params: { id } });
  }
  /** 匹配内容。 */
  const pattern = requireString(record.pattern, {
    key: ConfigExportLabelKey.RulePattern,
    params: { id },
  });
  /** 可选请求体匹配条件。 */
  const bodyMatch =
    record.bodyMatch === undefined ? undefined : parseBodyMatch(record.bodyMatch, id);
  /** 可选作用域条件。 */
  const scope = record.scope === undefined ? undefined : parseScope(record.scope, id);
  /** 清理空白并完成 `modify-request-body` 迁移的历史动作列表。 */
  const actions = record.actions.map((rawAction, actionIndex): LegacyPagePatchAction => {
    /** 已通过结构守卫的动作。 */
    const parsed = parseLegacyPagePatchAction(rawAction, id, actionIndex);
    if (parsed.type === RuleActionType.MockResponse && parsed.responseHeaders) {
      /** 清理空白键名后的响应头映射。 */
      const normalizedHeaders = normalizeRecordNames(parsed.responseHeaders);
      const { responseHeaders: _unused, ...rest } = parsed;
      return Object.keys(normalizedHeaders).length > 0
        ? { ...rest, responseHeaders: normalizedHeaders }
        : rest;
    }
    if (parsed.type === RuleActionType.ModifyRequest && parsed.headers) {
      /** 清理头名空白后的请求头修改项。 */
      const headers = parsed.headers.map((item) =>
        item.operation === HeaderOperation.Remove
          ? { operation: item.operation, header: item.header.trim() }
          : { operation: item.operation, header: item.header.trim(), value: item.value ?? '' },
      );
      return {
        type: parsed.type,
        ...(headers.length > 0 ? { headers } : {}),
        ...(parsed.body ? { body: parsed.body } : {}),
      };
    }
    return parsed;
  });
  /** 清理空白后的历史页面补丁规则。 */
  const normalized: LegacyPagePatchRule = {
    id,
    name: name.trim(),
    enabled,
    channel: RuleExecutionChannel.PagePatch,
    methods: record.methods as HttpMethod[],
    matchType: record.matchType as MatchType,
    pattern: pattern.trim(),
    ...(bodyMatch
      ? {
          bodyMatch:
            bodyMatch.type === BodyMatchType.GraphQlOperation
              ? { ...bodyMatch, value: bodyMatch.value.trim() }
              : bodyMatch,
        }
      : {}),
    ...(scope ? { scope } : {}),
    actions,
  };
  /** 历史页面补丁语义校验结果。 */
  const issue = validateLegacyPagePatchRule(normalized);
  if (issue) {
    throw toConfigExportError(issue, id);
  }
  return normalized;
}

/**
 * 将源对象中除已处理键外的全部已定义属性复制到目标对象，交由统一校验器报告多余字段错误。
 * @param source 原始输入对象
 * @param target 构造中的输出对象
 * @param handledKeys 已解析过的键名集合
 */
function copyUnexpectedDefinedKeys(
  source: UnknownRecord,
  target: UnknownRecord,
  handledKeys: ReadonlySet<string>,
): void {
  for (const [key, entryValue] of Object.entries(source)) {
    if (entryValue !== undefined && !handledKeys.has(key)) {
      target[key] = entryValue;
    }
  }
}

/**
 * 解析 v6 页面补丁请求改写中的请求头数组（保留 `remove.value` 与空数组供统一校验器拦截）。
 * @param value 待校验数组
 * @param ruleId 所属规则 ID
 * @returns 已通过结构守卫的请求头修改项列表
 */
function parseV6PageRequestHeaders(value: unknown, ruleId: string): RequestHeaderModification[] {
  if (!Array.isArray(value)) {
    throw new ConfigExportError(ConfigExportErrorCode.HeadersMustBeArray, { params: { ruleId } });
  }
  return value.map((item) => {
    /** 单条请求头修改对象。 */
    const record = requireRecord(item, { key: ConfigExportLabelKey.HeaderModification });
    if (
      typeof record.header !== 'string' ||
      !Object.values(HeaderOperation).includes(record.operation as HeaderOperation)
    ) {
      throw new ConfigExportError(ConfigExportErrorCode.InvalidHeaderTargetOrOperation, {
        params: { ruleId },
      });
    }
    if (record.value !== undefined && typeof record.value !== 'string') {
      throw new ConfigExportError(ConfigExportErrorCode.InvalidHeaderTargetOrOperation, {
        params: { ruleId },
      });
    }
    return {
      operation: record.operation as HeaderOperation,
      header: record.header,
      ...(record.value !== undefined ? { value: record.value } : {}),
    } as RequestHeaderModification;
  });
}

/**
 * 解析 v6 页面补丁单条动作（严格校验字段类型，保留跨变体多余键交由统一校验器拦截）。
 * @param value 待校验动作对象
 * @param ruleId 所属规则 ID
 * @param label 字段错误定位标签
 * @returns 已通过基础类型守卫的动作记录
 */
function parseV6PagePatchAction(
  value: unknown,
  ruleId: string,
  label: ConfigExportLabelDescriptor,
): UnknownRecord {
  /** 动作原始对象。 */
  const record = requireRecord(value, label);
  if (typeof record.type !== 'string') {
    throw new ConfigExportError(ConfigExportErrorCode.InvalidActionType, { params: { ruleId } });
  }
  if (
    Object.values(DnrRuleActionType).includes(record.type as DnrRuleActionType) ||
    LEGACY_DNR_ACTION_TYPES.has(record.type)
  ) {
    throw new ConfigExportError(ConfigExportErrorCode.ActionChannelMismatch, {
      params: { ruleId },
    });
  }
  if (!Object.values(RuleActionType).includes(record.type as RuleActionType)) {
    throw new ConfigExportError(ConfigExportErrorCode.InvalidActionType, { params: { ruleId } });
  }
  /** 输出副本（保留未知键用于严格判别校验）。 */
  const result: UnknownRecord = { type: record.type };
  switch (record.type as RuleActionType) {
    case RuleActionType.MockResponse: {
      if (
        !Object.values(MockResponseDelivery).includes(record.delivery as MockResponseDelivery)
      ) {
        throw new ConfigExportError(ConfigExportErrorCode.InvalidMockConfig, {
          params: { ruleId },
        });
      }
      result.delivery = record.delivery;
      if (record.responseHeaders !== undefined) {
        result.responseHeaders = parseStringRecord(record.responseHeaders, {
          key: ConfigExportLabelKey.MockResponseHeaders,
        });
      }
      if (record.mode !== undefined) {
        if (!Object.values(MockResponseMode).includes(record.mode as MockResponseMode)) {
          throw new ConfigExportError(ConfigExportErrorCode.InvalidMockConfig, {
            params: { ruleId },
          });
        }
        result.mode = record.mode;
      }
      if (record.statusCode !== undefined) {
        if (typeof record.statusCode !== 'number') {
          throw new ConfigExportError(ConfigExportErrorCode.InvalidMockConfig, {
            params: { ruleId },
          });
        }
        result.statusCode = record.statusCode;
      }
      if (record.statusText !== undefined) {
        if (typeof record.statusText !== 'string') {
          throw new ConfigExportError(ConfigExportErrorCode.InvalidMockConfig, {
            params: { ruleId },
          });
        }
        result.statusText = record.statusText;
      }
      if (record.bodyType !== undefined) {
        if (!Object.values(MockBodyType).includes(record.bodyType as MockBodyType)) {
          throw new ConfigExportError(ConfigExportErrorCode.InvalidMockConfig, {
            params: { ruleId },
          });
        }
        result.bodyType = record.bodyType;
      }
      if (record.body !== undefined) {
        if (typeof record.body !== 'string') {
          throw new ConfigExportError(ConfigExportErrorCode.InvalidMockConfig, {
            params: { ruleId },
          });
        }
        result.body = record.body;
      }
      if (record.functionCode !== undefined) {
        if (typeof record.functionCode !== 'string') {
          throw new ConfigExportError(ConfigExportErrorCode.InvalidMockConfig, {
            params: { ruleId },
          });
        }
        result.functionCode = record.functionCode;
      }
      if (record.passthrough !== undefined) {
        if (typeof record.passthrough !== 'boolean') {
          throw new ConfigExportError(ConfigExportErrorCode.InvalidMockPassthrough, {
            params: { ruleId },
          });
        }
        result.passthrough = record.passthrough;
      }
      if (record.sseSendMode !== undefined) {
        if (!Object.values(SseSendMode).includes(record.sseSendMode as SseSendMode)) {
          throw new ConfigExportError(ConfigExportErrorCode.InvalidMockConfig, {
            params: { ruleId },
          });
        }
        result.sseSendMode = record.sseSendMode;
      }
      if (record.sseEndBehavior !== undefined) {
        if (!Object.values(SseEndBehavior).includes(record.sseEndBehavior as SseEndBehavior)) {
          throw new ConfigExportError(ConfigExportErrorCode.InvalidMockConfig, {
            params: { ruleId },
          });
        }
        result.sseEndBehavior = record.sseEndBehavior;
      }
      if (record.sseEvents !== undefined) {
        result.sseEvents =
          record.delivery === MockResponseDelivery.Sse
            ? parseSseEvents(record.sseEvents, ruleId)
            : record.sseEvents;
      }
      copyUnexpectedDefinedKeys(
        record,
        result,
        new Set([
          'type',
          'delivery',
          'responseHeaders',
          'mode',
          'statusCode',
          'statusText',
          'bodyType',
          'body',
          'functionCode',
          'passthrough',
          'sseSendMode',
          'sseEndBehavior',
          'sseEvents',
        ]),
      );
      return result;
    }
    case RuleActionType.Delay: {
      if (
        !Object.values(NetworkThrottlePreset).includes(
          record.throttlePreset as NetworkThrottlePreset,
        )
      ) {
        throw new ConfigExportError(ConfigExportErrorCode.InvalidThrottlePreset, {
          params: { ruleId },
        });
      }
      result.throttlePreset = record.throttlePreset;
      if (record.throttlePreset === NetworkThrottlePreset.Custom) {
        result.latencyMs = requireNumber(record.latencyMs, {
          key: ConfigExportLabelKey.NetworkLatency,
        });
        result.downloadKbps = requireNumber(record.downloadKbps, {
          key: ConfigExportLabelKey.DownloadBandwidth,
        });
        result.uploadKbps = requireNumber(record.uploadKbps, {
          key: ConfigExportLabelKey.UploadBandwidth,
        });
        copyUnexpectedDefinedKeys(
          record,
          result,
          new Set(['type', 'throttlePreset', 'latencyMs', 'downloadKbps', 'uploadKbps']),
        );
      } else {
        copyUnexpectedDefinedKeys(record, result, new Set(['type', 'throttlePreset']));
      }
      return result;
    }
    case RuleActionType.ModifyRequest: {
      if (record.headers !== undefined) {
        result.headers = parseV6PageRequestHeaders(record.headers, ruleId);
      }
      if (record.body !== undefined) {
        /** 原始请求体改写对象。 */
        const bodyRecord = requireRecord(record.body, {
          key: ConfigExportLabelKey.RequestBody,
        });
        if (
          !Object.values(RequestBodySourceMode).includes(
            bodyRecord.sourceMode as RequestBodySourceMode,
          )
        ) {
          throw new ConfigExportError(ConfigExportErrorCode.InvalidRequestBodyConfig, {
            params: { ruleId },
          });
        }
        /** 构造中的请求体对象。 */
        const parsedBody: UnknownRecord = { sourceMode: bodyRecord.sourceMode };
        if (bodyRecord.sourceMode === RequestBodySourceMode.Static) {
          if (
            !Object.values(RequestBodyMode).includes(bodyRecord.mode as RequestBodyMode) ||
            typeof bodyRecord.content !== 'string'
          ) {
            throw new ConfigExportError(ConfigExportErrorCode.InvalidRequestBodyConfig, {
              params: { ruleId },
            });
          }
          parsedBody.mode = bodyRecord.mode;
          parsedBody.content = bodyRecord.content;
          copyUnexpectedDefinedKeys(bodyRecord, parsedBody, new Set(['sourceMode', 'mode', 'content']));
        } else {
          if (typeof bodyRecord.functionCode !== 'string') {
            throw new ConfigExportError(ConfigExportErrorCode.InvalidRequestBodyConfig, {
              params: { ruleId },
            });
          }
          parsedBody.functionCode = bodyRecord.functionCode;
          copyUnexpectedDefinedKeys(bodyRecord, parsedBody, new Set(['sourceMode', 'functionCode']));
        }
        result.body = parsedBody;
      }
      copyUnexpectedDefinedKeys(record, result, new Set(['type', 'headers', 'body']));
      return result;
    }
    case RuleActionType.InsertScript: {
      if (
        !Object.values(InsertScriptCodeType).includes(record.codeType as InsertScriptCodeType) ||
        !Object.values(InsertScriptTiming).includes(record.timing as InsertScriptTiming)
      ) {
        throw new ConfigExportError(ConfigExportErrorCode.InvalidInsertScriptConfig, {
          params: { ruleId },
        });
      }
      result.codeType = record.codeType;
      result.timing = record.timing;
      result.code = requireString(record.code, { key: ConfigExportLabelKey.InsertScriptCode });
      copyUnexpectedDefinedKeys(record, result, new Set(['type', 'codeType', 'timing', 'code']));
      return result;
    }
  }
}

/**
 * 解析并校验一条 v6 `PagePatchRule`（禁止旧平铺字段与跨变体多余键）。
 * @param record 规则原始对象
 * @param id 已校验唯一的业务规则 ID
 * @param name 规则名称
 * @param enabled 规则开关
 * @returns 已校验并归一化的 v6 `PagePatchRule`
 */
function parseV6PagePatchRule(
  record: UnknownRecord,
  id: string,
  name: string,
  enabled: boolean,
): PagePatchRule {
  if (LEGACY_PAGE_PATCH_FLAT_FIELDS.some((field) => record[field] !== undefined)) {
    throw new ConfigExportError(ConfigExportErrorCode.LegacyPagePatchFieldsNotAllowed, {
      params: { ruleId: id },
    });
  }
  /** 原始 `pagePatch` 配置对象。 */
  const pagePatchRecord = requireRecord(record.pagePatch, {
    key: ConfigExportLabelKey.PagePatchRule,
    params: { ruleId: id },
  });
  /** 页面补丁作用目标类型。 */
  const target = pagePatchRecord.target;
  if (target !== PagePatchTarget.Request && target !== PagePatchTarget.Document) {
    throw new ConfigExportError(ConfigExportErrorCode.InvalidPagePatchRuleStructure, {
      params: { ruleId: id },
    });
  }
  /** 原始匹配条件对象。 */
  const conditionRecord = requireRecord(pagePatchRecord.condition, {
    key: ConfigExportLabelKey.PagePatchCondition,
    params: { ruleId: id },
  });
  if (!Object.values(MatchType).includes(conditionRecord.matchType as MatchType)) {
    throw new ConfigExportError(ConfigExportErrorCode.InvalidPagePatchRuleStructure, {
      params: { ruleId: id },
    });
  }
  /** 匹配内容。 */
  const pattern = requireString(conditionRecord.pattern, {
    key: ConfigExportLabelKey.RulePattern,
    params: { id },
  });
  /** 可选作用域条件。 */
  const scope =
    conditionRecord.scope === undefined ? undefined : parseScope(conditionRecord.scope, id);
  /** 构造中的条件对象（保留未知键供统一校验器拦截）。 */
  const parsedCondition: UnknownRecord = {
    matchType: conditionRecord.matchType,
    pattern,
    ...(scope ? { scope } : {}),
  };
  if (target === PagePatchTarget.Request) {
    if (conditionRecord.methods !== undefined) {
      if (
        !Array.isArray(conditionRecord.methods) ||
        !conditionRecord.methods.every((method) =>
          Object.values(HttpMethod).includes(method as HttpMethod),
        )
      ) {
        throw new ConfigExportError(ConfigExportErrorCode.InvalidRuleMethods, { params: { id } });
      }
      parsedCondition.methods = [...conditionRecord.methods];
    }
    if (conditionRecord.bodyMatch !== undefined) {
      parsedCondition.bodyMatch = parseBodyMatch(conditionRecord.bodyMatch, id);
    }
    copyUnexpectedDefinedKeys(
      conditionRecord,
      parsedCondition,
      new Set(['matchType', 'pattern', 'methods', 'bodyMatch', 'scope']),
    );
    if (!Array.isArray(pagePatchRecord.actions)) {
      throw new ConfigExportError(ConfigExportErrorCode.RuleActionsRequired, { params: { id } });
    }
    /** 构造中的请求级 `pagePatch` 对象。 */
    const parsedPagePatch: UnknownRecord = {
      target,
      condition: parsedCondition,
      actions: pagePatchRecord.actions.map((item, actionIndex) =>
        parseV6PagePatchAction(item, id, {
          key: ConfigExportLabelKey.NthActionInRule,
          params: { ruleId: id, n: actionIndex + 1 },
        }),
      ),
    };
    copyUnexpectedDefinedKeys(
      pagePatchRecord,
      parsedPagePatch,
      new Set(['target', 'condition', 'actions']),
    );
    /** 轻量清理后的候选规则（保留空数组、`remove.value` 与多余键）。 */
    const trimmed = trimRuleFields({
      id,
      name,
      enabled,
      channel: RuleExecutionChannel.PagePatch,
      pagePatch: parsedPagePatch,
    } as unknown as PagePatchRule);
    /** 统一语义校验结果。 */
    const issue = validatePagePatchRuleDraft(trimmed);
    if (issue) {
      throw toConfigExportError(issue, id);
    }
    return normalizeRuleDraft(trimmed);
  }

  copyUnexpectedDefinedKeys(
    conditionRecord,
    parsedCondition,
    new Set(['matchType', 'pattern', 'scope']),
  );
  /** 构造中的文档级 `pagePatch` 对象。 */
  const parsedPagePatch: UnknownRecord = {
    target,
    condition: parsedCondition,
    action: parseV6PagePatchAction(pagePatchRecord.action, id, {
      key: ConfigExportLabelKey.PagePatchAction,
      params: { ruleId: id },
    }),
  };
  copyUnexpectedDefinedKeys(
    pagePatchRecord,
    parsedPagePatch,
    new Set(['target', 'condition', 'action']),
  );
  /** 轻量清理后的候选文档注入规则。 */
  const trimmed = trimRuleFields({
    id,
    name,
    enabled,
    channel: RuleExecutionChannel.PagePatch,
    pagePatch: parsedPagePatch,
  } as unknown as PagePatchRule);
  /** 统一语义校验结果。 */
  const issue = validatePagePatchRuleDraft(trimmed);
  if (issue) {
    throw toConfigExportError(issue, id);
  }
  return normalizeRuleDraft(trimmed);
}

/**
 * 解析并校验一条历史 v2–v4 平铺 DNR 规则（随后交由 `migrateRuleGroups` 升至 v5）。
 * @param record 规则原始对象
 * @param id 已校验唯一的业务规则 ID
 * @param name 规则名称
 * @param enabled 规则开关
 * @returns 已通过历史校验的平铺 DNR 规则
 */
function parseLegacyDnrRule(
  record: UnknownRecord,
  id: string,
  name: string,
  enabled: boolean,
): LegacyDnrRule {
  if (!Object.values(MatchType).includes(record.matchType as MatchType)) {
    throw new ConfigExportError(ConfigExportErrorCode.InvalidRuleBaseFields, { params: { id } });
  }
  if (
    !Array.isArray(record.methods) ||
    !record.methods.every((method) => Object.values(HttpMethod).includes(method as HttpMethod))
  ) {
    throw new ConfigExportError(ConfigExportErrorCode.InvalidRuleMethods, { params: { id } });
  }
  if (!Array.isArray(record.actions)) {
    throw new ConfigExportError(ConfigExportErrorCode.RuleActionsRequired, { params: { id } });
  }
  /** 匹配内容。 */
  const pattern = requireString(record.pattern, {
    key: ConfigExportLabelKey.RulePattern,
    params: { id },
  });
  /** 可选请求体匹配条件（DNR 携带会在语义校验中拦截）。 */
  const bodyMatch =
    record.bodyMatch === undefined ? undefined : parseBodyMatch(record.bodyMatch, id);
  /** 可选作用域条件。 */
  const scope = record.scope === undefined ? undefined : parseScope(record.scope, id);
  /** 清理动作空白后的历史 DNR 动作列表。 */
  const actions = record.actions.map((rawAction, actionIndex): LegacyDnrAction => {
    /** 已通过结构守卫的动作。 */
    const parsed = parseLegacyDnrAction(rawAction, id, actionIndex);
    if (parsed.type === LegacyDnrActionType.Redirect) {
      return { ...parsed, redirectUrl: parsed.redirectUrl.trim() };
    }
    if (parsed.type === LegacyDnrActionType.InjectParams) {
      return { ...parsed, params: normalizeRecordNames(parsed.params) };
    }
    if (parsed.type === LegacyDnrActionType.ModifyHeaders) {
      return {
        ...parsed,
        headers: parsed.headers.map((item) =>
          item.operation === HeaderOperation.Remove
            ? { target: item.target, operation: item.operation, header: item.header.trim() }
            : {
                target: item.target,
                operation: item.operation,
                header: item.header.trim(),
                value: item.value ?? '',
              },
        ),
      };
    }
    return parsed;
  });
  /** 清理空白后的历史 DNR 规则。 */
  const legacyRule: LegacyDnrRule = {
    id,
    name: name.trim(),
    enabled,
    channel: RuleExecutionChannel.Dnr,
    methods: record.methods as HttpMethod[],
    matchType: record.matchType as MatchType,
    pattern: pattern.trim(),
    ...(bodyMatch ? { bodyMatch } : {}),
    ...(scope ? { scope } : {}),
    actions,
  };
  /** 历史语义校验问题。 */
  const issue = validateLegacyDnrRule(legacyRule);
  if (issue) {
    throw toConfigExportError(issue, id);
  }
  return legacyRule;
}

/**
 * 按文件 `schemaVersion` 校验单条规则。
 * @param value 待校验规则
 * @param groupId 所属分组 ID
 * @param index 规则下标
 * @param ruleIds 已使用业务规则 ID 集合
 * @param schemaVersion 配置文件声明的版本号
 * @param warnings 迁移提醒累积数组
 * @returns 已校验规则（v2–v4 的 DNR 规则暂以 `LegacyDnrRule` 返回，后续统一迁移）
 */
function parseRule(
  value: unknown,
  groupId: string,
  index: number,
  ruleIds: Set<string>,
  schemaVersion: number,
  warnings: MigrationWarning[],
): Rule | LegacyDnrRule | LegacyPagePatchRule {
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
  if (typeof rule.enabled !== 'boolean') {
    throw new ConfigExportError(ConfigExportErrorCode.InvalidRuleBaseFields, { params: { id } });
  }
  if (!Object.values(RuleExecutionChannel).includes(rule.channel as RuleExecutionChannel)) {
    throw new ConfigExportError(ConfigExportErrorCode.InvalidRuleChannel, { params: { id } });
  }
  /** 规则名称。 */
  const name = requireString(rule.name, {
    key: ConfigExportLabelKey.RuleName,
    params: { id },
  });
  if (rule.channel === RuleExecutionChannel.PagePatch) {
    return schemaVersion >= CONFIG_EXPORT_SCHEMA_VERSION
      ? parseV6PagePatchRule(rule, id, name, rule.enabled)
      : parseLegacyPagePatchRule(rule, id, name, rule.enabled);
  }
  return schemaVersion >= DNR_NATIVE_SCHEMA_VERSION
    ? parseV5DnrRule(rule, id, name, rule.enabled, warnings)
    : parseLegacyDnrRule(rule, id, name, rule.enabled);
}

/**
 * 校验规则分组。
 * @param value 待校验的分组
 * @param index 分组下标
 * @param groupIds 已使用分组 ID 集合
 * @param ruleIds 已使用业务规则 ID 集合
 * @param schemaVersion 配置文件声明的版本号
 * @param warnings 迁移提醒累积数组
 * @returns 已校验分组
 */
function parseRuleGroup(
  value: unknown,
  index: number,
  groupIds: Set<string>,
  ruleIds: Set<string>,
  schemaVersion: number,
  warnings: MigrationWarning[],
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
    rules: group.rules.map(
      (rule, ruleIndex) =>
        parseRule(rule, id, ruleIndex, ruleIds, schemaVersion, warnings) as Rule,
    ),
  };
}

/**
 * 解析并校验配置文件，返回升级至最新 `schemaVersion`（v5）的配置对象与非阻塞迁移提醒列表。
 *
 * - 支持 `schemaVersion` `2`、`3`、`4`、`5`；
 * - v2–v4 的 DNR 规则经统一 `migrateRuleGroups` 确定性迁移为 v5 `DnrRule` 并返回 `warnings`；
 * - v5 的 DNR 规则强制使用 `dnr: DnrNativeRule`（禁止旧混合字段），自动迁移未混用的 `domains`/`excludedDomains`
 *   并检查同规则集 `dnr.id` 唯一性（跨 `dynamic`/`session` 同号保持兼容）。
 * @param content 配置文件的 JSON 原文
 * @returns 包含最新配置与迁移提醒的解析结果
 */
export function parseConfigurationExportWithReport(
  content: string,
): ConfigurationExportParseResult {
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
  /** 已使用的业务规则 ID 集合。 */
  const ruleIds = new Set<string>();
  /** 解析与迁移过程中累计的非阻塞提醒。 */
  const warnings: MigrationWarning[] = [];

  // 关键步骤 1：按声明版本逐组解析并校验规则
  /** 初步解析后的分组列表。 */
  const parsedGroups = document.groups.map((group, index) =>
    parseRuleGroup(group, index, groupIds, ruleIds, schemaVersion, warnings),
  );

  // 关键步骤 2：v5+ 检查同池 dnr.id 唯一性；旧版本（v2–v5）统一迁移为 v6 结构
  /** 最终输出的 v6 规则分组列表。 */
  let groups = parsedGroups;
  if (schemaVersion >= DNR_NATIVE_SCHEMA_VERSION) {
    /** 同规则集 `dnr.id` 唯一性检查结果。 */
    const uniqueness = validateDnrRuleIdUniqueness(groups, undefined, { mode: 'per-target' });
    /** 首个同池冲突。 */
    const firstConflict = uniqueness.conflicts[0];
    if (firstConflict) {
      throw new ConfigExportError(ConfigExportErrorCode.DuplicateDnrRuleId, {
        params: { id: firstConflict.dnrId },
      });
    }
  }
  if (schemaVersion < CONFIG_EXPORT_SCHEMA_VERSION) {
    /** 历史分组迁移结果。 */
    const migration = migrateRuleGroups(parsedGroups);
    groups = migration.groups;
    warnings.push(...migration.warnings);
  }

  return {
    configuration: {
      schemaVersion: CONFIG_EXPORT_SCHEMA_VERSION,
      exportedAt: document.exportedAt,
      enabled: document.enabled,
      groups,
    },
    warnings,
  };
}

/**
 * 解析并校验配置文件，返回升级至最新 `schemaVersion` 的配置对象（保留历史兼容签名）。
 * @param content 配置文件的 JSON 原文
 * @returns 可安全写入 storage 的配置数据
 */
export function parseConfigurationExport(content: string): ConfigurationExport {
  return parseConfigurationExportWithReport(content).configuration;
}
