import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * 对两个快照对象执行浅比较（逐字段使用 `Object.is`）。
 * @param left 待比较的第一个快照
 * @param right 待比较的第二个快照
 * @returns 所有自有键值是否完全一致
 */
function isShallowEqual<T extends Record<string, unknown>>(left: T, right: T): boolean {
  /** 左侧对象的自有键列表。 */
  const keys = Object.keys(left) as (keyof T)[];
  if (keys.length !== Object.keys(right).length) {
    return false;
  }
  return keys.every((key) => Object.is(left[key], right[key]));
}

/** useAsyncSubmitGuard 返回值。 */
interface UseAsyncSubmitGuardResult {
  /** 当前是否正处于异步提交/校验流程中。 */
  submitting: boolean;
  /**
   * 以防重入与过期快照保护包裹一次异步提交任务。
   *
   * 回调参数 `isCurrent()` 在表单已变更或组件已卸载时返回 `false`，
   * 用于在异步校验返回后中止过期提交。
   * @param task 异步提交任务
   */
  run: (task: (isCurrent: () => boolean) => Promise<void>) => Promise<void>;
}

/**
 * 异步提交守卫：合并「同步防重入锁 + 提交中状态 + 过期表单/卸载检测」。
 *
 * 适用于保存前需执行异步校验（如浏览器 DNR 正则检查）的表单，避免快速连点重复提交，
 * 也避免异步校验返回时用户已编辑表单或关闭对话框却仍提交旧草稿。
 * @param snapshot 当前表单快照对象（逐字段浅比较）
 * @returns 提交状态与带守卫的异步执行器
 */
export function useAsyncSubmitGuard<TSnapshot extends Record<string, unknown>>(
  snapshot: TSnapshot,
): UseAsyncSubmitGuardResult {
  /** 当前是否正在提交。 */
  const [submitting, setSubmitting] = useState(false);
  /** 同步提交锁，覆盖 React 状态更新前的连点窗口。 */
  const pendingRef = useRef(false);
  /** 最新表单快照；组件卸载后置空以阻断后续副作用。 */
  const latestSnapshotRef = useRef<TSnapshot | null>(snapshot);
  latestSnapshotRef.current = snapshot;

  useEffect(() => {
    latestSnapshotRef.current = snapshot;
    return () => {
      latestSnapshotRef.current = null;
    };
  }, []);

  /**
   * 启动受保护的异步提交流程。
   * @param task 异步提交任务，接收 `isCurrent` 判定当前提交是否仍有效
   */
  const run = useCallback(
    async (task: (isCurrent: () => boolean) => Promise<void>): Promise<void> => {
      if (pendingRef.current) {
        return;
      }
      /** 发起提交这一刻捕获的表单快照。 */
      const submittedSnapshot = latestSnapshotRef.current;
      if (!submittedSnapshot) {
        return;
      }
      /** 判断组件未卸载且表单未被再次编辑。 */
      const isCurrent = (): boolean =>
        latestSnapshotRef.current !== null &&
        isShallowEqual(latestSnapshotRef.current, submittedSnapshot);

      pendingRef.current = true;
      setSubmitting(true);
      try {
        await task(isCurrent);
      } finally {
        pendingRef.current = false;
        if (latestSnapshotRef.current !== null) {
          setSubmitting(false);
        }
      }
    },
    [],
  );

  return { submitting, run };
}
