import type { MockResponseAction, SseEvent } from '@req-freedom/shared';
import { DEFAULT_SSE_EVENT_DELAY_MS, SseEndBehavior } from '@req-freedom/shared';
import {
  formatSseEvent,
  getSseEvents,
  sanitizeSseHeaderValue,
  type SseValueResolver,
} from '@req-freedom/core';

/** 手动 fetch SSE 字节流的生命周期回调。 */
export interface ManualSseReadableStreamCallbacks {
  /** 页面代码取消读取响应流时调用。 */
  onCancel?: () => void;
}

/** 可由运行时逐条写入的 fetch SSE 字节流。 */
export interface ManualSseReadableStreamHandle {
  /** 交给 Response 的字节流。 */
  stream: ReadableStream<Uint8Array>;
  /** 立即写入一条完整 SSE 事件；流已关闭时返回 false。 */
  send: (event: SseEvent) => boolean;
  /** 正常关闭响应流；已经关闭时返回 false。 */
  close: () => boolean;
}

/** Mock EventSource 的生命周期回调。 */
export interface MockEventSourceCallbacks {
  /** EventSource 成功进入 OPEN 状态时调用。 */
  onOpen?: () => void;
  /** 创建后、派发 open 事件前的额外等待时间。 */
  initialDelayMs?: number;
  /** 页面代码关闭连接或连接自然结束时调用。 */
  onClose?: () => void;
}

/** 可由运行时逐条派发事件的 Mock EventSource。 */
export interface ManualMockEventSourceHandle {
  /** 交给页面代码的 EventSource 兼容对象。 */
  eventSource: EventSource;
  /** 立即派发一条事件；连接尚未打开或已经关闭时返回 false。 */
  send: (event: SseEvent) => boolean;
  /** 正常关闭连接；已经关闭时返回 false。 */
  close: () => boolean;
}

/**
 * 等待指定毫秒数，并确保零延迟事件也让出一个宏任务，避免循环流占满微任务队列。
 * @param delayMs 等待时间
 * @returns 等待完成的 Promise
 */
function wait(delayMs: number): Promise<void> {
  /** 收敛后的非负等待时间。 */
  const safeDelayMs = Number.isFinite(delayMs) ? Math.max(0, delayMs) : 0;
  return new Promise((resolve) => setTimeout(resolve, safeDelayMs));
}

/**
 * 创建供 fetch Mock 返回的 SSE 字节流。
 * @param action SSE Mock 动作
 * @param resolveValue 动态变量解析器
 * @returns 按事件延迟逐块交付的响应流
 */
export function createSseReadableStream(
  action: MockResponseAction,
  resolveValue: SseValueResolver,
): ReadableStream<Uint8Array> {
  /** 实际发送的事件列表。 */
  const events = getSseEvents(action);
  /** 事件发送结束后的行为。 */
  const endBehavior = action.sseEndBehavior ?? SseEndBehavior.Close;
  /** UTF-8 编码器；SSE 规范固定使用 UTF-8。 */
  const encoder = new TextEncoder();
  /** 下一条待发送事件的下标。 */
  let eventIndex = 0;
  /** 流是否已被消费方取消。 */
  let cancelled = false;
  /** 解除“保持连接”状态中挂起 pull 的函数。 */
  let releaseKeepOpen: (() => void) | undefined;

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (cancelled) {
        return;
      }
      if (eventIndex >= events.length) {
        if (endBehavior === SseEndBehavior.Loop) {
          eventIndex = 0;
        } else if (endBehavior === SseEndBehavior.KeepOpen) {
          await new Promise<void>((resolve) => {
            releaseKeepOpen = resolve;
          });
          return;
        } else {
          controller.close();
          return;
        }
      }
      /** 本次要发送的事件。 */
      const event = events[eventIndex];
      if (!event) {
        controller.close();
        return;
      }
      eventIndex += 1;
      await wait(event.delayMs ?? DEFAULT_SSE_EVENT_DELAY_MS);
      if (!cancelled) {
        controller.enqueue(encoder.encode(formatSseEvent(event, resolveValue)));
      }
    },
    cancel() {
      cancelled = true;
      releaseKeepOpen?.();
    },
  });
}

/**
 * 创建由调试命令逐条写入的 fetch SSE 字节流。
 *
 * 手动流不实现 pull 循环，因此在调用 send 前不会产生任何数据，也不会读取事件的 delayMs。
 * @param resolveValue 动态变量解析器
 * @param callbacks 流取消回调
 * @returns 响应流及其受控写入句柄
 */
