import { describe, expect, it } from 'vitest';
import type { Rule } from '@req-freedom/shared';
import {
  BodyMatchType,
  HeaderOperation,
  HttpMethod,
  MatchType,
  MockResponseMode,
  RequestBodyMode,
  RequestBodySourceMode,
  RuleActionType,
  RuleExecutionChannel,
  RuleHitOutcome,
  RuleHitSkipReason,
} from '@req-freedom/shared';
import { resolvePagePlan, resolveSyncXhrSkippedHits, toSkippedHit } from './page-plan';

/**
 * 构造一条页面补丁通道的测试规则。
 * @param id 规则 ID
 * @param actions 规则动作
 * @returns 字段完整的业务规则
 */
function rule(id: string, actions: Rule['actions']): Rule {
  return {
    id,
    name: id,
    enabled: true,
    channel: RuleExecutionChannel.PagePatch,
    matchType: MatchType.Contains,
    pattern: '/api',
    methods: [] as HttpMethod[],
    actions,
  } as Rule;
}

/** 短路 Mock（不发真实请求）。 */
const SHORT_CIRCUIT_MOCK = rule('mock', [
  { type: RuleActionType.MockResponse, mode: MockResponseMode.Static, statusCode: 200, statusText: 'OK', body: '{}' },
] as Rule['actions']);

/** 基于真实响应的 Mock（仍会发真实请求）。 */
const PASSTHROUGH_MOCK = rule('passthrough', [
  {
    type: RuleActionType.MockResponse,
    mode: MockResponseMode.Dynamic,
    passthrough: true,
    statusCode: 200,
    statusText: 'OK',
    body: '',
    functionCode: 'function mock(req, res) { return res.json; }',
  },
] as Rule['actions']);

/** 仅改请求体的请求改写规则。 */
const MODIFY_BODY = rule('modify-body', [
  {
    type: RuleActionType.ModifyRequest,
    body: {
      mode: RequestBodyMode.Replace,
      sourceMode: RequestBodySourceMode.Static,
      content: '{"a":1}',
    },
  },
] as Rule['actions']);

/** 仅改请求头的请求改写规则。 */
const MODIFY_HEADERS = rule('modify-headers', [
  {
    type: RuleActionType.ModifyRequest,
    headers: [{ operation: HeaderOperation.Set, header: 'X-Env', value: 'canary' }],
  },
] as Rule['actions']);

/** 同时改请求头和请求体的请求改写规则。 */
const MODIFY_HEADERS_AND_BODY = rule('modify-both', [
  {
    type: RuleActionType.ModifyRequest,
    headers: [{ operation: HeaderOperation.Set, header: 'X-Env', value: 'canary' }],
    body: {
      mode: RequestBodyMode.Replace,
      sourceMode: RequestBodySourceMode.Static,
      content: '{"b":2}',
    },
  },
] as Rule['actions']);

/** 网络限速规则。 */
const DELAY = rule('delay', [
  { type: RuleActionType.Delay, preset: 'fast-3g' },
] as unknown as Rule['actions']);

describe('resolvePagePlan', () => {
  it('基于真实响应的 Mock 下请求改写仍会执行并记一条命中', () => {
    /** 基于真实响应 Mock 与请求改写同时命中时的执行计划。 */
    const plan = resolvePagePlan([PASSTHROUGH_MOCK, MODIFY_HEADERS_AND_BODY], 'https://x/api', 'POST', 1);

    expect(plan.modifyRequestHeaders).toHaveLength(1);
    expect(plan.modifyRequestBody).toBeDefined();
    // 同一规则同时改头和改体，只记一条 ModifyRequest 命中
    expect(plan.hits.map((hit) => hit.ruleId)).toEqual(['modify-both']);
    expect(plan.mockHit?.ruleId).toBe('passthrough');
  });

  it('短路 Mock 下请求改写（含请求头与请求体）不执行也不记命中', () => {
    /** 短路 Mock 与请求改写同时命中时的执行计划。 */
    const plan = resolvePagePlan([SHORT_CIRCUIT_MOCK, MODIFY_HEADERS_AND_BODY], 'https://x/api', 'POST', 1);

    expect(plan.modifyRequestHeaders).toBeUndefined();
    expect(plan.modifyRequestBody).toBeUndefined();
    expect(plan.hits).toEqual([]);
    expect(plan.mockHit?.ruleId).toBe('mock');
  });

  it('GET / HEAD 跳过请求体改写，但仍执行请求头改写', () => {
    for (const method of ['GET', 'HEAD']) {
      /** 仅改请求体规则在无请求体方法下的执行计划。 */
      const bodyOnlyPlan = resolvePagePlan([MODIFY_BODY], 'https://x/api', method, 1);
      expect(bodyOnlyPlan.modifyRequestBody).toBeUndefined();
      expect(bodyOnlyPlan.hits).toEqual([]);

      /** 仅改请求头规则在无请求体方法下的执行计划。 */
      const headerOnlyPlan = resolvePagePlan([MODIFY_HEADERS], 'https://x/api', method, 1);
      expect(headerOnlyPlan.modifyRequestHeaders).toHaveLength(1);
      expect(headerOnlyPlan.modifyRequestBody).toBeUndefined();
      expect(headerOnlyPlan.hits.map((hit) => hit.ruleId)).toEqual(['modify-headers']);

      /** 同时改头和体在 GET / HEAD 下只执行改头，不执行改体。 */
      const bothPlan = resolvePagePlan([MODIFY_HEADERS_AND_BODY], 'https://x/api', method, 1);
      expect(bothPlan.modifyRequestHeaders).toHaveLength(1);
      expect(bothPlan.modifyRequestBody).toBeUndefined();
      expect(bothPlan.hits.map((hit) => hit.ruleId)).toEqual(['modify-both']);
    }
  });

  it('两条规则分别改请求头和请求体时可同时生效并各自记命中', () => {
    /** 分别由两条规则提供请求头与请求体改写时的执行计划。 */
    const plan = resolvePagePlan([MODIFY_HEADERS, MODIFY_BODY], 'https://x/api', 'POST', 1);

    expect(plan.modifyRequestHeaders).toHaveLength(1);
    expect(plan.modifyRequestBody).toBeDefined();
    expect(plan.hits.map((hit) => hit.ruleId)).toEqual(['modify-headers', 'modify-body']);
  });

  it('Mock 短路时限速仍然计入', () => {
    /** 短路 Mock 与限速叠加时的执行计划。 */
    const plan = resolvePagePlan([SHORT_CIRCUIT_MOCK, DELAY], 'https://x/api', 'GET', 1);

    expect(plan.delay).toBeDefined();
    expect(plan.hits.map((hit) => hit.ruleId)).toEqual(['delay']);
    expect(plan.mockHit?.ruleId).toBe('mock');
  });

  it('命中记录带上请求上下文与动作类型', () => {
    /** 单条限速规则产生的执行计划。 */
    const plan = resolvePagePlan([DELAY], 'https://x/api?q=1', 'PUT', 42);

    expect(plan.hits).toEqual([
      {
        ruleId: 'delay',
        action: RuleActionType.Delay,
        url: 'https://x/api?q=1',
        method: 'PUT',
        at: 42,
        outcome: RuleHitOutcome.Applied,
      },
    ]);
  });

  it('Mock 的命中与计划分开返回，等执行处确认结果后再上报', () => {
    // 「基于真实响应」的 Mock 遇到不透明响应时读不到 body，只能原样放行；
    // 若随计划一起上报，就会宣称一次并未发生的改写。
    const plan = resolvePagePlan([PASSTHROUGH_MOCK], 'https://x/api', 'GET', 1);

    expect(plan.hits).toEqual([]);
    expect(plan.mockHit?.outcome).toBe(RuleHitOutcome.Applied);
  });

  it('无命中规则时计划为空', () => {
    expect(resolvePagePlan([], 'https://x/api', 'POST', 1)).toEqual({
      mock: undefined,
      delay: undefined,
      modifyRequestHeaders: undefined,
      modifyRequestBody: undefined,
      hits: [],
      mockHit: undefined,
    });
  });
});

