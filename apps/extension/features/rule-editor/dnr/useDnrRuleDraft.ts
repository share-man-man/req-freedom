import { useCallback, useMemo, useState } from 'react';
import {
  getDnrRuleTarget,
  normalizeDnrRuleDraft,
  validateDnrRuleDraftAll,
} from '@req-freedom/core';
import type {
  BaseRule,
  DnrHeaderInfo,
  DnrModifyHeaderInfo,
  DnrNativeRule,
  DnrQueryKeyValue,
  DnrRedirect,
  DnrRule,
  DnrRuleAction,
  DnrRuleCondition,
  DnrRuleTarget,
  DnrRuleWarning,
  DnrTransformScheme,
  DnrUrlTransform,
  RuleGroup,
} from '@req-freedom/shared';
import {
  DNR_ALLOW_ALL_REQUESTS_RESOURCE_TYPES,
  DNR_DEFAULT_PRIORITY,
  DNR_MAX_INT32,
  DNR_TAB_ID_NONE,
  DnrDomainType,
  DnrRequestMethod,
  DnrResourceType,
  DnrRuleActionType,
  HeaderOperation,
  RuleExecutionChannel,
} from '@req-freedom/shared';
import { ensureUniqueDnrRuleId } from '@/lib/factories';

/** `URLTransform` 可清空字段的三态槽位：`omit` 省略、`clear` 传 `""`、`set` 传非空替换值。 */
export interface ClearableFieldSlot {
  /** 当前三态模式。 */
  mode: 'omit' | 'clear' | 'set';
  /** 保留的替换文本（切到 `clear` 再取消时不丢失用户输入）。 */
  value: string;
}

/** `action.redirect` 的编辑模式；`extensionPath` 仅用于保留导入规则的只读兼容值。 */
type DnrRedirectMode = 'url' | 'regexSubstitution' | 'transform' | 'extensionPath';

/** `URLTransform` 查询串改写模式（与原生 `query` / `queryTransform` 严格互斥）。 */
export type DnrTransformQueryMode = 'omit' | 'query' | 'queryTransform';

/** URL 匹配条件模式（`urlFilter` 与 `regexFilter` 严格互斥）。 */
export type DnrUrlConditionMode = 'none' | 'urlFilter' | 'regexFilter';

/** 资源类型过滤模式（`default` 双方省略排除 `main_frame`；`exclude` 保留空数组 `[]` 匹配全 15 类）。 */
export type DnrResourceTypeMode = 'default' | 'include' | 'exclude';

/** 请求方法过滤模式（`include` 仅匹配 HTTP/HTTPS；`exclude` 不排除非 HTTP(S)）。 */
export type DnrRequestMethodMode = 'all' | 'include' | 'exclude';

