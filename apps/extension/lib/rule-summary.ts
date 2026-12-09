import type { TFunction } from 'i18next';
import { getDnrRuleTarget, isAllUrlsRule } from '@req-freedom/core';
import type { DnrRule, DnrRuleAction, DnrRuleCondition, Rule, RuleHitAction } from '@req-freedom/shared';
import {
  DNR_DEFAULT_PRIORITY,
  DnrDomainType,
  DnrRuleActionType,
  DnrRuleTarget,
  getPagePatchActions,
  isDnrRule,
  isDocumentPagePatchRule,
} from '@req-freedom/shared';
import { formatRuleMethods, getLabels } from '@/lib/labels';

/** 单条动作徽标的展示摘要。 */
interface RuleActionBadgeSummary {
  /** 动作类型枚举值（用于配色与注册异常匹配）。 */
  action: RuleHitAction;
  /** 本地化动作展示文本（如「重定向 · URL 变换」）。 */
  label: string;
}

/** 规则列表 / Popup / 导入手风琴复用的通道感知摘要。 */
export interface RuleRowSummary {
  /** DNR 规则的非默认优先级（仅 `> 1` 时返回）。 */
  priority?: number;
  /** 是否为仅限 `session` 规则集的 DNR 规则（含 `tabIds` / `excludedTabIds`）。 */
  isSessionDnr: boolean;
  /** 动作徽标列表（DNR 固定 1 项，页面补丁可多项）。 */
  actions: RuleActionBadgeSummary[];
  /** 「匹配方式」列展示文本。 */
  matchModeLabel: string;
  /** 「请求方法」列完整展示文本。 */
  methodsLabel: string;
  /** Popup 等紧凑场景下的请求方法展示文本。 */
  methodsCompactLabel: string;
  /** 「匹配内容」列主展示文本。 */
  patternText: string;
  /** 「匹配内容」列悬停完整说明。 */
  patternTitle: string;
}

/** 单类列表条件在摘要中最多直接展开的条目数。 */
const MAX_INLINE_PREVIEW_ITEMS = 2;

/**
 * 截断列表并拼接剩余计数（如 `a.com, b.com +2`）。
 * @param items 原始文本项
 * @param t 当前语言翻译函数
 * @returns 紧凑列表摘要
 */
function formatCompactList(items: readonly (string | number)[], t: TFunction): string {
  if (items.length <= MAX_INLINE_PREVIEW_ITEMS) {
    return items.join(', ');
  }
  /** 保留直接展示的前几项。 */
  const head = items.slice(0, MAX_INLINE_PREVIEW_ITEMS).join(', ');
  /** 超出上限的剩余项数量。 */
  const rest = items.length - MAX_INLINE_PREVIEW_ITEMS;
  return `${head} ${t('ruleList.condition.extraCount', { count: rest })}`;
}

/**
 * 为 DNR `redirect` 动作生成子类型后缀文案。
 * @param action DNR 原生动作
 * @param t 当前语言翻译函数
 * @returns 子类型简短标签；非 `redirect` 返回 `undefined`
 */
function getRedirectSubtypeLabel(action: DnrRuleAction, t: TFunction): string | undefined {
  if (action.type !== DnrRuleActionType.Redirect) {
    return undefined;
  }
  /** 重定向分支对象。 */
  const { redirect } = action;
  if (redirect.regexSubstitution !== undefined) {
    return t('ruleList.redirectKind.regexSubstitution');
  }
  if (redirect.extensionPath !== undefined) {
    return t('ruleList.redirectKind.extensionPath');
  }
  if (redirect.transform !== undefined) {
    /** 是否仅包含 `queryTransform`（用于一眼辨识原参数注入迁移规则）。 */
    const keys = Object.entries(redirect.transform)
      .filter(([, value]) => value !== undefined)
      .map(([key]) => key);
    if (keys.length === 1 && keys[0] === 'queryTransform') {
      return t('ruleList.redirectKind.queryTransform');
    }
    return t('ruleList.redirectKind.transform');
  }
  return undefined;
}

/**
 * 收集 DNR 规则除 URL/方法外的补充条件摘要片段（供列表主文案回退与 `title` 悬停展示）。
 * @param condition DNR 原生条件
 * @param t 当前语言翻译函数
 * @returns 按阅读重要性排序的摘要片段数组
 */
