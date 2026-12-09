import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DnrNativeRule, DnrRule } from '@req-freedom/shared';
import {
  DNR_DEFAULT_PRIORITY,
  DnrRegistrationIssueCode,
  DnrRuleActionType,
  DnrRuleTarget,
  HeaderOperation,
  RuleExecutionChannel,
} from '@req-freedom/shared';
import type { CompiledDnrEntry } from '@req-freedom/core';
import { compileChromeDnrRuleSets, type ChromeDnrRule } from './dnr';
import {
  areChromeDnrRulesEqual,
  buildConflictIssues,
  buildRuleSetSyncFailureIssues,
  classifyDnrRegistrationError,
  commitDnr,
  mergeCommitResults,
  type DnrUpdateArg,
} from './dnr-commit';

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

/**
 * 将单条原生 DNR 规则包装为 `CompiledDnrEntry`。
 * @param ruleId 业务规则 ID
 * @param dnr 原生 DNR 规则配置
 * @param target 目标规则集，默认 `Dynamic`
 * @returns 编译条目
 */
function createEntry(
  ruleId: string,
  dnr: DnrNativeRule,
  target: DnrRuleTarget = DnrRuleTarget.Dynamic,
): CompiledDnrEntry {
  return {
    ruleId,
    ruleName: ruleId,
    actionType: dnr.action.type,
    target,
    dnrRule: dnr,
  };
}

/** 当前已注册在浏览器中的模拟规则。 */
let existingRules: ChromeDnrRule[] = [];

/** 记录每次 update 调用的入参，用于断言 diff 跳过与降级行为。 */
let updateCalls: DnrUpdateArg[] = [];

/** 提交时应当拒绝的 DNR 规则 ID 与报错文本。 */
let rejectByDnrId = new Map<number, string>();

/**
 * 模拟 Chrome `updateDynamicRules` / `updateSessionRules`：整批提交只要有一条非法即整批拒绝。
 * @param arg 提交入参
 */
async function mockUpdate(arg: DnrUpdateArg): Promise<void> {
  updateCalls.push(arg);
  for (const dnrRule of arg.addRules ?? []) {
    /** 该 DNR 规则预设的拒绝原因。 */
    const message = rejectByDnrId.get(dnrRule.id);
    if (message) {
      throw new Error(message);
    }
  }
}