/** 范式化 DNR 全槽位草稿状态：切换动作或互斥项时不丢弃其它槽位已填内容。 */
export interface DnrDraftSlots {
  /** 程序内部自动托管的 Chrome DNR 数字规则 ID（不在 UI 展示或手工编辑）。 */
  managedId: number;
  /** 优先级输入文本（空串表示省略，默认 `1`）。 */
  priorityText: string;
  /** 当前选中的原生动作类型（6 选 1）。 */
  actionType: DnrRuleActionType;
  /** 重定向模式（UI 暴露三选一，`extensionPath` 仅兼容已有导入规则）。 */
  redirectMode: DnrRedirectMode;
  /** `redirect.url` 槽位文本。 */
  redirectUrl: string;
  /** `redirect.regexSubstitution` 槽位文本。 */
  regexSubstitution: string;
  /** 导入规则中保留的 `redirect.extensionPath` 只读值。 */
  preservedExtensionPath: string | undefined;
  /** `transform.scheme` 槽位（`''` 表示不修改）。 */
  transformScheme: DnrTransformScheme | '';
  /** `transform.host` 槽位（空串表示不修改）。 */
  transformHost: string;
  /** `transform.port` 三态槽位。 */
  transformPort: ClearableFieldSlot;
  /** `transform.path` 三态槽位。 */
  transformPath: ClearableFieldSlot;
  /** `transform.fragment` 三态槽位。 */
  transformFragment: ClearableFieldSlot;
  /** 导入规则中保留的 `transform.username`（UI 不提供明文输入，仅支持只读脱敏提示与清除）。 */
  preservedTransformUsername: string | undefined;
  /** 导入规则中保留的 `transform.password`（UI 不提供明文输入，仅支持只读脱敏提示与清除）。 */
  preservedTransformPassword: string | undefined;
  /** `transform` 查询串改写模式。 */
  transformQueryMode: DnrTransformQueryMode;
  /** `transform.query` 三态槽位。 */
  transformQuery: ClearableFieldSlot;
  /** `transform.queryTransform.removeParams` 参数名列表。 */
  queryRemoveParams: string[];
  /** `transform.queryTransform.addOrReplaceParams` 参数行列表。 */
  queryAddOrReplaceParams: DnrQueryKeyValue[];
  /** `action.requestHeaders` 修改项列表。 */
  modifyRequestHeaders: DnrModifyHeaderInfo[];
  /** `action.responseHeaders` 修改项列表。 */
  modifyResponseHeaders: DnrModifyHeaderInfo[];
  /** URL 过滤模式。 */
  urlMode: DnrUrlConditionMode;
  /** `condition.urlFilter` 文本。 */
  urlFilter: string;
  /** `condition.regexFilter` 文本。 */
  regexFilter: string;
  /** `condition.isUrlFilterCaseSensitive`（Chrome 118+ 默认 `false`）。 */
  isUrlFilterCaseSensitive: boolean;
  /** `condition.requestDomains` 域名列表。 */
  requestDomains: string[];
  /** `condition.excludedRequestDomains` 排除域名列表。 */
  excludedRequestDomains: string[];
  /** `condition.initiatorDomains` 发起方域名列表。 */
  initiatorDomains: string[];
  /** `condition.excludedInitiatorDomains` 排除发起方域名列表。 */
  excludedInitiatorDomains: string[];
  /** `condition.topDomains` 顶层页面域名列表（Chrome 145+）。 */
  topDomains: string[];
  /** `condition.excludedTopDomains` 排除顶层页面域名列表（Chrome 145+）。 */
  excludedTopDomains: string[];
  /** `condition.domainType`（`''` 表示不限）。 */
  domainType: DnrDomainType | '';
  /** 资源类型过滤模式。 */
  resourceTypeMode: DnrResourceTypeMode;
  /** `condition.resourceTypes` 列表。 */
  resourceTypes: DnrResourceType[];
  /** `condition.excludedResourceTypes` 列表（空数组 `[]` 表示全 15 类含 `main_frame`）。 */
  excludedResourceTypes: DnrResourceType[];
  /** 请求方法过滤模式。 */
  requestMethodMode: DnrRequestMethodMode;
  /** `condition.requestMethods` 列表。 */
  requestMethods: DnrRequestMethod[];
  /** `condition.excludedRequestMethods` 列表。 */
  excludedRequestMethods: DnrRequestMethod[];
  /** `condition.tabIds` 原始标签文本列表（保留非法 token 以便单项标红与精确定位）。 */
  tabIdTokens: string[];
  /** `condition.excludedTabIds` 原始标签文本列表。 */
  excludedTabIdTokens: string[];
  /** `condition.responseHeaders` 响应头匹配列表（Chrome 128+）。 */
  responseHeaders: DnrHeaderInfo[];
  /** `condition.excludedResponseHeaders` 排除响应头匹配列表（Chrome 128+）。 */
  excludedResponseHeaders: DnrHeaderInfo[];
}

/** 切入 `allowAllRequests` 前暂存的资源类型配置，用于用户未手改时切出恢复。 */
interface SavedResourceTypeSnapshot {
  /** 原资源类型过滤模式。 */
  resourceTypeMode: DnrResourceTypeMode;
  /** 原正向资源类型列表。 */
  resourceTypes: DnrResourceType[];
}

/** DNR 草稿不可变状态（将自动收敛前的资源类型快照纳入 state，避免 StrictMode 双重调用破坏 ref）。 */
interface DnrDraftState {
  /** 全槽位草稿状态。 */
  slots: DnrDraftSlots;
  /** 切入 `allowAllRequests` 前暂存的资源类型配置；手动改资源类型或切出恢复后置 `null`。 */
  savedResourceSnapshot: SavedResourceTypeSnapshot | null;
}

/** 匹配纯非负整数字符串的正则。 */
const UNSIGNED_INTEGER_PATTERN = /^\d+$/;

/** 匹配带可选负号整数字符串的正则（支持 `-1` 非标签页请求）。 */
const SIGNED_INTEGER_PATTERN = /^-?\d+$/;

/** `allowAllRequests` 允许的资源类型集合。 */
const ALLOW_ALL_RESOURCE_SET = new Set<DnrResourceType>(DNR_ALLOW_ALL_REQUESTS_RESOURCE_TYPES);

/**
 * 将可选字符串转换为三态可清空槽位。
 * @param raw 原始字段值（`undefined` 省略、`""` 清空、其余为替换值）
 * @returns 初始化后的三态槽位
 */
function createClearableSlot(raw: string | undefined): ClearableFieldSlot {
  if (raw === undefined) {
    return { mode: 'omit', value: '' };
  }
  if (raw === '') {
    return { mode: 'clear', value: '' };
  }
  return { mode: 'set', value: raw };
}

/**
 * 将三态槽位还原为原生 DNR 字段值。
 * @param slot 三态槽位
 * @returns `undefined` / `""` / 替换文本
 */
