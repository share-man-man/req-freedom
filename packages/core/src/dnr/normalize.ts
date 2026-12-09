import type {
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
  RuleGroup,
} from '@req-freedom/shared';
import {
  DNR_MAX_INT32,
  DNR_MIN_RULE_ID,
  DNR_RULE_ID_OFFSET,
  DNR_TRANSFORM_CLEARABLE_FIELDS,
  HeaderOperation,
  isDnrRule,
  isPlainRecord,
} from '@req-freedom/shared';

/**
 * 对数组去重并保持首次出现顺序。
 * @param items 待去重数组
 * @returns 去重后的新数组
 */
function uniqueOrdered<T>(items: readonly T[]): T[] {
  return [...new Set(items)];
}

/**
 * 清理域名列表项的首尾空白并转小写，保留空数组本身以便校验器拦截非法正向空列表。
 * @param domains 原始域名列表
 * @returns 清理后的域名列表副本
 */
function trimDomainList(domains: readonly string[]): string[] {
  return domains.map((domain) => (typeof domain === 'string' ? domain.trim().toLowerCase() : domain));
}

/**
 * 清理单条响应头条件：头名 trim 并转小写，原样保留 `values` / `excludedValues` 中的空串 `""`。
 * @param info 原始响应头条件
 * @param stripEmptyExcluded 是否省略空的 `excludedValues: []`
 * @returns 清理后的响应头条件副本
 */
function cloneHeaderInfo(info: DnrHeaderInfo, stripEmptyExcluded: boolean): DnrHeaderInfo {
  /** 清理首尾空白并转小写后的响应头名称。 */
  const header = typeof info.header === 'string' ? info.header.trim().toLowerCase() : info.header;
  /** 归一化后的响应头条件副本。 */
  const next: DnrHeaderInfo = { header };
  if (info.values !== undefined) {
    // 关键步骤：保留 values 中的空字符串 `""` 与空数组 `[]`（后者供校验器拦截）。
    next.values = [...info.values];
  }
  if (info.excludedValues !== undefined) {
    if (!stripEmptyExcluded || info.excludedValues.length > 0) {
      next.excludedValues = [...info.excludedValues];
    }
  }
  return next;
}

/**
 * 清理单条 Header 修改项的头名；`trimOnly` 模式下保留 `remove` 上误传的 `value` 供严格校验拦截。
 * @param item 原始 Header 修改项
 * @param stripRemoveValue 是否剥离 `remove` 操作残留的 `value`
 * @returns 清理后的 Header 修改项副本
 */
function cloneModifyHeaderInfo(
  item: DnrModifyHeaderInfo,
  stripRemoveValue: boolean,
): DnrModifyHeaderInfo {
  /** 原始记录视图，用于在不丢失非法字段的前提下安全读取。 */
  const raw = item as unknown as Record<string, unknown>;
  /** 去除首尾空白后的 Header 名称。 */
  const header = typeof raw.header === 'string' ? raw.header.trim() : (raw.header as string);
  /** Header 操作类型。 */
  const operation = raw.operation as HeaderOperation;
  if (operation === HeaderOperation.Remove) {
    if (!stripRemoveValue && 'value' in raw && raw.value !== undefined) {
      return { header, operation, value: raw.value } as unknown as DnrModifyHeaderInfo;
    }
    return { header, operation };
  }
  if (stripRemoveValue && raw.value === undefined) {
    return { header, operation, value: '' };
  }
  if ('value' in raw && raw.value !== undefined) {
    return { header, operation, value: raw.value as string };
  }
  return { header, operation } as unknown as DnrModifyHeaderInfo;
}

/**
 * 清理查询参数增量变换配置；保存归一化时剥离空数组，若两项皆空则返回 `undefined`。
 * @param queryTransform 原始查询参数变换配置
 * @param stripEmpty 是否剥离空数组与空对象
 * @returns 清理后的查询参数变换配置；被剥离时返回 `undefined`
 */
