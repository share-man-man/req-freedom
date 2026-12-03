import { useState } from 'react';
import { AlertTriangle, Info, Plus, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { isForbiddenPageResponseHeader } from '@req-freedom/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

/** 编辑中的单行响应头键值对。 */
interface ResponseHeaderRow {
  /** 响应头名称。 */
  key: string;
  /** 响应头值。 */
  value: string;
}

interface MockResponseHeadersEditorProps {
  /** 初始响应头键值映射（挂载时读取，保留未填完的临时空行）。 */
  initialValue?: Record<string, string>;
  /** 是否处于「基于真实响应改写」模式。 */
  passthrough?: boolean;
  /** 是否处于 SSE 事件流模式。 */
  sse?: boolean;
  /** 响应头变更回调；全部为空时返回 undefined。 */
  onChange: (next: Record<string, string> | undefined) => void;
}

/**
 * Mock 返回响应头编辑器：用于编辑 `MockResponseAction.responseHeaders`，
 * 并针对 Set-Cookie、基于真实响应与 SSE 场景给出对应提示。
 * @param props 初始响应头、模式标记与变更回调
 */
export default function MockResponseHeadersEditor({
  initialValue,
  passthrough = false,
  sse = false,
  onChange,
}: MockResponseHeadersEditorProps) {
  const { t } = useTranslation();
  /** 编辑中的响应头行列表（允许头名暂时为空，提交时过滤）。 */
  const [rows, setRows] = useState<ResponseHeaderRow[]>(() =>
    Object.entries(initialValue ?? {}).map(([key, value]) => ({ key, value })),
  );

  /**
   * 更新行列表并将有效行组装成 Record 向上通知。
   * @param next 新的行列表
   */
  const commit = (next: ResponseHeaderRow[]): void => {
    setRows(next);
    /** 过滤空白头名后组装的响应头映射。 */
    const record: Record<string, string> = {};
    for (const row of next) {
      /** 去除首尾空白的响应头名称。 */
      const trimmedKey = row.key.trim();
      if (trimmedKey) {
        record[trimmedKey] = row.value;
      }
    }
    onChange(Object.keys(record).length > 0 ? record : undefined);
  };

  /**
   * 修改某一行的名称或值。
   * @param index 行下标
   * @param patch 字段变更
   */
  const handleRowChange = (index: number, patch: Partial<ResponseHeaderRow>): void => {
    commit(
      rows.map((row, currentIndex) => (currentIndex === index ? { ...row, ...patch } : row)),
    );
  };

  /** 按当前 Mock 模式选择对应的响应头生效说明文案键。 */
  const hintKey = sse
    ? 'ruleEditor.mockActionEditor.responseHeadersSseHint'
    : passthrough
      ? 'ruleEditor.mockActionEditor.responseHeadersPassthroughHint'
      : 'ruleEditor.mockActionEditor.responseHeadersHint';

  return (
    <div className="flex w-full flex-col items-start gap-2">
      {rows.map((row, index) => {
        /** 当前行是否命中页面补丁无法写入 Cookie 存储的受保护响应头。 */
        const forbidden = isForbiddenPageResponseHeader(row.key);
        return (
          <div className="w-full space-y-1.5" key={index}>
            <div className="flex w-full gap-2">
              <Input
                className="h-8 flex-1"
                placeholder={t('headersEditor.headerNamePlaceholder')}
                value={row.key}
                onChange={(event) => handleRowChange(index, { key: event.target.value })}
              />
              <Input
                className="h-8 flex-1"
                placeholder={t('headersEditor.valuePlaceholder')}
                value={row.value}
                onChange={(event) => handleRowChange(index, { value: event.target.value })}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-8 shrink-0 text-muted-foreground hover:text-destructive"
                title={t('headersEditor.delete')}
                onClick={() => commit(rows.filter((_, currentIndex) => currentIndex !== index))}
              >
                <X className="size-4" />
              </Button>
            </div>
            {forbidden && (
              <p className="flex items-start gap-1.5 rounded-md border border-warning/40 bg-warning/10 px-2 py-1.5 text-xs leading-relaxed text-warning">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                <span>{t('ruleEditor.mockActionEditor.forbiddenResponseHeaderWarning')}</span>
              </p>
            )}
          </div>
        );
      })}
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => commit([...rows, { key: '', value: '' }])}
      >
        <Plus />
        {t('ruleEditor.mockActionEditor.addResponseHeader')}
      </Button>
      <p className="flex items-start gap-1.5 text-xs leading-relaxed text-muted-foreground">
        <Info className="mt-0.5 size-3.5 shrink-0" />
        <span>{t(hintKey)}</span>
      </p>
    </div>
  );
}
