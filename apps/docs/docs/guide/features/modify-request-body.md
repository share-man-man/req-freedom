# 请求改写

在页面内补丁通道中，于真实请求发出前改写**请求头**和/或**请求体**，常用于按请求体/GraphQL 条件注入逐请求动态头、微调接口参数或动态生成上行数据。

## 实现方式

走**页面补丁通道**：MAIN world 内容脚本改写页面的 `fetch` 与 `XMLHttpRequest`，在真实请求发出前依次应用请求头改写与请求体改写。

- **与短路返回 Mock 联动**：命中短路 Mock 时不发起真实请求，请求改写不执行；命中「基于真实响应改写」时会先完成请求改写，再向服务端发起真实请求。
- **与网络层（DNR）的分工**：页面内补丁只覆盖**顶层文档**中页面脚本发起的 `fetch` / 异步 `XHR`，且浏览器禁止页面脚本修改 `Cookie`、`Origin`、`Referer`、`Host`、`Sec-*`、`Proxy-*` 等受保护请求头；对跨域请求新增非简单自定义头还会触发 CORS `OPTIONS` 预检。常规静态改头或受保护请求头请使用[网络层 Header 改写](./modify-headers.md)。
- 同步 XHR（`open(..., false)`）一律原样放行，详见[已知限制](../architecture.md#已知限制)。

## 规则字段

动作类型为 `modify-request`，包含以下可选字段（`headers` 与 `body` 至少配置一项）：

| 字段 | 说明 |
| --- | --- |
| `headers` | 可选，请求头修改项数组；每项含 `operation`（`set` / `append` / `remove`）、`header` 与可选 `value`（支持逐请求动态变量） |
| `body.sourceMode` | 请求体内容来源：`static` 静态改写 / `dynamic` JavaScript 动态生成 |
| `body.mode` | 静态请求体改写模式：`replace` 整体替换 / `merge-json` JSON 深合并 |
| `body.content` | 静态改写内容：`replace` 为新的请求体文本；`merge-json` 为要合并的 JSON 文本 |
| `body.functionCode` | 动态模式的完整 JavaScript 函数（如 `function modify(req){...}`），使用 `req` 并返回最终请求体 |

> 请求方法限制仅针对 `body`：只配置 `headers` 时可搭配 `GET` / `HEAD` 或「全部方法」；启用 `body` 时只作用于可携带请求体的方法（`POST` / `PUT` / `PATCH` / `DELETE` / `OPTIONS`）。

## 请求头改写

支持对页面 `fetch` / 异步 `XHR` 的请求头执行三种操作：

- **设置（`set`）**：新增或覆盖同名请求头（大小写不敏感）。
- **追加（`append`）**：在原有请求头基础上追加一条值（不限于 DNR 的 append 白名单）。
- **移除（`remove`）**：移除页面代码设置的同名请求头。

取值字段支持 `{{uuid}}`、`{{timestamp}}` 等[动态变量](./dynamic-variables.md)，并在**每次请求发出时实时求值**。

## 请求体改写

### 两种静态模式

- **整体替换（`replace`）**：用 `content` 整体替换原请求体，原内容被丢弃。适合完全掌控上行数据的场景。
- **JSON 深合并（`merge-json`）**：把 `content` 作为 JSON 补丁深合并进原请求体。对象递归合并、同名字段覆盖、数组整体替换；原请求体或补丁不是合法 JSON 时**不改写**，请求原样发出。

### JavaScript 动态生成

将请求体「内容来源」切换为「JavaScript 动态生成」后，编辑器填写的是**一个完整函数**（默认模板 `function modify(req) { ... }`），运行时会以请求快照 `req` 调用它。使用 `req` 读取请求快照并 `return` 最终请求体：返回字符串会直接发送，其他可 JSON 序列化的值会自动序列化；需要异步时把函数声明成 `async function`。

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

`req` 提供 `url`、`method`、应用请求头改写后的 `headers`、`query`、原始 `body` 与可选的 `json` 解析结果。未返回值、执行异常或结果无法 JSON 序列化时，会保留原请求体，避免意外发送空请求。

> 安全边界：函数会在命中页面的 MAIN world 中执行，拥有与页面 JavaScript 相同的权限。请只运行可信代码。

## 按 GraphQL 操作精确改写

GraphQL 的所有操作往往共用同一个 URL 和 method，仅靠 URL 匹配会命中该端点上的**全部**请求。若只想给某一个 `operationName` 添加灰度请求头或改写分页参数，在规则的「命中条件」里加一条[请求体匹配](./request-body-match.md)：请求体条件设为 `GraphQL 操作名` 并填入目标操作名，即可把请求改写精确限定到该操作，其余操作原样发出。