function cloneQueryTransform(
  queryTransform: DnrQueryTransform,
  stripEmpty: boolean,
): DnrQueryTransform | undefined {
  /** 清理参数名首尾空白后的删除列表。 */
  const removeParams =
    queryTransform.removeParams === undefined
      ? undefined
      : queryTransform.removeParams.map((key) => (typeof key === 'string' ? key.trim() : key));
  /** 清理键名首尾空白、保留值原始空白后的新增/替换列表。 */
  const addOrReplaceParams =
    queryTransform.addOrReplaceParams === undefined
      ? undefined
      : queryTransform.addOrReplaceParams.map((entry): DnrQueryKeyValue => {
          /** 清理键名首尾空白后的参数项。 */
          const nextEntry: DnrQueryKeyValue = {
            key: typeof entry.key === 'string' ? entry.key.trim() : entry.key,
            value: entry.value,
          };
          if (entry.replaceOnly !== undefined) {
            nextEntry.replaceOnly = entry.replaceOnly;
          }
          return nextEntry;
        });

  /** 最终输出的查询参数变换对象。 */
  const next: DnrQueryTransform = {};
  if (removeParams !== undefined && (!stripEmpty || removeParams.length > 0)) {
    next.removeParams = stripEmpty ? uniqueOrdered(removeParams) : removeParams;
  }
  if (addOrReplaceParams !== undefined && (!stripEmpty || addOrReplaceParams.length > 0)) {
    next.addOrReplaceParams = addOrReplaceParams;
  }
  if (stripEmpty && next.removeParams === undefined && next.addOrReplaceParams === undefined) {
    // 关键步骤：避免剥离空数组后残留空的 `queryTransform: {}`。
    return undefined;
  }
  return next;
}

/**
 * 清理 `URLTransform`；严格保留 `port`/`path`/`query`/`fragment`/`username`/`password` 中的 `""` 清空语义。
 * @param transform 原始 URL 变换配置
 * @param stripEmpty 是否在保存归一化时剥离空 `queryTransform: {}`
 * @returns 清理后的 URL 变换副本
 */
function cloneUrlTransform(transform: DnrUrlTransform, stripEmpty: boolean): DnrUrlTransform {
  /** 原始记录视图，保留可能同时存在的互斥键供校验器识别。 */
  const raw = transform as unknown as Record<string, unknown>;
  /** 构造中的副本。 */
  const next: Record<string, unknown> = {};

  if (raw.scheme !== undefined) {
    next.scheme = typeof raw.scheme === 'string' ? raw.scheme.trim().toLowerCase() : raw.scheme;
  }
  if (raw.host !== undefined) {
    next.host = typeof raw.host === 'string' ? raw.host.trim().toLowerCase() : raw.host;
  }
  // 关键步骤：以下 6 个可清空字段不得 trim 或删除 `""`（port 也不 trim，确保 `' 80 '` 被校验拦截）。
  for (const field of DNR_TRANSFORM_CLEARABLE_FIELDS) {
    if (raw[field] !== undefined) {
      next[field] = raw[field];
    }
  }
  if (raw.queryTransform !== undefined) {
    if (isPlainRecord(raw.queryTransform)) {
      /** 清理后的查询参数变换对象。 */
      const cleaned = cloneQueryTransform(
        raw.queryTransform as unknown as DnrQueryTransform,
        stripEmpty,
      );
      if (cleaned !== undefined) {
        next.queryTransform = cleaned;
      }
    } else {
      next.queryTransform = raw.queryTransform;
    }
  }
  return next as unknown as DnrUrlTransform;
}

/**
 * 清理 `Redirect` 对象，保留互斥键以便校验器识别非法多选。
 * @param redirect 原始重定向配置
 * @param stripEmpty 是否执行保存级空值剥离
 * @returns 清理后的重定向副本
 */
function cloneRedirect(redirect: DnrRedirect, stripEmpty: boolean): DnrRedirect {
  /** 原始记录视图。 */
  const raw = redirect as unknown as Record<string, unknown>;
  /** 构造中的重定向副本。 */
  const next: Record<string, unknown> = {};

  if (raw.url !== undefined) {
    next.url = typeof raw.url === 'string' ? raw.url.trim() : raw.url;
  }
  if (raw.extensionPath !== undefined) {
    next.extensionPath =
      typeof raw.extensionPath === 'string' ? raw.extensionPath.trim() : raw.extensionPath;
  }
  if (raw.regexSubstitution !== undefined) {
    next.regexSubstitution =
      typeof raw.regexSubstitution === 'string'
        ? raw.regexSubstitution.trim()
        : raw.regexSubstitution;
  }
  if (raw.transform !== undefined) {
    next.transform = isPlainRecord(raw.transform)
      ? cloneUrlTransform(raw.transform as unknown as DnrUrlTransform, stripEmpty)
      : raw.transform;
  }
  return next as unknown as DnrRedirect;
}

