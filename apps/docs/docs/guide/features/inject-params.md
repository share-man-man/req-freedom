# 参数注入（URL 查询参数变换）

向命中请求的 URL 查询串中追加、覆盖或删除参数。

## 实现方式

v5 协议与 Chrome DNR 原生结构保持 1:1 对应，不再保留独立的 `inject-params` 动作，而是直接使用 **`redirect` 动作下的 `transform.queryTransform`**：

- `addOrReplaceParams`：追加或覆盖查询参数；设置 `replaceOnly: true` 时仅在原 URL 已存在同名参数时替换。
- `removeParams`：按参数名删除指定查询参数。
- 如需直接替换或清空整段查询串，请改用 `transform.query`（`""` 表示清空，非空须以 `?` 开头）；**`query` 与 `queryTransform` 互斥**。

> 导入 v2 / v3 / v4 历史配置中的 `inject-params` 动作时，系统会自动迁移为 `redirect.transform.queryTransform.addOrReplaceParams`。如需对同一 URL 同时改写查询参数与 Header，请拆分为 2 条 DNR 规则。

## 规则字段

| 字段 | 说明 |
| --- | --- |
| `dnr.action.type` | 固定为 `"redirect"` |
| `dnr.action.redirect.transform.queryTransform.addOrReplaceParams` | `{ key, value, replaceOnly? }[]`；`key` 不可为空 |
| `dnr.action.redirect.transform.queryTransform.removeParams` | `string[]`；待删除参数名列表 |

## 示例

为 `api.example.com` 的 GET 请求打开调试开关并移除追踪参数：

```json
{
  "id": "rule-query-transform",
  "name": "注入调试参数",
  "enabled": true,
  "channel": "dnr",
  "dnr": {
    "id": 1002,
    "action": {
      "type": "redirect",
      "redirect": {
        "transform": {
          "queryTransform": {
            "removeParams": ["utm_source"],
            "addOrReplaceParams": [
              { "key": "debug", "value": "1" },
              { "key": "env", "value": "gray" }
            ]
          }
        }
      }
    },
    "condition": {
      "requestDomains": ["api.example.com"],
      "requestMethods": ["get"]
    }
  }
}
```
