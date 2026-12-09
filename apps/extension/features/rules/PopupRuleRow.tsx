import { AlertTriangle, ChevronDown, CircleSlash, Target } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type {
  DnrRegistrationIssue,
  LoadStatus,
  ManualSseMockResponseAction,
  Rule,
  RuleHitSkipReason,
  SseDebugSession,
  SseEvent,
} from '@req-freedom/shared';
import { formatDnrRegistrationIssue, useLabels } from '@/lib/labels';
import { formatRuleMethodsSummary } from '@/lib/rule-summary';
import { getManualSseMockAction, listVisibleSseDebugSessions } from '@/lib/sse-debug';
import { Badge } from '@/components/ui/badge';
import { HoverHint } from '@/components/ui/hover-hint';
import { Switch } from '@/components/ui/switch';
import { SseConnectionList } from '@/features/sse-debug/SseConnectionList';

/** `PopupRuleRow` 组件的 Props。 */
interface PopupRuleRowProps {
  /** 当前展示的业务规则。 */
  rule: Rule;
  /** 全局总开关状态。 */
  globalEnabled: boolean;
  /** 所属分组是否启用。 */
  groupEnabled: boolean;
  /** 当前规则是否在本页面命中过。 */
  isMatched: boolean;
  /** 当前规则的 DNR 注册失败记录；存在时该规则并未真正生效。 */
  issue: DnrRegistrationIssue | undefined;
  /** 当前规则匹配上却一次都没能应用时的原因。 */
  skipReason: RuleHitSkipReason | undefined;
  /** 当前标签页全部手动 SSE 调试连接快照。 */
  sseDebugSessions: SseDebugSession[];
  /** SSE 会话快照的读取状态。 */
  sseDebugSessionStatus: LoadStatus;
  /** 当前正在执行单步发送的会话 ID。 */
  pendingSseSessionId: string | null;
  /** 最近一次单步命令失败的会话 ID。 */
  failedSseSessionId: string | null;
  /** 当前规则的手动 SSE 手风琴是否处于展开状态。 */
  sseExpanded: boolean;
  /** 切换单条规则启停状态的回调。 */
  onToggleRule: (ruleId: string) => void;
  /** 打开规则管理页并定位到指定规则的回调。 */
  onJumpToRule: (ruleId: string) => void;
  /** 切换当前手动 SSE 规则连接手风琴展开状态的回调。 */
  onToggleSseExpanded: (ruleId: string) => void;
  /** 向目标手动 SSE 连接发送下一条事件的回调。 */
  onSendNextSse: (
    action: ManualSseMockResponseAction,
    session: SseDebugSession,
    event: SseEvent,
  ) => Promise<void>;
  /** 重试读取手动 SSE 连接快照的回调。 */
  onRetrySse: () => void;
}

/**
 * Popup 分组内的单条规则行：支持快捷启停、命中/注册异常提示、跳转管理页与手动 SSE 连接手风琴。
 * @param props 规则行展示状态与交互回调
 * @returns 单条规则列表项元素
 */
