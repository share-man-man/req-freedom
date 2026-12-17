# 请求拦截与放行

按 Chrome DNR 原生条件在网络层直接阻断请求，快速验证接口失败时的降级与兜底逻辑，或通过高优先级放行规则精细豁免白名单。

## 实现方式

通过 `declarativeNetRequest` 原生动作（`block`、`allow`、`allowAllRequests`）在网络层执行，覆盖所有 frame（含 iframe），每条 DNR 规则对应 1 个原生动作：

- **`block`**：直接阻断命中请求，不再发出网络流量。
- **`allow`**：以更高 `priority` 覆盖低优先级的拦截或重定向规则，对单个匹配请求放行。
- **`allowAllRequests`**：放行匹配文档子树内的全部请求；要求 `condition.resourceTypes` 仅包含 `"main_frame"` 与/或 `"sub_frame"`，且禁止 `excludedResourceTypes`。

同时省略 `condition.resourceTypes` 与 `condition.excludedResourceTypes` 时，Chrome 默认匹配除 `main_frame` 外的 14 种资源类型；若需命中主文档导航，请显式包含 `"main_frame"` 或设置 `"excludedResourceTypes": []`。

## 规则字段

| 字段 | 说明 |
| --- | --- |
| `dnr.id` | 正整数规则 ID（默认从 `1000` 起自动分配） |
| `dnr.priority` | 可选，正整数优先级（省略时默认为 `1`，数值越大优先级越高） |
| `dnr.action.type` | `"block"`、`"allow"` 或 `"allowAllRequests"` |
| `dnr.condition` | 原生 DNR 匹配条件（`urlFilter` 或 `regexFilter`、域名、资源类型、小写 `requestMethods`、`tabIds`、`responseHeaders` 等；完整约束见[配置文件协议 (v6)](../configuration-format.md)） |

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
