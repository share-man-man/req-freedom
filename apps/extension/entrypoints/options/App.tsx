import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  allocateNextDnrRuleId,
  createConfigurationExport,
  EMPTY_CONFIGURATION_HISTORY_STATUS,
  type ConfigurationHistoryStatus,
} from '@req-freedom/core';
import type {
  DnrRegistrationIssues,
  McpBridgeRuntimeState,
  McpBridgeSettings,
  Rule,
  RuleGroup,
} from '@req-freedom/shared';
import {
  FILTER_ALL,
  OptionsView,
  RuleExecutionChannel,
  RuleImportTab,
  RuleStatusFilter,
  isDnrRule,
} from '@req-freedom/shared';
import { Button } from '@/components/ui/button';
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
import {
  createRuleGroup,
  createSampleRule,
  ensureUniqueDnrRuleId,
  instantiateRuleTemplate,
} from '@/lib/factories';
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
import {
  DEFAULT_MCP_BRIDGE_RUNTIME_STATE,
  DEFAULT_MCP_BRIDGE_SETTINGS,
  getMcpRuntimeState,
  getMcpSettings,
  requestMcpReconnect,
  saveMcpSettings,
  watchMcpRuntimeState,
  watchMcpSettings,
} from '@/lib/mcp-storage';
import type { RuleTemplate } from '@/lib/templates';
import { ManagementStatistics } from '@/features/dashboard/ManagementStatistics';
import { OptionsPageHeader } from '@/features/dashboard/OptionsPageHeader';
import { RuleManagementToolbar } from '@/features/dashboard/RuleManagementToolbar';
import { McpSettingsDialog } from '@/features/mcp/McpSettingsDialog';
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

/** 规则编辑弹窗当前的布局状态（由 `RuleEditor` 通过 `onLayoutChange` 同步）。 */
interface RuleEditorLayoutState {
  /** 当前展示的执行通道。 */
  channel: RuleExecutionChannel;
  /** 是否开启桌面宽屏分栏 JSON 预览。 */
  splitPreview: boolean;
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
  /** 本地 MCP WebSocket 桥接持久化设置。 */
  const [mcpSettings, setMcpSettings] = useStorageState<McpBridgeSettings>(
    DEFAULT_MCP_BRIDGE_SETTINGS,
    getMcpSettings,
    watchMcpSettings,
  );
  /** 本地 MCP 桥接实时连接状态与最近操作审计记录。 */
  const [mcpRuntimeState] = useStorageState<McpBridgeRuntimeState>(
    DEFAULT_MCP_BRIDGE_RUNTIME_STATE,
    getMcpRuntimeState,
    watchMcpRuntimeState,
  );
  /** MCP 设置弹窗是否打开。 */
  const [mcpDialogOpen, setMcpDialogOpen] = useState(false);
  /** 正在恢复历史快照时锁定按钮，避免连续点击造成游标竞争。 */
  const [historyBusy, setHistoryBusy] = useState(false);
  /** 规则编辑对话框状态，null 表示关闭。 */
  const [ruleDialog, setRuleDialog] = useState<RuleDialogState | null>(null);
  /** 规则编辑弹窗的动态宽度布局状态（关闭或重开时重置 `splitPreview`）。 */
  const [editorLayout, setEditorLayout] = useState<RuleEditorLayoutState>({
    channel: RuleExecutionChannel.Dnr,
    splitPreview: false,
  });

  /**
   * 打开规则编辑弹窗并按初始规则通道重置布局状态。
   * @param nextDialog 新的弹窗状态
   */
  const openRuleDialog = useCallback((nextDialog: RuleDialogState): void => {
    setEditorLayout({ channel: nextDialog.rule.channel, splitPreview: false });
    setRuleDialog(nextDialog);
  }, []);

  /**
   * 关闭规则编辑弹窗并重置分栏预览状态。
   */
  const closeRuleDialog = useCallback((): void => {
    setRuleDialog(null);
    setEditorLayout((previous) =>
      previous.splitPreview ? { ...previous, splitPreview: false } : previous,
    );
  }, []);

  /**
   * 同步 `RuleEditor` 内部的通道切换与宽屏分栏 JSON 预览开关。
   * @param nextLayout 最新的编辑器布局状态
   */
  const handleEditorLayoutChange = useCallback((nextLayout: RuleEditorLayoutState): void => {
    setEditorLayout((previous) =>
      previous.channel === nextLayout.channel && previous.splitPreview === nextLayout.splitPreview
        ? previous
        : nextLayout,
    );
  }, []);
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

