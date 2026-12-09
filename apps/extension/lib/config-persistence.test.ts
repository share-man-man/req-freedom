import { describe, expect, it } from 'vitest';
import type { RuleGroup } from '@req-freedom/shared';
import { DnrRuleActionType, RuleExecutionChannel } from '@req-freedom/shared';
import {
  stampGroupsUpdatedAt,
  toggleGroupInList,
  toggleRuleInList,
} from './config-persistence';

/**
 * 构造测试用规则分组列表。
 * @returns 含两个分组的示例数据
 */
function createSampleGroups(): RuleGroup[] {
  return [
    {
      id: 'g-1',
      name: 'Group 1',
      enabled: true,
      updatedAt: '2026-01-01T00:00:00.000Z',
      rules: [
        {
          id: 'r-1',
          name: 'Rule 1',
          enabled: true,
          channel: RuleExecutionChannel.Dnr,
          dnr: {
            id: 1000,
            action: { type: DnrRuleActionType.Block },
            condition: { urlFilter: 'api.example.com' },
          },
        },
      ],
    },
    {
      id: 'g-2',
      name: 'Group 2',
      enabled: false,
      updatedAt: '2026-01-01T00:00:00.000Z',
      rules: [
        {
          id: 'r-2',
          name: 'Rule 2',
          enabled: false,
          channel: RuleExecutionChannel.Dnr,
          dnr: {
            id: 1001,
            action: { type: DnrRuleActionType.Block },
            condition: { urlFilter: 'cdn.example.com' },
          },
        },
      ],
    },
  ];
}

describe('config-persistence 纯函数', () => {
  it('stampGroupsUpdatedAt 仅更新指定分组的 updatedAt 且不修改原数组', () => {
    /** 初始分组列表。 */
    const groups = createSampleGroups();
    /** 目标时间戳。 */
    const timestamp = '2026-12-04T10:00:00.000Z';
    /** 写入时间戳后的分组列表。 */
    const stamped = stampGroupsUpdatedAt(groups, ['g-2'], timestamp);

    expect(stamped[0]).toBe(groups[0]);
    expect(stamped[0]?.updatedAt).toBe('2026-01-01T00:00:00.000Z');
    expect(stamped[1]?.updatedAt).toBe(timestamp);
    expect(groups[1]?.updatedAt).toBe('2026-01-01T00:00:00.000Z');

    /** 空 ID 列表保持原分组引用不变。 */
    const untouched = stampGroupsUpdatedAt(groups, [], timestamp);
    expect(untouched).toEqual(groups);
    expect(untouched[0]).toBe(groups[0]);
  });

  it('toggleGroupInList 翻转目标分组启用态并返回切换前状态', () => {
    /** 初始分组列表。 */
    const groups = createSampleGroups();
    /** 停用 g-1 的结果。 */
    const disabled = toggleGroupInList(groups, 'g-1');
    expect(disabled.previousEnabled).toBe(true);
    expect(disabled.nextGroups[0]?.enabled).toBe(false);
    expect(disabled.nextGroups[1]).toBe(groups[1]);

    /** 不存在的分组返回 undefined 且不改变任何项。 */
    const missing = toggleGroupInList(groups, 'g-missing');
    expect(missing.previousEnabled).toBeUndefined();
    expect(missing.nextGroups).toEqual(groups);
  });

  it('toggleRuleInList 翻转目标规则启用态并返回所属分组 ID', () => {
    /** 初始分组列表。 */
    const groups = createSampleGroups();
    /** 启用 r-2 的结果。 */
    const toggled = toggleRuleInList(groups, 'r-2');
    expect(toggled.ownerGroupId).toBe('g-2');
    expect(toggled.nextGroups[0]).toBe(groups[0]);
    expect(toggled.nextGroups[1]?.rules[0]?.enabled).toBe(true);
    expect(groups[1]?.rules[0]?.enabled).toBe(false);

    /** 不存在的规则返回 undefined。 */
    const missing = toggleRuleInList(groups, 'r-missing');
    expect(missing.ownerGroupId).toBeUndefined();
    expect(missing.nextGroups).toEqual(groups);
  });
});