beforeEach(() => {
  existingRules = [];
  updateCalls = [];
  rejectByDnrId = new Map();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

describe('areChromeDnrRulesEqual', () => {
  it('忽略规则顺序、键序、默认 priority=1 与有 URL 条件时的 isUrlFilterCaseSensitive=false', () => {
    /** 模拟 Chrome `getDynamicRules` 补齐默认字段后读回的规则。 */
    const fromBrowser: ChromeDnrRule[] = [
      {
        id: 1001,
        priority: DNR_DEFAULT_PRIORITY,
        condition: { isUrlFilterCaseSensitive: false, urlFilter: '/b' },
        action: { type: 'allow' },
      },
      {
        id: 1000,
        priority: 1,
        action: { type: 'block' },
        condition: { regexFilter: '^https://a\\.test/', isUrlFilterCaseSensitive: false },
      },
    ];
    /** 本轮待提交且省略默认字段的规则。 */
    const desired: ChromeDnrRule[] = [
      {
        id: 1000,
        action: { type: 'block' },
        condition: { regexFilter: '^https://a\\.test/' },
      },
      {
        id: 1001,
        action: { type: 'allow' },
        condition: { urlFilter: '/b' },
      },
    ];

    expect(areChromeDnrRulesEqual(fromBrowser, desired)).toBe(true);
  });

  it('严格区分 excludedResourceTypes: [] 与 undefined，以及 transform 空串与 undefined', () => {
    /** 省略 `excludedResourceTypes` 的规则（不含 `main_frame`）。 */
    const omitExcluded: ChromeDnrRule = {
      id: 1000,
      action: { type: 'block' },
      condition: { urlFilter: '/api' },
    };
    /** 显式 `excludedResourceTypes: []` 的规则（含全部 15 种资源类型）。 */
    const emptyExcluded: ChromeDnrRule = {
      id: 1000,
      action: { type: 'block' },
      condition: { urlFilter: '/api', excludedResourceTypes: [] },
    };
    expect(areChromeDnrRulesEqual([omitExcluded], [emptyExcluded])).toBe(false);

    /** 清空端口 `port: ""` 的变换规则。 */
    const clearPort: ChromeDnrRule = {
      id: 1001,
      action: { type: 'redirect', redirect: { transform: { port: '' } } },
      condition: { urlFilter: '/api' },
    };
    /** 未指定端口的变换规则。 */
    const omitPort: ChromeDnrRule = {
      id: 1001,
      action: { type: 'redirect', redirect: { transform: {} } },
      condition: { urlFilter: '/api' },
    };
    expect(areChromeDnrRulesEqual([clearPort], [omitPort])).toBe(false);
  });
});

describe('classifyDnrRegistrationError', () => {
  it('按报错文本与高版本条件字段准确归类错误码', () => {
    /** 含 Chrome 145+ `topDomains` 条件的规则条目。 */
    const topDomainsEntry = createEntry('r-top', {
      id: 1000,
      action: { type: DnrRuleActionType.Block },
      condition: { topDomains: ['example.com'] },
    });
    /** 含 Chrome 128+ `responseHeaders` 条件的规则条目。 */
    const responseHeaderEntry = createEntry('r-resp', {
      id: 1001,
      action: { type: DnrRuleActionType.Block },
      condition: { responseHeaders: [{ header: 'content-type' }] },
    });

    expect(
      classifyDnrRegistrationError(new Error("Unexpected property: 'topDomains'"), topDomainsEntry),
    ).toBe(DnrRegistrationIssueCode.UnsupportedChromeVersion);
    expect(
      classifyDnrRegistrationError(new Error('Invalid parameter in condition'), responseHeaderEntry),
    ).toBe(DnrRegistrationIssueCode.UnsupportedChromeVersion);
    expect(classifyDnrRegistrationError(new Error('Rule with id 1000 does not have a unique ID'))).toBe(
      DnrRegistrationIssueCode.DuplicateRuleId,
    );
    expect(classifyDnrRegistrationError(new Error('More complex regex than memory limit'))).toBe(
      DnrRegistrationIssueCode.InvalidRegex,
    );
    expect(
      classifyDnrRegistrationError(new Error('Exceeded maximum number of dynamic rules')),
    ).toBe(DnrRegistrationIssueCode.QuotaExceeded);
    expect(classifyDnrRegistrationError(new Error('Something else rejected'))).toBe(
      DnrRegistrationIssueCode.RegistrationRejected,
    );
  });

  it('不将 action.responseHeaders 或常规响应头值校验报错误判为 UnsupportedChromeVersion', () => {
    /** 仅修改响应头、未配置 condition.responseHeaders 的规则条目。 */
    const modifyHeadersEntry = createEntry('r-mod-resp', {
      id: 1002,
      action: {
        type: DnrRuleActionType.ModifyHeaders,
        responseHeaders: [{ header: 'X-Bad', operation: HeaderOperation.Set, value: 'bad' }],
      },
      condition: { urlFilter: '/api' },
    });
    /** 同时含 condition.responseHeaders 与 action.responseHeaders 的规则条目。 */
    const bothEntry = createEntry('r-both-resp', {
      id: 1003,
      action: {
        type: DnrRuleActionType.ModifyHeaders,
        responseHeaders: [{ header: 'X-Bad', operation: HeaderOperation.Set, value: 'bad' }],
      },
      condition: { responseHeaders: [{ header: 'content-type' }] },
    });

    // Chrome 128+ 上普通 action.responseHeaders 值错误不应被误判为低版本不支持
    expect(
      classifyDnrRegistrationError(
        new Error('Rule with id 1002 specifies an invalid header value in action.responseHeaders'),
        modifyHeadersEntry,
      ),
    ).toBe(DnrRegistrationIssueCode.RegistrationRejected);
    expect(
      classifyDnrRegistrationError(
        new Error("Error at property 'action': Unexpected property: 'responseHeaders'"),
        bothEntry,
      ),
    ).toBe(DnrRegistrationIssueCode.RegistrationRejected);
    expect(
      classifyDnrRegistrationError(
        new Error("Unexpected property: 'responseHeaders'"),
        modifyHeadersEntry,
      ),
    ).toBe(DnrRegistrationIssueCode.RegistrationRejected);
    expect(
      classifyDnrRegistrationError(
        new Error('Rule with id 1003 must not specify empty responseHeaders'),
        bothEntry,
      ),
    ).toBe(DnrRegistrationIssueCode.RegistrationRejected);
    // 无 entry 兜底时仅接受 condition 作用域的 responseHeaders 或 condition 专属高版本字段
    expect(
      classifyDnrRegistrationError(
        new Error("Error at property 'condition': Unexpected property: 'responseHeaders'"),
      ),
    ).toBe(DnrRegistrationIssueCode.UnsupportedChromeVersion);
    expect(
      classifyDnrRegistrationError(new Error("Unexpected property: 'responseHeaders'")),
    ).toBe(DnrRegistrationIssueCode.RegistrationRejected);
    expect(
      classifyDnrRegistrationError(new Error("Unexpected property: 'topDomains'")),
    ).toBe(DnrRegistrationIssueCode.UnsupportedChromeVersion);
  });
});

describe('commitDnr', () => {
  it('已注册规则与目标一致时跳过 update IPC；传 force=true 时强制提交', async () => {
    /** 待同步的单条拦截规则条目。 */
    const entry = createEntry('r-1', {
      id: 1000,
      action: { type: DnrRuleActionType.Block },
      condition: { urlFilter: '/api' },
    });
    existingRules = [
      {
        id: 1000,
        priority: 1,
        action: { type: 'block' },
        condition: { urlFilter: '/api', isUrlFilterCaseSensitive: false },
      },
    ];

    /** 默认开启 diff 跳过的结果。 */
    const skippedResult = await commitDnr(
      async () => existingRules,
      mockUpdate,
      [entry],
      DnrRuleTarget.Dynamic,
    );
    expect(skippedResult.skipped).toBe(true);
    expect(skippedResult.registeredEntries).toEqual([entry]);
    expect(updateCalls).toHaveLength(0);

    /** 冷启动等场景下强制提交的结果。 */
    const forcedResult = await commitDnr(
      async () => existingRules,
      mockUpdate,
      [entry],
      DnrRuleTarget.Session,
      { force: true },
    );
    expect(forcedResult.skipped).toBe(false);
    expect(updateCalls).toEqual([
      {
        removeRuleIds: [1000],
        addRules: [entry.dnrRule],
      },
    ]);
  });

  it('整批被拒时先清旧规则再逐条隔离，且绝不剥离高版本条件字段重试', async () => {
    /** 低版本不支持 `topDomains` 的规则条目。 */
    const highVersionEntry = createEntry('r-top', {
      id: 1000,
      action: { type: DnrRuleActionType.Block },
      condition: { urlFilter: '/track', topDomains: ['news.example'] },
    });
    /** 正常可注册的规则条目。 */
    const validEntry = createEntry('r-ok', {
      id: 1001,
      action: { type: DnrRuleActionType.Allow },
      condition: { urlFilter: '/health' },
    });
    existingRules = [{ id: 99, action: { type: 'block' }, condition: {} }];
    rejectByDnrId.set(1000, "Unexpected property: 'topDomains'");

    /** 降级逐条注册后的结果。 */
    const result = await commitDnr(
      async () => existingRules,
      mockUpdate,
      [highVersionEntry, validEntry],
      DnrRuleTarget.Dynamic,
    );

    expect(result.skipped).toBe(false);
    expect(result.registeredEntries).toEqual([validEntry]);
    expect(result.issues['r-top']).toEqual({
      action: DnrRuleActionType.Block,
      code: DnrRegistrationIssueCode.UnsupportedChromeVersion,
      dnrId: 1000,
      target: DnrRuleTarget.Dynamic,
      message: "Unexpected property: 'topDomains'",
    });
    // 确认逐条提交时仍原样携带 topDomains，没有静默剥离字段重试
    expect(updateCalls[1]).toEqual({ removeRuleIds: [99] });
    expect(updateCalls[2]?.addRules?.[0]?.condition.topDomains).toEqual(['news.example']);
    expect(updateCalls).toHaveLength(4);
  });
});

describe('buildConflictIssues / buildRuleSetSyncFailureIssues / mergeCommitResults', () => {
  it('正确构造同池冲突、整集同步异常并合并多池提交结果', async () => {
    /** 两条在 dynamic 池撞号的规则。 */
    const first = createDnrRule('r-1', {
      id: 1000,
      action: { type: DnrRuleActionType.Block },
      condition: { urlFilter: '/a' },
    });
    /** 重复 ID 的第二条规则。 */
    const dup = createDnrRule('r-2', {
      id: 1000,
      action: { type: DnrRuleActionType.Redirect, redirect: { url: 'https://b.test/' } },
      condition: { urlFilter: '/b' },
    });
    /** 编译得到的分流与冲突信息。 */
    const compiled = compileChromeDnrRuleSets([first, dup]);
    /** 冲突转换出的失败记录。 */
    const conflictIssues = buildConflictIssues(
      compiled.conflicts,
      new Map([
        [first.id, first],
        [dup.id, dup],
      ]),
    );
    expect(conflictIssues['r-2']).toMatchObject({
      action: DnrRuleActionType.Redirect,
      code: DnrRegistrationIssueCode.DuplicateRuleId,
      dnrId: 1000,
      target: DnrRuleTarget.Dynamic,
    });

    /** 模拟 session 整集同步抛错的条目。 */
    const sessionEntry = createEntry(
      'r-sess',
      { id: 1002, action: { type: DnrRuleActionType.Block }, condition: { tabIds: [5] } },
      DnrRuleTarget.Session,
    );
    /** 整集异常转换出的失败记录。 */
    const syncFailureIssues = buildRuleSetSyncFailureIssues(
      [sessionEntry],
      DnrRuleTarget.Session,
      new Error('quota unavailable'),
    );
    expect(syncFailureIssues['r-sess']).toEqual({
      action: DnrRuleActionType.Block,
      code: DnrRegistrationIssueCode.RuleSetSyncFailed,
      dnrId: 1002,
      target: DnrRuleTarget.Session,
      message: 'quota unavailable',
    });

    /** dynamic 成功提交结果。 */
    const dynamicResult = await commitDnr(
      async () => [],
      mockUpdate,
      compiled.dynamic,
      DnrRuleTarget.Dynamic,
    );
    /** 合并成功条目与所有失败记录的最终视图。 */
    const merged = mergeCommitResults([dynamicResult], {
      ...conflictIssues,
      ...syncFailureIssues,
    });
    expect(merged.skipped).toBe(false);
    expect(merged.registeredEntries.map((entry) => entry.ruleId)).toEqual(['r-1']);
    expect(Object.keys(merged.issues).sort()).toEqual(['r-2', 'r-sess']);
  });
});
