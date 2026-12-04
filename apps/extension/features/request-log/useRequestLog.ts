import { useCallback, useEffect, useMemo, useState } from 'react';
import { browser } from 'wxt/browser';
import type { TFunction } from 'i18next';
import { createTabHitLog } from '@req-freedom/core';
import type { RuleGroup, RuleHitLog, RuleHitTabSummary } from '@req-freedom/shared';
import { LoadStatus } from '@req-freedom/shared';
import { clearTabHits, fetchHitLog, fetchHitTabSummaries } from '@/lib/clients/rule-hit-client';
import {
  countHitsByRule,
  EMPTY_HIT_LOG_FILTER,
  filterHits,
  groupHitsByLocalDate,
  type HitLogFilter,
} from '@/lib/rule-hit-view';
import { queryAllTabs } from '@/lib/scope';
import { watchHitTabsChanged, watchTabHitLog } from '@/lib/storage';
import type { RuleDisplayInfo } from './HitRow';

/** 一个仍然打开着的标签页，用于把命中日志里的标签页 ID 还原成可读名称。 */
interface LiveTab {
  /** 标签页 ID。 */
  id: number;
  /** 标签页标题；标题为空时回退到 URL，都没有则为空串。 */
  label: string;
}

/** useRequestLog 参数。 */
interface UseRequestLogOptions {
  /** 当前全部规则分组，用于把规则 ID 映射回名称与所属分组。 */
  groups: RuleGroup[];
  /** 当前语言代码，用于本地自然日标题格式化。 */
  locale: string;
  /** 当前语言下的翻译函数。 */
  t: TFunction;
}

/**
 * 封装请求日志面板的数据拉取、镜像订阅、标签页同步、筛选派生与清空/跳转动作。
 * @param options 规则分组、当前语言与翻译函数
 * @returns 面板渲染所需的全部派生数据与操作方法
 */