function collectDnrConditionHighlights(condition: DnrRuleCondition, t: TFunction): string[] {
  /** 汇总的条件描述片段。 */
  const parts: string[] = [];
  if (condition.requestDomains && condition.requestDomains.length > 0) {
    parts.push(
      t('ruleList.condition.requestDomains', {
        value: formatCompactList(condition.requestDomains, t),
      }),
    );
  }
  if (condition.excludedRequestDomains && condition.excludedRequestDomains.length > 0) {
    parts.push(
      t('ruleList.condition.excludedRequestDomains', {
        value: formatCompactList(condition.excludedRequestDomains, t),
      }),
    );
  }
  /** 生效的正向发起方域名（兼容历史 `domains`）。 */
  const initiatorDomains = condition.initiatorDomains ?? condition.domains;
  if (initiatorDomains && initiatorDomains.length > 0) {
    parts.push(
      t('ruleList.condition.initiatorDomains', {
        value: formatCompactList(initiatorDomains, t),
      }),
    );
  }
  /** 生效的反向排除发起方域名（兼容历史 `excludedDomains`）。 */
  const excludedInitiatorDomains = condition.excludedInitiatorDomains ?? condition.excludedDomains;
  if (excludedInitiatorDomains && excludedInitiatorDomains.length > 0) {
    parts.push(
      t('ruleList.condition.excludedInitiatorDomains', {
        value: formatCompactList(excludedInitiatorDomains, t),
      }),
    );
  }
  if (condition.topDomains && condition.topDomains.length > 0) {
    parts.push(
      t('ruleList.condition.topDomains', {
        value: formatCompactList(condition.topDomains, t),
      }),
    );
  }
  if (condition.excludedTopDomains && condition.excludedTopDomains.length > 0) {
    parts.push(
      t('ruleList.condition.excludedTopDomains', {
        value: formatCompactList(condition.excludedTopDomains, t),
      }),
    );
  }
  if (condition.domainType === DnrDomainType.FirstParty) {
    parts.push(t('ruleList.condition.domainTypeFirstParty'));
  } else if (condition.domainType === DnrDomainType.ThirdParty) {
    parts.push(t('ruleList.condition.domainTypeThirdParty'));
  }
  if (condition.resourceTypes && condition.resourceTypes.length > 0) {
    parts.push(
      t('ruleList.condition.resourceTypes', {
        value: formatCompactList(condition.resourceTypes, t),
      }),
    );
  } else if (condition.excludedResourceTypes !== undefined) {
    parts.push(
      condition.excludedResourceTypes.length === 0
        ? t('ruleList.condition.allResourceTypes')
        : t('ruleList.condition.excludedResourceTypes', {
            value: formatCompactList(condition.excludedResourceTypes, t),
          }),
    );
  }
  if (condition.tabIds && condition.tabIds.length > 0) {
    parts.push(
      t('ruleList.condition.tabIds', {
        value: formatCompactList(condition.tabIds, t),
      }),
    );
  }
  if (condition.excludedTabIds && condition.excludedTabIds.length > 0) {
    parts.push(
      t('ruleList.condition.excludedTabIds', {
        value: formatCompactList(condition.excludedTabIds, t),
      }),
    );
  }
  if (condition.responseHeaders && condition.responseHeaders.length > 0) {
    parts.push(
      t('ruleList.condition.responseHeaders', {
        value: formatCompactList(condition.responseHeaders.map((item) => item.header), t),
      }),
    );
  }
  if (condition.excludedResponseHeaders && condition.excludedResponseHeaders.length > 0) {
    parts.push(
      t('ruleList.condition.excludedResponseHeaders', {
        value: formatCompactList(condition.excludedResponseHeaders.map((item) => item.header), t),
      }),
    );
  }
  return parts;
}

/**
 * 格式化任意规则（DNR 或 PagePatch）的请求方法展示文本。
 * @param t 当前语言翻译函数
 * @param rule 业务规则
 * @param compact 是否使用 Popup 等紧凑格式
 * @returns 本地化请求方法摘要
 */
