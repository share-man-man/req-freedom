import { useEffect } from 'react';

/** useOptionsKeyboardShortcuts 参数。 */
interface UseOptionsKeyboardShortcutsOptions {
  /** 是否正处于历史恢复执行中。 */
  busy: boolean;
  /** 当前是否可撤销。 */
  canUndo: boolean;
  /** 当前是否可重做。 */
  canRedo: boolean;
  /** 执行撤销的回调。 */
  onUndo: () => void;
  /** 执行重做的回调。 */
  onRedo: () => void;
}

/**
 * 绑定配置管理页的撤销 / 重做快捷键（Cmd/Ctrl + Z / Shift+Z / Y）。
 *
 * 当焦点位于输入框或可编辑区域（含 CodeMirror）时跳过拦截，保留控件自身的原生文本撤销能力。
 * @param options 历史状态与撤销/重做回调
 */
export function useOptionsKeyboardShortcuts({
  busy,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
}: UseOptionsKeyboardShortcutsOptions): void {
  useEffect(() => {
    /** 配置历史键盘事件处理器。 */
    const handleKeyDown = (event: KeyboardEvent): void => {
      /** 当前事件目标元素。 */
      const target = event.target as HTMLElement | null;
      /** 是否处于应保留原生文本撤销能力的可编辑控件中。 */
      const isEditing =
        target?.isContentEditable ||
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA';
      if (isEditing || busy || !(event.metaKey || event.ctrlKey)) {
        return;
      }
      /** 小写化后的按键名。 */
      const key = event.key.toLocaleLowerCase();
      /** 是否为常见的重做快捷键。 */
      const wantsRedo = (key === 'z' && event.shiftKey) || key === 'y';
      /** 是否为不带 Shift 的撤销快捷键。 */
      const wantsUndo = key === 'z' && !event.shiftKey;
      if (wantsUndo && canUndo) {
        event.preventDefault();
        onUndo();
      } else if (wantsRedo && canRedo) {
        event.preventDefault();
        onRedo();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [busy, canRedo, canUndo, onRedo, onUndo]);
}
