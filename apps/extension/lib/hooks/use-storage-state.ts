import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';

/**
 * 订阅并初始化一份来自浏览器 storage 的状态。
 *
 * 严格遵循「先订阅、再首次读取」并带竞态与卸载守卫：
 * 若订阅回调早于首次读取返回，则丢弃过期的首次读取结果，避免把较新状态覆盖回旧值。
 * @param initialValue 首次读取完成前的初始状态
 * @param read 异步读取当前值的方法（需保持稳定引用）
 * @param watch 订阅后续值变化的方法，返回取消订阅函数（需保持稳定引用）
 * @param isEqual 可选的值相等判定；相等时保留旧引用，避免本页写入回声触发无谓重渲染
 * @returns `[value, setValue]` 状态元组
 */
export function useStorageState<T>(
  initialValue: T,
  read: () => Promise<T>,
  watch: (onChange: (value: T) => void) => () => void,
  isEqual?: (previous: T, next: T) => boolean,
): [T, Dispatch<SetStateAction<T>>] {
  /** 当前同步到本地的存储值。 */
  const [value, setValue] = useState<T>(initialValue);
  /** 相等比较函数引用，避免调用方传入内联箭头函数导致反复重新订阅。 */
  const isEqualRef = useRef(isEqual);
  isEqualRef.current = isEqual;

  useEffect(() => {
    /** 当前 effect 是否仍处于活跃挂载态。 */
    let active = true;
    /** 订阅回调是否已推送过较新数据。 */
    let hasReceivedUpdate = false;

    /**
     * 按可选相等比较安全更新状态。
     * @param nextValue 外部读到或推送的新值
     */
    const applyValue = (nextValue: T): void => {
      if (!active) {
        return;
      }
      setValue((previous) =>
        isEqualRef.current?.(previous, nextValue) ? previous : nextValue,
      );
    };

    // 关键步骤：先注册订阅，再触发初始读取，防止读取期间的并发写入丢失。
    /** 取消 storage 变更监听的清理函数。 */
    const unwatch = watch((nextValue) => {
      hasReceivedUpdate = true;
      applyValue(nextValue);
    });

    void read().then((initialStorageValue) => {
      if (!hasReceivedUpdate) {
        applyValue(initialStorageValue);
      }
    });

    return () => {
      active = false;
      unwatch();
    };
  }, [read, watch]);

  return [value, setValue];
}
