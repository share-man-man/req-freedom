# 请求拦截

按 Chrome DNR 原生条件直接阻断请求，用于验证接口失败时的降级与兜底逻辑。

## 实现方式

通过 `declarativeNetRequest` 的 `block` 动作在网络层阻断，覆盖所有 frame（含 iframe）。每条 DNR 规则对应 1 个原生动作。

- 同时省略 `condition.resourceTypes` 与 `condition.excludedResourceTypes` 时，Chrome 默认匹配除 `main_frame` 外的 14 种资源类型；若需阻断主文档导航，请显式包含 `main_frame` 或设置 `excludedResourceTypes: []`。
- 如需对已拦截范围做高优先级白名单放行，可新建 `dnr.priority` 更高的 `allow`（单请求放行）或 `allowAllRequests`（文档子树放行，要求 `resourceTypes` 仅包含 `main_frame` / `sub_frame`）规则。

## 规则字段

| 字段 | 说明 |
| --- | --- |
| `dnr.id` | 正整数规则 ID（默认从 `1000` 起自动分配） |
| `dnr.priority` | 可选，正整数优先级（省略时默认为 `1`） |
| `dnr.action.type` | 固定为 `"block"` |
| `dnr.condition` | 原生 DNR 匹配条件：`urlFilter` 或 `regexFilter`（互斥，纯 ASCII）、域名、资源类型、小写 `requestMethods`、标签页 `tabIds`、响应头等；完整约束见[配置文件协议](../configuration-format.md) |

## 示例

拦截所有第三方埋点上报：

```json
{
  "id": "rule-block-analytics",
  "name": "拦截埋点上报",
  "enabled": true,
  "channel": "dnr",
  "dnr": {
    "id": 1000,
    "action": { "type": "block" },
    "condition": {
      "urlFilter": "||analytics.example.com/report",
      "domainType": "thirdParty"
    }
  }
}
```
