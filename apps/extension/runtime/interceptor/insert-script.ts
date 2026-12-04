import type { InsertScriptAction, RuleHit } from '@req-freedom/shared';
import {
  HttpMethod,
  InsertScriptCodeType,
  InsertScriptTiming,
  RuleActionType,
  RuleExecutionChannel,
} from '@req-freedom/shared';
import {
  createAppliedHit,
  filterActionsByType,
  filterRulesByChannel,
  findMatchedRules,
} from '@req-freedom/core';
import type { InterceptorRuleState } from './bridge-port';

/** 脚本注入执行器所需的依赖。 */
interface InsertScriptRunnerDeps {
  /** 读取当前页面生效的规则与总开关状态。 */
  getState: () => InterceptorRuleState;
  /** 向桥接脚本上报注入命中记录。 */
  reportRuleHits: (hits: RuleHit[]) => void;
}

/**
 * 把一条 InsertScript 规则的代码注入当前页面。
 *
 * CSS 走 <style>，JS 走 <script>（注入后代码同步执行，随即移除标签保持 DOM 干净）。
 * document_start 阶段 document.head 可能尚未生成，回落到 documentElement。
 * @param rule 注入动作配置
 */
function injectCode(rule: InsertScriptAction): void {
  /** 注入挂载点：优先 head，document_start 早期回落到 documentElement。 */
  const mount = document.head ?? document.documentElement;
  if (rule.codeType === InsertScriptCodeType.Css) {
    /** 承载样式的 style 元素。 */
    const style = document.createElement('style');
    style.textContent = rule.code;
    mount.appendChild(style);
    return;
  }
  /** 承载脚本的 script 元素。 */
  const script = document.createElement('script');
  script.textContent = rule.code;
  mount.appendChild(script);
  script.remove();
}

/**
 * 创建带页面级去重的脚本 / 样式注入执行器。
 * @param deps 规则状态读取与命中上报回调
 * @returns 每次规则更新后调用的注入检查函数
 */
export function createInsertScriptRunner(deps: InsertScriptRunnerDeps): () => void {
  /** 已注入的 InsertScript 动作唯一键，防止 storage 变更重推时重复注入。 */
  const injectedRuleIds = new Set<string>();

  return (): void => {
    /** 当前页面的规则与总开关状态。 */
    const state = deps.getState();
    if (!state.enabled) {
      return;
    }
    /** 命中当前页面 URL 的全部页面补丁规则。 */
    const matched = filterRulesByChannel(
      findMatchedRules(window.location.href, HttpMethod.Get, state.rules),
      RuleExecutionChannel.PagePatch,
    );
    for (const action of filterActionsByType(matched, RuleActionType.InsertScript)) {
      /** 当前注入动作所属的业务规则。 */
      const ownerRule = matched.find((rule) => rule.actions.includes(action));
      if (!ownerRule) {
        continue;
      }
      /** 注入动作唯一 ID，由规则 ID 与动作类型拼接而成。 */
      const actionId = `${ownerRule.id}:${action.type}`;
      if (injectedRuleIds.has(actionId)) {
        continue;
      }
      // 立即标记，避免重推时重复注入或重复挂载 DOMContentLoaded 监听
      injectedRuleIds.add(actionId);
      /**
       * 注入完成后上报一条命中；注入本身就是执行，无需二次推导。
       */
      const injectAndReport = (): void => {
        injectCode(action);
        deps.reportRuleHits([
          createAppliedHit(ownerRule.id, action.type, {
            url: window.location.href,
            method: HttpMethod.Get,
            at: Date.now(),
          }),
        ]);
      };
      if (action.timing === InsertScriptTiming.DocumentEnd && document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', injectAndReport, { once: true });
      } else {
        injectAndReport();
      }
    }
  };
}
