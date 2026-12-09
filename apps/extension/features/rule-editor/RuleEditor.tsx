import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { normalizeRuleDraft } from '@req-freedom/core';
import type { BaseRule, DnrRule, PagePatchRule, Rule, RuleGroup } from '@req-freedom/shared';
import {
  RuleExecutionChannel,
  isDnrRule,
  isPagePatchRule,
} from '@req-freedom/shared';
import { AlertBanner } from '@/components/ui/alert-banner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { InfoHint } from '@/components/ui/info-hint';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import {
  createDefaultDnrRule,
  createDefaultPagePatchRule,
  ensureUniqueDnrRuleId,
} from '@/lib/factories';
import { useAsyncSubmitGuard } from '@/lib/hooks/use-async-submit-guard';
import { validateRuleForSave, type ValidationError } from '@/lib/rule-validation';
import { DnrRuleEditor } from './dnr/DnrRuleEditor';
import {
  detectDnrBrowserCapabilities,
  type DnrBrowserCapabilities,
} from './dnr/dnr-capabilities';
import {
  hasAdvancedDnrFieldError,
  resolveErrorScrollTarget,
  type RevealErrorRequest,
} from './dnr/dnr-error-paths';
import {
  countConfiguredAdvancedFields,
  createDnrDraftSlots,
  type DnrDraftSlots,
} from './dnr/useDnrRuleDraft';
import { PagePatchRuleEditor } from './page-patch/PagePatchRuleEditor';
import {
  countConfiguredPagePatchAdvancedFields,
  hasAdvancedPagePatchFieldError,
} from './page-patch/page-patch-error-paths';
import { FieldRow } from './shared/FieldRow';
import { SegmentedControl, type SegmentedControlOption } from './shared/SegmentedControl';

/** 供所属分组下拉选择的分组简要信息。 */
export interface GroupOption {
  /** 分组 ID。 */
  id: string;
  /** 分组名称。 */
  name: string;
}

/** 供外层 `DialogContent` 调整宽度的编辑器布局状态。 */
interface RuleEditorLayout {
  /** 当前激活的执行通道。 */
  channel: RuleExecutionChannel;
  /** 桌面宽屏下是否开启了 DNR 并排 JSON 预览。 */
  splitPreview: boolean;
}

/** `RuleEditor` 顶层薄壳组件属性。 */
interface RuleEditorProps {
  /** 待编辑的规则初始值。 */
  rule: Rule;
  /** 是否处于新建规则模式。 */
  isNew: boolean;
  /** 可选目标分组列表。 */
  groups: GroupOption[];
  /** 当前规则所属的目标分组 ID。 */
  groupId: string;
  /** 保存校验通过后的提交回调。 */
  onSave: (rule: Rule, groupId: string) => void;
  /** 取消编辑回调。 */
  onCancel: () => void;
  /** 嵌入 HAR 批量手风琴时隐藏对话框标题、滚动容器、启用开关与底部按钮，并锁定通道为 `PagePatch`。 */
  embedded?: boolean;
  /** 是否展示所属分组字段，单条编辑默认展示。 */
  showGroup?: boolean;
  /** 是否展示规则名称字段，单条编辑默认展示。 */
  showName?: boolean;
  /** 嵌入模式下把草稿变化同步给父级。 */
  onDraftChange?: (rule: Rule) => void;
  /** 批量容器统一校验后传入的错误。 */
  externalError?: ValidationError | null;
  /** 当前全部规则分组（供切通道分配全局唯一 `dnr.id` 与保存时重号校验）。 */
  allGroups?: readonly RuleGroup[];
  /** 当前通道或宽屏分栏 JSON 预览状态变化时通知外层弹窗调整宽度。 */
  onLayoutChange?: (layout: RuleEditorLayout) => void;
  /** 可选的浏览器高版本 DNR 能力覆写（默认自动探测并缓存，便于单测注入）。 */
  browserCapabilities?: DnrBrowserCapabilities;
  /** 仅用于静态测试：覆盖 DNR 初始全槽位草稿以断言前导零优先级等输入态计数。 */
  initialDnrSlots?: DnrDraftSlots;
  /** 仅用于静态测试：DNR「高级配置」开关的初始展开态，默认 `false`。 */
  defaultShowAllFields?: boolean;
}

