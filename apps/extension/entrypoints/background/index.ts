import { browser } from 'wxt/browser';
import type {
  DnrRegistrationIssues,
  DnrRule,
  McpTabInfo,
  RuleHit,
  RuntimeMessage,
  ScopeContext,
} from '@req-freedom/shared';
import {
  DnrRuleTarget,
  LOG_PREFIX,
  RUNTIME_MSG_CLEAR_RULE_HITS,
  RUNTIME_MSG_GET_RULE_HIT_LOG,
  RUNTIME_MSG_GET_RULE_HIT_SUMMARY,
  RUNTIME_MSG_GET_SCOPE_CONTEXT,
  RUNTIME_MSG_LIST_RULE_HIT_TABS,
  RUNTIME_MSG_MCP_RECONNECT,
  RUNTIME_MSG_RULE_HIT,
  RUNTIME_MSG_SCOPE_CONTEXT_CHANGED,
  RuleExecutionChannel,
  STORAGE_KEY_DNR_ISSUES,
  STORAGE_KEY_ENABLED,
  STORAGE_KEY_GROUPS,
  STORAGE_KEY_MCP_SETTINGS,
  hasResponseHeaderCondition,
  isPlainRecord,
} from '@req-freedom/shared';
import {
  collectActiveRules,
  filterRulesByChannel,
  parseHits,
  type CompiledDnrEntry,
} from '@req-freedom/core';
import {
  initActionIcon,
  setActionIconEnabled,
  setActionIconState,
} from '@/runtime/background/action-icon';
import { setActiveDnrRules } from '@/runtime/dnr/active-rules-cache';
import { compileChromeDnrRuleSets } from '@/runtime/dnr/dnr';
import {
  buildConflictIssues,
  buildRuleSetSyncFailureIssues,
  commitDnr,
  mergeCommitResults,
  type DnrCommitResult,
} from '@/runtime/dnr/dnr-commit';
import {
  forgetTab,
  initRuleHitObserver,
  syncResponseHeadersListener,
  syncSubResourceListener,
} from '@/runtime/dnr/dnr-observer';
import {
  clearHits,
  dropTab,
  getHitLog,
  getHitSummary,
  hasAppliedHits,
  listHitTabs,
  recordHits,
  restoreHits,
} from '@/runtime/background/rule-hit-store';
import {
  listSseDebugSessions,
  sendNextSseDebugSession,
} from '@/lib/clients/sse-debug-client';
import {
  commitConfiguration,
  redoConfiguration,
  undoConfiguration,
} from '@/lib/configuration-history';
import { getMcpSettings, parseMcpBridgeSettings } from '@/lib/mcp-storage';
import { queryAllTabs } from '@/lib/scope';
import { getDnrIssues, getEnabled, getGroups } from '@/lib/storage';
import { ExtensionMcpBridgeClient } from '@/runtime/mcp/mcp-bridge-client';

/** `syncDnrRuleSets` 的可选控制参数。 */
interface SyncDnrRuleSetsOptions {
  /** 是否跳过 `dynamic` 规则集 diff 并强制提交。 */
  forceDynamic?: boolean;
  /** 是否跳过 `session` 规则集 diff 并强制提交（用于浏览器冷启动 / 扩展更新恢复）。 */
  forceSession?: boolean;
}

/** 串行化 DNR 同步，避免并发的规则集提交互相覆盖。 */
let dnrSyncChain: Promise<unknown> = Promise.resolve();

/** 串行化工具栏图标刷新，避免快速切换全局开关时旧状态后写入。 */
let actionIconSyncChain: Promise<unknown> = Promise.resolve();

/**
 * 开发构建启动时按需导入 Request Lab 配置。
 * @returns 导入任务完成后的 Promise。
 */
async function initializeDevelopmentConfiguration(): Promise<void> {
  /** 仅会进入开发产物的配置导入模块。 */
  const { importRequestLabConfiguration } = await import('@/runtime/background/dev-configuration');
  /** 本次是否因 fixture 变化而写入配置。 */
  const imported = await importRequestLabConfiguration();
  if (imported) {
    console.info(`${LOG_PREFIX} 已自动导入 Request Lab 开发配置。`);
  }
}

