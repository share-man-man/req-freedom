import {
  KeyboardSensor,
  MeasuringStrategy,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type Modifier,
} from '@dnd-kit/core';
import { arrayMove, sortableKeyboardCoordinates } from '@dnd-kit/sortable';

/** 拖拽重排成功时的结果。 */
interface ReorderResult<T> {
  /** 重排后的新列表。 */
  reordered: T[];
  /** 被拖拽项 ID。 */
  activeId: string;
  /** 落点项 ID。 */
  overId: string;
}

/**
 * 拖拽仅沿垂直方向移动的修饰器（等价官方 restrictToVerticalAxis）。
 * 分组与规则都是纵向列表，锁死水平位移可减少无谓的横向抖动。
 * @param param0 dnd-kit 传入的当前位移
 * @returns 清零水平分量后的位移
 */
export const restrictToVerticalAxis: Modifier = ({ transform }) => ({ ...transform, x: 0 });

/**
 * dnd-kit 测量配置：拖拽过程中始终重新测量 droppable 位置，
 * 避免元素让位后位置过期导致上下方向动画不对称。
 */
export const DND_MEASURING = { droppable: { strategy: MeasuringStrategy.Always } };

/**
 * 统一的拖拽传感器（指针 + 键盘）。
 * 分组列表与各分组内规则列表各自调用，让两层碰撞检测彻底隔离。
 * @returns dnd-kit 传感器集合
 */
export function useSortableSensors() {
  return useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
}

/**
 * 根据 dnd-kit 拖拽结束事件重排带 `id` 字段的列表。
 * @param items 当前有序列表
 * @param event dnd-kit 拖拽结束事件
 * @returns 发生有效换位时返回重排结果；原地松手或未找到目标时返回 null
 */
export function reorderByDragEvent<T extends { id: string }>(
  items: readonly T[],
  event: DragEndEvent,
): ReorderResult<T> | null {
  /** 拖起项与落点项。 */
  const { active, over } = event;
  if (!over || active.id === over.id) {
    return null;
  }
  /** 拖起项原下标。 */
  const oldIndex = items.findIndex((item) => item.id === active.id);
  /** 落点项下标。 */
  const newIndex = items.findIndex((item) => item.id === over.id);
  if (oldIndex === -1 || newIndex === -1) {
    return null;
  }
  return {
    reordered: arrayMove([...items], oldIndex, newIndex),
    activeId: String(active.id),
    overId: String(over.id),
  };
}