export function formatRuleMethodsSummary(t: TFunction, rule: Rule, compact = false): string {
  if (!isDnrRule(rule)) {
    return isDocumentPagePatchRule(rule)
      ? t('ruleList.methods.document')
      : formatRuleMethods(t, rule.pagePatch.condition.methods ?? []);
  }
  /** DNR 原生条件对象。 */
  const { requestMethods, excludedRequestMethods } = rule.dnr.condition;
  if (requestMethods && requestMethods.length > 0) {
    return requestMethods.map((method) => method.toUpperCase()).join(' / ');
  }
  if (excludedRequestMethods && excludedRequestMethods.length > 0) {
    /** 大写拼接后的排除方法列表。 */
    const joined = excludedRequestMethods.map((method) => method.toUpperCase()).join(' / ');
    return t(compact ? 'ruleList.methods.excludedShort' : 'ruleList.methods.excluded', {
      methods: joined,
    });
  }
  return t('ruleEditor.methodPicker.all');
}

/**
 * 生成 `DnrRule` 的展示摘要。
 * @param t 当前语言翻译函数
 * @param rule DNR 业务规则
 * @returns 完整行摘要
 */
function summarizeDnrRule(t: TFunction, rule: DnrRule): RuleRowSummary {
  /** 本地化枚举文案集合。 */
  const labels = getLabels(t);
  /** 原生 DNR 规则对象。 */
  const { dnr } = rule;
  /** 原生 DNR 条件对象。 */
  const { condition, action } = dnr;
  /** 基础动作名称。 */
  const baseActionLabel = labels.RULE_ACTION_TYPE_LABELS[action.type];
  /** 重定向子类型后缀（如有）。 */
  const redirectSubtype = getRedirectSubtypeLabel(action, t);
  /** 除 URL/方法外的条件摘要片段。 */
  const highlights = collectDnrConditionHighlights(condition, t);
  /** URL 过滤表达式（`regexFilter` 或 `urlFilter`）。 */
  const urlPattern = condition.regexFilter ?? condition.urlFilter;
  /** 「匹配方式」列文案。 */
  const matchModeLabel =
    condition.regexFilter !== undefined
      ? t('ruleList.matchMode.regexFilter')
      : condition.urlFilter !== undefined
        ? t('ruleList.matchMode.urlFilter')
        : highlights.length > 0
          ? t('ruleList.matchMode.conditions')
          : t('ruleEditor.matchMode.allUrls');

  /** 「匹配内容」列主文案。 */
  let patternText: string;
  if (urlPattern !== undefined) {
    patternText =
      highlights.length > 0
        ? `${urlPattern} (${t('ruleList.condition.extraCount', { count: highlights.length })})`
        : urlPattern;
  } else if (highlights.length > 0) {
    /** 首个条件片段。 */
    const firstHighlight = highlights[0] ?? '';
    patternText =
      highlights.length > 1
        ? `${firstHighlight} (${t('ruleList.condition.extraCount', { count: highlights.length - 1 })})`
        : firstHighlight;
  } else {
    patternText = t('ruleList.condition.allUrls');
  }

  /** 悬停 `title` 展示的完整条件列表。 */
  const titleParts = urlPattern !== undefined ? [urlPattern, ...highlights] : highlights;
  return {
    ...(dnr.priority !== undefined && dnr.priority > DNR_DEFAULT_PRIORITY
      ? { priority: dnr.priority }
      : {}),
    isSessionDnr: getDnrRuleTarget(dnr) === DnrRuleTarget.Session,
    actions: [
      {
        action: action.type,
        label: redirectSubtype ? `${baseActionLabel} · ${redirectSubtype}` : baseActionLabel,
      },
    ],
    matchModeLabel,
    methodsLabel: formatRuleMethodsSummary(t, rule, false),
    methodsCompactLabel: formatRuleMethodsSummary(t, rule, true),
    patternText,
    patternTitle: titleParts.length > 0 ? titleParts.join(' · ') : t('ruleList.condition.allUrls'),
  };
}

/**
 * 为任意规则（`DnrRule` 或 `PagePatchRule`）生成通道感知的列表展示摘要。
 * @param t 当前语言翻译函数
 * @param rule 业务规则
 * @returns 统一的只读展示摘要
 */