/**
 * 记录一批命中并把徽标刷新为最新状态。
 * @param tabId 命中发生的标签页
 * @param hits 本次产生的命中
 */
function applyRuleHits(tabId: number, hits: RuleHit[]): void {
  recordHits(tabId, hits);
  void setActionIconState(tabId, hasAppliedHits(tabId));
}

/**
 * 按最新全局开关与命中记录刷新所有标签页的工具栏徽标。
 * @returns 本轮刷新完成后的 Promise
 */
function syncActionIcons(): Promise<void> {
  /** 排在上一轮刷新之后执行的本轮任务。 */
  const synchronization = actionIconSyncChain.then(async () => {
    /** 最新全局开关状态。 */
    const enabled = await getEnabled();
    await setActionIconEnabled(enabled);

    /** 当前所有标签页，用于覆盖已存在的逐页徽标状态。 */
    const tabs = await queryAllTabs();
    await Promise.all(
      tabs.map((tab) =>
        tab.id === undefined
          ? Promise.resolve()
          : setActionIconState(tab.id, hasAppliedHits(tab.id)),
      ),
    );
  });
  actionIconSyncChain = synchronization.catch(() => undefined);
  return synchronization;
}

/**
 * 读取当前生效的 DNR 通道规则（全局停用时视为空）。
 * @returns 当前生效且走 DNR 通道的业务规则
 */
async function loadActiveDnrRules(): Promise<DnrRule[]> {
  /** 全局开关状态。 */
  const enabled = await getEnabled();
  if (!enabled) {
    return [];
  }
  return filterRulesByChannel(collectActiveRules(await getGroups()), RuleExecutionChannel.Dnr);
}

/**
 * 把注册失败记录写入 `storage.session`，供扩展页面直接订阅展示。
 * @param issues 本轮同步的注册失败记录
 * @returns 写入完成后的 Promise
 */
async function publishDnrIssues(issues: DnrRegistrationIssues): Promise<void> {
  try {
    await browser.storage.session.set({ [STORAGE_KEY_DNR_ISSUES]: issues });
  } catch (error) {
    console.error(`${LOG_PREFIX} 写入 DNR 注册失败记录失败：`, error);
  }
}

/**
 * 根据生效条目列表按需同步 `webRequest` 子资源与响应头监听器。
 * @param entries 当前生效（或乐观预测）的 DNR 编译条目列表
 */
function syncObserverListeners(entries: readonly CompiledDnrEntry[]): void {
  /** 是否存在需要在 `onBeforeRequest` 阶段评估的子资源规则。 */
  const hasRequestStageRules = entries.some(
    (entry) => !hasResponseHeaderCondition(entry.dnrRule.condition),
  );
  /** 是否存在需要在 `onHeadersReceived` 阶段评估的响应头条件规则（Chrome 128+）。 */
  const hasResponseStageRules = entries.some((entry) =>
    hasResponseHeaderCondition(entry.dnrRule.condition),
  );
  syncSubResourceListener(hasRequestStageRules);
  syncResponseHeadersListener(hasResponseStageRules);
}

/**
 * 同步 `dynamic` DNR 规则集。
 * @param entries 待提交的动态规则条目
 * @param force 是否跳过 diff 强制提交
 * @returns 动态规则集提交结果
 */
function syncDynamicRules(
  entries: readonly CompiledDnrEntry[],
  force = false,
): Promise<DnrCommitResult> {
  return commitDnr(
    () => browser.declarativeNetRequest.getDynamicRules(),
    (arg) => browser.declarativeNetRequest.updateDynamicRules(arg),
    entries,
    DnrRuleTarget.Dynamic,
    { force },
  );
}

/**
 * 同步 `session` DNR 规则集（承载含 `tabIds` / `excludedTabIds` 条件的规则，保留 `-1` 非标签页 ID）。
 * @param entries 待提交的会话规则条目
 * @param force 是否跳过 diff 强制提交
 * @returns 会话规则集提交结果
 */
function syncSessionRules(
  entries: readonly CompiledDnrEntry[],
  force = false,
): Promise<DnrCommitResult> {
  return commitDnr(
    () => browser.declarativeNetRequest.getSessionRules(),
    (arg) => browser.declarativeNetRequest.updateSessionRules(arg),
    entries,
    DnrRuleTarget.Session,
    { force },
  );
}

