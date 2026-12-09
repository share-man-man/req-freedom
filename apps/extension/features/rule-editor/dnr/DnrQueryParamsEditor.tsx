import { useId } from 'react';
import { Plus, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { DnrQueryKeyValue } from '@req-freedom/shared';
import { AlertBanner } from '@/components/ui/alert-banner';
import { Button } from '@/components/ui/button';
import { InfoHint } from '@/components/ui/info-hint';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import type { ValidationError } from '@/lib/rule-validation';
import { FieldRow } from '../shared/FieldRow';
import { TokenListInput } from '../shared/TokenListInput';
import { DnrFieldKey, DnrObjectContainer } from './DnrSchemaNode';
import { getExactFieldError, getPrefixFieldError } from './dnr-error-paths';

/** `queryTransform` 错误路径前缀。 */
const QUERY_TRANSFORM_BASE_PATH = 'dnr.action.redirect.transform.queryTransform';

/** `DnrQueryParamsEditor` 组件属性。 */
interface DnrQueryParamsEditorProps {
  /** 要移除的查询参数名列表。 */
  removeParams: readonly string[];
  /** 要新增或替换的查询参数行列表（保留顺序、允许重复键与 `replaceOnly` 布尔标记）。 */
  addOrReplaceParams: readonly DnrQueryKeyValue[];
  /** `removeParams` 变更回调。 */
  onRemoveParamsChange: (next: string[]) => void;
  /** `addOrReplaceParams` 变更回调。 */
  onAddOrReplaceParamsChange: (next: DnrQueryKeyValue[]) => void;
  /** 当前提交/外部校验错误。 */
  error: ValidationError | null;
  /** 注册滚动定位锚点的工厂。 */
  registerField: (key: string) => (element: HTMLElement | null) => void;
}

/**
 * `URLTransform.queryTransform` 编辑器：包含 `removeParams`（标签输入）与
 * `addOrReplaceParams`（动态数组行，支持 `replaceOnly` 开关）。
 * @param props 查询参数增删改列表、变更回调与校验错误
 * @returns 查询参数增量改写编辑区元素
 */
export function DnrQueryParamsEditor({
  removeParams,
  addOrReplaceParams,
  onRemoveParamsChange,
  onAddOrReplaceParamsChange,
  error,
  registerField,
}: DnrQueryParamsEditorProps) {
  /** 国际化翻译函数。 */
  const { t } = useTranslation();
  /** 控件 DOM ID 前缀。 */
  const idPrefix = useId();
  /** 容器级 `queryTransform` 空配置错误。 */
  const containerError = getExactFieldError(error, QUERY_TRANSFORM_BASE_PATH);
  /** `removeParams` 字段错误。 */
  const removeError = getPrefixFieldError(error, [`${QUERY_TRANSFORM_BASE_PATH}.removeParams`]);

  /** 同时出现在 `removeParams` 与 `addOrReplaceParams` 的参数名列表（用于友好提醒）。 */
  const removeSet = new Set(removeParams.map((item) => item.trim()).filter(Boolean));
  /** 存在重叠的参数名集合。 */
  const overlappedKeys = [
    ...new Set(
      addOrReplaceParams
        .map((entry) => entry.key.trim())
        .filter((key) => key.length > 0 && removeSet.has(key)),
    ),
  ];

  /**
   * 更新某一行 `addOrReplaceParams` 的字段。
   * @param index 行下标
   * @param patch 需要修改的字段
   */
  const updateRow = (index: number, patch: Partial<DnrQueryKeyValue>): void => {
    onAddOrReplaceParamsChange(
      addOrReplaceParams.map((entry, currentIndex) =>
        currentIndex === index ? { ...entry, ...patch } : entry,
      ),
    );
  };

  /** 新增一行默认查询参数项。 */
  const handleAddRow = (): void => {
    onAddOrReplaceParamsChange([...addOrReplaceParams, { key: '', value: '' }]);
  };

  return (
    <DnrObjectContainer
      level={4}
      fieldKey="queryTransform"
      path="action.redirect.transform.queryTransform"
      title={t('ruleEditor.dnr.transform.queryModeParams')}
      error={containerError}
      containerRef={registerField(QUERY_TRANSFORM_BASE_PATH)}
    >
      <FieldRow
        layout="vertical"
        label={t('ruleEditor.dnr.transform.removeParamsLabel')}
        badge={<DnrFieldKey name="removeParams" />}
        htmlFor={`${idPrefix}-remove-params`}
        hint={t('ruleEditor.dnr.transform.removeParamsHint')}
        error={removeError}
        ref={registerField(`${QUERY_TRANSFORM_BASE_PATH}.removeParams`)}
      >
        <TokenListInput
          id={`${idPrefix}-remove-params`}
          value={removeParams}
          onChange={onRemoveParamsChange}
          invalid={Boolean(removeError)}
          placeholder={t('ruleEditor.dnr.transform.removeParamsPlaceholder')}
          getRemoveLabel={(token) => t('ruleEditor.dnr.common.removeToken', { token })}
        />
      </FieldRow>

      <FieldRow
        layout="vertical"
        label={t('ruleEditor.dnr.transform.addOrReplaceLabel')}
        badge={<DnrFieldKey name="addOrReplaceParams" />}
        hint={t('ruleEditor.dnr.transform.addOrReplaceHint')}
        ref={registerField(`${QUERY_TRANSFORM_BASE_PATH}.addOrReplaceParams`)}
      >
        <div className="space-y-2">
          {addOrReplaceParams.map((entry, index) => {
            /** 当前行错误路径前缀。 */
            const rowPath = `${QUERY_TRANSFORM_BASE_PATH}.addOrReplaceParams[${index}]`;
            /** 参数名错误文案。 */
            const keyError = getExactFieldError(error, `${rowPath}.key`);
            /** 参数名输入框 DOM ID。 */
            const paramKeyId = `${idPrefix}-param-key-${index}`;
            /** 参数值输入框 DOM ID。 */
            const paramValueId = `${idPrefix}-param-value-${index}`;
            /** `replaceOnly` 开关 DOM ID。 */
            const replaceOnlyId = `${idPrefix}-replace-only-${index}`;
            return (
              <div
                key={index}
                ref={registerField(rowPath)}
                className={`rounded-md border bg-background/90 p-2.5 ${
                  keyError ? 'border-destructive/70 bg-destructive/[0.02]' : 'border-border/60'
                }`}
              >
                <div className="flex flex-wrap items-end gap-2">
                  <div ref={registerField(`${rowPath}.key`)} className="min-w-28 flex-1 space-y-1">
                    <Label htmlFor={paramKeyId} className="inline-flex cursor-pointer">
                      <DnrFieldKey name="key" className="text-[10px]" />
                    </Label>
                    <Input
                      id={paramKeyId}
                      className="h-8 font-mono text-xs"
                      aria-invalid={Boolean(keyError) || undefined}
                      placeholder={t('ruleEditor.dnr.transform.paramKeyPlaceholder')}
                      value={entry.key}
                      onChange={(event) => updateRow(index, { key: event.target.value })}
                    />
                  </div>
                  <div className="min-w-28 flex-1 space-y-1">
                    <Label htmlFor={paramValueId} className="inline-flex cursor-pointer">
                      <DnrFieldKey name="value" className="text-[10px]" />
                    </Label>
                    <Input
                      id={paramValueId}
                      className="h-8 font-mono text-xs"
                      placeholder={t('ruleEditor.dnr.transform.paramValuePlaceholder')}
                      value={entry.value}
                      onChange={(event) => updateRow(index, { value: event.target.value })}
                    />
                  </div>
                  <div className="flex h-8 shrink-0 items-center gap-1.5">
                    <Switch
                      id={replaceOnlyId}
                      checked={entry.replaceOnly === true}
                      onCheckedChange={(checked) =>
                        updateRow(index, { replaceOnly: checked ? true : undefined })
                      }
                    />
                    <Label
                      htmlFor={replaceOnlyId}
                      className="cursor-pointer text-xs font-normal text-muted-foreground"
                    >
                      {t('ruleEditor.dnr.transform.replaceOnly')}
                    </Label>
                    <DnrFieldKey name="replaceOnly" className="text-[10px]" />
                    <InfoHint contentClassName="w-56">
                      {t('ruleEditor.dnr.transform.replaceOnlyHint')}
                    </InfoHint>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-8 shrink-0 text-muted-foreground hover:text-destructive"
                    title={t('keyValueEditor.delete')}
                    onClick={() =>
                      onAddOrReplaceParamsChange(
                        addOrReplaceParams.filter((_, currentIndex) => currentIndex !== index),
                      )
                    }
                  >
                    <X className="size-4" />
                  </Button>
                </div>
                {keyError && <p className="mt-1 text-xs text-destructive">{keyError}</p>}
              </div>
            );
          })}
          <Button type="button" variant="outline" size="sm" onClick={handleAddRow}>
            <Plus />
            {t('ruleEditor.dnr.transform.addParam')}
          </Button>
        </div>
      </FieldRow>

      {overlappedKeys.length > 0 && (
        <AlertBanner variant="warning">
          {t('ruleEditor.dnr.transform.queryOverlapWarning', {
            keys: overlappedKeys.join(', '),
          })}
        </AlertBanner>
      )}
    </DnrObjectContainer>
  );
}
