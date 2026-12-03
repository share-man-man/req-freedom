import { defineContentScript } from 'wxt/utils/define-content-script';
import type {
  DelayAction,
  InsertScriptAction,
  MockResponseAction,
  PagePortMessage,
  Rule,
  RuleHit,
  SseDebugCommandResult,
  SseDebugSession,
  SseEvent,
} from '@req-freedom/shared';
import {
  CACHE_CONTROL_NO_CACHE,
  DEFAULT_MOCK_BODY_TYPE,
  DEFAULT_MOCK_CONTENT_TYPE,
  HTTP_HEADER_CACHE_CONTROL,
  HTTP_HEADER_CONTENT_LENGTH,
  HTTP_HEADER_CONTENT_TYPE,
  HttpMethod,
  InsertScriptCodeType,
  InsertScriptTiming,
  LOG_PREFIX,
  MAX_SSE_DEBUG_SESSIONS_PER_PAGE,
  MOCK_BODY_TYPE_CONTENT_TYPES,
  MockResponseDelivery,
  MockResponseMode,
  NULL_BODY_STATUSES,
  PAGE_MESSAGE_CHANNEL_REQUEST_SOURCE,
  PAGE_PORT_MSG_RULE_HITS,
  PAGE_PORT_MSG_RULES,
  PAGE_PORT_MSG_SSE_COMMAND_RESULT,
  PAGE_PORT_MSG_SSE_SEND_NEXT,
  PAGE_PORT_MSG_SSE_SESSION_OPENED,
  PAGE_PORT_MSG_SSE_SESSION_UPDATED,
  RequestBodyMode,
  RequestBodySourceMode,
  RuleActionType,
  RuleExecutionChannel,
  RuleHitSkipReason,
  SSE_CONTENT_TYPE,
  SseDebugClient,
  SseDebugCommandFailureReason,
  SseDebugSendKind,
  SseDebugSessionStatus,
  SseEndBehavior,
  SseSendMode,
  isForbiddenPageResponseHeader,
  isPlainRecord,
  parseSseDebugSendNextCommand,
} from '@req-freedom/shared';
import {
  applyRequestHeaderModifications,
  filterActionsByType,
  filterRulesByBody,
  filterRulesByChannel,
  findMatchedRules,
  getNetworkRequestDelayMs,
  getNetworkThrottleSettings,
  getTransferDurationMs,
  headerEntriesToRecord,
  mergePageResponseHeaders,
  modifyRequestBody,
  resolveDynamicVariables,
  resolveDynamicVariablesInRecord,
  rulesNeedBody,
  sleep,
  type HeaderEntry,
} from '@req-freedom/core';
import { createRuntimeId } from '@/utils/runtime-id';
import {
  isPassthroughMock,
  resolvePagePlan,
  resolveSyncXhrSkippedHits,
  toSkippedHit,
  type PagePlan,
} from '@/utils/page-plan';
import { createAppliedHit } from '@/utils/rule-hit';
import {
  createManualMockEventSource,
  createManualSseReadableStream,
  createMockEventSource,
  createSseReadableStream,
  getSseEventCount,
} from '@/utils/sse';

/** 动态 Mock 与动态改请求体函数可读取的请求快照。 */
interface DynamicRequestContext {
  /** 请求的绝对 URL。 */
  url: string;
  /** HTTP 方法（大写）。 */
  method: string;
  /** 页面代码在请求发出前设置的请求头。 */
  headers: Record<string, string>;
  /** URL 查询参数；同名参数保留最后一个值。 */
  query: Record<string, string>;
  /** 请求体的文本形式；无法读取的流式请求体回退为空字符串。 */
  body: string;
  /** 请求体为合法 JSON 时的解析结果。 */
  json?: unknown;
}

/**
 * 「基于真实响应」的 Mock 中，动态函数额外获得的响应快照。
 *
 * 仅在 Mock 动作开启 passthrough 时提供；短路 Mock 不产生真实请求，该入参为 undefined。
 */
interface DynamicResponseContext {
  /** 真实响应的最终 URL（重定向后的地址）。 */
  url: string;
  /** HTTP 状态码；网络失败时为 0。 */
  status: number;
  /** HTTP 状态说明。 */
  statusText: string;
  /** 状态码是否落在 2xx。 */
  ok: boolean;
  /** 真实响应头，键为小写 Header 名。 */
  headers: Record<string, string>;
  /** 响应体的文本形式。 */
  body: string;
  /** 响应体为合法 JSON 时的解析结果。 */
  json?: unknown;
}

/** XHR 在 open / setRequestHeader 阶段收集的请求元信息。 */
interface XhrRequestMetadata {
  /** 请求的绝对 URL。 */
  url: string;
  /** open 调用传入的 HTTP 方法。 */
  method: string;
  /** open 调用是否使用异步模式；同步 XHR 无法承载页面补丁的异步处理。 */
  isAsync: boolean;
  /** 页面在 send 前通过 setRequestHeader 缓存的有序请求头列表。 */
  headerEntries: HeaderEntry[];
  /** 是否已经把最终请求头写入当前 XHR 实例，防止重复写入。 */
  headersFlushed: boolean;
}

/** XHR Mock 完成后供只读属性与响应头 API 查询的响应快照。 */
interface XhrMockResponseState {
  /** Mock 请求对应的最终 URL。 */
  url: string;
  /** HTTP 状态码。 */
  status: number;
  /** HTTP 状态说明。 */
  statusText: string;
  /** 已解析动态变量并补齐 Content-Type 的响应头。 */
  headers: Record<string, string>;
  /** Mock 响应体文本。 */
  body: string;
}

/** MAIN world 中真正持有流控制能力的手动 SSE 传输句柄。 */
interface ManualSseTransport {
  /** 立即向当前客户端发送一条事件。 */
  send: (event: SseEvent) => boolean;
  /** 正常关闭当前连接。 */
  close: () => boolean;
}

/** 手动 SSE 会话的页面快照与不可序列化传输句柄。 */
interface ManualSseRuntimeSession {
  /** 可跨上下文传递的状态快照。 */
  snapshot: SseDebugSession;
  /** 只保留在 MAIN world 的流控制句柄。 */
  transport: ManualSseTransport;
}

/**
 * 拦截内容脚本（MAIN world）
 *
 * 在页面自身的 JS 环境中给 fetch / XMLHttpRequest 打补丁，
 * 实现 DNR 无法覆盖的两类能力：返回值 Mock、网络限速模拟。
 * 规则由 bridge.content.ts 通过 document_start 时建立的私有 MessagePort 推送。
 */
