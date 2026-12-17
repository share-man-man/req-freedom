# 导入与导出配置

在规则管理页右上角点击「更多 → 导入规则 / 导出规则」，即可备份完整配置、在团队间共享预设或迁移到其他浏览器。

## 导出

点击「导出规则」会下载一份带版本号的 JSON 文件，包含：

- 全局启用开关（`enabled`）
- 全部分组及其启用状态、展示顺序
- 每个分组下的全部规则及完整通道配置
- `schemaVersion` 与导出时间 `exportedAt`

导出文件不包含浏览历史、请求内容或命中日志。

## 导入

打开「更多 → 导入规则」并停留在 **ReqFreedom** 标签页，可拖拽或点击选择 `.json` 文件，或直接粘贴 JSON 文本。

写入前插件会完整校验 JSON 语法、协议版本、执行通道、动作约束、HTTP 方法、枚举值、重复 ID 与正则合法性；校验通过后在确认框中展示即将导入的分组与规则数量。

> **整体替换**：导入 ReqFreedom 配置文件会**整体替换**当前全部分组与全局开关，不会与现有规则合并。建议导入前先导出备份；如需向现有工作区增量添加规则，请改用 [cURL 或 HAR 导入](./features/curl-har-import.md)。

## 文件格式（`schemaVersion: 6`）

```json
{
  "schemaVersion": 6,
  "exportedAt": "2026-12-09T08:00:00.000Z",
  "enabled": true,
  "groups": []
}
```

每条规则通过 `channel` 进入两条完全独立的配置分支：

- **`"dnr"`**：通过 `dnr` 字段 1:1 映射 `chrome.declarativeNetRequest.Rule`（1 条规则 = 1 个原生动作，覆盖全部 6 种动作与 20 个条件字段）。
- **`"page-patch"`**：通过 `pagePatch` 按 `target` 严格区分为 `"request"`（`mock-response` / `delay` / `modify-request`）与 `"document"`（`insert-script`），去除跨变体冗余字段。

## 向下兼容（v2–v5）

导入器继续接受 `schemaVersion` 为 `2`、`3`、`4`、`5` 的旧版导出，自动迁移至 v6 并在界面列出非阻塞迁移提醒：

- 将旧版多动作 DNR 规则确定性拆分为多条 1:1 `DnrRule`。
- 自动转换旧版 `inject-params` → `redirect.transform.queryTransform`、`modify-headers` → `modifyHeaders`、`modify-request-body` → `modify-request`。
- 自动将旧版平铺 `page-patch` 规则收拢到 `pagePatch`（`request` / `document`），并把旧版 `mock-response.delayMs` 合并为同规则的 `delay` 动作。
- 将 DNR 不支持的旧版 `window` / `tab-group` 作用域按 fail-closed 自动停用。

完整字段定义、空值语义与迁移提醒码请见[配置文件协议 (v6)](./configuration-format.md)。