export function PopupRuleRow({
  rule,
  globalEnabled,
  groupEnabled,
  isMatched,
  issue,
  skipReason,
  sseDebugSessions,
  sseDebugSessionStatus,
  pendingSseSessionId,
  failedSseSessionId,
  sseExpanded,
  onToggleRule,
  onJumpToRule,
  onToggleSseExpanded,
  onSendNextSse,
  onRetrySse,
}: PopupRuleRowProps) {
  /** 国际化翻译函数。 */
  const { t } = useTranslation();
  /** 记忆化的各枚举展示名映射。 */
  const labels = useLabels();
  /** 当前规则中配置的手动 SSE Mock 动作。 */
  const manualSseAction = getManualSseMockAction(rule);
  /** 当前标签页中该规则可在手风琴内展示的连接。 */
  const sseConnections = listVisibleSseDebugSessions(sseDebugSessions, rule.id);
  /** 当前规则是否切换为手动 SSE 连接手风琴。 */
  const showSseAccordion = globalEnabled && groupEnabled && rule.enabled &&
    isMatched && manualSseAction !== undefined;
  /** 当前手动 SSE 规则的连接列表是否实际展开。 */
  const isSseAccordionOpen = showSseAccordion && sseExpanded;
  /** 手风琴连接列表的 DOM ID。 */
  const sseConnectionsId = `popup-sse-connections-${rule.id}`;
  /** 右侧状态位的说明文本；无状态可表达时为空。 */
  const statusLabel = issue
    ? t('popup.ruleNotRegistered', { message: formatDnrRegistrationIssue(t, issue) })
    : skipReason
      ? t('popup.ruleSkipped', {
          reason: labels.RULE_HIT_SKIP_REASON_LABELS[skipReason],
        })
      : isMatched
        ? t('popup.ruleMatched')
        : '';

  /**
   * 触发当前规则行的主动作：手动 SSE 命中项展开连接，否则跳转到管理页定位。
   */
  const handleActivateRow = (): void => {
    if (showSseAccordion) {
      onToggleSseExpanded(rule.id);
    } else {
      onJumpToRule(rule.id);
    }
  };

  return (
    <li
      className={`overflow-hidden rounded-md border border-transparent transition-colors ${
        isMatched ? 'bg-[var(--hit-surface)]' : ''
      }`}
    >
      <div
        role="button"
        tabIndex={0}
        aria-label={showSseAccordion ? t('popup.sseToggleConnections') : t('popup.jumpToRule')}
        aria-expanded={showSseAccordion ? isSseAccordionOpen : undefined}
        aria-controls={showSseAccordion ? sseConnectionsId : undefined}
        onClick={handleActivateRow}
        onKeyDown={(event) => {
          // 焦点在 Switch 等子控件上时按键交给它自己处理，避免误触发规则行。
          if (event.target !== event.currentTarget) {
            return;
          }
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            handleActivateRow();
          }
        }}
        className={`flex cursor-pointer items-center justify-between gap-2 px-1.5 py-1 transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary ${
          isMatched ? 'hover:bg-[var(--hit-surface-hover)]' : 'hover:bg-muted/60'
        }`}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {/* 开关自成一体：拦下冒泡，避免切换启停时误触发整卡片的跳转。 */}
          <span
            className="contents"
            onClick={(event) => event.stopPropagation()}
          >
            <Switch
              variant="rule"
              checked={rule.enabled}
              onCheckedChange={() => onToggleRule(rule.id)}
            />
          </span>
          <span
            className={`min-w-0 flex-1 truncate text-sm ${
              rule.enabled ? 'text-foreground' : 'text-muted-foreground'
            }`}
            title={rule.name}
          >
            {rule.name}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {statusLabel && (
            // 说明文字走自绘气泡：原生 title 出现慢且会被规则标题覆盖。
            <span className="contents" onClick={(event) => event.stopPropagation()}>
              <HoverHint
                label={isMatched ? t('popup.jumpToRule') : statusLabel}
                content={isMatched
                  ? <span>{statusLabel} · {t('popup.jumpToRule')}</span>
                  : statusLabel}
                className={`items-center justify-center transition-colors ${
                  issue
                    ? 'size-4 text-destructive'
                    : skipReason
                      ? 'size-4 text-warning'
                      : 'size-5 cursor-pointer text-primary hover:bg-primary/15 hover:text-primary'
                }`}
                onClick={isMatched ? () => onJumpToRule(rule.id) : undefined}
              >
                {issue ? (
                  <AlertTriangle aria-hidden="true" className="size-3.5" />
                ) : skipReason ? (
                  <CircleSlash aria-hidden="true" className="size-3.5" />
                ) : (
                  <Target aria-hidden="true" className="size-3.5" />
                )}
              </HoverHint>
            </span>
          )}
          <Badge
            variant={rule.enabled ? 'default' : 'muted'}
            className="shrink-0 px-1.5 py-0 text-[11px]"
          >
            {formatRuleMethodsSummary(t, rule, true)}
          </Badge>
          {showSseAccordion && (
            <ChevronDown
              aria-hidden="true"
              className={`size-3.5 text-muted-foreground transition-transform ${
                isSseAccordionOpen ? '' : '-rotate-90'
              }`}
            />
          )}
        </div>
      </div>
      {showSseAccordion && isSseAccordionOpen && manualSseAction && (
        <div id={sseConnectionsId} className="border-t border-border/70 p-1.5">
          <SseConnectionList
            action={manualSseAction}
            connections={sseConnections}
            loadStatus={sseDebugSessionStatus}
            pendingSessionId={pendingSseSessionId}
            failedSessionId={failedSseSessionId}
            onSendNext={(action, session, event) =>
              void onSendNextSse(action, session, event)}
            onRetry={onRetrySse}
          />
        </div>
      )}
    </li>
  );
}
