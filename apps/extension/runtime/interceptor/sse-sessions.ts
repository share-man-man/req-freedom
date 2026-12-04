import type {
  SseDebugCommandResult,
  SseDebugSession,
  SseEvent,
} from '@req-freedom/shared';
import {
  MAX_SSE_DEBUG_SESSIONS_PER_PAGE,
  parseSseDebugSendNextCommand,
  SseDebugClient,
  SseDebugCommandFailureReason,
  SseDebugSendKind,
  SseDebugSessionStatus,
  SseEndBehavior,
} from '@req-freedom/shared';
import { createRuntimeId } from '@/utils/runtime-id';
import { getManualSseMockAction } from '@/utils/sse-debug';
import type { InterceptorRuleState } from './bridge-port';

/** MAIN world 中真正持有流控制能力的手动 SSE 传输句柄。 */
export interface ManualSseTransport {
  /** 立即向当前客户端发送一条事件。 */
  send: (event: SseEvent) => boolean;
  /** 正常关闭当前连接。 */
  close: () => boolean;
}

/** 手动 SSE 会话的页面快照与不可序列化传输句柄。 */
export interface ManualSseRuntimeSession {
  /** 可跨上下文传递的状态快照。 */
  snapshot: SseDebugSession;
  /** 只保留在 MAIN world 的流控制句柄。 */
  transport: ManualSseTransport;
}

/** 创建手动 SSE 会话状态机所需的外部依赖。 */
interface ManualSseSessionManagerDeps {
  /** 读取当前页面生效的规则与总开关状态。 */
  getState: () => InterceptorRuleState;
  /** 向 bridge 上报会话创建或状态变更快照。 */
  onSessionReport: (session: SseDebugSession, opened?: boolean) => void;
  /** 生成会话 ID 的工厂；默认使用运行时 ID 生成器。 */
  createId?: () => string;
  /** 读取当前时间戳的时钟函数；默认使用 Date.now。 */
  now?: () => number;
}

/** 页面内手动 SSE 会话的生命周期管理与单步命令执行器。 */
export interface ManualSseSessionManager {
  /** 登记新手动 SSE 会话，并在超出上限时淘汰最早连接。 */
  register: (
    ruleId: string,
    url: string,
    client: SseDebugClient,
    eventCount: number,
    transport: ManualSseTransport,
  ) => ManualSseRuntimeSession;
  /** 处理页面消费方主动取消或关闭连接。 */
  handleTransportClosed: (sessionId: string) => void;
  /** 执行来自 bridge 的“发送下一条”命令并返回明确结果。 */
  handleSendNext: (value: unknown) => SseDebugCommandResult;
  /** 判断指定规则当前是否仍为有效的手动 SSE 规则。 */
  isRuleActive: (ruleId: string) => boolean;
  /** 关闭已不再由有效手动 SSE 规则支撑的所有会话。 */
  closeInvalidSessions: () => void;
  /** 文档卸载时关闭全部活动会话并尽力上报终态。 */
  closeAllSessions: () => void;
}

/**
 * 创建页面内手动 SSE 调试会话管理器。
 * @param deps 规则状态读取、会话上报及可注入的时钟/ID 生成器
 * @returns 手动 SSE 会话状态机
 */
