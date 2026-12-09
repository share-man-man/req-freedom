import { describe, expect, it, vi } from 'vitest';
import type { PagePatchRule, SseDebugSession } from '@req-freedom/shared';
import {
  MatchType,
  MAX_SSE_DEBUG_SESSIONS_PER_PAGE,
  MockResponseDelivery,
  PagePatchTarget,
  RuleActionType,
  RuleExecutionChannel,
  SseDebugClient,
  SseDebugCommandFailureReason,
  SseDebugSendKind,
  SseDebugSessionStatus,
  SseEndBehavior,
  SseSendMode,
} from '@req-freedom/shared';
import type { InterceptorRuleState } from './bridge-port';
import { createManualSseSessionManager, type ManualSseTransport } from './sse-sessions';

/**
 * 构造一条启用了手动 SSE Mock 的页面补丁规则。
 * @param id 规则 ID
 * @returns 手动 SSE 规则
 */
function createManualSseRule(id: string): PagePatchRule {
  return {
    id,
    name: id,
    enabled: true,
    channel: RuleExecutionChannel.PagePatch,
    pagePatch: {
      target: PagePatchTarget.Request,
      condition: {
        matchType: MatchType.Contains,
        pattern: '/events',
      },
      actions: [
        {
          type: RuleActionType.MockResponse,
          delivery: MockResponseDelivery.Sse,
          sseSendMode: SseSendMode.Manual,
          sseEndBehavior: SseEndBehavior.Close,
          sseEvents: [{ data: 'a' }, { data: 'b' }],
        },
      ],
    },
  };
}

/**
 * 创建可观测的假传输句柄。
 * @param sendImpl 可选自定义 send 实现
 * @returns 带间谍函数的传输句柄
 */
function createMockTransport(sendImpl?: ManualSseTransport['send']) {
  return {
    send: vi.fn(sendImpl ?? (() => true)),
    close: vi.fn(() => true),
  };
}

