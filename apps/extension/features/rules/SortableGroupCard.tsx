import { useState } from 'react';
import { DndContext, DragOverlay, closestCenter, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { ChevronDown, Trash2 } from 'lucide-react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import type { DnrRegistrationIssues, Rule, RuleGroup } from '@req-freedom/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { AddRuleMenu } from './AddRuleMenu';
import {
  DND_MEASURING,
  reorderByDragEvent,
  restrictToVerticalAxis,
  useSortableSensors,
} from './dnd-helpers';
import { DragHandle } from './DragHandles';
import { GroupNameInput } from './GroupNameInput';
import { RuleColumnsHeader } from './RuleRowCells';
import { RuleRowOverlay, SortableRuleRow } from './SortableRuleRow';

/** SortableGroupCard 组件属性。 */
interface SortableGroupCardProps {
  /** 分组数据。 */
  group: RuleGroup;
  /** 切换整组启用状态。 */
  onToggleGroup: (id: string) => void;
  /** 重命名分组。 */
  onRenameGroup: (id: string, name: string) => void;
  /** 删除分组。 */
  onDeleteGroup: (id: string) => void;
  /** 向分组内新增空白规则。 */
  onAddRule: (groupId: string) => void;
  /** 为该分组打开模板库（选用模板后规则落到本组）。 */
  onOpenTemplates: (groupId: string) => void;
  /** 为该分组打开 cURL 导入（解析出的规则落到本组）。 */
  onImportCurl: (groupId: string) => void;
  /** 切换组内单条规则启用状态。 */
  onToggleRule: (ruleId: string) => void;
  /** 编辑组内规则。 */
  onEditRule: (rule: Rule) => void;
  /** 复制组内规则。 */
  onDuplicateRule: (ruleId: string) => void;
  /** 删除组内规则。 */
  onDeleteRule: (ruleId: string) => void;
  /** 组内规则重排后的回调（传入重排后的规则列表）。 */
  onReorderRules: (groupId: string, nextRules: Rule[]) => void;
  /** 是否折叠（折叠后隐藏组内规则列表）。 */
  collapsed: boolean;
  /** 切换折叠状态。 */
  onToggleCollapse: (groupId: string) => void;
  /** popup 跳转后需要强调的目标规则 ID。 */
  highlightedRuleId: string | null;
  /** 各规则的 DNR 注册失败记录。 */
  dnrIssues: DnrRegistrationIssues;
}

/**
 * 将 ISO 时间格式化为用于分组摘要的相对时间。
 * @param t 当前语言下的翻译函数
 * @param updatedAt 分组最近更新时间
 * @returns 便于快速扫读的相对时间文案
 */
function formatRelativeTime(t: TFunction, updatedAt: string): string {
  /** 解析后的时间戳。 */
  const timestamp = Date.parse(updatedAt);
  if (Number.isNaN(timestamp)) {
    return t('app.relativeTime.none');
  }
  /** 当前时间与目标时间的分钟差，未来时间按刚刚处理。 */
  const elapsedMinutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60_000));
  if (elapsedMinutes < 1) {
    return t('app.relativeTime.justNow');
  }
  if (elapsedMinutes < 60) {
    return t('app.relativeTime.minutesAgo', { count: elapsedMinutes });
  }
  /** 当前时间与目标时间的小时差。 */
  const elapsedHours = Math.floor(elapsedMinutes / 60);
  if (elapsedHours < 24) {
    return t('app.relativeTime.hoursAgo', { count: elapsedHours });
  }
  /** 当前时间与目标时间的天数差。 */
  const elapsedDays = Math.floor(elapsedHours / 24);
  return t('app.relativeTime.daysAgo', { count: elapsedDays });
}

/**
 * 分组卡片：整组可拖拽排序（由外层 DndContext 承载）+ 组开关 + 就地重命名 + 增删规则。
 *
 * 组内规则用卡片内部独立的 DndContext 排序，使两层拖拽的碰撞检测彻底隔离、互不干扰。
 * @param props 分组数据、规则操作回调、折叠态与高亮状态
 */
