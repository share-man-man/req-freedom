import { Plus } from 'lucide-react';
import { Trans, useTranslation } from 'react-i18next';
import type { HeaderModification } from '@req-freedom/shared';
import {
  APPENDABLE_REQUEST_HEADERS,
  HeaderOperation,
  HeaderTarget,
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
import { useLabels } from '@/lib/labels';
import { HeaderRowCard } from './HeaderRowCard';

/**
 * 判断某条修改项是否为「请求头 + 追加」组合。
 *
 * 该组合下 Chrome DNR 只接受固定白名单里的头，因此头名改用下拉选择而非自由输入。
 * @param item 单条 Header 修改项
 * @returns 是否为请求头 append
 */
function isRequestAppend(item: HeaderModification): boolean {
  return item.target === HeaderTarget.Request && item.operation === HeaderOperation.Append;
}

/**
 * 判断某条修改项是否属于「请求头 + 追加 + 非白名单头」的无效组合。
 *
 * 正常经 UI 编辑不会命中（头名被下拉限定），主要作为导入/历史数据的兜底提示。
 * @param item 单条 Header 修改项
 * @returns 是否为会被忽略的无效 append
 */
function isIneffectiveAppend(item: HeaderModification): boolean {
  return (
    isRequestAppend(item) && item.header.trim() !== '' && !isAppendableRequestHeader(item.header)
  );
}

/** HeadersEditor 组件属性。 */
interface HeadersEditorProps {
  /** 当前修改项列表。 */
  value: HeaderModification[];
  /** 修改项变化回调。 */
  onChange: (next: HeaderModification[]) => void;
}

/**
 * DNR Header 修改项编辑器：编辑「目标 + 操作 + 名称 + 值」的列表。
 * @param props 当前修改项列表与变更回调
 */
export default function HeadersEditor({ value, onChange }: HeadersEditorProps) {
  const { t } = useTranslation();
  /** 记忆化的各枚举展示名映射。 */
  const labels = useLabels();

  /**
   * 修改某一行的字段。
   *
   * 应用补丁后做一次归一：若结果落入「请求头 + 追加」且原头名不在 append 白名单，
   * 则清空头名，让其回到下拉的占位态，避免残留一个无效的自定义头。
   * @param index 行下标
   * @param patch 要修改的字段
   */
  const handleRowChange = (index: number, patch: Partial<HeaderModification>): void => {
    onChange(
      value.map((item, currentIndex) => {
        if (currentIndex !== index) {
          return item;
        }
        /** 应用补丁后的新行。 */
        const next: HeaderModification = { ...item, ...patch };
        // Chrome DNR 禁止 remove 携带 value，切回 set / append 时补回空字符串。
        if (next.operation === HeaderOperation.Remove) {
          delete next.value;
        } else if (next.value === undefined) {
          next.value = '';
        }
        if (
          isRequestAppend(next) &&
          next.header.trim() !== '' &&
          !isAppendableRequestHeader(next.header)
        ) {
          next.header = '';
        }
        return next;
      }),
    );
  };

  /**
   * 新增一行默认修改项。
   */
  const handleAdd = (): void => {
    onChange([
      ...value,
      {
        target: HeaderTarget.Request,
        operation: HeaderOperation.Set,
        header: '',
        value: '',
      },
    ]);
  };

  return (
    <div className="flex w-full flex-col items-start gap-2">
      {value.map((item, index) => {
        /** 当前行是否处于「请求头 + 追加」白名单受限模式。 */
        const requestAppend = isRequestAppend(item);
        return (
          // 行没有稳定 ID，用下标作为 key（仅增删改场景，无排序需求）
          <HeaderRowCard
            key={index}
            leadingControls={(
              <Select
                value={item.target}
                onValueChange={(nextTarget) =>
                  handleRowChange(index, { target: nextTarget as HeaderTarget })
                }
              >
                <SelectTrigger className="h-8 w-24 shrink-0">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.values(HeaderTarget).map((target) => (
                    <SelectItem key={target} value={target}>
                      {labels.HEADER_TARGET_LABELS[target]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            operation={item.operation}
            operationTriggerClassName="w-20"
            onOperationChange={(operation) => handleRowChange(index, { operation })}
            headerField={
              requestAppend ? (
                <Select
                  value={isAppendableRequestHeader(item.header) ? item.header.trim().toLowerCase() : ''}
                  onValueChange={(header) => handleRowChange(index, { header })}
                >
                  <SelectTrigger className="h-8 flex-1">
                    <SelectValue placeholder={t('headersEditor.appendableHeaderPlaceholder')} />
                  </SelectTrigger>
                  <SelectContent>
                    {APPENDABLE_REQUEST_HEADERS.map((header) => (
                      <SelectItem key={header} value={header}>
                        {header}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : undefined
            }
            header={item.header}
            onHeaderChange={(header) => handleRowChange(index, { header })}
            value={item.value ?? ''}
            onValueChange={(nextValue) => handleRowChange(index, { value: nextValue })}
            onDelete={() => onChange(value.filter((_, currentIndex) => currentIndex !== index))}
          >
            {/* 请求头 + 追加模式下：指明自定义头的出口是「设置」，避免用户卡在下拉里 */}
            {requestAppend && (
              <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                {t('headersEditor.appendHint')}
              </p>
            )}
            {/* 兜底：导入/历史数据里残留的无效 append 组合，仍给出提示 */}
            {isIneffectiveAppend(item) && (
              <AlertBanner variant="warning" className="mt-1.5">
                {t('headersEditor.ineffectiveAppendWarning')}
              </AlertBanner>
            )}
          </HeaderRowCard>
        );
      })}
      <Button type="button" variant="outline" size="sm" onClick={handleAdd}>
        <Plus />
        {t('headersEditor.addItem')}
      </Button>
      {/* 响应头改写在浏览器「网络」面板里看不到，但实际已生效 */}
      <AlertBanner variant="info" className="mt-1">
        <Trans
          i18nKey="headersEditor.responseHeaderHint"
          components={{
            strong: <strong className="font-medium text-foreground" />,
            code: <code className="rounded bg-muted px-1 py-0.5 font-mono" />,
          }}
        />
      </AlertBanner>
    </div>
  );
}
