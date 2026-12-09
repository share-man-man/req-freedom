import { describe, expect, it } from 'vitest';
import {
  DnrRuleActionType,
  HttpMethod,
  RequestBodyMode,
  RequestBodySourceMode,
  RuleActionType,
} from '@req-freedom/shared';
import { dnrRuleRequiresRegexCapturing } from './dnr';
import {
  countRegexCaptureGroups,
  escapeRegExp,
  getMaxRegexCaptureRef,
  hasBodylessMethod,
  hasModifyRequestBody,
  isAbsoluteHttpUrl,
  methodSupportsRequestBody,
  tryParseJson,
} from './utils';

describe('core utils', () => {
  it('escapeRegExp 转义正则元字符并保留通配符 *', () => {
    expect(escapeRegExp('https://api.example.com/v1/*?a=1&b=[2]')).toBe(
      'https://api\\.example\\.com/v1/*\\?a=1&b=\\[2\\]',
    );
  });

  it('tryParseJson 区分合法与非法 JSON 而不抛错', () => {
    expect(tryParseJson('{"ok":true}')).toEqual({ ok: true, value: { ok: true } });
    expect(tryParseJson('{invalid')).toEqual({ ok: false });
  });

  it('isAbsoluteHttpUrl 仅接受 http 与 https 绝对地址', () => {
    expect(isAbsoluteHttpUrl('https://example.com/api')).toBe(true);
    expect(isAbsoluteHttpUrl('http://127.0.0.1:4317/api')).toBe(true);
    expect(isAbsoluteHttpUrl('/api/users')).toBe(false);
    expect(isAbsoluteHttpUrl('ftp://example.com/file')).toBe(false);
  });

  it('methodSupportsRequestBody 与 hasBodylessMethod 判定一致', () => {
    expect(methodSupportsRequestBody('GET')).toBe(false);
    expect(methodSupportsRequestBody('head')).toBe(false);
    expect(methodSupportsRequestBody('POST')).toBe(true);
    expect(methodSupportsRequestBody('put')).toBe(true);

    expect(hasBodylessMethod([])).toBe(true);
    expect(hasBodylessMethod([HttpMethod.Get])).toBe(true);
    expect(hasBodylessMethod([HttpMethod.Post, HttpMethod.Head])).toBe(true);
    expect(hasBodylessMethod([HttpMethod.Post, HttpMethod.Put])).toBe(false);
  });

  it('hasModifyRequestBody 准确识别页面补丁请求体改写动作', () => {
    expect(
      hasModifyRequestBody([
        {
          type: RuleActionType.ModifyRequest,
          body: {
            sourceMode: RequestBodySourceMode.Static,
            mode: RequestBodyMode.Replace,
            content: '{}',
          },
        },
      ]),
    ).toBe(true);
    expect(hasModifyRequestBody([{ type: RuleActionType.ModifyRequest }])).toBe(false);
  });

  it('dnrRuleRequiresRegexCapturing 与捕获组计数对齐 Chromium 行为', () => {
    // 只要指定了 regexSubstitution 即需要 requireCapturing: true（含 \0 或无反向引用）
    expect(
      dnrRuleRequiresRegexCapturing({
        id: 1,
        action: {
          type: DnrRuleActionType.Redirect,
          redirect: { regexSubstitution: 'https://target.test/\\0' },
        },
        condition: { regexFilter: '^https://a\\.test/.*$' },
      }),
    ).toBe(true);
    expect(
      dnrRuleRequiresRegexCapturing({
        id: 2,
        action: {
          type: DnrRuleActionType.Redirect,
          redirect: { regexSubstitution: 'https://target.test/static' },
        },
        condition: { regexFilter: '^https://a\\.test/.*$' },
      }),
    ).toBe(true);
    expect(
      dnrRuleRequiresRegexCapturing({
        id: 3,
        action: {
          type: DnrRuleActionType.Redirect,
          redirect: { url: 'https://target.test/static' },
        },
        condition: { regexFilter: '^https://a\\.test/.*$' },
      }),
    ).toBe(false);

    expect(getMaxRegexCaptureRef('https://a.test/\\\\9/\\2/\\1/\\0')).toBe(2);
    expect(countRegexCaptureGroups('^https://(?:a|b)/[(](?<id>\\d+)/\\((.*)\\)/(?<=x)(?!y)$')).toBe(2);
    expect(countRegexCaptureGroups('^https://(?P<host>[^/]+)/(.*)$')).toBe(2);
  });
});
