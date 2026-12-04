import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { GripVertical } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { DnrRegistrationIssue, Rule } from '@req-freedom/shared';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { DRAG_HANDLE_CLASS, DragHandle } from './DragHandles';
import {
  RULE_ROW_ACTIONS,
  RULE_ROW_GRID,
  RuleRowCells,
  type RuleRowActionKey,
} from './RuleRowCells';

/** SortableRuleRow 组件属性。 */
interface SortableRuleRowProps {
  /** 行对应的规则。 */
  rule: Rule;
  /** 该规则的 DNR 注册失败记录；未失败时为 undefined。 */
  issue?: DnrRegistrationIssue;
  /** 切换启用状态回调。 */
  onToggle: (id: string) => void;
  /** 进入编辑回调。 */
  onEdit: (rule: Rule) => void;
  /** 复制回调。 */
  onDuplicate: (id: string) => void;
  /** 删除回调。 */
  onDelete: (id: string) => void;
  /** 是否为 popup 跳转后需要强调的目标规则。 */
  highlighted: boolean;
}

/**
 * 可拖拽排序的规则行（div + Grid 实现，保证 dnd-kit 排序动画顺滑）。
 * @param props 规则数据、操作回调与高亮状态
 */
export function SortableRuleRow({
  rule,
  issue,
  onToggle,
  onEdit,
  onDuplicate,
  onDelete,
  highlighted,
}: SortableRuleRowProps) {
  const { t } = useTranslation();
  /** dnd-kit 排序钩子：提供拖拽句柄监听、位移与拖拽态。 */
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: rule.id,
  });
  /** 操作列各按钮的点击回调，与 RULE_ROW_ACTIONS 的 key 一一对应。 */
  const actionHandlers: Record<RuleRowActionKey, () => void> = {
    duplicate: () => onDuplicate(rule.id),
    edit: () => onEdit(rule),
    delete: () => onDelete(rule.id),
  };

  return (
    <div
      ref={setNodeRef}
      id={`rule-${encodeURIComponent(rule.id)}`}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      // 拖拽中原行完全透明留出空位，跟随光标的是 DragOverlay 里的副本
      className={`${RULE_ROW_GRID} group border-t border-border/80 px-4 py-2.5 transition-colors hover:bg-primary/[0.03] ${
        highlighted ? 'rule-target-highlight' : ''
      } ${isDragging ? 'opacity-0' : ''}`}
    >
      <DragHandle title={t('app.dragToReorder')} handleProps={{ ...attributes, ...listeners }} />
      <Switch variant="rule" checked={rule.enabled} onCheckedChange={() => onToggle(rule.id)} />
      <RuleRowCells rule={rule} issue={issue} />
      <div className="flex justify-end gap-1">
        {RULE_ROW_ACTIONS.map(({ key, Icon, titleKey, className }) => (
          <Button
            key={key}
            variant="ghost"
            size="icon"
            className={`size-8 ${className}`}
            title={t(titleKey)}
            onClick={actionHandlers[key]}
          >
            <Icon className="size-4" />
          </Button>
        ))}
      </div>
    </div>
  );
}

/**
 * 拖拽规则时跟随光标的预览：与真实行 1:1 还原（单行浮起样式）。
 * @param props 正在拖拽的规则
 */
export function RuleRowOverlay({ rule }: { rule: Rule }) {
  return (
    <div className="rounded-lg border border-border bg-card shadow-lg">
      <div className={`${RULE_ROW_GRID} px-4 py-2.5`}>
        <span className={DRAG_HANDLE_CLASS}>
          <GripVertical className="size-4" />
        </span>
        <Switch variant="rule" checked={rule.enabled} onCheckedChange={() => {}} />
        <RuleRowCells rule={rule} />
        <div className="flex justify-end gap-1 text-muted-foreground">
          {RULE_ROW_ACTIONS.map(({ key, Icon }) => (
            <span key={key} className="flex size-8 items-center justify-center">
              <Icon className="size-4" />
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
