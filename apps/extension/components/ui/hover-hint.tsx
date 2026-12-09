import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/cn';

/** 气泡相对触发器的水平对齐方式。 */
type HoverHintAlign = 'start' | 'end';

/** 气泡相对视口的定位信息。 */
interface HintPosition {
  /** 气泡水平坐标（align 为 start 时对应 left，end 时对应 right，单位 px）。 */
  horizontalOffset: number;
  /** 气泡水平对齐方向。 */
  align: HoverHintAlign;
  /** 气泡贴合边（上方时为距视口底部，下方时为距视口顶部）的距离（px）。 */
  verticalOffset: number;
  /** 气泡出现在触发器的上方还是下方。 */
  placement: 'top' | 'bottom';
}

/** HoverHint 组件属性。 */
interface HoverHintProps {
  /** 气泡内容。 */
  content: ReactNode;
  /** 触发器内容，通常是一个状态图标。 */
  children: ReactNode;
  /** 无障碍名称，同时作为触发器的 `aria-label`。 */
  label: string;
  /** 气泡相对触发器的水平对齐方式；默认右对齐（贴合右侧状态图标）。 */
  align?: HoverHintAlign;
  /** 附加到触发器的样式类。 */
  className?: string;
  /** 附加到气泡本体的样式类，用于调整宽度或配色。 */
  contentClassName?: string;
  /** 触发器点击回调；提供时气泡触发器同时可作为操作按钮。 */
  onClick?: () => void;
  /** 是否禁用触发器操作。 */
  disabled?: boolean;
}

/** 触发器与气泡之间的间距（px）。 */
const HINT_GAP = 6;
/** 气泡距视口边界的最小安全留白（px）。 */
const VIEWPORT_PADDING = 8;

/**
 * 悬停气泡：包裹任意触发器，鼠标悬停或键盘聚焦时浮出说明文字。
 *
 * 气泡经 Portal 挂到 `document.body` 并采用 `position: fixed` 按触发器视口坐标定位：
 * 既不会被 `overflow-y-auto` / `overflow-hidden` 裁剪，也不会受 Radix Dialog 自身的
 * `transform` 影响而错位；触发器落在视口下半部分时气泡自动朝上展开，滚动时直接收起。
 * @param props 气泡内容、触发器内容与样式类
 */
export function HoverHint({
  content,
  children,
  label,
  align = 'end',
  className,
  contentClassName,
  onClick,
  disabled = false,
}: HoverHintProps) {
  /** 气泡节点 ID，供 aria-describedby 关联。 */
  const bubbleId = useId();
  /** 触发器节点引用，用于读取其视口坐标。 */
  const triggerRef = useRef<HTMLButtonElement>(null);
  /** 当前气泡定位；为 null 表示气泡收起。 */
  const [position, setPosition] = useState<HintPosition | null>(null);

  /**
   * 按触发器当前位置展开气泡。
   */
  const openHint = (): void => {
    /** 触发器在视口中的位置。 */
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) {
      return;
    }
    // 触发器在视口下半部分时朝上展开，避免气泡越出窗口底部
    /** 气泡垂直展开方向。 */
    const placement = rect.bottom > window.innerHeight / 2 ? 'top' : 'bottom';
    /** 气泡水平偏移量。 */
    const horizontalOffset =
      align === 'start'
        ? Math.max(rect.left, VIEWPORT_PADDING)
        : Math.max(window.innerWidth - rect.right, 0);
    setPosition({
      horizontalOffset,
      align,
      verticalOffset:
        placement === 'top' ? window.innerHeight - rect.top + HINT_GAP : rect.bottom + HINT_GAP,
      placement,
    });
  };

  /**
   * 收起气泡。
   */
  const closeHint = (): void => setPosition(null);

  // 滚动会让已算好的 fixed 坐标与触发器脱节，展开期间一旦滚动或按 Esc 就收起
  useEffect(() => {
    if (!position) {
      return undefined;
    }
    /** 在 `window` 捕获阶段按 Esc 收起气泡，早于 Radix Dialog 的 `document` 捕获监听以免误关对话框。 */
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeHint();
      }
    };
    window.addEventListener('scroll', closeHint, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('scroll', closeHint, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [position]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={label}
        aria-describedby={position ? bubbleId : undefined}
        disabled={disabled}
        className={cn(
          'relative inline-flex shrink-0 items-center justify-center rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          className,
        )}
        onClick={onClick}
        onMouseEnter={openHint}
        onMouseLeave={closeHint}
        onFocus={openHint}
        onBlur={closeHint}
      >
        {children}
      </button>
      {position &&
        createPortal(
          <span
            id={bubbleId}
            role="tooltip"
            style={{
              ...(position.align === 'start'
                ? { left: position.horizontalOffset }
                : { right: position.horizontalOffset }),
              ...(position.placement === 'top'
                ? { bottom: position.verticalOffset }
                : { top: position.verticalOffset }),
            }}
            className={cn(
              'pointer-events-none fixed z-[60] w-56 rounded-md border border-border bg-popover px-2.5 py-1.5 text-left text-[11px] font-normal leading-snug text-popover-foreground shadow-md',
              contentClassName,
            )}
          >
            {content}
          </span>,
          document.body,
        )}
    </>
  );
}
