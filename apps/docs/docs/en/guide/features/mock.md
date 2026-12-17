# Response Mock & SSE Streaming

Intercept matching `fetch`, `XMLHttpRequest`, or `EventSource` requests and return custom responses locally — statically, dynamically with JavaScript, by [patching the real server response](#patching-real-responses), or as an [SSE event stream](#sse-event-streams).

![Page Patch Mock Editor](https://github.com/user-attachments/assets/9e0867b9-fdb4-41a2-9b67-bb79cd4e2d1b)

## How It Works

Because `declarativeNetRequest` cannot synthesize response bodies, mocking runs on the **Page Patch channel** (`pagePatch.target: "request"`): the MAIN world script instruments page `fetch`, `XMLHttpRequest`, and `EventSource`.

> Runs only for script-initiated requests in the **top-level document**. Iframe requests, page navigations, static asset tags, and synchronous XHR (`open(..., false)`) pass through untouched. See [Known Limitations](../architecture.md#known-limitations).

## Action Variants (`schemaVersion: 6`)

`mock-response` uses five strict variants (latency is configured via a companion [Network Throttling](./delay.md) action in the same rule rather than a separate `delayMs` field):

| Field | Description |
| --- | --- |
| `delivery` | `"buffered"` for standard responses, or `"sse"` for streamed `text/event-stream` events |
| `mode` | `"static"` or `"dynamic"` (buffered delivery only) |
| `statusCode` | HTTP status code `200`–`599` (omitted in passthrough mode; fixed to `200` for SSE) |
| `statusText` | Optional HTTP reason phrase (buffered non-passthrough, under **Advanced settings**) |
| `bodyType` | Static body format: `"json"`, `"text"`, `"html"`, `"xml"`, `"javascript"`, or `"css"` |
| `body` | Static response body text (supports [Dynamic Variables](./dynamic-variables.md)) |
| `functionCode` | Complete JS function (`function mock(req)` or `function mock(req, res)`) |
| `passthrough` | `true` sends the real request first and passes `res` into `functionCode` (dynamic mode only) |
| `responseHeaders` | Optional header map (`Record<string, string>`, supports dynamic variables) |
| `sseSendMode` | `"auto"` (timer-driven) or `"manual"` (step-by-step from the extension popup) |
| `sseEvents` | Non-empty event array (`event`, `data`, `id`, `retryMs`, `delayMs`) |
| `sseEndBehavior` | `"close"`, `"keep-open"`, or `"loop"` (`"loop"` is auto mode only) |

## Dynamic JavaScript Responses

Switch **Mode** to **Generate with JavaScript** and write a complete function (`function mock(req) { ... }` or `async function mock(req) { ... }`). Returning a string uses it directly; returning any JSON-serializable object serializes it automatically.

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

`req` snapshot properties:

| Property | Meaning |
| --- | --- |
| `url` | Full absolute request URL |
| `method` | Uppercase HTTP method |
| `headers` | Request headers set by page `fetch` / XHR |
| `query` | Parsed query parameter map (last value wins on duplicate keys) |
| `body` | Raw request body text (empty string if unreadable) |
| `json` | Parsed JSON object when the body is valid JSON; otherwise `undefined` |

> **Security note**: Dynamic functions execute in the matched page's MAIN world with the same privileges as page JavaScript. Only enable code you trust.

If a dynamic short-circuit function throws, ReqFreedom logs the error in the page console and returns a diagnostic JSON error body.

## Patching Real Responses

By default, mocks **short-circuit** the network. When you want to keep real backend data and override only a few fields, enable **Use the real response** (`passthrough: true`) in dynamic mode:

1. ReqFreedom sends the real request (applying any `modify-request` action on the same rule first).
2. Once the server responds, your function receives both `req` and `res`.
3. Your return value replaces the response body while preserving the server's real status code; configured `responseHeaders` override or append to the real headers.

```js
function mock(req, res) {
  return {
    ...res.json,
    role: 'admin',
    features: [...(res.json?.features ?? []), 'beta-dashboard'],
  };
}
```

`res` snapshot properties:

| Property | Meaning |
| --- | --- |
| `url` | Final response URL after redirects |
| `status` | HTTP status code (`0` on network failure) |
| `statusText` | HTTP status text |
| `ok` | Whether status is in the `2xx` range |
| `headers` | Lowercased response header map |
| `body` | Raw response body text |
| `json` | Parsed JSON when valid; otherwise `undefined` |

Key behaviors:

- Returning `undefined` or throwing an exception leaves the real response body intact (fail-safe).
- Opaque (`no-cors`) responses cannot expose their bodies and pass through unmodified (logged as `Not applied` with reason `opaque-response`).
- Passthrough is unavailable for static mocks and SSE streams.

## SSE Event Streams

Set **Delivery** to **SSE event stream** to encode events as `text/event-stream; charset=utf-8` and stream chunks to both `EventSource` and `fetch` consumers:

```js
const source = new EventSource('/api/events');
source.addEventListener('task.started', (event) => console.log(event.data));

const response = await fetch('/api/events');
const reader = response.body.getReader();
```

Each event supports `event` (defaults to `message`), `data` (multi-line & dynamic variables), `id`, `retryMs`, and `delayMs` (defaults to `1000` ms in auto mode).

- **Automatic mode**: Emits events on schedule using each event's `delayMs`, then closes, keeps open, or loops.
- **Manual step mode**: Pauses after connection open. Open the extension popup to expand active connections for that rule, inspect/tweak event fields on the fly without mutating the saved rule, and click **Next** per connection. When **After all events** is set to **Keep connection open**, you can continue pushing ad-hoc custom events after preset events finish.
- **Bulk import**: Click **Bulk import** above the event list and paste raw `text/event-stream` text copied from Chrome DevTools Network Response to populate events in one click.

> SSE mocks are fixed to HTTP `200`, work with `fetch` and `EventSource`, and are ignored on XHR.
