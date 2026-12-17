# 请求改写

在页面补丁通道中，于真实 `fetch` / 异步 `XMLHttpRequest` 发出前改写**请求头**和/或**请求体**，常用于 GraphQL 变量微调、注入逐请求动态追踪头或改写上行负载。

## 实现方式

走**页面补丁通道**（`pagePatch.target: "request"`），在真实请求发出前依次应用请求头改写与请求体改写：

- **与 Mock 联动**：命中短路 Mock 时不发起真实请求，请求改写不执行；命中「基于真实响应改写」时会先完成请求改写，再向服务端发包。
- **与网络层（DNR）的分工**：页面补丁仅覆盖**顶层文档**中的页面 `fetch` / 异步 `XHR`，且浏览器禁止页面脚本修改 `Cookie`、`Origin`、`Referer`、`Host`、`Sec-*`、`Proxy-*` 等受保护头；跨域新增非简单自定义头会触发 CORS `OPTIONS` 预检。常规静态改头或受保护头请使用[网络层 Header 改写](./modify-headers.md)。
- 同步 XHR（`open(..., false)`）一律原样放行，详见[已知限制](../architecture.md#已知限制)。

## 动作字段（`type: "modify-request"`）

`headers` 与 `body` 至少配置一项：

| 字段 | 说明 |
| --- | --- |
| `headers` | 可选非空数组，每项含 `operation`（`set` / `append` / `remove`）、`header` 与可选 `value`（`remove` 禁填 `value`，取值支持[动态变量](./dynamic-variables.md)） |
| `body.sourceMode` | `"static"`（静态改写）或 `"dynamic"`（JavaScript 动态生成） |
| `body.mode` | 静态模式专用：`"replace"`（整体替换）或 `"merge-json"`（JSON 递归深合并） |
| `body.content` | 静态模式专用：替换文本或 JSON 补丁字符串（支持动态变量） |
| `body.functionCode` | 动态模式专用：完整 JS 函数（`function modify(req) { ... }`） |

> 仅配置 `headers` 时可搭配任意 HTTP 方法；配置 `body` 时仅作用于可携带请求体的方法（`POST` / `PUT` / `PATCH` / `DELETE` / `OPTIONS`）。

## 请求体改写模式

### 静态替换与 JSON 深合并

- **`replace`**：用 `content` 整体替换原请求体。
- **`merge-json`**：把 `content` 作为 JSON 补丁递归深合并进原请求体（对象递归合并、同名覆盖、数组整体替换）；任一侧不是合法 JSON 时保持原请求体不变。

### JavaScript 动态生成

编写完整函数（支持 `async function`）返回最终请求体（字符串原样发送，对象自动序列化为 JSON；返回 `undefined` 或抛异常时保留原请求体）：

```js
function modify(req) {
  return {
    ...req.json,
    variables: {
      ...req.json?.variables,
      first: Number(req.query.first ?? 100),
    },
  };
}
```

`req` 包含 `url`、`method`、应用请求头改写后的 `headers`、`query`、原始 `body` 与可选 `json`。

## 按 GraphQL 操作精确改写

搭配[请求体匹配](./request-body-match.md)（`type: "graphql-operation"`），即可针对同一 `/graphql` 端点上的某一个 `operationName` 精确改写分页变量或请求头，而不影响其余查询。