  /** 配置导出、JSON 覆盖导入（含迁移提醒）与 HAR 批量追加控制器。 */
  const {
    transferMessage,
    transferWarnings,
    clearTransferWarnings,
    handleExport,
    handleImport,
    handleCommitHarImport,
  } = useConfigurationTransfer({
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
    /** 落库前为 DNR 规则兜底确保内部数字 ID 全局唯一，防止外部修改或并发导入导致重号。 */
    const ruleToSave = isDnrRule(rule) ? ensureUniqueDnrRuleId(rule, groups) : rule;
    /** 合并保存后的新分组与受影响分组 ID。 */
    const { nextGroups, updatedGroupIds } = mergeSavedRule(groups, ruleToSave, targetGroupId, t);
    /** 本次操作历史标签。 */
    const label = targetGroupId === DEFAULT_GROUP_SENTINEL || ruleDialog?.isNew ? t('app.newRule') : t('app.edit');
    void persist(nextGroups, label, updatedGroupIds);
    closeRuleDialog();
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
  /** cURL 导入为 DNR 规则时预分配的全局唯一数字 ID。 */
  const nextDnrId = useMemo(() => allocateNextDnrRuleId(groups), [groups]);
  /** 规则编辑弹窗按通道与分栏预览状态动态计算的宽度样式。 */
  const editorDialogClassName = editorLayout.splitPreview
    ? 'h-[82vh] max-w-4xl lg:w-[min(72rem,calc(100vw-2rem))] lg:max-w-none'
    : editorLayout.channel === RuleExecutionChannel.Dnr
      ? 'h-[82vh] max-w-4xl'
      : 'h-[82vh] max-w-3xl';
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
        mcpStatus={mcpRuntimeState.status}
        onOpenMcpSettings={() => setMcpDialogOpen(true)}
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
            {transferWarnings.length > 0 && (
              <div
                role="status"
                className="rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-xs leading-relaxed text-warning shadow-sm"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2 font-medium">
                    <AlertTriangle className="size-4 shrink-0" />
                    <span>{t('migration.importSummary', { count: transferWarnings.length })}</span>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-6 shrink-0 text-warning hover:bg-warning/15 hover:text-warning"
                    aria-label={t('dialog.close')}
                    onClick={clearTransferWarnings}
                  >
                    <X className="size-3.5" />
                  </Button>
                </div>
                <ul className="mt-2 list-disc space-y-1 pl-5">
                  {transferWarnings.map((warning, index) => (
                    <li key={`${index}-${warning}`}>{warning}</li>
                  ))}
                </ul>
              </div>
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
              onAddRule={(groupId) =>
                openRuleDialog({ groupId, rule: createSampleRule(t, groups), isNew: true })
              }
              onOpenTemplates={setTemplateTargetGroupId}
              onImportCurl={(groupId) => {
                setCurlTargetGroupId(groupId);
                setRuleImportDialog(RuleImportTab.Curl);
              }}
              onToggleRule={(ruleId) => void toggleRule(ruleId)}
              onEditRule={(rule) => {
                /** 规则所属分组。 */
                const owner = findRuleOwnerGroup(groups, rule.id);
                if (owner) openRuleDialog({ groupId: owner.id, rule, isNew: false });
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
          openRuleDialog({
            groupId: targetGroupId,
            rule: instantiateRuleTemplate(t, template, groups),
            isNew: true,
          });
        }}
      />
      <Dialog open={ruleDialog !== null} onOpenChange={(open) => !open && closeRuleDialog()}>
        <DialogContent
          className={editorDialogClassName}
          onPointerDownOutside={(event) => event.preventDefault()}
        >
          {ruleDialog && (
            <RuleEditor
              key={ruleDialog.rule.id}
              rule={ruleDialog.rule}
              isNew={ruleDialog.isNew}
              groups={editorGroupOptions}
              allGroups={groups}
              groupId={ruleDialog.groupId}
              onLayoutChange={handleEditorLayoutChange}
              onSave={handleSaveRule}
              onCancel={closeRuleDialog}
            />
          )}
        </DialogContent>
      </Dialog>
      <RuleImportModal
        activeTab={ruleImportDialog}
        curlOnly={curlTargetGroupId !== null}
        configInitialContent={configImportInitialContent}
        groups={groupOptions}
        nextDnrId={nextDnrId}
        onTabChange={setRuleImportDialog}
        onClose={() => setRuleImportDialog(null)}
        onImportConfig={handleImport}
        onContinueCurl={(rule) => {
          /** cURL 解析结果应落入的分组。 */
          const groupId = curlTargetGroupId ?? groups[0]?.id ?? DEFAULT_GROUP_SENTINEL;
          setRuleImportDialog(null);
          openRuleDialog({ groupId, rule, isNew: true });
        }}
        onCommitHar={handleCommitHarImport}
      />
      <McpSettingsDialog
        open={mcpDialogOpen}
        settings={mcpSettings}
        runtimeState={mcpRuntimeState}
        onClose={() => setMcpDialogOpen(false)}
        onSaveSettings={async (next) => {
          setMcpSettings(next);
          await saveMcpSettings(next);
        }}
        onReconnect={requestMcpReconnect}
      />
    </div>
  );
}
