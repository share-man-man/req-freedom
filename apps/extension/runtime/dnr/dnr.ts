import { browser, type Browser } from 'wxt/browser';
import type { HeaderModification, Rule } from '@req-freedom/shared';
import {
  HeaderOperation,
  HeaderTarget,
  MatchType,
  RuleActionType,
  RuleExecutionChannel,
} from '@req-freedom/shared';
import { resolveDynamicVariables } from '@req-freedom/core';

/** DNR 规则类型别名，简化书写。 */
type DnrRule = Browser.declarativeNetRequest.Rule;

/**
 * 一个业务动作与它编译出的 DNR 规则。
 *
 * 保留动作类型是为了让注册结果能归到具体动作：DNR 逐条注册，一条规则的多个动作可能只有
 * 部分被浏览器接受，而命中统计与界面提示都需要知道到底是哪个动作没生效。
 */
export interface CompiledDnrRule {
  /** 编译来源的业务动作类型。 */
  actionType: RuleActionType;
  /** 编译出的 DNR 规则。 */
  dnrRule: DnrRule;
}

/**
 * 把规则的 URL 匹配配置转换为 DNR 的 condition。
 *
 * 编辑器的命中测试也用它编译草稿，再交给 `matchDnrCondition` 求值，
 * 保证「预览的语义」与「网络层实际执行的语义」出自同一处编译。
 * @param rule 业务规则
 * @returns DNR condition 对象
 */
export function toDnrCondition(rule: Rule): Browser.declarativeNetRequest.RuleCondition {
  /** 将大写 HTTP 方法转成 DNR 所需的小写格式。 */
  const requestMethods = rule.methods.map((method) => method.toLowerCase() as Browser.declarativeNetRequest.RequestMethod);
  switch (rule.matchType) {
    case MatchType.Regex:
      return { regexFilter: rule.pattern, ...(requestMethods.length ? { requestMethods } : {}) };
    case MatchType.Equals:
      return { urlFilter: `|${rule.pattern}|`, ...(requestMethods.length ? { requestMethods } : {}) };
    case MatchType.Wildcard:
    case MatchType.Contains:
    default:
      return { urlFilter: rule.pattern, ...(requestMethods.length ? { requestMethods } : {}) };
  }
}

/**
 * 把业务侧 Header 操作枚举转换为 DNR 的 HeaderOperation。
 * @param operation 业务侧操作枚举
 * @returns DNR 的 HeaderOperation
 */
function toDnrHeaderOperation(operation: HeaderOperation): Browser.declarativeNetRequest.HeaderOperation {
  switch (operation) {
    case HeaderOperation.Append:
      return browser.declarativeNetRequest.HeaderOperation.APPEND;
    case HeaderOperation.Remove:
      return browser.declarativeNetRequest.HeaderOperation.REMOVE;
    case HeaderOperation.Set:
    default:
      return browser.declarativeNetRequest.HeaderOperation.SET;
  }
}

/**
 * 按目标（请求头或响应头）筛出 Header 改写项并转换为 DNR 的 ModifyHeaderInfo 列表。
 * @param headers 动作中配置的全部 Header 改写项
 * @param target 目标侧（请求头或响应头）
 * @returns 可直接写入 DNR action 的 ModifyHeaderInfo 列表
 */
function toDnrHeaderInfos(
  headers: readonly HeaderModification[],
  target: HeaderTarget,
): Browser.declarativeNetRequest.ModifyHeaderInfo[] {
  return headers
    .filter((item) => item.target === target)
    .map((item) => {
      /** 去除首尾空白后的 Header 名称。 */
      const header = item.header.trim();
      /** Chrome DNR 对应的 Header 操作枚举。 */
      const operation = toDnrHeaderOperation(item.operation);
      // Chrome DNR 禁止 remove 携带 value，且要求 set / append 必须提供字符串 value。
      if (item.operation === HeaderOperation.Remove) {
        return { header, operation };
      }
      return {
        header,
        operation,
        value: resolveDynamicVariables(item.value ?? ''),
      };
    });
}

/**
 * 把一条统一 DNR 规则编译成一组 Chrome DNR 规则。
 * @param rule 业务规则
 * @param firstDnrId 该规则可使用的第一个 DNR 数字 ID
 * @param tabIds 作用域解析出的目标 tabId 列表；传入非空数组时以 session 规则语义附加 tabIds 条件，
 *   把规则限定到这些标签页（仅 declarativeNetRequest session 规则支持 tabIds 条件）
 * @returns 每个可执行动作对应的一条 DNR 规则
 *
 * 注意：动态变量（`{{uuid}}` 等）在此声明式编译阶段解析一次。DNR 规则由网络层原生执行，
 * 无法逐请求求值，因此同一次同步内命中的所有请求会拿到相同的值；真·逐请求动态请走页面补丁通道。
 */
export function toDnrRules(rule: Rule, firstDnrId: number, tabIds?: number[]): CompiledDnrRule[] {
  if (rule.channel !== RuleExecutionChannel.Dnr) {
    return [];
  }
  /** 规则共有的匹配条件；作用域规则附加 tabIds 把生效范围限定到目标标签页。 */
  const condition: Browser.declarativeNetRequest.RuleCondition =
    tabIds && tabIds.length > 0 ? { ...toDnrCondition(rule), tabIds } : toDnrCondition(rule);
  /** 编译出的 DNR 规则集合。 */
  const dnrRules: CompiledDnrRule[] = [];
  for (const action of rule.actions) {
    /** 每个动作都需要独立的 DNR ID。 */
    const id = firstDnrId + dnrRules.length;
    switch (action.type) {
      case RuleActionType.Block:
        dnrRules.push({
          actionType: action.type,
          dnrRule: { id, condition, action: { type: browser.declarativeNetRequest.RuleActionType.BLOCK } },
        });
        break;
      case RuleActionType.Redirect:
        dnrRules.push({
          actionType: action.type,
          dnrRule: {
            id,
            condition,
            action: {
              type: browser.declarativeNetRequest.RuleActionType.REDIRECT,
              redirect:
                rule.matchType === MatchType.Regex
                  ? { regexSubstitution: resolveDynamicVariables(action.redirectUrl) }
                  : { url: resolveDynamicVariables(action.redirectUrl) },
            },
          },
        });
        break;
      case RuleActionType.InjectParams:
        dnrRules.push({
          actionType: action.type,
          dnrRule: {
            id,
            condition,
            action: {
              type: browser.declarativeNetRequest.RuleActionType.REDIRECT,
              redirect: {
                transform: {
                  queryTransform: {
                    addOrReplaceParams: Object.entries(action.params).map(([key, value]) => ({ key, value: resolveDynamicVariables(value) })),
                  },
                },
              },
            },
          },
        });
        break;
      case RuleActionType.ModifyHeaders: {
        /** 请求头修改项（值内动态变量在同步时解析一次）。 */
        const requestHeaders = toDnrHeaderInfos(action.headers, HeaderTarget.Request);
        /** 响应头修改项（值内动态变量在同步时解析一次）。 */
        const responseHeaders = toDnrHeaderInfos(action.headers, HeaderTarget.Response);
        if (requestHeaders.length || responseHeaders.length) {
          dnrRules.push({
            actionType: action.type,
            dnrRule: {
              id,
              condition,
              action: {
                type: browser.declarativeNetRequest.RuleActionType.MODIFY_HEADERS,
                ...(requestHeaders.length ? { requestHeaders } : {}),
                ...(responseHeaders.length ? { responseHeaders } : {}),
              },
            },
          });
        }
        break;
      }
      default:
        break;
    }
  }
  return dnrRules;
}
