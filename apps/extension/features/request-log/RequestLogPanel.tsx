import { useId } from 'react';
import { ChevronLeft, ListFilter, RotateCcw, ScrollText, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { RuleGroup, RuleHitAction } from '@req-freedom/shared';
import {
  DNR_ALL_ACTION_TYPES,
  FILTER_ALL,
  LoadStatus,
  RuleActionType,
  RuleHitOutcome,
} from '@req-freedom/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useLabels } from '@/lib/labels';
import { EMPTY_HIT_LOG_FILTER } from '@/lib/rule-hit-view';
import { HitRow, LOG_ROW_GRID } from './HitRow';
import { useRequestLog } from './useRequestLog';

/** 请求日志动作筛选下拉包含的全部 10 种动作（6 种 DNR 原生动作 + 4 种页面补丁动作）。 */
const ALL_RULE_HIT_ACTIONS: readonly RuleHitAction[] = [
  ...DNR_ALL_ACTION_TYPES,
  ...Object.values(RuleActionType),
];

/** RequestLogPanel 组件属性。 */
interface RequestLogPanelProps {
  /** 当前全部规则分组，用于把命中记录里的规则 ID 还原成规则名。 */
  groups: RuleGroup[];
  /** 返回规则管理视图。 */
  onBack: () => void;
  /** 点击命中记录中的规则名后跳转定位到该规则。 */
  onJumpToRule: (ruleId: string) => void;
}

/** EmptyState 组件属性。 */
interface EmptyStateProps {
  /** 主标题。 */
  title: string;
  /** 补充说明。 */
  hint: string;
}

/**
 * 日志列表的空状态卡片。
 * @param props 标题与说明文案
 */
function EmptyState({ title, hint }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-border bg-card px-6 py-16 text-center">
      <span className="flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary">
        <ScrollText className="size-6" />
      </span>
      <div>
        <p className="text-sm font-medium">{title}</p>
        <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
      </div>
    </div>
  );
}

/**
 * 请求日志面板：逐条展示「哪条规则命中了哪个请求」。
 * @param props 规则数据、返回与规则跳转回调
 */
