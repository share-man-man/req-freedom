import type { ReactNode } from 'react';
import { ChevronRight, FolderPlus, ListChecks, ScrollText, ToggleRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Card, CardContent } from '@/components/ui/card';

/** ManagementStatistics 组件属性。 */
interface ManagementStatisticsProps {
  /** 当前分组数量。 */
  groupCount: number;
  /** 当前规则总数。 */
  ruleCount: number;
  /** 当前有效规则数量。 */
  enabledRuleCount: number;
  /** 各标签页合计的命中记录条数。 */
  hitRecordCount: number;
  /** 点击命中记录卡片后打开请求日志。 */
  onOpenRequestLog: () => void;
}

/** StatisticCard 组件属性。 */
interface StatisticCardProps {
  /** 卡片图标。 */
  icon: ReactNode;
  /** 图标容器的额外样式。 */
  iconClassName: string;
  /** 数据名称。 */
  label: string;
  /** 数据数值。 */
  value: number;
  /** 数值后的单位。 */
  suffix: string;
  /** 可点击卡片的动作说明，同时用作无障碍名称；缺省表示卡片只展示数据。 */
  actionLabel?: string;
  /** 点击卡片后的回调；缺省表示卡片不可点击。 */
  onClick?: () => void;
}

/**
 * 单项统计卡片：传入 onClick 后整张卡片变为按钮，数字本身即请求日志入口。
 * @param props 图标、名称、数值、单位与可选的点击动作
 */
function StatisticCard({
  icon,
  iconClassName,
  label,
  value,
  suffix,
  actionLabel,
  onClick,
}: StatisticCardProps) {
  /** 卡片主体，可点击与不可点击共用。 */
  const content = (
    <Card
      className={`glow-surface h-full border-border/80 shadow-sm ${
        onClick ? 'glow-surface--clickable' : ''
      }`}
    >
      <CardContent className="flex items-center gap-4 p-5">
        <span
          className={`flex size-11 shrink-0 items-center justify-center rounded-xl ${iconClassName}`}
        >
          {icon}
        </span>
        <div className="min-w-0">
          <p className="text-sm font-medium text-muted-foreground">{label}</p>
          <p className="mt-1 text-3xl font-semibold leading-none tracking-tight">
            {value}
            <span className="ml-2 text-sm font-normal text-muted-foreground">{suffix}</span>
          </p>
        </div>
        {actionLabel && (
          <span className="ml-auto flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
            {actionLabel}
            <ChevronRight className="size-3.5" />
          </span>
        )}
      </CardContent>
    </Card>
  );
  if (!onClick) {
    return content;
  }
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={actionLabel}
      className="rounded-xl text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
    >
      {content}
    </button>
  );
}

/**
 * 工作台的规则统计卡片。
 * @param props 各类规则数量与请求日志入口
 */
export function ManagementStatistics({
  groupCount,
  ruleCount,
  enabledRuleCount,
  hitRecordCount,
  onOpenRequestLog,
}: ManagementStatisticsProps) {
  const { t } = useTranslation();

  return (
    <section
      className="grid gap-4 md:grid-cols-2 xl:grid-cols-4"
      aria-label={t('dashboard.statistics.ariaLabel')}
    >
      <StatisticCard
        icon={<FolderPlus className="size-6" />}
        iconClassName="bg-violet-500/15 text-[var(--accent-violet)]"
        label={t('dashboard.statistics.groupLabel')}
        value={groupCount}
        suffix={t('dashboard.statistics.groupSuffix')}
      />
      <StatisticCard
        icon={<ListChecks className="size-6" />}
        iconClassName="bg-indigo-500/15 text-[var(--accent-indigo)]"
        label={t('dashboard.statistics.ruleLabel')}
        value={ruleCount}
        suffix={t('dashboard.statistics.ruleSuffix')}
      />
      <StatisticCard
        icon={<ToggleRight className="size-6" />}
        iconClassName="bg-emerald-500/15 text-[var(--accent-emerald)]"
        label={t('dashboard.statistics.enabledLabel')}
        value={enabledRuleCount}
        suffix={t('dashboard.statistics.ruleSuffix')}
      />
      <StatisticCard
        icon={<ScrollText className="size-6" />}
        iconClassName="bg-cyan-500/15 text-[var(--accent-cyan)]"
        label={t('dashboard.statistics.hitLabel')}
        value={hitRecordCount}
        suffix={t('dashboard.statistics.hitSuffix')}
        actionLabel={t('dashboard.statistics.hitAction')}
        onClick={onOpenRequestLog}
      />
    </section>
  );
}
