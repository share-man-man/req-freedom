import { useId } from 'react';
import { Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { FILTER_ALL, RuleExecutionChannel, RuleStatusFilter } from '@req-freedom/shared';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useLabels } from '@/lib/labels';

/** RuleManagementToolbar 组件属性。 */
interface RuleManagementToolbarProps {
  /** 搜索输入值。 */
  searchQuery: string;
  /** 搜索输入变化后的回调。 */
  onSearchQueryChange: (query: string) => void;
  /** 状态筛选值。 */
  statusFilter: RuleStatusFilter;
  /** 状态筛选变化后的回调。 */
  onStatusFilterChange: (status: RuleStatusFilter) => void;
  /** 执行通道筛选值，FILTER_ALL 表示不过滤。 */
  channelFilter: RuleExecutionChannel | typeof FILTER_ALL;
  /** 执行通道筛选变化后的回调。 */
  onChannelFilterChange: (channel: RuleExecutionChannel | typeof FILTER_ALL) => void;
}

/**
 * 规则搜索、状态与通道筛选工具栏。
 * @param props 筛选值与更新回调
 */
export function RuleManagementToolbar({
  searchQuery,
  onSearchQueryChange,
  statusFilter,
  onStatusFilterChange,
  channelFilter,
  onChannelFilterChange,
}: RuleManagementToolbarProps) {
  /** 国际化翻译函数。 */
  const { t } = useTranslation();
  /** 搜索输入框 DOM ID。 */
  const searchInputId = `${useId()}-rule-search`;
  /** 记忆化的各枚举展示名映射。 */
  const labels = useLabels();

  return (
    <section
      className="glow-surface rounded-2xl border border-border/80 bg-card p-4 shadow-sm"
      aria-label={t('dashboard.toolbar.ariaLabel')}
    >
      <div className="flex flex-wrap items-center gap-3">
        <label htmlFor={searchInputId} className="relative min-w-64 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            id={searchInputId}
            name="rule-search"
            value={searchQuery}
            onChange={(event) => onSearchQueryChange(event.target.value)}
            className="pl-9"
            placeholder={t('dashboard.toolbar.searchPlaceholder')}
            aria-label={t('dashboard.toolbar.searchAriaLabel')}
          />
        </label>
        <Select
          value={statusFilter}
          onValueChange={(value) => onStatusFilterChange(value as RuleStatusFilter)}
        >
          <SelectTrigger className="w-36">
            <SelectValue placeholder={t('dashboard.toolbar.statusPlaceholder')} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={RuleStatusFilter.All}>{t('dashboard.toolbar.statusAll')}</SelectItem>
            <SelectItem value={RuleStatusFilter.Enabled}>
              {t('dashboard.toolbar.statusEnabled')}
            </SelectItem>
            <SelectItem value={RuleStatusFilter.Disabled}>
              {t('dashboard.toolbar.statusDisabled')}
            </SelectItem>
          </SelectContent>
        </Select>
        <Select
          value={channelFilter}
          onValueChange={(value) =>
            onChannelFilterChange(value as RuleExecutionChannel | typeof FILTER_ALL)
          }
        >
          <SelectTrigger className="w-40">
            <SelectValue placeholder={t('dashboard.toolbar.channelPlaceholder')} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={FILTER_ALL}>{t('dashboard.toolbar.channelAll')}</SelectItem>
            {Object.values(RuleExecutionChannel).map((channel) => (
              <SelectItem key={channel} value={channel}>
                {labels.RULE_EXECUTION_CHANNEL_FILTER_LABELS[channel]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </section>
  );
}
