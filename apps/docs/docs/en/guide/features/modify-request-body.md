# Modify Request

Rewrite outgoing **request headers** and/or **request bodies** inside the Page Patch channel before the browser sends a `fetch` or async `XMLHttpRequest` — ideal for GraphQL variable overrides, dynamic per-request trace headers, or payload patching.

## How It Works

Runs on the **Page Patch channel** (`pagePatch.target: "request"`), applying header rewrites first and body rewrites second right before dispatch:

- **Combined with Mock**: Short-circuit mocks never hit the network, so `modify-request` does not run; with **Use the real response** (`passthrough: true`), `modify-request` runs first before the real request goes out.
- **DNR vs. Page Patch**: Page Patch runs only in the **top-level document** for page `fetch` / async `XHR`, and browsers forbid page scripts from setting protected headers (`Cookie`, `Origin`, `Referer`, `Host`, `Sec-*`, `Proxy-*`). Adding non-simple custom headers on cross-origin requests triggers a CORS preflight. Use [Network Layer Modify Headers](./modify-headers.md) for static or protected headers.
- Synchronous XHR (`open(..., false)`) always fails open. See [Known Limitations](../architecture.md#known-limitations).

## Action Fields (`type: "modify-request"`)

Configure at least one of `headers` or `body`:

| Field | Description |
| --- | --- |
| `headers` | Optional non-empty array of `{ header, operation, value? }` (`set` / `append` / `remove`; `remove` forbids `value`; values support [Dynamic Variables](./dynamic-variables.md)) |
| `body.sourceMode` | `"static"` or `"dynamic"` |
| `body.mode` | Static mode only: `"replace"` (full replacement) or `"merge-json"` (recursive JSON deep merge) |
| `body.content` | Static mode only: replacement text or JSON patch string (supports dynamic variables) |
| `body.functionCode` | Dynamic mode only: complete JS function (`function modify(req) { ... }`) |

> Body rewrites apply only to methods that carry a body (`POST`, `PUT`, `PATCH`, `DELETE`, `OPTIONS`); header-only `modify-request` rules work on any HTTP method including `GET` and `HEAD`.

## Request Body Modes

### Static Replacement & JSON Deep Merge

- **`replace`**: Replaces the entire outgoing body with `content`.
- **`merge-json`**: Recursively merges `content` into the original JSON body (nested objects merge, matching keys overwrite, arrays replace wholesale). If either side is not valid JSON, the original body is left untouched.

### Dynamic JavaScript Generator

Write a complete function (`function modify(req)` or `async function modify(req)`) that returns the next request body (strings send as-is; objects serialize to JSON; returning `undefined` or throwing keeps the original body):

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

`req` includes `url`, `method`, post-rewrite `headers`, `query`, raw `body`, and optional parsed `json`.

## Precision GraphQL Rewriting

Because GraphQL operations share a single endpoint URL and `POST` method, pair `modify-request` with a [Request Body Match](./request-body-match.md) (`type: "graphql-operation"`) to rewrite headers or variables for one specific `operationName` while leaving every other query untouched.