/** 空分组常量，避免默认参数每次渲染生成新引用。 */
const EMPTY_GROUPS: readonly RuleGroup[] = [];

/**
 * 递归比较两份规则草稿在值语义上是否等价：
 * 忽略值为 `undefined` 的对象属性且不依赖键顺序，同时严格区分 `""`、`[]`、`false`、`null` 与属性缺失。
 * @param left 左侧待比较值
 * @param right 右侧待比较值
 * @returns 值语义完全等价时返回 `true`
 */
function areDraftValuesEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) {
    return true;
  }
  if (typeof left !== 'object' || left === null || typeof right !== 'object' || right === null) {
    return false;
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
      return false;
    }
    return left.every((item, index) => areDraftValuesEqual(item, right[index]));
  }
  /** 左侧对象索引视图。 */
  const leftRecord = left as Record<string, unknown>;
  /** 右侧对象索引视图。 */
  const rightRecord = right as Record<string, unknown>;
  /** 左侧非 `undefined` 自有属性键列表。 */
  const leftKeys = Object.keys(leftRecord).filter((key) => leftRecord[key] !== undefined);
  /** 右侧非 `undefined` 自有属性键列表。 */
  const rightKeys = Object.keys(rightRecord).filter((key) => rightRecord[key] !== undefined);
  if (leftKeys.length !== rightKeys.length) {
    return false;
  }
  return leftKeys.every(
    (key) =>
      Object.prototype.hasOwnProperty.call(rightRecord, key) &&
      areDraftValuesEqual(leftRecord[key], rightRecord[key]),
  );
}

/**
 * 规则编辑器顶层薄壳：
 * - 统一承载公共元信息（所属分组、规则名称、表单内 `enabled` 开关）；
 * - 顶层 `SegmentedControl` 彻底分离 **网络层（DNR）** 与 **页面补丁（Page Patch）**；
 * - 新建与编辑已有规则均支持切换通道，保存前在内存同时保留双通道草稿（切回无损恢复）；
 * - HAR 批量嵌入模式（`embedded`）锁定只读为 `PagePatch`。
 * @param props 编辑器参数
 * @returns 规则编辑器元素
 */
