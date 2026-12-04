import { useState } from 'react';
import { DndContext, DragOverlay, closestCenter, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { FolderPlus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { DnrRegistrationIssues, Rule, RuleGroup } from '@req-freedom/shared';
import { Button } from '@/components/ui/button';
import { AddRuleMenu } from './AddRuleMenu';
import {
  reorderByDragEvent,
  restrictToVerticalAxis,
  useSortableSensors,
} from './dnd-helpers';
import { DEFAULT_GROUP_SENTINEL } from './rule-helpers';
import { GroupCardOverlay, SortableGroupCard } from './SortableGroupCard';

/** `RuleGroupList` 组件属性。 */
interface RuleGroupListProps {
  /** 全部规则分组（用于区分“无规则”与“筛选结果为空”及拖拽重排基准）。 */
  groups: RuleGroup[];
  /** 经搜索与筛选后的可见分组列表。 */
  visibleGroups: RuleGroup[];
  /** 判断分组当前是否折叠的方法。 */
  isGroupCollapsed: (groupId: string) => boolean;
  /** 当前需临时高亮定位的规则 ID。 */
  highlightedRuleId: string | null;
  /** 各规则的 DNR 注册失败记录。 */
  dnrIssues: DnrRegistrationIssues;
  /** 新建空白规则分组回调。 */
  onCreateGroup: () => void;
  /** 分组拖拽排序完成后的提交回调。 */
  onReorderGroups: (reordered: RuleGroup[], updatedGroupIds: string[]) => void;
  /** 切换分组启停状态回调。 */
  onToggleGroup: (groupId: string) => void;
  /** 重命名分组回调。 */
  onRenameGroup: (groupId: string, name: string) => void;
  /** 删除分组回调。 */
  onDeleteGroup: (groupId: string) => void;
  /** 在指定分组下新建空白规则回调。 */
  onAddRule: (groupId: string) => void;
  /** 在指定分组下打开模板库回调。 */
  onOpenTemplates: (groupId: string) => void;
  /** 在指定分组下打开 cURL 导入回调。 */
  onImportCurl: (groupId: string) => void;
  /** 切换单条规则启停状态回调。 */
  onToggleRule: (ruleId: string) => void;
  /** 编辑单条规则回调。 */
  onEditRule: (rule: Rule) => void;
  /** 复制单条规则回调。 */
  onDuplicateRule: (ruleId: string) => void;
  /** 删除单条规则回调。 */
  onDeleteRule: (ruleId: string) => void;
  /** 分组内规则拖拽重排回调。 */
  onReorderRules: (groupId: string, nextRules: Rule[]) => void;
  /** 切换分组折叠状态回调。 */
  onToggleCollapse: (groupId: string) => void;
}

/**
 * Options 页规则分组列表区：封装空态引导、无匹配提示、分组拖拽重排及底部新建分组入口。
 * @param props 分组列表数据、状态与所有分组/规则交互回调
 * @returns 规则分组列表区域元素
 */
export function RuleGroupList({
  groups,
  visibleGroups,
  isGroupCollapsed,
  highlightedRuleId,
  dnrIssues,
  onCreateGroup,
  onReorderGroups,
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
  onToggleCollapse,
}: RuleGroupListProps) {
  /** 国际化翻译函数。 */
  const { t } = useTranslation();
  /** 当前正在拖拽的分组 ID，用于渲染外层分组 DragOverlay 预览。 */
  const [activeGroupId, setActiveGroupId] = useState<string | null>(null);
  /** 分组列表拖拽用的传感器（与各分组内规则列表的传感器相互独立）。 */
  const groupSensors = useSortableSensors();
  /** 正在拖拽的分组对象。 */
  const activeGroup = activeGroupId ? groups.find((group) => group.id === activeGroupId) : undefined;

  /**
   * 分组拖拽结束：计算重排结果并通知上层持久化。
   * @param event dnd-kit 拖拽结束事件
   */
  const handleGroupDragEnd = (event: DragEndEvent): void => {
    setActiveGroupId(null);
    /** 校验并计算出的重排结果。 */
    const result = reorderByDragEvent(groups, event);
    if (result) {
      onReorderGroups(result.reordered, [result.activeId, result.overId]);
    }
  };

  if (groups.length === 0) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border bg-card px-6 py-16 text-center">
        <span className="flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary">
          <FolderPlus className="size-6" />
        </span>
        <div>
          <p className="text-sm font-medium">{t('app.emptyState.title')}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {t('app.emptyState.hint', { defaultGroupName: t('group.autoDefaultName') })}
          </p>
        </div>
        <div className="flex gap-2">
          <AddRuleMenu
            label={t('app.newRule')}
            onBlank={() => onAddRule(DEFAULT_GROUP_SENTINEL)}
            onTemplate={() => onOpenTemplates(DEFAULT_GROUP_SENTINEL)}
            onCurl={() => onImportCurl(DEFAULT_GROUP_SENTINEL)}
          />
          <Button variant="outline" size="sm" onClick={onCreateGroup}>
            <FolderPlus />
            {t('app.newGroup')}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <>
      {visibleGroups.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-border bg-card px-6 py-16 text-center">
          <p className="text-sm font-medium">{t('app.noMatchingGroups')}</p>
          <p className="text-xs text-muted-foreground">{t('app.noMatchingGroupsHint')}</p>
        </div>
      ) : (
        <DndContext
          sensors={groupSensors}
          collisionDetection={closestCenter}
          modifiers={[restrictToVerticalAxis]}
          onDragStart={(event) => setActiveGroupId(String(event.active.id))}
          onDragEnd={handleGroupDragEnd}
          onDragCancel={() => setActiveGroupId(null)}
        >
          <SortableContext
            items={visibleGroups.map((group) => group.id)}
            strategy={verticalListSortingStrategy}
          >
            <div className="flex flex-col gap-3">
              {visibleGroups.map((group) => (
                <SortableGroupCard
                  key={group.id}
                  group={group}
                  onToggleGroup={onToggleGroup}
                  onRenameGroup={onRenameGroup}
                  onDeleteGroup={onDeleteGroup}
                  onAddRule={onAddRule}
                  onOpenTemplates={onOpenTemplates}
                  onImportCurl={onImportCurl}
                  onToggleRule={onToggleRule}
                  onEditRule={onEditRule}
                  onDuplicateRule={onDuplicateRule}
                  onDeleteRule={onDeleteRule}
                  onReorderRules={onReorderRules}
                  collapsed={isGroupCollapsed(group.id)}
                  onToggleCollapse={onToggleCollapse}
                  highlightedRuleId={highlightedRuleId}
                  dnrIssues={dnrIssues}
                />
              ))}
            </div>
          </SortableContext>
          <DragOverlay>
            {activeGroup ? <GroupCardOverlay group={activeGroup} /> : null}
          </DragOverlay>
        </DndContext>
      )}
      <Button variant="outline" className="w-full" onClick={onCreateGroup}>
        <FolderPlus />
        {t('app.newGroup')}
      </Button>
    </>
  );
}