export function useRequestLog({ groups, locale, t }: UseRequestLogOptions) {
  /** background 内存中仍有命中日志的标签页，按最近活跃排序。 */
  const [tabSummaries, setTabSummaries] = useState<RuleHitTabSummary[]>([]);
  /** 当前仍然打开着的标签页，用于取标题并判断选中的标签页是否已关闭。 */
  const [liveTabs, setLiveTabs] = useState<LiveTab[]>([]);
  /** 当前查看的标签页；null 表示尚未选中。 */
  const [selectedTabId, setSelectedTabId] = useState<number | null>(null);
  /** 当前标签页的完整命中日志。 */
  const [log, setLog] = useState<RuleHitLog>(createTabHitLog);
  /** 视图筛选条件。 */
  const [filter, setFilter] = useState<HitLogFilter>(EMPTY_HIT_LOG_FILTER);
  /** 数据加载状态，用于区分「没有命中」与「读不到数据」。 */
  const [status, setStatus] = useState<LoadStatus>(LoadStatus.Loading);

  /**
   * 读取仍有命中日志的标签页，并同步一份当前打开的标签页快照。
   */
  const loadTabs = useCallback(async (): Promise<void> => {
    try {
      /** background 内存中仍保有日志的标签页与当前打开的标签页。 */
      const [summaries, tabs] = await Promise.all([fetchHitTabSummaries(), queryAllTabs()]);
      if (!summaries) {
        setStatus(LoadStatus.Error);
        return;
      }
      setTabSummaries(summaries);
      setLiveTabs(
        tabs.flatMap((tab) =>
          tab.id === undefined ? [] : [{ id: tab.id, label: tab.title || tab.url || '' }],
        ),
      );
      setStatus(LoadStatus.Ready);
    } catch {
      setStatus(LoadStatus.Error);
    }
  }, []);

  /**
   * 读取指定标签页的完整命中日志。
   * @param tabId 目标标签页
   */
  const loadLog = useCallback(async (tabId: number): Promise<void> => {
    try {
      /** background 内存中的权威日志。 */
      const nextLog = await fetchHitLog(tabId);
      if (!nextLog) {
        setStatus(LoadStatus.Error);
        return;
      }
      setLog(nextLog);
      setStatus(LoadStatus.Ready);
    } catch {
      setStatus(LoadStatus.Error);
    }
  }, []);

  // 首次进入读取标签页列表，并订阅命中镜像：任一标签页有新命中时刷新条数与排序
  useEffect(() => {
    void loadTabs();
    return watchHitTabsChanged(() => void loadTabs());
  }, [loadTabs]);

  /**
   * 标签页选择器的选项：包含有命中日志的标签页，以及清空后仍存活的当前选中标签页。
   */
  const tabOptions = useMemo(() => {
    /** 仍然打开着的标签页 ID 到展示名的映射。 */
    const labelByTabId = new Map(liveTabs.map((tab) => [tab.id, tab.label]));
    /** 当前选中但已无命中记录、仍需保留在列表里的标签页。 */
    const pinnedTabIds =
      selectedTabId !== null &&
      labelByTabId.has(selectedTabId) &&
      !tabSummaries.some((summary) => summary.tabId === selectedTabId)
        ? [selectedTabId]
        : [];
    return [
      ...tabSummaries,
      ...pinnedTabIds.map((tabId) => ({ tabId, total: 0, lastHitAt: 0 })),
    ].map((summary) => ({
      ...summary,
      label:
        labelByTabId.get(summary.tabId) || t('requestLog.tabFallback', { tabId: summary.tabId }),
    }));
  }, [liveTabs, selectedTabId, t, tabSummaries]);

  // 尚未选中标签页时落到最近活跃的那个；选中的标签页被关闭后同样重新落位
  useEffect(() => {
    /** 排序后排在首位的默认标签页。 */
    const firstTabOption = tabOptions[0];
    if (!firstTabOption) {
      return;
    }
    if (selectedTabId === null || !tabOptions.some((option) => option.tabId === selectedTabId)) {
      setSelectedTabId(firstTabOption.tabId);
    }
  }, [selectedTabId, tabOptions]);

  // 切换标签页后读取一次日志，并订阅该标签页镜像跟随新请求刷新
  useEffect(() => {
    if (selectedTabId === null) {
      return undefined;
    }
    setLog(createTabHitLog());
    void loadLog(selectedTabId);
    return watchTabHitLog(selectedTabId, setLog);
  }, [loadLog, selectedTabId]);

  /**
   * 清空当前标签页的命中日志（清空前二次确认）。
   */
  const handleClear = async (): Promise<void> => {
    if (selectedTabId === null) {
      return;
    }
    if (!window.confirm(t('requestLog.clearConfirm', { count: log.hits.length }))) {
      return;
    }
    try {
      await clearTabHits(selectedTabId);
      setLog(createTabHitLog());
      await loadTabs();
    } catch {
      setStatus(LoadStatus.Error);
    }
  };

  /**
   * 激活当前日志所属的标签页；标签页已关闭时刷新选择器并保持当前页面。
   */
  const handleOpenSelectedTab = useCallback(async (): Promise<void> => {
    if (selectedTabId === null) {
      return;
    }
    try {
      /** 点击发生时重新查询，避免使用已经过期的标签页快照。 */
      const targetTab = await browser.tabs.get(selectedTabId);
      await browser.tabs.update(selectedTabId, { active: true });
      await browser.windows.update(targetTab.windowId, { focused: true });
    } catch {
      await loadTabs();
    }
  }, [loadTabs, selectedTabId]);

  /**
   * 加载失败后重试当前标签页列表与日志。
   */
  const handleRetry = useCallback((): void => {
    void loadTabs();
    if (selectedTabId !== null) {
      void loadLog(selectedTabId);
    }
  }, [loadLog, loadTabs, selectedTabId]);

  /** 规则 ID 到展示信息的映射；命中日志只存 ID，规则名要现查。 */
  const ruleInfoById = useMemo(() => {
    /** 当前规则表投影出的展示信息。 */
    const infoById = new Map<string, RuleDisplayInfo>();
    for (const group of groups) {
      for (const rule of group.rules) {
        infoById.set(rule.id, { name: rule.name, groupName: group.name });
      }
    }
    return infoById;
  }, [groups]);

  /** 供关键词搜索使用的规则名映射。 */
  const ruleNameById = useMemo(
    () => Object.fromEntries([...ruleInfoById].map(([ruleId, info]) => [ruleId, info.name])),
    [ruleInfoById],
  );

  /** 逐规则命中统计，按次数倒序。 */
  const ruleCounts = useMemo(() => countHitsByRule(log.hits), [log.hits]);

  /** 通过筛选条件、并按时间倒序（最新在最前）排列的命中记录。 */
  const visibleHits = useMemo(
    () => filterHits(log.hits, filter, ruleNameById).reverse(),
    [filter, log.hits, ruleNameById],
  );

  /** 按本地自然日分组后的可见命中记录。 */
  const visibleHitGroups = useMemo(
    () => groupHitsByLocalDate(visibleHits, locale),
    [locale, visibleHits],
  );

  /** 当前日志所属的标签页是否仍在浏览器中打开。 */
  const isSelectedTabAlive =
    selectedTabId !== null && liveTabs.some((tab) => tab.id === selectedTabId);

  /** 当前是否设置了任意筛选条件。 */
  const hasFilter =
    filter.keyword.trim() !== '' ||
    filter.ruleId !== null ||
    filter.action !== null ||
    filter.outcome !== null;

  return {
    tabOptions,
    selectedTabId,
    setSelectedTabId,
    log,
    filter,
    setFilter,
    status,
    ruleInfoById,
    ruleCounts,
    visibleHits,
    visibleHitGroups,
    isSelectedTabAlive,
    hasFilter,
    handleClear,
    handleOpenSelectedTab,
    handleRetry,
  };
}