/**
 * 清理 DNR 动作对象。
 * @param action 原始 DNR 动作
 * @param stripEmpty 是否执行保存级归一化（剥离 `remove.value` 与空 `queryTransform`）
 * @returns 清理后的动作副本
 */
function cloneDnrAction(action: DnrRuleAction, stripEmpty: boolean): DnrRuleAction {
  /** 原始记录视图，用于保留非法多余字段供校验器拦截。 */
  const raw = action as unknown as Record<string, unknown>;
  /** 构造中的动作副本。 */
  const next: Record<string, unknown> = { type: raw.type };

  if (raw.redirect !== undefined) {
    next.redirect = isPlainRecord(raw.redirect)
      ? cloneRedirect(raw.redirect as unknown as DnrRedirect, stripEmpty)
      : raw.redirect;
  }
  if (raw.requestHeaders !== undefined) {
    next.requestHeaders = Array.isArray(raw.requestHeaders)
      ? (raw.requestHeaders as DnrModifyHeaderInfo[]).map((item) =>
          isPlainRecord(item) ? cloneModifyHeaderInfo(item, stripEmpty) : item,
        )
      : raw.requestHeaders;
  }
  if (raw.responseHeaders !== undefined) {
    next.responseHeaders = Array.isArray(raw.responseHeaders)
      ? (raw.responseHeaders as DnrModifyHeaderInfo[]).map((item) =>
          isPlainRecord(item) ? cloneModifyHeaderInfo(item, stripEmpty) : item,
        )
      : raw.responseHeaders;
  }
  // 保留除已处理键外的任意多余键，避免静默吞掉非法字段。
  for (const [key, value] of Object.entries(raw)) {
    if (
      value !== undefined &&
      key !== 'type' &&
      key !== 'redirect' &&
      key !== 'requestHeaders' &&
      key !== 'responseHeaders'
    ) {
      next[key] = structuredClone(value);
    }
  }
  return next as unknown as DnrRuleAction;
}

/** 正向域名条件键名列表（空数组必须保留供校验器报错）。 */
const POSITIVE_DOMAIN_KEYS = [
  'initiatorDomains',
  'requestDomains',
  'topDomains',
  'domains',
] as const;

/** 反向排除域名条件键名列表（保存归一化时允许省略空数组）。 */
const EXCLUDED_DOMAIN_KEYS = [
  'excludedInitiatorDomains',
  'excludedRequestDomains',
  'excludedTopDomains',
  'excludedDomains',
] as const;

/**
 * 清理 DNR 条件对象。
 *
 * 关键语义：`excludedResourceTypes: []` 是唯一必须保留的空排除数组（代表不排除任何类型、含 `main_frame`），
 * 其余 `excluded*` 空数组在 `stripEmpty === true` 时省略为 `undefined`。
 * @param condition 原始 DNR 条件
 * @param stripEmpty 是否执行保存级归一化（去重并省略非 `excludedResourceTypes` 的空排除数组）
 * @returns 清理后的条件副本
 */
