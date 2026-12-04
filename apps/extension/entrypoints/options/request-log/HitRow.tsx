import { CircleSlash, Target } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { RuleHit } from '@req-freedom/shared';
import { RuleHitOutcome } from '@req-freedom/shared';
import { Badge } from '@/components/ui/badge';
import type { getLabels } from '@/utils/labels';
import { formatHitTime } from '@/utils/rule-hit-view';
import { ACTION_BADGE_CLASS } from '../rule-badges';

/**
 * 日志表格「表头」与「数据行」共用的网格列模板，保证列对齐。
 * 列依次为：时间 · 方法 · 请求 URL · 命中规则 · 动作 · 执行结果。
 */
export const LOG_ROW_GRID =
  'grid grid-cols-[104px_64px_minmax(0,1.6fr)_minmax(0,1fr)_120px_128px] items-center gap-3';

/** 由当前规则表还原出的规则展示信息。 */
export interface RuleDisplayInfo {
  /** 规则名称。 */
  name: string;
  /** 规则所属分组名称。 */
  groupName: string;
}

/** HitRow 组件属性。 */
interface HitRowProps {
  /** 一条命中记录。 */
  hit: RuleHit;
  /** 命中规则的展示信息；规则已被删除时为空。 */
  ruleInfo: RuleDisplayInfo | undefined;
  /** 动作类型的展示名。 */
  actionLabel: string;
  /** 各跳过原因的展示名。 */
  skipReasonLabels: ReturnType<typeof getLabels>['RULE_HIT_SKIP_REASON_LABELS'];
  /** 当前界面语言，用于生成完整日期时间的悬停提示。 */
  locale: string;
  /** 当前日志所属的标签页是否仍然存活。 */
  canOpenTab: boolean;
  /** 激活当前日志所属标签页的回调。 */
  onOpenTab: () => void;
  /** 点击规则名后的跳转回调。 */
  onJumpToRule: (ruleId: string) => void;
}

/**
 * 单条命中记录行。
 * @param props 命中记录与其展示所需的补充信息
 */
export function HitRow({
  hit,
  ruleInfo,
  actionLabel,
  skipReasonLabels,
  locale,
  canOpenTab,
  onOpenTab,
  onJumpToRule,
}: HitRowProps) {
  const { t } = useTranslation();
  /** 拆成时钟与毫秒两段的命中时间。 */
  const { clock, millis } = formatHitTime(hit.at);

  return (
    <li
      role={canOpenTab ? 'button' : undefined}
      tabIndex={canOpenTab ? 0 : undefined}
      title={canOpenTab ? t('requestLog.openTab') : undefined}
      aria-label={canOpenTab ? t('requestLog.openTab') : undefined}
      onClick={canOpenTab ? onOpenTab : undefined}
      onKeyDown={
        canOpenTab
          ? (event) => {
              if (event.target !== event.currentTarget) {
                return;
              }
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                onOpenTab();
              }
            }
          : undefined
      }
      className={`${LOG_ROW_GRID} px-4 py-2 text-sm transition-colors ${
        canOpenTab
          ? 'cursor-pointer hover:bg-muted/55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring'
          : 'hover:bg-muted/40'
      }`}
    >
      {/* 毫秒压暗一档：需要时看得到，扫读时不抢「时:分:秒」的位置 */}
      <span
        className="font-mono text-xs tabular-nums text-muted-foreground"
        title={new Date(hit.at).toLocaleString(locale)}
      >
        {clock}
        <span className="text-muted-foreground/60">.{millis}</span>
      </span>
      <span className="font-mono text-xs text-muted-foreground">{hit.method}</span>
      <span className="min-w-0 truncate font-mono text-xs" title={hit.url}>
        {hit.url}
      </span>
      {ruleInfo ? (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onJumpToRule(hit.ruleId);
          }}
          title={t('requestLog.jumpToRule', { groupName: ruleInfo.groupName })}
          className="min-w-0 truncate text-left text-sm text-primary hover:underline"
        >
          {ruleInfo.name}
        </button>
      ) : (
        <span className="min-w-0 truncate text-sm text-muted-foreground" title={hit.ruleId}>
          {t('requestLog.deletedRule')}
        </span>
      )}
      <Badge
        variant="secondary"
        className={`w-fit border-transparent ${ACTION_BADGE_CLASS[hit.action]}`}
      >
        {actionLabel}
      </Badge>
      {hit.outcome === RuleHitOutcome.Applied ? (
        <span className="flex items-center gap-1 text-xs text-primary">
          <Target className="size-3.5 shrink-0" />
          {t('requestLog.outcomeApplied')}
        </span>
      ) : (
        <span
          className="flex items-center gap-1 text-xs text-warning"
          title={skipReasonLabels[hit.reason]}
        >
          <CircleSlash className="size-3.5 shrink-0" />
          <span className="truncate">{t('requestLog.outcomeSkipped')}</span>
        </span>
      )}
    </li>
  );
}
