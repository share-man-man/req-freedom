import { browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
import type {
  DnrRegistrationIssues,
  Rule,
  RuleHit,
  RuntimeMessage,
  ScopeContext,
} from '@req-freedom/shared';
import {
  DNR_SESSION_RESYNC_DEBOUNCE_MS,
  isPlainRecord,
  LOG_PREFIX,
  RUNTIME_MSG_CLEAR_RULE_HITS,
  RUNTIME_MSG_GET_RULE_HIT_LOG,
  RUNTIME_MSG_GET_RULE_HIT_SUMMARY,
  RUNTIME_MSG_GET_SCOPE_CONTEXT,
  RUNTIME_MSG_LIST_RULE_HIT_TABS,
  RUNTIME_MSG_RULE_HIT,
  RUNTIME_MSG_SCOPE_CONTEXT_CHANGED,
  RuleExecutionChannel,
  STORAGE_KEY_DNR_ISSUES,
  STORAGE_KEY_ENABLED,
  STORAGE_KEY_GROUPS,
} from '@req-freedom/shared';
import {
  collectActiveRules,
  filterRulesByChannel,
  isRuleScoped,
  parseHits,
} from '@req-freedom/core';
import {
  initActionIcon,
  setActionIconEnabled,
  setActionIconState,
} from '@/runtime/background/action-icon';
import { setActiveDnrRules } from '@/runtime/dnr/active-rules-cache';
import {
  commitDnr,
  compileEntries,
  mergeCommitResults,
  toRegisteredActions,
  type DnrCommitResult,
} from '@/runtime/dnr/dnr-commit';
import {
  forgetTab,
  initRuleHitObserver,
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
import { queryAllTabs, resolveScopeTabIds } from '@/lib/scope';
import { getEnabled, getGroups } from '@/lib/storage';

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
 *
 * 徽标是命中日志的投影而非独立状态：只匹配上、未能应用的记录同样进日志（popup 要据此
 * 解释「为什么规则没生效」），但它们不代表有规则生效，因此判据取「有已执行的命中」。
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
 * 读取当前生效的 DNR 通道规则（全局停用时视为空）
 * @returns 当前生效且走 DNR 通道的业务规则
 */
async function loadActiveDnrRules(): Promise<Rule[]> {
  /** 全局开关状态。 */
  const enabled = await getEnabled();
  if (!enabled) {
    return [];
  }
  return filterRulesByChannel(collectActiveRules(await getGroups()), RuleExecutionChannel.Dnr);
}

/**
 * 把注册失败记录写入 storage.session，供扩展页面展示。
 *
 * 走 storage 而不是消息：options 与 popup 可以直接读取并订阅 storage.onChanged 拿到更新，
 * 不需要各自轮询或与 background 约定一套查询消息。background 自身只监听 local 区变化，
 * 因此这里的写入不会触发规则重新同步。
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
 * 同步两套 DNR 规则集，并刷新逐请求匹配所用的规则快照。
 *
 * declarativeNetRequest 只有 session 规则支持 tabIds 条件，因此窗口 / 标签组作用域都要先解析成
 * 当前包含的 tabId 集合；作用域当前无匹配标签的规则不注册（fail closed）。
 * @returns 本轮同步完成后的 Promise
 */
function syncDnrRuleSets(): Promise<void> {
  /** 排在上一轮同步之后执行的本轮任务。 */
  const synchronization = dnrSyncChain.then(async () => {
    /** 当前生效且走 DNR 通道的规则。 */
    const activeRules = await loadActiveDnrRules();
    /** 当前全部标签页快照，用于把作用域解析成 tabId。 */
    const tabs = await queryAllTabs();
    /** 各作用域规则解析出的目标 tabId 列表。 */
    const tabIdsByRuleId = new Map<string, number[]>();
    for (const rule of activeRules) {
      if (!isRuleScoped(rule)) {
        continue;
      }
      /** 规则作用域当前解析出的 tabId 列表。 */
      const tabIds = resolveScopeTabIds(rule.scope, tabs);
      if (tabIds.length > 0) {
        tabIdsByRuleId.set(rule.id, tabIds);
      }
    }

    /** 不限定作用域、由动态规则承载的规则。 */
    const unscopedRules = activeRules.filter((rule) => !isRuleScoped(rule));
    /** 限定作用域且当前有匹配标签、由 session 规则承载的规则。 */
    const scopedRules = activeRules.filter(
      (rule) => isRuleScoped(rule) && tabIdsByRuleId.has(rule.id),
    );
    /** 两套规则集编译出的配对列表。 */
    /** 无作用域规则编译出的动态 DNR 条目。 */
    const unscopedEntries = compileEntries(unscopedRules);
    /** 限定作用域规则编译出的 session DNR 条目。 */
    const scopedEntries = compileEntries(scopedRules, tabIdsByRuleId);

    // 提交期间先乐观地按「编译出的动作全部生效」预测：提交要跨多次 IPC，
    // 此间请求照常在飞，若按空集预测则每次同步都会漏报一段。提交结束后立刻收窄为实际结果。
    setActiveDnrRules({
      rules: activeRules,
      tabIdsByRuleId,
      registeredActionsByRuleId: toRegisteredActions([...unscopedEntries, ...scopedEntries]),
    });
    syncSubResourceListener(activeRules.length > 0);

    /** 两套 DNR 规则集各自的同步结果。 */
    const results = await Promise.allSettled([
      commitDnr(
        () => browser.declarativeNetRequest.getDynamicRules(),
        (arg) => browser.declarativeNetRequest.updateDynamicRules(arg),
        unscopedEntries,
        '动态',
      ),
      commitDnr(
        () => browser.declarativeNetRequest.getSessionRules(),
        (arg) => browser.declarativeNetRequest.updateSessionRules(arg),
        scopedEntries,
        'session',
      ),
    ]);
    /** 提交成功返回的结果；整个规则集提交失败时它一条都没注册上，快照里也就不该有它们。 */
    const settled = results.flatMap((result): DnrCommitResult[] => {
      if (result.status === 'rejected') {
        console.error(`${LOG_PREFIX} 同步 DNR 规则集失败：`, result.reason);
        return [];
      }
      return [result.value];
    });
    /** 两套规则集合并后的实际注册结果与失败记录。 */
    const { registeredActionsByRuleId, issues } = mergeCommitResults(settled);

    // 关键步骤：把快照收窄为实际注册成功的动作，避免为没生效的规则预测命中。
    setActiveDnrRules({ rules: activeRules, tabIdsByRuleId, registeredActionsByRuleId });
    await publishDnrIssues(issues);
  });
  dnrSyncChain = synchronization.catch(() => undefined);
  return synchronization;
}

/** session 规则重算的去抖定时器，合并标签事件风暴。 */
let sessionResyncTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * 去抖地重算规则集
 *
 * 标签的创建 / 关闭 / 移动 / 归组都会改变作用域对应的 tabId 集合，短时间内可能连续触发，
 * 合并成一次重算即可。
 */
function scheduleResync(): void {
  if (sessionResyncTimer !== undefined) {
    clearTimeout(sessionResyncTimer);
  }
  sessionResyncTimer = setTimeout(() => {
    sessionResyncTimer = undefined;
    void syncDnrRuleSets().catch((error) => {
      console.error(`${LOG_PREFIX} 重算 DNR 规则集失败：`, error);
    });
  }, DNR_SESSION_RESYNC_DEBOUNCE_MS);
}

/**
 * 把某个标签最新的作用域上下文推送给它的桥接脚本
 *
 * 标签被移入 / 移出分组或在窗口间移动后，页面补丁通道需要据此重新过滤规则；
 * background 拿到变化事件后主动下发新上下文，避免页面侧规则过滤过期。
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
    // 标签可能已关闭，或页面没有内容脚本（如 chrome:// 页面），忽略即可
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

  void syncDnrRuleSets().catch((error) => {
    console.error(`${LOG_PREFIX} 初始化 DNR 规则集失败：`, error);
  });

  // 规则或全局开关变化时重新同步，并连带刷新观测快照与监听注册状态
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
      /** 调用方显式传入的目标标签页 ID。 */
      const requestedTabId = Number(typedMessage.tabId);
      if (!Number.isInteger(requestedTabId) || requestedTabId < 0) {
        return undefined;
      }
      if (typedMessage.type === RUNTIME_MSG_CLEAR_RULE_HITS) {
        clearHits(requestedTabId);
        void setActionIconState(requestedTabId, false);
      }
      // 请求日志视图要逐条展示命中，摘要给不出请求 URL 与时间，因此单独返回完整日志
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

    return undefined;
  });

  // 标签生命周期与位置变化都会改变作用域对应的 tabId 集合，去抖重算规则集
  browser.tabs.onCreated.addListener(() => scheduleResync());
  browser.tabs.onRemoved.addListener((tabId) => {
    scheduleResync();
    dropTab(tabId);
    forgetTab(tabId);
  });
  browser.tabs.onMoved.addListener(() => scheduleResync());
  browser.tabs.onReplaced.addListener((_addedTabId, removedTabId) => {
    scheduleResync();
    dropTab(removedTabId);
    forgetTab(removedTabId);
  });
  browser.tabs.onAttached.addListener((tabId) => {
    scheduleResync();
    // 跨窗口移动后，窗口作用域需要用新 windowId 重新过滤页面侧规则
    void pushScopeContext(tabId);
  });
  browser.tabs.onDetached.addListener(() => scheduleResync());
  browser.tabs.onUpdated.addListener((tabId, changeInfo) => {
    // groupId 变化（移入 / 移出分组）既影响 session 规则，也需要下发给页面侧刷新分组作用域过滤。
    // groupId 不在 onUpdated changeInfo 的类型声明里但运行时可能出现，故经 unknown 取值。
    if ((changeInfo as unknown as { groupId?: number }).groupId !== undefined) {
      scheduleResync();
      void pushScopeContext(tabId);
    }
  });

  // 标签组自身的增删改（如整组移动）也可能改变分组内标签集合，需重算 session 规则
  if (browser.tabGroups) {
    browser.tabGroups.onCreated.addListener(() => scheduleResync());
    browser.tabGroups.onRemoved.addListener(() => scheduleResync());
    browser.tabGroups.onUpdated.addListener(() => scheduleResync());
    browser.tabGroups.onMoved.addListener(() => scheduleResync());
  }
});
