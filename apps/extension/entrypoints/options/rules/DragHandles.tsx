import { GripVertical } from 'lucide-react';

/** 拖拽句柄的公共外观（可拖拽句柄与拖拽预览里的占位句柄共用）。 */
export const DRAG_HANDLE_CLASS =
  'flex items-center justify-center rounded p-1 text-muted-foreground opacity-50';

/** DragHandle 组件属性。 */
interface DragHandleProps {
  /** 悬浮提示文案。 */
  title: string;
  /** dnd-kit 的句柄属性与监听器，展开到按钮上。 */
  handleProps: Record<string, unknown>;
}

/**
 * 拖拽句柄按钮：规则行与分组卡片共用同一外观与交互态。
 * @param props 悬浮提示文案与 dnd-kit 句柄属性
 */
export function DragHandle({ title, handleProps }: DragHandleProps) {
  return (
    <button
      type="button"
      className={`${DRAG_HANDLE_CLASS} cursor-grab touch-none transition-opacity hover:opacity-100 active:cursor-grabbing`}
      title={title}
      {...handleProps}
    >
      <GripVertical className="size-4" />
    </button>
  );
}
