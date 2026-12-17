# 重定向与 URL 变换

把命中的请求重定向到新地址、改写 URL 局部字段，或将协议升级为 HTTPS，常用于将线上接口指向本地开发服务。

## 实现方式

通过 `declarativeNetRequest` 的原生 `redirect`（或协议升级 `upgradeScheme`）动作在网络层执行：

- **`redirect.url`**：重定向到固定绝对 URL（仅允许 `http:`、`https:`、`chrome-extension:`）。
- **`redirect.regexSubstitution`**：配合 `condition.regexFilter` 使用，支持 `\0` 与 `\1`–`\9` 正则捕获组替换。
- **`redirect.transform`**：按分段变换 URL（`scheme` / `host` / `port` / `path` / `fragment` / `query` / `queryTransform`；`port`、`path`、`query`、`fragment`、`username`、`password` 传 `""` 表示清空该段，`query` 与 `queryTransform` 互斥）。
- **`redirect.extensionPath`**：重定向到扩展包内 `/` 开头路径（默认编辑器 UI 已隐藏，协议与导入导出保留）。
- **`upgradeScheme`**：独立原生动作，无需 `redirect` 对象，直接将 `http` / `ftp` 升级为 `https`。

> `redirect` 内的 4 种模式必须**精确四选一**。DNR 规则不解析 `{{uuid}}` 等动态变量占位符。

## 规则字段

| 字段 | 说明 |
| --- | --- |
| `dnr.action.type` | `"redirect"`（或 `"upgradeScheme"`） |
| `dnr.action.redirect.url` | 绝对目标 URL |
| `dnr.action.redirect.regexSubstitution` | 正则替换模板，必须配合 `dnr.condition.regexFilter` 使用 |
| `dnr.action.redirect.transform` | `URLTransform` 对象，至少配置 1 个子字段；`scheme` 仅允许 `http` / `https` / `chrome-extension` / `ftp` |
| `dnr.action.redirect.extensionPath` | 扩展包内相对路径（以 `/` 开头，仅协议 / 导入导出） |

> 注：MV3 下 Chrome 不允许重定向到裸本地磁盘文件（`file:` / `blob:` / `data:`）。本地联调请启动本地开发服务并重定向到 `http://localhost:<port>`。

## 示例

线上 API 正则转发到本地：

```json
{
  "id": "rule-redirect-api",
  "name": "转发线上 API 到本地",
  "enabled": true,
  "channel": "dnr",
  "dnr": {
    "id": 1001,
    "action": {
      "type": "redirect",
      "redirect": { "regexSubstitution": "http://localhost:3000/\\1" }
    },
    "condition": {
      "regexFilter": "^https://api\\.example\\.com/(.*)$"
    }
  }
}
```
