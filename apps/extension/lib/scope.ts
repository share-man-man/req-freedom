import { browser, type Browser } from 'wxt/browser';

/** 浏览器标签类型别名，简化书写。 */
type Tab = Browser.tabs.Tab;

/**
 * 查询当前全部标签页（供页面补丁作用域选择器、DNR `tabIds` 选择器、请求日志与徽标同步复用）。
 * @returns 全部标签页列表
 */
export function queryAllTabs(): Promise<Tab[]> {
  return browser.tabs.query({});
}
