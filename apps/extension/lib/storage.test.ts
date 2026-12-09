import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RuleGroup, RuleHitSummary } from '@req-freedom/shared';
import {
  DnrRuleActionType,
  HttpMethod,
  LEGACY_MODIFY_REQUEST_BODY_ACTION_TYPE,
  MatchType,
  RequestBodyMode,
  RequestBodySourceMode,
  RuleActionType,
  RuleExecutionChannel,
  RuleHitOutcome,
  STORAGE_KEY_GROUPS,
  STORAGE_KEY_PENDING_RULE_HIGHLIGHT,
  STORAGE_KEY_RULE_HITS,
  isDnrRule,
  isPagePatchRule,
  isRequestPagePatchRule,
} from '@req-freedom/shared';

/** 由 mock 与用例共享的 storage 假实现状态。 */
const storage = vi.hoisted(() => ({
  /** 已注册的变更监听器。 */
  listeners: [] as ((changes: Record<string, { newValue?: unknown }>, area: string) => void)[],
  /** 被移除的 session storage 键。 */
  removedKeys: [] as string[],
  /** local storage 内存快照。 */
  localData: {} as Record<string, unknown>,
  /** local storage set 调用记录。 */
  localWrites: [] as Record<string, unknown>[],
}));

vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: {
        get: async (key: string): Promise<Record<string, unknown>> => ({
          [key]: storage.localData[key],
        }),
        set: async (items: Record<string, unknown>): Promise<void> => {
          Object.assign(storage.localData, items);
          storage.localWrites.push(items);
        },
      },
      session: {
        remove: async (key: string): Promise<void> => {
          storage.removedKeys.push(key);
        },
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
          /** 待注销监听器在注册表中的位置。 */
          const index = storage.listeners.indexOf(listener);
          if (index >= 0) {
            storage.listeners.splice(index, 1);
          }
        },
      },
    },
  },
}));
import {
  getGroups,
  watchGroups,
  watchPendingRuleHighlight,
  watchStorageKey,
  watchTabHitSummary,
} from './storage';

/**
 * 模拟一次 storage 变更派发。
 * @param changes 变更内容
 * @param area 发生变更的存储区
 */
function emit(changes: Record<string, { newValue?: unknown }>, area = 'session'): void {
  for (const listener of [...storage.listeners]) {
    listener(changes, area);
  }
}

/**
 * 构造某个标签页的镜像变更。
 * @param tabId 标签页 ID
 * @param newValue 变更后的镜像值；省略表示镜像键被删除
 * @returns storage 变更内容
 */
function mirrorChange(tabId: number, newValue?: unknown): Record<string, { newValue?: unknown }> {
  return { [`${STORAGE_KEY_RULE_HITS}:${tabId}`]: { newValue } };
}

/** 一条可用于构造镜像日志的命中。 */
const HIT = {
  ruleId: 'a',
  action: DnrRuleActionType.Block,
  url: 'https://x/api',
  method: 'GET',
  at: 1,
  outcome: RuleHitOutcome.Applied,
};

beforeEach(() => {
  storage.listeners.length = 0;
  storage.removedKeys.length = 0;
  storage.localData = {};
  storage.localWrites.length = 0;
});

describe('getGroups 与 watchGroups 历史动作迁移', () => {
  it('读取与订阅时自动将 modify-request-body 迁移为 modify-request 并回写 local storage', async () => {
    /** 模拟旧版本持久化在 local storage 中的分组数据。 */
    const legacyGroups = [{
      id: 'g1',
      name: '默认分组',
      enabled: true,
      updatedAt: '2026-08-01T00:00:00.000Z',
      rules: [{
        id: 'r1',
        name: '旧规则',
        enabled: true,
        channel: RuleExecutionChannel.PagePatch,
        methods: [HttpMethod.Post],
        matchType: MatchType.Contains,
        pattern: '/api',
        actions: [{
          type: LEGACY_MODIFY_REQUEST_BODY_ACTION_TYPE,
          sourceMode: RequestBodySourceMode.Static,
          mode: RequestBodyMode.Replace,
          content: '{"ok":true}',
        }],
      }],
    }];
    storage.localData[STORAGE_KEY_GROUPS] = legacyGroups;

    /** 读取并自动迁移后的分组。 */
    const migrated = await getGroups();
    /** 迁移后的首条页面补丁规则。 */
    const firstMigratedRule = migrated[0]?.rules[0];
    expect(
      firstMigratedRule && isPagePatchRule(firstMigratedRule) && isRequestPagePatchRule(firstMigratedRule),
    ).toBe(true);
    if (!firstMigratedRule || !isPagePatchRule(firstMigratedRule) || !isRequestPagePatchRule(firstMigratedRule)) {
      throw new Error('Expected RequestPagePatchRule');
    }
    expect(firstMigratedRule.pagePatch.actions[0]).toEqual({
      type: RuleActionType.ModifyRequest,
      body: {
        sourceMode: RequestBodySourceMode.Static,
        mode: RequestBodyMode.Replace,
        content: '{"ok":true}',
      },
    });
    expect(storage.localWrites).toHaveLength(1);

    /** 通过 watchGroups 收到旧结构时也同步归一化为最新协议。 */
    const watched: RuleGroup[][] = [];
    watchGroups((groups) => watched.push(groups));
    emit({ [STORAGE_KEY_GROUPS]: { newValue: legacyGroups } }, 'local');
    /** 订阅回调收到的首条规则。 */
    const firstWatchedRule = watched[0]?.[0]?.rules[0];
    expect(
      firstWatchedRule && isPagePatchRule(firstWatchedRule) && isRequestPagePatchRule(firstWatchedRule),
    ).toBe(true);
    if (firstWatchedRule && isPagePatchRule(firstWatchedRule) && isRequestPagePatchRule(firstWatchedRule)) {
      expect(firstWatchedRule.pagePatch.actions[0]).toEqual(firstMigratedRule.pagePatch.actions[0]);
    }
  });

  it('读取旧版 v4 DNR 规则时自动迁移为 v5 原生结构且再次读取幂等', async () => {
    /** 模拟旧版 v4 DNR 规则存储数据。 */
    const legacyDnrGroups = [{
      id: 'g-dnr',
      name: '网络层分组',
      enabled: true,
      updatedAt: '2026-08-01T00:00:00.000Z',
      rules: [{
        id: 'r-dnr',
        name: '旧拦截',
        enabled: true,
        channel: RuleExecutionChannel.Dnr,
        methods: [HttpMethod.Get],
        matchType: MatchType.Contains,
        pattern: '/ads',
        actions: [{ type: 'block' }],
      }],
    }];
    storage.localData[STORAGE_KEY_GROUPS] = legacyDnrGroups;

    /** 首次读取并回写迁移结果。 */
    const migrated = await getGroups();
    /** 迁移后的首条 DNR 规则。 */
    const migratedRule = migrated[0]?.rules[0];
    expect(migratedRule && isDnrRule(migratedRule)).toBe(true);
    if (migratedRule && isDnrRule(migratedRule)) {
      expect(migratedRule.dnr.action).toEqual({ type: DnrRuleActionType.Block });
      expect(migratedRule.dnr.condition.urlFilter).toBe('/ads');
    }
    expect(storage.localWrites).toHaveLength(1);

    // 再次读取应保持幂等，不重复写回 storage
    await getGroups();
    expect(storage.localWrites).toHaveLength(1);
  });
});

