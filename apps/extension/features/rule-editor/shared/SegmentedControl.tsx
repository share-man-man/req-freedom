import { useRef, type KeyboardEvent, type ReactNode, type Ref } from 'react';
import { InfoHint } from '@/components/ui/info-hint';
import { cn } from '@/lib/cn';

/** 分段控件尺寸档位。 */
type SegmentedControlSize = 'xs' | 'sm' | 'md';

/** 分段控件的单个可选项定义。 */
export interface SegmentedControlOption<TValue extends string> {
  /** 选项值。 */
  value: TValue;
  /** 选项主标签。 */
  label: ReactNode;
  /** 可选副说明文案（如顶层执行通道切换卡片内的简介）。 */
  description?: ReactNode;
  /** 可选附加徽标。 */
  badge?: ReactNode;
  /** 可选说明气泡内容，作为按钮兄弟节点渲染（不嵌套 button）。 */
  hint?: ReactNode;
  /** 是否单独禁用该选项。 */
  disabled?: boolean;
}

/** `SegmentedControl` 组件属性。 */
interface SegmentedControlProps<TValue extends string> {
  /** 可选 DOM ID，用于锚点或标签关联。 */
  id?: string;
  /** 根容器元素引用。 */
  ref?: Ref<HTMLDivElement>;
  /** 当前选中的选项值。 */
  value: TValue;
  /** 选项切换回调。 */
  onValueChange: (value: TValue) => void;
  /** 可选项有序列表。 */
  options: readonly SegmentedControlOption<TValue>[];
  /** 控件组的无障碍名称。 */
  ariaLabel?: string;
  /** 指向外部标签元素 ID 的无障碍关联。 */
  ariaLabelledBy?: string;
  /** 是否整组禁用。 */
  disabled?: boolean;
  /** 视觉尺寸档位；默认 `sm`。 */
  size?: SegmentedControlSize;
  /** 是否撑满父容器并等分宽度；默认 `false`（按内容收缩）。 */
  fullWidth?: boolean;
  /** 附加到轨道容器的样式类。 */
  className?: string;
}

/** 各尺寸档位对应的轨道容器内边距与圆角样式。 */
const TRACK_SIZE_CLASSES: Record<SegmentedControlSize, string> = {
  xs: 'gap-0.5 rounded-md p-0.5',
  sm: 'gap-1 rounded-lg p-1',
  md: 'gap-1 rounded-lg p-1',
};

/** 各尺寸档位对应的选项按钮内边距与字号样式。 */
const ITEM_SIZE_CLASSES: Record<SegmentedControlSize, string> = {
  xs: 'rounded px-2 py-1 text-xs',
  sm: 'rounded-md px-2.5 py-1.5 text-xs',
  md: 'rounded-md px-3 py-2 text-sm',
};

/**
 * 通用分段互斥切换控件：基于 WAI-ARIA `radiogroup` / `radio` 与 roving `tabIndex` 实现方向键导航，
 * 视觉样式与现有 `RuleImportModal` 页签栏及 `theme.css` 令牌保持一致。
 * @param props 当前值、选项清单、尺寸、禁用态与切换回调
 * @returns 渲染后的分段互斥切换控件
 */
