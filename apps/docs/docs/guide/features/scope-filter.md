# 作用域过滤与标签页限定

在 URL、请求方法之外，把规则的生效范围进一步收敛到指定浏览器上下文，避免把调试用的 `Authorization` / `Cookie` 或 Mock 误应用到其他标签页。

v5 起，两条通道各自采用原生匹配的限定机制，不再共用同一个 `scope` 字段：

| 通道 | 配置字段 | 支持粒度 | 底层机制 |
| --- | --- | --- | --- |
| **页面补丁（`page-patch`）** | `scope` | `all-tabs` / `tab` / `window` / `tab-group` | 桥接脚本按自身 `tabId` / `windowId` / `groupId` 实时过滤 |
| **网络层（`dnr`）** | `dnr.condition.tabIds` / `excludedTabIds` | 标签页 ID（含 `-1` 非标签页请求） | 自动注册到 `session` 规则集（`updateSessionRules`） |

## 页面补丁：`scope`（标签页 / 窗口 / 标签组）

| 类型 | 说明 |
| --- | --- |
| `all-tabs` | 全部标签页（默认，不限制；规则不携带 `scope` 字段） |
| `tab` | 仅指定的标签页（可多选） |
| `window` | 仅指定窗口下的标签页（可多选） |
| `tab-group` | 仅指定标签组下的标签页（可多选） |

规则编辑器「对哪些请求生效」下的**高级（选填）**面板会**实时列出当前打开的**标签页 / 窗口 / 标签组供勾选。已关闭的目标会标注「已关闭」；目标失效后规则不再命中（fail-closed）。

- `scope.type`：`all-tabs` / `tab` / `window` / `tab-group`
- `scope.targets`：`{ id, label }[]`（`id` 为浏览器会话级数字 ID，`label` 仅用于展示）

内容脚本向后台获取自身标签上下文后调用 `matchScope` 过滤，只向页面 MAIN world 推送命中的规则；标签移入 / 移出分组或跨窗口移动时后台主动同步新上下文。

## 网络层（DNR）：`tabIds` / `excludedTabIds`

Chrome `declarativeNetRequest` 原生不支持 `window` 与 `tab-group`，仅在 **session 规则**中支持 `tabIds` 与 `excludedTabIds`：

- 在 DNR 规则编辑器中，可直接勾选当前打开的标签页、手动输入数字 ID，或勾选 **`-1`（非标签页请求，如 Service Worker / 后台请求，对应 `chrome.tabs.TAB_ID_NONE`）**。
- 只要 `tabIds` 已定义或 `excludedTabIds` 非空，同步器会自动把该规则写入 **`updateSessionRules`**；未配置标签页条件的规则仍写入可跨浏览器重启保留的 **`updateDynamicRules`**。
- `tabIds` 与 `excludedTabIds` 允许同时存在，`excludedTabIds` 优先级更高；正向 `tabIds` 不可为空数组 `[]`。
- **会话生命周期与重启注意**：
  - `tabId` 属于浏览器会话，重启后所有 session 规则会被 Chrome 清空，重新同步时旧 `tabId` 可能已关闭或被复用到其他新标签页。
  - 特别地，**仅配置 `excludedTabIds`**（排除某标签）在重启后旧 ID 失效时可能表现为对新标签生效（fail-open），敏感规则建议优先使用正向 `tabIds` 或域名条件收紧范围。
  - **旧版迁移**：导入 v2 / v3 / v4 配置时，DNR 的 `tab` 作用域会自动迁移为 `condition.tabIds`；`window` / `tab-group` 作用域会按 **fail-closed 自动停用**（`enabled: false`）并给出 `dnrScopeWindowOrGroupDisabled` 提醒。

## 浏览器兼容性

- 标签组作用域依赖 `chrome.tabGroups`（`tabGroups` 权限），Chromium 系可用；Firefox 无该 API 时标签组选项为空。
- DNR session 规则的 `tabIds` / `excludedTabIds` 由 Chromium 系完整支持。
