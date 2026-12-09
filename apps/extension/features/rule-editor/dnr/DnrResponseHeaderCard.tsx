import { useId } from 'react';
import { Plus, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { DnrHeaderInfo } from '@req-freedom/shared';
import { AlertBanner } from '@/components/ui/alert-banner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { ValidationError } from '@/lib/rule-validation';
import { FieldRow } from '../shared/FieldRow';
import { TokenListInput } from '../shared/TokenListInput';
import { DnrFieldKey } from './DnrSchemaNode';
import {
  DnrUnsupportedConditionNotice,
  type UnsupportedConditionItem,
} from './DnrUnsupportedConditionNotice';
import { getExactFieldError, getPrefixFieldError } from './dnr-error-paths';
import type { DnrDraftSlots } from './useDnrRuleDraft';

/** 单侧 `DnrHeaderInfo[]` 条件列表组件属性。 */
interface DnrHeaderMatchListProps {
  /** 错误路径根前缀（`dnr.condition.responseHeaders` 或 `dnr.condition.excludedResponseHeaders`）。 */
  basePath: string;
  /** DOM ID 前缀。 */
  idPrefix: string;
  /** 当前响应头条件列表。 */
  items: readonly DnrHeaderInfo[];
  /** 列表变更回调。 */
  onChange: (next: DnrHeaderInfo[]) => void;
  /** 添加按钮文案。 */
  addLabel: string;
  /** 当前提交/外部校验错误。 */
  error: ValidationError | null;
  /** 注册滚动定位锚点的工厂。 */
  registerField: (key: string) => (element: HTMLElement | null) => void;
}

/**
 * 响应头条件卡片列表（Level 3 项卡片）：每条含 `header`、`values` 与 `excludedValues`。
 * `values`/`excludedValues` 开启 `allowEmpty`（支持显式 `[""]` 匹配空头值）且 `splitOnComma={false}`
 * （允许 HTTP 头值中直接包含逗号，如 `max-age=0, no-cache`）。
 * @param props 错误路径前缀、条件列表、变更回调与校验错误
 * @returns 响应头条件列表元素
 */
function DnrHeaderMatchList({
  basePath,
  idPrefix,
  items,
  onChange,
  addLabel,
  error,
  registerField,
}: DnrHeaderMatchListProps) {
  /** 国际化翻译函数。 */
  const { t } = useTranslation();

  /**
   * 更新单条 `DnrHeaderInfo` 字段。
   * @param index 行下标
   * @param patch 字段补丁
   */
  const updateItem = (index: number, patch: Partial<DnrHeaderInfo>): void => {
    onChange(
      items.map((item, currentIndex) => {
        if (currentIndex !== index) {
          return item;
        }
        /** 合并后的响应头条件。 */
        const next: DnrHeaderInfo = { ...item, ...patch };
        if (next.values !== undefined && next.values.length === 0) {
          delete next.values;
        }
        if (next.excludedValues !== undefined && next.excludedValues.length === 0) {
          delete next.excludedValues;
        }
        return next;
      }),
    );
  };

  /** 新增一条空白响应头条件。 */
  const handleAdd = (): void => {
    onChange([...items, { header: '' }]);
  };

  return (
    <div className="space-y-2">
      {items.map((item, index) => {
        /** 当前行错误路径前缀。 */
        const rowPath = `${basePath}[${index}]`;
        /** 去掉 `dnr.` 前缀后的语义字段路径。 */
        const semanticPath = rowPath.replace(/^dnr\./, '');
        /** 头名错误。 */
        const headerError = getExactFieldError(error, `${rowPath}.header`);
        /** `values` 错误。 */
        const valuesError = getPrefixFieldError(error, [`${rowPath}.values`]);
        /** `excludedValues` 错误。 */
        const excludedValuesError = getPrefixFieldError(error, [`${rowPath}.excludedValues`]);
        /** 整行是否有错。 */
        const hasRowError = Boolean(headerError || valuesError || excludedValuesError);

        return (
          <div
            key={index}
            ref={registerField(rowPath)}
            data-dnr-level={3}
            data-dnr-field={semanticPath}
            className={`space-y-2.5 rounded-md border border-l-2 bg-muted/20 p-2.5 pl-3 ${
              hasRowError
                ? 'border-destructive/70 border-l-destructive bg-destructive/[0.02]'
                : 'border-border/70 border-l-border'
            }`}
          >
            <div className="flex items-start gap-2">
              <div ref={registerField(`${rowPath}.header`)} className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Label
                    htmlFor={`${idPrefix}-h-${index}`}
                    className={`text-[11px] ${headerError ? 'text-destructive' : 'text-muted-foreground'}`}
                  >
                    {t('ruleEditor.dnr.responseHeaders.headerNameLabel')}
                    <span aria-hidden="true" className="ml-0.5 text-destructive">
                      *
                    </span>
                  </Label>
                  <DnrFieldKey name="header" className="text-[10px]" />
                </div>
                <Input
                  id={`${idPrefix}-h-${index}`}
                  className="h-8 font-mono text-xs"
                  aria-invalid={Boolean(headerError) || undefined}
                  placeholder="content-type"
                  value={item.header}
                  onChange={(event) => updateItem(index, { header: event.target.value })}
                />
                {headerError && <p className="text-xs text-destructive">{headerError}</p>}
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="mt-5 size-8 shrink-0 text-muted-foreground hover:text-destructive"
                title={t('headersEditor.delete')}
                onClick={() => onChange(items.filter((_, currentIndex) => currentIndex !== index))}
              >
                <X className="size-4" />
              </Button>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div ref={registerField(`${rowPath}.values`)} className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Label
                    htmlFor={`${idPrefix}-v-${index}`}
                    className={`text-[11px] ${valuesError ? 'text-destructive' : 'text-muted-foreground'}`}
                  >
                    {t('ruleEditor.dnr.responseHeaders.valuesLabel')}
                  </Label>
                  <DnrFieldKey name="values" className="text-[10px]" />
                </div>
                <TokenListInput
                  id={`${idPrefix}-v-${index}`}
                  value={item.values ?? []}
                  onChange={(nextValues) =>
                    updateItem(index, { values: nextValues.length > 0 ? nextValues : undefined })
                  }
                  allowEmpty
                  splitOnComma={false}
                  invalid={Boolean(valuesError)}
                  placeholder={t('ruleEditor.dnr.responseHeaders.valuesPlaceholder')}
                  emptyTokenLabel={t('ruleEditor.dnr.responseHeaders.emptyValueToken')}
                  addEmptyLabel='""'
                  addEmptyTitle={t('ruleEditor.dnr.responseHeaders.addEmptyValueTitle')}
                  getRemoveLabel={(token) =>
                    t('ruleEditor.dnr.common.removeToken', {
                      token: token === '' ? '""' : token,
                    })
                  }
                />
                {valuesError && <p className="text-xs text-destructive">{valuesError}</p>}
              </div>

              <div ref={registerField(`${rowPath}.excludedValues`)} className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Label
                    htmlFor={`${idPrefix}-ev-${index}`}
                    className={`text-[11px] ${
                      excludedValuesError ? 'text-destructive' : 'text-muted-foreground'
                    }`}
                  >
                    {t('ruleEditor.dnr.responseHeaders.excludedValuesLabel')}
                  </Label>
                  <DnrFieldKey name="excludedValues" className="text-[10px]" />
                </div>
                <TokenListInput
                  id={`${idPrefix}-ev-${index}`}
                  value={item.excludedValues ?? []}
                  onChange={(nextValues) =>
                    updateItem(index, {
                      excludedValues: nextValues.length > 0 ? nextValues : undefined,
                    })
                  }
                  allowEmpty
                  splitOnComma={false}
                  invalid={Boolean(excludedValuesError)}
                  placeholder={t('ruleEditor.dnr.responseHeaders.excludedValuesPlaceholder')}
                  emptyTokenLabel={t('ruleEditor.dnr.responseHeaders.emptyValueToken')}
                  addEmptyLabel='""'
                  addEmptyTitle={t('ruleEditor.dnr.responseHeaders.addEmptyValueTitle')}
                  getRemoveLabel={(token) =>
                    t('ruleEditor.dnr.common.removeToken', {
                      token: token === '' ? '""' : token,
                    })
                  }
                />
                {excludedValuesError && (
                  <p className="text-xs text-destructive">{excludedValuesError}</p>
                )}
              </div>
            </div>
          </div>
        );
      })}
      <Button type="button" variant="outline" size="sm" onClick={handleAdd}>
        <Plus />
        {addLabel}
      </Button>
    </div>
  );
}

/** `DnrResponseHeaderCard` 组件属性。 */
interface DnrResponseHeaderCardProps {
  /** 当前 DNR 全槽位草稿。 */
  slots: DnrDraftSlots;
  /** 局部更新槽位状态。 */
  patchSlots: (patch: Partial<DnrDraftSlots>) => void;
  /** 当前浏览器是否支持 `responseHeaders` / `excludedResponseHeaders`。 */
  supportsResponseHeaders: boolean;
  /** 当前提交/外部校验错误。 */
  error: ValidationError | null;
  /** 注册滚动定位锚点的工厂。 */
  registerField: (key: string) => (element: HTMLElement | null) => void;
}

/**
 * 将 `DnrHeaderInfo[]` 格式化为低版本只读警告条展示的响应头名摘要。
 * @param items 响应头条件列表
 * @returns 逗号分隔的响应头名摘要
 */
function formatHeaderConditionSummary(items: readonly DnrHeaderInfo[]): string {
  return items.map((item) => item.header.trim() || '—').join(', ');
}

/**
 * DNR `condition` 下的 `responseHeaders` 与 `excludedResponseHeaders` 直接字段（Level 2）：
 * 低版本浏览器不支持且均为空时彻底隐藏；导入规则已有值时渲染只读警告条并提供移除按钮。
 * 列表内每条 `HeaderInfo` 为 Level 3 卡片（标 `header` / `values` / `excludedValues`），
 * 保留 `?`（0 或 1 字符）、`\*`/`\?` 转义、`values: [""]` 与仅设 `excludedValues` 仍要求头存在的说明。
 * @param props 槽位状态、变更回调、浏览器能力与校验错误
 * @returns 扁平的 Level 2 响应头条件字段片段；低版本且无值时返回 `null`
 */
export function DnrResponseHeaderCard({
  slots,
  patchSlots,
  supportsResponseHeaders,
  error,
  registerField,
}: DnrResponseHeaderCardProps) {
  /** 国际化翻译函数。 */
  const { t } = useTranslation();
  /** 控件 DOM ID 前缀。 */
  const idPrefix = useId();
  /** 正向响应头列表容器级错误文案。 */
  const includeListError = getExactFieldError(error, 'dnr.condition.responseHeaders');
  /** 排除响应头列表容器级错误文案。 */
  const excludeListError = getExactFieldError(error, 'dnr.condition.excludedResponseHeaders');

  if (!supportsResponseHeaders) {
    /** 低版本浏览器下已有值的响应头条件只读兜底条目列表。 */
    const unsupportedHeaderItems: UnsupportedConditionItem[] = [];
    if (slots.responseHeaders.length > 0) {
      unsupportedHeaderItems.push({
        fieldKey: 'responseHeaders',
        path: 'condition.responseHeaders',
        summary: formatHeaderConditionSummary(slots.responseHeaders),
        error: getPrefixFieldError(error, ['dnr.condition.responseHeaders']),
        fieldRef: registerField('dnr.condition.responseHeaders'),
        onRemove: () => patchSlots({ responseHeaders: [] }),
      });
    }
    if (slots.excludedResponseHeaders.length > 0) {
      unsupportedHeaderItems.push({
        fieldKey: 'excludedResponseHeaders',
        path: 'condition.excludedResponseHeaders',
        summary: formatHeaderConditionSummary(slots.excludedResponseHeaders),
        error: getPrefixFieldError(error, ['dnr.condition.excludedResponseHeaders']),
        fieldRef: registerField('dnr.condition.excludedResponseHeaders'),
        onRemove: () => patchSlots({ excludedResponseHeaders: [] }),
      });
    }
    return (
      <DnrUnsupportedConditionNotice groupKey="responseHeaders" items={unsupportedHeaderItems} />
    );
  }

  return (
    <>
      <div
        data-dnr-level={2}
        data-dnr-field="condition.responseHeaders"
        className="border-t border-border/50 pt-3.5"
      >
        <FieldRow
          layout="vertical"
          label={t('ruleEditor.dnr.responseHeaders.includeLabel')}
          badge={<DnrFieldKey name="responseHeaders" />}
          hint={t('ruleEditor.dnr.responseHeaders.includeHint')}
          error={includeListError}
          ref={registerField('dnr.condition.responseHeaders')}
        >
          <DnrHeaderMatchList
            basePath="dnr.condition.responseHeaders"
            idPrefix={`${idPrefix}-inc`}
            items={slots.responseHeaders}
            onChange={(responseHeaders) => patchSlots({ responseHeaders })}
            addLabel={t('ruleEditor.dnr.responseHeaders.addInclude')}
            error={error}
            registerField={registerField}
          />
        </FieldRow>
      </div>

      <div
        data-dnr-level={2}
        data-dnr-field="condition.excludedResponseHeaders"
        className="space-y-2 border-t border-border/50 pt-3.5"
      >
        <FieldRow
          layout="vertical"
          label={t('ruleEditor.dnr.responseHeaders.excludeLabel')}
          badge={<DnrFieldKey name="excludedResponseHeaders" />}
          hint={t('ruleEditor.dnr.responseHeaders.excludeHint')}
          error={excludeListError}
          ref={registerField('dnr.condition.excludedResponseHeaders')}
        >
          <DnrHeaderMatchList
            basePath="dnr.condition.excludedResponseHeaders"
            idPrefix={`${idPrefix}-exc`}
            items={slots.excludedResponseHeaders}
            onChange={(excludedResponseHeaders) => patchSlots({ excludedResponseHeaders })}
            addLabel={t('ruleEditor.dnr.responseHeaders.addExclude')}
            error={error}
            registerField={registerField}
          />
        </FieldRow>
        <AlertBanner variant="info">
          {t('ruleEditor.dnr.responseHeaders.stageAndGlobHint')}
        </AlertBanner>
      </div>
    </>
  );
}
