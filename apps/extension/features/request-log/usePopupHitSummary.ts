import { useCallback, useEffect, useMemo, useState } from 'react';
import { browser } from 'wxt/browser';
import type { RuleHitSkipReason } from '@req-freedom/shared';
import { LoadStatus } from '@req-freedom/shared';
import { clearTabHits, fetchHitSummary } from '@/lib/clients/rule-hit-client';
import { watchTabHitSummary } from '@/lib/storage';

/** `usePopupHitSummary` 的返回值结构。 */
interface PopupHitSummaryState {
  /** 点击 popup 时所在的当前活动标签页 ID。 */
  activeTabId: number | null;
  /** 当前页面命中过的业务规则 ID，已按规则去重。 */
  hitRuleIds: string[];
  /** 便于规则行 O(1) 判断命中状态的集合。 */
  hitRuleIdSet: Set<string>;
  /** 本页匹配上、但一次都没能应用的规则及其原因。 */
  skippedRuleIds: Record<string, RuleHitSkipReason>;
  /** 命中日志是否已因超出上限丢弃过最早的记录。 */
  hitsTruncated: boolean;
  /** 命中摘要的加载状态，用于区分“零命中”和“读取失败”。 */
  hitSummaryStatus: LoadStatus;
  /** 重新读取当前活动标签页的命中摘要。 */
  loadRuleHitSummary: () => Promise<void>;
  /** 清空当前活动标签页累计的命中日志。 */
  clearHits: () => Promise<void>;
}

/**
 * 管理 popup 当前活动标签页的规则命中摘要查询、实时订阅与清空逻辑。
 * @returns 当前活动标签页 ID、命中状态及刷新/清空操作
 */
export function usePopupHitSummary(): PopupHitSummaryState {
  /** 点击 popup 时所在的标签页 ID。 */
  const [activeTabId, setActiveTabId] = useState<number | null>(null);
  /** 当前页面命中过的业务规则 ID，已按规则去重。 */
  const [hitRuleIds, setHitRuleIds] = useState<string[]>([]);
  /** 本页匹配上、但一次都没能应用的规则及其原因。 */
  const [skippedRuleIds, setSkippedRuleIds] = useState<Record<string, RuleHitSkipReason>>({});
  /** 命中日志是否已因超出上限丢弃过最早的记录。 */
  const [hitsTruncated, setHitsTruncated] = useState(false);
  /** 命中摘要的加载状态，用于区分“零命中”和“读取失败”。 */
  const [hitSummaryStatus, setHitSummaryStatus] = useState<LoadStatus>(LoadStatus.Loading);

  /**
   * 读取当前活动标签页的命中摘要。
   * @returns 异步读取完成后的 Promise
   */
  const loadRuleHitSummary = useCallback(async (): Promise<void> => {
    setHitSummaryStatus(LoadStatus.Loading);
    try {
      /** popup 当前关联的活动标签页。 */
      const [activeTab] = await browser.tabs.query({ active: true, currentWindow: true });
      if (activeTab?.id === undefined) {
        setHitSummaryStatus(LoadStatus.Error);
        return;
      }
      setActiveTabId(activeTab.id);
      /** background 合并后的两条通道命中摘要。 */
      const summary = await fetchHitSummary(activeTab.id);
      if (!summary) {
        setHitSummaryStatus(LoadStatus.Error);
        return;
      }
      setHitRuleIds(summary.ruleIds);
      setSkippedRuleIds(summary.skippedRuleIds);
      setHitsTruncated(summary.truncated);
      setHitSummaryStatus(LoadStatus.Ready);
    } catch {
      setHitSummaryStatus(LoadStatus.Error);
    }
  }, []);

  // 挂载时立即读取当前标签页命中摘要。
  useEffect(() => {
    void loadRuleHitSummary();
  }, [loadRuleHitSummary]);

  // popup 打开期间页面仍在发请求，订阅命中镜像让展示随之更新，而不是停在打开那一刻。
  useEffect(() => {
    if (activeTabId === null) {
      return undefined;
    }
    return watchTabHitSummary(activeTabId, (summary) => {
      setHitRuleIds(summary.ruleIds);
      setSkippedRuleIds(summary.skippedRuleIds);
      setHitsTruncated(summary.truncated);
    });
  }, [activeTabId]);

  /**
   * 清空当前标签页累计的命中日志。
   * @returns 异步清空完成后的 Promise
   */
  const clearHits = useCallback(async (): Promise<void> => {
    if (activeTabId === null) {
      return;
    }
    try {
      await clearTabHits(activeTabId);
      setHitRuleIds([]);
      setSkippedRuleIds({});
      setHitsTruncated(false);
    } catch {
      setHitSummaryStatus(LoadStatus.Error);
    }
  }, [activeTabId]);

  /** 便于规则列表判断命中状态的集合。 */
  const hitRuleIdSet = useMemo(() => new Set(hitRuleIds), [hitRuleIds]);

  return {
    activeTabId,
    hitRuleIds,
    hitRuleIdSet,
    skippedRuleIds,
    hitsTruncated,
    hitSummaryStatus,
    loadRuleHitSummary,
    clearHits,
  };
}
