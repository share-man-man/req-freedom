# Network Throttling

Simulate slow networks on targeted endpoints to test loading spinners, race conditions, streaming UIs, and timeouts — without slowing down the entire browser tab.

## How It Works

Runs on the **Page Patch channel** (`pagePatch.target: "request"`):

- **`fetch`**: Simulates latency and upload transfer before dispatching, then paces the response stream through a controlled `ReadableStream` at the configured download rate.
- **`XMLHttpRequest`**: Simulates pre-send latency and upload bandwidth (browser XHR does not allow extensions to replace its incremental response stream, so precise downstream pacing applies to `fetch` only).

> Applies only to page-initiated `fetch` / async `XHR` in the **top-level document**. Iframe requests and synchronous XHR pass through unmodified. See [Known Limitations](../architecture.md#known-limitations).

## Action Fields (`type: "delay"`)

- **Preset variant**: `{ "type": "delay", "throttlePreset": "fast-3g" | "slow-3g" }` (omits manual numbers).
- **Custom variant**: `{ "type": "delay", "throttlePreset": "custom", "latencyMs": number, "downloadKbps": number, "uploadKbps": number }`.

| Preset | Latency | Download | Upload |
| --- | ---: | ---: | ---: |
| Fast 3G (`fast-3g`) | 150 ms | 200 kB/s | 93.75 kB/s |
| Slow 3G (`slow-3g`) | 400 ms | 50 kB/s | 50 kB/s |

> The editor displays bandwidth in **`kB/s`** (matching Chrome DevTools Network panel) and persists JSON values in **`kbps`** (`1 kB/s = 8 kbps`, `0` = unlimited).

## Combining with Mocks

`delay` combines cleanly with `mock-response` inside the same Page Patch rule: for `fetch`, mocked responses are delayed by `latencyMs` and paced at the configured download bandwidth.
