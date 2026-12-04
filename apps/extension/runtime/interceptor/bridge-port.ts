import type {
  PagePortMessage,
  Rule,
  RuleHit,
  RuleHitSkipReason,
  SseDebugCommandResult,
  SseDebugSession,
} from '@req-freedom/shared';
import {
  isPlainRecord,
  PAGE_MESSAGE_CHANNEL_REQUEST_SOURCE,
  PAGE_PORT_MSG_RULE_HITS,
  PAGE_PORT_MSG_RULES,
  PAGE_PORT_MSG_SSE_COMMAND_RESULT,
  PAGE_PORT_MSG_SSE_SEND_NEXT,
  PAGE_PORT_MSG_SSE_SESSION_OPENED,
  PAGE_PORT_MSG_SSE_SESSION_UPDATED,
  RuleExecutionChannel,
} from '@req-freedom/shared';
import { filterRulesByChannel, findMatchedRules, toSkippedHit } from '@req-freedom/core';

/** MAIN world 内由 bridge 异步推送维护的规则状态。 */
export interface InterceptorRuleState {
  /** 全局总开关状态。 */
  enabled: boolean;
  /** 作用域过滤后下发给当前标签页的生效规则列表。 */
  rules: Rule[];
}

/** 私有端口收到 bridge 下行消息时的回调集合。 */
interface InterceptorBridgeHandlers {
  /** 规则列表或总开关更新后触发。 */
  onRulesUpdated: () => void;
  /** 收到手动 SSE 单步发送命令时触发并返回执行结果。 */
  onSseSendNext: (payload: Record<string, unknown>) => SseDebugCommandResult;
}

/** MAIN world 与 ISOLATED world bridge 通信及规则检索门面。 */
export interface InterceptorBridgePort {
  /** 读取当前页面缓存的规则与开关状态。 */
  getState: () => InterceptorRuleState;
  /** 按 URL + 方法 + 页面补丁通道初筛候选规则。 */
  resolveCandidateRules: (url: string, method: string) => Rule[];
  /** 向桥接脚本上报实际执行或跳过的命中记录。 */
  reportRuleHits: (hits: RuleHit[]) => void;
  /** 上报 Mock 动作的命中记录；传入跳过原因时改写为 skipped。 */
  reportMockHit: (hit: RuleHit | undefined, reason?: RuleHitSkipReason) => void;
  /** 向桥接脚本上报手动 SSE 会话快照。 */
  reportSseSession: (session: SseDebugSession, opened?: boolean) => void;
  /** 建立 MessageChannel 握手并开始监听来自 bridge 的规则与命令。 */
  start: (handlers: InterceptorBridgeHandlers) => void;
}

/**
 * 把相对 URL 转成绝对 URL，便于统一匹配。
 * @param url 原始 URL（可能是相对路径）
 * @returns 绝对 URL；解析失败时原样返回
 */
export function toAbsoluteUrl(url: string): string {
  try {
    return new URL(url, window.location.href).toString();
  } catch {
    return url;
  }
}

/**
 * 创建 MAIN world 私有端口与规则状态容器。
 * @returns 规则检索与跨上下文上报门面
 */