function resolveClearableSlot(slot: ClearableFieldSlot): string | undefined {
  if (slot.mode === 'clear') {
    return '';
  }
  if (slot.mode === 'set') {
    return slot.value;
  }
  return undefined;
}

/**
 * 解析可选正整数输入文本（空串返回 `undefined`，非法返回 `NaN`）。
 * @param text 输入框原始文本
 * @returns 数字、`undefined` 或 `NaN`
 */
function parseOptionalIntText(text: string): number | undefined {
  /** 去除首尾空白后的文本。 */
  const trimmed = text.trim();
  if (trimmed === '') {
    return undefined;
  }
  if (!UNSIGNED_INTEGER_PATTERN.test(trimmed)) {
    return Number.NaN;
  }
  return Number(trimmed);
}

/**
 * 解析标签页 ID 文本 token；允许 `-1`（`TAB_ID_NONE`），非法返回 `NaN`。
 * @param token 标签文本
 * @returns 整数 ID 或 `NaN`
 */
export function parseTabIdToken(token: string): number {
  /** 去除首尾空白后的文本。 */
  const trimmed = token.trim();
  if (!SIGNED_INTEGER_PATTERN.test(trimmed)) {
    return Number.NaN;
  }
  return Number(trimmed);
}

/**
 * 判断标签页 ID 文本 token 是否为合法的 Chrome DNR tabId（`-1` 或 `0..2147483647` 整数）。
 * @param token 标签文本
 * @returns 合法时返回 `true`
 */
export function isValidTabIdToken(token: string): boolean {
  /** 解析后的数值。 */
  const parsed = parseTabIdToken(token);
  return Number.isSafeInteger(parsed) && parsed >= DNR_TAB_ID_NONE && parsed <= DNR_MAX_INT32;
}

/**
 * 统计默认隐藏的 14 个高级 DNR 字段中已配置项数量（非默认 `priority`、`isUrlFilterCaseSensitive`、
 * 资源类型 `resourceTypeMode !== 'default'` 及 11 个域名/标签页/响应头条件字段）。
 * 低版本浏览器不支持的高版本字段在为空时不计入；若导入规则已有值则以只读警告条保留并照常计入。
 * @param slots 当前 DNR 全槽位草稿
 * @returns 已配置的高级字段数量（0–14）
 */
export function countConfiguredAdvancedFields(slots: DnrDraftSlots): number {
  /** 去除首尾空白后的优先级文本。 */
  const trimmedPriority = slots.priorityText.trim();
  /** 是否为数值上等同于默认优先级的合法整数输入（如 `'1'`、`'01'`）。 */
  const isDefaultPriority =
    UNSIGNED_INTEGER_PATTERN.test(trimmedPriority) &&
    Number(trimmedPriority) === DNR_DEFAULT_PRIORITY;
  /** 是否配置了非默认（或待校验的非法）优先级。 */
  const hasCustomPriority = trimmedPriority !== '' && !isDefaultPriority;
  /** 14 个高级字段的配置布尔列表（含 `excludedResourceTypes: []`）。 */
  const checks = [
    hasCustomPriority,
    slots.urlMode !== 'none' && slots.isUrlFilterCaseSensitive,
    slots.resourceTypeMode !== 'default',
    slots.requestDomains.length > 0,
    slots.excludedRequestDomains.length > 0,
    slots.initiatorDomains.length > 0,
    slots.excludedInitiatorDomains.length > 0,
    slots.domainType !== '',
    slots.topDomains.length > 0,
    slots.excludedTopDomains.length > 0,
    slots.tabIdTokens.length > 0,
    slots.excludedTabIdTokens.length > 0,
    slots.responseHeaders.length > 0,
    slots.excludedResponseHeaders.length > 0,
  ];
  return checks.filter(Boolean).length;
}

/**
 * 校验并解析规则内部托管的 DNR 数字 ID（统一复用 `@/lib/factories` 的 `ensureUniqueDnrRuleId`）。
 * @param rule 待检查的 DNR 业务规则
 * @param allGroups 当前全部规则分组
 * @returns 合法且全局唯一的 Chrome DNR 数字规则 ID
 */
export function resolveManagedDnrRuleId(
  rule: DnrRule,
  allGroups: readonly RuleGroup[],
): number {
  return ensureUniqueDnrRuleId(rule, allGroups).dnr.id;
}

/**
 * 从初始 `DnrRule` 构建范式化全槽位草稿状态，并自动托管合法且全局唯一的 `managedId`。
 * @param rule 初始 DNR 业务规则
 * @param allGroups 可选的全部规则分组（用于检测并自动消重 `dnr.id`）
 * @returns 全槽位草稿状态
 */
