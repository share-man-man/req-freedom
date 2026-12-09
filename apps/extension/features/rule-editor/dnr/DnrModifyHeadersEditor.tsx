import { Plus } from 'lucide-react';
import { Trans, useTranslation } from 'react-i18next';
import type { DnrModifyHeaderInfo } from '@req-freedom/shared';
import {
  APPENDABLE_REQUEST_HEADERS,
  HeaderOperation,
  isAppendableRequestHeader,
} from '@req-freedom/shared';
import { AlertBanner } from '@/components/ui/alert-banner';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { ValidationError } from '@/lib/rule-validation';
import { HeaderRowCard } from '../HeaderRowCard';
import { DnrObjectContainer } from './DnrSchemaNode';
import { getExactFieldError } from './dnr-error-paths';

/** 单侧 Header 修改列表组件属性。 */
interface DnrHeaderModifyListProps {
  /** 列表属于请求头还是响应头。 */
  side: 'request' | 'response';
  /** 校验错误路径前缀（`dnr.action.requestHeaders` 或 `dnr.action.responseHeaders`）。 */
  basePath: string;
  /** 当前修改项列表。 */
  items: readonly DnrModifyHeaderInfo[];
  /** 列表变更回调。 */
  onChange: (next: DnrModifyHeaderInfo[]) => void;
  /** 添加按钮文案。 */
  addLabel: string;
  /** 当前提交/外部校验错误。 */
  error: ValidationError | null;
  /** 注册滚动定位锚点的工厂。 */
  registerField: (key: string) => (element: HTMLElement | null) => void;
}

/**
 * 单侧（请求头或响应头）DNR Header 修改列表，复用 `HeaderRowCard`：
 * - `request` + `append` 自动切换为 Chrome 21 项白名单 `Select`；
 * - `remove` 自动禁用并剥离 `value`。
 * @param props 目标侧、错误路径前缀、列表值、变更回调与校验错误
 * @returns Header 修改列表元素
 */
