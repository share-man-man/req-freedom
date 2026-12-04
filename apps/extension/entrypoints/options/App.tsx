import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  createConfigurationExport,
  EMPTY_CONFIGURATION_HISTORY_STATUS,
  type ConfigurationHistoryStatus,
} from '@req-freedom/core';
import type { DnrRegistrationIssues, Rule, RuleGroup } from '@req-freedom/shared';
import {
  FILTER_ALL,
  OptionsView,
  RuleExecutionChannel,
  RuleImportTab,
  RuleStatusFilter,
} from '@req-freedom/shared';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { useConfigPersistence } from '@/lib/hooks/use-config-persistence';
import { useSetToggle } from '@/lib/hooks/use-set-toggle';
import { useStorageState } from '@/lib/hooks/use-storage-state';
import {
  initializeConfigurationHistory,
  redoConfiguration,
  undoConfiguration,
  watchConfigurationHistory,
} from '@/lib/configuration-history';
import { createRuleGroup, createSampleRule, instantiateRuleTemplate } from '@/lib/factories';
import { fetchHitTabSummaries, sumHitRecords } from '@/lib/clients/rule-hit-client';
import {
  getDnrIssues,
  getEnabled,
  getGroups,
  watchDnrIssues,
  watchEnabled,
  watchGroups,
  watchHitTabsChanged,
} from '@/lib/storage';
import type { RuleTemplate } from '@/lib/templates';
import { ManagementStatistics } from '@/features/dashboard/ManagementStatistics';
import { OptionsPageHeader } from '@/features/dashboard/OptionsPageHeader';
import { RuleManagementToolbar } from '@/features/dashboard/RuleManagementToolbar';
import RequestLogPanel from '@/features/request-log/RequestLogPanel';
import RuleEditor from '@/features/rule-editor/RuleEditor';
import { RuleImportModal } from '@/features/rule-import/RuleImportModal';
import {
  DEFAULT_GROUP_SENTINEL,
  duplicateRuleInGroups,
  filterVisibleGroups,
  findRuleOwnerGroup,
  mergeSavedRule,
} from '@/features/rules/rule-helpers';
import { RuleGroupList } from '@/features/rules/RuleGroupList';
import { useConfigurationTransfer } from '@/features/rules/useConfigurationTransfer';
import { useOptionsKeyboardShortcuts } from '@/features/rules/useOptionsKeyboardShortcuts';
import { useRuleHighlight } from '@/features/rules/useRuleHighlight';
import TemplateLibrary from '@/features/rules/TemplateLibrary';

/** 规则编辑对话框的状态：正在编辑/新建的规则草稿及其所属分组。 */
interface RuleDialogState {
  /** 规则所属分组 ID。 */
  groupId: string;
  /** 规则草稿。 */
  rule: Rule;
  /** 是否为新建。 */
  isNew: boolean;
}

/**
 * Options 主界面：协调规则分组、统计/筛选工作台、请求日志、模板库与导入/编辑弹窗。
 * @returns Options 根界面元素
 */
