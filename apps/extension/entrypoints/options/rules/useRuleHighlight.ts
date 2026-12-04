import { useCallback, useEffect, useRef, useState } from 'react';
import type { RuleGroup } from '@req-freedom/shared';
import { RULE_HIGHLIGHT_QUERY_PARAM } from '@req-freedom/shared';
import { takePendingRuleHighlight, watchPendingRuleHighlight } from '@/utils/storage';

/** 定位高亮持续时间（毫秒）。 */
const HIGHLIGHT_DURATION_MS = 5000;

/** useRuleHighlight 参数。 */
interface UseRuleHighlightOptions {
  /** 当前规则分组列表。 */
  groups: readonly RuleGroup[];
  /** 收到外部定位请求或触发定位前切回规则视图的回调。 */
  onActivateRulesView: () => void;
  /** 清理筛选条件以确保目标行可见的回调。 */
  onClearFilters: () => void;
  /** 展开目标规则所属分组的回调。 */
  onExpandGroup: (groupId: string) => void;
}

/**
 * 管理 popup 或请求日志跳转后的规则定位、展开所属分组、清理筛选、滚动与临时高亮流程。
 * @param options 规则分组列表与视图联动回调
 * @returns 当前高亮的规则 ID 与手动触发定位的方法
 */
export function useRuleHighlight({
  groups,
  onActivateRulesView,
  onClearFilters,
  onExpandGroup,
}: UseRuleHighlightOptions) {
  /** popup 跳转后需要滚动定位并临时高亮的规则 ID。 */
  const [highlightedRuleId, setHighlightedRuleId] = useState<string | null>(() =>
    new URLSearchParams(window.location.search).get(RULE_HIGHLIGHT_QUERY_PARAM),
  );
  /** 最新视图联动回调引用，避免内联回调身份变化触发重复副作用。 */
  const callbacksRef = useRef({ onActivateRulesView, onClearFilters, onExpandGroup });
  callbacksRef.current = { onActivateRulesView, onClearFilters, onExpandGroup };

  /**
   * 切回规则视图并触发指定规则的滚动定位与高亮。
   * @param ruleId 要定位的业务规则 ID
   */
  const highlightRule = useCallback((ruleId: string): void => {
    callbacksRef.current.onActivateRulesView();
    setHighlightedRuleId(ruleId);
  }, []);

  // 复用同一个 options 标签页时，通过 session 中的一次性请求接收 popup 发来的规则定位。
  useEffect(() => {
    /** 先订阅再读取，避免页面挂载期间遗漏刚写入的定位请求。 */
    const unwatch = watchPendingRuleHighlight(highlightRule);
    void takePendingRuleHighlight().then((ruleId) => {
      if (ruleId) {
        highlightRule(ruleId);
      }
    });
    return unwatch;
  }, [highlightRule]);

  // 触发高亮后：清筛选、展开所属分组、清地址栏参数、双帧等待渲染后平滑滚动，5 秒后淡出高亮。
  useEffect(() => {
    if (!highlightedRuleId || groups.length === 0) {
      return undefined;
    }
    /** 目标规则所属的分组。 */
    const ownerGroup = groups.find((group) =>
      group.rules.some((rule) => rule.id === highlightedRuleId),
    );
    if (!ownerGroup) {
      setHighlightedRuleId(null);
      return undefined;
    }

    callbacksRef.current.onClearFilters();
    callbacksRef.current.onExpandGroup(ownerGroup.id);

    /** 清理地址栏参数，避免刷新页面后重复执行定位动画。 */
    const cleanUrl = new URL(window.location.href);
    cleanUrl.searchParams.delete(RULE_HIGHLIGHT_QUERY_PARAM);
    window.history.replaceState(null, '', cleanUrl);

    /** 等待筛选与折叠状态完成渲染后再滚动。 */
    const frame = window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        document
          .getElementById(`rule-${encodeURIComponent(highlightedRuleId)}`)
          ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    });
    /** 高亮保留一段时间，足够用户完成视觉定位。 */
    const timer = window.setTimeout(() => setHighlightedRuleId(null), HIGHLIGHT_DURATION_MS);
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [groups, highlightedRuleId]);

  return { highlightedRuleId, highlightRule };
}