function DnrHeaderModifyList({
  side,
  basePath,
  items,
  onChange,
  addLabel,
  error,
  registerField,
}: DnrHeaderModifyListProps) {
  /** 国际化翻译函数。 */
  const { t } = useTranslation();

  /**
   * 修改某一行的操作、头名或头值，并按 Chrome DNR 约束做即时归一。
   * @param index 行下标
   * @param patch 字段变更补丁
   */
  const handleRowChange = (
    index: number,
    patch: { header?: string; operation?: HeaderOperation; value?: string },
  ): void => {
    onChange(
      items.map((item, currentIndex) => {
        if (currentIndex !== index) {
          return item;
        }
        /** 变更后的操作类型。 */
        const nextOperation = patch.operation ?? item.operation;
        /** 变更后的头名。 */
        let nextHeader = patch.header ?? item.header;
        if (
          side === 'request' &&
          nextOperation === HeaderOperation.Append &&
          nextHeader.trim() !== '' &&
          !isAppendableRequestHeader(nextHeader)
        ) {
          // 切入请求头 append 时若原头名不在白名单内，清空以回到受控下拉占位态。
          nextHeader = '';
        }
        if (nextOperation === HeaderOperation.Remove) {
          return { header: nextHeader, operation: HeaderOperation.Remove };
        }
        /** 变更后的头值（`set`/`append` 必须为字符串）。 */
        const nextValue =
          patch.value !== undefined
            ? patch.value
            : item.operation === HeaderOperation.Remove
              ? ''
              : item.value;
        return { header: nextHeader, operation: nextOperation, value: nextValue };
      }),
    );
  };

  /** 新增一行默认 `set` 修改项。 */
  const handleAdd = (): void => {
    onChange([...items, { operation: HeaderOperation.Set, header: '', value: '' }]);
  };

  return (
    <div className="flex w-full flex-col items-start gap-2">
      {items.map((item, index) => {
        /** 当前行是否处于「请求头 + append」白名单受限模式。 */
        const isRequestAppend = side === 'request' && item.operation === HeaderOperation.Append;
        /** 导入/历史数据残留的非白名单请求头 append 兜底告警。 */
        const isIneffectiveAppend =
          isRequestAppend && item.header.trim() !== '' && !isAppendableRequestHeader(item.header);
        /** 当前行错误路径前缀。 */
        const rowPath = `${basePath}[${index}]`;
        /** 头名校验错误文案。 */
        const headerError = getExactFieldError(error, `${rowPath}.header`);
        /** 头值校验错误文案。 */
        const valueError = getExactFieldError(error, `${rowPath}.value`);
        /** 操作类型校验错误文案。 */
        const operationError = getExactFieldError(error, `${rowPath}.operation`);
        /** 汇总展示在卡片底部的行级错误文案。 */
        const rowLevelError =
          headerError ?? valueError ?? operationError ?? getExactFieldError(error, rowPath);

        return (
          <HeaderRowCard
            key={index}
            rowRef={registerField(rowPath)}
            operation={item.operation}
            onOperationChange={(operation) => handleRowChange(index, { operation })}
            headerInvalid={Boolean(headerError)}
            headerRef={registerField(`${rowPath}.header`)}
            headerField={
              isRequestAppend ? (
                <Select
                  value={
                    isAppendableRequestHeader(item.header) ? item.header.trim().toLowerCase() : ''
                  }
                  onValueChange={(header) => handleRowChange(index, { header })}
                >
                  <SelectTrigger
                    aria-invalid={Boolean(headerError) || undefined}
                    className={`h-8 w-full font-mono text-xs ${
                      headerError ? 'border-destructive' : ''
                    }`}
                  >
                    <SelectValue placeholder={t('headersEditor.appendableHeaderPlaceholder')} />
                  </SelectTrigger>
                  <SelectContent>
                    {APPENDABLE_REQUEST_HEADERS.map((header) => (
                      <SelectItem key={header} value={header} className="font-mono text-xs">
                        {header}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : undefined
            }
            header={item.header}
            onHeaderChange={(header) => handleRowChange(index, { header })}
            value={item.operation === HeaderOperation.Remove ? '' : item.value}
            valueInvalid={Boolean(valueError)}
            valueRef={registerField(`${rowPath}.value`)}
            onValueChange={(nextValue) => handleRowChange(index, { value: nextValue })}
            onDelete={() => onChange(items.filter((_, currentIndex) => currentIndex !== index))}
            showFieldKeys
            error={rowLevelError}
          >
            {isRequestAppend && (
              <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                {t('headersEditor.appendHint')}
              </p>
            )}
            {isIneffectiveAppend && (
              <AlertBanner variant="warning" className="mt-1.5">
                {t('headersEditor.ineffectiveAppendWarning')}
              </AlertBanner>
            )}
          </HeaderRowCard>
        );
      })}
      <Button type="button" variant="outline" size="sm" onClick={handleAdd}>
        <Plus />
        {addLabel}
      </Button>
    </div>
  );
}

/** `DnrModifyHeadersEditor` 组件属性。 */
interface DnrModifyHeadersEditorProps {
  /** `action.requestHeaders` 修改项列表。 */
  requestHeaders: readonly DnrModifyHeaderInfo[];
  /** `action.responseHeaders` 修改项列表。 */
  responseHeaders: readonly DnrModifyHeaderInfo[];
  /** 是否触发「响应头条件搭配 `requestHeaders`」非阻塞警告。 */
  hasResponseStageRequestHeaderWarning: boolean;
  /** 更新请求头修改列表回调。 */
  onRequestHeadersChange: (next: DnrModifyHeaderInfo[]) => void;
  /** 更新响应头修改列表回调。 */
  onResponseHeadersChange: (next: DnrModifyHeaderInfo[]) => void;
  /** 当前提交/外部校验错误。 */
  error: ValidationError | null;
  /** 注册滚动定位锚点的工厂。 */
  registerField: (key: string) => (element: HTMLElement | null) => void;
}

/**
 * DNR `modifyHeaders` 动作编辑器：严格按 Chrome 原生结构拆为 `requestHeaders` 与 `responseHeaders` 两个独立列表
 * （两者至少填写一个且非空，不渲染 `DynamicVariableHint`）。
 * @param props 请求/响应头列表、阶段冲突告警、更新回调与校验错误
 * @returns Header 改写配置区元素
 */
export function DnrModifyHeadersEditor({
  requestHeaders,
  responseHeaders,
  hasResponseStageRequestHeaderWarning,
  onRequestHeadersChange,
  onResponseHeadersChange,
  error,
  registerField,
}: DnrModifyHeadersEditorProps) {
  /** 国际化翻译函数。 */
  const { t } = useTranslation();
  /** 请求头列表容器级错误。 */
  const requestListError = getExactFieldError(error, 'dnr.action.requestHeaders');
  /** 响应头列表容器级错误。 */
  const responseListError = getExactFieldError(error, 'dnr.action.responseHeaders');

  return (
    <div className="space-y-3">
      <DnrObjectContainer
        level={2}
        fieldKey="requestHeaders"
        path="action.requestHeaders"
        title={t('ruleEditor.dnr.modifyHeaders.requestLabel')}
        hint={t('ruleEditor.dnr.modifyHeaders.requestHint')}
        error={requestListError}
        containerRef={registerField('dnr.action.requestHeaders')}
      >
        {hasResponseStageRequestHeaderWarning && (
          <AlertBanner variant="warning">
            {t('ruleEditor.dnr.warnings.responseHeadersWithRequestHeaders')}
          </AlertBanner>
        )}
        <DnrHeaderModifyList
          side="request"
          basePath="dnr.action.requestHeaders"
          items={requestHeaders}
          onChange={onRequestHeadersChange}
          addLabel={t('ruleEditor.dnr.modifyHeaders.addRequestHeader')}
          error={error}
          registerField={registerField}
        />
      </DnrObjectContainer>

      <DnrObjectContainer
        level={2}
        fieldKey="responseHeaders"
        path="action.responseHeaders"
        title={t('ruleEditor.dnr.modifyHeaders.responseLabel')}
        hint={t('ruleEditor.dnr.modifyHeaders.responseHint')}
        error={responseListError}
        containerRef={registerField('dnr.action.responseHeaders')}
      >
        <DnrHeaderModifyList
          side="response"
          basePath="dnr.action.responseHeaders"
          items={responseHeaders}
          onChange={onResponseHeadersChange}
          addLabel={t('ruleEditor.dnr.modifyHeaders.addResponseHeader')}
          error={error}
          registerField={registerField}
        />
        <AlertBanner variant="info">
          <Trans
            i18nKey="headersEditor.responseHeaderHint"
            components={{
              strong: <strong className="font-medium text-foreground" />,
              code: <code className="rounded bg-muted px-1 py-0.5 font-mono" />,
            }}
          />
        </AlertBanner>
      </DnrObjectContainer>
    </div>
  );
}
