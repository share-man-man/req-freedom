import type { RuleHitAction } from '@req-freedom/shared';
import {
  DnrRuleActionType,
  RuleActionType,
  RuleExecutionChannel,
} from '@req-freedom/shared';

/**
 * 执行通道对应的中性灰标签：与右侧彩色动作徽标区分开，避免同色误读。
 * 两档用不同深浅的前景灰底表达差异，具体是哪个通道由徽标文字（DNR / 页面补丁）说明。
 */
export const CHANNEL_BADGE_CLASS: Record<RuleExecutionChannel, string> = {
  [RuleExecutionChannel.Dnr]: 'bg-foreground/10 text-muted-foreground',
  [RuleExecutionChannel.PagePatch]: 'bg-foreground/[0.04] text-muted-foreground',
};

/**
 * 全部 10 种命中动作（6 种 DNR 原生动作 + 4 种页面补丁动作）对应的柔和标签颜色：
 * 15% 色底 + 随明暗翻转的强调文字（`--accent-*` 见 `entrypoints/options/style.css`）。
 *
 * 规则列表与请求日志共用同一套配色，便于排查时一眼对照。
 */
export const ACTION_BADGE_CLASS: Record<RuleHitAction, string> = {
  [DnrRuleActionType.Block]: 'bg-rose-500/15 text-[var(--accent-rose)]',
  [DnrRuleActionType.Redirect]: 'bg-amber-500/15 text-[var(--accent-amber)]',
  [DnrRuleActionType.Allow]: 'bg-teal-500/15 text-[var(--accent-teal)]',
  [DnrRuleActionType.UpgradeScheme]: 'bg-indigo-500/15 text-[var(--accent-indigo)]',
  [DnrRuleActionType.ModifyHeaders]: 'bg-cyan-500/15 text-[var(--accent-cyan)]',
  [DnrRuleActionType.AllowAllRequests]: 'bg-emerald-500/15 text-[var(--accent-emerald)]',
  [RuleActionType.MockResponse]: 'bg-violet-500/15 text-[var(--accent-violet)]',
  [RuleActionType.Delay]: 'bg-orange-500/15 text-[var(--accent-orange)]',
  [RuleActionType.InsertScript]: 'bg-emerald-500/15 text-[var(--accent-emerald)]',
  [RuleActionType.ModifyRequest]: 'bg-pink-500/15 text-[var(--accent-pink)]',
};
