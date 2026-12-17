# 请求体匹配

在 URL 与请求方法之外，按**请求体内容**进一步收敛命中范围——尤其适合所有操作共用同一个 `POST /graphql` 地址的 GraphQL 接口。

## 实现方式

`declarativeNetRequest` 拿不到请求体，因此 `bodyMatch` 仅用于**页面补丁请求规则**（`pagePatch.target: "request"`）。MAIN world 拦截器先按 URL 与方法初筛，仅在命中规则配置了 `bodyMatch` 时读取一次请求体做二次过滤，未配置时不产生额外开销。

> 仅作用于页面发起的 `fetch` / 异步 `XMLHttpRequest`；文档注入（`insert-script`）、导航与静态资源不支持该条件。

## 条件字段（`condition.bodyMatch`）

| 字段 | 说明 |
| --- | --- |
| `bodyMatch.type` | `"contains"`（子串）、`"regex"`（JavaScript 正则）或 `"graphql-operation"`（JSON `operationName`） |
| `bodyMatch.value` | 非空子串、正则或精确 GraphQL `operationName` |

- **`contains`**：序列化请求体包含 `value` 即命中（适用于纯文本、表单与 JSON）。
- **`regex`**：使用 JavaScript 正则测试请求体文本。
- **`graphql-operation`**：解析 JSON 请求体并精确比对 `operationName`，支持批量 GraphQL 数组（任一操作命中即匹配）。

## 示例：只拦截单个 GraphQL 操作

同一 `POST /api/graphql` 同时承载 `ListItems` 与 `GetUser` 时，配置：

- **匹配方式**：`包含` → `/api/graphql`
- **请求方法**：`POST`
- **请求体匹配**：`GraphQL 操作名` → `GetUser`
- **动作**：返回值 Mock（或请求改写 / 限速）

保存后仅 `GetUser` 会被拦截，`ListItems` 照常直达服务端。
