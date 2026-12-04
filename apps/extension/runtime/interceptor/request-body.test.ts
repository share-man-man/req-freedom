import { describe, expect, it, vi } from 'vitest';
import { RequestBodyMode, RequestBodySourceMode } from '@req-freedom/shared';
import {
  getFetchBodyByteLength,
  getRequestBodyByteLength,
  readFetchBodyText,
  readXhrBodyText,
  resolveModifiedRequestBody,
} from './request-body';

describe('request-body 字节数与文本读取', () => {
  it('计算字符串、TypedArray、ArrayBuffer、URLSearchParams 与 Request 的请求体大小', () => {
    // 中文字符在 UTF-8 中占 3 字节
    expect(getRequestBodyByteLength('你好')).toBe(6);
    expect(getRequestBodyByteLength(new Uint8Array([1, 2, 3, 4]))).toBe(4);
    expect(getRequestBodyByteLength(new ArrayBuffer(8))).toBe(8);
    expect(getRequestBodyByteLength(new URLSearchParams({ a: '1', b: '2' }))).toBe(7);
    expect(getRequestBodyByteLength(new Blob(['hello']))).toBe(5);
    expect(getRequestBodyByteLength(undefined)).toBe(0);

    /** 携带 Content-Length 请求头的 Request 输入。 */
    const req = new Request('https://api.example.com/upload', {
      method: 'POST',
      headers: { 'content-length': '128' },
      body: 'payload',
    });
    expect(getFetchBodyByteLength(req)).toBe(128);
    expect(getFetchBodyByteLength('https://api.example.com/upload', { body: 'abc' })).toBe(3);
  });

  it('读取 fetch 与 XHR 请求体文本时不消费原始 Request 的 body', async () => {
    /** 使用 Request 作为输入的 fetch 请求。 */
    const request = new Request('https://api.example.com/save', {
      method: 'POST',
      body: '{"hello":"world"}',
    });

    await expect(readFetchBodyText(request)).resolves.toBe('{"hello":"world"}');
    // 原 Request 仍可被后续真实 fetch 读取
    await expect(request.text()).resolves.toBe('{"hello":"world"}');

    await expect(
      readFetchBodyText('https://api.example.com/save', { body: new URLSearchParams({ k: 'v' }) }),
    ).resolves.toBe('k=v');
    await expect(readXhrBodyText(null)).resolves.toBe('');
    await expect(readXhrBodyText('raw-body')).resolves.toBe('raw-body');
    await expect(readXhrBodyText(new Blob(['blob-body']))).resolves.toBe('blob-body');
  });
});

describe('resolveModifiedRequestBody', () => {
  it('静态 Replace 不读取原请求体，MergeJson 与 Dynamic 按需读取并改写', async () => {
    /** 记录原请求体是否被惰性读取的间谍回调。 */
    const readOriginalBody = vi.fn(async () => '{"a":1,"nested":{"keep":true}}');

    /** 静态整体替换结果。 */
    const replaced = await resolveModifiedRequestBody(
      {
        sourceMode: RequestBodySourceMode.Static,
        mode: RequestBodyMode.Replace,
        content: '{"replaced":true}',
      },
      {
        url: 'https://api.example.com/save',
        method: 'POST',
        headers: {},
        readOriginalBody,
      },
    );
    expect(replaced).toBe('{"replaced":true}');
    expect(readOriginalBody).not.toHaveBeenCalled();

    /** 静态 JSON 深合并结果。 */
    const merged = await resolveModifiedRequestBody(
      {
        sourceMode: RequestBodySourceMode.Static,
        mode: RequestBodyMode.MergeJson,
        content: '{"nested":{"added":2}}',
      },
      {
        url: 'https://api.example.com/save',
        method: 'POST',
        headers: {},
        readOriginalBody,
      },
    );
    expect(JSON.parse(merged)).toEqual({ a: 1, nested: { keep: true, added: 2 } });
    expect(readOriginalBody).toHaveBeenCalledTimes(1);

    /** 动态函数改写结果。 */
    const dynamic = await resolveModifiedRequestBody(
      {
        sourceMode: RequestBodySourceMode.Dynamic,
        mode: RequestBodyMode.Replace,
        content: '',
        functionCode: 'function modify(req) { return { ...req.json, header: req.headers["x-env"] }; }',
      },
      {
        url: 'https://api.example.com/save',
        method: 'POST',
        headers: { 'x-env': 'canary' },
        readOriginalBody,
      },
    );
    expect(JSON.parse(dynamic)).toEqual({ a: 1, nested: { keep: true }, header: 'canary' });
    expect(readOriginalBody).toHaveBeenCalledTimes(2);
  });
});
