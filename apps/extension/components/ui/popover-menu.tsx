import { useCallback, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useDismissiblePopover } from '@/lib/hooks/use-dismissible-popover';
import { cn } from '@/lib/cn';

/** 传递给触发器渲染函数的当前菜单状态。 */
interface PopoverMenuTriggerState {
  /** 菜单当前是否展开。 */
  open: boolean;
  /** 切换菜单展开状态。 */
  toggle: () => void;
}

/** 传递给菜单内容渲染函数的控制方法。 */
interface PopoverMenuControls {
  /** 收起菜单。 */
  close: () => void;
  /** 先收起菜单再执行选中项回调。 */
  choose: (action: () => void) => void;
}

/** PopoverMenu 组件属性。 */
interface PopoverMenuProps {
  /** 触发器渲染函数，接收当前展开状态与切换回调。 */
  trigger: (state: PopoverMenuTriggerState) => ReactNode;
  /** 菜单内容渲染函数，接收收起与选中执行辅助函数。 */
  children: (controls: PopoverMenuControls) => ReactNode;
  /** 触发器包裹节点附加样式类。 */
  className?: string;
  /** 菜单面板附加样式类（如自定义宽度与 overflow 行为）。 */
  contentClassName?: string;
  /** 菜单收起时的清理回调。 */
  onClose?: () => void;
}

/**
 * 经 Portal 挂载到 body 的轻量下拉菜单。
 *
 * 使用 fixed 坐标跟随触发器，绕开卡片或顶栏的 `overflow-hidden` / 层叠上下文裁剪，
 * 同时内置外部点击与 Esc 收起能力。
 * @param props 触发器、菜单内容与样式配置
 */
export function PopoverMenu({
  trigger,
  children,
  className,
  contentClassName,
  onClose,
}: PopoverMenuProps) {
  /** 浮层展开状态、引用与定位坐标。 */
  const { open, triggerRef, contentRef, position, toggle, close } = useDismissiblePopover({
    portal: true,
    onClose,
  });

  /**
   * 收起菜单并执行选中项回调。
   * @param action 菜单项动作
   */
  const choose = useCallback(
    (action: () => void): void => {
      close();
      action();
    },
    [close],
  );

  return (
    <div ref={triggerRef} className={cn('shrink-0', className)}>
      {trigger({ open, toggle })}
      {open &&
        position &&
        createPortal(
          <div
            ref={contentRef}
            role="menu"
            style={{ top: position.top, right: position.right }}
            className={cn(
              'fixed z-50 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-md',
              contentClassName,
            )}
          >
            {children({ close, choose })}
          </div>,
          document.body,
        )}
    </div>
  );
}

/**
 * 菜单中的单条操作按钮，默认带 `role="menuitem"`。
 * @param props 原生按钮属性
 */
export function PopoverMenuItem({
  className,
  role = 'menuitem',
  type = 'button',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type={type}
      role={role}
      className={cn(
        'flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm transition-colors hover:bg-muted',
        className,
      )}
      {...props}
    />
  );
}

/**
 * 菜单项之间的水平分割线。
 */
export function PopoverMenuSeparator() {
  return <div className="my-1 border-t border-border" />;
}