export function SortableGroupCard({
  group,
  onToggleGroup,
  onRenameGroup,
  onDeleteGroup,
  onAddRule,
  onOpenTemplates,
  onImportCurl,
  onToggleRule,
  onEditRule,
  onDuplicateRule,
  onDeleteRule,
  onReorderRules,
  collapsed,
  onToggleCollapse,
  highlightedRuleId,
  dnrIssues,
}: SortableGroupCardProps) {
  const { t } = useTranslation();
  /** dnd-kit 排序钩子：作用于整张分组卡片（仅由标题栏的拖拽句柄触发）。 */
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: group.id,
  });
  /** 组内规则拖拽用的独立传感器。 */
  const ruleSensors = useSortableSensors();
  /** 组内正在拖拽的规则 ID，用于内层 DragOverlay 预览。 */
  const [activeRuleId, setActiveRuleId] = useState<string | null>(null);
  /** 组内正在拖拽的规则对象。 */
  const activeRule = activeRuleId
    ? group.rules.find((rule) => rule.id === activeRuleId)
    : undefined;

  /**
   * 组内规则拖拽结束：在本组内重排。
   * @param event dnd-kit 拖拽结束事件
   */
  const handleRuleDragEnd = (event: DragEndEvent): void => {
    setActiveRuleId(null);
    /** 校验并计算出的重排结果。 */
    const result = reorderByDragEvent(group.rules, event);
    if (result) {
      onReorderRules(group.id, result.reordered);
    }
  };

  return (
    <Card
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`glow-surface overflow-hidden border-border/80 shadow-sm ${
        isDragging ? 'opacity-0' : ''
      }`}
    >
      <CardHeader
        className={`flex-row items-center gap-2 px-4 py-3.5 ${
          collapsed ? '' : 'border-b border-border/80'
        }`}
      >
        <DragHandle
          title={t('app.dragToReorderGroup')}
          handleProps={{ ...attributes, ...listeners }}
        />
        <button
          type="button"
          className="flex items-center justify-center rounded p-1 text-muted-foreground transition-colors hover:text-foreground"
          title={collapsed ? t('app.expand') : t('app.collapse')}
          aria-expanded={!collapsed}
          onClick={() => onToggleCollapse(group.id)}
        >
          <ChevronDown
            className={`size-4 transition-transform ${collapsed ? '-rotate-90' : ''}`}
          />
        </button>
        <Switch
          variant="group"
          checked={group.enabled}
          onCheckedChange={() => onToggleGroup(group.id)}
          title={group.enabled ? t('app.disableGroup') : t('app.enableGroup')}
        />
        <GroupNameInput value={group.name} onCommit={(name) => onRenameGroup(group.id, name)} />
        <Badge
          variant="secondary"
          className="shrink-0 border-transparent bg-primary/10 text-primary"
        >
          {t('app.groupRuleCount', { count: group.rules.length })}
        </Badge>
        <Badge
          variant="secondary"
          className={`shrink-0 border-transparent ${
            group.enabled ? 'bg-success/10 text-success' : 'bg-muted text-muted-foreground'
          }`}
        >
          {group.enabled ? t('app.groupEnabled') : t('app.groupDisabled')}
        </Badge>
        <span className="shrink-0 whitespace-nowrap text-xs text-muted-foreground">
          {t('app.lastUpdated', { time: formatRelativeTime(t, group.updatedAt) })}
        </span>
        <AddRuleMenu
          label={t('app.addRule')}
          onBlank={() => onAddRule(group.id)}
          onTemplate={() => onOpenTemplates(group.id)}
          onCurl={() => onImportCurl(group.id)}
        />
        <Button
          variant="ghost"
          size="icon"
          className="size-8 shrink-0 text-muted-foreground hover:text-destructive"
          title={t('app.deleteGroup')}
          onClick={() => onDeleteGroup(group.id)}
        >
          <Trash2 className="size-4" />
        </Button>
      </CardHeader>

      {!collapsed && (
        <CardContent className={`p-0 ${group.enabled ? '' : 'opacity-60'}`}>
          {group.rules.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-muted-foreground">
              {t('app.emptyGroupHint')}
            </p>
          ) : (
            <>
              <RuleColumnsHeader />
              <DndContext
                sensors={ruleSensors}
                collisionDetection={closestCenter}
                measuring={DND_MEASURING}
                modifiers={[restrictToVerticalAxis]}
                onDragStart={(event) => setActiveRuleId(String(event.active.id))}
                onDragEnd={handleRuleDragEnd}
                onDragCancel={() => setActiveRuleId(null)}
              >
                <SortableContext
                  items={group.rules.map((rule) => rule.id)}
                  strategy={verticalListSortingStrategy}
                >
                  {group.rules.map((rule) => (
                    <SortableRuleRow
                      key={rule.id}
                      rule={rule}
                      issue={dnrIssues[rule.id]}
                      onToggle={onToggleRule}
                      onEdit={onEditRule}
                      onDuplicate={onDuplicateRule}
                      onDelete={onDeleteRule}
                      highlighted={rule.id === highlightedRuleId}
                    />
                  ))}
                </SortableContext>
                <DragOverlay>{activeRule ? <RuleRowOverlay rule={activeRule} /> : null}</DragOverlay>
              </DndContext>
            </>
          )}
        </CardContent>
      )}
    </Card>
  );
}

/**
 * 拖拽分组时跟随光标的预览：等宽高的轻量占位卡片，只展示分组名。
 * @param props 正在拖拽的分组
 */
export function GroupCardOverlay({ group }: { group: RuleGroup }) {
  return (
    <div className="flex h-full w-full items-center rounded-xl border border-border bg-card px-4 shadow-lg">
      <span className="truncate text-sm font-medium">{group.name}</span>
    </div>
  );
}
