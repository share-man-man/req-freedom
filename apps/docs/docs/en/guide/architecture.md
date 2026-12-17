# Dual-Channel Architecture

ReqFreedom splits capabilities cleanly across two execution channels so browser-native network actions run at full speed while page-context features gain access to request bodies, response streams, and DOM injection.

## Repository Structure

```text
req-freedom/
├── apps/
│   ├── extension/                     # MV3 browser extension (WXT + React 19)
│   │   ├── entrypoints/
│   │   │   ├── background/            # Syncs DNR rules and aggregates hit logs
│   │   │   ├── bridge.content/        # ISOLATED world: reads storage & forwards PagePatchRule[]
│   │   │   ├── interceptor.content/   # MAIN world: fetch/XHR/EventSource patches & script injection
│   │   │   ├── popup/                 # Quick toggles & active-tab hit overview
│   │   │   └── options/               # Full rule manager & request hit log
│   │   ├── runtime/                   # Extension runtime (dnr / interceptor / background)
│   │   ├── lib/                       # Shared infra (storage, history, i18n, theme, clients, hooks)
│   │   ├── features/                  # Domain UI modules (rules, rule-editor, rule-import, request-log, dashboard, sse-debug)
│   │   └── components/                # UI primitives (ui/) and shared components (shared/)
│   └── docs/                          # Bilingual documentation site (Rspress)
├── fixtures/
│   └── request-lab/                   # Local end-to-end verification server & test page
└── packages/
    ├── shared/                        # Protocols, enums, constants, and shared types
    └── core/                          # Platform-agnostic rule engine, execution plans, validation, migration & SSE codec
```

## Dual-Channel Execution Flow

```text
                     ┌──────────────────────────────┐
                     │   storage.local (Rule Store) │
                     └──────┬──────────────┬────────┘
                            │              │ storage.onChanged
                 onChanged  │              ▼
                            │      ┌────────────────────┐
                            ▼      │ bridge.content     │ (ISOLATED)
                  ┌──────────────┐ └────────┬───────────┘
                  │ background   │          │ MessagePort
                  └──────┬───────┘          ▼
                         │         ┌──────────────────────┐
   updateDynamicRules /  │         │ interceptor.content  │ (MAIN)
   updateSessionRules    ▼         │ fetch / XHR / SSE    │
              ┌────────────────┐   │ + JS / CSS injection │
              │ declarativeNet │   └──────────┬───────────┘
              │ Request (DNR)  │              │
              └──────┬─────────┘              ▼
                     │        Response Mock, Throttling, Request Rewrite, Script Injection
                     ▼
     Block, Redirect / URL Transform, Allow, Upgrade HTTPS, Modify Headers
```

### Network Layer (Chrome DNR)

- Maintains a strict **1:1 mapping** to `chrome.declarativeNetRequest.Rule` (one rule = one native action), covering all 6 actions (`block`, `redirect`, `allow`, `upgradeScheme`, `modifyHeaders`, `allowAllRequests`) and all 20 condition fields.
- Runs natively in the browser networking stack across every resource type and iframe with zero page script overhead.
- Rules containing `tabIds` or non-empty `excludedTabIds` are routed automatically to `updateSessionRules`; all other rules persist across restarts via `updateDynamicRules`.
- Minimum required browser version is Chrome 123 (`minimum_chrome_version: "123"`). Newer condition fields (such as Chrome 128+ `responseHeaders` or Chrome 145+ `topDomains`) are never silently stripped — if the current browser rejects a rule, the sync pipeline isolates only the rejected rule and flags it in the UI while all other rules remain active.

### Page Patch Layer (MAIN World)

- `bridge.content` (ISOLATED world) pushes only `PagePatchRule[]` to `interceptor.content` (MAIN world) over a private `MessageChannel` created at `document_start`; DNR rules are never exposed to web pages.
- Separates request-targeted patches (`target: "request"`: `modify-request`, `mock-response`, `delay`) from document-targeted patches (`target: "document"`: `insert-script`).
- Instruments page `fetch`, `XMLHttpRequest`, and native `EventSource` (for SSE mocks), falling back to native implementations whenever a request does not match.
- `fetch` supports both upload/latency delays and precise downstream bandwidth pacing via `ReadableStream`; XHR simulates pre-send latency and upload bandwidth.

## Hit Tracking & Diagnostics

The single source of truth for all hit indicators is the **hit log** (`RuleHit`: rule ID, action type, URL, method, timestamp, and outcome). Every UI projection — toolbar badge, popup markers, and the Request Hit Log — derives from it.

- **Status-only badge**: Shows `OFF` when globally disabled, or lights up a dot when at least one `applied` hit occurred on the current tab. Exact counts live in the [Request Hit Log](./features/request-log.md).
- **DNR hit observation**: Uses read-only `chrome.webRequest` observers evaluated by `packages/core`'s `matchDnrCondition` against the rules that actually registered with Chrome. Subresource listeners attach only when enabled DNR rules exist, and `webRequest.onHeadersReceived` attaches on demand only when response-header DNR conditions are active.
- **Page Patch self-reporting**: Execution plans (`packages/core/src/page-plan.ts`) emit hits with an explicit discriminated outcome:
  - `applied` — the action executed.
  - `skipped` — the rule matched, but browser constraints required fail-open pass-through (`opaque-response` or `sync-xhr`). Skipped records surface in both popup and Request Hit Log without falsely lighting up the active badge.
- **Memory-authoritative with debounced session mirror**: The background Service Worker keeps authoritative per-tab logs in memory (up to 1,000 hits per tab and 30 tabs, evicting the least recently active tab whole) and writes debounced mirrors to `storage.session` so open UIs refresh reactively without polling.
- **Top-level navigation reset**: Logs reset atomically on `main_frame` requests (ignoring redirect hops sharing the same `requestId`), while hash changes and SPA route transitions preserve current-page history.

## Known Limitations

- **Page Patch runs only in the top-level document**: Content scripts do not set `all_frames`, so `fetch` / `XHR` requests made inside same-origin or cross-origin iframes bypass Page Patch (mocks, throttling, request rewrites, and script injection do not apply inside iframes). **DNR rules are not affected** — they run across every frame at the network layer.
- **DNR excludes `main_frame` by default**: When both `resourceTypes` and `excludedResourceTypes` are omitted, Chrome matches the remaining 14 resource types only. To match top-level page navigations, include `main_frame` explicitly or set `"excludedResourceTypes": []`.
- **Non-tab DNR requests (`tabId = -1`) are not logged**: `tabIds: [-1]` applies cleanly to Service Worker and background requests at the network layer, but the Request Hit Log currently archives only tab-associated requests (`tabId >= 0`).
- **Very early page requests**: Requests fired before the initial `MessagePort` rule sync completes at `document_start` may miss Page Patch interception.
- **Synchronous XHR (`open(..., false)`) always fails open**: Because Page Patch processing is asynchronous, synchronous XHR requests pass through unmodified to avoid breaking the page. Matched rules log a console notice and appear as `Not applied` (`sync-xhr`). DNR rules still apply normally.
- **SSE mocks do not apply to XHR**: XHR cannot expose a custom incremental `ReadableStream` via `responseText`, so SSE mock actions are skipped for XHR (other combinable actions such as `delay` still apply). Consume SSE mocks with `fetch` or `EventSource`.
