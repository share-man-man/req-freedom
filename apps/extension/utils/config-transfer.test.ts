import { describe, expect, it } from 'vitest';
import type { TFunction } from 'i18next';
import type { MockResponseAction, ModifyRequestAction } from '@req-freedom/shared';
import {
  CONFIG_EXPORT_SCHEMA_VERSION,
  HeaderOperation,
  HttpMethod,
  LEGACY_MODIFY_REQUEST_BODY_ACTION_TYPE,
  MatchType,
  MockResponseDelivery,
  MockResponseMode,
  RequestBodyMode,
  RequestBodySourceMode,
  RuleActionType,
  RuleExecutionChannel,
  SseEndBehavior,
  SseSendMode,
} from '@req-freedom/shared';
import requestLabConfiguration from '../../../fixtures/request-lab/req-freedom-config.json';
import { parseConfigurationExport } from './config-transfer';

/** 让校验错误稳定返回 i18n key 的测试翻译函数。 */
const translate = ((key: string) => key) as TFunction;

/**
 * 构造包含一条 SSE Mock 的完整配置文档。
 * @param actionOverrides 要覆盖的 Mock 动作字段
 * @returns 可序列化的配置对象
 */
function configuration(actionOverrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: CONFIG_EXPORT_SCHEMA_VERSION,
    exportedAt: '2026-08-12T00:00:00.000Z',
    enabled: true,
    groups: [{
      id: 'group',
      name: 'SSE',
      enabled: true,
      updatedAt: '2026-08-12T00:00:00.000Z',
      rules: [{
        id: 'rule',
        name: 'SSE Mock',
        enabled: true,
        channel: RuleExecutionChannel.PagePatch,
        methods: [],
        matchType: MatchType.Contains,
        pattern: '/events',
        actions: [{
          type: RuleActionType.MockResponse,
          mode: MockResponseMode.Static,
          delivery: MockResponseDelivery.Sse,
          statusCode: 200,
          body: '',
          sseEvents: [{ event: 'update', data: 'hello', id: '1', retryMs: 1000, delayMs: 50 }],
          sseEndBehavior: SseEndBehavior.KeepOpen,
          sseSendMode: SseSendMode.Manual,
          ...actionOverrides,
        }],
      }],
    }],
  };
}

describe('parseConfigurationExport SSE Mock', () => {
  it('保留已校验的事件字段和结束行为', () => {
    /** 解析后的 SSE Mock 动作。 */
    const action = parseConfigurationExport(
      translate,
      JSON.stringify(configuration()),
    ).groups[0].rules[0].actions[0] as MockResponseAction;

    expect(action).toMatchObject({
      delivery: MockResponseDelivery.Sse,
      statusCode: 200,
      sseEndBehavior: SseEndBehavior.KeepOpen,
      sseSendMode: SseSendMode.Manual,
      sseEvents: [{ event: 'update', data: 'hello', id: '1', retryMs: 1000, delayMs: 50 }],
    });
  });

  it('保留空事件 ID 与缺省发送延迟的 SSE 协议语义', () => {
    /** 解析后不应补写 delayMs 的 SSE Mock 动作。 */
    const action = parseConfigurationExport(
      translate,
      JSON.stringify(configuration({ sseEvents: [{ data: 'reset', id: '' }] })),
    ).groups[0].rules[0].actions[0] as MockResponseAction;

    expect(action).toMatchObject({ sseEvents: [{ data: 'reset', id: '' }] });
    expect(action.sseEvents?.[0]).not.toHaveProperty('delayMs');
  });

  it('旧配置缺省为自动发送，并拒绝非法发送方式及手动循环组合', () => {
    /** 不含发送方式的历史 SSE 配置。 */
    const legacyConfiguration = {
      ...configuration({ sseSendMode: undefined }),
      schemaVersion: 2,
    };
    /** 历史配置解析后的 SSE Mock 动作。 */
    const legacyAction = parseConfigurationExport(
      translate,
      JSON.stringify(legacyConfiguration),
    ).groups[0].rules[0].actions[0];

    expect(legacyAction).toMatchObject({ sseSendMode: SseSendMode.Auto });
    for (const overrides of [
      { sseSendMode: 'unknown' },
      { sseSendMode: SseSendMode.Manual, sseEndBehavior: SseEndBehavior.Loop },
    ]) {
      expect(() => parseConfigurationExport(translate, JSON.stringify(configuration(overrides))))
        .toThrow('configTransfer.invalidMockConfig');
    }
  });

  it('拒绝动态 SSE、非 200 状态码与空事件列表', () => {
    for (const overrides of [
      { mode: MockResponseMode.Dynamic, functionCode: 'function mock() {}' },
      { statusCode: 204 },
      { sseEvents: [] },
    ]) {
      expect(() => parseConfigurationExport(translate, JSON.stringify(configuration(overrides))))
        .toThrow('configTransfer.invalidMockConfig');
    }
  });
});

