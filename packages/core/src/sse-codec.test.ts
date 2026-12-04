import { describe, expect, it } from 'vitest';
import type { MockResponseAction } from '@req-freedom/shared';
import {
  MockResponseDelivery,
  MockResponseMode,
  RuleActionType,
  SseEndBehavior,
} from '@req-freedom/shared';
import {
  formatSseEvent,
  getSseEventCount,
  getSseEvents,
  parseSseEventStream,
  sanitizeSseHeaderValue,
} from './sse-codec';

/**
 * 构造一条字段完整的 SSE Mock 动作。
 * @param overrides 需要覆盖的动作字段
 * @returns SSE Mock 动作
 */
function sseAction(overrides: Partial<MockResponseAction> = {}): MockResponseAction {
  return {
    type: RuleActionType.MockResponse,
    mode: MockResponseMode.Static,
    delivery: MockResponseDelivery.Sse,
    statusCode: 200,
    body: 'fallback',
    sseEvents: [{ data: 'hello', delayMs: 0 }],
    sseEndBehavior: SseEndBehavior.Close,
    ...overrides,
  };
}

describe('formatSseEvent', () => {
  it('编码 event、id、retry 与多行 data，并解析动态变量', () => {
    expect(
      formatSseEvent(
        { event: 'update', id: '7', retryMs: 1500, delayMs: 0, data: 'a={{value}}\nb' },
        (value) => value.replace('{{value}}', '1'),
      ),
    ).toBe('event: update\nid: 7\nretry: 1500\ndata: a=1\ndata: b\n\n');
  });

  it('移除单行字段中的换行，避免注入额外协议字段', () => {
    expect(formatSseEvent({ event: 'x\ndata: injected', data: 'safe', delayMs: 0 }))
      .toBe('event: xdata: injected\ndata: safe\n\n');
    expect(sanitizeSseHeaderValue('a\r\nb\0c')).toBe('abc');
  });

  it('保留空 id 字段以支持清空 lastEventId', () => {
    expect(formatSseEvent({ id: '', data: 'reset', delayMs: 0 }))
      .toBe('id: \ndata: reset\n\n');
  });
});

describe('parseSseEventStream', () => {
  it('解析从响应面板复制的多条事件', () => {
    /** 模拟用户从 Network Response 复制的原始 SSE 文本。 */
    const source = `id: 1
event: task.queued
data: {"seq":1,"type":"task.queued"}

id: 2
event: task.started
data: {"seq":2,"type":"task.started"}

id: 3
event: context.window.updated
data: {"seq":3,"type":"context.window.updated"}`;

    expect(parseSseEventStream(source)).toEqual([
      { id: '1', event: 'task.queued', data: '{"seq":1,"type":"task.queued"}' },
      { id: '2', event: 'task.started', data: '{"seq":2,"type":"task.started"}' },
      { id: '3', event: 'context.window.updated', data: '{"seq":3,"type":"context.window.updated"}' },
    ]);
  });

  it('兼容 CRLF、多行 data、注释、retry 与空字段值', () => {
    /** 覆盖常见协议细节的原始 SSE 文本。 */
    const source = '\uFEFF: keep-alive\r\nevent: update\r\nid:\r\nretry: 1500\r\ndata: first\r\ndata: second\r\n\r\n';

    expect(parseSseEventStream(source)).toEqual([
      { event: 'update', id: '', retryMs: 1500, data: 'first\nsecond' },
    ]);
  });

  it('忽略未知字段、非法 retry 以及没有 data 的控制段落', () => {
    /** 不应生成事件或字段的协议内容。 */
    const source = 'id: cursor-only\nretry: 2s\nunknown: value\n\ndata: accepted\n';

    expect(parseSseEventStream(source)).toEqual([{ data: 'accepted' }]);
  });
});

describe('getSseEvents / getSseEventCount', () => {
  it('存在事件列表时直接返回；缺少显式事件列表时回退为历史 body 单条事件', () => {
    /** 含两条显式事件的动作。 */
    const explicit = sseAction({ sseEvents: [{ data: 'a' }, { data: 'b' }] });
    expect(getSseEvents(explicit)).toEqual([{ data: 'a' }, { data: 'b' }]);
    expect(getSseEventCount(explicit)).toBe(2);

    /** 未配置显式事件列表的历史动作。 */
    const fallback = sseAction({ sseEvents: undefined, body: 'legacy' });
    expect(getSseEvents(fallback)).toEqual([{ data: 'legacy' }]);
    expect(getSseEventCount(fallback)).toBe(1);
  });
});
