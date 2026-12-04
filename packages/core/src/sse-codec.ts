import type { MockResponseAction, SseEvent } from '@req-freedom/shared';

/** SSE 协议中可被导入为事件配置的字段名。 */
const SSE_IMPORT_FIELDS = new Set(['event', 'data', 'id', 'retry']);

/** 动态变量解析函数。 */
export type SseValueResolver = (value: string) => string;

/**
 * 把可能含换行的 SSE 单行字段收敛成一行，避免意外注入额外协议字段。
 * @param value 字段原值
 * @returns 移除 CR、LF 与 NUL 后的单行文本
 */
export function sanitizeSseHeaderValue(value: string): string {
  return value.replace(/[\r\n\0]+/g, '');
}

/**
 * 把从 Network Response 等位置复制的原始 text/event-stream 内容解析为规则事件。
 *
 * 注释与未知字段会被忽略；多条 data 行按协议用换行拼接。为适配复制时经常缺少末尾空行的情况，
 * 最后一段有效事件也会被导入。仅包含 id / retry 等控制字段、没有 data 字段的段落不会生成事件。
 * @param source 原始 SSE 响应文本
 * @returns 按原始顺序解析出的事件列表
 */
export function parseSseEventStream(source: string): SseEvent[] {
  /** 已完成解析的事件列表。 */
  const events: SseEvent[] = [];
  /** 统一为 LF，并移除复制内容开头可能携带的 UTF-8 BOM。 */
  const normalizedSource = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  /** 当前事件的自定义事件名。 */
  let eventName: string | undefined;
  /** 当前事件的显式 ID。 */
  let eventId: string | undefined;
  /** 当前事件的重连间隔。 */
  let retryMs: number | undefined;
  /** 当前事件按出现顺序收集的 data 行。 */
  let dataLines: string[] = [];
  /** 当前段落是否至少出现过一个 data 字段。 */
  let hasDataField = false;

  /**
   * 完成当前事件并重置段落状态。
   */
  const dispatchEvent = (): void => {
    if (hasDataField) {
      /** 从当前协议段落构造的规则事件。 */
      const parsedEvent: SseEvent = {
        data: dataLines.join('\n'),
        ...(eventName ? { event: eventName } : {}),
        ...(eventId !== undefined ? { id: eventId } : {}),
        ...(retryMs !== undefined ? { retryMs } : {}),
      };
      events.push(parsedEvent);
    }
    eventName = undefined;
    eventId = undefined;
    retryMs = undefined;
    dataLines = [];
    hasDataField = false;
  };

  // 人工复制的响应可能没有最终空行，因此额外补一个空行统一触发最后一段的收尾。
  /** 含人工结束空行的协议行列表。 */
  const lines = [...normalizedSource.split('\n'), ''];
  for (const line of lines) {
    if (line === '') {
      dispatchEvent();
      continue;
    }
    if (line.startsWith(':')) {
      continue;
    }
    /** 字段名与字段值之间第一个冒号的位置。 */
    const separatorIndex = line.indexOf(':');
    /** 当前协议行的字段名。 */
    const field = separatorIndex === -1 ? line : line.slice(0, separatorIndex);
    if (!SSE_IMPORT_FIELDS.has(field)) {
      continue;
    }
    /** 冒号后的原始字段值。 */
    const rawValue = separatorIndex === -1 ? '' : line.slice(separatorIndex + 1);
    /** SSE 只忽略冒号后的至多一个 ASCII 空格。 */
    const value = rawValue.startsWith(' ') ? rawValue.slice(1) : rawValue;
    if (field === 'data') {
      dataLines.push(value);
      hasDataField = true;
    } else if (field === 'event') {
      eventName = value || undefined;
    } else if (field === 'id') {
      // 协议规定含 NUL 的 id 行无效；空 id 则保留，用于显式清空 lastEventId。
      if (!value.includes('\0')) {
        eventId = value;
      }
    } else if (/^\d+$/.test(value)) {
      /** retry 字段解析出的非负整数。 */
      const parsedRetryMs = Number(value);
      if (Number.isSafeInteger(parsedRetryMs)) {
        retryMs = parsedRetryMs;
      }
    }
  }

  return events;
}

/**
 * 取得 SSE Mock 实际使用的事件列表。
 *
 * 手工构造的不完整规则没有 sseEvents 时，将历史 body 作为单条 message 事件，避免返回空流。
 * @param action SSE Mock 动作
 * @returns 至少一条事件的列表
 */
export function getSseEvents(action: MockResponseAction): SseEvent[] {
  if (action.sseEvents && action.sseEvents.length > 0) {
    return action.sseEvents;
  }
  return [{ data: action.body }];
}

/**
 * 取得 SSE Mock 当前配置实际会发送的事件数。
 * @param action SSE Mock 动作
 * @returns 事件列表长度；缺少显式列表时历史 body 算作一条事件
 */
export function getSseEventCount(action: MockResponseAction): number {
  return getSseEvents(action).length;
}

/**
 * 把单条事件编码为 text/event-stream 数据块。
 * @param event 待编码事件
 * @param resolveValue 动态变量解析器
 * @returns 以空行结尾的 SSE 数据块
 */
export function formatSseEvent(
  event: SseEvent,
  resolveValue: SseValueResolver = (value) => value,
): string {
  /** 编码后的协议行。 */
  const lines: string[] = [];
  if (event.event) {
    lines.push(`event: ${sanitizeSseHeaderValue(resolveValue(event.event))}`);
  }
  if (event.id !== undefined) {
    lines.push(`id: ${sanitizeSseHeaderValue(resolveValue(event.id))}`);
  }
  if (event.retryMs !== undefined && Number.isFinite(event.retryMs) && event.retryMs >= 0) {
    lines.push(`retry: ${Math.trunc(event.retryMs)}`);
  }
  /** 解析动态变量并统一换行符后的 data 内容。 */
  const data = resolveValue(event.data).replace(/\r\n?/g, '\n');
  for (const line of data.split('\n')) {
    lines.push(`data: ${line}`);
  }
  return `${lines.join('\n')}\n\n`;
}
