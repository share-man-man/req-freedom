import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  STORAGE_KEY_ENABLED,
  STORAGE_KEY_GROUPS,
  STORAGE_KEY_THEME,
  ThemeMode,
} from '@req-freedom/shared';

/** 由 mock 与用例共享的 storage 假实现状态。 */
const storage = vi.hoisted(() => ({
  /** 已注册的变更监听器。 */
  listeners: [] as ((changes: Record<string, { newValue?: unknown }>, area: string) => void)[],
}));

vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: {
        get: async (): Promise<Record<string, unknown>> => ({}),
        set: async (): Promise<void> => undefined,
      },
      onChanged: {
        addListener: (
          listener: (changes: Record<string, { newValue?: unknown }>, area: string) => void,
        ): void => {
          storage.listeners.push(listener);
        },
        removeListener: (
          listener: (changes: Record<string, { newValue?: unknown }>, area: string) => void,
        ): void => {
          /** 待移除监听器所在位置。 */
          const index = storage.listeners.indexOf(listener);
          if (index >= 0) {
            storage.listeners.splice(index, 1);
          }
        },
      },
    },
  },
}));

import { getThemeMode, initThemeFromStoredValue } from './theme';

/**
 * 模拟一次 storage.onChanged 事件派发。
 * @param changes 变更条目
 * @param area 变更所属存储区域
 */
function emit(changes: Record<string, { newValue?: unknown }>, area = 'local'): void {
  for (const listener of [...storage.listeners]) {
    listener(changes, area);
  }
}

/**
 * 创建供节点测试环境使用的极简 document 替身。
 * @returns 带有 classList.toggle / contains 能力的最小文档对象
 */
function createMockDocument() {
  /** 根节点当前挂载的类名集合。 */
  const classes = new Set<string>();
  return {
    documentElement: {
      classList: {
        toggle(token: string, force?: boolean): boolean {
          /** 计算后的目标挂载态。 */
          const next = force ?? !classes.has(token);
          if (next) {
            classes.add(token);
          } else {
            classes.delete(token);
          }
          return next;
        },
        contains(token: string): boolean {
          return classes.has(token);
        },
      },
    },
  };
}

/** 测试开始前的原始全局 document 引用。 */
const originalDocument = globalThis.document;

beforeEach(() => {
  storage.listeners.length = 0;
  vi.stubGlobal('document', createMockDocument());
});

afterEach(() => {
  vi.stubGlobal('document', originalDocument);
});

describe('initThemeFromStoredValue', () => {
  it('其他 local 键变更时保持当前显式主题不被重置', () => {
    initThemeFromStoredValue(ThemeMode.Dark);
    expect(getThemeMode()).toBe(ThemeMode.Dark);

    // 保存规则分组或切换全局开关不应影响已选主题
    emit({ [STORAGE_KEY_GROUPS]: { newValue: [] } }, 'local');
    emit({ [STORAGE_KEY_ENABLED]: { newValue: false } }, 'local');
    expect(getThemeMode()).toBe(ThemeMode.Dark);
  });

  it('仅在主题键自身变化时同步主题，键被删除时回落系统主题', () => {
    initThemeFromStoredValue(ThemeMode.Dark);

    emit({ [STORAGE_KEY_THEME]: { newValue: ThemeMode.Light } }, 'session');
    expect(getThemeMode()).toBe(ThemeMode.Dark);

    emit({ [STORAGE_KEY_THEME]: { newValue: ThemeMode.Light } }, 'local');
    expect(getThemeMode()).toBe(ThemeMode.Light);

    emit({ [STORAGE_KEY_THEME]: {} }, 'local');
    expect(getThemeMode()).toBe(ThemeMode.System);
  });
});
