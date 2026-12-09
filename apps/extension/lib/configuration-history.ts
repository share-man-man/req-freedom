import { browser } from 'wxt/browser';
import {
  CONFIGURATION_HISTORY_LOCK_NAME,
  STORAGE_KEY_CONFIGURATION_HISTORY,
} from '@req-freedom/shared';
import {
  alignConfigurationHistory,
  appendConfigurationHistory,
  cloneConfigurationSnapshot,
  EMPTY_CONFIGURATION_HISTORY_STATUS,
  getConfigurationHistoryStatus,
  isConfigurationHistory,
  keepCurrentEntryOnly,
  migrateRuleGroups,
  moveConfigurationHistory,
  trimConfigurationHistoryToBudget,
  type ConfigurationHistory,
  type ConfigurationHistoryStatus,
  type ConfigurationSnapshot,
} from '@req-freedom/core';
import { getEnabled, getGroups, saveConfiguration, watchStorageKey } from './storage';

/**
 * 通过浏览器 Web Locks 串行执行跨扩展页面的历史读改写事务。
 * @param operation 要在独占锁内执行的异步操作
 * @returns 操作结果
 */
function runConfigurationHistoryTransaction<Result>(
  operation: () => Promise<Result>,
): Promise<Result> {
  return navigator.locks
    .request(CONFIGURATION_HISTORY_LOCK_NAME, operation)
    .then((result) => result);
}

/**
 * 读取 session 中的配置历史，并对全部历史节点执行幂等迁移，防止撤销恢复出旧版规则结构。
 * @returns 合法且已迁移的历史；尚未初始化或内容损坏时返回 null
 */
async function getConfigurationHistory(): Promise<ConfigurationHistory | null> {
  /** storage 查询结果。 */
  const result = await browser.storage.session.get(STORAGE_KEY_CONFIGURATION_HISTORY);
  /** storage 中保存的未知历史值。 */
  const storedHistory = result[STORAGE_KEY_CONFIGURATION_HISTORY];
  if (!isConfigurationHistory(storedHistory)) {
    return null;
  }
  /** 是否有任意历史节点触发了旧协议迁移。 */
  let anyMigrated = false;
  /** 逐节点幂等迁移后的时间线条目。 */
  const entries = storedHistory.entries.map((entry) => {
    /** 当前节点分组列表的幂等迁移结果。 */
    const migrated = migrateRuleGroups(entry.snapshot.groups);
    if (!migrated.migrated) {
      return entry;
    }
    anyMigrated = true;
    return {
      ...entry,
      snapshot: {
        ...entry.snapshot,
        groups: migrated.groups,
      },
    };
  });
  return anyMigrated ? { ...storedHistory, entries } : storedHistory;
}

/**
 * 丢弃 session 中的配置历史，等价于本次会话暂时不提供撤销 / 重做。
 */
async function clearConfigurationHistory(): Promise<void> {
  try {
    await browser.storage.session.remove(STORAGE_KEY_CONFIGURATION_HISTORY);
  } catch {
    // session 已不可写时无需处理：历史本就是尽力而为的会话级能力。
  }
}

/**
 * 尽力保存配置历史：先按字节预算裁剪，写入仍失败时逐级降级。
 *
 * session 配额由命中日志等数据共享，无法在本地精确预测，因此必须捕获写入异常，
 * 否则配额超限会以未处理的 Promise 异常暴露给用户。
 * @param history 要写入 session 的历史
 * @returns 实际写入的历史；完全无法保存时返回 null
 */
async function saveConfigurationHistory(
  history: ConfigurationHistory,
): Promise<ConfigurationHistory | null> {
  /** 裁剪到字节预算内的历史。 */
  const bounded = trimConfigurationHistoryToBudget(history);
  if (bounded) {
    try {
      await browser.storage.session.set({ [STORAGE_KEY_CONFIGURATION_HISTORY]: bounded });
      return bounded;
    } catch {
      // 预算内仍写入失败说明其他会话数据占满配额，继续降级。
    }
    if (bounded.entries.length > 1) {
      /** 只保留当前节点的最小历史。 */
      const currentOnly = keepCurrentEntryOnly(bounded);
      try {
        await browser.storage.session.set({
          [STORAGE_KEY_CONFIGURATION_HISTORY]: currentOnly,
        });
        return currentOnly;
      } catch {
        // 单节点也放不下，只能彻底放弃本次历史。
      }
    }
  }
  await clearConfigurationHistory();
  return null;
}

/**
 * 读取当前真正生效的完整配置。
 * @returns local storage 中的配置快照
 */
async function getCurrentConfiguration(): Promise<ConfigurationSnapshot> {
  /** 并行读取的全局开关和规则分组。 */
  const [enabled, groups] = await Promise.all([getEnabled(), getGroups()]);
  return { enabled, groups };
}