describe('resolveSyncXhrSkippedHits', () => {
  it('命中的动作全部记为 SyncXhr 跳过', () => {
    /** 同步 XHR 命中 Mock 与限速时应上报的跳过记录。 */
    const hits = resolveSyncXhrSkippedHits(
      [SHORT_CIRCUIT_MOCK, DELAY],
      'https://x/api',
      'GET',
      3,
    );

    expect(hits).toEqual([
      {
        ruleId: 'delay',
        action: RuleActionType.Delay,
        url: 'https://x/api',
        method: 'GET',
        at: 3,
        outcome: RuleHitOutcome.Skipped,
        reason: RuleHitSkipReason.SyncXhr,
      },
      {
        ruleId: 'mock',
        action: RuleActionType.MockResponse,
        url: 'https://x/api',
        method: 'GET',
        at: 3,
        outcome: RuleHitOutcome.Skipped,
        reason: RuleHitSkipReason.SyncXhr,
      },
    ]);
  });

  it('带请求体条件的规则不上报——同步路径读不到请求体，无从确认是否真的匹配', () => {
    /** 只在请求体命中时才生效的 Mock 规则。 */
    const bodyMatched: Rule = {
      ...SHORT_CIRCUIT_MOCK,
      id: 'body-matched',
      bodyMatch: { type: BodyMatchType.Contains, value: 'x' },
    };

    expect(resolveSyncXhrSkippedHits([bodyMatched], 'https://x/api', 'POST', 1)).toEqual([]);
    // 同一批里不带请求体条件的规则照常上报
    expect(
      resolveSyncXhrSkippedHits([bodyMatched, DELAY], 'https://x/api', 'POST', 1).map(
        (hit) => hit.ruleId,
      ),
    ).toEqual(['delay']);
  });

  it('无命中规则时不产生记录', () => {
    expect(resolveSyncXhrSkippedHits([], 'https://x/api', 'GET', 1)).toEqual([]);
  });

  it('沿用执行计划的取舍：GET 下不上报仅改请求体，但上报改请求头', () => {
    // 同步 XHR 即便放行，GET 也不会带请求体，报一条「未应用的改请求体」只会误导；但改请求头确实被跳过
    expect(resolveSyncXhrSkippedHits([MODIFY_BODY], 'https://x/api', 'GET', 1)).toEqual([]);
    expect(
      resolveSyncXhrSkippedHits([MODIFY_HEADERS], 'https://x/api', 'GET', 1).map((hit) => hit.ruleId),
    ).toEqual(['modify-headers']);
    expect(
      resolveSyncXhrSkippedHits([MODIFY_BODY], 'https://x/api', 'POST', 1).map((hit) => hit.ruleId),
    ).toEqual(['modify-body']);
  });
});

describe('toSkippedHit', () => {
  it('保留原记录并改写为带原因的跳过', () => {
    /** 仅限速的执行计划。 */
    const plan = resolvePagePlan([DELAY], 'https://x/api', 'GET', 7);
    const [hit] = plan.hits;

    expect(toSkippedHit(hit!, RuleHitSkipReason.SyncXhr)).toEqual({
      ...hit,
      outcome: RuleHitOutcome.Skipped,
      reason: RuleHitSkipReason.SyncXhr,
    });
  });
});
