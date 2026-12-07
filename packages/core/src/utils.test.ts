import { describe, expect, it } from 'vitest';
import {
  HttpMethod,
  RequestBodyMode,
  RequestBodySourceMode,
  RuleActionType,
  RuleExecutionChannel,
} from '@req-freedom/shared';
import {
  countRegexCaptureGroups,
  escapeRegExp,
  getActionChannel,
  getMaxRegexCaptureRef,
  hasBodylessMethod,
  hasModifyRequestBody,
  isAbsoluteHttpUrl,
  isDnrAction,
  isExclusiveDnrAction,
  methodSupportsRequestBody,
  ruleRequiresRegexCapturing,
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

  it('动作能力与通道判定符合双通道架构约束', () => {
    expect(isDnrAction(RuleActionType.Block)).toBe(true);
    expect(isDnrAction(RuleActionType.ModifyHeaders)).toBe(true);
    expect(isDnrAction(RuleActionType.MockResponse)).toBe(false);

    expect(isExclusiveDnrAction(RuleActionType.Redirect)).toBe(true);
    expect(isExclusiveDnrAction(RuleActionType.ModifyHeaders)).toBe(false);

    expect(getActionChannel(RuleActionType.InjectParams)).toBe(RuleExecutionChannel.Dnr);
    expect(getActionChannel(RuleActionType.Delay)).toBe(RuleExecutionChannel.PagePatch);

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

  it('ruleRequiresRegexCapturing 与捕获组计数忽略转义反斜杠与非捕获分组', () => {
    expect(
      ruleRequiresRegexCapturing({
        actions: [{ type: RuleActionType.Redirect, redirectUrl: 'https://target.test/\\1' }],
      }),
    ).toBe(true);
    expect(
      ruleRequiresRegexCapturing({
        actions: [{ type: RuleActionType.Redirect, redirectUrl: 'https://target.test/\\\\1' }],
      }),
    ).toBe(false);
    expect(
      ruleRequiresRegexCapturing({
        actions: [{ type: RuleActionType.Redirect, redirectUrl: 'https://target.test/static' }],
      }),
    ).toBe(false);
    expect(getMaxRegexCaptureRef('https://a.test/\\\\9/\\2/\\1')).toBe(2);
    expect(countRegexCaptureGroups('^https://(?:a|b)/[(](?<id>\\d+)/\\((.*)\\)/(?<=x)(?!y)$')).toBe(2);
    expect(countRegexCaptureGroups('^https://(?P<host>[^/]+)/(.*)$')).toBe(2);
  });
});
