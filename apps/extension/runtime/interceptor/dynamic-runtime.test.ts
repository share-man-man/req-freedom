import { describe, expect, it, vi } from 'vitest';
import type { DynamicMockResponseAction } from '@req-freedom/shared';
import {
  MockBodyType,
  MockResponseDelivery,
  MockResponseMode,
  RuleActionType,
  SseEndBehavior,
  SseSendMode,
} from '@req-freedom/shared';
import {
  buildMockResponseHeaders,
  buildPassthroughFetchHeaders,
  createDynamicRequestContext,
  createDynamicResponseContext,
  executeDynamicMock,
  executeDynamicRequestBody,
  parseRawResponseHeaders,
  toBrowserHeaders,
} from './dynamic-runtime';

describe('dynamic-runtime 上下文与函数执行', () => {
  it('正确构造请求与响应快照（查询参数、大小写方法与可选 JSON）', () => {
    /** JSON 请求上下文。 */
    const req = createDynamicRequestContext(
      'https://api.example.com/items?page=2&tag=a&tag=b',
      'post',
      { 'x-env': 'test' },
      '{"id":42}',
    );
    expect(req).toEqual({
      url: 'https://api.example.com/items?page=2&tag=a&tag=b',
      method: 'POST',
      headers: { 'x-env': 'test' },
      query: { page: '2', tag: 'b' },
      body: '{"id":42}',
      json: { id: 42 },
    });

    /** 非 JSON 文本请求不含 json 字段。 */
    const plainReq = createDynamicRequestContext('https://api.example.com/', 'get', {}, 'plain');
    expect(plainReq).not.toHaveProperty('json');

    /** 2xx 响应快照。 */
    const okRes = createDynamicResponseContext('https://api.example.com/', 201, 'Created', {}, '{"ok":true}');
    /** 5xx 响应快照。 */
    const errRes = createDynamicResponseContext('https://api.example.com/', 500, 'Error', {}, 'oops');
    expect(okRes.ok).toBe(true);
    expect(okRes.json).toEqual({ ok: true });
    expect(errRes.ok).toBe(false);
    expect(errRes).not.toHaveProperty('json');
  });

  it('executeDynamicMock 支持同步/异步函数、passthrough 回退与异常兜底', async () => {
    /** 请求上下文。 */
    const req = createDynamicRequestContext('https://api.example.com/u?id=9', 'GET', {}, '');
    /** 真实响应上下文。 */
    const res = createDynamicResponseContext('https://api.example.com/u?id=9', 200, 'OK', {}, '{"orig":1}');

    /** 异步返回对象的动态 Mock 动作。 */
    const asyncAction: DynamicMockResponseAction = {
      type: RuleActionType.MockResponse,
      mode: MockResponseMode.Dynamic,
      delivery: MockResponseDelivery.Buffered,
      statusCode: 200,
      functionCode: 'async function mock(req) { return { id: req.query.id }; }',
    };
    await expect(executeDynamicMock(asyncAction, req)).resolves.toBe('{"id":"9"}');

    /** 基于真实响应且未返回值时保留原响应体。 */
    const noopPassthrough: DynamicMockResponseAction = {
      type: RuleActionType.MockResponse,
      mode: MockResponseMode.Dynamic,
      delivery: MockResponseDelivery.Buffered,
      passthrough: true,
      functionCode: 'function mock() {}',
    };
    await expect(executeDynamicMock(noopPassthrough, req, res)).resolves.toBe('{"orig":1}');

    /** 执行抛错时：基于真实响应回退原响应体，短路 Mock 返回结构化错误对象。 */
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    /** 会抛异常的动态 Mock 动作。 */
    const brokenAction: DynamicMockResponseAction = {
      ...asyncAction,
      functionCode: 'function mock() { throw new Error("boom"); }',
    };
    await expect(executeDynamicMock(brokenAction, req, res)).resolves.toBe('{"orig":1}');
    await expect(executeDynamicMock(brokenAction, req)).resolves.toBe(
      JSON.stringify({ error: 'ReqFreedom dynamic mock execution failed', message: 'boom' }),
    );
    errorSpy.mockRestore();
  });

  it('executeDynamicRequestBody 序列化返回值并在 undefined 或异常时保留原请求体', async () => {
    /** 请求上下文。 */
    const req = createDynamicRequestContext('https://api.example.com/save', 'POST', {}, '{"a":1}');

    await expect(
      executeDynamicRequestBody(
        'function modify(req) { return { ...req.json, patched: true }; }',
        req,
        '{"a":1}',
      ),
    ).resolves.toBe('{"a":1,"patched":true}');

    await expect(
      executeDynamicRequestBody('function modify() {}', req, '{"a":1}'),
    ).resolves.toBe('{"a":1}');

    /** 抑制预期错误日志输出。 */
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(
      executeDynamicRequestBody('function modify() { throw new Error("bad"); }', req, '{"a":1}'),
    ).resolves.toBe('{"a":1}');
    errorSpy.mockRestore();
  });
});

describe('dynamic-runtime 响应头构造与解析', () => {
  it('构造普通与 SSE Mock 响应头时过滤受保护头并按大小写覆盖 Content-Type', () => {
    /** 带自定义 Content-Type 与受保护 Set-Cookie 的静态 Mock 动作。 */
    const bufferedHeaders = buildMockResponseHeaders({
      type: RuleActionType.MockResponse,
      mode: MockResponseMode.Static,
      delivery: MockResponseDelivery.Buffered,
      bodyType: MockBodyType.Json,
      statusCode: 200,
      body: '{}',
      responseHeaders: {
        'content-type': 'application/vnd.custom+json',
        'Set-Cookie': 'sid=1',
        'X-Test': 'ok',
      },
    });
    expect(bufferedHeaders).toEqual({
      'X-Test': 'ok',
      'Content-Type': 'application/vnd.custom+json',
    });

    /** SSE 动作固定 Content-Type 并补齐 Cache-Control: no-cache。 */
    const sseHeaders = buildMockResponseHeaders({
      type: RuleActionType.MockResponse,
      delivery: MockResponseDelivery.Sse,
      sseSendMode: SseSendMode.Auto,
      sseEndBehavior: SseEndBehavior.Close,
      sseEvents: [{ data: 'ping' }],
      responseHeaders: { 'Content-Type': 'text/plain', 'X-Stream': '1' },
    });
    expect(sseHeaders).toEqual({
      'X-Stream': '1',
      'Cache-Control': 'no-cache',
      'Content-Type': 'text/event-stream; charset=utf-8',
    });
  });

  it('toBrowserHeaders、buildPassthroughFetchHeaders 与 parseRawResponseHeaders 正确处理头映射', () => {
    /** 过滤 Set-Cookie 后的浏览器 Headers。 */
    const browserHeaders = toBrowserHeaders({ 'X-Ok': '1', 'Set-Cookie': 'bad=1' });
    expect(browserHeaders.get('x-ok')).toBe('1');
    expect(browserHeaders.get('set-cookie')).toBeNull();

    /** 叠加覆盖后的 passthrough Headers。 */
    const merged = buildPassthroughFetchHeaders(
      new Headers({ 'x-origin': '1', 'x-keep': 'yes' }),
      { 'X-Origin': '2', 'Set-Cookie': 'blocked' },
    );
    expect(merged.get('x-origin')).toBe('2');
    expect(merged.get('x-keep')).toBe('yes');
    expect(merged.get('set-cookie')).toBeNull();

    expect(parseRawResponseHeaders('Content-Type: application/json\r\nX-Id: 7\r\n')).toEqual({
      'content-type': 'application/json',
      'x-id': '7',
    });
  });
});
