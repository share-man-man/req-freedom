import { describe, expect, it } from 'vitest';
import type { DnrNativeRule, DnrRule } from '@req-freedom/shared';
import {
  DnrRuleActionType,
  DnrRuleTarget,
  DnrRuleWarningCode,
  HeaderOperation,
  RuleExecutionChannel,
} from '@req-freedom/shared';
import { compileChromeDnrRuleSets, toChromeDnrRule } from './dnr';

/**
 * 构造一条 v5 原生 DNR 测试规则。
 * @param id 业务规则 ID
 * @param dnr 原生 DNR 规则配置
 * @returns 字段完整的 `DnrRule`
 */
function createDnrRule(id: string, dnr: DnrNativeRule): DnrRule {
  return {
    id,
    name: id,
    enabled: true,
    channel: RuleExecutionChannel.Dnr,
    dnr,
  };
}

describe('toChromeDnrRule', () => {
  it('1:1 透传原生规则，保留 excludedResourceTypes 空数组、transform 空串与字面量占位符', () => {
    /** 含敏感边界字段的原生 DNR 规则。 */
    const nativeRule: DnrNativeRule = {
      id: 1000,
      priority: 5,
      action: {
        type: DnrRuleActionType.Redirect,
        redirect: {
          transform: {
            port: '',
            path: '',
            query: '',
            fragment: '',
            username: '',
            password: '',
          },
        },
      },
      condition: {
        urlFilter: '||example.com/{{timestamp}}',
        excludedResourceTypes: [],
      },
    };

    /** 适配后的 Chrome DNR 规则对象。 */
    const chromeRule = toChromeDnrRule(nativeRule);

    expect(chromeRule).toBe(nativeRule);
    expect(chromeRule.condition.excludedResourceTypes).toEqual([]);
    expect(chromeRule.condition.urlFilter).toBe('||example.com/{{timestamp}}');
    expect(chromeRule.action.redirect?.transform).toEqual({
      port: '',
      path: '',
      query: '',
      fragment: '',
      username: '',
      password: '',
    });
  });
});

describe('compileChromeDnrRuleSets', () => {
  it('按 tabIds / excludedTabIds 分流 dynamic 与 session，保留 tabId=-1 且空 excludedTabIds 留在 dynamic', () => {
    /** 纯动态规则。 */
    const dynamicRule = createDnrRule('dyn', {
      id: 1000,
      action: { type: DnrRuleActionType.Block },
      condition: { urlFilter: '/ads' },
    });
    /** 携带 tabId=-1（非标签页请求）的会话规则。 */
    const backgroundSessionRule = createDnrRule('sess-bg', {
      id: 1001,
      action: {
        type: DnrRuleActionType.ModifyHeaders,
        requestHeaders: [
          { header: 'X-Token', operation: HeaderOperation.Set, value: '{{uuid}}' },
        ],
      },
      condition: { urlFilter: '/api', tabIds: [-1, 12] },
    });
    /** 携带空 excludedTabIds 的规则（等价于不排除任何标签，应留在 dynamic）。 */
    const emptyExcludedTabRule = createDnrRule('dyn-empty-excluded', {
      id: 1002,
      action: { type: DnrRuleActionType.UpgradeScheme },
      condition: { urlFilter: '|http://', excludedTabIds: [], excludedResourceTypes: [] },
    });

    /** 批量编译后的分流结果。 */
    const compiled = compileChromeDnrRuleSets([
      dynamicRule,
      backgroundSessionRule,
      emptyExcludedTabRule,
    ]);

    expect(compiled.dynamic.map((entry) => [entry.ruleId, entry.target, entry.dnrRule.id])).toEqual([
      ['dyn', DnrRuleTarget.Dynamic, 1000],
      ['dyn-empty-excluded', DnrRuleTarget.Dynamic, 1002],
    ]);
    expect(compiled.dynamic[1]?.dnrRule.condition.excludedTabIds).toBeUndefined();
    expect(compiled.dynamic[1]?.dnrRule.condition.excludedResourceTypes).toEqual([]);

    expect(compiled.session.map((entry) => [entry.ruleId, entry.target, entry.dnrRule.id])).toEqual([
      ['sess-bg', DnrRuleTarget.Session, 1001],
    ]);
    expect(compiled.session[0]?.dnrRule.condition.tabIds).toEqual([-1, 12]);
    /** 会话规则编译后的动作对象。 */
    const sessionAction = compiled.session[0]?.dnrRule.action;
    expect(sessionAction?.type).toBe(DnrRuleActionType.ModifyHeaders);
    if (sessionAction?.type === DnrRuleActionType.ModifyHeaders) {
      // 确认不对 Header 值做动态变量替换
      expect(sessionAction.requestHeaders?.[0]?.value).toBe('{{uuid}}');
    }
    expect(compiled.conflicts).toEqual([]);
    expect(compiled.crossTargetWarnings).toEqual([]);
  });

  it('同规则集重号隔离后续规则进 conflicts，跨规则集重号记录 crossTargetWarnings', () => {
    /** 首个占用 dynamic #1000 的规则。 */
    const dynFirst = createDnrRule('dyn-1', {
      id: 1000,
      action: { type: DnrRuleActionType.Block },
      condition: { urlFilter: '/a' },
    });
    /** 同在 dynamic 撞号 #1000 的规则。 */
    const dynDup = createDnrRule('dyn-2', {
      id: 1000,
      action: { type: DnrRuleActionType.Allow },
      condition: { urlFilter: '/b' },
    });
    /** 在 session 使用相同 #1000 的规则（Chrome 允许，仅警告）。 */
    const sessSameId = createDnrRule('sess-1', {
      id: 1000,
      action: { type: DnrRuleActionType.Block },
      condition: { urlFilter: '/c', tabIds: [7] },
    });

    /** 批量编译后的冲突与警告结果。 */
    const compiled = compileChromeDnrRuleSets([dynFirst, dynDup, sessSameId]);

    expect(compiled.dynamic.map((entry) => entry.ruleId)).toEqual(['dyn-1']);
    expect(compiled.session.map((entry) => entry.ruleId)).toEqual(['sess-1']);
    expect(compiled.conflicts).toEqual([
      {
        dnrId: 1000,
        target: DnrRuleTarget.Dynamic,
        ruleIds: ['dyn-1', 'dyn-2'],
        duplicateRuleIds: ['dyn-2'],
      },
    ]);
    expect(compiled.crossTargetWarnings).toHaveLength(1);
    expect(compiled.crossTargetWarnings[0]?.code).toBe(DnrRuleWarningCode.CrossTargetDuplicateId);
  });
});
