/** Chrome declarativeNetRequest 规则动作类型（与原生 camelCase 字符串值 1:1 对齐）。 */
export enum DnrRuleActionType {
  /** 拦截请求。 */
  Block = 'block',
  /** 重定向请求或改写 URL。 */
  Redirect = 'redirect',
  /** 放行当前请求，抑制优先级不高于它的拦截/重定向/改头规则。 */
  Allow = 'allow',
  /** 将请求协议升级为 HTTPS。 */
  UpgradeScheme = 'upgradeScheme',
  /** 修改请求头或响应头。 */
  ModifyHeaders = 'modifyHeaders',
  /** 放行整个文档树下的全部请求（仅允许搭配 `main_frame` / `sub_frame`）。 */
  AllowAllRequests = 'allowAllRequests',
}

/** Chrome declarativeNetRequest 请求相对发起方的域名关系。 */
export enum DnrDomainType {
  /** 同站（第一方）请求。 */
  FirstParty = 'firstParty',
  /** 跨站（第三方）请求。 */
  ThirdParty = 'thirdParty',
}

/** Chrome declarativeNetRequest 支持的全部 15 种资源类型。 */
export enum DnrResourceType {
  /** 顶层文档导航。 */
  MainFrame = 'main_frame',
  /** 嵌入子帧（如 iframe）。 */
  SubFrame = 'sub_frame',
  /** CSS 样式表。 */
  Stylesheet = 'stylesheet',
  /** 脚本资源。 */
  Script = 'script',
  /** 图片资源。 */
  Image = 'image',
  /** 字体资源。 */
  Font = 'font',
  /** 插件对象（object / embed）。 */
  Object = 'object',
  /** XMLHttpRequest / fetch 请求。 */
  XmlHttpRequest = 'xmlhttprequest',
  /** ping / sendBeacon 请求。 */
  Ping = 'ping',
  /** CSP 违规上报请求。 */
  CspReport = 'csp_report',
  /** 音视频媒体资源。 */
  Media = 'media',
  /** WebSocket 连接。 */
  WebSocket = 'websocket',
  /** WebTransport 连接。 */
  WebTransport = 'webtransport',
  /** WebBundle 资源。 */
  WebBundle = 'webbundle',
  /** 其他未归类资源。 */
  Other = 'other',
}

/** Chrome declarativeNetRequest 支持的全部 9 种小写请求方法。 */
export enum DnrRequestMethod {
  /** CONNECT 方法。 */
  Connect = 'connect',
  /** DELETE 方法。 */
  Delete = 'delete',
  /** GET 方法。 */
  Get = 'get',
  /** HEAD 方法。 */
  Head = 'head',
  /** OPTIONS 方法。 */
  Options = 'options',
  /** PATCH 方法。 */
  Patch = 'patch',
  /** POST 方法。 */
  Post = 'post',
  /** PUT 方法。 */
  Put = 'put',
  /** 其余 HTTP 方法。 */
  Other = 'other',
}

/** DNR 规则编译后的目标规则集（`tabIds` / `excludedTabIds` 仅支持 session）。 */
export enum DnrRuleTarget {
  /** 跨浏览器重启持久化的动态规则集（`updateDynamicRules`）。 */
  Dynamic = 'dynamic',
  /** 仅当前浏览器会话有效的会话规则集（`updateSessionRules`）。 */
  Session = 'session',
}
