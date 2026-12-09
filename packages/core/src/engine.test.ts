import { describe, expect, it } from 'vitest';
import type {
  DnrRule,
  DocumentPagePatchRule,
  PagePatchRequestCondition,
  PagePatchRule,
  RequestPagePatchRule,
  Rule,
} from '@req-freedom/shared';
import {
  DnrRuleActionType,
  HttpMethod,
  InsertScriptCodeType,
  InsertScriptTiming,
  MatchType,
  MockBodyType,
  MockResponseDelivery,
  MockResponseMode,
  PagePatchTarget,
  RuleActionType,
  RuleExecutionChannel,
  isDnrRule,
  isPagePatchRule,
} from '@req-freedom/shared';
import { filterRulesByChannel, findMatchedDocumentRules, findMatchedRules } from './engine';

/**
 * 构造一条用于请求级页面补丁匹配测试的规则。
 * @param id 规则 ID
 * @param matchType 匹配方式
 * @param pattern 匹配模式
 * @param options 可选的 `enabled` 与 `condition` 覆写
 * @returns 字段完整的 v6 请求级页面补丁规则
 */
function rule(
  id: string,
  matchType: MatchType,
  pattern: string,
  options: { enabled?: boolean; condition?: Partial<PagePatchRequestCondition> } = {},
): RequestPagePatchRule {
  return {
    id,
    name: id,
    enabled: options.enabled ?? true,
    channel: RuleExecutionChannel.PagePatch,
    pagePatch: {
      target: PagePatchTarget.Request,
      condition: {
        matchType,
        pattern,
        ...options.condition,
      },
      actions: [
        {
          type: RuleActionType.MockResponse,
          delivery: MockResponseDelivery.Buffered,
          mode: MockResponseMode.Static,
          statusCode: 200,
          bodyType: MockBodyType.Json,
          body: '{}',
        },
      ],
    },
  };
}

/**
 * 断言某条页面补丁规则是否命中给定请求。
 * @param target 待测规则
 * @param url 完整请求 URL
 * @param method 请求方法
 * @returns 是否命中
 */
function matches(target: PagePatchRule, url: string, method = 'GET'): boolean {
  return findMatchedRules(url, method, [target]).length > 0;
}

describe('findMatchedRules & findMatchedDocumentRules', () => {
  it('Contains 按子串匹配', () => {
    /** 子串匹配测试规则。 */
    const target = rule('a', MatchType.Contains, '/api/users');

    expect(matches(target, 'https://x.com/api/users/1')).toBe(true);
    expect(matches(target, 'https://x.com/api/orders')).toBe(false);
  });

  it('Equals 要求完全相等', () => {
    /** 完全相等测试规则。 */
    const target = rule('a', MatchType.Equals, 'https://x.com/api');

    expect(matches(target, 'https://x.com/api')).toBe(true);
    expect(matches(target, 'https://x.com/api?q=1')).toBe(false);
  });

  it('Wildcard 首尾锚定，* 匹配任意字符', () => {
    /** 通配符测试规则。 */
    const target = rule('a', MatchType.Wildcard, 'https://x.com/api/*');

    expect(matches(target, 'https://x.com/api/users')).toBe(true);
    expect(matches(target, 'https://y.com/?next=https://x.com/api/users')).toBe(false);
  });

  it('Regex 非法时静默不匹配而非抛错', () => {
    /** 非法正则测试规则。 */
    const target = rule('a', MatchType.Regex, '([');

    expect(() => matches(target, 'https://x.com/api')).not.toThrow();
    expect(matches(target, 'https://x.com/api')).toBe(false);
  });

  it('省略 methods 表示不限方法', () => {
    /** 不限方法的测试规则。 */
    const target = rule('a', MatchType.Contains, '/api');

    for (const method of ['GET', 'POST', 'DELETE']) {
      expect(matches(target, 'https://x.com/api', method)).toBe(true);
    }
  });

  it('方法比较大小写不敏感', () => {
    /** 限定 POST 方法的测试规则。 */
    const target = rule('a', MatchType.Contains, '/api', {
      condition: { methods: [HttpMethod.Post] },
    });

    expect(matches(target, 'https://x.com/api', 'post')).toBe(true);
    expect(matches(target, 'https://x.com/api', 'POST')).toBe(true);
    expect(matches(target, 'https://x.com/api', 'get')).toBe(false);
  });

  it('停用的规则不参与匹配', () => {
    /** 已停用的测试规则。 */
    const target = rule('a', MatchType.Contains, '/api', { enabled: false });

    expect(matches(target, 'https://x.com/api')).toBe(false);
  });

  it('保持传入顺序返回全部命中规则，且请求匹配与文档匹配互不串用', () => {
    /** 首条请求规则。 */
    const first = rule('first', MatchType.Contains, '/api');
    /** 次条请求规则。 */
    const second = rule('second', MatchType.Contains, '/api');
    /** 文档注入规则。 */
    const docRule: DocumentPagePatchRule = {
      id: 'doc-1',
      name: 'Doc',
      enabled: true,
      channel: RuleExecutionChannel.PagePatch,
      pagePatch: {
        target: PagePatchTarget.Document,
        condition: { matchType: MatchType.Contains, pattern: '/api' },
        action: {
          type: RuleActionType.InsertScript,
          codeType: InsertScriptCodeType.Css,
          timing: InsertScriptTiming.DocumentEnd,
          code: 'body {}',
        },
      },
    };

    expect(
      findMatchedRules('https://x.com/api', 'GET', [first, docRule, second]).map((item) => item.id),
    ).toEqual(['first', 'second']);
    expect(
      findMatchedDocumentRules('https://x.com/api', [first, docRule, second]).map((item) => item.id),
    ).toEqual(['doc-1']);
  });
});

