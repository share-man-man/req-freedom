import type { DnrRegistrationIssues, DnrRule, DnrRuleTarget } from '@req-freedom/shared';
import {
  DNR_DEFAULT_PRIORITY,
  DnrRegistrationIssueCode,
  LOG_PREFIX,
  hasResponseHeaderCondition,
} from '@req-freedom/shared';
import { getDnrRuleTarget, type CompiledDnrEntry, type DnrRuleIdConflict } from '@req-freedom/core';
import { toChromeDnrRule, type ChromeDnrRule } from './dnr';

/** `updateDynamicRules` / `updateSessionRules` 共用的更新入参。 */
export interface DnrUpdateArg {
  /** 需要移除的 DNR 规则 ID。 */
  removeRuleIds?: number[];
  /** 需要新增的 DNR 规则。 */
  addRules?: ChromeDnrRule[];
}

/**
 * 一次 DNR 提交的结果。
 *
 * 「注册成功了什么」必须与「打算注册什么」分开：浏览器会拒绝非法或高版本字段规则，
 * 被拒的规则不会执行，命中预测与界面提示都要以这份实际结果为准。
 */
export interface DnrCommitResult {
  /** 实际注册成功的 DNR 编译条目列表。 */
  registeredEntries: CompiledDnrEntry[];
  /** 各业务规则注册失败的结构化记录。 */
  issues: DnrRegistrationIssues;
  /** 是否因与浏览器当前已注册规则完全一致而跳过本次 `update*Rules` IPC。 */
  skipped: boolean;
}

/** `commitDnr` 的可选控制参数。 */
export interface CommitDnrOptions {
  /** 为 `true` 时忽略结构 diff，强制执行 `update*Rules`（如浏览器冷启动或扩展更新后恢复 session 规则）。 */
  force?: boolean;
}

/** 识别低版本 Chrome 不支持高版本 DNR 条件字段的 schema 报错模式。 */
const UNSUPPORTED_PROPERTY_PATTERN =
  /(?:unexpected|unknown|unrecognized)\s+(?:property|key|parameter)|\binvalid\s+parameter\b/i;

/** 仅存在于 `condition` 上的高版本条件字段名称模式（`excludedResponseHeaders` 128+、`topDomains`/`excludedTopDomains` 145+）。 */
const CONDITION_ONLY_HIGH_VERSION_FIELD_PATTERN =
  /\b(?:topdomains|excludedtopdomains|excludedresponseheaders)\b/i;

/** `responseHeaders` 字段名称模式（同时存在于 `action` 与 `condition`，需结合上下文与条目条件区分）。 */
const RESPONSE_HEADERS_FIELD_PATTERN = /\bresponseheaders\b/i;

/** 明确指向 `action.responseHeaders` 的报错模式，防止 `modifyHeaders` 常规错误被误判为低版本不支持。 */
const ACTION_RESPONSE_HEADERS_PATTERN =
  /\baction\.responseheaders\b|property\s+['"]action['"][\s\S]*\bresponseheaders\b/i;

/** 识别 RE2 正则语法或内存上限错误的报错模式。 */
const INVALID_REGEX_PATTERN =
  /(?:regex|regular\s+expression|re2|more\s+complex|memory\s+limit)/i;

/** 识别规则数量配额超限的报错模式。 */
const QUOTA_EXCEEDED_PATTERN =
  /(?:quota|maximum\s+number|max_number_of_|exceeded.*rule|rule\s+limit|unsafe\s+.*rules)/i;

/** 识别重复 DNR 规则 ID 的报错模式。 */
const DUPLICATE_ID_PATTERN = /(?:unique\s+id|duplicate.*id|same\s+id|already\s+exists)/i;

/**
 * 将未知异常对象转为稳定可读的错误字符串。
 * @param error 捕获到的异常值
 * @returns 可展示与存储的错误信息文本
 */
function formatDnrErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim() !== '') {
    return error.message;
  }
  return String(error);
}

/**
 * 判断一条编译条目是否包含需要较高 Chrome 版本的条件字段。
 * @param entry DNR 编译条目
 * @returns 使用了 `topDomains` / `excludedTopDomains`（145+）或 `responseHeaders` / `excludedResponseHeaders`（128+）时返回 true
 */
function usesHighVersionCondition(entry: CompiledDnrEntry): boolean {
  /** 原生 DNR 条件对象。 */
  const condition = entry.dnrRule.condition;
  /** 是否配置了顶层域名条件（Chrome 145+）。 */
  const hasTopDomain =
    (condition.topDomains !== undefined && condition.topDomains.length > 0) ||
    (condition.excludedTopDomains !== undefined && condition.excludedTopDomains.length > 0);
  return hasTopDomain || hasResponseHeaderCondition(condition);
}

