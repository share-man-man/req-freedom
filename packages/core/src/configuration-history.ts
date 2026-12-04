import {
  isPlainRecord,
  MAX_CONFIGURATION_HISTORY_BYTES,
  MAX_CONFIGURATION_HISTORY_ENTRIES,
  STORAGE_KEY_CONFIGURATION_HISTORY,
  type RuleGroup,
} from '@req-freedom/shared';

/** 一次可恢复的完整规则配置快照。 */
export interface ConfigurationSnapshot {
  /** 全局规则开关。 */
  enabled: boolean;
  /** 全部规则分组。 */
  groups: RuleGroup[];
}

/** 时间线中的单个配置节点。 */
interface ConfigurationHistoryEntry {
  /** 节点对应的完整配置。 */
  snapshot: ConfigurationSnapshot;
  /** 产生该节点的用户操作名称；初始节点没有操作名称。 */
  label: string | null;
  /** 节点创建时间。 */
  createdAt: string;
}

/** 线性配置历史：entries 保存时间线，cursor 指向当前生效节点。 */
export interface ConfigurationHistory {
  /** 按时间顺序排列的配置节点。 */
  entries: ConfigurationHistoryEntry[];
  /** 当前生效节点在 entries 中的下标。 */
  cursor: number;
}

/** 供界面渲染撤销 / 重做按钮的精简状态。 */
export interface ConfigurationHistoryStatus {
  /** 当前是否可以撤销。 */
  canUndo: boolean;
  /** 当前是否可以重做。 */
  canRedo: boolean;
  /** 撤销将回退的操作名称。 */
  undoLabel: string | null;
  /** 重做将恢复的操作名称。 */
  redoLabel: string | null;
}

/** 空历史对应的界面状态。 */
export const EMPTY_CONFIGURATION_HISTORY_STATUS: ConfigurationHistoryStatus = {
  canUndo: false,
  canRedo: false,
  undoLabel: null,
  redoLabel: null,
};

/**
 * 深拷贝配置快照，避免历史节点被后续状态修改污染。
 * @param snapshot 要复制的配置
 * @returns 与输入内容相同、引用隔离的配置
 */
export function cloneConfigurationSnapshot(
  snapshot: ConfigurationSnapshot,
): ConfigurationSnapshot {
  return structuredClone(snapshot);
}

/**
 * 判断两个配置快照内容是否一致。
 * @param left 左侧配置
 * @param right 右侧配置
 * @returns 内容是否一致
 */
function configurationSnapshotsEqual(
  left: ConfigurationSnapshot,
  right: ConfigurationSnapshot,
): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

/**
 * 从当前配置创建只有一个初始节点的历史。
 * @param snapshot 当前配置
 * @param createdAt 初始节点时间
 * @returns 新历史
 */
export function createConfigurationHistory(
  snapshot: ConfigurationSnapshot,
  createdAt = new Date().toISOString(),
): ConfigurationHistory {
  return {
    entries: [{ snapshot: cloneConfigurationSnapshot(snapshot), label: null, createdAt }],
    cursor: 0,
  };
}

/**
 * 将一次新配置提交追加到历史，并裁掉 cursor 之后已经失效的重做分支。
 * @param history 当前历史
 * @param snapshot 新配置
 * @param label 用户操作名称
 * @param createdAt 新节点时间
 * @returns 追加后的历史；配置未变化时原样返回
 */
export function appendConfigurationHistory(
  history: ConfigurationHistory,
  snapshot: ConfigurationSnapshot,
  label: string,
  createdAt = new Date().toISOString(),
): ConfigurationHistory {
  /** 当前生效的历史节点。 */
  const currentEntry = history.entries[history.cursor];
  if (currentEntry && configurationSnapshotsEqual(currentEntry.snapshot, snapshot)) {
    return history;
  }
  /** 撤销后再修改时只保留 cursor 及其之前的有效时间线。 */
  const retainedEntries = history.entries.slice(0, history.cursor + 1);
  /** 追加了新配置节点的完整时间线。 */
  const appendedEntries = [
    ...retainedEntries,
    { snapshot: cloneConfigurationSnapshot(snapshot), label, createdAt },
  ];
  /** 超出上限后丢弃最早节点，防止 session 存储无界增长。 */
  const boundedEntries = appendedEntries.slice(-MAX_CONFIGURATION_HISTORY_ENTRIES);
  return { entries: boundedEntries, cursor: boundedEntries.length - 1 };
}

/**
 * 把历史游标移动一步。
 * @param history 当前历史
 * @param direction -1 表示撤销，1 表示重做
 * @returns 移动后的历史；无法继续移动时返回 null
 */