describe('通道类型守卫与 filterRulesByChannel 重载收窄', () => {
  it('按 channel 精确区分并收窄 DnrRule 与 PagePatchRule', () => {
    /** 示例 DNR 规则。 */
    const dnrRule: DnrRule = {
      id: 'dnr-1',
      name: 'Block',
      enabled: true,
      channel: RuleExecutionChannel.Dnr,
      dnr: {
        id: 1000,
        action: { type: DnrRuleActionType.Block },
        condition: { urlFilter: '/tracker' },
      },
    };
    /** 示例页面补丁规则。 */
    const pageRule = rule('page-1', MatchType.Contains, '/api');
    /** 混合通道列表。 */
    const mixed: Rule[] = [dnrRule, pageRule];

    expect(isDnrRule(dnrRule)).toBe(true);
    expect(isPagePatchRule(dnrRule)).toBe(false);
    expect(isPagePatchRule(pageRule)).toBe(true);
    expect(isDnrRule(pageRule)).toBe(false);

    /** 收窄后的 DNR 规则列表。 */
    const dnrOnly: DnrRule[] = filterRulesByChannel(mixed, RuleExecutionChannel.Dnr);
    /** 收窄后的页面补丁规则列表。 */
    const pageOnly: PagePatchRule[] = filterRulesByChannel(mixed, RuleExecutionChannel.PagePatch);

    expect(dnrOnly.map((item) => item.dnr.id)).toEqual([1000]);
    expect(pageOnly.map((item) => item.pagePatch.condition.pattern)).toEqual(['/api']);
  });
});

describe('正则缓存', () => {
  it('同一模式重复匹配结果稳定', () => {
    /** 通配符缓存测试规则。 */
    const wildcard = rule('wildcard', MatchType.Wildcard, 'https://x.com/api/*');

    expect(matches(wildcard, 'https://x.com/api/a')).toBe(true);
    expect(matches(wildcard, 'https://y.com/api/a')).toBe(false);
    expect(matches(wildcard, 'https://x.com/api/b')).toBe(true);
  });

  it('非法正则重复匹配始终不命中', () => {
    /** 非法正则缓存测试规则。 */
    const invalid = rule('invalid', MatchType.Regex, '(');

    expect(matches(invalid, 'https://x.com/(')).toBe(false);
    expect(matches(invalid, 'https://x.com/(')).toBe(false);
  });

  it('Wildcard 与 Regex 使用同一模式字符串时互不串用', () => {
    /** 通配符下 `.` 是字面量，正则下 `.` 匹配任意字符。 */
    const pattern = 'https://x.com/a.b';

    expect(matches(rule('w', MatchType.Wildcard, pattern), 'https://x.com/aXb')).toBe(false);
    expect(matches(rule('r', MatchType.Regex, pattern), 'https://x.com/aXb')).toBe(true);
    expect(matches(rule('w2', MatchType.Wildcard, pattern), 'https://x.com/a.b')).toBe(true);
  });
});