export function SegmentedControl<TValue extends string>({
  id,
  ref,
  value,
  onValueChange,
  options,
  ariaLabel,
  ariaLabelledBy,
  disabled = false,
  size = 'sm',
  fullWidth = false,
  className,
}: SegmentedControlProps<TValue>) {
  /** 各选项按钮的 DOM 引用表，供方向键导航移动焦点。 */
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);
  /** 当前全部可交互（未禁用）选项的下标列表。 */
  const enabledIndices = options.reduce<number[]>((indices, option, index) => {
    if (!disabled && !option.disabled) {
      indices.push(index);
    }
    return indices;
  }, []);
  /** 当前选中项在选项列表中的下标。 */
  const selectedIndex = options.findIndex((option) => option.value === value);
  /** 应获得 roving `tabIndex={0}` 的下标（选中项不可用时回退至首个可用项）。 */
  const focusableIndex =
    selectedIndex >= 0 && enabledIndices.includes(selectedIndex)
      ? selectedIndex
      : enabledIndices[0] ?? -1;

  /**
   * 选中并聚焦指定下标的选项。
   * @param nextIndex 目标选项下标
   */
  const activateOptionAt = (nextIndex: number): void => {
    /** 目标选项对象。 */
    const nextOption = options[nextIndex];
    if (!nextOption || disabled || nextOption.disabled) {
      return;
    }
    if (nextOption.value !== value) {
      onValueChange(nextOption.value);
    }
    buttonRefs.current[nextIndex]?.focus();
  };

  /**
   * 处理 `radiogroup` 的方向键、Home 与 End 键盘导航。
   * @param event 键盘事件
   * @param currentIndex 当前聚焦按钮的下标
   */
  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, currentIndex: number): void => {
    if (enabledIndices.length <= 1) {
      return;
    }
    /** 当前下标在可用项列表中的位置。 */
    const currentEnabledPosition = enabledIndices.indexOf(currentIndex);
    if (currentEnabledPosition === -1) {
      return;
    }
    /** 目标可用项在 `options` 中的下标；null 表示不拦截该按键。 */
    let targetIndex: number | null = null;
    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowDown':
        targetIndex = enabledIndices[(currentEnabledPosition + 1) % enabledIndices.length] ?? null;
        break;
      case 'ArrowLeft':
      case 'ArrowUp':
        targetIndex =
          enabledIndices[
            (currentEnabledPosition - 1 + enabledIndices.length) % enabledIndices.length
          ] ?? null;
        break;
      case 'Home':
        targetIndex = enabledIndices[0] ?? null;
        break;
      case 'End':
        targetIndex = enabledIndices[enabledIndices.length - 1] ?? null;
        break;
      default:
        return;
    }
    if (targetIndex === null) {
      return;
    }
    event.preventDefault();
    activateOptionAt(targetIndex);
  };

  /** 是否存在任意带副说明文案的选项（此时改为左对齐卡片排版）。 */
  const hasDescription = options.some(
    (option) => option.description !== undefined && option.description !== null,
  );

  return (
    <div
      id={id}
      ref={ref}
      role="radiogroup"
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      aria-disabled={disabled || undefined}
      className={cn(
        'bg-muted',
        fullWidth ? 'flex w-full items-stretch' : 'inline-flex max-w-full flex-wrap items-center',
        TRACK_SIZE_CLASSES[size],
        disabled && 'opacity-60',
        className,
      )}
    >
      {options.map((option, index) => {
        /** 该项是否为当前选中态。 */
        const isSelected = option.value === value;
        /** 该项是否禁用。 */
        const isDisabled = disabled || Boolean(option.disabled);
        /** 该项是否携带独立说明气泡。 */
        const hasHint = option.hint !== undefined && option.hint !== null;

        /** 单选按钮本体。 */
        const radioButton = (
          <button
            key={hasHint ? undefined : option.value}
            ref={(element) => {
              buttonRefs.current[index] = element;
            }}
            type="button"
            role="radio"
            aria-checked={isSelected}
            disabled={isDisabled}
            tabIndex={index === focusableIndex ? 0 : -1}
            onClick={() => {
              if (!isDisabled && option.value !== value) {
                onValueChange(option.value);
              }
            }}
            onKeyDown={(event) => handleKeyDown(event, index)}
            className={cn(
              'min-w-0 cursor-pointer font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-muted disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:text-muted-foreground',
              hasDescription ? 'flex flex-col items-start gap-0.5 text-left' : 'inline-flex items-center justify-center gap-1.5 text-center',
              !hasHint && fullWidth && 'flex-1',
              hasHint && 'flex-1',
              ITEM_SIZE_CLASSES[size],
              !hasHint &&
                (isSelected
                  ? 'bg-background text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'),
              hasHint && (isSelected ? 'text-foreground' : 'text-muted-foreground hover:text-foreground'),
            )}
          >
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <span className="truncate">{option.label}</span>
              {option.badge !== undefined && option.badge !== null && (
                <span className="shrink-0">{option.badge}</span>
              )}
            </span>
            {option.description !== undefined && option.description !== null && (
              <span className="line-clamp-2 text-[11px] font-normal leading-snug text-muted-foreground">
                {option.description}
              </span>
            )}
          </button>
        );

        if (!hasHint) {
          return radioButton;
        }

        // 关键步骤：带 InfoHint 时将气泡放在 radio 按钮外侧，避免 button 嵌套。
        return (
          <div
            key={option.value}
            className={cn(
              'inline-flex min-w-0 items-center pr-2 transition-colors',
              size === 'xs' ? 'rounded' : 'rounded-md',
              fullWidth && 'flex-1',
              isSelected && 'bg-background shadow-sm',
            )}
          >
            {radioButton}
            <InfoHint className="shrink-0">{option.hint}</InfoHint>
          </div>
        );
      })}
    </div>
  );
}
