import { useEffect, useMemo, useState } from 'react';
import { Columns2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { BaseRule, DnrRule, RuleGroup } from '@req-freedom/shared';
import { Button } from '@/components/ui/button';
import type { ValidationError } from '@/lib/rule-validation';
import { CollapsibleSection } from '../shared/CollapsibleSection';
import { DnrActionSection } from './DnrActionSection';
import { DnrBasicSection } from './DnrBasicSection';
import { DnrConditionSection } from './DnrConditionSection';
import { DnrRuleDocPopover, DnrRuleJsonPreview } from './DnrRuleJsonPreview';
import {
  detectDnrBrowserCapabilities,
  type DnrBrowserCapabilities,
} from './dnr-capabilities';
import { isAdvancedDnrField, type RevealErrorRequest } from './dnr-error-paths';
import { useDnrRuleDraft, type DnrDraftSlots } from './useDnrRuleDraft';

/** `DnrRuleEditor` 组件属性。 */
interface DnrRuleEditorProps {
  /** 初始 DNR 规则快照（挂载时读取）。 */
  initialRule: DnrRule;
  /** 可选的初始全槽位缓存（跨通道切回时恢复 `preservedExtensionPath` 等非激活槽位）。 */
  initialSlots?: DnrDraftSlots;
  /** 顶层壳管理的公共元信息（`id`、`name`、`enabled`）。 */
  baseMeta: BaseRule;
  /** 当前全部规则分组（用于内部自动托管全局唯一 `dnr.id`）。 */
  allGroups: readonly RuleGroup[];
  /** 是否处于批量嵌入模式（嵌入时隐藏桌面宽屏分栏预览）。 */
  embedded: boolean;
  /** 桌面宽屏下是否开启右侧并排 JSON 预览。 */
  splitPreview: boolean;
  /** 切换并排 JSON 预览回调。 */
  onSplitPreviewChange: (next: boolean) => void;
  /** 草稿变更时回传给顶层壳。 */
  onDraftChange: (rule: DnrRule) => void;
  /** 可选的全槽位变更回调，供顶层壳缓存跨通道草稿。 */
  onSlotsChange?: (slots: DnrDraftSlots) => void;
  /** 当前提交/外部校验错误。 */
  error: ValidationError | null;
  /** 需要展开到出错字段的请求。 */
  revealRequest: RevealErrorRequest | null;
  /** 注册滚动定位锚点的工厂。 */
  registerField: (key: string) => (element: HTMLElement | null) => void;
  /** 可选的浏览器高版本 DNR 能力覆写（默认自动探测并缓存）。 */
  browserCapabilities?: DnrBrowserCapabilities;
  /** 受控的「高级配置」展开态（由 `RuleEditor` 底栏开关管理，默认 `false`）。 */
  showAllFields?: boolean;
  /** 校验出错命中隐藏高级字段时通知父级切换「高级配置」展开态。 */
  onShowAllFieldsChange?: (next: boolean) => void;
  /** 仅用于静态测试：强制展开 `tabIds` 下拉以断言 `-1` 置顶项。 */
  defaultTabIdsDropdownOpen?: boolean;
}

/**
 * 网络层（DNR）规则编辑器主分支：
 * - `condition` 直接位于区域顶部（不再渲染独立高级配置横条，开关统一归位于 `RuleEditor` 的 `DialogFooter` 左侧）；
 * - Level 1 渲染顺序严格为 `condition` → `action` → `priority`（`priority` 仅开启高级开关时显示），与规则预览一致；
 * - `id` 完全由程序内部托管，不在表单与规则预览中展示。
 * @param props 初始规则、公共元信息、全部分组、高级展开态、预览布局控制与校验错误
 * @returns DNR 规则编辑区元素
 */
export function DnrRuleEditor({
  initialRule,
  initialSlots,
  baseMeta,
  allGroups,
  embedded,
  splitPreview,
  onSplitPreviewChange,
  onDraftChange,
  onSlotsChange,
  error,
  revealRequest,
  registerField,
  browserCapabilities,
  showAllFields = false,
  onShowAllFieldsChange,
  defaultTabIdsDropdownOpen = false,
}: DnrRuleEditorProps) {
  /** 国际化翻译函数。 */
  const { t } = useTranslation();
  /** 实际生效的浏览器高版本 DNR 条件能力（未注入时自动探测并缓存）。 */
  const effectiveCapabilities = useMemo(
    () => browserCapabilities ?? detectDnrBrowserCapabilities(),
    [browserCapabilities],
  );
  /** 全槽位 DNR 草稿控制器。 */
  const controller = useDnrRuleDraft(initialRule, baseMeta, allGroups, initialSlots);
  /** 底部规则预览折叠区展开状态（未开启分栏预览时使用）。 */
  const [bottomPreviewOpen, setBottomPreviewOpen] = useState(false);

  useEffect(() => {
    onDraftChange(controller.draft);
  }, [controller.draft, onDraftChange]);

  useEffect(() => {
    onSlotsChange?.(controller.slots);
  }, [controller.slots, onSlotsChange]);

  // 关键步骤：仅当提交或外部校验出错命中隐藏高级字段时，自动通知父级打开底栏「高级配置」开关以便滚动定位。
  useEffect(() => {
    if (revealRequest && isAdvancedDnrField(revealRequest.field)) {
      onShowAllFieldsChange?.(true);
    }
  }, [onShowAllFieldsChange, revealRequest]);

  /** 当前是否激活宽屏分栏布局。 */
  const isSplitActive = splitPreview && !embedded;

  /** 左侧主表单内容：`condition` → `action` → `priority`（展开高级态）→ 底部规则预览。 */
  const formContent = (
    <div ref={registerField('dnr')} className="min-w-0 space-y-4">
      <DnrConditionSection
        controller={controller}
        previewDnr={controller.previewDnr}
        warnings={controller.warnings}
        showAllFields={showAllFields}
        browserCapabilities={effectiveCapabilities}
        error={error}
        registerField={registerField}
        defaultTabIdsDropdownOpen={defaultTabIdsDropdownOpen}
      />

      <DnrActionSection
        slots={controller.slots}
        warnings={controller.warnings}
        patchSlots={controller.patchSlots}
        onActionTypeChange={controller.changeActionType}
        onSwitchToRegexFilter={controller.switchToRegexFilter}
        onApplyAllowAllRequestsPreset={controller.applyAllowAllRequestsResourcePreset}
        error={error}
        registerField={registerField}
      />

      {showAllFields && (
        <DnrBasicSection
          slots={controller.slots}
          patchSlots={controller.patchSlots}
          error={error}
          registerField={registerField}
        />
      )}

      {/* 未开启分栏预览时（或在窄屏回退时）提供底部可折叠规则预览 */}
      <div className={isSplitActive ? 'lg:hidden' : undefined}>
        <CollapsibleSection
          title={t('ruleEditor.jsonPreview.title')}
          titleAdjacent={<DnrRuleDocPopover placement="top" />}
          open={bottomPreviewOpen}
          onOpenChange={setBottomPreviewOpen}
          headerEnd={
            !embedded ? (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                className="hidden h-6 px-2 text-[11px] lg:inline-flex"
                onClick={() => onSplitPreviewChange(true)}
              >
                <Columns2 className="size-3" />
                {t('ruleEditor.jsonPreview.openSplit')}
              </Button>
            ) : undefined
          }
        >
          <DnrRuleJsonPreview dnr={controller.previewDnr} target={controller.target} />
        </CollapsibleSection>
      </div>
    </div>
  );

  if (!isSplitActive) {
    return formContent;
  }

  return (
    <div className="min-w-0 lg:grid lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start lg:gap-4">
      {formContent}
      <aside className="hidden lg:sticky lg:top-0 lg:block">
        <DnrRuleJsonPreview
          dnr={controller.previewDnr}
          target={controller.target}
          onCloseSplit={() => onSplitPreviewChange(false)}
          className="[&_.cm-scroller]:max-h-[54vh]"
        />
      </aside>
    </div>
  );
}