export default function RuleEditor({
  rule,
  isNew,
  groups,
  groupId,
  onSave,
  onCancel,
  embedded = false,
  showGroup = true,
  showName = true,
  onDraftChange,
  externalError,
  allGroups = EMPTY_GROUPS,
  onLayoutChange,
  browserCapabilities,
  initialDnrSlots,
  defaultShowAllFields = false,
}: RuleEditorProps) {
  /** 国际化翻译函数。 */
  const { t } = useTranslation();
  /** 控件 DOM ID 前缀。 */
  const idPrefix = useId();
  /** 规则分组下拉触发器 DOM ID。 */
  const groupSelectId = `${idPrefix}-rule-group`;
  /** 规则启用开关 DOM ID。 */
  const enabledSwitchId = `${idPrefix}-rule-enabled`;
  /** 规则名称输入框 DOM ID。 */
  const nameInputId = `${idPrefix}-rule-name`;
  /** 底栏 DNR「高级配置」开关 DOM ID。 */
  const dnrAdvancedSwitchId = `${idPrefix}-dnr-advanced`;
  /** 实际生效的浏览器高版本 DNR 条件能力（未注入时自动探测并缓存，透传给 `DnrRuleEditor` 共享）。 */
  const effectiveBrowserCapabilities = useMemo(
    () => browserCapabilities ?? detectDnrBrowserCapabilities(),
    [browserCapabilities],
  );
  /** 初始已保存通道（用于编辑已有规则切离原通道时提示）。 */
  const initialChannelRef = useRef<RuleExecutionChannel>(rule.channel);
  /** 公共元信息（`id`、`name`、`enabled`），跨双通道共享。 */
  const [baseMeta, setBaseMeta] = useState<BaseRule>(() => ({
    id: rule.id,
    name: rule.name,
    enabled: rule.enabled,
  }));
  /** 当前激活的执行通道；HAR 嵌入模式强制锁定为 `PagePatch`。 */
  const [activeChannel, setActiveChannel] = useState<RuleExecutionChannel>(() =>
    embedded ? RuleExecutionChannel.PagePatch : rule.channel,
  );
  /** 内存缓存的 DNR 草稿（切换通道不丢失，切回无损恢复）。 */
  const dnrDraftRef = useRef<DnrRule | null>(
    isDnrRule(rule)
      ? structuredClone(rule)
      : activeChannel === RuleExecutionChannel.Dnr
        ? createDefaultDnrRule(allGroups, baseMeta)
        : null,
  );
  /** 当前 DNR 全槽位草稿（跨通道切回时保留非激活槽位，并供底栏同步计算已配置高级字段数）。 */
  const [dnrSlots, setDnrSlots] = useState<DnrDraftSlots | null>(() => {
    if (initialDnrSlots) {
      return structuredClone(initialDnrSlots);
    }
    return dnrDraftRef.current ? createDnrDraftSlots(dnrDraftRef.current, allGroups) : null;
  });
  /** 内存缓存的 PagePatch 草稿（切换通道不丢失，切回无损恢复）。 */
  const pagePatchDraftRef = useRef<PagePatchRule | null>(
    isPagePatchRule(rule) ? structuredClone(rule) : null,
  );
  /** 确保嵌入模式初始为 `PagePatchRule`。 */
  if (embedded && pagePatchDraftRef.current === null) {
    pagePatchDraftRef.current = createDefaultPagePatchRule(baseMeta);
  }
  /** 当前生效规则草稿快照（供异步保存守卫与 `onDraftChange` 使用）。 */
  const [currentDraft, setCurrentDraft] = useState<Rule>(() =>
    activeChannel === RuleExecutionChannel.Dnr
      ? (dnrDraftRef.current ?? createDefaultDnrRule(allGroups, baseMeta))
      : (pagePatchDraftRef.current ?? createDefaultPagePatchRule(baseMeta)),
  );
  /** DNR 模式下是否展开全部 14 项高级字段（默认关闭，同弹窗内跨通道切回保持当前状态）。 */
  const [showAllFields, setShowAllFields] = useState(defaultShowAllFields);
  /** DNR 模式下桌面宽屏是否开启并排规则预览。 */
  const [splitPreview, setSplitPreview] = useState(false);
  /** 保存目标分组。 */
  const [targetGroupId, setTargetGroupId] = useState(groupId);
  /** 异步保存防重入与过期草稿守卫。 */
  const { submitting: saving, run: runGuardedSave } = useAsyncSubmitGuard({
    draft: currentDraft,
    targetGroupId,
  });
  /** 当前校验错误（含定位字段路径；首帧直接承接 `externalError` 以保证 SSR 一致）。 */
  const [error, setError] = useState<ValidationError | null>(() => externalError ?? null);
  /** 自动展开折叠区 / 聚焦出错动作的指令。 */
  const [revealRequest, setRevealRequest] = useState<RevealErrorRequest | null>(null);
  /** 各校验字段的 DOM 锚点引用表。 */
  const fieldRefs = useRef<Record<string, HTMLElement | null>>({});
  /** 持有最新 `onDraftChange` 回调，避免父级内联箭头函数触发重复同步循环。 */
  const onDraftChangeRef = useRef(onDraftChange);
  /** 最近一次已与父级对齐的草稿快照，用于跳过无真实变更的回传。 */
  const lastEmittedDraftRef = useRef<Rule>(currentDraft);
  /** 首次挂载标记，避免刚展开批量项时立即回传并清空父级校验报错。 */
  const isFirstDraftSyncRef = useRef(true);
  /** 隐藏 `showName` 时直接以父级 `rule.name` 为准，避免子草稿同步前反向覆盖最新外部输入。 */
  const effectiveBaseMeta = useMemo<BaseRule>(
    () => (!showName && rule.name !== baseMeta.name ? { ...baseMeta, name: rule.name } : baseMeta),
    [showName, rule.name, baseMeta],
  );

  useEffect(() => {
    onDraftChangeRef.current = onDraftChange;
  }, [onDraftChange]);

  // 通知外层弹窗随通道与分栏 JSON 预览状态动态调整宽度（DNR 与页面补丁双通道均支持）。
  useEffect(() => {
    onLayoutChange?.({
      channel: activeChannel,
      splitPreview: !embedded && splitPreview,
    });
  }, [activeChannel, embedded, onLayoutChange, splitPreview]);

  useEffect(() => {
    setError(null);
  }, [currentDraft, targetGroupId]);

  useEffect(() => {
    /** 隐藏 `showName` 时强制附带最新外部 `rule.name`，防止旧名回写父级。 */
    const draftToEmit: Rule =
      !showName && currentDraft.name !== rule.name
        ? { ...currentDraft, name: rule.name }
        : currentDraft;
    /** 对齐外部最新名称后的基线快照，避免仅因外部改名回声触发 `onDraftChange`。 */
    const previousSynced: Rule =
      !showName && lastEmittedDraftRef.current.name !== rule.name
        ? { ...lastEmittedDraftRef.current, name: rule.name }
        : lastEmittedDraftRef.current;
    if (isFirstDraftSyncRef.current) {
      isFirstDraftSyncRef.current = false;
      lastEmittedDraftRef.current = previousSynced;
      return;
    }
    if (areDraftValuesEqual(previousSynced, draftToEmit)) {
      lastEmittedDraftRef.current = previousSynced;
      return;
    }
    lastEmittedDraftRef.current = draftToEmit;
    onDraftChangeRef.current?.(draftToEmit);
  }, [currentDraft, showName, rule.name]);

  useEffect(() => {
    if (!externalError) {
      return;
    }
    setError(externalError);
    setRevealRequest((previous) => ({
      field: externalError.field,
      seq: (previous?.seq ?? 0) + 1,
    }));
  }, [externalError]);

  /**
   * 生成注册某个字段锚点的 ref 回调。
   * @param key 字段锚点 key
   * @returns 写入 `fieldRefs` 的 ref 回调
   */
  const registerField = useCallback(
    (key: string) =>
      (element: HTMLElement | null): void => {
        if (element) {
          fieldRefs.current[key] = element;
        } else {
          delete fieldRefs.current[key];
        }
      },
    [],
  );

  /**
   * 接收 DNR 分支最新草稿并写入双草稿缓存（值等价时保留原引用避免多余重渲染）。
   * @param next 最新的 DNR 规则草稿
   */
  const handleDnrDraftChange = useCallback((next: DnrRule): void => {
    dnrDraftRef.current = next;
    setCurrentDraft((previous) => (areDraftValuesEqual(previous, next) ? previous : next));
  }, []);

  /**
   * 同步并缓存 DNR 全槽位状态（值等价时保留原引用，避免首次挂载或重复回传触发多余渲染循环）。
   * @param nextSlots 最新的 DNR 全槽位草稿
   */
  const handleDnrSlotsChange = useCallback((nextSlots: DnrDraftSlots): void => {
    setDnrSlots((previous) =>
      previous !== null && areDraftValuesEqual(previous, nextSlots) ? previous : nextSlots,
    );
  }, []);

  /**
   * 接收 PagePatch 分支最新草稿并写入双草稿缓存（值等价时保留原引用避免多余重渲染）。
   * @param next 最新的页面补丁规则草稿
   */
  const handlePagePatchDraftChange = useCallback((next: PagePatchRule): void => {
    pagePatchDraftRef.current = next;
    setCurrentDraft((previous) => (areDraftValuesEqual(previous, next) ? previous : next));
  }, []);

  /**
   * 切换顶层执行通道（新建与编辑已有规则均支持，保存前双草稿均保留在内存）。
   * @param nextChannel 目标执行通道
   */
  const handleChannelChange = (nextChannel: RuleExecutionChannel): void => {
    if (embedded || nextChannel === activeChannel) {
      return;
    }
    setError(null);
    if (nextChannel === RuleExecutionChannel.Dnr) {
      if (dnrDraftRef.current === null) {
        // 关键步骤：PagePatch → DNR 时自动分配全局唯一 `dnr.id`、保留公共元信息，并同步初始化全槽位供底栏计数读取。
        /** 新建的默认 DNR 草稿。 */
        const nextDnrRule = createDefaultDnrRule(allGroups, effectiveBaseMeta);
        dnrDraftRef.current = nextDnrRule;
        setDnrSlots(createDnrDraftSlots(nextDnrRule, allGroups));
      } else {
        /** 同步最新公共元信息后的缓存 DNR 草稿。 */
        const nextDnrRule: DnrRule = { ...dnrDraftRef.current, ...effectiveBaseMeta };
        dnrDraftRef.current = nextDnrRule;
        setDnrSlots((previous) => previous ?? createDnrDraftSlots(nextDnrRule, allGroups));
      }
      setCurrentDraft(dnrDraftRef.current);
      setActiveChannel(RuleExecutionChannel.Dnr);
      return;
    }
    if (pagePatchDraftRef.current === null) {
      pagePatchDraftRef.current = createDefaultPagePatchRule(effectiveBaseMeta);
    } else {
      pagePatchDraftRef.current = { ...pagePatchDraftRef.current, ...effectiveBaseMeta };
    }
    setCurrentDraft(pagePatchDraftRef.current);
    setActiveChannel(RuleExecutionChannel.PagePatch);
  };

  /**
   * 执行异步校验（DNR 保存前先自动消重内部托管 ID，再执行同步与 `isRegexSupported` 校验）并提交保存。
   * @returns 异步保存流程完成后的 Promise
   */
  const handleSave = async (): Promise<void> => {
    await runGuardedSave(async (isCurrent) => {
      /** 隐藏 `showName` 时对齐外部最新名称后的待保存草稿。 */
      const draftForSave: Rule =
        !showName && currentDraft.name !== rule.name
          ? { ...currentDraft, name: rule.name }
          : currentDraft;
      /** 归一化后的待校验规则副本。 */
      const normalizedDraft = normalizeRuleDraft(draftForSave);
      /** 对 DNR 规则在校验/保存前复用共享消重逻辑，避免隐藏 ID 冲突阻塞保存。 */
      const normalized: Rule = isDnrRule(normalizedDraft)
        ? ensureUniqueDnrRuleId(normalizedDraft, allGroups)
        : normalizedDraft;
      /** 最终校验结果（DNR 含异步正则检查）。 */
      const validation = await validateRuleForSave(t, normalized, allGroups);
      if (!isCurrent()) {
        return;
      }
      if (validation) {
        setError(validation);
        setRevealRequest((previous) => ({
          field: validation.field,
          seq: (previous?.seq ?? 0) + 1,
        }));
        // 关键步骤：等待两帧确保自动展开的折叠面板完成子节点挂载，再按逐级前缀回退滚动定位。
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            resolveErrorScrollTarget(fieldRefs.current, validation.field)?.scrollIntoView({
              behavior: 'smooth',
              block: 'center',
            });
          });
        });
        return;
      }
      onSave(normalized, targetGroupId);
    });
  };

  /** 顶层执行通道分段选项。 */
  const channelOptions: readonly SegmentedControlOption<RuleExecutionChannel>[] = [
    {
      value: RuleExecutionChannel.Dnr,
      label: t('ruleEditor.dnr.channelTitle'),
      description: t('ruleEditor.channelSwitch.dnrDescription'),
      hint: t('ruleEditor.actionGroup.dnr.hint'),
    },
    {
      value: RuleExecutionChannel.PagePatch,
      label: t('ruleEditor.actionGroup.pagePatch.title'),
      description: t('ruleEditor.channelSwitch.pagePatchDescription'),
      hint: t('ruleEditor.actionGroup.pagePatch.hint'),
    },
  ];

  /** 编辑已有规则时，当前是否已切离原始已保存通道。 */
  const isEditingSwitchedChannel =
    !isNew && !embedded && activeChannel !== initialChannelRef.current;
  /** 供当前 DNR 分支挂载读取的初始快照。 */
  const initialDnrRule =
    activeChannel === RuleExecutionChannel.Dnr
      ? (dnrDraftRef.current ?? createDefaultDnrRule(allGroups, effectiveBaseMeta))
      : null;
  /** 供当前 PagePatch 分支挂载读取的初始快照。 */
  const initialPagePatchRule =
    activeChannel === RuleExecutionChannel.PagePatch
      ? (pagePatchDraftRef.current ?? createDefaultPagePatchRule(effectiveBaseMeta))
      : null;
  /** 当前是否处于非嵌入 DNR 通道。 */
  const isDnrActive =
    !embedded && activeChannel === RuleExecutionChannel.Dnr && initialDnrRule !== null;
  /** 是否在弹窗底栏左侧展示「高级配置」开关（非嵌入态下双通道统一提供）。 */
  const showAdvancedToggle = !embedded;
  /** 当前规则已配置的高级字段数量（渲染期同步派生，双通道各自统计）。 */
  const configuredAdvancedCount = isDnrActive
    ? dnrSlots !== null
      ? countConfiguredAdvancedFields(dnrSlots)
      : 0
    : isPagePatchRule(currentDraft)
      ? countConfiguredPagePatchAdvancedFields(currentDraft)
      : 0;
  /** 当前校验错误是否命中已收起的高级字段。 */
  const hasHiddenAdvancedError =
    showAdvancedToggle &&
    !showAllFields &&
    (isDnrActive ? hasAdvancedDnrFieldError(error) : hasAdvancedPagePatchFieldError(error));
  /** 当前通道对应的底栏「高级配置」说明气泡文案。 */
  const advancedHintText = t(
    isDnrActive ? 'ruleEditor.dnr.toolbar.advancedHint' : 'ruleEditor.pagePatch.toolbar.advancedHint',
  );

  return (
    <div className={embedded ? 'min-w-0' : 'flex min-h-0 flex-1 flex-col overflow-hidden'}>
      {!embedded && (
        <DialogHeader className="shrink-0 pr-10">
          <DialogTitle>{isNew ? t('ruleEditor.titleNew') : t('ruleEditor.titleEdit')}</DialogTitle>
        </DialogHeader>
      )}

      <div
        className={
          embedded
            ? 'space-y-5 px-4 py-4'
            : 'min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-5 [scrollbar-gutter:stable]'
        }
      >
        {(showGroup || showName || !embedded) && (
          <div className="space-y-4">
            {(showGroup || showName) && (
              <div
                className={`grid gap-4 ${showGroup && showName ? 'sm:grid-cols-2' : 'grid-cols-1'}`}
              >
                {showGroup && (
                  <FieldRow label={t('ruleEditor.group')} htmlFor={groupSelectId}>
                    <Select value={targetGroupId} onValueChange={setTargetGroupId}>
                      <SelectTrigger id={groupSelectId}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {groups.map((group) => (
                          <SelectItem key={group.id} value={group.id}>
                            {group.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </FieldRow>
                )}
                {showName && (
                  <FieldRow
                    label={t('ruleEditor.name')}
                    htmlFor={nameInputId}
                    error={error?.field === 'name' ? error.message : undefined}
                    ref={registerField('name')}
                  >
                    <Input
                      id={nameInputId}
                      aria-invalid={error?.field === 'name' || undefined}
                      value={baseMeta.name}
                      onChange={(event) =>
                        setBaseMeta((current) => ({ ...current, name: event.target.value }))
                      }
                    />
                  </FieldRow>
                )}
              </div>
            )}
            {!embedded && (
              <FieldRow label={t('ruleEditor.enabled.label')} htmlFor={enabledSwitchId}>
                <div className="flex min-h-9 items-center gap-2.5">
                  <Switch
                    id={enabledSwitchId}
                    variant="rule"
                    checked={baseMeta.enabled}
                    aria-label={t('ruleEditor.enabled.ariaLabel')}
                    onCheckedChange={(enabled) =>
                      setBaseMeta((current) => ({ ...current, enabled }))
                    }
                  />
                  <span
                    className={`text-xs font-medium ${
                      baseMeta.enabled ? 'text-foreground' : 'text-muted-foreground'
                    }`}
                  >
                    {baseMeta.enabled ? t('ruleEditor.enabled.on') : t('ruleEditor.enabled.off')}
                  </span>
                </div>
              </FieldRow>
            )}
          </div>
        )}

        {/* 顶层执行通道切换：HAR 嵌入模式锁定只读为页面补丁；单条新建/编辑均可自由切换并保留双草稿 */}
        {embedded ? (
          <div className="flex items-center gap-2 rounded-md border border-border/70 bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
            <span>{t('ruleEditor.channelSwitch.label')}</span>
            <Badge variant="muted">{t('ruleEditor.actionGroup.pagePatch.title')}</Badge>
            <span className="text-[11px]">{t('ruleEditor.channelSwitch.embeddedLockedHint')}</span>
          </div>
        ) : (
          <div className="space-y-2">
            <SegmentedControl
              size="md"
              fullWidth
              value={activeChannel}
              options={channelOptions}
              ariaLabel={t('ruleEditor.channelSwitch.label')}
              onValueChange={handleChannelChange}
            />
            {isEditingSwitchedChannel && (
              <AlertBanner variant="warning">
                {t('ruleEditor.channelSwitch.editSwitchWarning')}
              </AlertBanner>
            )}
          </div>
        )}

        {activeChannel === RuleExecutionChannel.Dnr && initialDnrRule && (
          <DnrRuleEditor
            key="dnr-editor"
            initialRule={initialDnrRule}
            initialSlots={dnrSlots ?? undefined}
            baseMeta={effectiveBaseMeta}
            allGroups={allGroups}
            embedded={embedded}
            splitPreview={splitPreview}
            onSplitPreviewChange={setSplitPreview}
            onDraftChange={handleDnrDraftChange}
            onSlotsChange={handleDnrSlotsChange}
            error={error}
            revealRequest={revealRequest}
            registerField={registerField}
            browserCapabilities={effectiveBrowserCapabilities}
            showAllFields={showAllFields}
            onShowAllFieldsChange={setShowAllFields}
          />
        )}

        {activeChannel === RuleExecutionChannel.PagePatch && initialPagePatchRule && (
          <PagePatchRuleEditor
            key="page-patch-editor"
            initialRule={initialPagePatchRule}
            baseMeta={effectiveBaseMeta}
            embedded={embedded}
            splitPreview={splitPreview}
            onSplitPreviewChange={setSplitPreview}
            showAllFields={showAllFields}
            onShowAllFieldsChange={setShowAllFields}
            onDraftChange={handlePagePatchDraftChange}
            error={error}
            revealRequest={revealRequest}
            registerField={registerField}
          />
        )}
      </div>

      {!embedded && (
        <DialogFooter
          data-rule-editor-footer=""
          className="shrink-0 flex-wrap items-center justify-end gap-x-3 gap-y-2"
        >
          {/* 关键步骤：双通道统一的「高级配置」开关归位于底栏左侧，右侧操作按钮独立 ml-auto 保持右对齐。 */}
          {showAdvancedToggle && (
            <div
              data-advanced-footer-control=""
              data-dnr-advanced-footer-control={isDnrActive ? '' : undefined}
              className="mr-auto flex min-w-0 items-center gap-1.5"
            >
              <Label
                htmlFor={dnrAdvancedSwitchId}
                className={`cursor-pointer whitespace-nowrap text-xs font-medium ${
                  hasHiddenAdvancedError ? 'text-destructive' : 'text-foreground'
                }`}
              >
                {t('ruleEditor.dnr.toolbar.advanced')}
              </Label>
              <InfoHint contentClassName="w-64">{advancedHintText}</InfoHint>
              <Switch
                id={dnrAdvancedSwitchId}
                checked={showAllFields}
                onCheckedChange={setShowAllFields}
              />
              {!showAllFields && configuredAdvancedCount > 0 && (
                <Badge
                  variant="muted"
                  data-advanced-count={configuredAdvancedCount}
                  data-dnr-advanced-count={isDnrActive ? configuredAdvancedCount : undefined}
                  className="ml-0.5 shrink-0 px-1.5 py-0 text-[10px] font-medium text-primary"
                >
                  {t('ruleEditor.dnr.toolbar.configuredCount', {
                    count: configuredAdvancedCount,
                  })}
                </Badge>
              )}
              {hasHiddenAdvancedError && (
                <span
                  aria-hidden="true"
                  data-advanced-error-dot=""
                  data-dnr-advanced-error-dot={isDnrActive ? '' : undefined}
                  className="size-1.5 shrink-0 rounded-full bg-destructive"
                />
              )}
            </div>
          )}
          <div className="ml-auto flex shrink-0 items-center gap-2">
            <Button variant="outline" onClick={onCancel}>
              {t('ruleEditor.cancel')}
            </Button>
            <Button disabled={saving} onClick={() => void handleSave()}>
              {t(saving ? 'ruleEditor.validating' : 'ruleEditor.save')}
            </Button>
          </div>
        </DialogFooter>
      )}
    </div>
  );
}