/**
 * 分流同步 `dynamic` 与 `session` 两套 DNR 规则集，并刷新逐请求观测快照。
 *
 * - 含 `tabIds` / `excludedTabIds` 的规则走 `session`，其余走 `dynamic`；
 * - 常规 SW 唤醒时先与浏览器现存规则做结构 diff，一致则仅回填内存快照并跳过 `update*Rules`；
 * - 同规则集重号隔离上报，跨规则集重号仅输出 warning；
 * - 任一规则集整支 `rejected` 时也会写入 `DnrRegistrationIssues`，避免静默漏报。
 * @param options 可选的强制提交标记
 * @returns 本轮同步完成后的 Promise
 */
function syncDnrRuleSets(options?: SyncDnrRuleSetsOptions): Promise<void> {
  /** 排在上一轮同步之后执行的本轮任务。 */
  const synchronization = dnrSyncChain.then(async () => {
    /** 当前生效且走 DNR 通道的业务规则。 */
    const activeRules = await loadActiveDnrRules();
    /** 按业务规则 ID 索引的快速查找表。 */
    const rulesById = new Map<string, DnrRule>(activeRules.map((rule) => [rule.id, rule]));
    /** 分流编译后的动态/会话条目、同池冲突与跨池警告。 */
    const { dynamic, session, conflicts, crossTargetWarnings } =
      compileChromeDnrRuleSets(activeRules);

    for (const warning of crossTargetWarnings) {
      console.warn(
        `${LOG_PREFIX} 跨 dynamic / session 规则集共享 DNR ID #${String(warning.dnrId)}（规则：${warning.ruleIds?.join(', ') ?? ''}）。`,
      );
    }

    /** 同规则集重号预检产出的失败记录。 */
    const conflictIssues = buildConflictIssues(conflicts, rulesById);
    /** 本轮待提交的全部条目（用于提交窗口期乐观预测）。 */
    const optimisticEntries = [...dynamic, ...session];
    setActiveDnrRules({ entries: optimisticEntries });
    syncObserverListeners(optimisticEntries);

    /** 两套 DNR 规则集的并行同步任务元数据。 */
    const targets: ReadonlyArray<{ target: DnrRuleTarget; entries: readonly CompiledDnrEntry[] }> = [
      { target: DnrRuleTarget.Dynamic, entries: dynamic },
      { target: DnrRuleTarget.Session, entries: session },
    ];
    /** 两套规则集各自的提交结果。 */
    const results = await Promise.allSettled([
      syncDynamicRules(dynamic, options?.forceDynamic),
      syncSessionRules(session, options?.forceSession),
    ]);

    /** 成功返回的规则集提交结果列表。 */
    const settled: DnrCommitResult[] = [];
    /** 整集同步异常（如 `get*Rules` 抛错）产生的失败记录。 */
    const rejectedIssues: DnrRegistrationIssues = {};
    results.forEach((result, index) => {
      /** 当前分支对应的目标池与条目。 */
      const meta = targets[index];
      if (!meta) {
        return;
      }
      if (result.status === 'rejected') {
        console.error(`${LOG_PREFIX} 同步 ${meta.target} DNR 规则集失败：`, result.reason);
        Object.assign(
          rejectedIssues,
          buildRuleSetSyncFailureIssues(meta.entries, meta.target, result.reason),
        );
        return;
      }
      settled.push(result.value);
    });

    /** 合并成功条目、单条隔离失败、预检重号与整集失败后的最终结果。 */
    const { registeredEntries, issues } = mergeCommitResults(settled, {
      ...conflictIssues,
      ...rejectedIssues,
    });

    // 关键步骤：把观测快照与监听器收窄为实际注册成功的条目，避免为未生效规则预测命中或空挂监听。
    setActiveDnrRules({ entries: registeredEntries });
    syncObserverListeners(registeredEntries);
    await publishDnrIssues(issues);
  });
  dnrSyncChain = synchronization.catch(() => undefined);
  return synchronization;
}

/**
 * 把某个标签最新的作用域上下文推送给它的桥接脚本（仅供页面补丁 `scope` 过滤使用）。
 * @param tabId 目标标签 ID
 */
