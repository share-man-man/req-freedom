import { useCallback, useState, type Dispatch, type SetStateAction } from 'react';

/** useSetToggle 返回值。 */
interface UseSetToggleResult<T> {
  /** 当前只读集合快照。 */
  items: ReadonlySet<T>;
  /** 判断集合中是否包含某元素。 */
  has: (item: T) => boolean;
  /** 切换集合中某元素的存在状态（存在则删，不存在则增）。 */
  toggle: (item: T) => void;
  /** 从集合中移除指定元素（若不存在则保持原引用）。 */
  remove: (item: T) => void;
  /** 用给定元素序列重置整个集合（不传则清空）。 */
  reset: (next?: Iterable<T>) => void;
  /** 直接访问底层状态更新器，供删除重排下标等高级变换使用。 */
  setItems: Dispatch<SetStateAction<Set<T>>>;
}

/**
 * 封装基于 `Set<T>` 的展开/折叠或勾选集合状态。
 * @param initialValue 可选初始元素序列
 * @returns 集合快照与常用增删切换操作
 */
export function useSetToggle<T>(initialValue?: Iterable<T>): UseSetToggleResult<T> {
  /** 当前集合状态。 */
  const [items, setItems] = useState<Set<T>>(() => new Set(initialValue));

  /**
   * 查询元素是否在集合中。
   * @param item 目标元素
   * @returns 是否存在
   */
  const has = useCallback((item: T): boolean => items.has(item), [items]);

  /**
   * 切换指定元素在集合中的存在状态。
   * @param item 目标元素
   */
  const toggle = useCallback((item: T): void => {
    setItems((previous) => {
      /** 切换后的新集合副本。 */
      const next = new Set(previous);
      if (next.has(item)) {
        next.delete(item);
      } else {
        next.add(item);
      }
      return next;
    });
  }, []);

  /**
   * 从集合中移除指定元素；元素不存在时直接复用原集合避免重渲染。
   * @param item 要移除的元素
   */
  const remove = useCallback((item: T): void => {
    setItems((previous) => {
      if (!previous.has(item)) {
        return previous;
      }
      /** 移除目标元素后的新集合。 */
      const next = new Set(previous);
      next.delete(item);
      return next;
    });
  }, []);

  /**
   * 重置整个集合内容。
   * @param next 新的元素序列；缺省时重置为空集合
   */
  const reset = useCallback((next?: Iterable<T>): void => {
    setItems(new Set(next));
  }, []);

  return { items, has, toggle, remove, reset, setItems };
}