export function createDnrDraftSlots(
  rule: DnrRule,
  allGroups: readonly RuleGroup[] = [],
): DnrDraftSlots {
  /** 深拷贝后的原生 DNR 规则，避免外部引用被意外修改。 */
  const dnr = structuredClone(rule.dnr);
  /** 原生动作对象。 */
  const action = dnr.action;
  /** 原生条件对象。 */
  const condition = dnr.condition;
  /** 经过合法性与全局唯一性校验后的内部托管规则 ID。 */
  const managedId = resolveManagedDnrRuleId(rule, allGroups);

  /** 初始重定向对象（仅 `redirect` 动作有效）。 */
  const redirect = action.type === DnrRuleActionType.Redirect ? action.redirect : undefined;
  /** 初始重定向模式。 */
  let redirectMode: DnrRedirectMode = 'url';
  if (redirect) {
    if (redirect.extensionPath !== undefined) {
      redirectMode = 'extensionPath';
    } else if (redirect.regexSubstitution !== undefined) {
      redirectMode = 'regexSubstitution';
    } else if (redirect.transform !== undefined) {
      redirectMode = 'transform';
    }
  }
  /** 初始 URL 变换对象。 */
  const transform = redirect?.transform;
  /** 初始查询串变换模式。 */
  const transformQueryMode: DnrTransformQueryMode =
    transform?.query !== undefined
      ? 'query'
      : transform?.queryTransform !== undefined
        ? 'queryTransform'
        : 'omit';

  /** 初始 URL 过滤模式。 */
  const urlMode: DnrUrlConditionMode =
    condition.regexFilter !== undefined
      ? 'regexFilter'
      : condition.urlFilter !== undefined
        ? 'urlFilter'
        : 'none';

  /** 初始资源类型过滤模式（显式 `excludedResourceTypes: []` 映射为 `'exclude'`）。 */
  const resourceTypeMode: DnrResourceTypeMode =
    condition.resourceTypes !== undefined
      ? 'include'
      : condition.excludedResourceTypes !== undefined
        ? 'exclude'
        : 'default';

  /** 初始请求方法过滤模式。 */
  const requestMethodMode: DnrRequestMethodMode =
    condition.requestMethods !== undefined
      ? 'include'
      : condition.excludedRequestMethods !== undefined &&
          condition.excludedRequestMethods.length > 0
        ? 'exclude'
        : 'all';

  // 若直接传入尚未经过迁移的废弃 `domains` / `excludedDomains`，折入新字段防止 UI 移除后静默丢数据。
  /** 初始发起方域名列表。 */
  const initiatorDomains = condition.initiatorDomains ?? condition.domains ?? [];
  /** 初始排除发起方域名列表。 */
  const excludedInitiatorDomains =
    condition.excludedInitiatorDomains ?? condition.excludedDomains ?? [];

  return {
    managedId,
    priorityText: dnr.priority !== undefined && Number.isFinite(dnr.priority) ? String(dnr.priority) : '',
    actionType: action.type,
    redirectMode,
    redirectUrl: redirect?.url ?? '',
    regexSubstitution: redirect?.regexSubstitution ?? '',
    preservedExtensionPath: redirect?.extensionPath,
    transformScheme: transform?.scheme ?? '',
    transformHost: transform?.host ?? '',
    transformPort: createClearableSlot(transform?.port),
    transformPath: createClearableSlot(transform?.path),
    transformFragment: createClearableSlot(transform?.fragment),
    preservedTransformUsername: transform?.username,
    preservedTransformPassword: transform?.password,
    transformQueryMode,
    transformQuery: createClearableSlot(transform?.query),
    queryRemoveParams: transform?.queryTransform?.removeParams ?? [],
    queryAddOrReplaceParams: transform?.queryTransform?.addOrReplaceParams ?? [],
    modifyRequestHeaders:
      action.type === DnrRuleActionType.ModifyHeaders ? (action.requestHeaders ?? []) : [],
    modifyResponseHeaders:
      action.type === DnrRuleActionType.ModifyHeaders ? (action.responseHeaders ?? []) : [],
    urlMode,
    urlFilter: condition.urlFilter ?? '',
    regexFilter: condition.regexFilter ?? '',
    isUrlFilterCaseSensitive: condition.isUrlFilterCaseSensitive === true,
    requestDomains: condition.requestDomains ?? [],
    excludedRequestDomains: condition.excludedRequestDomains ?? [],
    initiatorDomains,
    excludedInitiatorDomains,
    topDomains: condition.topDomains ?? [],
    excludedTopDomains: condition.excludedTopDomains ?? [],
    domainType: condition.domainType ?? '',
    resourceTypeMode,
    resourceTypes: condition.resourceTypes ?? [],
    excludedResourceTypes: condition.excludedResourceTypes ?? [],
    requestMethodMode,
    requestMethods: condition.requestMethods ?? [],
    excludedRequestMethods: condition.excludedRequestMethods ?? [],
    tabIdTokens: (condition.tabIds ?? []).map((id) => String(id)),
    excludedTabIdTokens: (condition.excludedTabIds ?? []).map((id) => String(id)),
    responseHeaders: condition.responseHeaders ?? [],
    excludedResponseHeaders: condition.excludedResponseHeaders ?? [],
  };
}

