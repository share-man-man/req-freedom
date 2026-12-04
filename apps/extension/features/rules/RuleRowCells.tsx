import { AlertTriangle, Copy, Pencil, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { isAllUrlsRule } from '@req-freedom/core';
import type { DnrRegistrationIssue, Rule } from '@req-freedom/shared';
import { Badge } from '@/components/ui/badge';
import { formatRuleMethods, useLabels } from '@/lib/labels';
import { ACTION_BADGE_CLASS, CHANNEL_BADGE_CLASS } from '@/lib/rule-badges';

/**
 * 规则「表头」与「数据行」共用的网格列模板，保证列对齐。
 * 列依次为：拖拽柄 · 启用 · 名称 · 执行通道 · 动作 · 匹配方式 · 请求方法 · 匹配内容 · 操作。
 */
export const RULE_ROW_GRID =
  'grid grid-cols-[28px_44px_minmax(0,1.1fr)_100px_minmax(0,1.2fr)_88px_minmax(0,0.8fr)_minmax(0,1.1fr)_104px] items-center gap-3';

/**
 * 规则行操作列的按钮定义（可交互行与拖拽预览共用，保证末列宽度一致）。
 */
export const RULE_ROW_ACTIONS = [
  { key: 'duplicate', Icon: Copy, titleKey: 'app.duplicate', className: '' },
  { key: 'edit', Icon: Pencil, titleKey: 'app.edit', className: '' },
  {
    key: 'delete',
    Icon: Trash2,
    titleKey: 'app.delete',
    className: 'text-muted-foreground hover:text-destructive',
  },
] as const;

/** 规则行操作的标识，用于把按钮定义与各自的点击回调对应起来。 */
export type RuleRowActionKey = (typeof RULE_ROW_ACTIONS)[number]['key'];

/** 被浏览器拒绝注册的动作徽标样式，覆盖动作本身的配色以示警示。 */
const REJECTED_ACTION_BADGE_CLASS = 'gap-1 bg-destructive/10 text-destructive';

/** RuleRowCells 组件属性。 */
interface RuleRowCellsProps {
  /** 行对应的规则。 */
  rule: Rule;
  /** 该规则的 DNR 注册失败记录；未失败或纯展示场景为 undefined。 */
  issue?: DnrRegistrationIssue;
}

/**
 * 作用域徽标：规则限定了生效范围（非全部标签页）时展示，提示这条规则只在部分标签生效。
 * @param props 规则作用域
 */
function ScopeBadge({ scope }: { scope: Rule['scope'] }) {
  const { t } = useTranslation();
  /** 记忆化的各枚举展示名映射。 */
  const labels = useLabels();
  if (!scope) {
    return null;
  }
  return (
    <Badge
      variant="secondary"
      className="shrink-0 border-transparent bg-amber-500/15 text-[var(--accent-amber)]"
      title={t('app.scopeBadge.title', {
        scopeLabel: labels.RULE_SCOPE_TYPE_LABELS[scope.type],
        count: scope.targets.length,
      })}
    >
      {labels.RULE_SCOPE_TYPE_LABELS[scope.type]}
    </Badge>
  );
}

/**
 * 规则列表表头（与数据行共用同一 Grid 模板保证对齐）。
 */
export function RuleColumnsHeader() {
  const { t } = useTranslation();
  return (
    <div
      className={`${RULE_ROW_GRID} bg-muted/30 px-4 py-2.5 text-xs font-medium text-muted-foreground`}
    >
      <span />
      <span className="whitespace-nowrap">{t('app.columns.enabled')}</span>
      <span className="whitespace-nowrap">{t('app.columns.name')}</span>
      <span className="whitespace-nowrap">{t('app.columns.channel')}</span>
      <span className="whitespace-nowrap">{t('app.columns.actions')}</span>
      <span className="whitespace-nowrap">{t('ruleEditor.matchType')}</span>
      <span className="whitespace-nowrap">{t('ruleEditor.methods')}</span>
      <span className="whitespace-nowrap">{t('app.columns.pattern')}</span>
      <span className="whitespace-nowrap text-right">{t('app.columns.operations')}</span>
    </div>
  );
}

/**
 * 规则行的信息单元格（名称 → 匹配串共 6 列），可交互行与拖拽预览共用同一份渲染，
 * 保证两者列内容与宽度天然一致。
 * @param props 规则数据与可选的 DNR 注册异常记录
 */
export function RuleRowCells({ rule, issue }: RuleRowCellsProps) {
  const { t } = useTranslation();
  /** 记忆化的各枚举展示名映射。 */
  const labels = useLabels();

  return (
    <>
      <div className="flex min-w-0 items-center gap-2">
        <span className="truncate text-sm font-medium" title={rule.name}>
          {rule.name}
        </span>
        <ScopeBadge scope={rule.scope} />
      </div>
      <Badge
        variant="secondary"
        className={`justify-self-start whitespace-nowrap border-transparent ${CHANNEL_BADGE_CLASS[rule.channel]}`}
      >
        {labels.RULE_EXECUTION_CHANNEL_LABELS[rule.channel]}
      </Badge>
      <div className="flex min-w-0 flex-wrap items-center gap-1 justify-self-start">
        {rule.actions.map((action) => {
          /** 该动作是否被浏览器拒绝、当前不会生效。 */
          const rejected = issue?.actions.includes(action.type) ?? false;
          return (
            <Badge
              key={action.type}
              variant="secondary"
              className={`whitespace-nowrap border-transparent ${
                rejected ? REJECTED_ACTION_BADGE_CLASS : ACTION_BADGE_CLASS[action.type]
              }`}
              title={rejected ? t('app.dnrRejected', { message: issue?.message ?? '' }) : undefined}
            >
              {rejected && <AlertTriangle className="size-3" />}
              {labels.RULE_ACTION_TYPE_LABELS[action.type]}
            </Badge>
          );
        })}
      </div>
      <Badge variant="muted" className="justify-self-start whitespace-nowrap">
        {isAllUrlsRule(rule)
          ? t('ruleEditor.matchMode.allUrls')
          : labels.MATCH_TYPE_LABELS[rule.matchType]}
      </Badge>
      <Badge
        variant="outline"
        className="min-w-0 max-w-full justify-self-start truncate whitespace-nowrap font-mono"
        title={formatRuleMethods(t, rule.methods)}
      >
        {formatRuleMethods(t, rule.methods)}
      </Badge>
      <code
        className="min-w-0 max-w-full justify-self-start truncate rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground"
        title={rule.pattern}
      >
        {rule.pattern}
      </code>
    </>
  );
}