/**
 * 按浏览器报错文本与规则特征归类 DNR 注册失败原因。
 *
 * 低版本 Chrome 遇到 `responseHeaders`（128+）或 `topDomains`（145+）时会抛出 schema 异常；
 * 绝不静默剥离条件字段（会放宽匹配范围造成误拦），而是逐条隔离并标记 `UnsupportedChromeVersion`。
 * @param error 浏览器抛出的错误对象
 * @param entry 可选的失败编译条目，用于辅助判断是否命中高版本条件字段
 * @returns 结构化错误分类码
 */
export function classifyDnrRegistrationError(
  error: unknown,
  entry?: CompiledDnrEntry,
): DnrRegistrationIssueCode {
  /** 浏览器原始报错文本。 */
  const message = formatDnrErrorMessage(error);
  /** 是否属于低版本 Chrome 的 schema 未知属性报错（显式排除 `action.responseHeaders` 报错）。 */
  const isUnsupportedSchemaError =
    UNSUPPORTED_PROPERTY_PATTERN.test(message) && !ACTION_RESPONSE_HEADERS_PATTERN.test(message);
  if (isUnsupportedSchemaError) {
    /** 报错文本是否提及仅属于 `condition` 的高版本字段。 */
    const mentionsConditionOnlyField = CONDITION_ONLY_HIGH_VERSION_FIELD_PATTERN.test(message);
    /** 报错文本是否提及 `responseHeaders`（需区分 `condition` 与 `action`）。 */
    const mentionsResponseHeaders = RESPONSE_HEADERS_FIELD_PATTERN.test(message);
    if (entry !== undefined) {
      if (mentionsResponseHeaders && !mentionsConditionOnlyField) {
        if (hasResponseHeaderCondition(entry.dnrRule.condition)) {
          return DnrRegistrationIssueCode.UnsupportedChromeVersion;
        }
      } else if (usesHighVersionCondition(entry)) {
        return DnrRegistrationIssueCode.UnsupportedChromeVersion;
      }
    } else if (
      mentionsConditionOnlyField ||
      (mentionsResponseHeaders && /\bcondition\b/i.test(message))
    ) {
      return DnrRegistrationIssueCode.UnsupportedChromeVersion;
    }
  }
  if (DUPLICATE_ID_PATTERN.test(message)) {
    return DnrRegistrationIssueCode.DuplicateRuleId;
  }
  if (INVALID_REGEX_PATTERN.test(message)) {
    return DnrRegistrationIssueCode.InvalidRegex;
  }
  if (QUOTA_EXCEEDED_PATTERN.test(message)) {
    return DnrRegistrationIssueCode.QuotaExceeded;
  }
  return DnrRegistrationIssueCode.RegistrationRejected;
}

/**
 * 递归规范化任意 JSON 值以便稳定比较（键名按字典序排列、忽略 `undefined` 属性，严格保留 `""` 与 `[]`）。
 * @param value 待规范化的值
 * @returns 键序稳定的等价结构
 */
function canonicalizeJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeJsonValue);
  }
  if (value !== null && typeof value === 'object') {
    /** 按字典序排序后的对象键值对。 */
    const sortedEntries = Object.entries(value as Record<string, unknown>)
      .filter(([, entryValue]) => entryValue !== undefined)
      .sort(([leftKey], [rightKey]) => leftKey.localeCompare(rightKey));
    /** 键序稳定后的新对象。 */
    const normalized: Record<string, unknown> = {};
    for (const [key, entryValue] of sortedEntries) {
      normalized[key] = canonicalizeJsonValue(entryValue);
    }
    return normalized;
  }
  return value;
}

/**
 * 将 `ChromeDnrRule` 归一化为 diff 比较形态，消除 Chrome 读回默认字段引起的伪差异。
 *
 * Chrome `getDynamicRules()` / `getSessionRules()` 会把省略的 `priority` 补回 `1`，
 * 在有 URL / 正则条件时也可能把省略的 `isUrlFilterCaseSensitive` 补回 `false`。
 * 注意：`excludedResourceTypes: []` 与 `undefined` 语义完全不同，此处严格区分不得合并。
 * @param rule Chrome DNR 原生规则
 * @returns 可用于稳定序列化的归一化规则对象
 */
