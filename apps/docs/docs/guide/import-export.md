# 导入与导出配置

在规则管理页顶部工具栏可导入或导出全部配置，方便团队共享、备份与迁移浏览器。

## 导出

点击「导出」会下载一个 JSON 文件，包含：

- 全局启用开关
- 分组及其启用状态、顺序
- 每个分组下的全部规则及其字段、顺序
- `schemaVersion` 与导出时间

导出的文件不包含浏览历史、请求内容或其他浏览器数据。

## 导入

点击「导入」并选择此前导出的 JSON 文件。插件会先校验文件结构、执行通道、动作配置、请求方法、枚举值、重复 ID 和正则表达式；校验通过后，确认框会显示即将导入的分组与规则数量。

确认导入会**整体替换**当前的全部分组和全局开关，不会与现有规则合并。建议先导出当前配置作为备份。

## 文件格式

当前导出格式为 schema 版本 5：

```json
{
  "schemaVersion": 5,
  "exportedAt": "2026-12-08T08:00:00.000Z",
  "enabled": true,
  "groups": []
}
```

规则以 `channel` 区分两条完全独立的配置分支：

- `dnr`：使用 `dnr` 字段 1:1 映射 `chrome.declarativeNetRequest.Rule`（1 条规则 = 1 个原生动作，覆盖 6 种动作与 20 个条件字段）。
- `page-patch`：保持既有扁平结构，使用 `matchType` / `pattern` / `methods` / `bodyMatch` / `scope` 与可组合 `actions`。

导入器兼容 schema v2、v3 与 v4，并在导入时自动迁移旧版 DNR 规则（包括多动作拆分、`inject-params` 转为 `redirect.transform.queryTransform`、`modify-headers` 转为 `modifyHeaders`、旧 `window` / `tab-group` 作用域按 fail-closed 停用等）与历史 `modify-request-body` 动作，同时在确认弹窗中列出非阻塞迁移提醒；其他不支持的 schema 版本不会写入现有配置。完整字段与迁移码见[配置文件协议](./configuration-format.md)。