/**
 * 清理单条 Header 修改项用于组装草稿（`remove` 不带 `value`）。
 * @param item 原始 Header 修改项
 * @returns 符合联合类型的 `DnrModifyHeaderInfo`
 */
function buildModifyHeaderInfo(item: DnrModifyHeaderInfo): DnrModifyHeaderInfo {
  if (item.operation === HeaderOperation.Remove) {
    return { header: item.header, operation: HeaderOperation.Remove };
  }
  return {
    header: item.header,
    operation: item.operation,
    value: item.value ?? '',
  };
}

/**
 * 组装 `URLTransform` 对象，严格保留 4 个可清空字段的 `""` 以及导入规则中保留的脱敏凭证字段。
 * @param slots 全槽位草稿
 * @returns 原生 `DnrUrlTransform` 对象
 */
function buildTransformFromSlots(slots: DnrDraftSlots): DnrUrlTransform {
  /** 构造中的 URL 变换对象。 */
  const transform: Record<string, unknown> = {};
  if (slots.transformScheme !== '') {
    transform.scheme = slots.transformScheme;
  }
  if (slots.transformHost.trim() !== '') {
    transform.host = slots.transformHost;
  }
  /** 端口三态值。 */
  const port = resolveClearableSlot(slots.transformPort);
  if (port !== undefined) {
    transform.port = port;
  }
  /** 路径三态值。 */
  const path = resolveClearableSlot(slots.transformPath);
  if (path !== undefined) {
    transform.path = path;
  }
  if (slots.preservedTransformUsername !== undefined) {
    transform.username = slots.preservedTransformUsername;
  }
  if (slots.preservedTransformPassword !== undefined) {
    transform.password = slots.preservedTransformPassword;
  }
  /** 锚点三态值。 */
  const fragment = resolveClearableSlot(slots.transformFragment);
  if (fragment !== undefined) {
    transform.fragment = fragment;
  }
  if (slots.transformQueryMode === 'query') {
    /** 整段查询串三态值。 */
    const query = resolveClearableSlot(slots.transformQuery);
    if (query !== undefined) {
      transform.query = query;
    }
  } else if (slots.transformQueryMode === 'queryTransform') {
    /** 增量查询参数变换对象。 */
    const queryTransform: {
      removeParams?: string[];
      addOrReplaceParams?: DnrQueryKeyValue[];
    } = {};
    if (slots.queryRemoveParams.length > 0) {
      queryTransform.removeParams = [...slots.queryRemoveParams];
    }
    if (slots.queryAddOrReplaceParams.length > 0) {
      queryTransform.addOrReplaceParams = slots.queryAddOrReplaceParams.map((entry) => ({
        key: entry.key,
        value: entry.value,
        ...(entry.replaceOnly ? { replaceOnly: true } : {}),
      }));
    }
    transform.queryTransform = queryTransform;
  }
  return transform as unknown as DnrUrlTransform;
}

/**
 * 组装单条 `DnrHeaderInfo` 条件（空 `values`/`excludedValues` 省略，但保留显式 `[""]`）。
 * @param info 原始响应头条件行
 * @returns 清理后的响应头条件对象
 */
function buildHeaderInfo(info: DnrHeaderInfo): DnrHeaderInfo {
  /** 构造中的响应头条件。 */
  const next: DnrHeaderInfo = { header: info.header };
  if (info.values !== undefined && info.values.length > 0) {
    next.values = [...info.values];
  }
  if (info.excludedValues !== undefined && info.excludedValues.length > 0) {
    next.excludedValues = [...info.excludedValues];
  }
  return next;
}

/**
 * 从全槽位草稿与顶层公共元信息派生纯净 `DnrRule`（实时 JSON 预览与提交保存共用同一函数）。
 * @param baseMeta 顶层公共元信息（`id`、`name`、`enabled`）
 * @param slots 全槽位 DNR 草稿
 * @returns 派生出的 `DnrRule`
 */
