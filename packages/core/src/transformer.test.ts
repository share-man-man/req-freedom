import { describe, expect, it } from 'vitest';
import {
  HeaderOperation,
  HttpMethod,
  LEGACY_MODIFY_REQUEST_BODY_ACTION_TYPE,
  MatchType,
  PagePatchTarget,
  RequestBodyMode,
  RequestBodySourceMode,
  RuleActionType,
  RuleExecutionChannel,
  isPagePatchRule,
  isRequestPagePatchRule,
  type RuleGroup,
} from '@req-freedom/shared';
import { migrateRuleGroups } from './migration';
import {
  applyRequestHeaderModifications,
  headerEntriesToRecord,
  mergePageResponseHeaders,
} from './transformer';

describe('applyRequestHeaderModifications', () => {
  it('按顺序支持设置、追加与移除，头名大小写不敏感', () => {
    /** 页面原始设置的请求头列表。 */
    const initial = [
      { name: 'X-Trace-Id', value: 'old' },
      { name: 'X-Tag', value: 'a' },
      { name: 'X-Drop', value: '1' },
    ];
    /** 依次应用的修改项。 */
    const result = applyRequestHeaderModifications(
      initial,
      [
        { operation: HeaderOperation.Set, header: ' x-trace-id ', value: '{{id}}' },
        { operation: HeaderOperation.Append, header: 'X-Tag', value: 'b' },
        { operation: HeaderOperation.Remove, header: 'x-drop' },
      ],
      (value) => value.replace('{{id}}', 'new-1'),
    );

    expect(result).toEqual([
      { name: 'X-Tag', value: 'a' },
      { name: 'x-trace-id', value: 'new-1' },
      { name: 'X-Tag', value: 'b' },
    ]);
    expect(headerEntriesToRecord(result)).toEqual({
      'x-tag': 'a, b',
      'x-trace-id': 'new-1',
    });
  });

  it('自动忽略空白头名与浏览器禁止页面脚本修改的请求头', () => {
    /** 初始请求头列表。 */
    const initial = [{ name: 'X-Keep', value: '1' }];
    /** 包含受保护请求头与空白头名的修改项。 */
    const result = applyRequestHeaderModifications(initial, [
      { operation: HeaderOperation.Set, header: '   ', value: 'x' },
      { operation: HeaderOperation.Set, header: 'Cookie', value: 'a=1' },
      { operation: HeaderOperation.Set, header: 'Origin', value: 'https://evil.example' },
      { operation: HeaderOperation.Set, header: 'Sec-Fetch-Mode', value: 'cors' },
      { operation: HeaderOperation.Set, header: 'Proxy-Authorization', value: 'Basic x' },
      { operation: HeaderOperation.Set, header: 'X-Custom', value: 'ok' },
    ]);

    expect(result).toEqual([
      { name: 'X-Keep', value: '1' },
      { name: 'X-Custom', value: 'ok' },
    ]);
  });
});

describe('mergePageResponseHeaders', () => {
  it('在真实响应头上大小写不敏感地覆盖与追加，并过滤受保护响应头', () => {
    /** 真实响应头与自定义响应头合并结果。 */
    const merged = mergePageResponseHeaders(
      { 'Content-Type': 'application/json', 'X-Real': '1' },
      {
        'x-real': 'override-{{v}}',
        'X-Extra': 'added',
        'Set-Cookie': 'sid=1',
        'set-cookie2': 'sid=2',
        '  ': 'ignored',
      },
      (value) => value.replace('{{v}}', '2'),
    );

    expect(merged).toEqual({
      'content-type': 'application/json',
      'x-real': 'override-2',
      'x-extra': 'added',
    });
  });
});

describe('migrateRuleGroups', () => {
  it('将旧版 modify-request-body 动作无损迁移为 modify-request，且保持幂等', () => {
    /** 模拟旧版 storage 中的规则分组。 */
    const legacyGroups = [
      {
        id: 'group-1',
        name: '默认分组',
        enabled: true,
        updatedAt: '2026-08-01T00:00:00.000Z',
        rules: [
          {
            id: 'rule-legacy',
            name: '旧改请求体规则',
            enabled: true,
            channel: RuleExecutionChannel.PagePatch,
            methods: [HttpMethod.Post],
            matchType: MatchType.Contains,
            pattern: '/api/order',
            actions: [
              {
                type: LEGACY_MODIFY_REQUEST_BODY_ACTION_TYPE,
                sourceMode: RequestBodySourceMode.Dynamic,
                mode: RequestBodyMode.MergeJson,
                content: '{}',
                functionCode: 'function modify(req) { return req.json; }',
              },
            ],
          },
        ],
      },
    ] as unknown as RuleGroup[];

    /** 首次迁移结果。 */
    const first = migrateRuleGroups(legacyGroups);
    expect(first.migrated).toBe(true);
    /** 迁移后的首条规则。 */
    const migratedRule = first.groups[0]?.rules[0];
    expect(
      migratedRule && isPagePatchRule(migratedRule) && isRequestPagePatchRule(migratedRule)
        ? migratedRule.pagePatch
        : undefined,
    ).toEqual({
      target: PagePatchTarget.Request,
      condition: {
        matchType: MatchType.Contains,
        pattern: '/api/order',
        methods: [HttpMethod.Post],
      },
      actions: [
        {
          type: RuleActionType.ModifyRequest,
          body: {
            sourceMode: RequestBodySourceMode.Dynamic,
            functionCode: 'function modify(req) { return req.json; }',
          },
        },
      ],
    });

    /** 再次执行迁移应保持幂等。 */
    const second = migrateRuleGroups(first.groups);
    expect(second.migrated).toBe(false);
    expect(second.groups).toEqual(first.groups);
  });
});
