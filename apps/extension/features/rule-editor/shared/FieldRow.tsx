import type { ReactNode, Ref } from 'react';
import { InfoHint } from '@/components/ui/info-hint';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/cn';

/** 表单字段行的布局方向：两栏水平排列或标签置顶垂直排列。 */
type FieldRowLayout = 'horizontal' | 'vertical';

/** `FieldRow` 组件属性。 */
interface FieldRowProps {
  /** 可选 DOM ID，用于错误定位锚点或无障碍关联。 */
  id?: string;
  /** 容器元素引用，用于校验失败时滚动定位。 */
  ref?: Ref<HTMLDivElement>;
  /** 字段标签文案或节点。 */
  label: ReactNode;
  /** 与 `Label` 关联的表单控件 DOM ID。 */
  htmlFor?: string;
  /** 是否展示必填星号标记。 */
  required?: boolean;
  /** 可选说明气泡内容，渲染在标签右侧的 `InfoHint` 中（不嵌套在 Label 内）。 */
  hint?: ReactNode;
  /** 附加到 `InfoHint` 浮层本体的样式类。 */
  hintContentClassName?: string;
  /** 标签旁的附加徽标节点（如版本标记、选填提示）。 */
  badge?: ReactNode;
  /** 垂直布局下标签行右侧的扩展槽位（如快捷预设按钮或计数）。 */
  labelEnd?: ReactNode;
  /** 控件下方的辅助说明文案。 */
  description?: ReactNode;
  /** 字段级校验错误提示，非空时标签与错误文案均标红。 */
  error?: string;
  /** 布局方向；默认 `horizontal`（左列 80px 标签，右列自适应）。 */
  layout?: FieldRowLayout;
  /** 附加到外层容器的样式类（水平模式下可用 `grid-cols-[...]` 覆盖标签列宽）。 */
  className?: string;
  /** 附加到标签区域的样式类。 */
  labelClassName?: string;
  /** 附加到控件列容器的样式类。 */
  contentClassName?: string;
  /** 字段控件内容。 */
  children: ReactNode;
}

/**
 * 通用表单字段行：统一规则编辑器中的水平两栏与垂直堆叠字段排布，
 * 支持标签关联、`InfoHint` 说明气泡、徽标、辅助描述、校验错误及滚动定位锚点。
 * @param props 字段标签、布局模式、提示信息、校验错误与控件子节点
 * @returns 渲染后的表单字段行元素
 */
export function FieldRow({
  id,
  ref,
  label,
  htmlFor,
  required = false,
  hint,
  hintContentClassName,
  badge,
  labelEnd,
  description,
  error,
  layout = 'horizontal',
  className,
  labelClassName,
  contentClassName,
  children,
}: FieldRowProps) {
  /** 是否处于水平两栏排布模式。 */
  const isHorizontal = layout === 'horizontal';
  /** 标签文字颜色：校验出错时标红，否则保持柔和前景。 */
  const labelToneClass = error ? 'text-destructive' : 'text-muted-foreground';

  /** 标签共享文本样式类。 */
  const labelTextClass = cn(
    'leading-snug',
    isHorizontal ? 'text-sm' : 'text-xs font-medium',
    labelToneClass,
  );
  /** 标签主体内容（含可选必填星号）。 */
  const labelInner = (
    <>
      {label}
      {required && (
        <span aria-hidden="true" className="ml-0.5 text-destructive">
          *
        </span>
      )}
    </>
  );

  // 关键步骤：InfoHint 触发器本身是 <button>，作为标签兄弟节点渲染以避免交互冲突；
  // 仅当存在明确关联控件 `htmlFor` 时才渲染原生 `<Label>`，避免分组控件产生未关联 `<label>` 的无障碍告警。
  /** 标签主体与说明气泡、徽标组成的头部内容。 */
  const labelCluster = (
    <div
      className={cn(
        'flex flex-wrap items-center gap-1.5',
        isHorizontal ? 'min-h-9 py-1.5' : 'min-w-0',
        labelClassName,
      )}
    >
      {htmlFor ? (
        <Label htmlFor={htmlFor} className={labelTextClass}>
          {labelInner}
        </Label>
      ) : (
        <span className={labelTextClass}>{labelInner}</span>
      )}
      {hint !== undefined && hint !== null && (
        <InfoHint className="shrink-0" contentClassName={hintContentClassName}>
          {hint}
        </InfoHint>
      )}
      {badge}
    </div>
  );

  /** 控件下方依次渲染的错误提示与辅助说明。 */
  const feedbackContent = (
    <>
      {error && <p className="mt-1 text-xs text-destructive">{error}</p>}
      {description !== undefined && description !== null && (
        <div className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{description}</div>
      )}
    </>
  );

  if (isHorizontal) {
    return (
      <div
        id={id}
        ref={ref}
        className={cn('grid grid-cols-[80px_minmax(0,1fr)] items-start gap-4', className)}
      >
        {labelCluster}
        <div className={cn('min-w-0', contentClassName)}>
          {children}
          {feedbackContent}
        </div>
      </div>
    );
  }

  return (
    <div id={id} ref={ref} className={cn('min-w-0 space-y-1.5', className)}>
      <div className="flex items-center justify-between gap-2">
        {labelCluster}
        {labelEnd !== undefined && labelEnd !== null && (
          <div className="flex shrink-0 items-center gap-1.5">{labelEnd}</div>
        )}
      </div>
      <div className={cn('min-w-0', contentClassName)}>
        {children}
        {feedbackContent}
      </div>
    </div>
  );
}