async function pushScopeContext(tabId: number): Promise<void> {
  try {
    /** 目标标签的最新信息。 */
    const tab = await browser.tabs.get(tabId);
    /** 推送给桥接脚本的最新作用域上下文。 */
    const context: ScopeContext = { tabId: tab.id, windowId: tab.windowId, groupId: tab.groupId };
    /** 符合共享协议的作用域变更推送消息。 */
    const message: RuntimeMessage = { type: RUNTIME_MSG_SCOPE_CONTEXT_CHANGED, context };
    await browser.tabs.sendMessage(tabId, message);
  } catch {
    // 标签可能已关闭，或页面没有内容脚本（如 chrome:// 页面），忽略即可。
  }
}

export default defineBackground(() => {
  initActionIcon();

  if (import.meta.env.DEV) {
    void initializeDevelopmentConfiguration().catch((error) => {
      console.error(`${LOG_PREFIX} 自动导入 Request Lab 开发配置失败：`, error);
    });
  }

  // 冷启动：先从镜像恢复命中日志，再按全局开关和恢复结果补回徽标状态。
  void restoreHits()
    .then(() => syncActionIcons())
    .catch((error) => {
      console.error(`${LOG_PREFIX} 恢复工具栏徽标状态失败：`, error);
    });

  // 观测式 webRequest 是本扩展唯一可用的 DNR 命中推送信号：onRuleMatchedDebug 仅未打包可用，
  // getMatchedRules 只有 pull 且受 20 次 / 10 分钟配额与 5 分钟保留窗口限制。
  initRuleHitObserver({
    onNavigationReset: (tabId) => {
      clearHits(tabId);
      void setActionIconState(tabId, false);
    },
    onRuleHits: applyRuleHits,
  });

  // 浏览器冷启动与扩展安装/更新后 session 规则会被清空，显式强制恢复。
  browser.runtime.onStartup.addListener(() => {
    void syncDnrRuleSets({ forceSession: true }).catch((error) => {
      console.error(`${LOG_PREFIX} 浏览器启动后恢复 DNR session 规则失败：`, error);
    });
  });
  browser.runtime.onInstalled.addListener(() => {
    void syncDnrRuleSets({ forceSession: true }).catch((error) => {
      console.error(`${LOG_PREFIX} 扩展安装/更新后同步 DNR 规则集失败：`, error);
    });
  });

  // SW 常规唤醒：与现存规则做 diff，一致时仅回填内存快照不重发 update*Rules。
  void syncDnrRuleSets().catch((error) => {
    console.error(`${LOG_PREFIX} 初始化 DNR 规则集失败：`, error);
  });

  /** 本地 MCP WebSocket 桥接客户端（仅在用户显式启用并配置配对 Token 时发起连接）。 */
  const mcpBridge = new ExtensionMcpBridgeClient({
    getGroups,
    getEnabled,
    getDnrIssues,
    getSettings: getMcpSettings,
    commitConfiguration,
    undoConfiguration,
    redoConfiguration,
    syncDnrRuleSets: () => syncDnrRuleSets(),
    syncActionIcons,
    listTabs: async (): Promise<McpTabInfo[]> => {
      /** 浏览器当前全部标签页。 */
      const tabs = await queryAllTabs();
      return tabs
        .filter((tab): tab is typeof tab & { id: number; windowId: number } => tab.id !== undefined)
        .map((tab) => ({
          tabId: tab.id,
          windowId: tab.windowId,
          ...(typeof tab.groupId === 'number' && tab.groupId >= 0 ? { groupId: tab.groupId } : {}),
          title: tab.title ?? '',
          url: tab.url ?? '',
          active: Boolean(tab.active),
        }));
    },
    listHitTabs,
    getHitSummary,
    getHitLog,
    clearHits: (tabId) => {
      clearHits(tabId);
      void setActionIconState(tabId, false);
      return getHitSummary(tabId);
    },
    listSseSessions: listSseDebugSessions,
    sendSseNext: sendNextSseDebugSession,
  });

  void mcpBridge.init().catch((error) => {
    console.error(`${LOG_PREFIX} 初始化 MCP 桥接客户端失败：`, error);
  });

  // 规则或全局开关变化时重新同步，并连带刷新观测快照与监听注册状态。
  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') {
      return;
    }
    if (STORAGE_KEY_GROUPS in changes || STORAGE_KEY_ENABLED in changes) {
      void syncDnrRuleSets().catch((error) => {
        console.error(`${LOG_PREFIX} 配置变化后同步 DNR 规则集失败：`, error);
      });
    }
    if (STORAGE_KEY_ENABLED in changes) {
      void syncActionIcons().catch((error) => {
        console.error(`${LOG_PREFIX} 全局开关变化后刷新徽标失败：`, error);
      });
    }
    if (STORAGE_KEY_MCP_SETTINGS in changes) {
      /** 净化后的最新 MCP 桥接设置。 */
      const nextSettings = parseMcpBridgeSettings(changes[STORAGE_KEY_MCP_SETTINGS]?.newValue);
      void mcpBridge.applySettings(nextSettings).catch((error) => {
        console.error(`${LOG_PREFIX} 应用 MCP 桥接设置失败：`, error);
      });
    }
  });

  browser.runtime.onMessage.addListener((message, sender) => {
    if (!isPlainRecord(message) || typeof message.type !== 'string') {
      return undefined;
    }
    /** 按协议类型字段收窄后的运行时消息。 */
    const typedMessage = message as unknown as RuntimeMessage;

    if (typedMessage.type === RUNTIME_MSG_RULE_HIT) {
      /** 只接受由标签页内容脚本发出的命中上报。 */
      const tabId = sender.tab?.id;
      if (tabId === undefined) {
        return undefined;
      }
      applyRuleHits(tabId, parseHits(typedMessage.hits, Date.now()));
      return undefined;
    }

    if (typedMessage.type === RUNTIME_MSG_LIST_RULE_HIT_TABS) {
      return Promise.resolve(listHitTabs());
    }

    if (
      typedMessage.type === RUNTIME_MSG_GET_RULE_HIT_SUMMARY ||
      typedMessage.type === RUNTIME_MSG_GET_RULE_HIT_LOG ||
      typedMessage.type === RUNTIME_MSG_CLEAR_RULE_HITS
    ) {
      /** 调用方显式传入的目标标签页 ID（首期仅记录 `tabId >= 0`）。 */
      const requestedTabId = Number(typedMessage.tabId);
      if (!Number.isInteger(requestedTabId) || requestedTabId < 0) {
        return undefined;
      }
      if (typedMessage.type === RUNTIME_MSG_CLEAR_RULE_HITS) {
        clearHits(requestedTabId);
        void setActionIconState(requestedTabId, false);
      }
      if (typedMessage.type === RUNTIME_MSG_GET_RULE_HIT_LOG) {
        return Promise.resolve(getHitLog(requestedTabId));
      }
      return Promise.resolve(getHitSummary(requestedTabId));
    }

    if (typedMessage.type === RUNTIME_MSG_GET_SCOPE_CONTEXT) {
      /** 从消息发送方标签解析出的作用域上下文。 */
      const context: ScopeContext = {
        tabId: sender.tab?.id,
        windowId: sender.tab?.windowId,
        groupId: sender.tab?.groupId,
      };
      return Promise.resolve(context);
    }

    if (typedMessage.type === RUNTIME_MSG_MCP_RECONNECT) {
      return mcpBridge.reconnectNow().then(() => ({ ok: true }));
    }

    return undefined;
  });

  // DNR 仅使用原生 tabIds / excludedTabIds，标签与标签组事件不再触发 DNR 重算；
  // 以下监听仅负责回收命中日志/顶层 URL 缓存，以及为页面补丁通道推送最新作用域上下文。
  browser.tabs.onRemoved.addListener((tabId) => {
    dropTab(tabId);
    forgetTab(tabId);
  });
  browser.tabs.onReplaced.addListener((_addedTabId, removedTabId) => {
    dropTab(removedTabId);
    forgetTab(removedTabId);
  });
  browser.tabs.onAttached.addListener((tabId) => {
    void pushScopeContext(tabId);
  });
  browser.tabs.onUpdated.addListener((tabId, changeInfo) => {
    // groupId 不在 onUpdated changeInfo 的类型声明里但运行时可能出现，故经 unknown 取值。
    if ((changeInfo as unknown as { groupId?: number }).groupId !== undefined) {
      void pushScopeContext(tabId);
    }
  });
});
