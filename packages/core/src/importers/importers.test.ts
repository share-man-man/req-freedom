import { describe, expect, it } from 'vitest';
import type { RequestPagePatchRule } from '@req-freedom/shared';
import {
  BodyMatchType,
  DnrRequestMethod,
  DnrRuleActionType,
  HttpMethod,
  MatchType,
  MockBodyType,
  MockResponseDelivery,
  MockResponseMode,
  PagePatchTarget,
  RuleActionType,
  RuleExecutionChannel,
  RuleImportErrorCode,
  RuleImportWarningCode,
} from '@req-freedom/shared';
import { createRuleFromCurl, parseCurlRequest, parseHarRules } from './index';

describe('parseCurlRequest & createRuleFromCurl', () => {
  it('解析常见多行 cURL、紧凑 -H/-X 选项并剔除 URL fragment', () => {
    /** 包含多行续行、标准与紧凑 Header 选项以及 JSON 请求体的 cURL 命令。 */
    const curl = `curl 'https://api.example.com/graphql#frag' \\
      -XPUT \\
      -H 'Content-Type: application/json' \\
      -H'X-Trace: abc' \\
      --data-raw '{"operationName":"GetUsers","query":"{ users { id } }"}'`;
    /** 解析后的请求快照。 */
    const parsed = parseCurlRequest(curl);

    expect(parsed).toEqual({
      url: 'https://api.example.com/graphql',
      method: HttpMethod.Put,
      headers: {
        'Content-Type': 'application/json',
        'X-Trace': 'abc',
      },
      body: '{"operationName":"GetUsers","query":"{ users { id } }"}',
    });

    /** 根据 GraphQL 请求生成的 Mock 规则草稿。 */
    const mockRule = createRuleFromCurl(parsed, RuleActionType.MockResponse) as RequestPagePatchRule;
    expect(mockRule.channel).toBe(RuleExecutionChannel.PagePatch);
    expect(mockRule.name).toBe('PUT GetUsers');
    expect(mockRule.pagePatch.target).toBe(PagePatchTarget.Request);
    expect(mockRule.pagePatch.condition).toEqual({
      matchType: MatchType.Equals,
      pattern: 'https://api.example.com/graphql',
      methods: [HttpMethod.Put],
      bodyMatch: {
        type: BodyMatchType.GraphQlOperation,
        value: 'GetUsers',
      },
    });

    /** 根据同一 GraphQL 请求生成的 DNR 重定向规则草稿：预填 urlFilter 与小写方法且绝不挂 bodyMatch。 */
    const redirectRule = createRuleFromCurl(parsed, DnrRuleActionType.Redirect, {
      redirectUrl: 'https://staging.example.com/graphql',
      nextDnrId: 1024,
    });
    expect(redirectRule.channel).toBe(RuleExecutionChannel.Dnr);
    expect('bodyMatch' in redirectRule).toBe(false);
    expect(redirectRule.dnr).toEqual({
      id: 1024,
      action: {
        type: DnrRuleActionType.Redirect,
        redirect: { url: 'https://staging.example.com/graphql' },
      },
      condition: {
        urlFilter: '|https://api.example.com/graphql|',
        requestMethods: [DnrRequestMethod.Put],
      },
    });
  });

  it('支持 -G 把 --data 参数拼接到 URL 查询串并默认按 GET 解析', () => {
    /** 使用 -G 与多个 -d 的查询命令。 */
    const parsed = parseCurlRequest(
      "curl -G --url https://api.example.com/search -d 'q=test' -d 'page=2'",
    );

    expect(parsed.method).toBe(HttpMethod.Get);
    expect(parsed.url).toBe('https://api.example.com/search?q=test&page=2');
    expect(parsed.body).toBeUndefined();
  });

  it('对非法 cURL 语法和不支持的参数抛出稳定错误码', () => {
    expect(() => parseCurlRequest('   ')).toThrow(RuleImportErrorCode.CurlEmpty);
    expect(() => parseCurlRequest('wget https://example.com')).toThrow(
      RuleImportErrorCode.CurlCommandRequired,
    );
    expect(() => parseCurlRequest("curl 'https://example.com")).toThrow(
      RuleImportErrorCode.CurlQuoteUnclosed,
    );
    expect(() => parseCurlRequest('curl https://example.com | jq')).toThrow(
      RuleImportErrorCode.CurlShellSyntaxUnsupported,
    );
    expect(() => parseCurlRequest('curl -H')).toThrow(RuleImportErrorCode.CurlOptionValueRequired);
    expect(() => parseCurlRequest('curl https://example.com -d @body.json')).toThrow(
      RuleImportErrorCode.CurlFileInputUnsupported,
    );
    expect(() => parseCurlRequest('curl -K config.txt https://example.com')).toThrow(
      RuleImportErrorCode.CurlConfigUnsupported,
    );
    expect(() => parseCurlRequest('curl -X GET')).toThrow(RuleImportErrorCode.CurlUrlRequired);
    expect(() => parseCurlRequest('curl ftp://example.com/file')).toThrow(
      RuleImportErrorCode.CurlUrlInvalid,
    );
    expect(() => parseCurlRequest('curl -X TRACE https://example.com')).toThrow(
      RuleImportErrorCode.HttpMethodUnsupported,
    );
  });
});

