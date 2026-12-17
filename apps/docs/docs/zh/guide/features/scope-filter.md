# 作用域与标签页限定

在 URL 与请求方法之外，把规则的生效范围收敛到指定浏览器上下文，避免把鉴权头（`Authorization` / `Cookie`）或激进 Mock 误应用到其他无关标签页。

两条通道分别采用原生匹配的限定机制：

| 通道 | 配置字段 | 支持粒度 | 底层机制 |
| --- | --- | --- | --- |
| **页面补丁（`page-patch`）** | `pagePatch.condition.scope` | `all-tabs` / `tab` / `window` / `tab-group` | `bridge.content` 按实时标签页 / 窗口 / 标签组上下文过滤 |
| **网络层（`dnr`）** | `dnr.condition.tabIds` / `excludedTabIds` | 标签页 ID（含 `-1` 非标签页请求） | 自动注册到 Chrome `session` 规则集（`updateSessionRules`） |

## 页面补丁：`scope`（标签页 / 窗口 / 标签组）

| 类型 | 说明 |
| --- | --- |
| `all-tabs` | 全部标签页（默认；序列化 JSON 时省略 `scope`） |
| `tab` | 仅选中的标签页 |
| `window` | 仅选中窗口下的标签页 |
| `tab-group` | 仅选中标签组下的标签页 |

在页面补丁编辑器底部开启「高级配置」后，可实时勾选当前打开的标签页、窗口或标签组。已关闭的目标会标为「已关闭」并自动停止命中（fail-closed）；标签页移入 / 移出分组或跨窗口移动时后台会即时同步新上下文。

## 网络层（DNR）：`tabIds` 与 `excludedTabIds`

Chrome `declarativeNetRequest` 原生不支持窗口与标签组，仅在 **session 规则**中支持 `tabIds` 与 `excludedTabIds`：

- 在 DNR 编辑器「高级配置」中，可直接勾选当前打开的标签页、手动输入数字 ID，或勾选 **`-1`（非标签页请求，如 Service Worker / 后台请求）**。
- 只要存在 `tabIds` 或非空 `excludedTabIds`，同步器会自动写入 `updateSessionRules`；其余规则继续写入可跨重启保留的 `updateDynamicRules`。
- 二者可同时配置（`excludedTabIds` 优先级更高）；正向 `tabIds` 不可为 `[]`。
- **会话重启提示**：标签页 ID 属于浏览器会话，重启后会被重置。敏感规则建议优先使用正向 `tabIds` 或域名条件，避免仅配置 `excludedTabIds` 在旧 ID 失效后变为 fail-open。

## 浏览器兼容性

- 标签组作用域依赖 `chrome.tabGroups`（Chromium 系浏览器支持）。
- DNR session 规则的 `tabIds` / `excludedTabIds` 由 Chromium 系完整支持。