function normalizeRuleForDiff(rule: ChromeDnrRule): unknown {
  /** 克隆后的条件对象，仅对 Chrome 123+ 等价缺省值做显式补齐。 */
  const conditionRecord: Record<string, unknown> = { ...rule.condition };
  /** 是否存在 URL 或正则过滤条件。 */
  const hasUrlPattern =
    rule.condition.urlFilter !== undefined || rule.condition.regexFilter !== undefined;
  if (hasUrlPattern && conditionRecord.isUrlFilterCaseSensitive === undefined) {
    conditionRecord.isUrlFilterCaseSensitive = false;
  }
  return canonicalizeJsonValue({
    id: rule.id,
    priority: rule.priority ?? DNR_DEFAULT_PRIORITY,
    action: rule.action,
    condition: conditionRecord,
  });
}

/**
 * 判断浏览器当前已注册规则列表与目标规则列表是否结构等价（忽略顺序与 `undefined` 键）。
 * @param existing `getDynamicRules()` / `getSessionRules()` 返回的当前规则
 * @param desired 本轮待提交的目标规则
 * @returns 完全一致时返回 true
 */
export function areChromeDnrRulesEqual(
  existing: readonly ChromeDnrRule[],
  desired: readonly ChromeDnrRule[],
): boolean {
  if (existing.length !== desired.length) {
    return false;
  }
  /** 按规则 ID 升序排列的已注册规则。 */
  const sortedExisting = [...existing].sort((left, right) => left.id - right.id);
  /** 按规则 ID 升序排列的目标规则。 */
  const sortedDesired = [...desired].sort((left, right) => left.id - right.id);
  return (
    JSON.stringify(sortedExisting.map(normalizeRuleForDiff)) ===
    JSON.stringify(sortedDesired.map(normalizeRuleForDiff))
  );
}

/**
 * 将 `compileChromeDnrRuleSets` 产出的同规则集重号冲突转为 `DnrRegistrationIssues`。
 * @param conflicts 同规则集 `dnr.id` 冲突列表
 * @param rulesById 按业务规则 ID 索引的 `DnrRule` 映射
 * @returns 可直接合并进同步结果的失败记录表
 */
export function buildConflictIssues(
  conflicts: readonly DnrRuleIdConflict[],
  rulesById: ReadonlyMap<string, DnrRule>,
): DnrRegistrationIssues {
  /** 汇总后的冲突失败记录。 */
  const issues: DnrRegistrationIssues = {};
  for (const conflict of conflicts) {
    for (const duplicateRuleId of conflict.duplicateRuleIds) {
      /** 被隔离的重复规则。 */
      const duplicateRule = rulesById.get(duplicateRuleId);
      if (!duplicateRule) {
        continue;
      }
      /** 冲突所属的目标规则集。 */
      const target =
        conflict.target === 'global' ? getDnrRuleTarget(duplicateRule.dnr) : conflict.target;
      issues[duplicateRuleId] = {
        action: duplicateRule.dnr.action.type,
        code: DnrRegistrationIssueCode.DuplicateRuleId,
        dnrId: conflict.dnrId,
        target,
        message: `Duplicate declarativeNetRequest rule ID #${conflict.dnrId} (${target})`,
      };
    }
  }
  return issues;
}

/**
 * 当整个 dynamic 或 session 规则集同步请求抛出未捕获异常时，为该规则集全部条目生成失败记录。
 *
 * 修复此前 `Promise.allSettled` 中整支 `rejected` 仅打印日志、UI 静默无提示的缺陷。
 * @param entries 该规则集原本打算提交的全部条目
 * @param target 目标规则集（`dynamic` / `session`）
 * @param reason 拒绝原因
 * @returns 按业务规则 ID 索引的失败记录表
 */
export function buildRuleSetSyncFailureIssues(
  entries: readonly CompiledDnrEntry[],
  target: DnrRuleTarget,
  reason: unknown,
): DnrRegistrationIssues {
  /** 格式化后的底层错误消息。 */
  const message = formatDnrErrorMessage(reason);
  /** 整集失败的记录表。 */
  const issues: DnrRegistrationIssues = {};
  for (const entry of entries) {
    issues[entry.ruleId] = {
      action: entry.actionType,
      code: DnrRegistrationIssueCode.RuleSetSyncFailed,
      dnrId: entry.dnrRule.id,
      target,
      message,
    };
  }
  return issues;
}