export default defineContentScript({
  matches: ['<all_urls>'],
  runAt: 'document_start',
  world: 'MAIN',
  main() {
    /** 页面内规则状态（由桥接脚本异步推送，推送到达前为空） */
    const state = { enabled: true, rules: [] as Rule[] };

    /** 已注入的 InsertScript 规则 ID，防止 storage 变更重推时重复注入 */
    const injectedRuleIds = new Set<string>();

    /** 用于与 ISOLATED world bridge 建立私有通信的 MessageChannel。 */
    const bridgeChannel = new MessageChannel();
    /** MAIN world 保留、专门收发规则和动作计数的私有端口。 */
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

    /** 当前文档内仍可由用户控制的手动 SSE 会话。 */
    const manualSseSessions = new Map<string, ManualSseRuntimeSession>();

    /**
     * 通过私有端口上报一份可序列化的 SSE 会话快照。
     * @param session 待上报的会话
     * @param opened 是否为首次登记
     */
    const reportSseSession = (
      session: ManualSseRuntimeSession,
      opened = false,
    ): void => {
      /** 通过私有端口同步给 bridge 的手动 SSE 会话消息。 */
      const sessionMessage: PagePortMessage = {
        type: opened ? PAGE_PORT_MSG_SSE_SESSION_OPENED : PAGE_PORT_MSG_SSE_SESSION_UPDATED,
        session: session.snapshot,
      };
      bridgePort.postMessage(sessionMessage);
    };

    /**
     * 更新会话快照中的可变字段并上报。
     * @param session 待更新的运行时会话
     * @param changes 本次状态变化
     */
    const updateSseSession = (
      session: ManualSseRuntimeSession,
      changes: Partial<
        Pick<
          SseDebugSession,
          'eventCount' | 'nextEventIndex' | 'status'
        >
      >,
    ): void => {
      session.snapshot = {
        ...session.snapshot,
        ...changes,
      };
      reportSseSession(session);
    };

    /**
     * 关闭并释放一条手动 SSE 会话。
     * @param session 待结束的运行时会话
     * @param status 对客户端可见的最终状态
     * @returns 最终页面会话快照
     */
    const finalizeSseSession = (
      session: ManualSseRuntimeSession,
      status: SseDebugSessionStatus.Completed | SseDebugSessionStatus.Closed,
    ): SseDebugSession => {
      manualSseSessions.delete(session.snapshot.id);
      updateSseSession(session, { status });
      session.transport.close();
      return session.snapshot;
    };

    /**
     * 处理页面消费方主动取消或关闭连接。
     * @param sessionId 被页面关闭的会话 ID
     */
    const handleSseTransportClosed = (sessionId: string): void => {
      /** 仍登记在当前文档内的运行时会话。 */
      const session = manualSseSessions.get(sessionId);
      if (!session) {
        return;
      }
      finalizeSseSession(session, SseDebugSessionStatus.Closed);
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
    const registerSseSession = (
      ruleId: string,
      url: string,
      client: SseDebugClient,
      eventCount: number,
      transport: ManualSseTransport,
    ): ManualSseRuntimeSession => {
      if (manualSseSessions.size >= MAX_SSE_DEBUG_SESSIONS_PER_PAGE) {
        /** 达到上限时优先关闭建立时间最早的活动连接。 */
        const oldestSession = manualSseSessions.values().next().value as
          | ManualSseRuntimeSession
          | undefined;
        if (oldestSession) {
          finalizeSseSession(oldestSession, SseDebugSessionStatus.Closed);
        }
      }
      /** 新会话的建立时间。 */
      const connectedAt = Date.now();
      /** 新建的运行时会话。 */
      const session: ManualSseRuntimeSession = {
        snapshot: {
          id: createRuntimeId(),
          ruleId,
          url,
          client,
          nextEventIndex: 0,
          eventCount,
          status: SseDebugSessionStatus.Connected,
          connectedAt,
        },
        transport,
      };
      manualSseSessions.set(session.snapshot.id, session);
      reportSseSession(session, true);
      return session;
    };

    /**
     * 执行一条经过 bridge 转发的“发送下一条”命令。
     * @param value 私有端口收到的命令字段
     * @returns 可回传给扩展界面的明确执行结果
     */
    const handleSseSendNext = (value: unknown): SseDebugCommandResult => {
      /** 共享协议净化后的单步发送命令。 */
      const command = parseSseDebugSendNextCommand(value);
      if (!command) {
        return { ok: false, reason: SseDebugCommandFailureReason.InvalidCommand };
      }
      /** 命令指向的当前运行时会话。 */
      const session = manualSseSessions.get(command.sessionId);
      if (!session) {
        return { ok: false, reason: SseDebugCommandFailureReason.NotFound };
      }
      /** UI 当前看到的事件游标。 */
      const eventIndex = command.eventIndex;
      if (
        typeof eventIndex !== 'number' ||
        !Number.isInteger(eventIndex) ||
        eventIndex !== session.snapshot.nextEventIndex
      ) {
        return {
          ok: false,
          reason: SseDebugCommandFailureReason.StaleEventIndex,
          session: session.snapshot,
        };
      }
      /** 命令中携带的最新草稿事件。 */
      const event = command.event;
      /** 当前命令发送规则预设事件或完成后的自定义事件。 */
      const sendKind = command.kind;
      /** 命令中携带的最新草稿事件总数。 */
      const eventCount = command.eventCount;
      /** 命令中携带的最新结束行为。 */
      const endBehavior = command.endBehavior;
      /** 预设事件命令是否匹配当前连接状态与游标。 */
      const validPresetCommand =
        sendKind === SseDebugSendKind.Preset &&
        session.snapshot.status === SseDebugSessionStatus.Connected &&
        typeof eventCount === 'number' &&
        Number.isInteger(eventCount) &&
        eventCount > eventIndex;
      /** 保持连接后的自定义事件命令是否保持原有预设事件进度。 */
      const validCustomCommand =
        sendKind === SseDebugSendKind.Custom &&
        session.snapshot.status === SseDebugSessionStatus.KeptOpen &&
        endBehavior === SseEndBehavior.KeepOpen &&
        typeof eventCount === 'number' &&
        Number.isInteger(eventCount) &&
        eventCount === eventIndex &&
        eventCount === session.snapshot.eventCount;
      if (
        (!validPresetCommand && !validCustomCommand) ||
        (endBehavior !== SseEndBehavior.Close &&
          endBehavior !== SseEndBehavior.KeepOpen)
      ) {
        return {
          ok: false,
          reason: SseDebugCommandFailureReason.InvalidCommand,
          session: session.snapshot,
        };
      }

      try {
        if (!session.transport.send(event)) {
          /** 传输层已不可写时用于回传的最终会话快照。 */
          const closedSession = finalizeSseSession(session, SseDebugSessionStatus.Closed);
          return {
            ok: false,
            reason: SseDebugCommandFailureReason.Unavailable,
            session: closedSession,
          };
        }
      } catch {
        /** 写入异常后用于回传的最终会话快照。 */
        const closedSession = finalizeSseSession(session, SseDebugSessionStatus.Closed);
        return {
          ok: false,
          reason: SseDebugCommandFailureReason.Unavailable,
          session: closedSession,
        };
      }

      // EventSource 的同步监听器可能在派发过程中主动 close；此时保留 close 产生的终态。
      if (manualSseSessions.get(session.snapshot.id) !== session) {
        return { ok: true, session: session.snapshot };
      }
      if (sendKind === SseDebugSendKind.Custom) {
        updateSseSession(session, { status: SseDebugSessionStatus.KeptOpen });
        return { ok: true, session: session.snapshot };
      }
      /** 成功发送后的下一条事件下标。 */
      const nextEventIndex = eventIndex + 1;
      if (nextEventIndex >= eventCount) {
        if (endBehavior === SseEndBehavior.KeepOpen) {
          updateSseSession(session, {
            nextEventIndex,
            status: SseDebugSessionStatus.KeptOpen,
          });
          return { ok: true, session: session.snapshot };
        }
        updateSseSession(session, { nextEventIndex });
        return {
          ok: true,
          session: finalizeSseSession(session, SseDebugSessionStatus.Completed),
        };
      }
      updateSseSession(session, {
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
    const isManualSseRuleActive = (ruleId: string): boolean =>
      state.enabled &&
      state.rules.some(
        (rule) =>
          rule.id === ruleId &&
          rule.actions.some(
            (action) =>
              action.type === RuleActionType.MockResponse &&
              action.delivery === MockResponseDelivery.Sse &&
              action.sseSendMode === SseSendMode.Manual,
          ),
      );

    /**
     * 关闭已经不再由有效手动 SSE 规则支撑的页面会话。
     * @returns 无返回值
     */
    const closeInvalidSseSessions = (): void => {
      for (const session of [...manualSseSessions.values()]) {
        if (!isManualSseRuleActive(session.snapshot.ruleId)) {
          finalizeSseSession(session, SseDebugSessionStatus.Closed);
        }
      }
    };

    /**
     * 将 MAIN world 的命令结果关联到 bridge 创建的请求 ID。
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
        reportSseCommandResult(payload.commandId, handleSseSendNext(payload));
        return;
      }
      if (messageType === PAGE_PORT_MSG_RULES) {
        state.enabled = Boolean(payload.enabled);
        state.rules = Array.isArray(payload.rules) ? (payload.rules as Rule[]) : [];
        closeInvalidSseSessions();
        // 规则到达后按需注入命中当前页面的脚本 / 样式
        applyInsertScripts();
      }
    };
    bridgePort.start();

    // document_start 时只通过 window 暴露一次握手端口，后续消息全部走私有 MessageChannel。
    window.postMessage(
      { source: PAGE_MESSAGE_CHANNEL_REQUEST_SOURCE },
      '*',
      [bridgeChannel.port2],
    );

    // 文档失效时释放所有暂停中的流控制器；最终状态尽力通过尚存的私有端口上报。
    window.addEventListener(
      'pagehide',
      () => {
        for (const session of [...manualSseSessions.values()]) {
          finalizeSseSession(session, SseDebugSessionStatus.Closed);
        }
      },
      { once: true },
    );

    // ---------- InsertScript 脚本 / 样式注入 ----------

    /**
     * 把一条 InsertScript 规则的代码注入当前页面
     *
     * CSS 走 <style>，JS 走 <script>（注入后代码同步执行，随即移除标签保持 DOM 干净）。
     * document_start 阶段 document.head 可能尚未生成，回落到 documentElement。
     * @param rule 注入规则
     */
    const injectCode = (rule: InsertScriptAction): void => {
      /** 注入挂载点：优先 head，document_start 早期回落到 documentElement */
      const mount = document.head ?? document.documentElement;
      if (rule.codeType === InsertScriptCodeType.Css) {
        /** 承载样式的 style 元素 */
        const style = document.createElement('style');
        style.textContent = rule.code;
        mount.appendChild(style);
        return;
      }
      /** 承载脚本的 script 元素 */
      const script = document.createElement('script');
      script.textContent = rule.code;
      mount.appendChild(script);
      script.remove();
    };

    /**
     * 找出命中当前页面 URL 的 InsertScript 规则并按时机注入
     *
     * 每条规则每次页面加载只注入一次（injectedRuleIds 去重）；
     * document_end 且 DOM 未就绪时，延后到 DOMContentLoaded 再注入。
     */
    const applyInsertScripts = (): void => {
      if (!state.enabled) {
        return;
      }
      /** 命中当前页面 URL 的全部规则 */
      const matched = filterRulesByChannel(
        findMatchedRules(window.location.href, HttpMethod.Get, state.rules),
        RuleExecutionChannel.PagePatch,
      );
      for (const action of filterActionsByType(matched, RuleActionType.InsertScript)) {
        /** 当前注入动作所属的业务规则。 */
        const ownerRule = matched.find((rule) => rule.actions.includes(action));
        if (!ownerRule) {
          continue;
        }
        /** 注入动作唯一 ID，由规则 ID 与动作类型拼接而成。 */
        const actionId = `${ownerRule.id}:${action.type}`;
        if (injectedRuleIds.has(actionId)) {
          continue;
        }
        // 立即标记，避免重推时重复注入或重复挂载 DOMContentLoaded 监听
        injectedRuleIds.add(actionId);
        /**
         * 注入完成后上报一条命中；注入本身就是执行，无需二次推导。
         */
        const injectAndReport = (): void => {
          injectCode(action);
          reportRuleHits([
            createAppliedHit(ownerRule.id, action.type, {
              url: window.location.href,
              method: HttpMethod.Get,
              at: Date.now(),
            }),
          ]);
        };
        if (action.timing === InsertScriptTiming.DocumentEnd && document.readyState === 'loading') {
          document.addEventListener('DOMContentLoaded', injectAndReport, { once: true });
        } else {
          injectAndReport();
        }
      }
    };

    /**
     * 按 URL + 方法 + 通道初筛命中的页面补丁规则（同步，不含请求体条件）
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
     * 把相对 URL 转成绝对 URL，便于统一匹配
     * @param url 原始 URL（可能是相对路径）
     * @returns 绝对 URL；解析失败时原样返回
     */
    const toAbsoluteUrl = (url: string): string => {
      try {
        return new URL(url, window.location.href).toString();
      } catch {
        return url;
      }
    };

    /**
     * 尽可能计算请求体字节数，以便在发送前模拟上行带宽。
     * 流式请求体和 FormData 的 multipart 编码由浏览器生成，无法在不消费请求体的前提下精确获知，故回退为 0。
     * @param body 任意形式的请求体
     * @returns 可确定的请求体字节数；未知时返回 0
     */
    const getRequestBodyByteLength = (body: unknown): number => {
      if (typeof body === 'string') {
        return new TextEncoder().encode(body).byteLength;
      }
      if (body instanceof Blob) {
        return body.size;
      }
      if (body instanceof ArrayBuffer) {
        return body.byteLength;
      }
      if (ArrayBuffer.isView(body)) {
        return body.byteLength;
      }
      if (body instanceof URLSearchParams) {
        return new TextEncoder().encode(body.toString()).byteLength;
      }
      return 0;
    };

    /**
     * 获取 fetch 请求体大小。Request 输入的 body 不可重复读取，优先使用其 Content-Length 头作保守估计。
     * @param input fetch 的第一个参数
     * @param init fetch 的可选初始化参数
     * @returns 可确定的请求体字节数；未知时返回 0
     */
    const getFetchBodyByteLength = (input: RequestInfo | URL, init?: RequestInit): number => {
      if (init?.body !== undefined) {
        return getRequestBodyByteLength(init.body);
      }
      if (input instanceof Request) {
        /** 请求头中声明的请求体大小。 */
        const contentLength = Number(input.headers.get(HTTP_HEADER_CONTENT_LENGTH));
        return Number.isFinite(contentLength) && contentLength > 0 ? contentLength : 0;
      }
      return 0;
    };

    /**
     * 读取 fetch 请求体的文本形式，供 JSON 深合并使用。
     * init.body 优先（字符串直取，其余借 Response 解码）；否则回落到 Request 输入的克隆体，避免消费原请求。
     * @param input fetch 的第一个参数
     * @param init fetch 的可选初始化参数
     * @returns 请求体文本；无法读取时返回空串
     */
    const readFetchBodyText = async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ): Promise<string> => {
      if (init?.body != null) {
        if (typeof init.body === 'string') {
          return init.body;
        }
        try {
          return await new Response(init.body as BodyInit).text();
        } catch {
          return '';
        }
      }
      if (input instanceof Request) {
        try {
          // 克隆后再读，保证原始 Request 的 body 不被消费
          return await input.clone().text();
        } catch {
          return '';
        }
      }
      return '';
    };

    /**
     * 读取 XHR 请求体的文本形式，供 JSON 深合并使用。
     * @param body send 收到的请求体
     * @returns 请求体文本；无法读取（如 Document）时返回空串
     */
    const readXhrBodyText = async (
      body?: Document | XMLHttpRequestBodyInit | null,
    ): Promise<string> => {
      if (body == null) {
        return '';
      }
      if (typeof body === 'string') {
        return body;
      }
      try {
        return await new Response(body as BodyInit).text();
      } catch {
        return '';
      }
    };

    /**
     * 将 Headers 转为可安全传给动态 Mock 函数的普通对象。
     * @param headers 浏览器 Headers 对象
     * @returns 小写 Header 名称与值组成的普通对象
     */
    const headersToRecord = (headers: Headers): Record<string, string> => {
      /** 动态函数可读取的请求头映射。 */
      const record: Record<string, string> = {};
      headers.forEach((value, name) => {
        record[name] = value;
      });
      return record;
    };

    /**
     * 构造传给动态函数的请求快照。
     * @param url 请求的绝对 URL
     * @param method HTTP 方法
     * @param headers 请求头映射
     * @param body 请求体文本
     * @returns 供用户函数读取的请求信息
     */
    const createDynamicRequestContext = (
      url: string,
      method: string,
      headers: Record<string, string>,
      body: string,
    ): DynamicRequestContext => {
      /** 当前 URL 的查询参数映射。 */
      const query: Record<string, string> = {};
      try {
        /** 解析后的请求 URL。 */
        const parsedUrl = new URL(url, window.location.href);
        parsedUrl.searchParams.forEach((value, name) => {
          query[name] = value;
        });
      } catch {
        // URL 已在匹配前绝对化；这里仅防御性回退为空查询参数。
      }
      /** 当请求体为合法 JSON 时供用户函数直接使用的解析值。 */
      let json: unknown;
      try {
        json = body ? JSON.parse(body) : undefined;
      } catch {
        // 非 JSON 请求体是正常情况，仍通过 body 原文提供给用户函数。
      }
      return {
        url,
        method: method.toUpperCase(),
        headers,
        query,
        body,
        ...(json === undefined ? {} : { json }),
      };
    };

    /**
     * 运行动态 Mock 函数并将返回值转换为响应体文本。
     *
     * 用户代码刻意在 MAIN world 执行，以便拥有与页面脚本一致的上下文；只应执行用户信任的代码。
     * 基于真实响应改写时，函数异常或未返回值都保留真实响应体，避免一处笔误就把页面数据打空；
     * 短路 Mock 没有可回退的真实响应，仍以结构化错误对象暴露问题。
     * @param rule 命中的动态 Mock 规则
     * @param request 传入用户代码的请求快照
     * @param response 「基于真实响应」模式下的真实响应快照；短路 Mock 为 undefined
     * @returns 字符串响应体；对象与其他 JSON 值会自动序列化
     */
    const executeDynamicMock = async (
      rule: MockResponseAction,
      request: DynamicRequestContext,
      response?: DynamicResponseContext,
    ): Promise<string> => {
      try {
        // 用户代码是一个完整函数（如 function mock(req, res){...}）；括号包成函数表达式后立即调用，兼容普通与 async 函数
        const execute = new Function(
          'req',
          'res',
          `"use strict"; return (\n${rule.functionCode ?? ''}\n)(req, res);`,
        ) as (req: DynamicRequestContext, res?: DynamicResponseContext) => Promise<unknown>;
        /** 用户函数返回的原始值。 */
        const result = await execute(request, response);
        if (typeof result === 'string') {
          return result;
        }
        // 基于真实响应时，不返回值约定为「不改写」，与动态改请求体的语义保持一致
        if (result === undefined && response) {
          return response.body;
        }
        /** JSON.stringify(undefined) 会返回 undefined，响应体应稳定回退为空文本。 */
        const serialized = JSON.stringify(result);
        return serialized ?? '';
      } catch (error) {
        /** 便于开发者在页面控制台定位函数执行错误。 */
        const message = error instanceof Error ? error.message : String(error);
        console.error(`${LOG_PREFIX} 动态 Mock 函数执行失败：`, error);
        if (response) {
          return response.body;
        }
        return JSON.stringify({ error: 'ReqFreedom dynamic mock execution failed', message });
      }
    };

    /**
     * 根据 Mock 规则生成响应体；静态模式不执行任何用户代码。
     * @param rule 命中的 Mock 规则
     * @param request 动态模式使用的请求快照
     * @returns 可直接传给 Response / XHR 的响应体文本
     */
    const resolveMockBody = async (
      rule: MockResponseAction,
      request: DynamicRequestContext,
    ): Promise<string> =>
      rule.mode === MockResponseMode.Dynamic
        ? executeDynamicMock(rule, request)
        : resolveDynamicVariables(rule.body);

    /**
     * 构造传给动态函数的响应快照。
     * @param url 真实响应的最终 URL
     * @param status HTTP 状态码
     * @param statusText HTTP 状态说明
     * @param headers 真实响应头（键为小写 Header 名）
     * @param body 响应体文本
     * @returns 供用户函数读取的响应信息
     */
    const createDynamicResponseContext = (
      url: string,
      status: number,
      statusText: string,
      headers: Record<string, string>,
      body: string,
    ): DynamicResponseContext => {
      /** 当响应体为合法 JSON 时供用户函数直接使用的解析值。 */
      let json: unknown;
      try {
        json = body ? JSON.parse(body) : undefined;
      } catch {
        // 非 JSON 响应体是正常情况，仍通过 body 原文提供给用户函数。
      }
      return {
        url,
        status,
        statusText,
        ok: status >= 200 && status < 300,
        headers,
        body,
        ...(json === undefined ? {} : { json }),
      };
    };

    /**
     * 把 XHR 的原始响应头文本解析成普通对象。
     * @param raw getAllResponseHeaders 返回的 CRLF 分隔文本
     * @returns 小写 Header 名与值组成的映射
     */
    const parseRawResponseHeaders = (raw: string): Record<string, string> => {
      /** 解析后的响应头映射。 */
      const record: Record<string, string> = {};
      for (const line of raw.split('\r\n')) {
        /** Header 名与值的分隔位置。 */
        const separatorIndex = line.indexOf(':');
        if (separatorIndex <= 0) {
          continue;
        }
        record[line.slice(0, separatorIndex).trim().toLowerCase()] = line.slice(separatorIndex + 1).trim();
      }
      return record;
    };

    /**
     * 构造 Fetch 与 XHR 共用的 Mock 响应头。
     * @param rule 命中的 Mock 动作
     * @returns 补齐默认 Content-Type 并解析动态变量后的响应头
     */
    const buildMockResponseHeaders = (rule: MockResponseAction): Record<string, string> => {
      /** 静态模式按响应体类型推导 Content-Type，动态模式回落到默认 JSON。 */
      const contentType =
        rule.delivery === MockResponseDelivery.Sse
          ? SSE_CONTENT_TYPE
          : rule.mode === MockResponseMode.Static
          ? MOCK_BODY_TYPE_CONTENT_TYPES[rule.bodyType ?? DEFAULT_MOCK_BODY_TYPE]
          : DEFAULT_MOCK_CONTENT_TYPE;
      /** 解析动态变量后的显式响应头。 */
      const resolvedHeaders = rule.responseHeaders
        ? resolveDynamicVariablesInRecord(rule.responseHeaders)
        : {};
      /** 显式配置的 Content-Type，忽略 Header 名大小写。 */
      const explicitContentType = Object.entries(resolvedHeaders).find(
        ([name]) => name.toLowerCase() === HTTP_HEADER_CONTENT_TYPE,
      )?.[1];
      /** 过滤空白头名与受保护响应头、并移除不同大小写 Content-Type 后的其余响应头。 */
      const remainingHeaders = Object.fromEntries(
        Object.entries(resolvedHeaders)
          .map(([name, value]) => [name.trim(), value] as const)
          .filter(
            ([name]) =>
              name !== '' &&
              !isForbiddenPageResponseHeader(name) &&
              name.toLowerCase() !== HTTP_HEADER_CONTENT_TYPE,
          ),
      );
      return {
        ...remainingHeaders,
        ...(rule.delivery === MockResponseDelivery.Sse &&
        !Object.keys(remainingHeaders).some(
          (name) => name.toLowerCase() === HTTP_HEADER_CACHE_CONTROL,
        )
          ? { 'Cache-Control': CACHE_CONTROL_NO_CACHE }
          : {}),
        'Content-Type':
          rule.delivery === MockResponseDelivery.Sse
            ? contentType
            : explicitContentType ?? contentType,
      };
    };

    /**
     * 执行动态改请求体函数并将返回值转换为最终请求体文本。
     *
     * 函数异常、未返回值或无法序列化时均保留原请求体，避免调试规则意外发送空请求。
     * @param functionCode 用户填写的完整 JavaScript 函数（如 function modify(req){...}）
     * @param request 传入用户代码的请求快照
     * @param originalBody 原始请求体文本
     * @returns 最终要发送的请求体文本
     */
    const executeDynamicRequestBody = async (
      functionCode: string,
      request: DynamicRequestContext,
      originalBody: string,
    ): Promise<string> => {
      try {
        // 用户代码是一个完整函数；括号包成函数表达式后立即以 req 调用，兼容普通与 async 函数
        const execute = new Function(
          'req',
          `"use strict"; return (\n${functionCode}\n)(req);`,
        ) as (req: DynamicRequestContext) => Promise<unknown>;
        /** 用户函数返回的原始值。 */
        const result = await execute(request);
        if (result === undefined) {
          return originalBody;
        }
        if (typeof result === 'string') {
          return result;
        }
        /** 对象与其他 JSON 值使用标准序列化，无法序列化时回退原请求体。 */
        const serialized = JSON.stringify(result);
        return serialized ?? originalBody;
      } catch (error) {
        console.error(`${LOG_PREFIX} 动态改请求体函数执行失败：`, error);
        return originalBody;
      }
    };

    /**
     * 获取 fetch 实际会使用的 HTTP 方法。
     * @param input fetch 的第一个参数
     * @param init fetch 的可选初始化参数
     * @returns 大写 HTTP 方法
     */
    const getFetchMethod = (input: RequestInfo | URL, init?: RequestInit): string =>
      (init?.method ?? (input instanceof Request ? input.method : HttpMethod.Get)).toUpperCase();

    /**
     * 将普通响应头键值表安全转为浏览器 Headers 对象，跳过受保护头与非法条目。
     * @param record 响应头键值映射
     * @returns 可直接传给 Response 构造器的 Headers 对象
     */
    const toBrowserHeaders = (record: Readonly<Record<string, string>>): Headers => {
      /** 最终写入 Response 的浏览器 Headers 实例。 */
      const headers = new Headers();
      for (const [name, value] of Object.entries(record)) {
        /** 清理首尾空白后的响应头名称。 */
        const trimmedName = name.trim();
        if (!trimmedName || isForbiddenPageResponseHeader(trimmedName)) {
          continue;
        }
        try {
          headers.set(trimmedName, value);
        } catch {
          // 忽略包含非法字符的响应头条目，避免单条配置错误导致整个 Mock 响应构造失败。
        }
      }
      return headers;
    };

    /**
     * 在「基于真实响应改写」模式下，把规则配置的响应头覆盖或追加到真实 fetch 响应头上。
     * @param realHeaders 服务端返回的原始 Headers
     * @param overrides 规则配置的附加响应头
     * @returns 合并后的 Headers 对象
     */
    const buildPassthroughFetchHeaders = (
      realHeaders: Headers,
      overrides: Readonly<Record<string, string>> | undefined,
    ): Headers => {
      /** 克隆自真实响应的 Headers 副本。 */
      const merged = new Headers(realHeaders);
      if (!overrides) {
        return merged;
      }
      /** 解析动态变量后的附加响应头映射。 */
      const resolved = resolveDynamicVariablesInRecord(overrides);
      for (const [name, value] of Object.entries(resolved)) {
        /** 清理首尾空白后的响应头名称。 */
        const trimmedName = name.trim();
        if (!trimmedName || isForbiddenPageResponseHeader(trimmedName)) {
          continue;
        }
        try {
          merged.set(trimmedName, value);
        } catch {
          // 忽略浏览器拒绝的响应头名称或值，保持其余响应头正常生效。
        }
      }
      return merged;
    };

    /**
     * 获取 fetch 实际会使用的请求头。
     *
     * 遵循 Fetch 规范：当 init.headers 显式提供时整体替代 Request 输入自带的 headers，
     * 避免改写请求头时把调用方刻意移除的 Request 原头重新带回来。
     * @param input fetch 的第一个参数
     * @param init fetch 的可选初始化参数
     * @returns 当前 fetch 实际使用的 Headers 对象
     */
    const getFetchHeaders = (input: RequestInfo | URL, init?: RequestInit): Headers =>
      new Headers(
        init?.headers !== undefined
          ? init.headers
          : input instanceof Request
            ? input.headers
            : undefined,
      );

    /**
     * 将浏览器 Headers 转换为可供核心引擎改写的有序请求头列表。
     * @param headers 浏览器 Headers 对象
     * @returns 有序请求头条目数组
     */
    const headersToEntries = (headers: Headers): HeaderEntry[] => {
      /** 转换得到的请求头条目数组。 */
      const entries: HeaderEntry[] = [];
      headers.forEach((value, name) => {
        entries.push({ name, value });
      });
      return entries;
    };

    /**
     * 将改写后的有序请求头列表组装为浏览器 Headers 对象。
     * @param entries 有序请求头列表
     * @returns 可传给 fetch 的 Headers 实例
     */
    const entriesToBrowserHeaders = (entries: readonly HeaderEntry[]): Headers => {
      /** 最终写入 fetch init 的浏览器 Headers 实例。 */
      const headers = new Headers();
      for (const entry of entries) {
        try {
          headers.append(entry.name, entry.value);
        } catch {
          // 忽略包含非法字符的请求头条目，不影响其余请求头正常发送。
        }
      }
      return headers;
    };

    /**
     * 包装 Response 的响应流，按下行带宽逐块交付给页面代码。
     * @param response 原始响应
     * @param rule 命中的网络限速规则
     * @returns 未配置下行带宽时返回原响应，否则返回受限速的响应副本
     */
    const throttleResponse = (response: Response, rule: DelayAction | undefined): Response => {
      if (!rule || !response.body) {
        return response;
      }
      /** 命中规则实际生效的网络参数。 */
      const settings = getNetworkThrottleSettings(rule);
      if (settings.downloadKbps === 0) {
        return response;
      }
      /** 原始响应流的读取器。 */
      const reader = response.body.getReader();
      /** 用于计算累计下行耗时的开始时间。 */
      const startedAt = performance.now();
      /** 已交付给页面的累计字节数。 */
      let deliveredBytes = 0;
      /** 按带宽节奏向页面交付数据的流。 */
      const stream = new ReadableStream<Uint8Array>({
        async pull(controller) {
          /** 从原始网络流读到的下一段数据。 */
          const result = await reader.read();
          if (result.done) {
            controller.close();
            return;
          }
          deliveredBytes += result.value.byteLength;
          /** 以累计字节数计算的目标交付时间。 */
          const targetElapsedMs = getTransferDurationMs(deliveredBytes, settings.downloadKbps);
          /** 当前交付还需等待的时长，负值代表读取本身已消耗足够时间。 */
          const waitMs = Math.max(0, targetElapsedMs - (performance.now() - startedAt));
          await sleep(waitMs);
          controller.enqueue(result.value);
        },
        async cancel(reason) {
          await reader.cancel(reason);
        },
      });
      /** 保留原响应元数据的受限速响应。 */
      const throttledResponse = new Response(stream, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      });
      // Response 构造器无法接收 url / type / redirected；显式覆盖以保持调用方可观察到的元数据不变。
      Object.defineProperties(throttledResponse, {
        url: { value: response.url },
        type: { value: response.type },
        redirected: { value: response.redirected },
      });
      return throttledResponse;
    };

    // ---------- fetch 补丁 ----------

    /** 页面原始 fetch，补丁未命中时回落使用 */
    const originalFetch = window.fetch.bind(window);

    /**
     * 按请求改写计划算出最终要传给原始 fetch 的初始化参数及生效请求头。
     *
     * 未命中请求头或请求体改写时原样返回 init；若命中请求头改写，先改写请求头再把最新头传给动态请求体函数。
     * @param modifyRequestHeaders 命中的请求头修改项列表
     * @param modifyRequestBodyRule 命中的请求体改写配置
     * @param input fetch 的第一个参数
     * @param init fetch 的可选初始化参数
     * @param url 绝对化后的请求 URL
     * @param method 本次请求实际使用的 HTTP 方法
     * @returns 最终 fetch 初始化参数及可供动态函数读取的请求头快照
     */
    const resolveFetchRequest = async (
      modifyRequestHeaders: PagePlan['modifyRequestHeaders'],
      modifyRequestBodyRule: PagePlan['modifyRequestBody'],
      input: RequestInfo | URL,
      init: RequestInit | undefined,
      url: string,
      method: string,
    ): Promise<{
      /** 最终传给原始 fetch 的初始化参数。 */
      init: RequestInit | undefined;
      /** 应用请求头改写后的请求头快照。 */
      headers: Record<string, string>;
    }> => {
      /** 页面原本准备发送的有序请求头列表。 */
      const baseEntries = headersToEntries(getFetchHeaders(input, init));
      /** 是否需要对请求头执行改写。 */
      const hasHeaderModifications =
        modifyRequestHeaders !== undefined && modifyRequestHeaders.length > 0;
      /** 应用请求头改写后的有序请求头列表。 */
      const nextEntries = hasHeaderModifications
        ? applyRequestHeaderModifications(
            baseEntries,
            modifyRequestHeaders,
            resolveDynamicVariables,
          )
        : baseEntries;
      /** 应用请求头改写后的请求头快照。 */
      const effectiveHeaders = headerEntriesToRecord(nextEntries);
      /** 是否需要对请求体执行改写。 */
      const shouldModifyBody =
        modifyRequestBodyRule !== undefined && method !== HttpMethod.Get && method !== HttpMethod.Head;
      if (!hasHeaderModifications && !shouldModifyBody) {
        return { init, headers: effectiveHeaders };
      }
      /** 需要叠加回原始 fetch init 的变更字段。 */
      const nextInit: RequestInit = { ...init };
      if (hasHeaderModifications) {
        // 即使 input 是 Request，显式传入 init.headers 也会按 Fetch 规范完整替换其请求头，保证 Remove 生效。
        nextInit.headers = entriesToBrowserHeaders(nextEntries);
      }
      if (shouldModifyBody && modifyRequestBodyRule) {
        /** 原始请求体文本；静态 Replace 无需读取，JSON 深合并与动态模式需要。 */
        const originalBody =
          modifyRequestBodyRule.sourceMode === RequestBodySourceMode.Dynamic ||
          modifyRequestBodyRule.mode === RequestBodyMode.MergeJson
            ? await readFetchBodyText(input, init)
            : '';
        /** 按规则改写后的最终请求体文本。 */
        const nextBody =
          modifyRequestBodyRule.sourceMode === RequestBodySourceMode.Dynamic
            ? await executeDynamicRequestBody(
                modifyRequestBodyRule.functionCode ?? '',
                createDynamicRequestContext(url, method, effectiveHeaders, originalBody),
                originalBody,
              )
            : modifyRequestBody(
                modifyRequestBodyRule.mode,
                resolveDynamicVariables(modifyRequestBodyRule.content),
                originalBody,
              );
        nextInit.body = nextBody;
      }
      return { init: nextInit, headers: effectiveHeaders };
    };

    window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      /** 请求 URL（统一为字符串） */
      const url = toAbsoluteUrl(
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url,
      );
      /** 当前 fetch 实际使用的 HTTP 方法。 */
      const method = getFetchMethod(input, init);
      /** URL + 方法初筛命中的页面补丁规则。 */
      const candidateRules = resolveCandidateRules(url, method);
      // 含请求体匹配条件时，读取一次请求体后按条件二次过滤；否则沿用初筛结果，避免多余读取
      const activeRules = rulesNeedBody(candidateRules)
        ? filterRulesByBody(candidateRules, await readFetchBodyText(input, init))
        : candidateRules;
      /** 本次请求的执行计划；命中记录与执行动作同源，不再事后推导。 */
      const plan = resolvePagePlan(activeRules, url, method, Date.now());
      const {
        mock: mockRule,
        delay: delayRule,
        modifyRequestHeaders,
        modifyRequestBody: modifyRequestBodyRule,
      } = plan;
      // 限速与请求改写计划成立即执行，可立即上报；Mock 等确认结果后再报
      reportRuleHits(plan.hits);

      // 关键步骤：在请求实际发出前模拟网络往返延迟与上行传输时间
      if (delayRule) {
        /** 由请求体大小和网络档位共同计算的请求前等待时间。 */
        const requestDelayMs = getNetworkRequestDelayMs(
          delayRule,
          getFetchBodyByteLength(input, init),
        );
        await sleep(requestDelayMs);
      }

      // 关键步骤：基于真实响应的 Mock 仍会发出真实请求，把响应体交给动态函数改写并叠加自定义响应头
      if (mockRule && isPassthroughMock(mockRule)) {
        await sleep(mockRule.delayMs ?? 0);
        /** 在真实请求发出前读取原始请求体，避免 Request 的 body 被消费后无法克隆。 */
        const originalRequestBody = await readFetchBodyText(input, init);
        /** 应用请求头与请求体改写后的真实 fetch 参数及生效请求头。 */
        const resolvedRequest = await resolveFetchRequest(
          modifyRequestHeaders,
          modifyRequestBodyRule,
          input,
          init,
          url,
          method,
        );
        /** 供动态 Mock 函数读取的请求快照（携带请求改写后的最终请求头与原始/改写后请求体）。 */
        const requestContext = createDynamicRequestContext(
          url,
          method,
          resolvedRequest.headers,
          typeof resolvedRequest.init?.body === 'string'
            ? resolvedRequest.init.body
            : originalRequestBody,
        );
        /** 真实网络响应（已应用请求头与请求体改写）。 */
        const realResponse = await originalFetch(input, resolvedRequest.init);
        // 不透明响应（no-cors / opaqueredirect）读不到 body 也无法重建，原样放行
        if (realResponse.type === 'opaque' || realResponse.type === 'opaqueredirect' || realResponse.status === 0) {
          reportMockHit(plan.mockHit, RuleHitSkipReason.OpaqueResponse);
          return throttleResponse(realResponse, delayRule);
        }
        /** 真实响应体文本；读取失败时按空串处理，交由动态函数决定如何降级。 */
        const originalResponseBody = await realResponse.text().catch(() => '');
        /** 动态函数改写后的响应体。 */
        const mockBody = await executeDynamicMock(
          mockRule,
          requestContext,
          createDynamicResponseContext(
            realResponse.url,
            realResponse.status,
            realResponse.statusText,
            headersToRecord(realResponse.headers),
            originalResponseBody,
          ),
        );
        /** 沿用真实响应状态码、叠加自定义响应头并替换响应体的最终响应。 */
        const response = new Response(
          NULL_BODY_STATUSES.has(realResponse.status) ? null : mockBody,
          {
            status: realResponse.status,
            statusText: realResponse.statusText,
            headers: buildPassthroughFetchHeaders(realResponse.headers, mockRule.responseHeaders),
          },
        );
        // Response 构造器无法接收 url / redirected；显式覆盖以保持调用方可观察到的元数据不变。
        Object.defineProperties(response, {
          url: { value: realResponse.url },
          redirected: { value: realResponse.redirected },
        });
        reportMockHit(plan.mockHit);
        return throttleResponse(response, delayRule);
      }

      // 关键步骤：命中 Mock 时直接构造响应，不发起真实请求
      if (mockRule) {
        // 短路 Mock 必定应用：响应完全由规则构造，没有会失败的执行环节
        reportMockHit(plan.mockHit);
        await sleep(mockRule.delayMs ?? 0);
        if (mockRule.delivery === MockResponseDelivery.Sse) {
          /** 命中 Mock 动作所属的业务规则 ID。 */
          const ruleId = plan.mockHit?.ruleId;
          if (mockRule.sseSendMode === SseSendMode.Manual && ruleId) {
            /** 流取消回调需要在句柄创建后补齐的运行时会话。 */
            let session: ManualSseRuntimeSession | undefined;
            /** 只接受调试命令写入的手动 SSE 字节流。 */
            const manualStream = createManualSseReadableStream(resolveDynamicVariables, {
              onCancel: () => {
                if (session) {
                  handleSseTransportClosed(session.snapshot.id);
                }
              },
            });
            if (!isManualSseRuleActive(ruleId)) {
              manualStream.close();
              /** 规则在响应延迟期间失效时直接返回一个已正常结束的 SSE 响应。 */
              const response = new Response(manualStream.stream, {
                status: mockRule.statusCode,
                statusText: mockRule.statusText,
                headers: toBrowserHeaders(buildMockResponseHeaders(mockRule)),
              });
              return throttleResponse(response, delayRule);
            }
            session = registerSseSession(
              ruleId,
              url,
              SseDebugClient.Fetch,
              getSseEventCount(mockRule),
              manualStream,
            );
            /** 包装手动 SSE 流的 Mock 响应。 */
            const response = new Response(manualStream.stream, {
              status: mockRule.statusCode,
              statusText: mockRule.statusText,
              headers: toBrowserHeaders(buildMockResponseHeaders(mockRule)),
            });
            return throttleResponse(response, delayRule);
          }
          /** 自动 SSE Mock 按事件等待时间逐块交付，避免把事件列表缓冲成普通文本。 */
          const response = new Response(
            createSseReadableStream(mockRule, resolveDynamicVariables),
            {
              status: mockRule.statusCode,
              statusText: mockRule.statusText,
              headers: toBrowserHeaders(buildMockResponseHeaders(mockRule)),
            },
          );
          return throttleResponse(response, delayRule);
        }
        /** 动态模式读取请求快照后生成响应；静态模式使用配置中的 body 并解析其中的动态变量。 */
        const mockBody =
          mockRule.mode === MockResponseMode.Dynamic
            ? await resolveMockBody(
                mockRule,
                createDynamicRequestContext(
                  url,
                  method,
                  headersToRecord(getFetchHeaders(input, init)),
                  await readFetchBodyText(input, init),
                ),
              )
            : resolveDynamicVariables(mockRule.body);
        /** 按网络限速规则交付 Mock 响应，确保 Mock 与真实请求具有一致的弱网表现。 */
        const response = new Response(mockBody, {
          status: mockRule.statusCode,
          statusText: mockRule.statusText,
          headers: toBrowserHeaders(buildMockResponseHeaders(mockRule)),
        });
        return throttleResponse(response, delayRule);
      }

      // 关键步骤：命中请求改写规则时，在真实请求发出前改写请求头和/或请求体（短路 Mock 不发真实请求，故置于其后）
      if (
        (modifyRequestHeaders && modifyRequestHeaders.length > 0) ||
        (modifyRequestBodyRule && method !== HttpMethod.Get && method !== HttpMethod.Head)
      ) {
        /** 请求头与请求体已按规则改写的最终 fetch 参数。 */
        const resolvedRequest = await resolveFetchRequest(
          modifyRequestHeaders,
          modifyRequestBodyRule,
          input,
          init,
          url,
          method,
        );
        /** 改写请求后拿到的真实网络响应。 */
        const response = await originalFetch(input, resolvedRequest.init);
        return throttleResponse(response, delayRule);
      }

      /** 真实网络响应在响应流层面按下行带宽向页面交付。 */
      const response = await originalFetch(input, init);
      return throttleResponse(response, delayRule);
    };

    // ---------- EventSource 补丁 ----------

    /** 页面原始 EventSource 构造器，未命中 SSE Mock 时完整回落原生实现。 */
    const OriginalEventSource = window.EventSource;
    /** 仅在命中 SSE Mock 时返回本地事件源的代理构造器。 */
    const PatchedEventSource = new Proxy(OriginalEventSource, {
      construct(target, args) {
        /** 构造器收到的原始 URL。 */
        const rawUrl = args[0] as string | URL;
        /** 绝对化后的事件流 URL。 */
        const url = toAbsoluteUrl(rawUrl.toString());
        /** EventSource 的可选初始化参数。 */
        const eventSourceInit = args[1] as EventSourceInit | undefined;
        /** GET 请求初筛命中的页面补丁规则。 */
        const candidateRules = resolveCandidateRules(url, HttpMethod.Get);
        /** EventSource 没有请求体，带请求体条件的规则只可能按空文本匹配。 */
        const activeRules = rulesNeedBody(candidateRules)
          ? filterRulesByBody(candidateRules, '')
          : candidateRules;
        /** 复用页面补丁计划，确保动作优先级与 fetch / XHR 一致。 */
        const plan = resolvePagePlan(activeRules, url, HttpMethod.Get, Date.now());
        /** 本次计划命中的 Mock 动作。 */
        const mockRule = plan.mock;
        if (!mockRule || mockRule.delivery !== MockResponseDelivery.Sse) {
          return Reflect.construct(target, args) as EventSource;
        }
        // EventSource 只执行 SSE Mock；普通 Mock、请求体改写和仅限 fetch/XHR 的计划不改变原生连接。
        reportRuleHits(plan.hits);
        reportMockHit(plan.mockHit);
        /** 网络限速规则在 EventSource 上可模拟的首包等待时间。 */
        const networkDelayMs = plan.delay
          ? getNetworkRequestDelayMs(plan.delay, 0)
          : 0;
        /** 命中 Mock 动作所属的业务规则 ID。 */
        const ruleId = plan.mockHit?.ruleId;
        if (mockRule.sseSendMode === SseSendMode.Manual && ruleId) {
          /** open 或 close 回调需要引用的手动 EventSource 控制句柄。 */
          let manualSource: ReturnType<typeof createManualMockEventSource> | undefined;
          /** open 后才存在、可上报为已连接的运行时会话。 */
          let session: ManualSseRuntimeSession | undefined;
          manualSource = createManualMockEventSource(
            url,
            eventSourceInit,
            mockRule,
            resolveDynamicVariables,
            {
              initialDelayMs: networkDelayMs + (mockRule.delayMs ?? 0),
              onOpen: () => {
                if (!manualSource || !isManualSseRuleActive(ruleId)) {
                  manualSource?.close();
                  return;
                }
                session = registerSseSession(
                  ruleId,
                  url,
                  SseDebugClient.EventSource,
                  getSseEventCount(mockRule),
                  manualSource,
                );
              },
              onClose: () => {
                if (session) {
                  handleSseTransportClosed(session.snapshot.id);
                }
              },
            },
          );
          return manualSource.eventSource;
        }
        return createMockEventSource(
          url,
          eventSourceInit,
          mockRule,
          resolveDynamicVariables,
          { initialDelayMs: networkDelayMs + (mockRule.delayMs ?? 0) },
        );
      },
    });
    window.EventSource = PatchedEventSource;

    // ---------- XMLHttpRequest 补丁 ----------

    /**
     * 从 XHR 规则快照中移除 SSE Mock 动作。
     *
     * XHR 没有可替换的增量响应流；忽略 SSE Mock，但保留同一规则内可正常执行的限速与改请求体动作。
     * @param rules XHR 初筛命中的规则
     * @returns 不含 SSE Mock 动作的规则列表
     */
    const withoutSseMockActions = (rules: Rule[]): Rule[] =>
      rules
        .map((rule) => ({
          ...rule,
          actions: rule.actions.filter(
            (action) =>
              action.type !== RuleActionType.MockResponse ||
              action.delivery !== MockResponseDelivery.Sse,
          ),
        }))
        .filter((rule) => rule.actions.length > 0);

    /** 记录每个 XHR 实例在 open / setRequestHeader 阶段的请求信息，供 send 阶段匹配与动态 Mock 使用。 */
    const xhrRequestMap = new WeakMap<XMLHttpRequest, XhrRequestMetadata>();
    /** 原始 open 方法 */
    const originalOpen = XMLHttpRequest.prototype.open;
    /** 原始 setRequestHeader 方法。 */
    const originalSetRequestHeader = XMLHttpRequest.prototype.setRequestHeader;
    /** 原始 send 方法 */
    const originalSend = XMLHttpRequest.prototype.send;
    /** 原始单个响应头读取方法。 */
    const originalGetResponseHeader = XMLHttpRequest.prototype.getResponseHeader;
    /** 原始全部响应头读取方法。 */
    const originalGetAllResponseHeaders = XMLHttpRequest.prototype.getAllResponseHeaders;
    /** 每个被 Mock 的 XHR 响应状态。 */
    const xhrMockResponseMap = new WeakMap<XMLHttpRequest, XhrMockResponseState>();

    /**
     * 按请求体改写规则算出 XHR 最终要发送的请求体。
     *
     * 未命中请求体改写、或方法不允许携带请求体时原样返回。
     * @param modifyRequestBodyRule 命中的请求体改写配置
     * @param body send 收到的原始请求体
     * @param requestHeaders 应用请求头改写后的请求头快照
     * @param url 绝对化后的请求 URL
     * @param method 本次请求实际使用的 HTTP 方法
     * @returns 可直接传给原始 send 的请求体
     */
    const resolveXhrRequestBody = async (
      modifyRequestBodyRule: PagePlan['modifyRequestBody'],
      body: Document | XMLHttpRequestBodyInit | null | undefined,
      requestHeaders: Record<string, string>,
      url: string,
      method: string,
    ): Promise<Document | XMLHttpRequestBodyInit | null | undefined> => {
      if (!modifyRequestBodyRule || method === HttpMethod.Get || method === HttpMethod.Head) {
        return body;
      }
      /** 原始请求体文本；静态 Replace 无需读取，JSON 深合并与动态模式需要。 */
      const originalBody =
        modifyRequestBodyRule.sourceMode === RequestBodySourceMode.Dynamic ||
        modifyRequestBodyRule.mode === RequestBodyMode.MergeJson
          ? await readXhrBodyText(body)
          : '';
      return modifyRequestBodyRule.sourceMode === RequestBodySourceMode.Dynamic
        ? executeDynamicRequestBody(
            modifyRequestBodyRule.functionCode ?? '',
            createDynamicRequestContext(url, method, requestHeaders, originalBody),
            originalBody,
          )
        : modifyRequestBody(
            modifyRequestBodyRule.mode,
            resolveDynamicVariables(modifyRequestBodyRule.content),
            originalBody,
          );
    };

    /**
     * 将最终请求头列表统一写入目标 XHR 实例。
     *
     * XHR 没有删除或覆盖已设请求头的原生 API，因此页面调用 setRequestHeader 时先缓存，
     * 等到 send 阶段完成规则匹配与请求头改写后再通过此处一次性回放。
     * @param xhr 目标 XMLHttpRequest 实例
     * @param metadata 当前 XHR 的请求元信息
     * @param entries 最终要发送的有序请求头列表
     */
    const flushXhrHeaders = (
      xhr: XMLHttpRequest,
      metadata: XhrRequestMetadata | undefined,
      entries: readonly HeaderEntry[],
    ): void => {
      if (!metadata || metadata.headersFlushed || xhr.readyState !== XMLHttpRequest.OPENED) {
        return;
      }
      metadata.headersFlushed = true;
      for (const entry of entries) {
        try {
          originalSetRequestHeader.call(xhr, entry.name, entry.value);
        } catch {
          // 跳过浏览器禁止改写或包含非法字符的请求头，不影响其余请求头正常发送
        }
      }
    };

    /**
     * 用影子 XHR 发出真实请求，供「基于真实响应」的 Mock 读取原始响应。
     *
     * 页面持有的那个 XHR 全程不会真正 send：XHR 的 readystatechange / load 由原生同步派发，
     * 一旦放行就会抢在异步的动态函数之前把响应交给页面代码。改由影子实例承载真实请求后，
     * 外层 XHR 只在动态函数返回后才被伪造成完成态，事件顺序完全可控。
     * 影子实例刻意不设置 responseType，保证 responseText 始终可读。
     * @param metadata open / setRequestHeader 阶段记录的请求元信息
     * @param headerEntries 应用请求头改写后的有序请求头列表
     * @param requestBody 最终要发送的请求体
     * @param source 页面持有的 XHR，用于抄取 withCredentials / timeout 等发送前设置
     * @returns 真实响应快照；网络失败、超时或被中断时以 status 0 返回
     */
    const sendShadowXhr = (
      metadata: XhrRequestMetadata | undefined,
      headerEntries: readonly HeaderEntry[],
      requestBody: Document | XMLHttpRequestBodyInit | null | undefined,
      source: XMLHttpRequest,
    ): Promise<XhrMockResponseState> =>
      new Promise((resolve) => {
        /** 绕开自身补丁的影子实例：open / send / 响应头读取一律走原始方法。 */
        const shadow = new XMLHttpRequest();
        /** 成功与失败路径共用的收敛回调。 */
        const settle = (): void => {
          /** 影子实例读到的响应体文本；responseType 为默认值时始终可读。 */
          let responseBody = '';
          try {
            responseBody = shadow.responseText;
          } catch {
            // 理论上不会发生（未设置 responseType），保险起见按空响应体处理
          }
          resolve({
            url: shadow.responseURL || (metadata?.url ?? ''),
            status: shadow.status,
            statusText: shadow.statusText,
            headers: parseRawResponseHeaders(originalGetAllResponseHeaders.call(shadow)),
            body: responseBody,
          });
        };
        shadow.addEventListener('load', settle);
        shadow.addEventListener('error', settle);
        shadow.addEventListener('abort', settle);
        shadow.addEventListener('timeout', settle);
        originalOpen.call(shadow, metadata?.method ?? HttpMethod.Get, metadata?.url ?? '', true);
        // 发送前设置直接从页面实例抄取，无需劫持原型描述符即可保持凭证与超时语义一致
        shadow.withCredentials = source.withCredentials;
        shadow.timeout = source.timeout;
        for (const entry of headerEntries) {
          try {
            originalSetRequestHeader.call(shadow, entry.name, entry.value);
          } catch {
            // 页面可能设置了浏览器禁止改写的 Header 名，跳过该项即可，不影响其余请求头
          }
        }
        originalSend.call(shadow, requestBody ?? null);
      });

    XMLHttpRequest.prototype.getResponseHeader = function getResponseHeader(
      this: XMLHttpRequest,
      name: string,
    ): string | null {
      /** 当前实例的 Mock 响应。 */
      const mockResponse = xhrMockResponseMap.get(this);
      if (!mockResponse) {
        return originalGetResponseHeader.call(this, name);
      }
      if (this.readyState < XMLHttpRequest.HEADERS_RECEIVED) {
        return null;
      }
      /** 规范化后的查询 Header 名。 */
      const normalizedName = name.toLowerCase();
      if (isForbiddenPageResponseHeader(normalizedName)) {
        return null;
      }
      /** 忽略大小写命中的响应头。 */
      const entry = Object.entries(mockResponse.headers).find(
        ([headerName]) => headerName.toLowerCase() === normalizedName,
      );
      return entry?.[1] ?? null;
    };

    XMLHttpRequest.prototype.getAllResponseHeaders = function getAllResponseHeaders(
      this: XMLHttpRequest,
    ): string {
      /** 当前实例的 Mock 响应。 */
      const mockResponse = xhrMockResponseMap.get(this);
      if (!mockResponse) {
        return originalGetAllResponseHeaders.call(this);
      }
      if (this.readyState < XMLHttpRequest.HEADERS_RECEIVED) {
        return '';
      }
      return Object.entries(mockResponse.headers)
        .filter(([name]) => !isForbiddenPageResponseHeader(name))
        .map(([name, value]) => `${name.toLowerCase()}: ${value}\r\n`)
        .join('');
    };

    XMLHttpRequest.prototype.open = function open(
      this: XMLHttpRequest,
      method: string,
      url: string | URL,
      isAsync: boolean = true,
      username?: string | null,
      password?: string | null,
    ) {
      // 记录 URL、方法与空请求头，send 阶段才能拿到完整上下文；重复 open 会重置此前收集的数据。
      xhrRequestMap.set(this, {
        url: toAbsoluteUrl(String(url)),
        method: method.toUpperCase(),
        // XHR 规范按 ToBoolean 处理该参数，这里保持一致，避免 0 / '' 等假值被当成异步
        isAsync: Boolean(isAsync),
        headerEntries: [],
        headersFlushed: false,
      });
      return originalOpen.call(this, method, url, isAsync, username, password);
    };

    XMLHttpRequest.prototype.setRequestHeader = function setRequestHeader(
      this: XMLHttpRequest,
      name: string,
      value: string,
    ) {
      /** 当前 XHR 的请求元信息。 */
      const request = xhrRequestMap.get(this);
      // 非 OPENED 状态或未记录上下文时透传原生方法，保留浏览器的 InvalidStateError 等异常语义
      if (!request || this.readyState !== XMLHttpRequest.OPENED) {
        return originalSetRequestHeader.call(this, name, value);
      }
      // 关键步骤：先缓存请求头，等 send 阶段完成规则匹配与 set/append/remove 改写后再统一回放
      request.headerEntries.push({ name: String(name), value: String(value) });
    };

    XMLHttpRequest.prototype.send = function send(
      this: XMLHttpRequest,
      body?: Document | XMLHttpRequestBodyInit | null,
    ) {
      if (this.readyState !== XMLHttpRequest.OPENED) {
        return originalSend.call(this, body);
      }
      /** open / setRequestHeader 阶段记录的请求上下文。 */
      const requestMetadata = xhrRequestMap.get(this);
      /** open 阶段记录的请求 URL。 */
      const url = requestMetadata?.url ?? '';
      /** open 阶段记录的请求方法。 */
      const method = requestMetadata?.method ?? HttpMethod.Get;
      /** URL + 方法初筛命中的页面补丁规则。 */
      const candidateRules = withoutSseMockActions(resolveCandidateRules(url, method));

      // 关键步骤：同步 XHR 必须在 send 返回前拿到响应，而页面补丁的 Mock、延迟与请求改写全都是异步的
      // （读请求体、执行用户函数、影子请求都要等微任务或事件），插进去只会让页面读到空响应。
      // 这里先原样回放页面设置的请求头再放行，宁可规则不生效也不破坏页面；DNR 通道的规则不受影响。
      if (requestMetadata && !requestMetadata.isAsync) {
        flushXhrHeaders(this, requestMetadata, requestMetadata.headerEntries);
        if (candidateRules.length > 0) {
          console.warn(
            `${LOG_PREFIX} 同步 XMLHttpRequest 不支持页面补丁规则，已原样放行：`,
            url,
          );
          reportRuleHits(resolveSyncXhrSkippedHits(candidateRules, url, method, Date.now()));
        }
        return originalSend.call(this, body);
      }

      /**
       * 依据（已完成请求体二次过滤的）命中规则执行 Mock / 延迟 / 请求改写 / 真实发送。
       *
       * 以箭头函数承载，`this` 仍指向当前 XHR 实例；请求体二次过滤是否发生不影响这段逻辑。
       * @param activeRules 请求体条件也已命中的规则集
       */
      const proceed = (activeRules: Rule[]): void => {
        /** 本次请求的执行计划；命中记录与执行动作同源，不再事后推导。 */
        const plan = resolvePagePlan(activeRules, url, method, Date.now());
        const {
          mock: mockRule,
          delay: delayRule,
          modifyRequestHeaders,
          modifyRequestBody: modifyRequestBodyRule,
        } = plan;
        // XHR 无 no-cors 语义，影子请求失败也会照常把响应交给动态函数改写，Mock 必定应用
        reportRuleHits([...plan.hits, ...(plan.mockHit ? [plan.mockHit] : [])]);
        /** 延迟规则与 Mock 自带延迟的总时长。XHR 不暴露可替换的响应流，因此仅模拟请求前的网络延迟与上行带宽。 */
        const totalDelayMs =
          (delayRule ? getNetworkRequestDelayMs(delayRule, getRequestBodyByteLength(body)) : 0) +
          (mockRule?.delayMs ?? 0);
        /** 页面原始设置的有序请求头列表。 */
        const baseHeaderEntries = requestMetadata?.headerEntries ?? [];
        /** 应用请求头改写后的最终有序请求头列表。 */
        const finalHeaderEntries =
          modifyRequestHeaders && modifyRequestHeaders.length > 0
            ? applyRequestHeaderModifications(
                baseHeaderEntries,
                modifyRequestHeaders,
                resolveDynamicVariables,
              )
            : baseHeaderEntries;
        /** 供动态函数读取的最终请求头映射。 */
        const finalHeaderRecord = headerEntriesToRecord(finalHeaderEntries);

        // 关键步骤：命中 Mock 时伪造 XHR 完成态并派发事件，短路 Mock 不发起真实请求
        if (mockRule) {
          /**
           * 让伪造的 XHR 完成，并保持与静态 Mock 相同的事件顺序。
           * @param mockBody 最终交给页面代码的响应体
           * @param realResponse 「基于真实响应」模式下影子实例拿到的真实响应；短路 Mock 为 undefined
           */
          const dispatchMockResponse = (mockBody: string, realResponse?: XhrMockResponseState): void => {
            setTimeout(() => {
              // 基于真实响应时，状态码沿用真实响应，规则配置的响应头覆盖/追加到真实响应头之上
              /** 当前 Mock 的完整响应状态。 */
              const mockResponse: XhrMockResponseState = realResponse
                ? {
                    ...realResponse,
                    headers: mergePageResponseHeaders(
                      realResponse.headers,
                      mockRule.responseHeaders,
                      resolveDynamicVariables,
                    ),
                    body: mockBody,
                  }
                : {
                    url,
                    status: mockRule.statusCode,
                    statusText: mockRule.statusText ?? '',
                    headers: buildMockResponseHeaders(mockRule),
                    body: mockBody,
                  };
              xhrMockResponseMap.set(this, mockResponse);
              Object.defineProperty(this, 'readyState', {
                configurable: true,
                value: XMLHttpRequest.HEADERS_RECEIVED,
              });
              Object.defineProperty(this, 'status', {
                configurable: true,
                value: mockResponse.status,
              });
              Object.defineProperty(this, 'statusText', {
                configurable: true,
                value: mockResponse.statusText,
              });
              Object.defineProperty(this, 'responseURL', {
                configurable: true,
                value: mockResponse.url,
              });
              this.dispatchEvent(new Event('readystatechange'));
              Object.defineProperty(this, 'readyState', {
                configurable: true,
                value: XMLHttpRequest.LOADING,
              });
              this.dispatchEvent(new Event('readystatechange'));
              /** 按 responseType 转换后的响应值。 */
              let response: unknown = mockBody;
              if (this.responseType === 'json') {
                try {
                  response = JSON.parse(mockBody) as unknown;
                } catch {
                  response = null;
                }
              } else if (this.responseType === 'blob') {
                // 规则构造的响应头用规范大小写，真实响应头一律小写，因此按忽略大小写查找
                response = new Blob([mockBody], {
                  type: Object.entries(mockResponse.headers).find(
                    ([headerName]) => headerName.toLowerCase() === HTTP_HEADER_CONTENT_TYPE,
                  )?.[1] ?? '',
                });
              } else if (this.responseType === 'arraybuffer') {
                response = new TextEncoder().encode(mockBody).buffer;
              } else if (this.responseType === 'document') {
                response = null;
              }
              Object.defineProperty(this, 'readyState', { value: XMLHttpRequest.DONE });
              if (this.responseType === '' || this.responseType === 'text') {
                Object.defineProperty(this, 'responseText', {
                  configurable: true,
                  value: mockBody,
                });
              }
              Object.defineProperty(this, 'response', {
                configurable: true,
                value: response,
              });
              Object.defineProperty(this, 'responseXML', {
                configurable: true,
                value: null,
              });
              this.dispatchEvent(new Event('readystatechange'));
              this.dispatchEvent(new Event('load'));
              this.dispatchEvent(new Event('loadend'));
            }, totalDelayMs);
          };
          // 基于真实响应：由影子实例发出真实请求，拿到响应后再交给动态函数改写
          if (isPassthroughMock(mockRule)) {
            void readXhrBodyText(body).then(async (requestBody) => {
              /** 经过请求体改写后的最终请求体。 */
              const resolvedBody = await resolveXhrRequestBody(
                modifyRequestBodyRule,
                body,
                finalHeaderRecord,
                url,
                method,
              );
              /** 影子实例拿到的真实响应（已应用请求头与请求体改写）。 */
              const realResponse = await sendShadowXhr(
                requestMetadata,
                finalHeaderEntries,
                resolvedBody,
                this,
              );
              /** 动态函数改写后的响应体。 */
              const mockBody = await executeDynamicMock(
                mockRule,
                createDynamicRequestContext(
                  url,
                  method,
                  finalHeaderRecord,
                  typeof resolvedBody === 'string' ? resolvedBody : requestBody,
                ),
                createDynamicResponseContext(
                  realResponse.url,
                  realResponse.status,
                  realResponse.statusText,
                  realResponse.headers,
                  realResponse.body,
                ),
              );
              dispatchMockResponse(mockBody, realResponse);
            });
            return;
          }
          if (mockRule.mode === MockResponseMode.Dynamic) {
            void readXhrBodyText(body).then(async (requestBody) => {
              /** 动态 Mock 函数生成的响应体。 */
              const mockBody = await resolveMockBody(
                mockRule,
                createDynamicRequestContext(
                  url,
                  requestMetadata?.method ?? HttpMethod.Get,
                  headerEntriesToRecord(baseHeaderEntries),
                  requestBody,
                ),
              );
              dispatchMockResponse(mockBody);
            });
          } else {
            dispatchMockResponse(resolveDynamicVariables(mockRule.body));
          }
          return;
        }

        /** 当前 XHR 实例引用，供异步回调内回放请求头并调用原始 send。 */
        const xhr = this;
        /**
         * 写入最终请求头并调用原始 send；若等待期间实例已被中断则放弃发送。
         * @param realBody 最终请求体
         */
        const sendWithHeaders = (realBody?: Document | XMLHttpRequestBodyInit | null): void => {
          if (xhr.readyState !== XMLHttpRequest.OPENED) {
            return;
          }
          flushXhrHeaders(xhr, requestMetadata, finalHeaderEntries);
          originalSend.call(xhr, realBody);
        };
        /**
         * 按累计延迟发出真实请求。
         * @param realBody 最终请求体
         */
        const dispatchSend = (realBody?: Document | XMLHttpRequestBodyInit | null): void => {
          if (totalDelayMs > 0) {
            setTimeout(() => sendWithHeaders(realBody), totalDelayMs);
          } else {
            sendWithHeaders(realBody);
          }
        };

        // 关键步骤：命中请求体改写规则时，算出新请求体后再回放请求头并发送
        if (modifyRequestBodyRule && method !== HttpMethod.Get && method !== HttpMethod.Head) {
          void resolveXhrRequestBody(
            modifyRequestBodyRule,
            body,
            finalHeaderRecord,
            url,
            method,
          ).then(dispatchSend);
          return;
        }

        dispatchSend(body);
      };

      // 含请求体匹配条件时，先读取一次请求体做二次过滤再执行；否则直接沿用初筛结果
      if (rulesNeedBody(candidateRules)) {
        void readXhrBodyText(body).then((bodyText) =>
          proceed(filterRulesByBody(candidateRules, bodyText)),
        );
        return;
      }
      proceed(candidateRules);
    };
  },
});
