import type {
  DnrModifyHeaderInfo,
  DnrQueryKeyValue,
  DnrRule,
  DnrRuleAction,
  DnrRuleCondition,
  MigrationWarning,
  ModifyRequestAction,
  PagePatchAction,
  PagePatchRule,
  RequestBodyModification,
  Rule,
  RuleGroup,
} from '@req-freedom/shared';
import {
  ALL_URLS_PATTERN,
  DEFAULT_REQUEST_BODY_SOURCE_MODE,
  DNR_MAX_INT32,
  DNR_MIN_RULE_ID,
  DNR_RULE_ID_OFFSET,
  DNR_TAB_ID_NONE,
  DnrRequestMethod,
  DnrRuleActionType,
  HeaderOperation,
  HttpMethod,
  LEGACY_MODIFY_REQUEST_BODY_ACTION_TYPE,
  MAX_RULE_ID_LENGTH,
  MatchType,
  MigrationWarningCode,
  RequestBodyMode,
  RequestBodySourceMode,
  RuleActionType,
  RuleExecutionChannel,
  RuleScopeType,
  isAsciiString,
  isPlainRecord,
} from '@req-freedom/shared';
import { findNextAvailableDnrRuleId } from './dnr/normalize';
import {
  isLegacyDnrRuleRecord,
  LegacyDnrActionType,
  LegacyHeaderTarget,
} from './legacy-dnr';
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
 * 将请求体改写配置封装为统一的 `modify-request` 动作，供存储迁移与旧版配置导入共用。
 * @param body 已归一化或已校验的请求体改写配置
 * @returns 迁移后的请求改写动作
 */
export function createMigratedModifyRequestAction(
  body: RequestBodyModification,
): ModifyRequestAction {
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
function migrateLegacyPagePatchAction(rawAction: unknown): {
  /** 迁移后的动作对象。 */
  action: PagePatchAction;
  /** 是否由历史结构迁移而来。 */
  migrated: boolean;
} {
  if (!isPlainRecord(rawAction)) {
    return { action: rawAction as PagePatchAction, migrated: false };
  }
  /** 便于字段检查的原始动作记录。 */
  const record = rawAction;
  if (!isLegacyModifyRequestBodyAction(record)) {
    return { action: rawAction as unknown as PagePatchAction, migrated: false };
  }
  /** 历史动作中的请求体内容来源，异常值回退到默认来源。 */
  const sourceMode = Object.values(RequestBodySourceMode).includes(
    record.sourceMode as RequestBodySourceMode,
  )
    ? (record.sourceMode as RequestBodySourceMode)
    : DEFAULT_REQUEST_BODY_SOURCE_MODE;
  /** 历史动作中的静态改写模式，异常值回退到整体替换。 */
  const mode = Object.values(RequestBodyMode).includes(record.mode as RequestBodyMode)
    ? (record.mode as RequestBodyMode)
    : RequestBodyMode.Replace;
  /** 历史动作中的静态请求体内容。 */
  const content = typeof record.content === 'string' ? record.content : '';
  /** 迁移后的统一请求改写动作。 */
  const action = createMigratedModifyRequestAction({
    sourceMode,
    mode,
    content,
    ...(typeof record.functionCode === 'string' ? { functionCode: record.functionCode } : {}),
  });
  return { action, migrated: true };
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
 * - 页面补丁规则：仅将历史 `modify-request-body` 迁移为 `modify-request`，v4 `PagePatchRule` 原样保留；
 * - 旧版平铺 DNR 规则（v2–v4）：采用**双轮扫描**（先收集全部已有业务 ID 与 v5 `dnr.id`，再从 `1000` 起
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
      if (isPlainRecord(rawRule) && rawRule.channel === RuleExecutionChannel.PagePatch) {
        /** 页面补丁规则视图。 */
        const pageRule = rawRule as unknown as PagePatchRule;
        /** 当前页面补丁规则内是否有动作发生迁移。 */
        let ruleChanged = false;
        /** 迁移后的页面补丁动作列表。 */
        const actions = pageRule.actions.map((action) => {
          /** 单个动作的迁移结果。 */
          const result = migrateLegacyPagePatchAction(action);
          if (result.migrated) {
            ruleChanged = true;
          }
          return result.action;
        });
        if (ruleChanged) {
          groupChanged = true;
          rules.push({ ...pageRule, actions });
        } else {
          rules.push(pageRule);
        }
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
