import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import type { BodyMatcher } from '@req-freedom/shared';
import { BodyMatchType } from '@req-freedom/shared';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useLabels } from '@/lib/labels';
import { SchemaFieldKey } from './shared/SchemaNode';

/** 请求体条件下拉里「不启用」选项的哨兵值（不与任何 BodyMatchType 冲突）。 */
const BODY_MATCH_OFF = 'off';

/** BodyMatchEditor 组件属性。 */
interface BodyMatchEditorProps {
  /** 当前请求体匹配条件；undefined 表示未启用。 */
  value?: BodyMatcher;
  /** 值输入框是否标红（校验失败）。 */
  invalid?: boolean;
  /** 值输入框容器的滚动定位引用。 */
  valueRef?: (element: HTMLElement | null) => void;
  /** 是否在子控件上方展示真实 JSON 字段键名（`type` / `value`）。 */
  showFieldKeys?: boolean;
  /** 条件变更回调；传 undefined 表示关闭条件。 */
  onChange: (value: BodyMatcher | undefined) => void;
}

/**
 * 请求体命中条件编辑器：在 URL + 方法之外，按请求体子串 / 正则 / GraphQL 操作名进一步收敛。
 * 选「不限制请求体」即关闭条件；切换匹配方式时保留已填的匹配值。
 * @param props 请求体条件、校验标红与变更回调
 */
export function BodyMatchEditor({
  value,
  invalid,
  valueRef,
  showFieldKeys = false,
  onChange,
}: BodyMatchEditorProps) {
  /** 国际化翻译函数。 */
  const { t } = useTranslation();
  /** 请求体匹配值输入框 DOM ID。 */
  const valueInputId = `${useId()}-body-match-value`;
  /** 各枚举展示名映射。 */
  const labels = useLabels();

  return (
    <div className="space-y-1.5">
      <div className="flex items-end gap-2">
        <div className="flex w-40 shrink-0 flex-col gap-1">
          {showFieldKeys && value && <SchemaFieldKey name="type" className="w-fit text-[10px]" />}
          <Select
            value={value?.type ?? BODY_MATCH_OFF}
            onValueChange={(next) =>
              onChange(
                next === BODY_MATCH_OFF
                  ? undefined
                  : { type: next as BodyMatchType, value: value?.value ?? '' },
              )
            }
          >
            <SelectTrigger className="w-40 shrink-0">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={BODY_MATCH_OFF}>{t('ruleEditor.bodyMatchEditor.off')}</SelectItem>
              {Object.values(BodyMatchType).map((type) => (
                <SelectItem key={type} value={type}>
                  {labels.BODY_MATCH_TYPE_LABELS[type]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {value && (
          <div ref={valueRef} className="flex min-w-0 flex-1 flex-col gap-1">
            {showFieldKeys && <SchemaFieldKey name="value" className="w-fit text-[10px]" />}
            <Input
              id={valueInputId}
              aria-label={labels.BODY_MATCH_VALUE_PLACEHOLDERS[value.type]}
              className="flex-1 font-mono text-xs"
              aria-invalid={invalid}
              placeholder={labels.BODY_MATCH_VALUE_PLACEHOLDERS[value.type]}
              value={value.value}
              onChange={(event) => onChange({ ...value, value: event.target.value })}
            />
          </div>
        )}
      </div>
      <p className="text-xs text-muted-foreground">{t('ruleEditor.bodyMatchEditor.hint')}</p>
    </div>
  );
}