export function createManualSseSessionManager(
  deps: ManualSseSessionManagerDeps,
): ManualSseSessionManager {
  /** 当前文档内仍可由用户控制的手动 SSE 会话。 */
  const sessions = new Map<string, ManualSseRuntimeSession>();
  /** 会话 ID 生成函数。 */
  const createId = deps.createId ?? createRuntimeId;
  /** 当前时间戳读取函数。 */
  const now = deps.now ?? Date.now;

  /**
   * 更新会话快照中的可变字段并上报。
   * @param session 待更新的运行时会话
   * @param changes 本次状态变化
   */
  const updateSession = (
    session: ManualSseRuntimeSession,
    changes: Partial<Pick<SseDebugSession, 'eventCount' | 'nextEventIndex' | 'status'>>,
  ): void => {
    session.snapshot = {
      ...session.snapshot,
      ...changes,
    };
    deps.onSessionReport(session.snapshot, false);
  };

  /**
   * 关闭并释放一条手动 SSE 会话。
   * @param session 待结束的运行时会话
   * @param status 对客户端可见的最终状态
   * @returns 最终页面会话快照
   */
  const finalizeSession = (
    session: ManualSseRuntimeSession,
    status: SseDebugSessionStatus.Completed | SseDebugSessionStatus.Closed,
  ): SseDebugSession => {
    sessions.delete(session.snapshot.id);
    updateSession(session, { status });
    session.transport.close();
    return session.snapshot;
  };

  /**
   * 处理页面消费方主动取消或关闭连接。
   * @param sessionId 被页面关闭的会话 ID
   */
  const handleTransportClosed = (sessionId: string): void => {
    /** 仍登记在当前文档内的运行时会话。 */
    const session = sessions.get(sessionId);
    if (!session) {
      return;
    }
    finalizeSession(session, SseDebugSessionStatus.Closed);
  };

  /**
   * 登记新手动 SSE 会话，并淘汰超出页面上限的最早连接。
   * @param ruleId 命中的业务规则 ID
   * @param url 请求 URL
   * @param client 客户端类型
   * @param eventCount 建立连接时配置中的事件数
   * @param transport 页面内的流控制句柄
   * @returns 新登记的运行时会话
   */
  const register = (
    ruleId: string,
    url: string,
    client: SseDebugClient,
    eventCount: number,
    transport: ManualSseTransport,
  ): ManualSseRuntimeSession => {
    if (sessions.size >= MAX_SSE_DEBUG_SESSIONS_PER_PAGE) {
      /** 达到上限时优先关闭建立时间最早的活动连接。 */
      const oldestSession = sessions.values().next().value as ManualSseRuntimeSession | undefined;
      if (oldestSession) {
        finalizeSession(oldestSession, SseDebugSessionStatus.Closed);
      }
    }
    /** 新建的运行时会话。 */
    const session: ManualSseRuntimeSession = {
      snapshot: {
        id: createId(),
        ruleId,
        url,
        client,
        nextEventIndex: 0,
        eventCount,
        status: SseDebugSessionStatus.Connected,
        connectedAt: now(),
      },
      transport,
    };
    sessions.set(session.snapshot.id, session);
    deps.onSessionReport(session.snapshot, true);
    return session;
  };

  /**
   * 执行一条经过 bridge 转发的“发送下一条”命令。
   * @param value 私有端口收到的命令字段
   * @returns 可回传给扩展界面的明确执行结果
   */
  const handleSendNext = (value: unknown): SseDebugCommandResult => {
    /** 共享协议净化后的单步发送命令（已校验 eventIndex/eventCount/endBehavior/event 合法性）。 */
    const command = parseSseDebugSendNextCommand(value);
    if (!command) {
      return { ok: false, reason: SseDebugCommandFailureReason.InvalidCommand };
    }
    /** 命令指向的当前运行时会话。 */
    const session = sessions.get(command.sessionId);
    if (!session) {
      return { ok: false, reason: SseDebugCommandFailureReason.NotFound };
    }
    if (command.eventIndex !== session.snapshot.nextEventIndex) {
      return {
        ok: false,
        reason: SseDebugCommandFailureReason.StaleEventIndex,
        session: session.snapshot,
      };
    }
    /** 预设事件命令是否匹配当前连接状态与游标。 */
    const validPresetCommand =
      command.kind === SseDebugSendKind.Preset &&
      session.snapshot.status === SseDebugSessionStatus.Connected &&
      command.eventCount > command.eventIndex;
    /** 保持连接后的自定义事件命令是否保持原有预设事件进度。 */
    const validCustomCommand =
      command.kind === SseDebugSendKind.Custom &&
      session.snapshot.status === SseDebugSessionStatus.KeptOpen &&
      command.endBehavior === SseEndBehavior.KeepOpen &&
      command.eventCount === command.eventIndex &&
      command.eventCount === session.snapshot.eventCount;
    if (!validPresetCommand && !validCustomCommand) {
      return {
        ok: false,
        reason: SseDebugCommandFailureReason.InvalidCommand,
        session: session.snapshot,
      };
    }

    // 关键步骤：通过传输句柄写入事件，失败或抛错时立即关闭会话
    try {
      if (!session.transport.send(command.event)) {
        /** 传输层已不可写时用于回传的最终会话快照。 */
        const closedSession = finalizeSession(session, SseDebugSessionStatus.Closed);
        return {
          ok: false,
          reason: SseDebugCommandFailureReason.Unavailable,
          session: closedSession,
        };
      }
    } catch {
      /** 写入异常后用于回传的最终会话快照。 */
      const closedSession = finalizeSession(session, SseDebugSessionStatus.Closed);
      return {
        ok: false,
        reason: SseDebugCommandFailureReason.Unavailable,
        session: closedSession,
      };
    }

    // EventSource 的同步监听器可能在派发过程中主动 close；此时保留 close 产生的终态。
    if (sessions.get(session.snapshot.id) !== session) {
      return { ok: true, session: session.snapshot };
    }
    if (command.kind === SseDebugSendKind.Custom) {
      updateSession(session, { status: SseDebugSessionStatus.KeptOpen });
      return { ok: true, session: session.snapshot };
    }
    /** 成功发送后的下一条事件下标。 */
    const nextEventIndex = command.eventIndex + 1;
    if (nextEventIndex >= command.eventCount) {
      if (command.endBehavior === SseEndBehavior.KeepOpen) {
        updateSession(session, {
          nextEventIndex,
          status: SseDebugSessionStatus.KeptOpen,
        });
        return { ok: true, session: session.snapshot };
      }
      updateSession(session, { nextEventIndex });
      return {
        ok: true,
        session: finalizeSession(session, SseDebugSessionStatus.Completed),
      };
    }
    updateSession(session, {
      nextEventIndex,
      status: SseDebugSessionStatus.Connected,
    });
    return { ok: true, session: session.snapshot };
  };

  /**
   * 判断最新规则快照中是否仍存在指定的手动 SSE 规则。
   * @param ruleId 业务规则 ID
   * @returns 规则是否仍可支撑活动手动连接
   */
  const isRuleActive = (ruleId: string): boolean => {
    /** 当前页面的最新规则状态。 */
    const { enabled, rules } = deps.getState();
    return enabled && rules.some((rule) => rule.id === ruleId && getManualSseMockAction(rule) !== undefined);
  };

  /**
   * 关闭已经不再由有效手动 SSE 规则支撑的页面会话。
   */
  const closeInvalidSessions = (): void => {
    for (const session of [...sessions.values()]) {
      if (!isRuleActive(session.snapshot.ruleId)) {
        finalizeSession(session, SseDebugSessionStatus.Closed);
      }
    }
  };

  /**
   * 关闭文档内全部活动会话。
   */
  const closeAllSessions = (): void => {
    for (const session of [...sessions.values()]) {
      finalizeSession(session, SseDebugSessionStatus.Closed);
    }
  };

  return {
    register,
    handleTransportClosed,
    handleSendNext,
    isRuleActive,
    closeInvalidSessions,
    closeAllSessions,
  };
}
