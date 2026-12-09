import { useTranslation } from 'react-i18next';
import type { DnrRuleWarning } from '@req-freedom/shared';
import {
  DNR_ALL_ACTION_TYPES,
  DnrRuleActionType,
  DnrRuleWarningCode,
} from '@req-freedom/shared';
import { AlertBanner } from '@/components/ui/alert-banner';
import { Button } from '@/components/ui/button';
import type { ValidationError } from '@/lib/rule-validation';
import { FieldRow } from '../shared/FieldRow';
import { DnrModifyHeadersEditor } from './DnrModifyHeadersEditor';
import { DnrRedirectEditor } from './DnrRedirectEditor';
import { DnrFieldKey, DnrObjectContainer } from './DnrSchemaNode';
import { getExactFieldError } from './dnr-error-paths';
import type { DnrDraftSlots } from './useDnrRuleDraft';

/** `DnrActionSection` 组件属性。 */
interface DnrActionSectionProps {
  /** 当前 DNR 全槽位草稿。 */
  slots: DnrDraftSlots;
  /** 当前实时非阻塞校验警告列表。 */
  warnings: readonly DnrRuleWarning[];
  /** 局部更新槽位状态。 */
  patchSlots: (patch: Partial<DnrDraftSlots>) => void;
  /** 切换原生动作类型回调（含 `allowAllRequests` 自动约束）。 */
  onActionTypeChange: (type: DnrRuleActionType) => void;
  /** 一键切换 URL 条件至 `regexFilter`。 */
  onSwitchToRegexFilter: () => void;
  /** 一键将资源类型设为 `main_frame` + `sub_frame`。 */
  onApplyAllowAllRequestsPreset: () => void;
  /** 当前提交/外部校验错误。 */
  error: ValidationError | null;
  /** 注册滚动定位锚点的工厂。 */
  registerField: (key: string) => (element: HTMLElement | null) => void;
}

/**
 * DNR 动作配置区：6 选 1 原生 `action.type` + 对应参数子表单（严格 1 规则 = 1 动作，不含 `DynamicVariableHint`）。
 * @param props 槽位状态、告警、变更回调与校验错误
 * @returns 动作配置分区元素
 */
export function DnrActionSection({
  slots,
  warnings,
  patchSlots,
  onActionTypeChange,
  onSwitchToRegexFilter,
  onApplyAllowAllRequestsPreset,
  error,
  registerField,
}: DnrActionSectionProps) {
  /** 国际化翻译函数。 */
  const { t } = useTranslation();
  /** 动作容器级校验错误。 */
  const actionContainerError = getExactFieldError(error, 'dnr.action');
  /** 动作类型级校验错误。 */
  const actionTypeError = getExactFieldError(error, 'dnr.action.type');
  /** 是否触发「响应头条件搭配 `action.requestHeaders`」非阻塞警告。 */
  const hasResponseStageRequestHeaderWarning = warnings.some(
    (warning) => warning.code === DnrRuleWarningCode.ResponseHeadersWithRequestHeaders,
  );

  return (
    <DnrObjectContainer
      level={1}
      fieldKey="action"
      path="action"
      title={t('ruleEditor.dnr.action.sectionTitle')}
      error={actionContainerError}
      hasError={Boolean(actionTypeError)}
      containerRef={registerField('dnr.action')}
    >
      <FieldRow
        layout="vertical"
        label={t('ruleEditor.dnr.action.typeLabel')}
        badge={<DnrFieldKey name="type" />}
        required
        error={actionTypeError}
        ref={registerField('dnr.action.type')}
      >
        <div
          role="radiogroup"
          aria-label={t('ruleEditor.dnr.action.typeLabel')}
          className="grid grid-cols-2 gap-2 sm:grid-cols-3"
        >
          {DNR_ALL_ACTION_TYPES.map((type) => {
            /** 该动作是否为当前选中项。 */
            const selected = slots.actionType === type;
            return (
              <button
                key={type}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => onActionTypeChange(type)}
                className={`flex cursor-pointer flex-col items-start gap-0.5 rounded-md border px-2.5 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  selected
                    ? 'border-primary bg-primary/10 text-foreground'
                    : 'border-border bg-transparent text-muted-foreground hover:bg-muted/50 hover:text-foreground'
                }`}
              >
                <span className="text-xs font-medium text-foreground">
                  {t(`ruleEditor.dnr.actionType.${type}`)}
                </span>
                <span className="font-mono text-[10px] text-muted-foreground">{type}</span>
              </button>
            );
          })}
        </div>
      </FieldRow>

      {(slots.actionType === DnrRuleActionType.Block ||
        slots.actionType === DnrRuleActionType.Allow ||
        slots.actionType === DnrRuleActionType.UpgradeScheme) && (
        <AlertBanner variant="info">
          {t(`ruleEditor.dnr.actionDescription.${slots.actionType}`)}
        </AlertBanner>
      )}

      {slots.actionType === DnrRuleActionType.AllowAllRequests && (
        <div className="space-y-2">
          <AlertBanner variant="info">
            {t('ruleEditor.dnr.actionDescription.allowAllRequests')}
          </AlertBanner>
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-warning/40 bg-warning/10 px-2.5 py-2">
            <AlertBanner variant="warning" className="flex-1 border-0 bg-transparent p-0">
              {t('ruleEditor.dnr.action.allowAllRequestsNotice')}
            </AlertBanner>
            <Button
              type="button"
              variant="outline"
              size="xs"
              className="shrink-0 bg-background font-mono"
              onClick={onApplyAllowAllRequestsPreset}
            >
              {t('ruleEditor.dnr.action.allowAllRequestsPreset')}
            </Button>
          </div>
        </div>
      )}

      {slots.actionType === DnrRuleActionType.Redirect && (
        <DnrRedirectEditor
          slots={slots}
          patchSlots={patchSlots}
          onSwitchToRegexFilter={onSwitchToRegexFilter}
          error={error}
          registerField={registerField}
        />
      )}

      {slots.actionType === DnrRuleActionType.ModifyHeaders && (
        <DnrModifyHeadersEditor
          requestHeaders={slots.modifyRequestHeaders}
          responseHeaders={slots.modifyResponseHeaders}
          hasResponseStageRequestHeaderWarning={hasResponseStageRequestHeaderWarning}
          onRequestHeadersChange={(modifyRequestHeaders) => patchSlots({ modifyRequestHeaders })}
          onResponseHeadersChange={(modifyResponseHeaders) =>
            patchSlots({ modifyResponseHeaders })
          }
          error={error}
          registerField={registerField}
        />
      )}
    </DnrObjectContainer>
  );
}