describe('watchPendingRuleHighlight', () => {
  it('收到合法请求后定位并消费一次性状态', () => {
    /** 收到的规则 ID。 */
    const received: string[] = [];
    watchPendingRuleHighlight((ruleId) => received.push(ruleId));

    emit({
      [STORAGE_KEY_PENDING_RULE_HIGHLIGHT]: {
        newValue: { ruleId: 'rule-a', requestId: 'request-a' },
      },
    });

    expect(received).toEqual(['rule-a']);
    expect(storage.removedKeys).toEqual([STORAGE_KEY_PENDING_RULE_HIGHLIGHT]);
  });

  it('忽略删除事件、格式错误的请求与其他存储区', () => {
    /** 收到的规则 ID。 */
    const received: string[] = [];
    watchPendingRuleHighlight((ruleId) => received.push(ruleId));

    emit({ [STORAGE_KEY_PENDING_RULE_HIGHLIGHT]: {} });
    emit({
      [STORAGE_KEY_PENDING_RULE_HIGHLIGHT]: { newValue: { ruleId: 'rule-a' } },
    });
    emit(
      {
        [STORAGE_KEY_PENDING_RULE_HIGHLIGHT]: {
          newValue: { ruleId: 'rule-a', requestId: 'request-a' },
        },
      },
      'local',
    );

    expect(received).toEqual([]);
    expect(storage.removedKeys).toEqual([]);
  });
});

describe('watchTabHitSummary', () => {
  /** 每次订阅收到的摘要。 */
  let received: RuleHitSummary[];

  beforeEach(() => {
    received = [];
  });

  it('镜像更新时投影成摘要', () => {
    watchTabHitSummary(7, (summary) => received.push(summary));

    emit(mirrorChange(7, { hits: [HIT, { ...HIT, ruleId: 'b' }], truncated: true }));

    expect(received).toEqual([{ ruleIds: ['a', 'b'], skippedRuleIds: {}, truncated: true }]);
  });

  it('镜像键被删除时给出空摘要', () => {
    // 命中日志被清空或标签页关闭时，background 删除镜像键而不是写入空日志。
    watchTabHitSummary(7, (summary) => received.push(summary));

    emit(mirrorChange(7));

    expect(received).toEqual([{ ruleIds: [], skippedRuleIds: {}, truncated: false }]);
  });

  it('忽略其他标签页与其他存储区的变更', () => {
    watchTabHitSummary(7, (summary) => received.push(summary));

    emit(mirrorChange(8, { hits: [HIT], truncated: false }));
    emit(mirrorChange(7, { hits: [HIT], truncated: false }), 'local');

    expect(received).toEqual([]);
  });

  it('取消订阅后不再回调', () => {
    /** 取消订阅的函数。 */
    const unwatch = watchTabHitSummary(7, (summary) => received.push(summary));

    unwatch();
    emit(mirrorChange(7, { hits: [HIT], truncated: false }));

    expect(received).toEqual([]);
  });
});

describe('watchStorageKey', () => {
  it('仅响应匹配区域与目标键的变更，并在取消订阅后停止回调', () => {
    /** 收到的键新值序列。 */
    const received: unknown[] = [];
    /** 取消订阅函数。 */
    const unwatch = watchStorageKey('local', 'target-key', (value) => received.push(value));

    emit({ 'other-key': { newValue: 'ignored' } }, 'local');
    emit({ 'target-key': { newValue: 'wrong-area' } }, 'session');
    emit({ 'target-key': { newValue: 'first' } }, 'local');
    emit({ 'target-key': {} }, 'local');

    unwatch();
    emit({ 'target-key': { newValue: 'after-unwatch' } }, 'local');

    expect(received).toEqual(['first', undefined]);
  });
});