export function createManualSseReadableStream(
  resolveValue: SseValueResolver,
  callbacks: ManualSseReadableStreamCallbacks = {},
): ManualSseReadableStreamHandle {
  /** UTF-8 编码器；SSE 规范固定使用 UTF-8。 */
  const encoder = new TextEncoder();
  /** ReadableStream 创建时取得的写入控制器。 */
  let streamController: ReadableStreamDefaultController<Uint8Array> | undefined;
  /** 流是否已经关闭或被消费方取消。 */
  let closed = false;
  /** 可由 Response 消费的受控字节流。 */
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      streamController = controller;
    },
    cancel() {
      if (closed) {
        return;
      }
      closed = true;
      streamController = undefined;
      callbacks.onCancel?.();
    },
  });

  return {
    stream,
    send(event) {
      if (closed || !streamController) {
        return false;
      }
      streamController.enqueue(encoder.encode(formatSseEvent(event, resolveValue)));
      return true;
    },
    close() {
      if (closed || !streamController) {
        return false;
      }
      closed = true;
      streamController.close();
      streamController = undefined;
      return true;
    },
  };
}

/** 模拟浏览器原生 EventSource 的最小可观察行为。 */
class MockSseEventSource extends EventTarget {
  /** 尚未建立连接。 */
  static readonly CONNECTING = 0;
  /** 连接已打开。 */
  static readonly OPEN = 1;
  /** 连接已关闭。 */
  static readonly CLOSED = 2;

  /** 尚未建立连接。 */
  readonly CONNECTING = MockSseEventSource.CONNECTING;
  /** 连接已打开。 */
  readonly OPEN = MockSseEventSource.OPEN;
  /** 连接已关闭。 */
  readonly CLOSED = MockSseEventSource.CLOSED;
  /** 绝对化后的事件流地址。 */
  readonly url: string;
  /** 是否携带跨源凭证。 */
  readonly withCredentials: boolean;
  /** 当前连接状态。 */
  readyState = MockSseEventSource.CONNECTING;
  /** open 事件属性监听器。 */
  onopen: ((this: EventSource, event: Event) => unknown) | null = null;
  /** message 事件属性监听器。 */
  onmessage: ((this: EventSource, event: MessageEvent) => unknown) | null = null;
  /** error 事件属性监听器。 */
  onerror: ((this: EventSource, event: Event) => unknown) | null = null;

  /** SSE Mock 动作。 */
  private readonly action: MockResponseAction;
  /** 动态变量解析器。 */
  private readonly resolveValue: SseValueResolver;
  /** 生命周期回调。 */
  private readonly callbacks: MockEventSourceCallbacks;
  /** 是否在 open 后自动按配置派发全部事件。 */
  private readonly autoDispatch: boolean;
  /** 最后一次派发事件的 ID。 */
  private lastEventId = '';
  /** 解除“保持连接”状态的等待函数。 */
  private releaseKeepOpen: (() => void) | undefined;
  /** 是否已经发出过关闭生命周期通知。 */
  private closeNotified = false;

  /**
   * 创建 Mock EventSource，并在当前调用栈结束后异步建立连接。
   * @param url 事件流地址
   * @param init EventSource 初始化参数
   * @param action SSE Mock 动作
   * @param resolveValue 动态变量解析器
   * @param callbacks 生命周期回调
   * @param autoDispatch 是否在连接打开后自动发送配置事件
   */
  constructor(
    url: string,
    init: EventSourceInit | undefined,
    action: MockResponseAction,
    resolveValue: SseValueResolver,
    callbacks: MockEventSourceCallbacks,
    autoDispatch = true,
  ) {
    super();
    this.url = url;
    this.withCredentials = init?.withCredentials === true;
    this.action = action;
    this.resolveValue = resolveValue;
    this.callbacks = callbacks;
    this.autoDispatch = autoDispatch;
    queueMicrotask(() => void this.start());
  }

  /** 关闭连接并取消后续事件。 */
  close(): void {
    if (this.readyState === MockSseEventSource.CLOSED) {
      return;
    }
    this.readyState = MockSseEventSource.CLOSED;
    this.releaseKeepOpen?.();
    this.notifyClose();
  }

  /**
   * 在已打开的手动连接上立即派发一条事件。
   * @param event 待派发的最新草稿事件
   * @returns 事件是否成功派发
   */
  send(event: SseEvent): boolean {
    if (this.readyState !== MockSseEventSource.OPEN) {
      return false;
    }
    this.dispatchMessage(event);
    return true;
  }

