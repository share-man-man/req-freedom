import { useId, type ReactNode, type Ref } from 'react';
import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { HeaderOperation } from '@req-freedom/shared';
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
import { useLabels } from '@/lib/labels';

/** `HeaderRowCard` 组件属性。 */
interface HeaderRowCardProps {
  /** 整行卡片的滚动定位锚点引用。 */
  rowRef?: Ref<HTMLDivElement>;
  /** 位于操作下拉左侧的可选控件。 */
  leadingControls?: ReactNode;
  /** 当前 Header 操作类型。 */
  operation: HeaderOperation;
  /** 操作下拉触发器的附加样式类。 */
  operationTriggerClassName?: string;
  /** 操作类型变更回调。 */
  onOperationChange: (operation: HeaderOperation) => void;
  /** 自定义头名控件（如请求头 append 模式的白名单下拉）；缺省时渲染自由文本输入框。 */
  headerField?: ReactNode;
  /** 头名文本值（使用默认输入框时生效）。 */
  header: string;
  /** 头名输入框是否标红。 */
  headerInvalid?: boolean;
  /** 头名输入框或容器的滚动定位引用。 */
  headerRef?: Ref<HTMLDivElement>;
  /** 头名变更回调（使用默认输入框时生效）。 */
  onHeaderChange: (header: string) => void;
  /** 头值文本。 */
  value: string;
  /** 头值输入框是否标红。 */
  valueInvalid?: boolean;
  /** 头值输入框容器的滚动定位引用。 */
  valueRef?: Ref<HTMLDivElement>;
  /** 头值变更回调。 */
  onValueChange: (value: string) => void;
  /** 删除当前行的回调。 */
  onDelete: () => void;
  /** 是否在控件旁展示等宽真实字段键名（`operation` / `header` / `value`，供 DNR 分支对齐 JSON 层级）。 */
  showFieldKeys?: boolean;
  /** 行级校验错误提示。 */
  error?: string;
  /** 行下方的附加提示或警告内容。 */
  children?: ReactNode;
}

/**
 * Header 编辑器的单行卡片：统一 DNR 与页面补丁两种 Header 编辑器的双行卡片布局、
 * 操作下拉、头名/值输入框、行级错误标红与删除按钮。
 * @param props 行数据、操作回调、错误态与扩展插槽
 * @returns 单行 Header 编辑卡片元素
 */
export function HeaderRowCard({
  rowRef,
  leadingControls,
  operation,
  operationTriggerClassName,
  onOperationChange,
  headerField,
  header,
  headerInvalid = false,
  headerRef,
  onHeaderChange,
  value,
  valueInvalid = false,
  valueRef,
  onValueChange,
  onDelete,
  showFieldKeys = false,
  error,
  children,
}: HeaderRowCardProps) {
  /** 国际化翻译函数。 */
  const { t } = useTranslation();
  /** 控件 DOM ID 前缀。 */
  const idPrefix = useId();
  /** 记忆化的枚举展示名映射。 */
  const labels = useLabels();
  /** 当前行是否存在任意校验错误。 */
  const hasRowError = Boolean(error) || headerInvalid || valueInvalid;

  return (
    <div
      ref={rowRef}
      className={cn(
        'w-full rounded-md border p-2.5',
        showFieldKeys && 'bg-background/90',
        hasRowError ? 'border-destructive/70 bg-destructive/[0.02]' : 'border-border/60',
      )}
    >
      {/* detail 列偏窄，拆成上行「（前缀 +）操作 + 删除」与下行「头名 + 值」。 */}
      <div className="flex w-full flex-col gap-2">
        <div className="flex w-full items-center gap-2">
          {leadingControls}
          <div className="flex items-center gap-1.5">
            {showFieldKeys && (
              <code className="rounded bg-muted/70 px-1 py-0.5 font-mono text-[10px] leading-none text-muted-foreground">
                operation
              </code>
            )}
            <Select
              value={operation}
              onValueChange={(nextOperation) => onOperationChange(nextOperation as HeaderOperation)}
            >
              <SelectTrigger className={cn('h-8 w-24 shrink-0', operationTriggerClassName)}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.values(HeaderOperation).map((itemOperation) => (
                  <SelectItem key={itemOperation} value={itemOperation}>
                    {labels.HEADER_OPERATION_LABELS[itemOperation]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex-1" />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-8 shrink-0 text-muted-foreground hover:text-destructive"
            title={t('headersEditor.delete')}
            onClick={onDelete}
          >
            <X className="size-4" />
          </Button>
        </div>
        <div className="flex w-full gap-2">
          <div ref={headerRef} className="flex min-w-0 flex-1 flex-col gap-1">
            {showFieldKeys && (
              <code className="w-fit rounded bg-muted/70 px-1 py-0.5 font-mono text-[10px] leading-none text-muted-foreground">
                header
              </code>
            )}
            {headerField ?? (
              <Input
                id={`${idPrefix}-header`}
                aria-label={t('headersEditor.headerNamePlaceholder')}
                className="h-8 w-full font-mono text-xs"
                aria-invalid={headerInvalid || undefined}
                placeholder={t('headersEditor.headerNamePlaceholder')}
                value={header}
                onChange={(event) => onHeaderChange(event.target.value)}
              />
            )}
          </div>
          <div ref={valueRef} className="flex min-w-0 flex-1 flex-col gap-1">
            {showFieldKeys && (
              <code className="w-fit rounded bg-muted/70 px-1 py-0.5 font-mono text-[10px] leading-none text-muted-foreground">
                value
              </code>
            )}
            <Input
              id={`${idPrefix}-value`}
              aria-label={t('headersEditor.valuePlaceholder')}
              className="h-8 w-full font-mono text-xs"
              aria-invalid={valueInvalid || undefined}
              placeholder={t('headersEditor.valuePlaceholder')}
              value={value}
              disabled={operation === HeaderOperation.Remove}
              onChange={(event) => onValueChange(event.target.value)}
            />
          </div>
        </div>
      </div>
      {error && <p className="mt-1.5 text-xs text-destructive">{error}</p>}
      {children}
    </div>
  );
}
