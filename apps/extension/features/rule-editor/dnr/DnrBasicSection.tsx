import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { DNR_DEFAULT_PRIORITY, DNR_MAX_INT32, DNR_MIN_PRIORITY } from '@req-freedom/shared';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { ValidationError } from '@/lib/rule-validation';
import { DnrObjectContainer } from './DnrSchemaNode';
import { getExactFieldError } from './dnr-error-paths';
import type { DnrDraftSlots } from './useDnrRuleDraft';

/** `DnrBasicSection` 组件属性（对应 `Rule.priority` 顶层字段；仅开启「全部字段」开关时展示）。 */
interface DnrBasicSectionProps {
  /** 当前 DNR 全槽位草稿。 */
  slots: DnrDraftSlots;
  /** 局部更新槽位状态。 */
  patchSlots: (patch: Partial<DnrDraftSlots>) => void;
  /** 当前提交/外部校验错误。 */
  error: ValidationError | null;
  /** 注册滚动定位锚点的工厂。 */
  registerField: (key: string) => (element: HTMLElement | null) => void;
}

/**
 * DNR 顶层 `priority` 字段块（Level 1，位于 `condition`、`action` 之后且视觉同级）：
 * 直接映射 `chrome.declarativeNetRequest.Rule.priority`（`Dynamic`/`Session` 徽标已移至顶部工具栏常驻展示）。
 * @param props 槽位状态、变更回调与校验错误
 * @returns 顶层 `priority` 卡片元素
 */
export function DnrBasicSection({
  slots,
  patchSlots,
  error,
  registerField,
}: DnrBasicSectionProps) {
  /** 国际化翻译函数。 */
  const { t } = useTranslation();
  /** 优先级输入框 DOM ID。 */
  const priorityInputId = `${useId()}-dnr-priority`;
  /** 优先级校验错误文案。 */
  const priorityError = getExactFieldError(error, 'dnr.priority');

  return (
    <DnrObjectContainer
      level={1}
      fieldKey="priority"
      path="priority"
      containerRef={registerField('dnr.priority')}
      className="space-y-2.5"
      title={
        <Label
          htmlFor={priorityInputId}
          className={`cursor-pointer text-sm font-medium ${
            priorityError ? 'text-destructive' : 'text-foreground'
          }`}
        >
          {t('ruleEditor.dnr.basic.priorityLabel')}
        </Label>
      }
      hint={t('ruleEditor.dnr.basic.priorityHint')}
      badges={
        <span className="text-[11px] font-normal text-muted-foreground">
          {t('ruleEditor.optional')}
        </span>
      }
      hasError={Boolean(priorityError)}
    >
      <Input
        id={priorityInputId}
        type="number"
        min={DNR_MIN_PRIORITY}
        max={DNR_MAX_INT32}
        step={1}
        inputMode="numeric"
        className="max-w-xs font-mono text-xs"
        placeholder={String(DNR_DEFAULT_PRIORITY)}
        aria-invalid={Boolean(priorityError) || undefined}
        value={slots.priorityText}
        onChange={(event) => patchSlots({ priorityText: event.target.value })}
      />
      {priorityError && <p className="text-xs text-destructive">{priorityError}</p>}
    </DnrObjectContainer>
  );
}