  /** 建立连接并按规则发送事件。 */
  private async start(): Promise<void> {
    await wait(this.callbacks.initialDelayMs ?? 0);
    if (this.readyState === MockSseEventSource.CLOSED) {
      return;
    }
    // 原生 EventSource 只接受 2xx text/event-stream；非成功状态直接进入失败关闭态。
    if (this.action.statusCode < 200 || this.action.statusCode >= 300) {
      this.readyState = MockSseEventSource.CLOSED;
      /** 连接失败事件。 */
      const errorEvent = new Event('error');
      this.dispatchEvent(errorEvent);
      this.onerror?.call(this as unknown as EventSource, errorEvent);
      this.notifyClose();
      return;
    }
    this.readyState = MockSseEventSource.OPEN;
    /** 连接成功事件。 */
    const openEvent = new Event('open');
    this.dispatchEvent(openEvent);
    this.onopen?.call(this as unknown as EventSource, openEvent);
    // open 监听器可同步调用 close；关闭后不能再登记手动会话或启动自动发送循环。
    if (this.readyState !== MockSseEventSource.OPEN) {
      return;
    }
    this.callbacks.onOpen?.();
    if (this.autoDispatch) {
      await this.dispatchEvents();
    }
  }

  /** 按结束行为发送一轮或多轮事件。 */
  private async dispatchEvents(): Promise<void> {
    /** 实际发送的事件列表。 */
    const events = getSseEvents(this.action);
    /** 事件发送结束后的行为。 */
    const endBehavior = this.action.sseEndBehavior ?? SseEndBehavior.Close;
    do {
      for (const event of events) {
        await wait(event.delayMs ?? DEFAULT_SSE_EVENT_DELAY_MS);
        if (this.readyState === MockSseEventSource.CLOSED) {
          return;
        }
        this.dispatchMessage(event);
      }
    } while (endBehavior === SseEndBehavior.Loop && this.readyState === MockSseEventSource.OPEN);

    if (endBehavior === SseEndBehavior.KeepOpen) {
      await new Promise<void>((resolve) => {
        this.releaseKeepOpen = resolve;
      });
      return;
    }
    this.readyState = MockSseEventSource.CLOSED;
    this.notifyClose();
  }

  /** 只向生命周期调用方通知一次连接关闭。 */
  private notifyClose(): void {
    if (this.closeNotified) {
      return;
    }
    this.closeNotified = true;
    this.callbacks.onClose?.();
  }

  /**
   * 把一条规则事件转换为 MessageEvent 并派发。
   * @param event 待派发事件
   */
  private dispatchMessage(event: SseEvent): void {
    /** 解析后的事件类型。 */
    const eventType = event.event ? sanitizeSseHeaderValue(this.resolveValue(event.event)) : 'message';
    /** 本条事件解析后的 ID。 */
    const eventId = event.id ? sanitizeSseHeaderValue(this.resolveValue(event.id)) : this.lastEventId;
    if (event.id) {
      this.lastEventId = eventId;
    }
    /** 与原生 EventSource 一致的消息事件。 */
    const messageEvent = new MessageEvent(eventType, {
      data: this.resolveValue(event.data),
      origin: new URL(this.url).origin,
      lastEventId: eventId,
    });
    this.dispatchEvent(messageEvent);
    if (eventType === 'message') {
      this.onmessage?.call(this as unknown as EventSource, messageEvent);
    }
  }
}

/**
 * 创建命中 SSE Mock 时返回给页面的 EventSource 兼容对象。
 * @param url 绝对事件流地址
 * @param init EventSource 初始化参数
 * @param action SSE Mock 动作
 * @param resolveValue 动态变量解析器
 * @param callbacks 生命周期回调
 * @returns 可供页面订阅和关闭的 EventSource 对象
 */
export function createMockEventSource(
  url: string,
  init: EventSourceInit | undefined,
  action: MockResponseAction,
  resolveValue: SseValueResolver,
  callbacks: MockEventSourceCallbacks = {},
): EventSource {
  return new MockSseEventSource(url, init, action, resolveValue, callbacks) as unknown as EventSource;
}

/**
 * 创建由调试命令逐条派发事件的 Mock EventSource。
 * @param url 绝对事件流地址
 * @param init EventSource 初始化参数
 * @param action SSE Mock 动作
 * @param resolveValue 动态变量解析器
 * @param callbacks 生命周期回调
 * @returns EventSource 兼容对象及其受控派发句柄
 */
export function createManualMockEventSource(
  url: string,
  init: EventSourceInit | undefined,
  action: MockResponseAction,
  resolveValue: SseValueResolver,
  callbacks: MockEventSourceCallbacks = {},
): ManualMockEventSourceHandle {
  /** 不自动派发事件的内部 EventSource 实例。 */
  const source = new MockSseEventSource(url, init, action, resolveValue, callbacks, false);
  return {
    eventSource: source as unknown as EventSource,
    send: (event) => source.send(event),
    close: () => {
      if (source.readyState === MockSseEventSource.CLOSED) {
        return false;
      }
      source.close();
      return true;
    },
  };
}
