import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

/** 挂载在 `document.body` 的 Radix Portal 弹层容器选择器，用于避免气泡内点击 Select 等下拉项误触发外部关闭。 */
const RADIX_PORTAL_CONTENT_SELECTOR =
  '[data-radix-popper-content-wrapper], [data-radix-select-viewport]';

/** 浮层相对视口的 fixed 定位坐标（右对齐于触发器下方）。 */
interface PopoverFixedPosition {
  /** 浮层顶边距视口顶部的距离（px）。 */
  top: number;
  /** 浮层右边距视口右侧的距离（px）。 */
  right: number;
}

/** useDismissiblePopover 配置项。 */
interface UseDismissiblePopoverOptions {
  /** 是否以 Portal + fixed 坐标挂载浮层，默认 false（就地 absolute 定位）。 */
  portal?: boolean;
  /** Portal 模式下浮层与触发器底边的垂直间距（px），默认 4。 */
  offsetY?: number;
  /** 浮层从展开切换为收起时的清理回调（如重置二级菜单状态）。 */
  onClose?: () => void;
}

/** useDismissiblePopover 返回值。 */
interface UseDismissiblePopoverResult {
  /** 浮层当前是否展开。 */
  open: boolean;
  /** 触发器容器引用，同时用于测量坐标与判定外部点击。 */
  triggerRef: RefObject<HTMLDivElement | null>;
  /** Portal 浮层本体引用，用于判定外部点击。 */
  contentRef: RefObject<HTMLDivElement | null>;
  /** Portal 模式下浮层的 fixed 坐标；未展开或非 Portal 模式时为 null。 */
  position: PopoverFixedPosition | null;
  /** 幂等展开浮层。 */
  openPopover: () => void;
  /** 切换浮层展开态。 */
  toggle: () => void;
  /** 显式收起浮层。 */
  close: () => void;
}

/**
 * 可按外部点击或 Esc 收起的轻量浮层状态 Hook。
 *
 * 统一「点击外部 + 捕获阶段拦截 Esc」逻辑，避免浮层嵌在 Radix Dialog 内时按 Esc
 * 连同外层对话框一并关闭；开启 `portal` 时同时维护跟随滚动与缩放的 fixed 定位坐标。
 * @param options 浮层定位模式、偏移量与关闭回调
 * @returns 浮层展开态、DOM 引用、定位坐标与开关控制方法
 */
export function useDismissiblePopover(
  options: UseDismissiblePopoverOptions = {},
): UseDismissiblePopoverResult {
  /** 是否启用 Portal fixed 定位。 */
  const { portal = false, offsetY = 4, onClose } = options;
  /** 浮层当前是否展开。 */
  const [open, setOpen] = useState(false);
  /** Portal 模式下相对视口的定位坐标。 */
  const [position, setPosition] = useState<PopoverFixedPosition | null>(null);
  /** 触发器包裹节点引用。 */
  const triggerRef = useRef<HTMLDivElement>(null);
  /** Portal 浮层节点引用。 */
  const contentRef = useRef<HTMLDivElement>(null);
  /** 最新的关闭回调引用，避免回调身份变化导致监听反复重绑。 */
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  /** 幂等展开浮层（重复调用不会反向关闭）。 */
  const openPopover = useCallback((): void => {
    setOpen(true);
  }, []);

  /** 收起浮层并触发关闭回调。 */
  const close = useCallback((): void => {
    setOpen(false);
  }, []);

  /** 切换浮层展开状态。 */
  const toggle = useCallback((): void => {
    setOpen((previous) => !previous);
  }, []);

  // 关键步骤：展开时绑定外部点击、捕获阶段 Esc 以及可选的 Portal 坐标跟随监听。
  useEffect(() => {
    if (!open) {
      setPosition(null);
      onCloseRef.current?.();
      return undefined;
    }

    /** 重新按触发器视口矩形计算 fixed 坐标。 */
    const updatePosition = (): void => {
      if (!portal) {
        return;
      }
      /** 触发器当前的视口矩形。 */
      const rect = triggerRef.current?.getBoundingClientRect();
      if (rect) {
        setPosition({
          top: rect.bottom + offsetY,
          right: window.innerWidth - rect.right,
        });
      }
    };

    if (portal) {
      updatePosition();
      window.addEventListener('resize', updatePosition);
      // 捕获阶段监听滚动，使 Portal 浮层跟随任意可滚动祖先移动。
      window.addEventListener('scroll', updatePosition, true);
    }

    /** 点击触发器、浮层本体及 Radix Portal 子弹层之外时收起。 */
    const onPointerDown = (event: PointerEvent): void => {
      /** 本次点击的目标节点。 */
      const target = event.target as Node;
      if (triggerRef.current?.contains(target) || contentRef.current?.contains(target)) {
        return;
      }
      /** 目标节点对应的元素（兼容点击落到文本节点的情况）。 */
      const targetElement = target instanceof Element ? target : target.parentElement;
      if (targetElement?.closest(RADIX_PORTAL_CONTENT_SELECTOR)) {
        return;
      }
      setOpen(false);
    };

    /**
     * 在 `window` 捕获阶段处理 Esc 并阻断向下传播，确保早于 Radix Dialog 已注册在 `document`
     * 上的捕获监听执行，避免收起浮层时连同外层对话框一并关闭；若浮层内另有 Radix Select 等
     * Portal 菜单展开，则交由该子菜单优先消费本次 Esc。
     * @param event 键盘事件
     */
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') {
        return;
      }
      /** 浮层内部若存在更高层级的 Radix Portal 弹层，保留本次 Esc 先关闭子弹层。 */
      const hasNestedPortal = Boolean(document.querySelector(RADIX_PORTAL_CONTENT_SELECTOR));
      if (hasNestedPortal) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    };

    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      if (portal) {
        window.removeEventListener('resize', updatePosition);
        window.removeEventListener('scroll', updatePosition, true);
      }
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [offsetY, open, portal]);

  return { open, triggerRef, contentRef, position, openPopover, toggle, close };
}