export default function App() {
  /** 国际化翻译函数。 */
  const { t } = useTranslation();
  /** 规则分组列表：先订阅再首次读取，与原内容一致时复用引用避免本页写入回声触发重渲染。 */
  const [groups, setGroups] = useStorageState<RuleGroup[]>(
    [],
    getGroups,
    watchGroups,
    (previousGroups, nextGroups) =>
      JSON.stringify(previousGroups) === JSON.stringify(nextGroups),
  );
  /** 全局开关状态，与 popup 顶部开关共用同一份 storage。 */
  const [globalEnabled, setGlobalEnabled] = useStorageState(true, getEnabled, watchEnabled);
  /** 当前配置时间线的撤销 / 重做能力。 */
  const [historyStatus, setHistoryStatus] = useStorageState<ConfigurationHistoryStatus>(
    EMPTY_CONFIGURATION_HISTORY_STATUS,
    initializeConfigurationHistory,
    watchConfigurationHistory,
  );
  /** 各规则的 DNR 注册失败记录，用于在规则行上标出不会生效的动作。 */
  const [dnrIssues] = useStorageState<DnrRegistrationIssues>({}, getDnrIssues, watchDnrIssues);
  /** 正在恢复历史快照时锁定按钮，避免连续点击造成游标竞争。 */
  const [historyBusy, setHistoryBusy] = useState(false);
  /** 规则编辑对话框状态，null 表示关闭。 */
  const [ruleDialog, setRuleDialog] = useState<RuleDialogState | null>(null);
  /** 模板库对话框的目标分组 ID；非 null 即打开。 */
  const [templateTargetGroupId, setTemplateTargetGroupId] = useState<string | null>(null);
  /** 当前导入弹窗展示的导入方式；null 表示关闭。 */
  const [ruleImportDialog, setRuleImportDialog] = useState<RuleImportTab | null>(null);
  /** cURL 导入的目标分组；从头部进入时为 null，表示沿用首个分组。 */
  const [curlTargetGroupId, setCurlTargetGroupId] = useState<string | null>(null);
  /** 已折叠的分组 ID 集合（纯视图状态，不持久化）。 */
  const collapsedGroups = useSetToggle<string>();
  /** 搜索分组名、规则名与匹配内容的关键词。 */
  const [searchQuery, setSearchQuery] = useState('');
  /** 分组启用状态筛选。 */
  const [statusFilter, setStatusFilter] = useState<RuleStatusFilter>(RuleStatusFilter.All);
  /** 规则执行通道筛选。 */
  const [channelFilter, setChannelFilter] = useState<RuleExecutionChannel | typeof FILTER_ALL>(FILTER_ALL);
  /** 当前展示的主视图（规则列表 / 请求日志）。 */
  const [view, setView] = useState<OptionsView>(OptionsView.Rules);
  /** 各标签页合计的命中记录条数。 */
  const [hitRecordCount, setHitRecordCount] = useState(0);

  // 命中条数读一次后订阅命中镜像：统计卡片随页面的新请求增长，无需手动刷新管理页。
  useEffect(() => {
    /** 重新汇总各标签页的命中条数；读取失败时保留上一次数字。 */
    const refresh = (): void => {
      void fetchHitTabSummaries()
        .then((summaries) => setHitRecordCount(sumHitRecords(summaries ?? [])))
        .catch(() => undefined);
    };
    refresh();
    return watchHitTabsChanged(refresh);
  }, []);

  /** 规则定位、清筛选、展开分组与 5 秒高亮状态管理。 */
  const { highlightedRuleId, highlightRule } = useRuleHighlight({
    groups,
    onActivateRulesView: () => setView(OptionsView.Rules),
    onClearFilters: () => {
      setSearchQuery('');
      setStatusFilter(RuleStatusFilter.All);
      setChannelFilter(FILTER_ALL);
    },
    onExpandGroup: collapsedGroups.remove,
  });

  /** 统一的配置提交与全局/分组/规则开关持久化方法。 */
  const { persistGroups: persist, toggleGlobalEnabled, toggleGroup, toggleRule } =
    useConfigPersistence({
      enabled: globalEnabled,
      setEnabled: setGlobalEnabled,
      groups,
      setGroups,
      t,
    });

  /** 配置导出、JSON 覆盖导入与 HAR 批量追加控制器。 */
  const { transferMessage, handleExport, handleImport, handleCommitHarImport } =
    useConfigurationTransfer({
      groups,
      setGroups,
      resetCollapsedGroups: collapsedGroups.reset,
      closeImportDialog: () => setRuleImportDialog(null),
      t,
    });

  /**
   * 合并撤销与重做逻辑，在锁期内恢复配置快照并同步历史游标。
   * @param direction 历史恢复方向（undo / redo）
   * @returns 异步历史恢复完成后的 Promise
   */
  const restoreHistory = useCallback(async (direction: 'undo' | 'redo'): Promise<void> => {
    setHistoryBusy(true);
    try {
      /** 历史仓库恢复的目标配置。 */
      const result =
        direction === 'undo' ? await undoConfiguration() : await redoConfiguration();
      if (result) {
        setGroups(result.snapshot.groups);
        setGlobalEnabled(result.snapshot.enabled);
        setHistoryStatus(result.status);
      }
    } finally {
      setHistoryBusy(false);
    }
  }, [setGlobalEnabled, setGroups, setHistoryStatus]);

  useOptionsKeyboardShortcuts({
    busy: historyBusy,
    canUndo: historyStatus.canUndo,
    canRedo: historyStatus.canRedo,
    onUndo: () => void restoreHistory('undo'),
    onRedo: () => void restoreHistory('redo'),
  });

  /**
   * 删除分组（非空时二次确认）。
   * @param id 待删除分组 ID
   */
  const handleDeleteGroup = (id: string): void => {
    /** 待删除的分组。 */
    const target = groups.find((group) => group.id === id);
    if (
      target &&
      target.rules.length > 0 &&
      !window.confirm(t('app.deleteGroupConfirm', { name: target.name, count: target.rules.length }))
    ) {
      return;
    }
    void persist(groups.filter((group) => group.id !== id), t('app.deleteGroup'));
  };

  /**
   * 保存新建/编辑规则并关闭弹窗。
   * @param rule 校验通过的规则对象
   * @param targetGroupId 目标分组 ID
   */
  const handleSaveRule = (rule: Rule, targetGroupId: string): void => {
    /** 合并保存后的新分组与受影响分组 ID。 */
    const { nextGroups, updatedGroupIds } = mergeSavedRule(groups, rule, targetGroupId, t);
    /** 本次操作历史标签。 */
    const label = targetGroupId === DEFAULT_GROUP_SENTINEL || ruleDialog?.isNew ? t('app.newRule') : t('app.edit');
    void persist(nextGroups, label, updatedGroupIds);
    setRuleDialog(null);
  };

  /** 所有分组内的规则总数。 */
  const totalRuleCount = groups.reduce((count, group) => count + group.rules.length, 0);
  /** 当前实际生效的规则数量。 */
  const enabledRuleCount = groups.reduce(
    (count, group) => count + group.rules.filter((rule) => group.enabled && rule.enabled).length,
    0,
  );
  /** 筛选后的可见分组列表。 */
  const visibleGroups = useMemo(
    () => filterVisibleGroups(groups, searchQuery, statusFilter, channelFilter),
    [channelFilter, groups, searchQuery, statusFilter],
  );
  /** 供编辑器与 HAR 导入使用的分组选项。 */
  const groupOptions = groups.map((group) => ({ id: group.id, name: group.name }));
  /** 向默认分组新建首条规则时注入的占位选项。 */
  const editorGroupOptions =
    ruleDialog?.groupId === DEFAULT_GROUP_SENTINEL
      ? [{ id: DEFAULT_GROUP_SENTINEL, name: t('group.autoDefaultName') }, ...groupOptions]
      : groupOptions;
  /** 配置导入弹窗打开时才惰性序列化当前配置。 */
  const configImportInitialContent = useMemo(
    () =>
      ruleImportDialog === RuleImportTab.Config && groups.length > 0
        ? JSON.stringify(createConfigurationExport(groups, globalEnabled), null, 2)
        : '',
    [globalEnabled, groups, ruleImportDialog],
  );

  return (
    <div className="min-h-screen">
      <OptionsPageHeader
        enabled={globalEnabled}
        onToggleEnabled={(next) => void toggleGlobalEnabled(next)}
        canUndo={historyStatus.canUndo && !historyBusy}
        canRedo={historyStatus.canRedo && !historyBusy}
        undoLabel={historyStatus.undoLabel}
        redoLabel={historyStatus.redoLabel}
        onUndo={() => void restoreHistory('undo')}
        onRedo={() => void restoreHistory('redo')}
        onImport={() => {
          setCurlTargetGroupId(null);
          setRuleImportDialog(RuleImportTab.Config);
        }}
        onExport={() => void handleExport()}
      />
      <main className="mx-auto max-w-[1440px] space-y-5 px-6 py-6">
        {view === OptionsView.Logs ? (
          <RequestLogPanel groups={groups} onBack={() => setView(OptionsView.Rules)} onJumpToRule={highlightRule} />
        ) : (
          <>
            {groups.length > 0 && (
              <>
                <ManagementStatistics
                  groupCount={groups.length}
                  ruleCount={totalRuleCount}
                  enabledRuleCount={enabledRuleCount}
                  hitRecordCount={hitRecordCount}
                  onOpenRequestLog={() => setView(OptionsView.Logs)}
                />
                <RuleManagementToolbar
                  searchQuery={searchQuery}
                  onSearchQueryChange={setSearchQuery}
                  statusFilter={statusFilter}
                  onStatusFilterChange={setStatusFilter}
                  channelFilter={channelFilter}
                  onChannelFilterChange={setChannelFilter}
                />
              </>
            )}
            {transferMessage && (
              <p className="rounded-lg border border-border/80 bg-card px-4 py-3 text-sm text-muted-foreground shadow-sm" role="status">
                {transferMessage}
              </p>
            )}
            <RuleGroupList
              groups={groups}
              visibleGroups={visibleGroups}
              isGroupCollapsed={collapsedGroups.has}
              highlightedRuleId={highlightedRuleId}
              dnrIssues={dnrIssues}
              onCreateGroup={() => void persist([...groups, createRuleGroup(t)], t('app.newGroup'))}
              onReorderGroups={(reordered, updatedIds) => void persist(reordered, t('app.dragToReorderGroup'), updatedIds)}
              onToggleGroup={(id) => void toggleGroup(id)}
              onRenameGroup={(id, name) => void persist(groups.map((item) => (item.id === id ? { ...item, name } : item)), t('app.edit'), [id])}
              onDeleteGroup={handleDeleteGroup}
              onAddRule={(groupId) => setRuleDialog({ groupId, rule: createSampleRule(t), isNew: true })}
              onOpenTemplates={setTemplateTargetGroupId}
              onImportCurl={(groupId) => {
                setCurlTargetGroupId(groupId);
                setRuleImportDialog(RuleImportTab.Curl);
              }}
              onToggleRule={(ruleId) => void toggleRule(ruleId)}
              onEditRule={(rule) => {
                /** 规则所属分组。 */
                const owner = findRuleOwnerGroup(groups, rule.id);
                if (owner) setRuleDialog({ groupId: owner.id, rule, isNew: false });
              }}
              onDuplicateRule={(ruleId) => {
                /** 复制结果。 */
                const duplicated = duplicateRuleInGroups(groups, ruleId, t);
                if (duplicated) void persist(duplicated.nextGroups, t('app.duplicate'), [duplicated.ownerGroupId]);
              }}
              onDeleteRule={(ruleId) => {
                /** 被删除规则原本所属的分组。 */
                const ownerGroupId = findRuleOwnerGroup(groups, ruleId)?.id;
                void persist(
                  groups.map((item) => ({ ...item, rules: item.rules.filter((rule) => rule.id !== ruleId) })),
                  t('app.delete'),
                  ownerGroupId ? [ownerGroupId] : [],
                );
              }}
              onReorderRules={(groupId, nextRules) =>
                void persist(groups.map((item) => (item.id === groupId ? { ...item, rules: nextRules } : item)), t('app.dragToReorder'), [groupId])
              }
              onToggleCollapse={collapsedGroups.toggle}
            />
          </>
        )}
      </main>
      <TemplateLibrary
        open={templateTargetGroupId !== null}
        onClose={() => setTemplateTargetGroupId(null)}
        onUse={(template: RuleTemplate) => {
          /** 规则应归属的分组。 */
          const targetGroupId = templateTargetGroupId ?? DEFAULT_GROUP_SENTINEL;
          setTemplateTargetGroupId(null);
          setRuleDialog({ groupId: targetGroupId, rule: instantiateRuleTemplate(t, template), isNew: true });
        }}
      />
      <Dialog open={ruleDialog !== null} onOpenChange={(open) => !open && setRuleDialog(null)}>
        <DialogContent className="h-[82vh] max-w-3xl" onPointerDownOutside={(event) => event.preventDefault()}>
          {ruleDialog && (
            <RuleEditor
              key={ruleDialog.rule.id}
              rule={ruleDialog.rule}
              isNew={ruleDialog.isNew}
              groups={editorGroupOptions}
              groupId={ruleDialog.groupId}
              onSave={handleSaveRule}
              onCancel={() => setRuleDialog(null)}
            />
          )}
        </DialogContent>
      </Dialog>
      <RuleImportModal
        activeTab={ruleImportDialog}
        curlOnly={curlTargetGroupId !== null}
        configInitialContent={configImportInitialContent}
        groups={groupOptions}
        onTabChange={setRuleImportDialog}
        onClose={() => setRuleImportDialog(null)}
        onImportConfig={handleImport}
        onContinueCurl={(rule) => {
          /** cURL 解析结果应落入的分组。 */
          const groupId = curlTargetGroupId ?? groups[0]?.id ?? DEFAULT_GROUP_SENTINEL;
          setRuleImportDialog(null);
          setRuleDialog({ groupId, rule, isNew: true });
        }}
        onCommitHar={handleCommitHarImport}
      />
    </div>
  );
}
