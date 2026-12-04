import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { CheckCircle2, ChevronDown, Settings2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { DnrRegistrationIssues, RuleGroup } from '@req-freedom/shared';
import { LoadStatus } from '@req-freedom/shared';
import { collectActiveRules } from '@req-freedom/core';
import { useConfigPersistence } from '@/lib/hooks/use-config-persistence';
import { useSetToggle } from '@/lib/hooks/use-set-toggle';
import { useStorageState } from '@/lib/hooks/use-storage-state';
import {
  getDnrIssues,
  getEnabled,
  getGroups,
  setPendingRuleHighlight,
  watchDnrIssues,
} from '@/lib/storage';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { LogoMark } from '@/components/shared/logo-mark';
import { PopupRuleRow } from '@/features/rules/PopupRuleRow';
import { usePopupHitSummary } from '@/features/request-log/usePopupHitSummary';
import { usePopupSseDebug } from '@/features/sse-debug/usePopupSseDebug';

/**
 * 判断分组在 popup 打开时是否应默认折叠。
 *
 * 整组停用、或组内规则全部停用时，展开的列表不会有任何生效项，默认收起把空间留给还在生效的分组；
 * 这只影响打开时的初始状态，用户之后的展开/折叠仍以手动操作为准。
 * @param group 待判断的规则分组
 * @returns 是否默认折叠
 */
function shouldCollapseByDefault(group: RuleGroup): boolean {
  return (
    group.rules.length > 0 && (!group.enabled || group.rules.every((rule) => !rule.enabled))
  );
}

/**
 * Popup 主界面：全局开关 + 按分组快速启停。
 * @returns Popup 根界面元素
 */
export default function App() {
  /** 国际化翻译函数。 */
  const { t } = useTranslation();
  /** 全局开关状态。 */
  const [enabled, setEnabledState] = useState(true);
  /** 规则分组列表。 */
  const [groups, setGroups] = useState<RuleGroup[]>([]);
  /** 已折叠的分组 ID 集合，初值按 shouldCollapseByDefault 计算，仅保留在当前弹窗会话中。 */
  const collapsedGroups = useSetToggle<string>();
  /** 当前 popup 会话中已展开连接列表的手动 SSE 规则 ID。 */
  const expandedSseRules = useSetToggle<string>();
  /** 各规则的 DNR 注册失败记录，用于标出「规则没生效」而非「没命中」。 */
  const [dnrIssues] = useStorageState<DnrRegistrationIssues>({}, getDnrIssues, watchDnrIssues);
  /** 当前活动标签页的命中摘要与实时订阅状态。 */
  const {
    activeTabId,
    hitRuleIds,
    hitRuleIdSet,
    skippedRuleIds,
    hitsTruncated,
    hitSummaryStatus,
    loadRuleHitSummary,
    clearHits,
  } = usePopupHitSummary();
  /** 当前活动标签页的手动 SSE 调试会话与单步发送控制器。 */
  const {
    sseDebugSessions,
    sseDebugSessionStatus,
    pendingSseSessionId,
    failedSseSessionId,
    reloadSseDebugSessions,
    sendNextSse,
  } = usePopupSseDebug(activeTabId);

  // 初始加载 storage 中的全局开关与分组列表。
  useEffect(() => {
    void (async () => {
      /** 并行读取配置，缩短 popup 首次渲染等待。 */
      const [nextEnabled, nextGroups] = await Promise.all([getEnabled(), getGroups()]);
      setEnabledState(nextEnabled);
      setGroups(nextGroups);
      collapsedGroups.reset(
        nextGroups.filter(shouldCollapseByDefault).map((group) => group.id),
      );
    })();
  }, []);

  /** 统一的配置提交与全局/分组/规则开关持久化方法。 */
  const {
    toggleGlobalEnabled: handleToggleGlobal,
    toggleGroup: handleToggleGroup,
    toggleRule: handleToggleRule,
  } = useConfigPersistence({
    enabled,
    setEnabled: setEnabledState,
    groups,
    setGroups,
    t,
  });

  /**
   * 打开规则管理页并定位指定规则。
   * @param ruleId 要定位的业务规则 ID
   */
  const handleJumpToRule = (ruleId: string): void => {
    // openOptionsPage 会复用已有配置页；session 请求让新页面和已打开页面都能完成定位。
    void setPendingRuleHighlight(ruleId).then(() => browser.runtime.openOptionsPage());
  };

  /**
   * 打开完整的规则管理页（options 页面）。
   */
  const handleOpenOptions = (): void => {
    void browser.runtime.openOptionsPage();
  };

  /** 当前生效规则数量（分组与规则同时启用，且全局开启）。 */
  const activeCount = enabled ? collectActiveRules(groups).length : 0;
  /** 是否已存在任意规则。 */
  const hasRules = groups.some((group) => group.rules.length > 0);
  /** 当前仍存在的规则 ID。 */
  const knownRuleIds = new Set(groups.flatMap((group) => group.rules.map((rule) => rule.id)));
  /**
   * 顶部计数只统计列表里还找得到的规则。
   *
   * 命中日志按规则 ID 记录，规则删除后它的命中仍留在日志里；照单全收会让顶部数字大于
   * 下方可见的标记数，而多出来的那几条没有任何行可以对应，用户无从解释差额。
   * 过滤后为零时整张卡片隐藏，与其他零命中的页面一视同仁——日志里残留什么是内部细节，
   * 不需要向用户解释。
   */
  const visibleHitCount = hitRuleIds.filter((ruleId) => knownRuleIds.has(ruleId)).length;

  return (
    <div className="flex flex-col">
      {/* 顶部：品牌 + 规则管理 + 全局开关 */}
      <header className="flex items-center justify-between border-b border-border px-3 py-2">
        <div className="flex items-center gap-2">
          <span className="flex size-6 items-center justify-center rounded-md bg-primary/10 text-primary">
            <LogoMark className="size-3.5" />
          </span>
          <div className="leading-tight">
            <h1 className="text-sm font-semibold">ReqFreedom</h1>
            <p className="text-[11px] text-muted-foreground">
              {enabled ? t('popup.activeCount', { count: activeCount }) : t('popup.globallyDisabled')}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" onClick={handleOpenOptions}>
            <Settings2 />
            {t('popup.manageRules')}
          </Button>
          <Switch checked={enabled} onCheckedChange={handleToggleGlobal} />
        </div>
      </header>

      {/* 当前页面命中提示：总数同时包含 DNR 与页面补丁通道。 */}
      {visibleHitCount > 0 && (
        <div className="mx-2 mt-2 flex items-start gap-2 rounded-lg border border-primary/25 bg-primary/10 px-2.5 py-1.5 text-primary">
          <CheckCircle2 className="mt-px size-3.5 shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium leading-4">
              {t('popup.hitTotal', { count: visibleHitCount })}
            </p>
            {hitsTruncated && (
              <p className="mt-0.5 text-[11px] text-primary/80">
                {t('popup.hitsTruncated')}
              </p>
            )}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-4 shrink-0 px-1.5 text-xs leading-4 text-primary hover:bg-primary/10 hover:text-primary"
            onClick={() => void clearHits()}
          >
            {t('popup.clearHits')}
          </Button>
        </div>
      )}

      {hitSummaryStatus === LoadStatus.Error && (
        <div className="mx-2 mt-2 flex items-center gap-2 rounded-lg border border-destructive/25 bg-destructive/10 px-2.5 py-1.5 text-destructive">
          <p className="min-w-0 flex-1 text-xs font-medium">
            {t('popup.hitSummaryUnavailable')}
          </p>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-5 shrink-0 px-1.5 text-xs"
            onClick={() => void loadRuleHitSummary()}
          >
            {t('popup.retry')}
          </Button>
        </div>
      )}

      {/* 分组列表 */}
      <div className="max-h-96 overflow-y-auto p-1.5">
        {!hasRules ? (
          <div className="flex flex-col items-center gap-1 px-4 py-8 text-center">
            <p className="text-sm text-muted-foreground">{t('popup.noRules')}</p>
            <p className="text-xs text-muted-foreground/70">{t('popup.noRulesHint')}</p>
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            {groups.map((group) => (
              <div key={group.id} className="rounded-lg border border-border">
                {/* 分组标题行：折叠控制 + 整组开关 */}
                <div className="flex items-center justify-between gap-2 px-1.5 py-1">
                  <div className="flex min-w-0 items-center gap-2">
                    <button
                      type="button"
                      className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                      title={collapsedGroups.has(group.id) ? t('popup.expandGroup') : t('popup.collapseGroup')}
                      aria-expanded={!collapsedGroups.has(group.id)}
                      onClick={() => collapsedGroups.toggle(group.id)}
                    >
                      <ChevronDown
                        className={`size-3.5 transition-transform ${
                          collapsedGroups.has(group.id) ? '-rotate-90' : ''
                        }`}
                      />
                    </button>
                    <Switch
                      variant="group"
                      checked={group.enabled}
                      onCheckedChange={() => handleToggleGroup(group.id)}
                    />
                    <span
                      className={`truncate text-sm font-medium ${
                        group.enabled ? 'text-foreground' : 'text-muted-foreground'
                      }`}
                      title={group.name}
                    >
                      {group.name}
                    </span>
                  </div>
                  <Badge variant="muted" className="shrink-0 px-1.5 py-0 text-[11px]">
                    {t('popup.ruleCount', { count: group.rules.length })}
                  </Badge>
                </div>

                {/* 组内规则：整组停用时淡化 */}
                {!collapsedGroups.has(group.id) && group.rules.length > 0 && (
                  <ul
                    className={`flex flex-col border-t border-border p-1 ${
                      group.enabled ? '' : 'opacity-50'
                    }`}
                  >
                    {group.rules.map((rule) => (
                      <PopupRuleRow
                        key={rule.id}
                        rule={rule}
                        globalEnabled={enabled}
                        groupEnabled={group.enabled}
                        isMatched={hitRuleIdSet.has(rule.id)}
                        issue={dnrIssues[rule.id]}
                        skipReason={skippedRuleIds[rule.id]}
                        sseDebugSessions={sseDebugSessions}
                        sseDebugSessionStatus={sseDebugSessionStatus}
                        pendingSseSessionId={pendingSseSessionId}
                        failedSseSessionId={failedSseSessionId}
                        sseExpanded={expandedSseRules.has(rule.id)}
                        onToggleRule={handleToggleRule}
                        onJumpToRule={handleJumpToRule}
                        onToggleSseExpanded={expandedSseRules.toggle}
                        onSendNextSse={sendNextSse}
                        onRetrySse={reloadSseDebugSessions}
                      />
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
