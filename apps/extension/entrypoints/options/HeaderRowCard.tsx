import type { ReactNode } from 'react';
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
import { cn } from '@/utils/cn';
import { useLabels } from '@/utils/labels';

/** HeaderRowCard 组件属性。 */
interface HeaderRowCardProps {
  /** 位于操作下拉左侧的可选控件（如 DNR Header 编辑器的目标下拉）。 */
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
  /** 头名变更回调（使用默认输入框时生效）。 */
  onHeaderChange: (header: string) => void;
  /** 头值文本。 */
  value: string;
  /** 头值变更回调。 */
  onValueChange: (value: string) => void;
  /** 删除当前行的回调。 */
  onDelete: () => void;
  /** 行下方的附加提示或警告内容。 */
  children?: ReactNode;
}

/**
 * Header 编辑器的单行卡片：统一 DNR 与页面补丁两种 Header 编辑器的双行卡片布局、
 * 操作下拉、头名/值输入框与删除按钮。
 * @param props 行数据、操作回调与扩展插槽
 */
export function HeaderRowCard({
  leadingControls,
  operation,
  operationTriggerClassName,
  onOperationChange,
  headerField,
  header,
  onHeaderChange,
  value,
  onValueChange,
  onDelete,
  children,
}: HeaderRowCardProps) {
  const { t } = useTranslation();
  /** 记忆化的枚举展示名映射。 */
  const labels = useLabels();

  return (
    <div className="w-full rounded-md border border-border/60 p-2">
      {/* detail 列偏窄，拆成上行「（目标 +）操作 + 删除」与下行「头名 + 值」。 */}
      <div className="flex w-full flex-col gap-2">
        <div className="flex w-full items-center gap-2">
          {leadingControls}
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
          {headerField ?? (
            <Input
              className="h-8 flex-1"
              placeholder={t('headersEditor.headerNamePlaceholder')}
              value={header}
              onChange={(event) => onHeaderChange(event.target.value)}
            />
          )}
          <Input
            className="h-8 flex-1"
            placeholder={t('headersEditor.valuePlaceholder')}
            value={value}
            disabled={operation === HeaderOperation.Remove}
            onChange={(event) => onValueChange(event.target.value)}
          />
        </div>
      </div>
      {children}
    </div>
  );
}