describe('createManualSseSessionManager', () => {
  it('按顺序执行预设事件并在 Close / KeepOpen + Custom 模式下正确流转状态', () => {
    /** 上报给 bridge 的所有会话记录。 */
    const reports: Array<{ session: SseDebugSession; opened: boolean }> = [];
    /** 当前生效规则状态。 */
    const state: InterceptorRuleState = { enabled: true, rules: [createManualSseRule('r1')] };
    /** 自增会话 ID 序号。 */
    let seq = 0;
    /** 被测手动 SSE 会话管理器。 */
    const manager = createManualSseSessionManager({
      getState: () => state,
      onSessionReport: (session, opened = false) => reports.push({ session: { ...session }, opened }),
      createId: () => `session-${++seq}`,
      now: () => 1000,
    });
    /** Close 模式传输句柄。 */
    const closeTransport = createMockTransport();
    /** 首个活动会话。 */
    const first = manager.register('r1', 'https://a/events', SseDebugClient.Fetch, 2, closeTransport);

    expect(reports[0]).toMatchObject({ opened: true, session: { id: 'session-1', status: SseDebugSessionStatus.Connected } });

    /** 发送第 1 条预设事件后的结果。 */
    const step1 = manager.handleSendNext({
      sessionId: first.snapshot.id,
      kind: SseDebugSendKind.Preset,
      eventIndex: 0,
      event: { data: 'first' },
      eventCount: 2,
      endBehavior: SseEndBehavior.Close,
    });
    expect(step1).toMatchObject({
      ok: true,
      session: { nextEventIndex: 1, status: SseDebugSessionStatus.Connected },
    });

    /** 发送最后一条预设事件（Close 结束）后的结果。 */
    const step2 = manager.handleSendNext({
      sessionId: first.snapshot.id,
      kind: SseDebugSendKind.Preset,
      eventIndex: 1,
      event: { data: 'second' },
      eventCount: 2,
      endBehavior: SseEndBehavior.Close,
    });
    expect(step2).toMatchObject({
      ok: true,
      session: { nextEventIndex: 2, status: SseDebugSessionStatus.Completed },
    });
    expect(closeTransport.close).toHaveBeenCalledTimes(1);

    /** KeepOpen 模式下发送完预设事件后允许继续发送 Custom 事件。 */
    const keepOpenTransport = createMockTransport();
    /** KeepOpen 会话。 */
    const second = manager.register(
      'r1',
      'https://a/events',
      SseDebugClient.EventSource,
      1,
      keepOpenTransport,
    );
    expect(
      manager.handleSendNext({
        sessionId: second.snapshot.id,
        kind: SseDebugSendKind.Preset,
        eventIndex: 0,
        event: { data: 'preset' },
        eventCount: 1,
        endBehavior: SseEndBehavior.KeepOpen,
      }),
    ).toMatchObject({
      ok: true,
      session: { nextEventIndex: 1, status: SseDebugSessionStatus.KeptOpen },
    });
    expect(keepOpenTransport.close).not.toHaveBeenCalled();

    expect(
      manager.handleSendNext({
        sessionId: second.snapshot.id,
        kind: SseDebugSendKind.Custom,
        eventIndex: 1,
        event: { data: 'custom' },
        eventCount: 1,
        endBehavior: SseEndBehavior.KeepOpen,
      }),
    ).toMatchObject({
      ok: true,
      session: { nextEventIndex: 1, status: SseDebugSessionStatus.KeptOpen },
    });
  });

  it('校验命令格式、游标一致性与传输层故障，并保留同步关闭终态', () => {
    /** 当前生效规则状态。 */
    const state: InterceptorRuleState = { enabled: true, rules: [createManualSseRule('r1')] };
    /** 被测管理器。 */
    const manager = createManualSseSessionManager({
      getState: () => state,
      onSessionReport: vi.fn(),
    });

    expect(manager.handleSendNext(null)).toEqual({
      ok: false,
      reason: SseDebugCommandFailureReason.InvalidCommand,
    });
    expect(
      manager.handleSendNext({
        sessionId: 'missing',
        kind: SseDebugSendKind.Preset,
        eventIndex: 0,
        event: { data: 'x' },
        eventCount: 1,
        endBehavior: SseEndBehavior.Close,
      }),
    ).toEqual({
      ok: false,
      reason: SseDebugCommandFailureReason.NotFound,
    });

    /** 写入失败的传输句柄。 */
    const failingTransport = createMockTransport(() => false);
    /** 注册的会话。 */
    const session = manager.register('r1', 'https://a/events', SseDebugClient.Fetch, 2, failingTransport);

    // 游标过期
    expect(
      manager.handleSendNext({
        sessionId: session.snapshot.id,
        kind: SseDebugSendKind.Preset,
        eventIndex: 1,
        event: { data: 'x' },
        eventCount: 2,
        endBehavior: SseEndBehavior.Close,
      }),
    ).toMatchObject({ ok: false, reason: SseDebugCommandFailureReason.StaleEventIndex });

    // Connected 状态下不接受 Custom 命令
    expect(
      manager.handleSendNext({
        sessionId: session.snapshot.id,
        kind: SseDebugSendKind.Custom,
        eventIndex: 0,
        event: { data: 'x' },
        eventCount: 2,
        endBehavior: SseEndBehavior.KeepOpen,
      }),
    ).toMatchObject({ ok: false, reason: SseDebugCommandFailureReason.InvalidCommand });

    // 传输写入返回 false 时关闭会话并返回 Unavailable
    expect(
      manager.handleSendNext({
        sessionId: session.snapshot.id,
        kind: SseDebugSendKind.Preset,
        eventIndex: 0,
        event: { data: 'x' },
        eventCount: 2,
        endBehavior: SseEndBehavior.Close,
      }),
    ).toMatchObject({
      ok: false,
      reason: SseDebugCommandFailureReason.Unavailable,
      session: { status: SseDebugSessionStatus.Closed },
    });
    expect(failingTransport.close).toHaveBeenCalledTimes(1);

    // 同步监听器在 send 内主动关闭连接时，保留 Closed 终态
    /** 待同步关闭的会话 ID。 */
    let syncSessionId = '';
    /** 在 send 内同步触发关闭回调的传输句柄。 */
    const syncCloseTransport = createMockTransport(() => {
      manager.handleTransportClosed(syncSessionId);
      return true;
    });
    /** 同步关闭会话。 */
    const syncSession = manager.register(
      'r1',
      'https://a/events',
      SseDebugClient.EventSource,
      2,
      syncCloseTransport,
    );
    syncSessionId = syncSession.snapshot.id;

    expect(
      manager.handleSendNext({
        sessionId: syncSessionId,
        kind: SseDebugSendKind.Preset,
        eventIndex: 0,
        event: { data: 'x' },
        eventCount: 2,
        endBehavior: SseEndBehavior.Close,
      }),
    ).toMatchObject({
      ok: true,
      session: { status: SseDebugSessionStatus.Closed },
    });
  });

  it('超出容量上限时淘汰最早会话，并在规则失效或文档卸载时关闭对应会话', () => {
    /** 可变规则状态。 */
    const state: InterceptorRuleState = { enabled: true, rules: [createManualSseRule('r1')] };
    /** 被测管理器。 */
    const manager = createManualSseSessionManager({
      getState: () => state,
      onSessionReport: vi.fn(),
    });
    /** 创建的所有传输句柄。 */
    const transports = Array.from({ length: MAX_SSE_DEBUG_SESSIONS_PER_PAGE + 1 }, () =>
      createMockTransport(),
    );
    for (const transport of transports) {
      manager.register('r1', 'https://a/events', SseDebugClient.Fetch, 1, transport);
    }

    // 超出页面上限后，最早的传输句柄应已被关闭淘汰
    expect(transports[0]?.close).toHaveBeenCalledTimes(1);
    expect(transports[1]?.close).not.toHaveBeenCalled();

    // 全局停用后 closeInvalidSessions 关闭全部剩余会话
    state.enabled = false;
    manager.closeInvalidSessions();
    for (const transport of transports.slice(1)) {
      expect(transport.close).toHaveBeenCalledTimes(1);
    }

    // 恢复启用后再登记一个会话，验证 closeAllSessions
    state.enabled = true;
    /** 卸载前活跃的传输句柄。 */
    const activeTransport = createMockTransport();
    manager.register('r1', 'https://a/events', SseDebugClient.Fetch, 1, activeTransport);
    manager.closeAllSessions();
    expect(activeTransport.close).toHaveBeenCalledTimes(1);
  });
});