export default function RequestLogPanel({
  groups,
  onBack,
  onJumpToRule,
}: RequestLogPanelProps) {
  /** 国际化翻译与语言实例。 */
  const { t, i18n } = useTranslation();
  /** 关键字搜索框 DOM ID。 */
  const searchInputId = `${useId()}-request-log-search`;
  /** 记忆化的各枚举展示名映射。 */
  const labels = useLabels();
  /** 请求日志的数据状态、筛选派生与操作方法。 */
  const {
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
  } = useRequestLog({ groups, locale: i18n.language, t });

  return (
    <section className="space-y-4" aria-label={t('requestLog.title')}>
      {/* 视图标题：日志是从工作台进入的独立视图，需要一条明确的回程 */}
      <div className="flex items-center gap-3">
        <Button variant="ghost" size="sm" onClick={onBack}>
          <ChevronLeft />
          {t('requestLog.backToRules')}
        </Button>
        <h2 className="text-lg font-semibold tracking-tight">{t('requestLog.title')}</h2>
      </div>

      {/* 工具栏：选择标签页 + 三个维度的筛选 + 清空 */}
      <div className="glow-surface rounded-2xl border border-border/80 bg-card p-4 shadow-sm">
        <div className="flex flex-wrap items-center gap-3">
          <Select
            value={selectedTabId === null ? '' : String(selectedTabId)}
            onValueChange={(value) => setSelectedTabId(Number(value))}
          >
            <SelectTrigger className="w-72" aria-label={t('requestLog.tabSelectorLabel')}>
              <SelectValue placeholder={t('requestLog.tabSelectorPlaceholder')} />
            </SelectTrigger>
            <SelectContent>
              {tabOptions.map((option) => (
                <SelectItem key={option.tabId} value={String(option.tabId)}>
                  {t('requestLog.tabOption', { label: option.label, count: option.total })}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <label htmlFor={searchInputId} className="relative min-w-56 flex-1">
            <ListFilter className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              id={searchInputId}
              name="request-log-search"
              value={filter.keyword}
              onChange={(event) =>
                setFilter((previous) => ({ ...previous, keyword: event.target.value }))
              }
              className="pl-9"
              placeholder={t('requestLog.searchPlaceholder')}
              aria-label={t('requestLog.searchPlaceholder')}
            />
          </label>
          <Select
            value={filter.action ?? FILTER_ALL}
            onValueChange={(value) =>
              setFilter((previous) => ({
                ...previous,
                action: value === FILTER_ALL ? null : (value as RuleHitAction),
              }))
            }
          >
            <SelectTrigger className="w-40" aria-label={t('requestLog.actionFilterLabel')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={FILTER_ALL}>{t('requestLog.actionAll')}</SelectItem>
              {ALL_RULE_HIT_ACTIONS.map((action) => (
                <SelectItem key={action} value={action}>
                  {labels.RULE_ACTION_TYPE_LABELS[action]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            value={filter.outcome ?? FILTER_ALL}
            onValueChange={(value) =>
              setFilter((previous) => ({
                ...previous,
                outcome: value === FILTER_ALL ? null : (value as RuleHitOutcome),
              }))
            }
          >
            <SelectTrigger className="w-36" aria-label={t('requestLog.outcomeFilterLabel')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={FILTER_ALL}>{t('requestLog.outcomeAll')}</SelectItem>
              <SelectItem value={RuleHitOutcome.Applied}>
                {t('requestLog.outcomeApplied')}
              </SelectItem>
              <SelectItem value={RuleHitOutcome.Skipped}>
                {t('requestLog.outcomeSkipped')}
              </SelectItem>
            </SelectContent>
          </Select>
          {hasFilter && (
            <Button variant="ghost" size="sm" onClick={() => setFilter(EMPTY_HIT_LOG_FILTER)}>
              <RotateCcw />
              {t('requestLog.resetFilter')}
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            disabled={selectedTabId === null || log.hits.length === 0}
            onClick={() => void handleClear()}
          >
            <Trash2 />
            {t('requestLog.clear')}
          </Button>
        </div>

        {/* 逐规则统计：先看「哪条规则命中得最多」，点击即下钻到该规则的记录 */}
        {ruleCounts.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border/60 pt-3">
            <span className="text-xs text-muted-foreground">{t('requestLog.statsLabel')}</span>
            {ruleCounts.map((count) => (
              <button
                key={count.ruleId}
                type="button"
                aria-pressed={filter.ruleId === count.ruleId}
                onClick={() =>
                  setFilter((previous) => ({
                    ...previous,
                    ruleId: previous.ruleId === count.ruleId ? null : count.ruleId,
                  }))
                }
                title={
                  count.applied === count.total
                    ? undefined
                    : t('requestLog.appliedOf', { applied: count.applied, total: count.total })
                }
                className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors ${
                  filter.ruleId === count.ruleId
                    ? 'border-primary/40 bg-primary/10 text-primary'
                    : 'border-border/80 text-muted-foreground hover:bg-muted'
                }`}
              >
                <span className="max-w-40 truncate">
                  {ruleInfoById.get(count.ruleId)?.name ?? t('requestLog.deletedRule')}
                </span>
                <span className="font-mono">{count.total}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {status === LoadStatus.Error && (
        <div className="flex items-center gap-3 rounded-xl border border-destructive/25 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          <p className="min-w-0 flex-1">{t('requestLog.loadFailed')}</p>
          <Button variant="ghost" size="sm" onClick={handleRetry}>
            {t('requestLog.retry')}
          </Button>
        </div>
      )}

      {log.truncated && (
        <p className="rounded-xl border border-border/80 bg-card px-4 py-3 text-xs text-muted-foreground">
          {t('requestLog.truncated')}
        </p>
      )}

      {/* 命中记录列表 */}
      {status === LoadStatus.Loading ? (
        <p className="rounded-2xl border border-dashed border-border bg-card px-6 py-16 text-center text-sm text-muted-foreground">
          {t('requestLog.loading')}
        </p>
      ) : tabOptions.length === 0 ? (
        <EmptyState title={t('requestLog.emptyNoTabs')} hint={t('requestLog.emptyNoTabsHint')} />
      ) : visibleHits.length === 0 ? (
        <EmptyState
          title={hasFilter ? t('requestLog.emptyFiltered') : t('requestLog.emptyTab')}
          hint={hasFilter ? t('requestLog.emptyFilteredHint') : t('requestLog.emptyTabHint')}
        />
      ) : (
        <div className="glow-surface overflow-hidden rounded-2xl border border-border/80 bg-card shadow-sm">
          <div
            className={`${LOG_ROW_GRID} border-b border-border/80 px-4 py-2.5 text-xs font-medium text-muted-foreground`}
          >
            <span>{t('requestLog.columnTime')}</span>
            <span>{t('requestLog.columnMethod')}</span>
            <span>{t('requestLog.columnUrl')}</span>
            <span>{t('requestLog.columnRule')}</span>
            <span>{t('requestLog.columnAction')}</span>
            <span>{t('requestLog.columnOutcome')}</span>
          </div>
          <div>
            {visibleHitGroups.map((group) => (
              <section key={group.key} aria-labelledby={`request-log-date-${group.key}`}>
                <h3
                  id={`request-log-date-${group.key}`}
                  className="border-b border-border/70 bg-muted/35 px-4 py-2 text-xs font-medium text-muted-foreground"
                >
                  {group.label}
                </h3>
                <ul className="divide-y divide-border/60">
                  {group.hits.map((hit, index) => (
                    <HitRow
                      // 同一请求的同一动作可能重复命中，时间戳不足以唯一标识，补上序号
                      key={`${hit.at}-${hit.ruleId}-${hit.action}-${index}`}
                      hit={hit}
                      ruleInfo={ruleInfoById.get(hit.ruleId)}
                      actionLabel={labels.RULE_ACTION_TYPE_LABELS[hit.action]}
                      skipReasonLabels={labels.RULE_HIT_SKIP_REASON_LABELS}
                      locale={i18n.language}
                      canOpenTab={isSelectedTabAlive}
                      onOpenTab={() => void handleOpenSelectedTab()}
                      onJumpToRule={onJumpToRule}
                    />
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