describe('parseConfigurationExport 页面内补丁请求改写与历史迁移', () => {
  it('导入 v2 / v3 的 modify-request-body 自动迁移为 modify-request', () => {
    /** 包含历史 modify-request-body 动作的 v3 配置文档。 */
    const legacy = {
      schemaVersion: 3,
      exportedAt: '2026-08-12T00:00:00.000Z',
      enabled: true,
      groups: [{
        id: 'g1',
        name: 'Legacy',
        enabled: true,
        updatedAt: '2026-08-12T00:00:00.000Z',
        rules: [{
          id: 'r1',
          name: 'Legacy Body',
          enabled: true,
          channel: RuleExecutionChannel.PagePatch,
          methods: [HttpMethod.Post],
          matchType: MatchType.Contains,
          pattern: '/api/order',
          actions: [{
            type: LEGACY_MODIFY_REQUEST_BODY_ACTION_TYPE,
            sourceMode: RequestBodySourceMode.Static,
            mode: RequestBodyMode.MergeJson,
            content: '{"debug":true}',
          }],
        }],
      }],
    };
    /** 迁移解析后的配置对象。 */
    const parsed = parseConfigurationExport(translate, JSON.stringify(legacy));
    expect(parsed.schemaVersion).toBe(CONFIG_EXPORT_SCHEMA_VERSION);
    expect(parsed.groups[0].rules[0].actions[0]).toEqual({
      type: RuleActionType.ModifyRequest,
      body: {
        sourceMode: RequestBodySourceMode.Static,
        mode: RequestBodyMode.MergeJson,
        content: '{"debug":true}',
      },
    });
  });

  it('支持仅改请求头（含 GET / 全部方法）与同时改请求头和请求体，拒绝空配置', () => {
    /** 仅改请求头且匹配 GET 的页面补丁配置。 */
    const headerOnly = {
      schemaVersion: CONFIG_EXPORT_SCHEMA_VERSION,
      exportedAt: '2026-08-12T00:00:00.000Z',
      enabled: true,
      groups: [{
        id: 'g1',
        name: 'Headers',
        enabled: true,
        updatedAt: '2026-08-12T00:00:00.000Z',
        rules: [{
          id: 'r1',
          name: 'Header only',
          enabled: true,
          channel: RuleExecutionChannel.PagePatch,
          methods: [HttpMethod.Get],
          matchType: MatchType.Contains,
          pattern: '/api/items',
          actions: [{
            type: RuleActionType.ModifyRequest,
            headers: [
              { operation: HeaderOperation.Set, header: 'X-Trace', value: '{{uuid}}' },
              { operation: HeaderOperation.Remove, header: 'X-Old' },
            ],
          }],
        }],
      }],
    };
    /** 解析后的请求改写动作。 */
    const action = parseConfigurationExport(translate, JSON.stringify(headerOnly))
      .groups[0].rules[0].actions[0] as ModifyRequestAction;
    expect(action).toEqual({
      type: RuleActionType.ModifyRequest,
      headers: [
        { operation: HeaderOperation.Set, header: 'X-Trace', value: '{{uuid}}' },
        { operation: HeaderOperation.Remove, header: 'X-Old' },
      ],
    });

    /** 既无请求头又无请求体的非法动作。 */
    const emptyActionConfig = structuredClone(headerOnly);
    emptyActionConfig.groups[0].rules[0].actions = [{ type: RuleActionType.ModifyRequest } as never];
    expect(() => parseConfigurationExport(translate, JSON.stringify(emptyActionConfig)))
      .toThrow('configTransfer.invalidModifyRequestConfig');
  });

  it('基于真实响应改写的动态 Mock 支持保留自定义 responseHeaders', () => {
    /** 开启 passthrough 且附带自定义响应头的配置。 */
    const passthroughWithHeaders = configuration({
      delivery: undefined,
      sseEvents: undefined,
      sseEndBehavior: undefined,
      sseSendMode: undefined,
      mode: MockResponseMode.Dynamic,
      passthrough: true,
      functionCode: 'function mock(req, res) { return res.json; }',
      responseHeaders: { 'X-Patched': '1' },
    });
    /** 解析后的动态 Mock 动作。 */
    const action = parseConfigurationExport(translate, JSON.stringify(passthroughWithHeaders))
      .groups[0].rules[0].actions[0] as MockResponseAction;
    expect(action.passthrough).toBe(true);
    expect(action.responseHeaders).toEqual({ 'X-Patched': '1' });
  });
});

describe('Request Lab 配置 fixture', () => {
  it('符合当前配置导入协议', () => {
    /** 通过正式导入校验器解析后的 Request Lab 配置。 */
    const parsed = parseConfigurationExport(
      translate,
      JSON.stringify(requestLabConfiguration),
    );

    expect(parsed.schemaVersion).toBe(CONFIG_EXPORT_SCHEMA_VERSION);
    expect(parsed.groups).toHaveLength(requestLabConfiguration.groups.length);
  });
});