/**
 * 将编译好的 entries 提交到指定 DNR 存储（`dynamic` 或 `session`）。
 *
 * 1. 默认先与 `getRules()` 做结构 diff，一致时直接跳过 `update*Rules` IPC（避免 SW 唤醒抖动）；
 * 2. 有变化时优先整批原子提交；
 * 3. 若整批失败（含低版本 Chrome 遇到高版本条件字段），**绝不静默剥离字段**，先清除旧规则再逐条注册以隔离非法规则。
 * @param getRules 读取当前已注册规则的函数
 * @param update 执行更新的 API（`updateDynamicRules` / `updateSessionRules`）
 * @param entries 待注册的 DNR 编译条目列表
 * @param target 目标规则集（`dynamic` / `session`）
 * @param options 可选控制项（如 `force: true` 跳过 diff）
 * @returns 本次提交实际注册成功的条目、失败记录与是否跳过标记
 */
export async function commitDnr(
  getRules: () => Promise<ChromeDnrRule[]>,
  update: (arg: DnrUpdateArg) => Promise<void>,
  entries: readonly CompiledDnrEntry[],
  target: DnrRuleTarget,
  options?: CommitDnrOptions,
): Promise<DnrCommitResult> {
  /** 当前已注册的规则快照。 */
  const existing = await getRules();
  /** 本轮需要注册的原生规则列表（经 `toChromeDnrRule` 静态兼容校验）。 */
  const addRules = entries.map((entry) => toChromeDnrRule(entry.dnrRule));

  // 关键步骤：SW 常规唤醒且规则完全一致时跳过 update*Rules，减少 IPC 与无谓重载。
  if (!options?.force && areChromeDnrRulesEqual(existing, addRules)) {
    return {
      registeredEntries: [...entries],
      issues: {},
      skipped: true,
    };
  }

  /** 需要移除的旧规则 ID 列表。 */
  const removeRuleIds = existing.map((rule) => rule.id);
  try {
    await update({ removeRuleIds, addRules });
    return {
      registeredEntries: [...entries],
      issues: {},
      skipped: false,
    };
  } catch (error) {
    console.error(
      `${LOG_PREFIX} 整批同步 ${target} DNR 规则失败，降级为逐条注册以隔离非法规则：`,
      error,
    );
    // 先整批清除旧规则（仅移除、不新增，通常不会失败）。
    if (removeRuleIds.length > 0) {
      try {
        await update({ removeRuleIds });
      } catch (removeError) {
        console.error(`${LOG_PREFIX} 清除旧 ${target} DNR 规则失败：`, removeError);
      }
    }
    /** 逐条注册成功的条目，用于回填观测快照。 */
    const succeeded: CompiledDnrEntry[] = [];
    /** 逐条注册失败的结构化记录，用于发布到 storage.session 供界面提示。 */
    const issues: DnrRegistrationIssues = {};
    // 关键步骤：逐条添加，非法或低版本不支持的规则原样失败并隔离，其余规则照常生效。
    for (const entry of entries) {
      try {
        await update({ addRules: [toChromeDnrRule(entry.dnrRule)] });
        succeeded.push(entry);
      } catch (addError) {
        console.warn(
          `${LOG_PREFIX} 规则「${entry.ruleName}」(#${entry.dnrRule.id}) 注册失败，已跳过：`,
          addError,
        );
        issues[entry.ruleId] = {
          action: entry.actionType,
          code: classifyDnrRegistrationError(addError, entry),
          dnrId: entry.dnrRule.id,
          target,
          message: formatDnrErrorMessage(addError),
        };
      }
    }
    return {
      registeredEntries: succeeded,
      issues,
      skipped: false,
    };
  }
}

/**
 * 合并多套 DNR 规则集的提交结果与预检/整集异常记录。
 * @param results 各规则集的提交结果
 * @param extraIssues 预检冲突或整集失败产生的额外失败记录
 * @returns 合并后的成功条目与完整失败记录
 */
export function mergeCommitResults(
  results: readonly DnrCommitResult[],
  extraIssues: DnrRegistrationIssues = {},
): DnrCommitResult {
  /** 合并后的成功条目列表。 */
  const registeredEntries: CompiledDnrEntry[] = [];
  /** 合并后的失败记录表。 */
  const issues: DnrRegistrationIssues = { ...extraIssues };
  /** 是否所有参与合并的规则集均跳过提交。 */
  let allSkipped = true;
  for (const result of results) {
    registeredEntries.push(...result.registeredEntries);
    Object.assign(issues, result.issues);
    if (!result.skipped) {
      allSkipped = false;
    }
  }
  return {
    registeredEntries,
    issues,
    skipped: allSkipped,
  };
}
