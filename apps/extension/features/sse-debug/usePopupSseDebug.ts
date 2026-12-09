import { useCallback, useEffect, useState } from 'react';
import type { ManualSseMockResponseAction, SseDebugSession, SseEvent } from '@req-freedom/shared';
import { LoadStatus } from '@req-freedom/shared';
import { createSseSendNextCommand } from '@/lib/sse-debug';
import {
  listSseDebugSessions,
  sendNextSseDebugSession,
  subscribeSseDebugSessions,
} from '@/lib/clients/sse-debug-client';

/** `usePopupSseDebug` 的返回值结构。 */
interface PopupSseDebugState {
  /** 当前标签页 bridge 保存的 SSE 调试连接快照。 */
  sseDebugSessions: SseDebugSession[];
  /** SSE 会话快照的读取状态，避免读取失败被误显示成“等待连接”。 */
  sseDebugSessionStatus: LoadStatus;
  /** 当前正在执行单步发送的会话 ID。 */
  pendingSseSessionId: string | null;
  /** 最近一次单步命令失败的会话 ID，用于精确标出对应连接。 */
  failedSseSessionId: string | null;
  /** 重新拉取当前活动标签页的 SSE 调试会话列表。 */
  reloadSseDebugSessions: () => void;
  /** 向用户选择的连接发送下一条手动 SSE 事件。 */
  sendNextSse: (
    action: ManualSseMockResponseAction,
    session: SseDebugSession,
    event: SseEvent,
  ) => Promise<void>;
}

/**
 * 管理 popup 当前活动标签页的手动 SSE 调试会话快照、变化订阅与单步发送命令。
 * @param activeTabId popup 当前关联的活动标签页 ID
 * @returns 手动 SSE 调试会话状态及刷新/单步发送操作
 */
export function usePopupSseDebug(activeTabId: number | null): PopupSseDebugState {
  /** 当前标签页 bridge 保存的 SSE 调试连接快照。 */
  const [sseDebugSessions, setSseDebugSessions] = useState<SseDebugSession[]>([]);
  /** SSE 会话快照的读取状态，避免读取失败被误显示成“等待连接”。 */
  const [sseDebugSessionStatus, setSseDebugSessionStatus] = useState<LoadStatus>(LoadStatus.Loading);
  /** 当前正在执行单步发送的会话 ID。 */
  const [pendingSseSessionId, setPendingSseSessionId] = useState<string | null>(null);
  /** 最近一次单步命令失败的会话 ID，用于精确标出对应连接。 */
  const [failedSseSessionId, setFailedSseSessionId] = useState<string | null>(null);

  /**
   * 从当前标签页 bridge 重新读取 SSE 调试会话。
   * @param tabId popup 当前关联的标签页 ID
   * @returns 异步读取完成后的 Promise
   */
  const loadSseDebugSessions = useCallback(async (tabId: number): Promise<void> => {
    setSseDebugSessionStatus(LoadStatus.Loading);
    try {
      setSseDebugSessions(await listSseDebugSessions(tabId));
      setSseDebugSessionStatus(LoadStatus.Ready);
    } catch {
      setSseDebugSessions([]);
      setSseDebugSessionStatus(LoadStatus.Error);
    }
  }, []);

  // 当前页面连接建立或游标变化后，根据 bridge 通知刷新页面内快照。
  useEffect(() => {
    if (activeTabId === null) {
      return undefined;
    }
    void loadSseDebugSessions(activeTabId);
    return subscribeSseDebugSessions(() => void loadSseDebugSessions(activeTabId));
  }, [activeTabId, loadSseDebugSessions]);

  /**
   * 手动重试读取当前标签页的 SSE 调试会话。
   */
  const reloadSseDebugSessions = useCallback((): void => {
    if (activeTabId !== null) {
      void loadSseDebugSessions(activeTabId);
    }
  }, [activeTabId, loadSseDebugSessions]);

  /**
   * 向用户选择的连接发送下一条事件，并使用输入框中的临时事件字段。
   * @param action 规则中已保存的手动 SSE Mock 动作
   * @param session 用户明确选择的目标连接
   * @param event 用户在 popup 中确认或修改后的事件快照
   * @returns 异步命令执行完成后的 Promise
   */
  const sendNextSse = useCallback(async (
    action: ManualSseMockResponseAction,
    session: SseDebugSession,
    event: SseEvent,
  ): Promise<void> => {
    /** 根据最新会话游标生成的单步命令。 */
    const command = createSseSendNextCommand(action, session, event);
    if (!command || activeTabId === null) {
      return;
    }
    setPendingSseSessionId(session.id);
    setFailedSseSessionId(null);
    try {
      /** 命令成功后由 bridge 返回的最新会话。 */
      const updatedSession = await sendNextSseDebugSession(activeTabId, command);
      setSseDebugSessions((currentSessions) => currentSessions.map((currentSession) =>
        currentSession.id === updatedSession.id ? updatedSession : currentSession,
      ));
    } catch {
      setFailedSseSessionId(session.id);
      await loadSseDebugSessions(activeTabId);
    } finally {
      setPendingSseSessionId(null);
    }
  }, [activeTabId, loadSseDebugSessions]);

  return {
    sseDebugSessions,
    sseDebugSessionStatus,
    pendingSseSessionId,
    failedSseSessionId,
    reloadSseDebugSessions,
    sendNextSse,
  };
}