export function moveConfigurationHistory(
  history: ConfigurationHistory,
  direction: -1 | 1,
): ConfigurationHistory | null {
  /** 移动后的目标游标。 */
  const nextCursor = history.cursor + direction;
  if (nextCursor < 0 || nextCursor >= history.entries.length) {
    return null;
  }
  return { ...history, cursor: nextCursor };
}

/**
 * 从历史计算界面按钮状态和操作名称。
 * @param history 当前历史
 * @returns 精简历史状态
 */
export function getConfigurationHistoryStatus(
  history: ConfigurationHistory,
): ConfigurationHistoryStatus {
  /** 当前节点；其 label 就是撤销当前变更时应展示的名称。 */
  const currentEntry = history.entries[history.cursor];
  /** 当前节点之后的节点；其 label 就是重做时应展示的名称。 */
  const nextEntry = history.entries[history.cursor + 1];
  return {
    canUndo: history.cursor > 0,
    canRedo: history.cursor < history.entries.length - 1,
    undoLabel: history.cursor > 0 ? (currentEntry?.label ?? null) : null,
    redoLabel: nextEntry?.label ?? null,
  };
}

/**
 * 估算历史写入 session storage 时占用的字节数。
 * @param history 待估算的历史
 * @returns 序列化后的字节数（含键名开销）
 */
function measureConfigurationHistoryBytes(history: ConfigurationHistory): number {
  return (
    new TextEncoder().encode(JSON.stringify(history)).length +
    STORAGE_KEY_CONFIGURATION_HISTORY.length
  );
}

/**
 * 按字节预算裁剪历史，防止大体积配置快照撑爆 session 配额。
 *
 * 每次丢弃离当前节点更远的一端：重做分支不短于撤销分支时先丢最新节点，否则丢最早节点，
 * 保证当前生效节点始终保留。
 * @param history 待裁剪的历史
 * @param maxBytes 允许占用的字节上限
 * @returns 预算内的历史；仅剩当前节点仍超预算时返回 null
 */
export function trimConfigurationHistoryToBudget(
  history: ConfigurationHistory,
  maxBytes: number = MAX_CONFIGURATION_HISTORY_BYTES,
): ConfigurationHistory | null {
  /** 逐步裁剪中的历史。 */
  let trimmed = history;
  while (measureConfigurationHistoryBytes(trimmed) > maxBytes) {
    if (trimmed.entries.length <= 1) {
      return null;
    }
    /** 当前节点之后可重做的节点数量。 */
    const redoCount = trimmed.entries.length - 1 - trimmed.cursor;
    /** 当前节点之前可撤销的节点数量。 */
    const undoCount = trimmed.cursor;
    trimmed =
      redoCount > 0 && redoCount >= undoCount
        ? { entries: trimmed.entries.slice(0, -1), cursor: trimmed.cursor }
        : { entries: trimmed.entries.slice(1), cursor: trimmed.cursor - 1 };
  }
  return trimmed;
}

/**
 * 只保留当前生效节点的历史，用于写入配额不足时的降级。
 * @param history 当前历史
 * @returns 单节点历史
 */
export function keepCurrentEntryOnly(history: ConfigurationHistory): ConfigurationHistory {
  /** 当前生效节点；游标越界时回落首节点。 */
  const currentEntry = history.entries[history.cursor] ?? history.entries[0];
  return currentEntry ? { entries: [currentEntry], cursor: 0 } : { entries: [], cursor: 0 };
}

/**
 * 校验未知值是否符合线性配置历史的基本结构。
 * @param value storage 原始值
 * @returns 是否为可使用的配置历史
 */
export function isConfigurationHistory(value: unknown): value is ConfigurationHistory {
  if (!isPlainRecord(value)) {
    return false;
  }
  if (!Array.isArray(value.entries) || typeof value.cursor !== 'number') {
    return false;
  }
  return (
    Number.isInteger(value.cursor) &&
    value.cursor >= 0 &&
    value.cursor < value.entries.length
  );
}

/**
 * 让历史当前节点与当前生效配置对齐；检测到外部未登记写入时以当前配置重开时间线。
 * @param history 已读取的历史
 * @param current 当前生效配置
 * @returns 可继续提交的对齐历史
 */
export function alignConfigurationHistory(
  history: ConfigurationHistory | null,
  current: ConfigurationSnapshot,
): ConfigurationHistory {
  /** 历史游标指向的节点。 */
  const currentEntry = history?.entries[history.cursor];
  return currentEntry && configurationSnapshotsEqual(currentEntry.snapshot, current)
    ? history
    : createConfigurationHistory(current);
}