export function createInterceptorBridgePort(): InterceptorBridgePort {
  /** 页面内规则状态（由桥接脚本异步推送，推送到达前为空）。 */
  const state: InterceptorRuleState = { enabled: true, rules: [] };
  /** 用于与 ISOLATED world bridge 建立私有通信的 MessageChannel。 */
  const bridgeChannel = new MessageChannel();
  /** MAIN world 保留、专门收发规则和命中记录的私有端口。 */
  const bridgePort = bridgeChannel.port1;

  /**
   * 通知桥接脚本当前页面实际执行的动作。
   * @param hits 本次执行产生的命中记录
   */
  const reportRuleHits = (hits: RuleHit[]): void => {
    if (hits.length === 0) {
      return;
    }
    /** 通过私有端口上报给 bridge 的命中消息。 */
    const hitMessage: PagePortMessage = { type: PAGE_PORT_MSG_RULE_HITS, hits };
    bridgePort.postMessage(hitMessage);
  };

  /**
   * 上报 Mock 的命中记录。
   *
   * 与限速、改请求体不同，Mock 能否应用要到执行时才知道，因此不随计划一起上报，
   * 由各执行分支在确认结果后调用：传入原因即记为「匹配上但未应用」。
   * @param hit 计划阶段生成的 Mock 命中记录
   * @param reason 无法应用的原因；省略表示已实际应用
   */
  const reportMockHit = (hit: RuleHit | undefined, reason?: RuleHitSkipReason): void => {
    if (!hit) {
      return;
    }
    reportRuleHits([reason ? toSkippedHit(hit, reason) : hit]);
  };

  /**
   * 通过私有端口上报一份可序列化的 SSE 会话快照。
   * @param session 待上报的会话快照
   * @param opened 是否为首次登记
   */
  const reportSseSession = (session: SseDebugSession, opened = false): void => {
    /** 通过私有端口同步给 bridge 的手动 SSE 会话消息。 */
    const sessionMessage: PagePortMessage = {
      type: opened ? PAGE_PORT_MSG_SSE_SESSION_OPENED : PAGE_PORT_MSG_SSE_SESSION_UPDATED,
      session,
    };
    bridgePort.postMessage(sessionMessage);
  };

  /**
   * 将 MAIN world 的命令结果关联到 bridge 创建的请求 ID 并回传。
   * @param commandId bridge 生成的命令 ID
   * @param result MAIN world 的执行结果
   */
  const reportSseCommandResult = (
    commandId: unknown,
    result: SseDebugCommandResult,
  ): void => {
    if (typeof commandId !== 'string') {
      return;
    }
    /** 回传给 bridge 的单步 SSE 命令执行结果消息。 */
    const resultMessage: PagePortMessage = {
      type: PAGE_PORT_MSG_SSE_COMMAND_RESULT,
      commandId,
      result,
    };
    bridgePort.postMessage(resultMessage);
  };

  /**
   * 按 URL + 方法 + 通道初筛命中的页面补丁规则（同步，不含请求体条件）。
   *
   * 请求体条件需要读取请求体后二次过滤，成本较高，故与这一步分离：
   * 无请求体条件时可直接使用初筛结果，避免无谓地读取请求体。
   * @param url 绝对化后的请求 URL
   * @param method 请求方法
   * @returns 命中 URL + 方法的页面补丁规则列表
   */
  const resolveCandidateRules = (url: string, method: string): Rule[] => {
    if (!state.enabled) {
      return [];
    }
    return filterRulesByChannel(
      findMatchedRules(url, method, state.rules),
      RuleExecutionChannel.PagePatch,
    );
  };

  /**
   * 启动私有端口监听并向 ISOLATED world bridge 发起一次握手。
   * @param handlers 规则更新与手动 SSE 命令回调
   */
  const start = (handlers: InterceptorBridgeHandlers): void => {
    // 私有端口只接受 bridge 推送的规则更新与手动 SSE 命令，宿主页无法伪造后续消息。
    bridgePort.onmessage = (event: MessageEvent) => {
      if (!isPlainRecord(event.data)) {
        return;
      }
      /** 私有端口消息载荷。 */
      const payload = event.data;
      /** 私有端口消息类型。 */
      const messageType = payload.type;
      if (messageType === PAGE_PORT_MSG_SSE_SEND_NEXT) {
        reportSseCommandResult(payload.commandId, handlers.onSseSendNext(payload));
        return;
      }
      if (messageType === PAGE_PORT_MSG_RULES) {
        state.enabled = Boolean(payload.enabled);
        state.rules = Array.isArray(payload.rules) ? (payload.rules as Rule[]) : [];
        handlers.onRulesUpdated();
      }
    };
    bridgePort.start();

    // document_start 时只通过 window 暴露一次握手端口，后续消息全部走私有 MessageChannel。
    window.postMessage(
      { source: PAGE_MESSAGE_CHANNEL_REQUEST_SOURCE },
      '*',
      [bridgeChannel.port2],
    );
  };

  return {
    getState: () => state,
    resolveCandidateRules,
    reportRuleHits,
    reportMockHit,
    reportSseSession,
    start,
  };
}