export function buildDnrRuleFromDraft(baseMeta: BaseRule, slots: DnrDraftSlots): DnrRule {
  /** 当前激活的原生动作对象。 */
  let action: DnrRuleAction;
  switch (slots.actionType) {
    case DnrRuleActionType.Redirect: {
      /** 四选一重定向对象。 */
      let redirect: DnrRedirect;
      if (slots.redirectMode === 'extensionPath' && slots.preservedExtensionPath !== undefined) {
        redirect = { extensionPath: slots.preservedExtensionPath };
      } else if (slots.redirectMode === 'regexSubstitution') {
        redirect = { regexSubstitution: slots.regexSubstitution };
      } else if (slots.redirectMode === 'transform') {
        redirect = { transform: buildTransformFromSlots(slots) };
      } else {
        redirect = { url: slots.redirectUrl };
      }
      action = { type: DnrRuleActionType.Redirect, redirect };
      break;
    }
    case DnrRuleActionType.ModifyHeaders:
      action = {
        type: DnrRuleActionType.ModifyHeaders,
        ...(slots.modifyRequestHeaders.length > 0
          ? { requestHeaders: slots.modifyRequestHeaders.map(buildModifyHeaderInfo) }
          : {}),
        ...(slots.modifyResponseHeaders.length > 0
          ? { responseHeaders: slots.modifyResponseHeaders.map(buildModifyHeaderInfo) }
          : {}),
      };
      break;
    case DnrRuleActionType.Allow:
      action = { type: DnrRuleActionType.Allow };
      break;
    case DnrRuleActionType.UpgradeScheme:
      action = { type: DnrRuleActionType.UpgradeScheme };
      break;
    case DnrRuleActionType.AllowAllRequests:
      action = { type: DnrRuleActionType.AllowAllRequests };
      break;
    case DnrRuleActionType.Block:
    default:
      action = { type: DnrRuleActionType.Block };
      break;
  }

  /** 当前激活的原生条件对象（仅包含选中互斥分支）。 */
  const condition: DnrRuleCondition = {};
  if (slots.urlMode === 'urlFilter') {
    condition.urlFilter = slots.urlFilter;
    if (slots.isUrlFilterCaseSensitive) {
      condition.isUrlFilterCaseSensitive = true;
    }
  } else if (slots.urlMode === 'regexFilter') {
    condition.regexFilter = slots.regexFilter;
    if (slots.isUrlFilterCaseSensitive) {
      condition.isUrlFilterCaseSensitive = true;
    }
  }

  if (slots.requestDomains.length > 0) {
    condition.requestDomains = [...slots.requestDomains];
  }
  if (slots.excludedRequestDomains.length > 0) {
    condition.excludedRequestDomains = [...slots.excludedRequestDomains];
  }
  if (slots.initiatorDomains.length > 0) {
    condition.initiatorDomains = [...slots.initiatorDomains];
  }
  if (slots.excludedInitiatorDomains.length > 0) {
    condition.excludedInitiatorDomains = [...slots.excludedInitiatorDomains];
  }
  if (slots.topDomains.length > 0) {
    condition.topDomains = [...slots.topDomains];
  }
  if (slots.excludedTopDomains.length > 0) {
    condition.excludedTopDomains = [...slots.excludedTopDomains];
  }
  if (slots.domainType !== '') {
    condition.domainType = slots.domainType;
  }

  // 关键步骤：`excludedResourceTypes: []` 必须严格保留（代表匹配全部 15 类含 `main_frame`）。
  if (slots.resourceTypeMode === 'include') {
    condition.resourceTypes = [...slots.resourceTypes];
  } else if (slots.resourceTypeMode === 'exclude') {
    condition.excludedResourceTypes = [...slots.excludedResourceTypes];
  }

  if (slots.requestMethodMode === 'include') {
    condition.requestMethods = [...slots.requestMethods];
  } else if (slots.requestMethodMode === 'exclude' && slots.excludedRequestMethods.length > 0) {
    condition.excludedRequestMethods = [...slots.excludedRequestMethods];
  }

  if (slots.tabIdTokens.length > 0) {
    condition.tabIds = slots.tabIdTokens.map(parseTabIdToken);
  }
  if (slots.excludedTabIdTokens.length > 0) {
    condition.excludedTabIds = slots.excludedTabIdTokens.map(parseTabIdToken);
  }

  if (slots.responseHeaders.length > 0) {
    condition.responseHeaders = slots.responseHeaders.map(buildHeaderInfo);
  }
  if (slots.excludedResponseHeaders.length > 0) {
    condition.excludedResponseHeaders = slots.excludedResponseHeaders.map(buildHeaderInfo);
  }

  /** 解析后的可选优先级。 */
  const priority = parseOptionalIntText(slots.priorityText);
  /** 组装后的原生 DNR 规则。 */
  const dnr: DnrNativeRule = {
    id: slots.managedId,
    ...(priority !== undefined ? { priority } : {}),
    action,
    condition,
  };

  return {
    id: baseMeta.id,
    name: baseMeta.name,
    enabled: baseMeta.enabled,
    channel: RuleExecutionChannel.Dnr,
    dnr,
  };
}

