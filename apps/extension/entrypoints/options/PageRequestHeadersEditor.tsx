import { AlertTriangle, Info, Plus, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { RequestHeaderModification } from '@req-freedom/shared';
import { HeaderOperation, isForbiddenPageRequestHeader } from '@req-freedom/shared';
import { getLabels } from '@/utils/labels';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

interface PageRequestHeadersEditorProps {
  /** 当前请求头修改项列表。 */
  value: RequestHeaderModification[];
  /** 修改项变化回调。 */
  onChange: (next: RequestHeaderModification[]) => void;
}

/**
 * 页面内补丁请求头编辑器：支持设置、追加与移除操作，并提示浏览器受保护请求头限制。
 * @param props 当前列表与变更回调
 */
export default function PageRequestHeadersEditor({
  value,
  onChange,
}: PageRequestHeadersEditorProps) {
  const { t } = useTranslation();
  /** 各枚举展示名映射。 */
  const labels = getLabels(t);

  /**
   * 修改某一行的字段。
   * @param index 行下标
   * @param patch 要修改的字段
   */
  const handleRowChange = (
    index: number,
    patch: Partial<RequestHeaderModification>,
  ): void => {
    onChange(
      value.map((item, currentIndex) => {
        if (currentIndex !== index) {
          return item;
        }
        /** 应用字段补丁后的新行。 */
        const next: RequestHeaderModification = { ...item, ...patch };
        if (next.operation === HeaderOperation.Remove) {
          delete next.value;
        } else if (next.value === undefined) {
          next.value = '';
        }
        return next;
      }),
    );
  };

  /** 新增一行默认请求头修改项。 */
  const handleAdd = (): void => {
    onChange([
      ...value,
      {
        operation: HeaderOperation.Set,
        header: '',
        value: '',
      },
    ]);
  };

  return (
    <div className="flex w-full flex-col items-start gap-2">
      {value.map((item, index) => {
        /** 当前行头名是否属于浏览器禁止页面脚本修改的受保护请求头。 */
        const forbidden = isForbiddenPageRequestHeader(item.header);
        return (
          // 行没有稳定 ID，用下标作为 key（仅增删改场景，无排序需求）
          <div className="w-full rounded-md border border-border/60 p-2" key={index}>
            <div className="flex w-full flex-col gap-2">
              {/* 第一行：操作下拉 + 删除按钮 */}
              <div className="flex w-full items-center gap-2">
                <Select
                  value={item.operation}
                  onValueChange={(nextOperation) =>
                    handleRowChange(index, { operation: nextOperation as HeaderOperation })
                  }
                >
                  <SelectTrigger className="h-8 w-24 shrink-0">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.values(HeaderOperation).map((operation) => (
                      <SelectItem key={operation} value={operation}>
                        {labels.HEADER_OPERATION_LABELS[operation]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <div className="flex-1" />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-8 shrink-0 text-muted-foreground hover:text-destructive"
                  title={t('headersEditor.delete')}
                  onClick={() => onChange(value.filter((_, currentIndex) => currentIndex !== index))}
                >
                  <X className="size-4" />
                </Button>
              </div>
              {/* 第二行：请求头名称 + 值 */}
              <div className="flex w-full gap-2">
                <Input
                  className="h-8 flex-1"
                  placeholder={t('headersEditor.headerNamePlaceholder')}
                  value={item.header}
                  onChange={(event) => handleRowChange(index, { header: event.target.value })}
                />
                <Input
                  className="h-8 flex-1"
                  placeholder={t('headersEditor.valuePlaceholder')}
                  value={item.value ?? ''}
                  disabled={item.operation === HeaderOperation.Remove}
                  onChange={(event) => handleRowChange(index, { value: event.target.value })}
                />
              </div>
            </div>
            {/* 浏览器规范会静默忽略页面脚本对受保护请求头的修改，行内及时提醒切换网络层。 */}
            {forbidden && (
              <p className="mt-1.5 flex items-start gap-1.5 rounded-md border border-warning/40 bg-warning/10 px-2 py-1.5 text-xs leading-relaxed text-warning">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                <span>{t('ruleEditor.modifyRequestActionEditor.forbiddenHeaderWarning')}</span>
              </p>
            )}
          </div>
        );
      })}
      <Button type="button" variant="outline" size="sm" onClick={handleAdd}>
        <Plus />
        {t('ruleEditor.modifyRequestActionEditor.addHeader')}
      </Button>
      <p className="flex items-start gap-1.5 text-xs leading-relaxed text-muted-foreground">
        <Info className="mt-0.5 size-3.5 shrink-0" />
        <span>{t('ruleEditor.modifyRequestActionEditor.headersHint')}</span>
      </p>
    </div>
  );
}