/**
 * 用 local storage 当前配置初始化或校正 session 历史。
 * @returns 初始化后的界面历史状态
 */
export async function initializeConfigurationHistory(): Promise<ConfigurationHistoryStatus> {
  return runConfigurationHistoryTransaction(async () => {
    /** 当前生效配置。 */
    const current = await getCurrentConfiguration();
    /** 与当前配置对齐后的历史。 */
    const history = alignConfigurationHistory(await getConfigurationHistory(), current);
    /** 实际写入 session 的历史。 */
    const storedHistory = await saveConfigurationHistory(history);
    return storedHistory
      ? getConfigurationHistoryStatus(storedHistory)
      : EMPTY_CONFIGURATION_HISTORY_STATUS;
  });
}

/**
 * 提交一份新配置，同时把它追加到 session 历史。
 * @param snapshot 要生效的新配置
 * @param label 用户操作名称
 * @returns 提交后的界面历史状态
 */
export async function commitConfiguration(
  snapshot: ConfigurationSnapshot,
  label: string,
): Promise<ConfigurationHistoryStatus> {
  return runConfigurationHistoryTransaction(async () => {
    /** 提交前 local storage 中真正生效的配置。 */
    const current = await getCurrentConfiguration();
    /** 与实际配置对齐的提交前历史。 */
    const previousHistory = alignConfigurationHistory(await getConfigurationHistory(), current);
    /** 追加新配置后的历史。 */
    const nextHistory = appendConfigurationHistory(previousHistory, snapshot, label);
    if (nextHistory === previousHistory) {
      return getConfigurationHistoryStatus(previousHistory);
    }
    // 先落盘真实配置：历史只是会话级辅助能力，写历史失败不应连带丢掉用户这次修改。
    await saveConfiguration(snapshot.groups, snapshot.enabled);
    /** 实际写入 session 的历史。 */
    const storedHistory = await saveConfigurationHistory(nextHistory);
    return storedHistory
      ? getConfigurationHistoryStatus(storedHistory)
      : EMPTY_CONFIGURATION_HISTORY_STATUS;
  });
}

/**
 * 沿历史时间线移动并使目标快照生效。
 * @param direction -1 表示撤销，1 表示重做
 * @returns 已恢复的配置及最新按钮状态；无法移动时返回 null
 */
async function restoreConfigurationHistory(
  direction: -1 | 1,
): Promise<{ snapshot: ConfigurationSnapshot; status: ConfigurationHistoryStatus } | null> {
  return runConfigurationHistoryTransaction(async () => {
    /** local storage 当前配置。 */
    const current = await getCurrentConfiguration();
    /** 与实际配置对齐后的当前历史。 */
    const previousHistory = alignConfigurationHistory(await getConfigurationHistory(), current);
    /** 游标移动后的历史。 */
    const nextHistory = moveConfigurationHistory(previousHistory, direction);
    if (!nextHistory) {
      return null;
    }
    /** 新游标指向的历史条目。 */
    const targetEntry = nextHistory.entries[nextHistory.cursor];
    if (!targetEntry) {
      return null;
    }
    /** 新游标指向的目标配置。 */
    const snapshot = cloneConfigurationSnapshot(targetEntry.snapshot);
    // 与提交同理：配置先生效，历史写入失败时最多退化为不可继续撤销 / 重做。
    await saveConfiguration(snapshot.groups, snapshot.enabled);
    /** 实际写入 session 的历史。 */
    const storedHistory = await saveConfigurationHistory(nextHistory);
    return {
      snapshot,
      status: storedHistory
        ? getConfigurationHistoryStatus(storedHistory)
        : EMPTY_CONFIGURATION_HISTORY_STATUS,
    };
  });
}

/**
 * 撤销最近一次配置修改。
 * @returns 已恢复的配置和状态；没有可撤销内容时返回 null
 */
export async function undoConfiguration() {
  return restoreConfigurationHistory(-1);
}

/**
 * 重做最近一次被撤销的配置修改。
 * @returns 已恢复的配置和状态；没有可重做内容时返回 null
 */
export async function redoConfiguration() {
  return restoreConfigurationHistory(1);
}

/**
 * 订阅跨扩展页面的配置历史变化。
 * @param onChange 历史状态变化回调
 * @returns 取消订阅函数
 */
export function watchConfigurationHistory(
  onChange: (status: ConfigurationHistoryStatus) => void,
): () => void {
  return watchStorageKey('session', STORAGE_KEY_CONFIGURATION_HISTORY, (history) => {
    onChange(
      isConfigurationHistory(history)
        ? getConfigurationHistoryStatus(history)
        : EMPTY_CONFIGURATION_HISTORY_STATUS,
    );
  });
}