/** `useDnrRuleDraft` 返回值结构。 */
export interface DnrRuleDraftController {
  /** 全槽位草稿状态。 */
  slots: DnrDraftSlots;
  /** 派生出的完整 `DnrRule`（用于校验与提交）。 */
  draft: DnrRule;
  /** 归一化后的原生 `DnrNativeRule`（用于实时 JSON 预览）。 */
  previewDnr: DnrNativeRule;
  /** 当前规则归属的目标规则集（`dynamic` 或 `session`）。 */
  target: DnrRuleTarget;
  /** 实时非阻塞校验警告列表（如 RE2 前瞻断言、响应头条件搭配 `requestHeaders`）。 */
  warnings: DnrRuleWarning[];
  /** 局部更新槽位状态。 */
  patchSlots: (patch: Partial<DnrDraftSlots>) => void;
  /** 切换原生动作类型（自动处理 `allowAllRequests` 对资源类型的约束与恢复）。 */
  changeActionType: (nextType: DnrRuleActionType) => void;
  /** 一键切换到 `condition.regexFilter` 模式（供 `regexSubstitution` 引导按钮调用）。 */
  switchToRegexFilter: () => void;
  /** 一键将资源类型设为 `allowAllRequests` 允许的 `main_frame` + `sub_frame`。 */
  applyAllowAllRequestsResourcePreset: () => void;
  /** 更新资源类型过滤模式（手动操作时清除 `allowAllRequests` 自动快照）。 */
  setResourceTypeMode: (mode: DnrResourceTypeMode) => void;
  /** 更新正向/排除资源类型列表（手动操作时清除 `allowAllRequests` 自动快照）。 */
  setResourceTypeList: (
    mode: 'include' | 'exclude',
    types: DnrResourceType[],
  ) => void;
  /** 一键应用「全部（含 `main_frame`）」预设：输出 `excludedResourceTypes: []`。 */
  applyAllResourceTypesIncludingMainFrame: () => void;
}

/**
 * 纯函数方式执行 DNR 动作类型切换：
 * - 切入 `allowAllRequests` 时自动收敛资源类型至 `main_frame`/`sub_frame` 并以不可变快照记录原配置；
 * - 未手动修改资源类型时切回普通动作，无副作用地恢复原资源类型（兼容 React 19 StrictMode 双重调用）。
 * @param state 当前不可变草稿状态（含槽位与暂存快照）
 * @param nextType 目标 DNR 动作类型
 * @returns 切换后的新不可变草稿状态
 */
export function transitionDnrActionType(
  state: DnrDraftState,
  nextType: DnrRuleActionType,
): DnrDraftState {
  /** 当前全槽位草稿。 */
  const current = state.slots;
  if (current.actionType === nextType) {
    return state;
  }
  if (nextType === DnrRuleActionType.AllowAllRequests) {
    /** 当前已选正向类型中属于 `main_frame`/`sub_frame` 的子集。 */
    const validSubset = current.resourceTypes.filter((type) =>
      ALLOW_ALL_RESOURCE_SET.has(type),
    );
    /** 当前资源类型配置是否已满足 `allowAllRequests` 约束。 */
    const alreadyValid =
      current.resourceTypeMode === 'include' &&
      current.resourceTypes.length > 0 &&
      validSubset.length === current.resourceTypes.length;
    if (!alreadyValid) {
      return {
        slots: {
          ...current,
          actionType: nextType,
          resourceTypeMode: 'include',
          resourceTypes:
            validSubset.length > 0
              ? validSubset
              : [...DNR_ALLOW_ALL_REQUESTS_RESOURCE_TYPES],
        },
        savedResourceSnapshot: {
          resourceTypeMode: current.resourceTypeMode,
          resourceTypes: [...current.resourceTypes],
        },
      };
    }
    return {
      slots: { ...current, actionType: nextType },
      savedResourceSnapshot: null,
    };
  }

  if (
    current.actionType === DnrRuleActionType.AllowAllRequests &&
    state.savedResourceSnapshot !== null
  ) {
    /** 切回普通动作时恢复用户进入 `allowAllRequests` 前的资源类型配置。 */
    const restored = state.savedResourceSnapshot;
    return {
      slots: {
        ...current,
        actionType: nextType,
        resourceTypeMode: restored.resourceTypeMode,
        resourceTypes: [...restored.resourceTypes],
      },
      savedResourceSnapshot: null,
    };
  }
  return {
    ...state,
    slots: { ...current, actionType: nextType },
  };
}

/**
 * 管理网络层（DNR）规则编辑器的全槽位草稿状态机、内部 `managedId` 自动托管、
 * 实时目标规则集判定与非阻塞告警计算。
 * @param initialRule 初始 DNR 规则快照
 * @param baseMeta 顶层壳管理的公共元信息（`id`、`name`、`enabled`）
 * @param allGroups 当前全部规则分组（用于初始化时自动托管合法且全局唯一的 `dnr.id`）
 * @param initialSlots 可选的跨通道缓存全槽位状态（切回时优先复用并复核 `managedId`）
 * @returns DNR 草稿派生视图与状态变更方法
 */
