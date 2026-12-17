# 脚本与样式注入

按页面 URL 命中后，向页面注入自定义 JavaScript 或 CSS，用于临时改样式、打日志、挂载调试工具，无需改动业务源码。

## 实现方式

走**页面补丁通道**的文档注入变体（`pagePatch.target: "document"`）：

- 匹配的是**顶层文档 URL**（`window.location.href`），而非单个 API 请求地址。
- 仅注入顶层文档，iframe 内部不会注入（详见[已知限制](../architecture.md#已知限制)）。
- 每条规则在单次页面加载中只执行一次；修改规则后需刷新页面生效。
- 必须单独使用，不能与 `mock-response`、`delay` 或 `modify-request` 混在同一条规则中。

> 注入的 `<script>` 受目标站点 CSP（`script-src`）约束；`<style>` CSS 注入不受 `script-src` 限制。

## 动作字段（`type: "insert-script"`）

| 字段 | 说明 |
| --- | --- |
| `codeType` | `"js"`（JavaScript）或 `"css"`（样式表） |
| `timing` | `"document_start"`（早于页面脚本）或 `"document_end"`（DOM 就绪后） |
| `code` | 非空 JS 或 CSS 代码内容 |

### 注入时机怎么选

- **`document_start`**：需要在页面脚本运行**之前**抢先挂钩全局对象或修改开关时使用（此时 DOM 尚未构建）。
- **`document_end`**：需要操作 DOM、改样式或挂载调试浮层时使用，`DOMContentLoaded` 后执行更稳定。

## 示例

为 `https://shop.example.com/*` 高亮已 Mock 的页面元素：

```json
{
  "id": "rule-insert-script",
  "name": "高亮 Mock 响应区域",
  "enabled": true,
  "channel": "page-patch",
  "pagePatch": {
    "target": "document",
    "condition": {
      "matchType": "wildcard",
      "pattern": "https://shop.example.com/*"
    },
    "action": {
      "type": "insert-script",
      "codeType": "css",
      "timing": "document_end",
      "code": "[data-mocked=\"true\"] { outline: 2px dashed #7c4dff; outline-offset: 2px; }"
    }
  }
}
```
