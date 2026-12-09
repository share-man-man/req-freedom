import { PagePatchTarget } from '../enums/rule';
import type {
  DocumentPagePatchRule,
  PagePatchAction,
  PagePatchRule,
  RequestPagePatchRule,
} from '../types/rule';

/**
 * 判断页面补丁规则是否为请求级规则（`pagePatch.target === 'request'`）。
 * @param rule 页面补丁规则
 * @returns 属于请求级页面补丁规则时返回 `true`
 */
export function isRequestPagePatchRule(rule: PagePatchRule): rule is RequestPagePatchRule {
  return rule.pagePatch.target === PagePatchTarget.Request;
}

/**
 * 判断页面补丁规则是否为文档注入级规则（`pagePatch.target === 'document'`）。
 * @param rule 页面补丁规则
 * @returns 属于文档注入级页面补丁规则时返回 `true`
 */
export function isDocumentPagePatchRule(rule: PagePatchRule): rule is DocumentPagePatchRule {
  return rule.pagePatch.target === PagePatchTarget.Document;
}

/**
 * 以只读数组形式读取任意页面补丁规则包含的动作（请求级返回 `actions`，文档级包装为单元素数组）。
 * @param rule 页面补丁规则
 * @returns 规则动作只读列表
 */
export function getPagePatchActions(rule: PagePatchRule): readonly PagePatchAction[] {
  return isDocumentPagePatchRule(rule) ? [rule.pagePatch.action] : rule.pagePatch.actions;
}
