# 返回值 Mock 与 SSE 流

拦截命中的 `fetch`、`XMLHttpRequest` 或 `EventSource` 请求并在本地返回自定义响应——支持静态数据、JavaScript 动态生成、[基于真实响应局部改写](#基于真实响应改写)，以及[自动 / 手动单步 SSE 事件流](#sse-事件流)。

![页面补丁 Mock 编辑器](https://github.com/user-attachments/assets/9e0867b9-fdb4-41a2-9b67-bb79cd4e2d1b)

## 实现方式

`declarativeNetRequest` 无法构造响应体，因此 Mock 走**页面补丁通道**（`pagePatch.target: "request"`）：MAIN world 内容脚本代理页面的 `fetch`、`XMLHttpRequest` 与 `EventSource`，命中规则时直接返回自定义响应。

> 注意：仅对**顶层文档**中页面脚本发起的 fetch / XHR / EventSource 生效；iframe 内部的请求、页面导航、静态资源与同步 XHR（`open(..., false)`）均原样放行。详见[已知限制](../architecture.md#已知限制)。

## 动作字段（`schemaVersion: 6`）

v6 的 `mock-response` 严格区分为 5 种形态（延迟已统一由同规则内的[网络限速](./delay.md)动作表达，不再保留单独的 `delayMs` 字段）：

| 字段 | 说明 |
| --- | --- |
| `delivery` | `"buffered"` 为普通响应，`"sse"` 为 `text/event-stream` 事件流 |
| `mode` | `"static"`（静态响应体）或 `"dynamic"`（JavaScript 动态生成），仅 `buffered` 可用 |
| `statusCode` | HTTP 状态码 `200`–`599`（基于真实响应时省略；SSE 固定为 `200`） |
| `statusText` | 可选状态说明短语（普通非 passthrough 形态，在编辑器「高级配置」中展示） |
| `bodyType` | 静态响应格式：`"json"`、`"text"`、`"html"`、`"xml"`、`"javascript"` 或 `"css"` |
| `body` | 静态响应体文本（支持[动态变量](./dynamic-variables.md)） |
| `functionCode` | 完整 JavaScript 函数（`function mock(req)` 或 `function mock(req, res)`） |
| `passthrough` | 设为 `true` 时先发真实请求再交由函数改写响应体（仅动态模式可用） |
| `responseHeaders` | 可选响应头映射（`Record<string, string>`，支持动态变量） |
| `sseSendMode` | `"auto"`（按延迟自动发送）或 `"manual"`（在扩展弹窗中手动单步发送） |
| `sseEvents` | 非空事件数组（每项支持 `event`、`data`、`id`、`retryMs` 与 `delayMs`） |
| `sseEndBehavior` | `"close"`、`"keep-open"` 或 `"loop"`（手动模式不支持 `"loop"`） |

## 动态生成响应

将「生成方式」切换为「JavaScript 动态生成」并填写完整函数（支持 `async function`）：返回字符串原样作为响应体，返回可 JSON 序列化对象会自动序列化。

```js
function mock(req) {
  const page = Number(req.query.page ?? 1);
  const payload = req.json ?? {};

  return {
    code: 0,
    data: {
      page,
      method: req.method,
      requestedIds: payload.ids ?? [],
    },
  };
}
```

`req` 快照包含：`url`（完整地址）、`method`（大写方法）、`headers`（请求头）、`query`（查询参数）、`body`（原始请求体）与 `json`（合法 JSON 解析结果）。

> **安全边界**：动态函数会在命中页面的 MAIN world 中执行，拥有与页面脚本相同的权限，请只启用你完全信任的代码。

## 基于真实响应改写

默认 Mock 为**短路模式**。当后端返回的数据基本正确、你只想局部覆盖字段时，在动态模式下开启**「基于真实响应」**（`passthrough: true`）：

1. 先发出真实请求（若同规则配置了「请求改写」，会先完成请求改写再发包）。
2. 收到真实响应后，将 `req` 与 `res` 快照一起传给你的函数。
3. 使用返回值替换响应体并**沿用真实状态码**；配置的 `responseHeaders` 会覆盖或追加到真实响应头上。

```js
function mock(req, res) {
  return {
    ...res.json,
    role: 'admin',
    features: [...(res.json?.features ?? []), 'beta-dashboard'],
  };
}
```

`res` 快照包含：`url`、`status`、`statusText`、`ok`、`headers`（小写键）、`body` 与 `json`。

- 函数返回 `undefined` 或抛出异常时**保留真实响应体**（fail-safe），避免拼写失误打空页面。
- 不透明响应（`no-cors`）无法读取响应体，原样放行并在日志标为「未应用（`opaque-response`）」。
- 静态模式与 SSE 流不支持基于真实响应改写。

## SSE 事件流

将「响应方式」设为 **SSE 事件流**，即可将事件序列编码为 `text/event-stream; charset=utf-8` 推送给 `EventSource` 或 `fetch` 流式消费者：

```js
const source = new EventSource('/api/events');
source.addEventListener('task.started', (event) => console.log(event.data));

const response = await fetch('/api/events');
const reader = response.body.getReader();
```

- **自动发送（`auto`）**：按每条事件的 `delayMs`（缺省 `1000ms`）依次推送，结束后关闭、保持连接或循环。
- **手动单步（`manual`）**：建连后暂停；打开扩展弹窗展开对应连接卡片，可临时微调字段（不回写规则）并逐连接点击 **下一条**。若结束行为选择「保持连接」，发完预设事件后仍可继续发送自定义事件。
- **批量导入**：点击事件列表上方 **批量导入**，粘贴从浏览器 Network Response 复制的原始 `text/event-stream` 文本即可一键拆分导入。

> SSE Mock 固定返回 HTTP `200`，支持 `fetch` 与 `EventSource`，XHR 请求会忽略 SSE 动作。
