# Header 改写

在网络层对命中请求的请求头 / 响应头进行设置、追加或移除，常用于注入鉴权 Token、切换 User-Agent 与本地 CORS 联调。

![DNR Header 规则编辑器](https://github.com/user-attachments/assets/bd221ca4-de9c-4daa-95dd-9f2df656b32a)

## 实现方式

通过 `declarativeNetRequest` 的原生 `modifyHeaders` 动作实现（1 条规则可同时配置 `requestHeaders` 与 `responseHeaders`，但两者至少填写一个且不可为空数组 `[]`）：

- **`remove` 操作禁止携带 `value` 字段**；`set` / `append` 必须提供字符串 `value`（允许 `""`）。
- **请求头 `append` 白名单**：Chrome 仅允许对 21 个天然多值请求头执行 `append`（`accept`、`accept-encoding`、`accept-language`、`access-control-request-headers`、`cache-control`、`connection`、`content-language`、`cookie`、`forwarded`、`if-match`、`if-none-match`、`keep-alive`、`range`、`te`、`trailer`、`transfer-encoding`、`upgrade`、`user-agent`、`via`、`want-digest`、`x-forwarded-for`），其余自定义请求头请改用 `set`。响应头无此白名单限制。
- **动态变量说明**：DNR 规则按字面量提交，不解析 `{{uuid}}` 等占位符；如需每次请求实时生成不同请求头值（且目标不是受保护头），请使用页面补丁通道的[请求改写](./modify-request-body.md)。
- 若同时配置了 `condition.responseHeaders` / `excludedResponseHeaders` 与 `action.requestHeaders`，校验器会提示非阻塞警告（响应头到达时请求头已发出）。

## 规则字段

| 字段 | 说明 |
| --- | --- |
| `dnr.action.type` | 固定为 `"modifyHeaders"` |
| `dnr.action.requestHeaders` | 可选，请求头修改项数组（不可为 `[]`） |
| `dnr.action.responseHeaders` | 可选，响应头修改项数组（不可为 `[]`） |
| `[].header` | 非空 HTTP token 名称 |
| `[].operation` | `"set"`（覆盖）/ `"append"`（追加）/ `"remove"`（移除） |
| `[].value` | Header 值（`set` / `append` 必填；`remove` **禁止填写**） |

## 示例

为测试环境 API 注入鉴权头并补充 CORS 响应头：

```json
{
  "id": "rule-cors",
  "name": "解除跨域限制",
  "enabled": true,
  "channel": "dnr",
  "dnr": {
    "id": 1005,
    "action": {
      "type": "modifyHeaders",
      "requestHeaders": [
        { "header": "Authorization", "operation": "set", "value": "Bearer demo-staging-token" }
      ],
      "responseHeaders": [
        { "header": "Access-Control-Allow-Origin", "operation": "set", "value": "*" }
      ]
    },
    "condition": {
      "urlFilter": "https://staging.example.com/api/*"
    }
  }
}
```
