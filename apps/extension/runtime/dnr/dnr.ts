import type { Browser } from 'wxt/browser';
import type { DnrNativeRule, DnrRule } from '@req-freedom/shared';
import {
  compileDnrRuleSets,
  type CompiledDnrRuleSets,
} from '@req-freedom/core';

/** Chrome `declarativeNetRequest.Rule` 原生类型别名，避免与共享业务类型 `DnrRule` 冲突。 */
export type ChromeDnrRule = Browser.declarativeNetRequest.Rule;

/**
 * 将平台无关的 `DnrNativeRule` 静态断言并适配为 `Browser.declarativeNetRequest.Rule`。
 *
 * `packages/shared` 与 `packages/core` 不依赖浏览器扩展类型；此函数通过 `satisfies`
 * 在编译期锁定 1:1 字段兼容性，运行期零额外拷贝且**不解析动态变量**（保持所见即所得）。
 * @param dnrRule 归一化后的平台无关 DNR 规则
 * @returns Chrome `declarativeNetRequest.Rule` 对象
 */
export function toChromeDnrRule(dnrRule: DnrNativeRule): ChromeDnrRule {
  /** 经 TypeScript 结构兼容性静态检查后的原生规则引用。 */
  const nativeRule = dnrRule satisfies ChromeDnrRule;
  return nativeRule;
}

/**
 * 批量编译生效的业务 `DnrRule`，并分流为 `dynamic` 与 `session` 两套规则集。
 *
 * 直接复用 `@req-freedom/core` 的 `compileDnrRuleSets`：
 * - 不执行动态变量替换；
 * - 保留 `excludedResourceTypes: []`、`transform` 中 `""` 与 `HeaderInfo.values` 中 `""`；
 * - 同规则集重号隔离进 `conflicts`，跨规则集重号记录进 `crossTargetWarnings`。
 * @param rules 当前生效的 DNR 业务规则列表
 * @returns 分流后的动态/会话规则条目、同池冲突与跨池警告
 */
export function compileChromeDnrRuleSets(rules: readonly DnrRule[]): CompiledDnrRuleSets {
  return compileDnrRuleSets(rules);
}
