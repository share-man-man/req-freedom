import { useId } from 'react';
import { AlertCircle, CheckCircle2, Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { DnrNativeRule, DnrRuleWarning } from '@req-freedom/shared';
import { DnrRuleWarningCode, isAsciiString } from '@req-freedom/shared';
import { AlertBanner } from '@/components/ui/alert-banner';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import type { ValidationError } from '@/lib/rule-validation';
import { FieldRow } from '../shared/FieldRow';
import { SegmentedControl, type SegmentedControlOption } from '../shared/SegmentedControl';
import { DnrMatchTester } from './DnrMatchTester';
import { DnrFieldKey } from './DnrSchemaNode';
import { getExactFieldError } from './dnr-error-paths';
import { useDnrRegexValidation } from './useDnrRegexValidation';
import type { DnrDraftSlots, DnrUrlConditionMode } from './useDnrRuleDraft';

/** `DnrUrlConditionCard` 组件属性。 */
interface DnrUrlConditionCardProps {
  /** 当前 DNR 全槽位草稿。 */
  slots: DnrDraftSlots;
  /** 归一化后的原生 DNR 规则（供命中测试与异步正则预校验使用）。 */
  previewDnr: DnrNativeRule;
  /** 当前实时非阻塞校验警告列表。 */
  warnings: readonly DnrRuleWarning[];
  /** 是否展示 `isUrlFilterCaseSensitive` 高级字段（随顶部「全部字段」开关联动）。 */
  showCaseSensitive: boolean;
  /** 局部更新槽位状态。 */
  patchSlots: (patch: Partial<DnrDraftSlots>) => void;
  /** 当前提交/外部校验错误。 */
  error: ValidationError | null;
  /** 注册滚动定位锚点的工厂。 */
  registerField: (key: string) => (element: HTMLElement | null) => void;
}

/**
 * DNR `condition` 下的直接 URL 字段（Level 2，无额外外框）：
 * - `urlFilter | regexFilter`（三态互斥：`none` / `urlFilter` / `regexFilter`）+ `DnrMatchTester` + `isRegexSupported`；
 * - `isUrlFilterCaseSensitive`（布尔开关，Chrome 118+ 默认 `false`）。
 * @param props 槽位状态、预览 DNR 规则、告警、变更回调与校验错误
 * @returns 扁平的 Level 2 URL 条件字段片段
 */
export function DnrUrlConditionCard({
  slots,
  previewDnr,
  warnings,
  showCaseSensitive,
  patchSlots,
  error,
  registerField,
}: DnrUrlConditionCardProps) {
  /** 国际化翻译函数。 */
  const { t } = useTranslation();
  /** 控件 DOM ID 前缀。 */
  const idPrefix = useId();
  /** 大小写敏感开关 DOM ID。 */
  const caseSwitchId = `${idPrefix}-case-sensitive`;
  /** 异步 `isRegexSupported` 预校验状态。 */
  const regexValidation = useDnrRegexValidation(t, previewDnr);

  /** URL 过滤模式三选一选项。 */
  const modeOptions: readonly SegmentedControlOption<DnrUrlConditionMode>[] = [
    { value: 'none', label: t('ruleEditor.dnr.url.modeNone') },
    { value: 'urlFilter', label: 'urlFilter' },
    { value: 'regexFilter', label: 'regexFilter' },
  ];

  /** 去除首尾空白后的 `urlFilter` 文本。 */
  const trimmedUrlFilter = slots.urlFilter.trim();
  /** `urlFilter` 即时同步错误（非空时校验 ASCII 与禁用 `||*` 前缀）。 */
  const inlineUrlFilterError =
    slots.urlMode === 'urlFilter' && trimmedUrlFilter.length > 0
      ? !isAsciiString(trimmedUrlFilter)
        ? t('ruleEditor.validation.patternAsciiOnly')
        : trimmedUrlFilter.startsWith('||*')
          ? t('ruleEditor.validation.dnrUrlFilterInvalidPrefix')
          : undefined
      : undefined;
  /** 最终展示的 `urlFilter` 错误文案。 */
  const urlFilterError =
    getExactFieldError(error, 'dnr.condition.urlFilter') ?? inlineUrlFilterError;

  /** 去除首尾空白后的 `regexFilter` 文本。 */
  const trimmedRegexFilter = slots.regexFilter.trim();
  /** `regexFilter` 即时同步非 ASCII 错误。 */
  const inlineRegexAsciiError =
    slots.urlMode === 'regexFilter' &&
    trimmedRegexFilter.length > 0 &&
    !isAsciiString(trimmedRegexFilter)
      ? t('ruleEditor.validation.patternAsciiOnly')
      : undefined;
  /** 最终展示的 `regexFilter` 错误文案（提交错误 > 非 ASCII > 浏览器 `isRegexSupported` 错误）。 */
  const regexFilterError =
    getExactFieldError(error, 'dnr.condition.regexFilter') ??
    inlineRegexAsciiError ??
    regexValidation.issue ??
    undefined;
  /** 是否检测到 Chrome RE2 不支持的前瞻/后瞻断言。 */
  const hasLookaroundWarning =
    slots.urlMode === 'regexFilter' &&
    warnings.some((warning) => warning.code === DnrRuleWarningCode.RegexLookaroundUnsupported);
  /** `isUrlFilterCaseSensitive` 错误文案。 */
  const caseSensitiveError = getExactFieldError(error, 'dnr.condition.isUrlFilterCaseSensitive');
  /** 当前是否处于未启用 URL 过滤的模式。 */
  const isUrlFilterDisabled = slots.urlMode === 'none';
  /** 当前激活的 URL 过滤字段键名。 */
  const activeUrlKey =
    slots.urlMode === 'urlFilter'
      ? 'urlFilter'
      : slots.urlMode === 'regexFilter'
        ? 'regexFilter'
        : 'urlFilter | regexFilter';
  /** 当前 URL 字段对应的标签文案。 */
  const activeUrlLabel =
    slots.urlMode === 'urlFilter'
      ? t('ruleEditor.dnr.url.urlFilterLabel')
      : slots.urlMode === 'regexFilter'
        ? t('ruleEditor.dnr.url.regexFilterLabel')
        : t('ruleEditor.dnr.url.cardTitle');
  /** 当前 URL 字段对应的输入框 DOM ID。 */
  const activeUrlInputId =
    slots.urlMode === 'urlFilter'
      ? `${idPrefix}-url-filter`
      : slots.urlMode === 'regexFilter'
        ? `${idPrefix}-regex-filter`
        : undefined;
  /** 当前 URL 字段的说明气泡内容。 */
  const activeUrlHint =
    slots.urlMode === 'urlFilter' ? (
      <div className="space-y-1 text-xs">
        <p>{t('ruleEditor.dnr.url.syntaxTitle')}</p>
        <ul className="list-disc space-y-0.5 pl-4 font-mono text-[11px]">
          <li>{t('ruleEditor.dnr.url.syntaxWildcard')}</li>
          <li>{t('ruleEditor.dnr.url.syntaxSeparator')}</li>
          <li>{t('ruleEditor.dnr.url.syntaxDomainAnchor')}</li>
          <li>{t('ruleEditor.dnr.url.syntaxEdgeAnchor')}</li>
        </ul>
        <p className="text-muted-foreground">{t('ruleEditor.dnr.url.syntaxForbidden')}</p>
      </div>
    ) : slots.urlMode === 'regexFilter' ? (
      t('ruleEditor.dnr.url.regexQuotaHint')
    ) : undefined;
  /** 当前 URL 字段下方的辅助说明。 */
  const activeUrlDescription =
    slots.urlMode === 'urlFilter'
      ? t('ruleEditor.dnr.url.urlFilterHint')
      : slots.urlMode === 'regexFilter'
        ? t('ruleEditor.dnr.url.regexFilterHint')
        : undefined;
  /** 当前 URL 字段的校验错误文案。 */
  const activeUrlError =
    slots.urlMode === 'urlFilter'
      ? urlFilterError
      : slots.urlMode === 'regexFilter'
        ? regexFilterError
        : (getExactFieldError(error, 'dnr.condition.urlFilter') ??
          getExactFieldError(error, 'dnr.condition.regexFilter'));

  return (
    <>
      <div data-dnr-level={2} data-dnr-field={`condition.${activeUrlKey}`}>
        <FieldRow
          layout="vertical"
          label={activeUrlLabel}
          badge={<DnrFieldKey name={activeUrlKey} />}
          htmlFor={activeUrlInputId}
          required={!isUrlFilterDisabled}
          hint={activeUrlHint}
          hintContentClassName={slots.urlMode === 'urlFilter' ? 'w-80' : undefined}
          description={activeUrlDescription}
          error={activeUrlError}
          ref={(element) => {
            registerField('dnr.condition.urlFilter')(element);
            registerField('dnr.condition.regexFilter')(element);
          }}
          labelEnd={
            <div className="flex items-center gap-2">
              <SegmentedControl
                size="xs"
                value={slots.urlMode}
                options={modeOptions}
                ariaLabel={t('ruleEditor.dnr.url.cardTitle')}
                onValueChange={(urlMode) => {
                  regexValidation.onChange();
                  patchSlots({ urlMode });
                }}
              />
              {isUrlFilterDisabled && <DnrMatchTester dnr={previewDnr} />}
            </div>
          }
        >
          {slots.urlMode === 'none' && (
            <AlertBanner variant="info">{t('ruleEditor.dnr.url.modeNoneHint')}</AlertBanner>
          )}

          {slots.urlMode === 'urlFilter' && (
            <div className="flex items-center gap-2">
              <Input
                id={`${idPrefix}-url-filter`}
                className="flex-1 font-mono text-xs"
                aria-invalid={Boolean(urlFilterError) || undefined}
                placeholder="||example.com/api/*"
                value={slots.urlFilter}
                onChange={(event) => patchSlots({ urlFilter: event.target.value })}
              />
              <DnrMatchTester dnr={previewDnr} />
            </div>
          )}

          {slots.urlMode === 'regexFilter' && (
            <>
              <div className="flex items-center gap-2">
                <div className="relative flex flex-1 items-center">
                  <Input
                    id={`${idPrefix}-regex-filter`}
                    className="flex-1 pr-8 font-mono text-xs"
                    aria-invalid={Boolean(regexFilterError) || undefined}
                    placeholder="^https://example\\.com/api/v1/(.*)$"
                    value={slots.regexFilter}
                    onChange={(event) => {
                      regexValidation.onChange();
                      patchSlots({ regexFilter: event.target.value });
                    }}
                    onBlur={regexValidation.onBlur}
                  />
                  {regexValidation.status === 'checking' && (
                    <Loader2
                      aria-hidden="true"
                      className="pointer-events-none absolute right-2.5 size-3.5 animate-spin text-muted-foreground"
                    />
                  )}
                  {regexValidation.status === 'valid' && !regexFilterError && (
                    <CheckCircle2
                      aria-label={t('ruleEditor.dnr.url.regexSupported')}
                      className="pointer-events-none absolute right-2.5 size-3.5 text-success"
                    />
                  )}
                  {regexValidation.status === 'invalid' && (
                    <AlertCircle
                      aria-hidden="true"
                      className="pointer-events-none absolute right-2.5 size-3.5 text-destructive"
                    />
                  )}
                </div>
                <DnrMatchTester dnr={previewDnr} />
              </div>
              {hasLookaroundWarning && (
                <AlertBanner variant="warning" className="mt-2">
                  {t('ruleEditor.dnr.warnings.regexLookaroundUnsupported')}
                </AlertBanner>
              )}
            </>
          )}
        </FieldRow>
      </div>

      {showCaseSensitive && (
        <div
          ref={registerField('dnr.condition.isUrlFilterCaseSensitive')}
          data-dnr-level={2}
          data-dnr-field="condition.isUrlFilterCaseSensitive"
          className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-3.5"
        >
          <div className="flex flex-wrap items-center gap-2">
            <Switch
              id={caseSwitchId}
              disabled={isUrlFilterDisabled}
              checked={slots.isUrlFilterCaseSensitive}
              onCheckedChange={(checked) => {
                regexValidation.onChange();
                patchSlots({ isUrlFilterCaseSensitive: checked });
              }}
            />
            <Label
              htmlFor={caseSwitchId}
              className={`text-xs font-medium ${
                isUrlFilterDisabled
                  ? 'cursor-not-allowed text-muted-foreground/60'
                  : 'cursor-pointer'
              }`}
            >
              {t('ruleEditor.dnr.url.caseSensitiveLabel')}
            </Label>
            <DnrFieldKey name="isUrlFilterCaseSensitive" />
          </div>
          <span className="text-[11px] text-muted-foreground">
            {t('ruleEditor.dnr.url.caseSensitiveHint')}
          </span>
          {caseSensitiveError && (
            <p className="w-full text-xs text-destructive">{caseSensitiveError}</p>
          )}
        </div>
      )}
    </>
  );
}