describe('parseHarRules', () => {
  it('解析 HAR 文本与 base64 响应、过滤传输层与受保护头、标记重复和敏感参数警告', () => {
    /** UTF-8 文本经 base64 编码后的载荷。 */
    const base64Json = btoa('{"ok":true}');
    /** 包含多类条目的 HAR 1.2 文档。 */
    const har = {
      log: {
        entries: [
          {
            _resourceType: 'fetch',
            request: {
              method: 'POST',
              url: 'https://api.example.com/graphql?token=secret#section',
              postData: { text: '{"operationName":"FetchProfile"}' },
            },
            response: {
              status: 201,
              statusText: 'Created',
              headers: [
                { name: 'Content-Type', value: 'application/json; charset=utf-8' },
                { name: 'Content-Length', value: '11' },
                { name: 'Set-Cookie', value: 'sid=1' },
                { name: 'X-Custom', value: 'a' },
                { name: 'X-Custom', value: 'b' },
              ],
              content: {
                mimeType: 'application/json; charset=utf-8',
                encoding: 'base64',
                text: base64Json,
              },
            },
          },
          {
            _resourceType: 'xhr',
            request: {
              method: 'POST',
              url: 'https://api.example.com/graphql?token=secret',
              postData: { text: '{"operationName":"FetchProfile"}' },
            },
            response: {
              status: 200,
              headers: [],
              content: { mimeType: 'text/plain', text: 'duplicate' },
            },
          },
          {
            // 非 fetch/xhr 资源类型应被过滤
            _resourceType: 'image',
            request: { method: 'GET', url: 'https://cdn.example.com/logo.png' },
            response: {
              status: 200,
              headers: [],
              content: { mimeType: 'image/png', text: 'binary' },
            },
          },
        ],
      },
    };

    /** 解析出的全部候选规则。 */
    const candidates = parseHarRules(JSON.stringify(har));
    expect(candidates).toHaveLength(2);

    /** 首条候选规则。 */
    const first = candidates[0];
    /** 首条请求级规则。 */
    const firstRule = first?.rule as RequestPagePatchRule;
    expect(first?.warnings).toEqual([RuleImportWarningCode.SensitiveQuery]);
    expect(firstRule.name).toBe('POST FetchProfile');
    expect(firstRule.pagePatch.condition).toEqual({
      matchType: MatchType.Equals,
      pattern: 'https://api.example.com/graphql?token=secret',
      methods: [HttpMethod.Post],
      bodyMatch: {
        type: BodyMatchType.GraphQlOperation,
        value: 'FetchProfile',
      },
    });
    expect(firstRule.pagePatch.actions[0]).toEqual({
      type: RuleActionType.MockResponse,
      delivery: MockResponseDelivery.Buffered,
      mode: MockResponseMode.Static,
      statusCode: 201,
      statusText: 'Created',
      bodyType: MockBodyType.Json,
      body: '{"ok":true}',
      responseHeaders: {
        'Content-Type': 'application/json; charset=utf-8',
        'X-Custom': 'a, b',
      },
    });

    /** 重复请求候选应带上 DuplicateRequest 与 SensitiveQuery 两条警告。 */
    const second = candidates[1];
    expect(second?.warnings).toEqual([
      RuleImportWarningCode.DuplicateRequest,
      RuleImportWarningCode.SensitiveQuery,
    ]);
  });

  it('拒绝非法 JSON 或缺少 log.entries 结构的 HAR 文本', () => {
    expect(() => parseHarRules('{invalid')).toThrow(RuleImportErrorCode.HarJsonInvalid);
    expect(() => parseHarRules('{"log":{}}')).toThrow(RuleImportErrorCode.HarStructureInvalid);
  });

  it('将 1xx 状态码回落为 200 并过滤 HTTP/2 伪头与非 Latin-1 响应头', () => {
    /** 包含 101 状态码与非法响应头的 HAR 文档。 */
    const har = {
      log: {
        entries: [
          {
            request: { method: 'GET', url: 'https://api.example.com/upgrade' },
            response: {
              status: 101,
              headers: [
                { name: ':status', value: '101' },
                { name: 'X-Invalid', value: '中文' },
                { name: 'X-Valid', value: 'ok' },
              ],
              content: { mimeType: 'text/plain', text: 'switched' },
            },
          },
        ],
      },
    };
    /** 解析出的单条候选动作。 */
    const action = (parseHarRules(JSON.stringify(har))[0]?.rule as RequestPagePatchRule).pagePatch
      .actions[0];
    expect(action).toMatchObject({
      statusCode: 200,
      responseHeaders: { 'X-Valid': 'ok' },
    });
  });
});
