import { useId, useState, type ReactNode, type Ref } from 'react';
import { ChevronDown } from 'lucide-react';
import { InfoHint } from '@/components/ui/info-hint';
import { cn } from '@/lib/cn';

/** 折叠区的视觉层级：`primary` 为主分区，`secondary` 为嵌套二级深折叠区。 */
type CollapsibleSectionLevel = 'primary' | 'secondary';

/** `CollapsibleSection` 组件属性。 */
interface CollapsibleSectionProps {
  /** 可选 DOM ID，用于错误定位锚点。 */
  id?: string;
  /** 外层容器元素引用，用于校验失败时滚动定位。 */
  ref?: Ref<HTMLDivElement>;
  /** 折叠区标题。 */
  title: ReactNode;
  /** 紧邻标题右侧的交互扩展槽（渲染在折叠切换 `<button>` 外部，避免嵌套按钮）。 */
  titleAdjacent?: ReactNode;
  /** 可选说明气泡内容，渲染在标题切换按钮旁（避免嵌套 button）。 */
  hint?: ReactNode;
  /** 附加到 `InfoHint` 浮层本体的样式类。 */
  hintContentClassName?: string;
  /** 标题旁的附加徽标（如 `Chrome 128+`、`Session`、选填标签）。 */
  badges?: ReactNode;
  /** 收起态在标题栏右侧展示的已配置摘要。 */
  summary?: ReactNode;
  /** 标题栏最右侧的自定义扩展内容（如操作按钮），渲染在切换按钮外部。 */
  headerEnd?: ReactNode;
  /** 受控展开态；传入时由父级管理开关状态。 */
  open?: boolean;
  /** 非受控模式的初始展开态；默认 `false`。 */
  defaultOpen?: boolean;
  /** 展开态变更回调（受控与非受控模式均会触发）。 */
  onOpenChange?: (open: boolean) => void;
  /** 内部是否存在校验错误；收起态时外框标红并展示红点提示，展开态保持弱红框。 */
  hasError?: boolean;
  /** 视觉层级：主分区或嵌套二级深折叠；默认 `primary`。 */
  level?: CollapsibleSectionLevel;
  /** 附加到外层容器的样式类。 */
  className?: string;
  /** 附加到展开内容区的样式类。 */
  contentClassName?: string;
  /** 展开后渲染的子内容。 */
  children: ReactNode;
}

/**
 * 通用折叠面板：支持受控与非受控展开、主/二级层级样式、收起态摘要计数与含错标红提醒。
 * @param props 折叠区标题、状态控制、错误标记与内容节点
 * @returns 渲染后的折叠面板元素
 */
export function CollapsibleSection({
  id,
  ref,
  title,
  titleAdjacent,
  hint,
  hintContentClassName,
  badges,
  summary,
  headerEnd,
  open,
  defaultOpen = false,
  onOpenChange,
  hasError = false,
  level = 'primary',
  className,
  contentClassName,
  children,
}: CollapsibleSectionProps) {
  /** 展开内容区唯一 DOM ID，供 `aria-controls` 关联。 */
  const contentId = useId();
  /** 非受控模式下的内部展开状态。 */
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen);
  /** 当前是否处于受控模式。 */
  const isControlled = open !== undefined;
  /** 最终生效的展开状态。 */
  const isOpen = isControlled ? open : uncontrolledOpen;
  /** 是否为嵌套二级深折叠样式。 */
  const isSecondary = level === 'secondary';
  /** 是否处于「收起且内部有错」的高亮告警态。 */
  const hasCollapsedError = hasError && !isOpen;

  /**
   * 切换折叠区展开状态并通知外部监听者。
   */
  const handleToggle = (): void => {
    /** 切换后的目标展开状态。 */
    const nextOpen = !isOpen;
    if (!isControlled) {
      setUncontrolledOpen(nextOpen);
    }
    onOpenChange?.(nextOpen);
  };

  /** 外层容器的边框与底色样式。 */
  const containerClass = cn(
    isSecondary ? 'rounded-md border bg-muted/20' : 'rounded-lg border',
    hasCollapsedError
      ? 'border-destructive'
      : hasError
        ? 'border-destructive/60'
        : isSecondary
          ? 'border-border/70'
          : 'border-border',
    className,
  );

  return (
    <div id={id} ref={ref} className={containerClass}>
      <div
        className={cn(
          'flex items-center gap-2 transition-colors',
          isSecondary ? 'px-2.5 py-2' : 'px-3 py-2.5',
          hasCollapsedError && 'bg-destructive/5',
          isOpen ? (isSecondary ? 'rounded-t-md' : 'rounded-t-lg') : isSecondary ? 'rounded-md' : 'rounded-lg',
        )}
      >
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <button
            type="button"
            onClick={handleToggle}
            aria-expanded={isOpen}
            aria-controls={contentId}
            className={cn(
              'flex min-w-0 cursor-pointer items-center gap-2 rounded-sm text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1',
              (titleAdjacent === undefined || titleAdjacent === null) && 'flex-1',
            )}
          >
            <ChevronDown
              aria-hidden="true"
              className={cn(
                'shrink-0 text-muted-foreground transition-transform',
                isSecondary ? 'size-3.5' : 'size-4',
                !isOpen && '-rotate-90',
              )}
            />
            <span
              className={cn(
                'truncate font-medium',
                isSecondary ? 'text-xs text-muted-foreground' : 'text-sm text-foreground',
                hasCollapsedError && 'text-destructive',
              )}
            >
              {title}
            </span>
            {hasCollapsedError && (
              <span
                aria-hidden="true"
                className="size-1.5 shrink-0 rounded-full bg-destructive"
              />
            )}
            {badges !== undefined && badges !== null && (
              <span className="flex shrink-0 items-center gap-1">{badges}</span>
            )}
            {!isOpen && summary !== undefined && summary !== null && (
              <span className="ml-auto min-w-0 truncate text-xs text-primary">{summary}</span>
            )}
          </button>
          {/* 关键步骤：titleAdjacent 紧邻标题且位于折叠 button 外部，防止交互式气泡按钮产生非法嵌套 button。 */}
          {titleAdjacent !== undefined && titleAdjacent !== null && (
            <>
              <div className="flex shrink-0 items-center">{titleAdjacent}</div>
              <div
                aria-hidden="true"
                onClick={handleToggle}
                className="min-w-2 flex-1 cursor-pointer self-stretch"
              />
            </>
          )}
        </div>
        {/* 关键步骤：InfoHint 与 headerEnd 置于折叠按钮外部，保证无障碍语义与 HTML 规范（不嵌套 button）。 */}
        {hint !== undefined && hint !== null && (
          <InfoHint className="shrink-0" contentClassName={hintContentClassName}>
            {hint}
          </InfoHint>
        )}
        {headerEnd !== undefined && headerEnd !== null && (
          <div className="flex shrink-0 items-center gap-1.5">{headerEnd}</div>
        )}
      </div>
      {isOpen && (
        <div
          id={contentId}
          className={cn(
            'border-t',
            isSecondary
              ? 'space-y-3 rounded-b-md border-border/70 bg-background/60 px-2.5 py-3'
              : 'space-y-4 rounded-b-lg border-border px-3 py-4',
            contentClassName,
          )}
        >
          {children}
        </div>
      )}
    </div>
  );
}
