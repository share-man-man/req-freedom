import { useId } from 'react';
import { Eraser, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { DnrTransformScheme } from '@req-freedom/shared';
import {
  DNR_ALLOWED_TRANSFORM_SCHEMES,
  isValidDnrTransformHost,
  isValidDnrTransformPort,
} from '@req-freedom/shared';
import { AlertBanner } from '@/components/ui/alert-banner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/cn';
import type { ValidationError } from '@/lib/rule-validation';
import { FieldRow } from '../shared/FieldRow';
import { SegmentedControl, type SegmentedControlOption } from '../shared/SegmentedControl';
import { DnrQueryParamsEditor } from './DnrQueryParamsEditor';
import { MASKED_CREDENTIAL } from './DnrRuleJsonPreview';
import { DnrFieldKey, DnrObjectContainer } from './DnrSchemaNode';
import { getExactFieldError } from './dnr-error-paths';
import type {
  ClearableFieldSlot,
  DnrDraftSlots,
  DnrTransformQueryMode,
} from './useDnrRuleDraft';

/** `transform` 错误路径根前缀。 */
const TRANSFORM_BASE_PATH = 'dnr.action.redirect.transform';

/** 协议下拉「不修改（省略）」的哨兵值。 */
const SCHEME_OMIT_VALUE = '__omit__';

/** 三态可移除原值文本输入控件属性。 */
interface ClearableTextFieldProps {
  /** 输入框 DOM ID。 */
  id: string;
  /** 三态槽位值。 */
  slot: ClearableFieldSlot;
  /** 常规替换态占位提示。 */
  placeholder: string;
  /** 显式移除原值态（输出 `""`）占位提示。 */
  clearedPlaceholder: string;
  /** 「移除原值」按钮文案。 */
  clearLabel: string;
  /** 「移除原值」按钮提示。 */
  clearTitle: string;
  /** 是否标红。 */
  invalid?: boolean;
  /** 槽位变更回调。 */
  onChange: (next: ClearableFieldSlot) => void;
}

/**
 * 三态可移除原值文本输入：区分 `undefined`（未填且未点移除原值，省略）、`""`（点亮移除原值芯片）与非空替换值。
 * @param props 槽位值、占位文案、错误态与变更回调
 * @returns 输入框与移除原值芯片组合元素
 */
function ClearableTextField({
  id,
  slot,
  placeholder,
  clearedPlaceholder,
  clearLabel,
  clearTitle,
  invalid = false,
  onChange,
}: ClearableTextFieldProps) {
  /** 是否处于显式输出 `""` 移除原值的模式。 */
  const isClear = slot.mode === 'clear';

  return (
    <div className="flex items-center gap-1.5">
      <Input
        id={id}
        className="flex-1 font-mono text-xs"
        disabled={isClear}
        aria-invalid={invalid || undefined}
        placeholder={isClear ? clearedPlaceholder : placeholder}
        value={isClear ? '' : slot.value}
        onChange={(event) => {
          /** 最新输入文本；清空文本自然退回 `omit`（`undefined`），不会误输出 `""`。 */
          const nextValue = event.target.value;
          onChange(
            nextValue.length > 0
              ? { mode: 'set', value: nextValue }
              : { mode: 'omit', value: '' },
          );
        }}
      />
      <Button
        type="button"
        size="xs"
        variant={isClear ? 'default' : 'outline'}
        aria-pressed={isClear}
        title={clearTitle}
        // 选中态补 1px 透明边框，与 outline 变体保持恒定盒宽，消除切换时的 2px 水平抖动。
        className={cn('h-9 shrink-0 border', isClear && 'border-transparent')}
        onClick={() => {
          if (isClear) {
            onChange(
              slot.value.length > 0
                ? { mode: 'set', value: slot.value }
                : { mode: 'omit', value: '' },
            );
            return;
          }
          onChange({ mode: 'clear', value: slot.value });
        }}
      >
        <Eraser className="size-3" />
        {clearLabel}
      </Button>
    </div>
  );
}

/** `DnrUrlTransformEditor` 组件属性。 */
interface DnrUrlTransformEditorProps {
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
 * `action.redirect.transform` 编辑器：
 * - `scheme` 受限 4 选 1（`http` / `https` / `chrome-extension` / `ftp`，不允许自由文本）；
 * - `port` / `path` / `fragment` / `query` 全部提供三态「移除原值」（输出 `""`）芯片；
 * - `username` / `password` 按已锁定决策裁剪明文输入，仅在导入规则已有值时脱敏只读展示 + 提供清除按钮；
 * - `query` 与 `queryTransform` 通过 `SegmentedControl` 互斥切换且互不丢草稿。
 * @param props 槽位状态、更新回调与校验错误
 * @returns URL 变换配置表单元素
 */
export function DnrUrlTransformEditor({
  slots,
  patchSlots,
  error,
  registerField,
}: DnrUrlTransformEditorProps) {
  /** 国际化翻译函数。 */
  const { t } = useTranslation();
  /** 控件 DOM ID 前缀。 */
  const idPrefix = useId();

  /** 整卡级 `transform` 空配置错误。 */
  const transformEmptyError = getExactFieldError(error, TRANSFORM_BASE_PATH);
  /** `scheme` 提交错误。 */
  const schemeError = getExactFieldError(error, `${TRANSFORM_BASE_PATH}.scheme`);
  /** 归一化后的主机名文本。 */
  const trimmedHost = slots.transformHost.trim().toLowerCase();
  /** `host` 即时/提交错误文案。 */
  const hostError =
    getExactFieldError(error, `${TRANSFORM_BASE_PATH}.host`) ??
    (trimmedHost.length > 0 && !isValidDnrTransformHost(trimmedHost)
      ? t('ruleEditor.validation.dnrTransformHostInvalid')
      : undefined);
  /** `port` 即时/提交错误。 */
  const portError =
    getExactFieldError(error, `${TRANSFORM_BASE_PATH}.port`) ??
    (slots.transformPort.mode === 'set' && !isValidDnrTransformPort(slots.transformPort.value)
      ? t('ruleEditor.validation.dnrTransformPortInvalid')
      : undefined);
  /** `fragment` 即时/提交错误（非空必以 `#` 开头）。 */
  const fragmentError =
    getExactFieldError(error, `${TRANSFORM_BASE_PATH}.fragment`) ??
    (slots.transformFragment.mode === 'set' && !slots.transformFragment.value.startsWith('#')
      ? t('ruleEditor.validation.dnrTransformFragmentInvalid')
      : undefined);
  /** `query` 即时/提交错误（非空必以 `?` 开头）。 */
  const queryError =
    getExactFieldError(error, `${TRANSFORM_BASE_PATH}.query`) ??
    (slots.transformQueryMode === 'query' &&
    slots.transformQuery.mode === 'set' &&
    !slots.transformQuery.value.startsWith('?')
      ? t('ruleEditor.validation.dnrTransformQueryInvalid')
      : undefined);

  /** 查询串三态互斥选项列表。 */
  const queryModeOptions: readonly SegmentedControlOption<DnrTransformQueryMode>[] = [
    { value: 'omit', label: t('ruleEditor.dnr.transform.queryModeOmit') },
    { value: 'query', label: t('ruleEditor.dnr.transform.queryModeReplace') },
    { value: 'queryTransform', label: t('ruleEditor.dnr.transform.queryModeParams') },
  ];

  /** 导入规则是否包含已裁剪的 `username` 字段。 */
  const hasPreservedUsername = slots.preservedTransformUsername !== undefined;
  /** 导入规则是否包含已裁剪的 `password` 字段。 */
  const hasPreservedPassword = slots.preservedTransformPassword !== undefined;
  /** 「移除原值」芯片按钮文案。 */
  const clearChipLabel = t('ruleEditor.dnr.transform.clearChip');
  /** 「移除原值」芯片按钮悬停提示。 */
  const clearChipTitle = t('ruleEditor.dnr.transform.clearChipTitle');
  /** 显式移除原值态输入框占位文案。 */
  const clearedPlaceholder = t('ruleEditor.dnr.transform.clearedPlaceholder');

  return (
    <DnrObjectContainer
      level={3}
      fieldKey="transform"
      path="action.redirect.transform"
      title={t('ruleEditor.dnr.redirect.modeTransform')}
      error={transformEmptyError}
      containerRef={registerField(TRANSFORM_BASE_PATH)}
      className="space-y-4"
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <FieldRow
          layout="vertical"
          label={t('ruleEditor.dnr.transform.schemeLabel')}
          badge={<DnrFieldKey name="scheme" />}
          htmlFor={`${idPrefix}-scheme`}
          hint={t('ruleEditor.dnr.transform.schemeHint')}
          error={schemeError}
          ref={registerField(`${TRANSFORM_BASE_PATH}.scheme`)}
        >
          <Select
            value={slots.transformScheme || SCHEME_OMIT_VALUE}
            onValueChange={(next) =>
              patchSlots({
                transformScheme: next === SCHEME_OMIT_VALUE ? '' : (next as DnrTransformScheme),
              })
            }
          >
            <SelectTrigger id={`${idPrefix}-scheme`} className="font-mono text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={SCHEME_OMIT_VALUE}>
                {t('ruleEditor.dnr.transform.unchanged')}
              </SelectItem>
              {DNR_ALLOWED_TRANSFORM_SCHEMES.map((scheme) => (
                <SelectItem key={scheme} value={scheme} className="font-mono text-xs">
                  {scheme}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FieldRow>

        <FieldRow
          layout="vertical"
          label={t('ruleEditor.dnr.transform.hostLabel')}
          badge={<DnrFieldKey name="host" />}
          htmlFor={`${idPrefix}-host`}
          hint={t('ruleEditor.dnr.transform.hostHint')}
          error={hostError}
          ref={registerField(`${TRANSFORM_BASE_PATH}.host`)}
        >
          <Input
            id={`${idPrefix}-host`}
            className="font-mono text-xs"
            aria-invalid={Boolean(hostError) || undefined}
            placeholder="api.staging.example.com"
            value={slots.transformHost}
            onChange={(event) => patchSlots({ transformHost: event.target.value })}
          />
        </FieldRow>

        <FieldRow
          layout="vertical"
          label={t('ruleEditor.dnr.transform.portLabel')}
          badge={<DnrFieldKey name="port" />}
          htmlFor={`${idPrefix}-port`}
          hint={t('ruleEditor.dnr.transform.portHint')}
          error={portError}
          ref={registerField(`${TRANSFORM_BASE_PATH}.port`)}
        >
          <ClearableTextField
            id={`${idPrefix}-port`}
            slot={slots.transformPort}
            placeholder="8080"
            clearedPlaceholder={clearedPlaceholder}
            clearLabel={clearChipLabel}
            clearTitle={clearChipTitle}
            invalid={Boolean(portError)}
            onChange={(transformPort) => patchSlots({ transformPort })}
          />
        </FieldRow>

        <FieldRow
          layout="vertical"
          label={t('ruleEditor.dnr.transform.pathLabel')}
          badge={<DnrFieldKey name="path" />}
          htmlFor={`${idPrefix}-path`}
          hint={t('ruleEditor.dnr.transform.pathHint')}
          ref={registerField(`${TRANSFORM_BASE_PATH}.path`)}
        >
          <ClearableTextField
            id={`${idPrefix}-path`}
            slot={slots.transformPath}
            placeholder="/v2/users"
            clearedPlaceholder={clearedPlaceholder}
            clearLabel={clearChipLabel}
            clearTitle={clearChipTitle}
            onChange={(transformPath) => patchSlots({ transformPath })}
          />
        </FieldRow>

        <FieldRow
          layout="vertical"
          label={t('ruleEditor.dnr.transform.fragmentLabel')}
          badge={<DnrFieldKey name="fragment" />}
          htmlFor={`${idPrefix}-fragment`}
          hint={t('ruleEditor.dnr.transform.fragmentHint')}
          error={fragmentError}
          className="sm:col-span-2"
          ref={registerField(`${TRANSFORM_BASE_PATH}.fragment`)}
        >
          <ClearableTextField
            id={`${idPrefix}-fragment`}
            slot={slots.transformFragment}
            placeholder="#section"
            clearedPlaceholder={clearedPlaceholder}
            clearLabel={clearChipLabel}
            clearTitle={clearChipTitle}
            invalid={Boolean(fragmentError)}
            onChange={(transformFragment) => patchSlots({ transformFragment })}
          />
        </FieldRow>
      </div>

      {/* 关键步骤：按已锁定决策裁剪 username/password 明文输入，导入规则含值时脱敏只读展示并允许清除。 */}
      {(hasPreservedUsername || hasPreservedPassword) && (
        <div className="space-y-2 rounded-md border border-warning/40 bg-warning/10 p-2.5">
          <AlertBanner variant="warning" className="border-0 bg-transparent p-0">
            {t('ruleEditor.dnr.transform.credentialsPrunedNotice')}
          </AlertBanner>
          <div className="flex flex-wrap gap-2">
            {hasPreservedUsername && (
              <div className="inline-flex items-center gap-2 rounded border border-warning/40 bg-background/80 px-2 py-1 text-xs">
                <DnrFieldKey name="username" className="text-[10px]" />
                <span className="font-mono text-foreground">
                  {slots.preservedTransformUsername === ''
                    ? t('ruleEditor.dnr.transform.credentialClearedValue')
                    : MASKED_CREDENTIAL}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  className="h-5 px-1.5 text-destructive hover:text-destructive"
                  onClick={() => patchSlots({ preservedTransformUsername: undefined })}
                >
                  <Trash2 className="size-3" />
                  {t('ruleEditor.dnr.transform.removeCredential')}
                </Button>
              </div>
            )}
            {hasPreservedPassword && (
              <div className="inline-flex items-center gap-2 rounded border border-warning/40 bg-background/80 px-2 py-1 text-xs">
                <DnrFieldKey name="password" className="text-[10px]" />
                <span className="font-mono text-foreground">
                  {slots.preservedTransformPassword === ''
                    ? t('ruleEditor.dnr.transform.credentialClearedValue')
                    : MASKED_CREDENTIAL}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  className="h-5 px-1.5 text-destructive hover:text-destructive"
                  onClick={() => patchSlots({ preservedTransformPassword: undefined })}
                >
                  <Trash2 className="size-3" />
                  {t('ruleEditor.dnr.transform.removeCredential')}
                </Button>
              </div>
            )}
          </div>
        </div>
      )}

      <div className="space-y-3 border-t border-border/70 pt-3">
        <FieldRow
          layout="vertical"
          label={t('ruleEditor.dnr.transform.querySectionLabel')}
          badge={
            slots.transformQueryMode === 'omit' ? (
              <DnrFieldKey name="query | queryTransform" />
            ) : undefined
          }
          hint={t('ruleEditor.dnr.transform.querySectionHint')}
        >
          <SegmentedControl
            size="xs"
            value={slots.transformQueryMode}
            options={queryModeOptions}
            ariaLabel={t('ruleEditor.dnr.transform.querySectionLabel')}
            onValueChange={(transformQueryMode) => patchSlots({ transformQueryMode })}
          />
        </FieldRow>

        {slots.transformQueryMode === 'query' && (
          <FieldRow
            layout="vertical"
            label={t('ruleEditor.dnr.transform.queryLabel')}
            badge={<DnrFieldKey name="query" />}
            htmlFor={`${idPrefix}-query`}
            hint={t('ruleEditor.dnr.transform.queryHint')}
            error={queryError}
            ref={registerField(`${TRANSFORM_BASE_PATH}.query`)}
          >
            <ClearableTextField
              id={`${idPrefix}-query`}
              slot={slots.transformQuery}
              placeholder="?env=staging&debug=1"
              clearedPlaceholder={clearedPlaceholder}
              clearLabel={clearChipLabel}
              clearTitle={clearChipTitle}
              invalid={Boolean(queryError)}
              onChange={(transformQuery) => patchSlots({ transformQuery })}
            />
          </FieldRow>
        )}

        {slots.transformQueryMode === 'queryTransform' && (
          <DnrQueryParamsEditor
            removeParams={slots.queryRemoveParams}
            addOrReplaceParams={slots.queryAddOrReplaceParams}
            onRemoveParamsChange={(queryRemoveParams) => patchSlots({ queryRemoveParams })}
            onAddOrReplaceParamsChange={(queryAddOrReplaceParams) =>
              patchSlots({ queryAddOrReplaceParams })
            }
            error={error}
            registerField={registerField}
          />
        )}
      </div>
    </DnrObjectContainer>
  );
}