export function summarizeRule(t: TFunction, rule: Rule): RuleRowSummary {
  if (isDnrRule(rule)) {
    return summarizeDnrRule(t, rule);
  }
  /** 本地化枚举文案集合。 */
  const labels = getLabels(t);
  /** 页面补丁匹配条件。 */
  const { condition } = rule.pagePatch;
  /** 页面补丁规则格式化后的请求方法文案（文档注入无 `methods` 字段）。 */
  const methods = formatRuleMethodsSummary(t, rule, false);
  return {
    isSessionDnr: false,
    actions: getPagePatchActions(rule).map((action) => ({
      action: action.type,
      label: labels.RULE_ACTION_TYPE_LABELS[action.type],
    })),
    matchModeLabel: isAllUrlsRule(condition)
      ? t('ruleEditor.matchMode.allUrls')
      : labels.MATCH_TYPE_LABELS[condition.matchType],
    methodsLabel: methods,
    methodsCompactLabel: methods,
    patternText: condition.pattern,
    patternTitle: condition.pattern,
  };
}

/**
 * 提取一条规则用于关键词搜索的全部文本片段（按通道分别提取，避免读取不存在的混合字段）。
 *
 * - `PagePatchRule`：名称 + `pattern`；
 * - `DnrRule`：名称、动作类型、`urlFilter`、`regexFilter`、各类 `*Domains`、
 *   重定向目标与 `transform` 字段、Header 名称、资源类型、请求方法及响应头条件名称（不索引内部 `dnr.id`）。
 * @param rule 业务规则
 * @returns 待匹配的字符串列表（调用方负责小写归一化）
 */
export function getRuleSearchTokens(rule: Rule): string[] {
  if (!isDnrRule(rule)) {
    return [rule.name, rule.pagePatch.target, rule.pagePatch.condition.pattern];
  }
  /** DNR 原生规则配置。 */
  const { action, condition } = rule.dnr;
  /** 收集的搜索索引片段。 */
  const tokens: string[] = [rule.name, action.type];

  if (condition.urlFilter !== undefined) tokens.push(condition.urlFilter);
  if (condition.regexFilter !== undefined) tokens.push(condition.regexFilter);
  for (const list of [
    condition.requestDomains,
    condition.excludedRequestDomains,
    condition.initiatorDomains,
    condition.excludedInitiatorDomains,
    condition.topDomains,
    condition.excludedTopDomains,
    condition.domains,
    condition.excludedDomains,
    condition.resourceTypes,
    condition.excludedResourceTypes,
    condition.requestMethods,
    condition.excludedRequestMethods,
  ]) {
    if (list) tokens.push(...list);
  }
  if (condition.tabIds) tokens.push(...condition.tabIds.map(String));
  if (condition.excludedTabIds) tokens.push(...condition.excludedTabIds.map(String));
  if (condition.responseHeaders) {
    tokens.push(...condition.responseHeaders.map((item) => item.header));
  }
  if (condition.excludedResponseHeaders) {
    tokens.push(...condition.excludedResponseHeaders.map((item) => item.header));
  }

  if (action.type === DnrRuleActionType.Redirect) {
    /** 重定向配置对象。 */
    const { redirect } = action;
    if (redirect.url) tokens.push(redirect.url);
    if (redirect.extensionPath) tokens.push(redirect.extensionPath);
    if (redirect.regexSubstitution) tokens.push(redirect.regexSubstitution);
    if (redirect.transform) {
      /** URL 变换配置对象。 */
      const { transform } = redirect;
      if (transform.scheme) tokens.push(transform.scheme);
      if (transform.host) tokens.push(transform.host);
      if (transform.port) tokens.push(transform.port);
      if (transform.path) tokens.push(transform.path);
      if (transform.fragment) tokens.push(transform.fragment);
      if (transform.query) tokens.push(transform.query);
      if (transform.queryTransform?.removeParams) {
        tokens.push(...transform.queryTransform.removeParams);
      }
      if (transform.queryTransform?.addOrReplaceParams) {
        tokens.push(...transform.queryTransform.addOrReplaceParams.map((item) => item.key));
      }
    }
  } else if (action.type === DnrRuleActionType.ModifyHeaders) {
    if (action.requestHeaders) {
      tokens.push(...action.requestHeaders.map((item) => item.header));
    }
    if (action.responseHeaders) {
      tokens.push(...action.responseHeaders.map((item) => item.header));
    }
  }

  return tokens;
}