export function useDnrRuleDraft(
  initialRule: DnrRule,
  baseMeta: BaseRule,
  allGroups: readonly RuleGroup[],
  initialSlots?: DnrDraftSlots,
): DnrRuleDraftController {
  /** 不可变全槽位草稿与 `allowAllRequests` 恢复快照。 */
  const [draftState, setDraftState] = useState<DnrDraftState>(() => {
    if (initialSlots) {
      /** 复核跨通道切回后的托管 ID，确保期间未与外部新增规则碰撞。 */
      const clonedSlots = structuredClone(initialSlots);
      clonedSlots.managedId = resolveManagedDnrRuleId(
        { ...initialRule, dnr: { ...initialRule.dnr, id: clonedSlots.managedId } },
        allGroups,
      );
      return { slots: clonedSlots, savedResourceSnapshot: null };
    }
    return {
      slots: createDnrDraftSlots(initialRule, allGroups),
      savedResourceSnapshot: null,
    };
  });
  /** 当前全槽位草稿。 */
  const { slots } = draftState;

  /** 派生出的原始 `DnrRule`（保留非法空列表供校验精确报错）。 */
  const draft = useMemo(
    () => buildDnrRuleFromDraft(baseMeta, slots),
    [baseMeta.id, baseMeta.name, baseMeta.enabled, slots],
  );
  /** 归一化后的原生 DNR 对象，供实时 JSON 预览（所见即所得）。 */
  const previewDnr = useMemo(() => normalizeDnrRuleDraft(draft).dnr, [draft]);
  /** 目标规则集（`tabIds`/`excludedTabIds` 非空时自动切为 `session`）。 */
  const target = useMemo(() => getDnrRuleTarget(previewDnr), [previewDnr]);
  /** 核心校验报告中的非阻塞警告（实时提醒）。 */
  const warnings = useMemo(() => validateDnrRuleDraftAll(draft).warnings, [draft]);

  /**
   * 局部更新槽位状态。
   * @param patch 需要覆盖的槽位字段子集
   */
  const patchSlots = useCallback((patch: Partial<DnrDraftSlots>): void => {
    setDraftState((current) => ({
      ...current,
      slots: { ...current.slots, ...patch },
    }));
  }, []);

  /**
   * 切换原生动作类型；切入 `allowAllRequests` 时自动收敛资源类型至 `main_frame`/`sub_frame`。
   * @param nextType 目标 DNR 动作类型
   */
  const changeActionType = useCallback((nextType: DnrRuleActionType): void => {
    setDraftState((current) => transitionDnrActionType(current, nextType));
  }, []);

  /**
   * 一键将 URL 条件切到 `regexFilter` 模式。
   */
  const switchToRegexFilter = useCallback((): void => {
    setDraftState((current) => ({
      ...current,
      slots: { ...current.slots, urlMode: 'regexFilter' },
    }));
  }, []);

  /**
   * 一键将资源类型设为 `main_frame` + `sub_frame`。
   */
  const applyAllowAllRequestsResourcePreset = useCallback((): void => {
    setDraftState((current) => ({
      slots: {
        ...current.slots,
        resourceTypeMode: 'include',
        resourceTypes: [...DNR_ALLOW_ALL_REQUESTS_RESOURCE_TYPES],
      },
      savedResourceSnapshot: null,
    }));
  }, []);

  /**
   * 手动切换资源类型过滤模式。
   * @param mode 目标模式
   */
  const setResourceTypeMode = useCallback((mode: DnrResourceTypeMode): void => {
    setDraftState((current) => ({
      slots: { ...current.slots, resourceTypeMode: mode },
      savedResourceSnapshot: null,
    }));
  }, []);

  /**
   * 手动更新包含或排除的资源类型列表。
   * @param mode 目标列表归属（`include` 或 `exclude`）
   * @param types 新的资源类型列表
   */
  const setResourceTypeList = useCallback(
    (mode: 'include' | 'exclude', types: DnrResourceType[]): void => {
      setDraftState((current) => ({
        slots:
          mode === 'include'
            ? { ...current.slots, resourceTypeMode: 'include', resourceTypes: types }
            : { ...current.slots, resourceTypeMode: 'exclude', excludedResourceTypes: types },
        savedResourceSnapshot: null,
      }));
    },
    [],
  );

  /**
   * 一键应用「全部（含 `main_frame`）」预设：显式设置 `excludedResourceTypes: []`。
   */
  const applyAllResourceTypesIncludingMainFrame = useCallback((): void => {
    setDraftState((current) => ({
      slots: {
        ...current.slots,
        resourceTypeMode: 'exclude',
        excludedResourceTypes: [],
      },
      savedResourceSnapshot: null,
    }));
  }, []);

  return {
    slots,
    draft,
    previewDnr,
    target,
    warnings,
    patchSlots,
    changeActionType,
    switchToRegexFilter,
    applyAllowAllRequestsResourcePreset,
    setResourceTypeMode,
    setResourceTypeList,
    applyAllResourceTypesIncludingMainFrame,
  };
}
