import type {
  BodyMatcher,
  DelayAction,
  DnrModifyHeaderInfo,
  DnrQueryKeyValue,
  DnrRule,
  DnrRuleAction,
  DnrRuleCondition,
  MigrationWarning,
  MockResponseAction,
  ModifyRequestAction,
  PagePatchRequestAction,
  PagePatchRule,
  RequestBodyModification,
  RequestHeaderModification,
  Rule,
  RuleGroup,
  RuleScope,
  ScopeTarget,
  SseEvent,
} from '@req-freedom/shared';
import {
  ALL_URLS_PATTERN,
  BodyMatchType,
  DEFAULT_MOCK_BODY_TYPE,
  DEFAULT_MOCK_STATUS,
  DEFAULT_REQUEST_BODY_SOURCE_MODE,
  DNR_MAX_INT32,
  DNR_MIN_RULE_ID,
  DNR_RULE_ID_OFFSET,
  DNR_TAB_ID_NONE,
  DnrRequestMethod,
  DnrRuleActionType,
  HeaderOperation,
  HttpMethod,
  InsertScriptCodeType,
  InsertScriptTiming,
  LEGACY_MODIFY_REQUEST_BODY_ACTION_TYPE,
  MAX_RULE_ID_LENGTH,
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
  SseEndBehavior,
  SseSendMode,
  isAsciiString,
  isPlainRecord,
  parseSseEvent,
} from '@req-freedom/shared';
import { findNextAvailableDnrRuleId } from './dnr/normalize';
import {
  isLegacyDnrRuleRecord,
  LegacyDnrActionType,
  LegacyHeaderTarget,
} from './legacy-dnr';
import { isLegacyPagePatchRuleRecord, type LegacyPageRequestBodyModification } from './legacy-page-patch';
import { getNetworkThrottleSettings } from './network';
import { hasDynamicVariablePlaceholder } from './variables';

/** 规则分组迁移结果。 */
interface RuleGroupsMigrationResult {
  /** 迁移后的最新规则分组列表。 */
  groups: RuleGroup[];
  /** 是否实际发生了旧数据迁移。 */
  migrated: boolean;
  /** 迁移过程中产生的非阻塞提醒（如多动作拆分、`window`/`tab-group` 停用、动态变量保留字面量等）。 */
  warnings: MigrationWarning[];
}

/** 合法历史大写 HTTP 方法集合。 */
const VALID_LEGACY_HTTP_METHODS = new Set<string>(Object.values(HttpMethod));

/** 合法 Header 操作集合。 */
const VALID_HEADER_OPERATIONS = new Set<string>(Object.values(HeaderOperation));

/**
 * 判断原始动作对象是否为历史版本的 `modify-request-body` 动作。
 * @param record 原始动作对象
 * @returns 属于历史请求体改写动作时返回 true
 */
export function isLegacyModifyRequestBodyAction(record: Record<string, unknown>): boolean {
  return record.type === LEGACY_MODIFY_REQUEST_BODY_ACTION_TYPE;
}

/**
 * 将历史请求体改写配置封装为统一的 `modify-request` 动作，供旧版配置解析共用。
 * @param body 已校验的历史请求体改写配置
 * @returns 迁移后的历史请求改写动作
 */
export function createMigratedModifyRequestAction(body: LegacyPageRequestBodyModification): {
  /** 动作类型。 */
  type: RuleActionType.ModifyRequest;
  /** 请求体改写配置。 */
  body: LegacyPageRequestBodyModification;
} {
  return {
    type: RuleActionType.ModifyRequest,
    body,
  };
}

/**
 * 若 `condition` 仅使用已废弃的 `{domains, excludedDomains}` 且未与新对混用，
 * 自动迁移为 `{initiatorDomains, excludedInitiatorDomains}`。
 * @param condition 原始 DNR 条件对象
 * @returns 迁移后的条件副本与是否发生迁移的标记
 */
export function migrateDeprecatedDnrDomains(condition: DnrRuleCondition): {
  /** 迁移后的条件对象。 */
  condition: DnrRuleCondition;
  /** 是否实际执行了废弃域名字段迁移。 */
  migrated: boolean;
} {
  /** 是否包含旧域名对。 */
  const hasLegacy = condition.domains !== undefined || condition.excludedDomains !== undefined;
  /** 是否包含新发起方域名对。 */
  const hasNew =
    condition.initiatorDomains !== undefined || condition.excludedInitiatorDomains !== undefined;
  if (!hasLegacy || hasNew) {
    return { condition, migrated: false };
  }
  /** 去掉旧域名键后的条件副本。 */
  const next: DnrRuleCondition = { ...condition };
  if (condition.domains !== undefined) {
    next.initiatorDomains = [...condition.domains];
    delete next.domains;
  }
  if (condition.excludedDomains !== undefined) {
    next.excludedInitiatorDomains = [...condition.excludedDomains];
    delete next.excludedDomains;
  }
  return { condition: next, migrated: true };
}

/**
 * 将历史版本页面补丁中的 `modify-request-body` 动作迁移为统一的 `modify-request` 动作。
 * @param rawAction 存储或旧版配置中的原始动作对象
 * @returns 迁移后的动作与迁移标记
 */