function cloneDnrCondition(condition: DnrRuleCondition, stripEmpty: boolean): DnrRuleCondition {
  /** 构造中的条件副本。 */
  const next: DnrRuleCondition = {};

  if (condition.urlFilter !== undefined) {
    next.urlFilter =
      typeof condition.urlFilter === 'string' ? condition.urlFilter.trim() : condition.urlFilter;
  }
  if (condition.regexFilter !== undefined) {
    next.regexFilter =
      typeof condition.regexFilter === 'string'
        ? condition.regexFilter.trim()
        : condition.regexFilter;
  }
  if (condition.isUrlFilterCaseSensitive !== undefined) {
    next.isUrlFilterCaseSensitive = condition.isUrlFilterCaseSensitive;
  }

  for (const key of POSITIVE_DOMAIN_KEYS) {
    /** 当前正向域名列表。 */
    const value = condition[key];
    if (value !== undefined) {
      /** 清理后的域名列表。 */
      const trimmed = Array.isArray(value) ? trimDomainList(value) : value;
      next[key] = stripEmpty && Array.isArray(trimmed) ? uniqueOrdered(trimmed) : trimmed;
    }
  }

  for (const key of EXCLUDED_DOMAIN_KEYS) {
    /** 当前反向排除域名列表。 */
    const value = condition[key];
    if (value !== undefined) {
      if (Array.isArray(value)) {
        /** 清理后的排除域名列表。 */
        const trimmed = trimDomainList(value);
        if (!stripEmpty || trimmed.length > 0) {
          next[key] = stripEmpty ? uniqueOrdered(trimmed) : trimmed;
        }
      } else {
        next[key] = value;
      }
    }
  }

  if (condition.domainType !== undefined) {
    next.domainType = condition.domainType;
  }
  if (condition.resourceTypes !== undefined) {
    next.resourceTypes =
      stripEmpty && Array.isArray(condition.resourceTypes)
        ? uniqueOrdered(condition.resourceTypes)
        : Array.isArray(condition.resourceTypes)
          ? [...condition.resourceTypes]
          : condition.resourceTypes;
  }
  if (condition.excludedResourceTypes !== undefined) {
    // 关键步骤：Chrome DNR 仅在 resourceTypes 与 excludedResourceTypes 同省时排除 main_frame；
    // 显式 `excludedResourceTypes: []` 表示匹配全部 15 类（含 main_frame），绝不可省略！
    next.excludedResourceTypes =
      stripEmpty && Array.isArray(condition.excludedResourceTypes)
        ? uniqueOrdered(condition.excludedResourceTypes)
        : Array.isArray(condition.excludedResourceTypes)
          ? [...condition.excludedResourceTypes]
          : condition.excludedResourceTypes;
  }
  if (condition.requestMethods !== undefined) {
    next.requestMethods =
      stripEmpty && Array.isArray(condition.requestMethods)
        ? uniqueOrdered(condition.requestMethods)
        : Array.isArray(condition.requestMethods)
          ? [...condition.requestMethods]
          : condition.requestMethods;
  }
  if (condition.excludedRequestMethods !== undefined) {
    if (Array.isArray(condition.excludedRequestMethods)) {
      if (!stripEmpty || condition.excludedRequestMethods.length > 0) {
        next.excludedRequestMethods = stripEmpty
          ? uniqueOrdered(condition.excludedRequestMethods)
          : [...condition.excludedRequestMethods];
      }
    } else {
      next.excludedRequestMethods = condition.excludedRequestMethods;
    }
  }
  if (condition.tabIds !== undefined) {
    next.tabIds =
      stripEmpty && Array.isArray(condition.tabIds)
        ? uniqueOrdered(condition.tabIds)
        : Array.isArray(condition.tabIds)
          ? [...condition.tabIds]
          : condition.tabIds;
  }
  if (condition.excludedTabIds !== undefined) {
    if (Array.isArray(condition.excludedTabIds)) {
      if (!stripEmpty || condition.excludedTabIds.length > 0) {
        next.excludedTabIds = stripEmpty
          ? uniqueOrdered(condition.excludedTabIds)
          : [...condition.excludedTabIds];
      }
    } else {
      next.excludedTabIds = condition.excludedTabIds;
    }
  }
  if (condition.responseHeaders !== undefined) {
    next.responseHeaders = Array.isArray(condition.responseHeaders)
      ? condition.responseHeaders.map((item) =>
          isPlainRecord(item) ? cloneHeaderInfo(item, stripEmpty) : item,
        )
      : condition.responseHeaders;
  }
  if (condition.excludedResponseHeaders !== undefined) {
    if (Array.isArray(condition.excludedResponseHeaders)) {
      if (!stripEmpty || condition.excludedResponseHeaders.length > 0) {
        next.excludedResponseHeaders = condition.excludedResponseHeaders.map((item) =>
          isPlainRecord(item) ? cloneHeaderInfo(item, stripEmpty) : item,
        );
      }
    } else {
      next.excludedResponseHeaders = condition.excludedResponseHeaders;
    }
  }

  return next;
}

/**
 * 按指定策略克隆并清理 `DnrNativeRule`。
 * @param dnr 原始 DNR 原生规则
 * @param stripEmpty 是否执行保存级归一化
 * @returns 清理后的 DNR 原生规则副本
 */
export function cloneDnrNativeRule(dnr: DnrNativeRule, stripEmpty: boolean): DnrNativeRule {
  /** 构造中的原生规则对象。 */
  const next: DnrNativeRule = {
    id: dnr.id,
    action: isPlainRecord(dnr.action)
      ? cloneDnrAction(dnr.action, stripEmpty)
      : dnr.action,
    condition: isPlainRecord(dnr.condition)
      ? cloneDnrCondition(dnr.condition, stripEmpty)
      : dnr.condition,
  };
  if (dnr.priority !== undefined) {
    next.priority = dnr.priority;
  }
  return next;
}

