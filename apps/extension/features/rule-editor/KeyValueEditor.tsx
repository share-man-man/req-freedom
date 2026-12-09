import { useId, useState, type ReactNode } from 'react';
import { Plus, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

/** 编辑中的单行键值对。 */
interface KeyValueRow {
  /** 键名。 */
  key: string;
  /** 键值。 */
  value: string;
}

/** KeyValueEditor 组件属性。 */
interface KeyValueEditorProps {
  /** 初始键值对（仅在组件挂载时读取一次，保留编辑中的临时空行）。 */
  initialValue?: Record<string, string>;
  /** 键值对变化回调（已过滤空键并去除键两侧空白）。 */
  onChange: (next: Record<string, string>) => void;
  /** 键输入框占位提示，默认使用通用键值对文案。 */
  keyPlaceholder?: string;
  /** 值输入框占位提示，默认使用通用键值对文案。 */
  valuePlaceholder?: string;
  /** 删除按钮提示文案，默认使用通用删除文案。 */
  deleteLabel?: string;
  /** 新增按钮文案，默认使用通用新增文案。 */
  addLabel?: string;
  /** 渲染在单行输入框下方的扩展内容（如受保护头告警）。 */
  renderRowExtra?: (row: KeyValueRow) => ReactNode;
  /** 渲染在新增按钮下方的说明内容。 */
  footer?: ReactNode;
}

/**
 * 通用键值对编辑器：用于查询参数、Mock 响应头等 Record 结构的编辑。
 * @param props 初始键值对、文案定制、行扩展插槽与变更回调
 */
export default function KeyValueEditor({
  initialValue,
  onChange,
  keyPlaceholder,
  valuePlaceholder,
  deleteLabel,
  addLabel,
  renderRowExtra,
  footer,
}: KeyValueEditorProps) {
  /** 国际化翻译函数。 */
  const { t } = useTranslation();
  /** 控件 DOM ID 前缀。 */
  const idPrefix = useId();
  /** 编辑中的行列表（允许键暂时为空，提交时过滤）。 */
  const [rows, setRows] = useState<KeyValueRow[]>(() =>
    Object.entries(initialValue ?? {}).map(([key, value]) => ({ key, value })),
  );

  /**
   * 更新行列表并把有效行组装成 Record 通知外部。
   * @param next 新的行列表
   */
  const commit = (next: KeyValueRow[]): void => {
    setRows(next);
    /** 过滤空键后组装的结果映射。 */
    const record: Record<string, string> = {};
    for (const row of next) {
      /** 去除首尾空白后的键名。 */
      const trimmedKey = row.key.trim();
      if (trimmedKey) {
        record[trimmedKey] = row.value;
      }
    }
    onChange(record);
  };

  /**
   * 修改某一行的键或值。
   * @param index 行下标
   * @param patch 要修改的字段
   */
  const handleRowChange = (index: number, patch: Partial<KeyValueRow>): void => {
    commit(
      rows.map((row, currentIndex) => (currentIndex === index ? { ...row, ...patch } : row)),
    );
  };

  /** 最终使用的键占位文案。 */
  const resolvedKeyPlaceholder = keyPlaceholder ?? t('keyValueEditor.keyPlaceholder');
  /** 最终使用的值占位文案。 */
  const resolvedValuePlaceholder = valuePlaceholder ?? t('keyValueEditor.valuePlaceholder');
  /** 最终使用的删除提示文案。 */
  const resolvedDeleteLabel = deleteLabel ?? t('keyValueEditor.delete');
  /** 最终使用的新增按钮文案。 */
  const resolvedAddLabel = addLabel ?? t('keyValueEditor.addItem');

  return (
    <div className="flex w-full flex-col items-start gap-2">
      {rows.map((row, index) => {
        /** 当前行下方的附加提示节点。 */
        const rowExtra = renderRowExtra?.(row);
        return (
          // 行没有稳定 ID，用下标作为 key（仅增删改场景，无排序需求）
          <div className="w-full space-y-1.5" key={index}>
            <div className="flex w-full gap-2">
              <Input
                id={`${idPrefix}-key-${index}`}
                aria-label={resolvedKeyPlaceholder}
                className="h-8 flex-1"
                placeholder={resolvedKeyPlaceholder}
                value={row.key}
                onChange={(event) => handleRowChange(index, { key: event.target.value })}
              />
              <Input
                id={`${idPrefix}-value-${index}`}
                aria-label={resolvedValuePlaceholder}
                className="h-8 flex-1"
                placeholder={resolvedValuePlaceholder}
                value={row.value}
                onChange={(event) => handleRowChange(index, { value: event.target.value })}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-8 shrink-0 text-muted-foreground hover:text-destructive"
                title={resolvedDeleteLabel}
                onClick={() => commit(rows.filter((_, currentIndex) => currentIndex !== index))}
              >
                <X className="size-4" />
              </Button>
            </div>
            {rowExtra}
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
        {resolvedAddLabel}
      </Button>
      {footer}
    </div>
  );
}