/**
 * 将未知非负数值收敛为有限非负数，非法值回退为 `0`。
 * @param value 原始字段值
 * @returns 非负有限数
 */
function toSafeNonNegativeNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;
}

/**
 * 清理历史响应头键值表，仅保留非空头名与字符串值。
 * @param rawHeaders 原始响应头字段
 * @returns 非空响应头映射；无有效项时返回 `undefined`
 */
function convertLegacyResponseHeaders(rawHeaders: unknown): Record<string, string> | undefined {
  if (!isPlainRecord(rawHeaders)) {
    return undefined;
  }
  /** 过滤后的响应头键值对列表。 */
  const entries = Object.entries(rawHeaders)
    .filter(([name, value]) => name.trim() !== '' && typeof value === 'string')
    .map(([name, value]) => [name.trim(), value as string] as const);
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

/**
 * 将历史请求体改写对象收紧为 v6 按 `sourceMode` 判别的 `RequestBodyModification`。
 * @param record 原始请求体改写对象
 * @returns 判别联合形态的请求体改写配置
 */
function convertLegacyRequestBody(record: Record<string, unknown>): RequestBodyModification {
  /** 请求体内容来源，异常值回退到默认来源。 */
  const sourceMode = Object.values(RequestBodySourceMode).includes(
    record.sourceMode as RequestBodySourceMode,
  )
    ? (record.sourceMode as RequestBodySourceMode)
    : DEFAULT_REQUEST_BODY_SOURCE_MODE;
  if (sourceMode === RequestBodySourceMode.Dynamic) {
    return {
      sourceMode: RequestBodySourceMode.Dynamic,
      functionCode: typeof record.functionCode === 'string' ? record.functionCode : '',
    };
  }
  /** 静态改写模式，异常值回退到整体替换。 */
  const mode = Object.values(RequestBodyMode).includes(record.mode as RequestBodyMode)
    ? (record.mode as RequestBodyMode)
    : RequestBodyMode.Replace;
  return {
    sourceMode: RequestBodySourceMode.Static,
    mode,
    content: typeof record.content === 'string' ? record.content : '',
  };
}

/**
 * 将历史宽接口 `mock-response` 动作收紧为 v6 五态判别联合，并提取需并入 `delay` 的正延迟。
 * @param record 原始 Mock 动作记录
 * @returns 转换后的 v6 Mock 动作与可选正数 `legacyDelayMs`
 */
function convertLegacyMockAction(record: Record<string, unknown>): {
  /** 收紧后的 v6 Mock 动作。 */
  action: MockResponseAction;
  /** 需迁移到同规则 `delay` 动作的正延迟毫秒数。 */
  legacyDelayMs?: number;
} {
  /** 清理后的附加响应头。 */
  const responseHeaders = convertLegacyResponseHeaders(record.responseHeaders);
  /** 历史正数延迟（0 视为无延迟，直接丢弃）。 */
  const legacyDelayMs =
    typeof record.delayMs === 'number' && Number.isFinite(record.delayMs) && record.delayMs > 0
      ? record.delayMs
      : undefined;

  if (record.delivery === MockResponseDelivery.Sse) {
    /** 已净化的 SSE 事件列表。 */
    const parsedEvents: SseEvent[] = Array.isArray(record.sseEvents)
      ? record.sseEvents
          .map((item) => parseSseEvent(item))
          .filter((item): item is SseEvent => item !== undefined)
      : [];
    /** 缺少显式事件列表时沿用历史兜底，把 `body` 包装为单条事件。 */
    const sseEvents: SseEvent[] =
      parsedEvents.length > 0
        ? parsedEvents
        : [{ data: typeof record.body === 'string' ? record.body : '' }];
    /** 归一化后的结束行为。 */
    const rawEndBehavior = Object.values(SseEndBehavior).includes(
      record.sseEndBehavior as SseEndBehavior,
    )
      ? (record.sseEndBehavior as SseEndBehavior)
      : SseEndBehavior.Close;
    if (record.sseSendMode === SseSendMode.Manual) {
      return {
        action: {
          type: RuleActionType.MockResponse,
          delivery: MockResponseDelivery.Sse,
          sseSendMode: SseSendMode.Manual,
          sseEvents,
          sseEndBehavior:
            rawEndBehavior === SseEndBehavior.KeepOpen
              ? SseEndBehavior.KeepOpen
              : SseEndBehavior.Close,
          ...(responseHeaders ? { responseHeaders } : {}),
        },
        legacyDelayMs,
      };
    }
    return {
      action: {
        type: RuleActionType.MockResponse,
        delivery: MockResponseDelivery.Sse,
        sseSendMode: SseSendMode.Auto,
        sseEvents,
        sseEndBehavior: rawEndBehavior,
        ...(responseHeaders ? { responseHeaders } : {}),
      },
      legacyDelayMs,
    };
  }

  /** 响应状态码（异常值回退 200）。 */
  const statusCode =
    typeof record.statusCode === 'number' && Number.isFinite(record.statusCode)
      ? record.statusCode
      : DEFAULT_MOCK_STATUS;
  /** 非空状态说明（仅短路模式保留）。 */
  const statusText =
    typeof record.statusText === 'string' && record.statusText.length > 0
      ? record.statusText
      : undefined;

  if (record.mode === MockResponseMode.Dynamic) {
    /** 动态函数代码。 */
    const functionCode = typeof record.functionCode === 'string' ? record.functionCode : '';
    if (record.passthrough === true) {
      return {
        action: {
          type: RuleActionType.MockResponse,
          delivery: MockResponseDelivery.Buffered,
          mode: MockResponseMode.Dynamic,
          passthrough: true,
          functionCode,
          ...(responseHeaders ? { responseHeaders } : {}),
        },
        legacyDelayMs,
      };
    }
    return {
      action: {
        type: RuleActionType.MockResponse,
        delivery: MockResponseDelivery.Buffered,
        mode: MockResponseMode.Dynamic,
        statusCode,
        ...(statusText !== undefined ? { statusText } : {}),
        functionCode,
        ...(responseHeaders ? { responseHeaders } : {}),
      },
      legacyDelayMs,
    };
  }

  /** 静态响应体内容类型（缺失或异常时回退 JSON）。 */
  const bodyType = Object.values(MockBodyType).includes(record.bodyType as MockBodyType)
    ? (record.bodyType as MockBodyType)
    : DEFAULT_MOCK_BODY_TYPE;
  return {
    action: {
      type: RuleActionType.MockResponse,
      delivery: MockResponseDelivery.Buffered,
      mode: MockResponseMode.Static,
      statusCode,
      ...(statusText !== undefined ? { statusText } : {}),
      bodyType,
      body: typeof record.body === 'string' ? record.body : '',
      ...(responseHeaders ? { responseHeaders } : {}),
    },
    legacyDelayMs,
  };
}

/**
 * 将历史 `delay` 动作收紧为 v6 预设/自定义判别联合。
 * @param record 原始限速动作记录
 * @returns 转换后的 v6 限速动作
 */
function convertLegacyDelayAction(record: Record<string, unknown>): DelayAction {
  if (
    record.throttlePreset === NetworkThrottlePreset.Fast3G ||
    record.throttlePreset === NetworkThrottlePreset.Slow3G
  ) {
    return {
      type: RuleActionType.Delay,
      throttlePreset: record.throttlePreset,
    };
  }
  return {
    type: RuleActionType.Delay,
    throttlePreset: NetworkThrottlePreset.Custom,
    latencyMs: toSafeNonNegativeNumber(record.latencyMs),
    downloadKbps: toSafeNonNegativeNumber(record.downloadKbps),
    uploadKbps: toSafeNonNegativeNumber(record.uploadKbps),
  };
}

/**
 * 将历史 `modify-request` 动作收紧为 v6 判别联合。
 * @param record 原始请求改写动作记录
 * @returns 转换后的 v6 请求改写动作
 */
function convertLegacyModifyRequestAction(record: Record<string, unknown>): ModifyRequestAction {
  /** 归一化后的请求头修改项列表。 */
  const headers: RequestHeaderModification[] = Array.isArray(record.headers)
    ? record.headers
        .filter(
          (item): item is Record<string, unknown> =>
            isPlainRecord(item) &&
            typeof item.header === 'string' &&
            typeof item.operation === 'string' &&
            VALID_HEADER_OPERATIONS.has(item.operation),
        )
        .map((item): RequestHeaderModification => {
          /** 去除首尾空白后的请求头名。 */
          const header = (item.header as string).trim();
          /** 操作类型。 */
          const operation = item.operation as HeaderOperation;
          return operation === HeaderOperation.Remove
            ? { operation, header }
            : {
                operation,
                header,
                value: typeof item.value === 'string' ? item.value : '',
              };
        })
    : [];
  /** 转换后的请求体改写配置。 */
  const body = isPlainRecord(record.body) ? convertLegacyRequestBody(record.body) : undefined;
  return {
    type: RuleActionType.ModifyRequest,
    ...(headers.length > 0 ? { headers } : {}),
    ...(body ? { body } : {}),
  };
}

/**
 * 提取并归一化历史页面补丁规则上的作用域条件（`AllTabs` 或缺失时返回 `undefined`）。
 * @param rawScope 原始作用域字段
 * @returns 归一化后的作用域条件或 `undefined`
 */
function convertLegacyPageScope(rawScope: unknown): RuleScope | undefined {
  if (!isPlainRecord(rawScope)) {
    return undefined;
  }
  if (
    rawScope.type !== RuleScopeType.Tab &&
    rawScope.type !== RuleScopeType.Window &&
    rawScope.type !== RuleScopeType.TabGroup
  ) {
    return undefined;
  }
  if (!Array.isArray(rawScope.targets)) {
    return undefined;
  }
  /** 过滤后的合法作用域目标列表。 */
  const targets: ScopeTarget[] = rawScope.targets
    .filter(
      (target): target is Record<string, unknown> =>
        isPlainRecord(target) && typeof target.id === 'number' && Number.isInteger(target.id),
    )
    .map((target) => ({
      id: target.id as number,
      label: typeof target.label === 'string' ? target.label : String(target.id),
    }));
  return targets.length > 0 ? { type: rawScope.type, targets } : undefined;
}

/**
 * 提取并归一化历史页面补丁规则上的请求体匹配条件。
 * @param rawBodyMatch 原始请求体匹配字段
 * @returns 归一化后的请求体匹配条件或 `undefined`
 */
function convertLegacyBodyMatch(rawBodyMatch: unknown): BodyMatcher | undefined {
  if (!isPlainRecord(rawBodyMatch) || typeof rawBodyMatch.value !== 'string') {
    return undefined;
  }
  if (
    rawBodyMatch.type !== BodyMatchType.Contains &&
    rawBodyMatch.type !== BodyMatchType.Regex &&
    rawBodyMatch.type !== BodyMatchType.GraphQlOperation
  ) {
    return undefined;
  }
  return {
    type: rawBodyMatch.type,
    value:
      rawBodyMatch.type === BodyMatchType.GraphQlOperation
        ? rawBodyMatch.value.trim()
        : rawBodyMatch.value,
  };
}

/**
 * 将单条历史 v2–v5 平铺页面补丁规则迁移为 v6 `PagePatchRule`（按 `target` 区分请求补丁与文档注入）。
 * @param record 历史页面补丁规则原始记录
 * @param warnings 迁移提醒累积数组
 * @returns 迁移后的 v6 `PagePatchRule`
 */
function migrateLegacyPagePatchRule(
  record: Record<string, unknown>,
  warnings: MigrationWarning[],
): PagePatchRule {
  /** 业务规则 ID。 */
  const id = typeof record.id === 'string' && record.id.trim() ? record.id.trim() : 'page-patch-rule';
  /** 规则名称。 */
  const name = typeof record.name === 'string' ? record.name.trim() : '';
  /** 规则启停状态。 */
  const enabled = typeof record.enabled === 'boolean' ? record.enabled : false;
  /** URL 匹配方式，异常值回退 `Contains`。 */
  const matchType = Object.values(MatchType).includes(record.matchType as MatchType)
    ? (record.matchType as MatchType)
    : MatchType.Contains;
  /** 去除首尾空白后的 URL 匹配模式。 */
  const pattern = typeof record.pattern === 'string' ? record.pattern.trim() : '';
  /** 去重后的合法大写 HTTP 方法列表。 */
  const methods = Array.isArray(record.methods)
    ? [
        ...new Set(
          record.methods.filter(
            (method): method is HttpMethod =>
              typeof method === 'string' && VALID_LEGACY_HTTP_METHODS.has(method),
          ),
        ),
      ]
    : [];
  /** 归一化后的作用域条件。 */
  const scope = convertLegacyPageScope(record.scope);
  /** 原始动作列表。 */
  const rawActions = Array.isArray(record.actions) ? record.actions : [];
  /** 历史动作中的脚本注入记录（若存在则迁移为 `target: 'document'`）。 */
  const rawInsertScript = rawActions.find(
    (item): item is Record<string, unknown> =>
      isPlainRecord(item) && item.type === RuleActionType.InsertScript,
  );

  if (rawInsertScript) {
    /** 历史脚本注入若显式排除了 GET，迁移后按 fail-closed 停用。 */
    const excludesGet = methods.length > 0 && !methods.includes(HttpMethod.Get);
    /** 注入代码类型，异常值回退 JS。 */
    const codeType = Object.values(InsertScriptCodeType).includes(
      rawInsertScript.codeType as InsertScriptCodeType,
    )
      ? (rawInsertScript.codeType as InsertScriptCodeType)
      : InsertScriptCodeType.JavaScript;
    /** 注入时机，异常值回退 `document_end`。 */
    const timing = Object.values(InsertScriptTiming).includes(
      rawInsertScript.timing as InsertScriptTiming,
    )
      ? (rawInsertScript.timing as InsertScriptTiming)
      : InsertScriptTiming.DocumentEnd;
    return {
      id,
      name,
      enabled: excludesGet ? false : enabled,
      channel: RuleExecutionChannel.PagePatch,
      pagePatch: {
        target: PagePatchTarget.Document,
        condition: {
          matchType,
          pattern,
          ...(scope ? { scope } : {}),
        },
        action: {
          type: RuleActionType.InsertScript,
          codeType,
          timing,
          code: typeof rawInsertScript.code === 'string' ? rawInsertScript.code : '',
        },
      },
    };
  }

  /** 归一化后的请求体匹配条件。 */
  const bodyMatch = convertLegacyBodyMatch(record.bodyMatch);
  /** 转换后的请求级动作列表。 */
  const actions: PagePatchRequestAction[] = [];
  /** 从旧版 `mock-response.delayMs` 提取出的正延迟毫秒数。 */
  let legacyMockDelayMs: number | undefined;

  for (const rawAction of rawActions) {
    if (!isPlainRecord(rawAction)) {
      continue;
    }
    if (isLegacyModifyRequestBodyAction(rawAction)) {
      actions.push({
        type: RuleActionType.ModifyRequest,
        body: convertLegacyRequestBody(rawAction),
      });
      continue;
    }
    switch (rawAction.type) {
      case RuleActionType.MockResponse: {
        /** 收紧后的 Mock 动作及历史附加延迟。 */
        const converted = convertLegacyMockAction(rawAction);
        actions.push(converted.action);
        if (converted.legacyDelayMs !== undefined && legacyMockDelayMs === undefined) {
          legacyMockDelayMs = converted.legacyDelayMs;
        }
        break;
      }
      case RuleActionType.Delay:
        actions.push(convertLegacyDelayAction(rawAction));
        break;
      case RuleActionType.ModifyRequest:
        actions.push(convertLegacyModifyRequestAction(rawAction));
        break;
      default:
        break;
    }
  }

  // 关键步骤：v6 移除 MockResponseAction.delayMs；将历史正延迟累加合并进同规则的 delay 动作以保持总等待时长一致。
  if (legacyMockDelayMs !== undefined) {
    /** 规则中已有的限速动作下标。 */
    const delayIndex = actions.findIndex((action) => action.type === RuleActionType.Delay);
    if (delayIndex >= 0) {
      /** 原限速动作对应的实际网络参数（预设档位先展开再累加延迟）。 */
      const existingSettings = getNetworkThrottleSettings(actions[delayIndex] as DelayAction);
      actions[delayIndex] = {
        type: RuleActionType.Delay,
        throttlePreset: NetworkThrottlePreset.Custom,
        latencyMs: existingSettings.latencyMs + legacyMockDelayMs,
        downloadKbps: existingSettings.downloadKbps,
        uploadKbps: existingSettings.uploadKbps,
      };
    } else {
      actions.push({
        type: RuleActionType.Delay,
        throttlePreset: NetworkThrottlePreset.Custom,
        latencyMs: legacyMockDelayMs,
        downloadKbps: 0,
        uploadKbps: 0,
      });
    }
    warnings.push({
      code: MigrationWarningCode.PagePatchMockDelayMigrated,
      ruleId: id,
      delayMs: legacyMockDelayMs,
    });
  }

  return {
    id,
    name,
    enabled,
    channel: RuleExecutionChannel.PagePatch,
    pagePatch: {
      target: PagePatchTarget.Request,
      condition: {
        matchType,
        pattern,
        ...(methods.length > 0 ? { methods } : {}),
        ...(bodyMatch ? { bodyMatch } : {}),
        ...(scope ? { scope } : {}),
      },
      actions,
    },
  };
}

/**
 * 为拆分后的多动作旧 DNR 规则生成确定性、唯一且不超过 `MAX_RULE_ID_LENGTH` 的业务规则 ID。
 * @param baseId 原规则业务 ID
 * @param actionType 拆分出的旧动作类型
 * @param usedRuleIds 全部分组已占用的业务规则 ID 集合（就地登记返回值）
 * @returns 唯一且长度受限的新业务规则 ID
 */
function buildDeterministicSplitRuleId(
  baseId: string,
  actionType: string,
  usedRuleIds: Set<string>,
): string {
  /** 固定动作后缀。 */
  const suffix = `__${actionType}`;
  /** 截断基础 ID 后的基础候选。 */
  const baseLimit = Math.max(0, MAX_RULE_ID_LENGTH - suffix.length);
  /** 首个候选 ID。 */
  let candidate = `${baseId.slice(0, baseLimit)}${suffix}`.slice(0, MAX_RULE_ID_LENGTH);
  if (!usedRuleIds.has(candidate)) {
    usedRuleIds.add(candidate);
    return candidate;
  }
  /** 冲突递增序号（从 2 开始）。 */
  let counter = 2;
  while (usedRuleIds.has(candidate)) {
    /** 冲突消歧后缀。 */
    const counterSuffix = `-${counter}`;
    /** 为动作后缀与序号后缀预留空间后的截断长度。 */
    const maxPrefixLen = Math.max(0, MAX_RULE_ID_LENGTH - suffix.length - counterSuffix.length);
    candidate = `${baseId.slice(0, maxPrefixLen)}${suffix}${counterSuffix}`.slice(
      0,
      MAX_RULE_ID_LENGTH,
    );
    counter += 1;
  }
  usedRuleIds.add(candidate);
  return candidate;
}

/**
 * 扫描迁移后的 DNR 动作字符串字段，找出包含内置 `{{...}}` 动态变量占位符的字段路径。
 * @param action 迁移后的原生 DNR 动作
 * @returns 命中动态变量的字段路径列表
 */
function collectDynamicVariableFields(action: DnrRuleAction): string[] {
  /** 命中的字段路径列表。 */
  const fields: string[] = [];
  if (action.type === DnrRuleActionType.Redirect) {
    /** 重定向配置。 */
    const { redirect } = action;
    if (typeof redirect.url === 'string' && hasDynamicVariablePlaceholder(redirect.url)) {
      fields.push('dnr.action.redirect.url');
    }
    if (
      typeof redirect.regexSubstitution === 'string' &&
      hasDynamicVariablePlaceholder(redirect.regexSubstitution)
    ) {
      fields.push('dnr.action.redirect.regexSubstitution');
    }
    /** 查询参数新增/替换列表。 */
    const addOrReplace = redirect.transform?.queryTransform?.addOrReplaceParams;
    if (addOrReplace) {
      addOrReplace.forEach((entry, index) => {
        if (hasDynamicVariablePlaceholder(entry.value)) {
          fields.push(
            `dnr.action.redirect.transform.queryTransform.addOrReplaceParams[${index}].value`,
          );
        }
      });
    }
  } else if (action.type === DnrRuleActionType.ModifyHeaders) {
    action.requestHeaders?.forEach((item, index) => {
      if (item.operation !== HeaderOperation.Remove && hasDynamicVariablePlaceholder(item.value)) {
        fields.push(`dnr.action.requestHeaders[${index}].value`);
      }
    });
    action.responseHeaders?.forEach((item, index) => {
      if (item.operation !== HeaderOperation.Remove && hasDynamicVariablePlaceholder(item.value)) {
        fields.push(`dnr.action.responseHeaders[${index}].value`);
      }
    });
  }
  return fields;
}

/**
 * 将单条历史 DNR 动作记录转换为 v5 `DnrRuleAction`。
 * @param rawAction 原始动作记录
 * @param matchType 原规则的 URL 匹配方式（决定 `redirect` 走 `url` 还是 `regexSubstitution`）
 * @returns 转换后的原生动作与原始动作类型；无法识别或空改头时返回 `undefined`
 */
function convertLegacyDnrAction(
  rawAction: unknown,
  matchType: MatchType,
): {
  /** 原始历史动作类型标识。 */
  legacyType: LegacyDnrActionType;
  /** 迁移后的原生 DNR 动作。 */
  action: DnrRuleAction;
} | undefined {
  if (!isPlainRecord(rawAction) || typeof rawAction.type !== 'string') {
    return undefined;
  }
  switch (rawAction.type) {
    case LegacyDnrActionType.Block:
      return { legacyType: LegacyDnrActionType.Block, action: { type: DnrRuleActionType.Block } };
    case LegacyDnrActionType.Redirect: {
      /** 清理首尾空白后的重定向目标。 */
      const redirectUrl = typeof rawAction.redirectUrl === 'string' ? rawAction.redirectUrl.trim() : '';
      return {
        legacyType: LegacyDnrActionType.Redirect,
        action: {
          type: DnrRuleActionType.Redirect,
          redirect:
            matchType === MatchType.Regex
              ? { regexSubstitution: redirectUrl }
              : { url: redirectUrl },
        },
      };
    }
    case LegacyDnrActionType.InjectParams: {
      /** 原始参数键值对。 */
      const rawParams = isPlainRecord(rawAction.params) ? rawAction.params : {};
      /** 转换后的 `addOrReplaceParams` 列表。 */
      const addOrReplaceParams: DnrQueryKeyValue[] = Object.entries(rawParams)
        .filter(([key, value]) => key.trim() !== '' && typeof value === 'string')
        .map(([key, value]) => ({ key: key.trim(), value: value as string }));
      if (addOrReplaceParams.length === 0) {
        return undefined;
      }
      return {
        legacyType: LegacyDnrActionType.InjectParams,
        action: {
          type: DnrRuleActionType.Redirect,
          redirect: {
            transform: {
              queryTransform: { addOrReplaceParams },
            },
          },
        },
      };
    }
    case LegacyDnrActionType.ModifyHeaders: {
      /** 原始 Header 修改项数组。 */
      const rawHeaders = Array.isArray(rawAction.headers) ? rawAction.headers : [];
      /** 迁移后的请求头修改项。 */
      const requestHeaders: DnrModifyHeaderInfo[] = [];
      /** 迁移后的响应头修改项。 */
      const responseHeaders: DnrModifyHeaderInfo[] = [];
      for (const rawItem of rawHeaders) {
        if (!isPlainRecord(rawItem)) {
          continue;
        }
        /** 作用目标（请求头或响应头）。 */
        const target = rawItem.target;
        /** 操作类型。 */
        const operation = rawItem.operation;
        if (
          (target !== LegacyHeaderTarget.Request && target !== LegacyHeaderTarget.Response) ||
          typeof operation !== 'string' ||
          !VALID_HEADER_OPERATIONS.has(operation)
        ) {
          continue;
        }
        /** 去除首尾空白后的 Header 名称。 */
        const header = typeof rawItem.header === 'string' ? rawItem.header.trim() : '';
        /** 归一化后的原生 `ModifyHeaderInfo`。 */
        const converted: DnrModifyHeaderInfo =
          operation === HeaderOperation.Remove
            ? { header, operation: HeaderOperation.Remove }
            : {
                header,
                operation: operation as HeaderOperation.Set | HeaderOperation.Append,
                value: typeof rawItem.value === 'string' ? rawItem.value : '',
              };
        if (target === LegacyHeaderTarget.Request) {
          requestHeaders.push(converted);
        } else {
          responseHeaders.push(converted);
        }
      }
      if (requestHeaders.length === 0 && responseHeaders.length === 0) {
        return undefined;
      }
      return {
        legacyType: LegacyDnrActionType.ModifyHeaders,
        action: {
          type: DnrRuleActionType.ModifyHeaders,
          ...(requestHeaders.length > 0 ? { requestHeaders } : {}),
          ...(responseHeaders.length > 0 ? { responseHeaders } : {}),
        },
      };
    }
    default:
      return undefined;
  }
}

/**
 * 将单条历史 v2–v4 平铺 DNR 规则迁移为一条或多条 v5 `DnrRule`。
 * @param record 历史 DNR 规则原始记录
 * @param usedRuleIds 全局已占用的业务规则 ID 集合（就地登记拆分出的新 ID）
 * @param usedDnrIds 全局已占用的 DNR 数字 ID 集合（就地登记新分配的 `dnr.id`）
 * @param warnings 迁移提醒累积数组
 * @returns 迁移后的一条或多条 v5 `DnrRule`
 */
function migrateLegacyDnrRule(
  record: Record<string, unknown>,
  usedRuleIds: Set<string>,
  usedDnrIds: Set<number>,
  warnings: MigrationWarning[],
): DnrRule[] {
  /** 原规则业务 ID。 */
  const baseId = typeof record.id === 'string' && record.id.trim() ? record.id.trim() : 'dnr-rule';
  /** 原规则名称。 */
  const baseName = typeof record.name === 'string' ? record.name.trim() : '';
  /** 原规则启停状态。 */
  const baseEnabled = typeof record.enabled === 'boolean' ? record.enabled : false;
  /** 原 URL 匹配方式，异常值回退 `Contains`。 */
  const matchType = Object.values(MatchType).includes(record.matchType as MatchType)
    ? (record.matchType as MatchType)
    : MatchType.Contains;
  /** 去除首尾空白后的原 URL 匹配模式。 */
  const pattern = typeof record.pattern === 'string' ? record.pattern.trim() : '';

  /** 迁移后的原生 `RuleCondition`。 */
  const condition: DnrRuleCondition = {};
  if (!(matchType === MatchType.Wildcard && pattern === ALL_URLS_PATTERN) && pattern !== '') {
    if (matchType === MatchType.Regex) {
      condition.regexFilter = pattern;
    } else if (matchType === MatchType.Equals) {
      condition.urlFilter = `|${pattern}|`;
    } else {
      condition.urlFilter = pattern;
      if (matchType === MatchType.Wildcard) {
        warnings.push({
          code: MigrationWarningCode.DnrWildcardSubstringSemantics,
          ruleId: baseId,
          pattern,
        });
      }
    }
    if (condition.urlFilter?.startsWith('||*')) {
      warnings.push({
        code: MigrationWarningCode.DnrUrlFilterInvalidPrefix,
        ruleId: baseId,
        pattern,
      });
    }
    if (!isAsciiString(pattern)) {
      warnings.push({
        code: MigrationWarningCode.DnrPatternNonAscii,
        ruleId: baseId,
        pattern,
      });
    }
  }

  // 关键步骤：转换大写 HttpMethod 为小写 DnrRequestMethod 并去重
  if (Array.isArray(record.methods)) {
    /** 去重后的小写请求方法列表。 */
    const requestMethods = [
      ...new Set(
        record.methods
          .filter((method): method is HttpMethod =>
            typeof method === 'string' && VALID_LEGACY_HTTP_METHODS.has(method),
          )
          .map((method) => method.toLowerCase() as DnrRequestMethod),
      ),
    ];
    if (requestMethods.length > 0) {
      condition.requestMethods = requestMethods;
    }
  }

  // 关键步骤：迁移旧 scope；window / tab-group 必须 fail-closed 停用，防止敏感规则放开到全部标签页
  /** 是否因无法无损保留作用域而强制停用。 */
  let forceDisabled = false;
  if (isPlainRecord(record.scope) && typeof record.scope.type === 'string') {
    /** 历史作用域类型。 */
    const scopeType = record.scope.type;
    if (scopeType === RuleScopeType.Tab) {
      /** 去重后的合法 tabId 列表。 */
      const tabIds = Array.isArray(record.scope.targets)
        ? [
            ...new Set(
              record.scope.targets
                .map((target) => (isPlainRecord(target) ? target.id : undefined))
                .filter(
                  (id): id is number =>
                    typeof id === 'number' && Number.isSafeInteger(id) && id >= DNR_TAB_ID_NONE,
                ),
            ),
          ]
        : [];
      if (tabIds.length > 0) {
        condition.tabIds = tabIds;
      } else {
        forceDisabled = true;
      }
    } else if (scopeType === RuleScopeType.Window || scopeType === RuleScopeType.TabGroup) {
      forceDisabled = true;
      warnings.push({
        code: MigrationWarningCode.DnrScopeWindowOrGroupDisabled,
        ruleId: baseId,
        scopeType,
      });
    }
  }

  // 剥离历史异常挂载在 DNR 规则上的 bodyMatch
  if (record.bodyMatch !== undefined) {
    warnings.push({
      code: MigrationWarningCode.DnrBodyMatchStripped,
      ruleId: baseId,
    });
  }

  /** 原始动作列表。 */
  const rawActions = Array.isArray(record.actions) ? record.actions : [];
  /** 成功转换的动作集合。 */
  const convertedActions = rawActions
    .map((rawAction) => convertLegacyDnrAction(rawAction, matchType))
    .filter((item): item is NonNullable<typeof item> => item !== undefined);

  if (convertedActions.length === 0) {
    /** 为损坏的空动作旧规则分配的兜底 DNR 数字 ID。 */
    const fallbackDnrId = findNextAvailableDnrRuleId(usedDnrIds, DNR_RULE_ID_OFFSET);
    usedDnrIds.add(fallbackDnrId);
    return [
      {
        id: baseId,
        name: baseName,
        enabled: false,
        channel: RuleExecutionChannel.Dnr,
        dnr: {
          id: fallbackDnrId,
          action: { type: DnrRuleActionType.Block },
          condition,
        },
      },
    ];
  }

  /** 拆分生成的一条或多条 v5 `DnrRule`。 */
  const generated: DnrRule[] = convertedActions.map(({ legacyType, action }, index) => {
    /** 首条保留原业务 ID，后续使用确定性截断 ID 确保幂等。 */
    const ruleId =
      index === 0 ? baseId : buildDeterministicSplitRuleId(baseId, legacyType, usedRuleIds);
    /** 首条保留原名称，后续附加动作后缀便于区分。 */
    const ruleName = index === 0 ? baseName : `${baseName} (${legacyType})`;
    /** 避开已有 v5 `dnr.id` 的确定性递增数字 ID。 */
    const dnrId = findNextAvailableDnrRuleId(usedDnrIds, DNR_RULE_ID_OFFSET);
    usedDnrIds.add(dnrId);
    /** 命中 `{{...}}` 动态变量占位符的字段路径。 */
    const dynamicFields = collectDynamicVariableFields(action);
    if (dynamicFields.length > 0) {
      warnings.push({
        code: MigrationWarningCode.DnrDynamicVariablesRemoved,
        ruleId,
        fields: dynamicFields,
      });
    }
    return {
      id: ruleId,
      name: ruleName,
      enabled: forceDisabled ? false : baseEnabled,
      channel: RuleExecutionChannel.Dnr,
      dnr: {
        id: dnrId,
        action,
        condition: structuredClone(condition),
      },
    };
  });

  if (generated.length > 1) {
    warnings.push({
      code: MigrationWarningCode.DnrMultiActionSplit,
      sourceRuleId: baseId,
      generatedRuleIds: generated.map((item) => item.id),
    });
  }

  return generated;
}

/**
 * 幂等迁移规则分组中的历史结构，不修改原始入参：
 * - 旧版平铺页面补丁规则（v2–v5，含 `modify-request-body` 与 `mock-response.delayMs`）：收紧迁移为 v6 `pagePatch` 判别联合；
 * - 旧版平铺 DNR 规则（v2–v4）：采用**双轮扫描**（先收集全部已有业务 ID 与 `dnr.id`，再从 `1000` 起
 *   确定性分配），确保二次调用必定返回 `migrated: false, warnings: []`。
 * @param rawGroups storage 或旧版配置中读取的规则分组列表
 * @returns 迁移后的分组列表、是否发生迁移的标记与非阻塞提醒列表
 */
export function migrateRuleGroups(rawGroups: readonly RuleGroup[]): RuleGroupsMigrationResult {
  /** 第一轮收集的全部已占用业务规则 ID（防止拆分 ID 撞号）。 */
  const usedRuleIds = new Set<string>();
  /** 第一轮收集的全部已占用 v5 `dnr.id`（防止与旧规则新分配 ID 冲突）。 */
  const usedDnrIds = new Set<number>();

  // 关键步骤 1：双轮扫描之第一轮——收集既有 ID
  for (const group of rawGroups) {
    for (const rawRule of group.rules as readonly unknown[]) {
      if (!isPlainRecord(rawRule)) {
        continue;
      }
      if (typeof rawRule.id === 'string' && rawRule.id.trim()) {
        usedRuleIds.add(rawRule.id.trim());
      }
      if (
        rawRule.channel === RuleExecutionChannel.Dnr &&
        isPlainRecord(rawRule.dnr) &&
        typeof rawRule.dnr.id === 'number' &&
        Number.isSafeInteger(rawRule.dnr.id) &&
        rawRule.dnr.id >= DNR_MIN_RULE_ID &&
        rawRule.dnr.id <= DNR_MAX_INT32
      ) {
        usedDnrIds.add(rawRule.dnr.id);
      }
    }
  }

  /** 是否存在任意规则被迁移。 */
  let migrated = false;
  /** 累计的非阻塞迁移提醒。 */
  const warnings: MigrationWarning[] = [];

  // 关键步骤 2：双轮扫描之第二轮——执行幂等迁移
  /** 迁移后的规则分组列表。 */
  const groups = rawGroups.map((group): RuleGroup => {
    /** 当前分组内是否有规则发生迁移。 */
    let groupChanged = false;
    /** 迁移后的组内规则列表。 */
    const rules: Rule[] = [];

    for (const rawRule of group.rules as readonly unknown[]) {
      if (isLegacyDnrRuleRecord(rawRule)) {
        groupChanged = true;
        rules.push(...migrateLegacyDnrRule(rawRule, usedRuleIds, usedDnrIds, warnings));
        continue;
      }
      if (isLegacyPagePatchRuleRecord(rawRule)) {
        groupChanged = true;
        rules.push(migrateLegacyPagePatchRule(rawRule, warnings));
        continue;
      }
      rules.push(rawRule as Rule);
    }

    if (!groupChanged) {
      return group;
    }
    migrated = true;
    return { ...group, rules };
  });

  return { groups: migrated ? groups : [...rawGroups], migrated, warnings };
}