/**
 * 校验与导入前的轻量清理：trim 名称、头名、域名（转小写）与 `HeaderInfo.header`（转小写）。
 *
 * 刻意**不**剥离非法正向空数组、互斥键、`remove` 残留 `value`、空 `queryTransform: {}` 与 `""`，
 * 确保随后的 `validateDnrRuleDraft` 能准确报错。
 * @param rule 待清理的 DNR 规则
 * @returns 清理后的新副本，不修改入参
 */
export function trimDnrRuleFields(rule: DnrRule): DnrRule {
  return {
    id: rule.id,
    name: rule.name.trim(),
    enabled: rule.enabled,
    channel: rule.channel,
    dnr: cloneDnrNativeRule(rule.dnr, false),
  };
}

/**
 * 保存前归一化 DNR 规则：
 * - 省略 `undefined` 键与空 `queryTransform: {}`；
 * - 剥离 `remove` 操作残留的 `value`，为缺省值的 `set`/`append` 补齐 `""`；
 * - 省略除 `excludedResourceTypes` 外的空 `excluded*` 数组与空 `HeaderInfo.excludedValues`；
 * - **严格保留** `excludedResourceTypes: []`、`transform` 中的 `""` 清空值与 `HeaderInfo.values` 中的 `""`；
 * - 对域名、资源类型、请求方法、标签页 ID 去重并保持原顺序。
 * @param rule 待归一化的 DNR 规则
 * @returns 可安全校验与落库的新副本，不修改入参
 */
export function normalizeDnrRuleDraft(rule: DnrRule): DnrRule {
  return {
    id: rule.id,
    name: rule.name.trim(),
    enabled: rule.enabled,
    channel: rule.channel,
    dnr: cloneDnrNativeRule(rule.dnr, true),
  };
}

/**
 * 从全部分组中收集所有已被占用的合法正整数 `dnr.id`。
 * @param groups 规则分组列表
 * @returns 已占用的 DNR 数字 ID 集合
 */
function collectUsedDnrRuleIds(groups: readonly RuleGroup[]): Set<number> {
  /** 已占用的 DNR 数字 ID 集合。 */
  const used = new Set<number>();
  for (const group of groups) {
    for (const rule of group.rules) {
      if (
        isDnrRule(rule) &&
        Number.isSafeInteger(rule.dnr.id) &&
        rule.dnr.id >= DNR_MIN_RULE_ID &&
        rule.dnr.id <= DNR_MAX_INT32
      ) {
        used.add(rule.dnr.id);
      }
    }
  }
  return used;
}

/**
 * 在给定的已占用集合内分配下一个可用的全局唯一 DNR 数字 ID（确定性递增）。
 * @param used 已占用的 DNR 数字 ID 集合（调用方按需自行写入返回值）
 * @param minId 起始候选 ID，默认 `DNR_RULE_ID_OFFSET`（`1000`）
 * @returns 首个未占用的正整数 ID
 */
export function findNextAvailableDnrRuleId(
  used: ReadonlySet<number>,
  minId: number = DNR_RULE_ID_OFFSET,
): number {
  /** 钳位到合法正整数范围内的起始 ID。 */
  const start = Math.min(
    DNR_MAX_INT32,
    Math.max(DNR_MIN_RULE_ID, Number.isFinite(minId) ? Math.floor(minId) : DNR_RULE_ID_OFFSET),
  );
  for (let candidate = start; candidate <= DNR_MAX_INT32; candidate += 1) {
    if (!used.has(candidate)) {
      return candidate;
    }
  }
  for (let candidate = DNR_MIN_RULE_ID; candidate < start; candidate += 1) {
    if (!used.has(candidate)) {
      return candidate;
    }
  }
  throw new RangeError('No available declarativeNetRequest rule ID remaining');
}

/**
 * 为新建、复制、模板实例化或通道切换分配下一个全局唯一的 `dnr.id`（默认从 `1000` 起）。
 * @param groups 当前全部规则分组
 * @param minId 可选的起始 ID，默认 `DNR_RULE_ID_OFFSET`（`1000`）
 * @returns 未被任意分组中 DNR 规则占用的正整数 ID
 */
export function allocateNextDnrRuleId(
  groups: readonly RuleGroup[],
  minId: number = DNR_RULE_ID_OFFSET,
): number {
  return findNextAvailableDnrRuleId(collectUsedDnrRuleIds(groups), minId);
}
