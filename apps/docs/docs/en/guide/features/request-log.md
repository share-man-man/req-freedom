# Request Hit Log

While the extension popup tells you **which** rules fired on the current page, the Request Hit Log answers **which rule matched which exact request** — with timestamps, HTTP methods, full URLs, actions, and outcomes.

![ReqFreedom Request Hit Log](https://github.com/user-attachments/assets/4b7c234f-aa83-441c-bfa9-8c4efa7d0510)

## Opening the Log

Click the **Hit records** card in the Rule Manager summary bar. Its total updates live as requests fire across tabs. Click **Back to rules** in the top-left corner at any time to return to the rule list.

## Hits Only, Not Raw Traffic

Every row represents a **matched rule action** — unmatched requests are never recorded. If a request does not appear in the log, the rule condition did not match or the request falls outside the channel's scope (see [Known Limitations](../architecture.md#known-limitations)).

## Controls & Columns

- **Tab selector**: Lists tabs that currently hold hit records, ordered by most recent activity.
- **By-rule chips**: Ranked hit counts per rule; click any chip to drill down to that rule's hits, click again to clear.
- **Filters**: Filter by keyword (URL / method / rule name), action type (all 6 DNR + 4 Page Patch actions), and outcome (`Applied` vs `Not applied`).
- **Jump to rule**: Click any rule name in the table to jump straight back to that rule in the Rule Manager with a highlight pulse. Clicking anywhere else on a row activates the originating tab if it is still open.

### Understanding `Not applied`

A `Not applied` (`skipped`) badge means a Page Patch rule **matched** the request, but browser restrictions forced a deliberate fail-open pass-through so the page would not break:

- **Opaque response (`opaque-response`)**: `no-cors` responses do not expose readable bodies for passthrough rewriting.
- **Synchronous XHR (`sync-xhr`)**: Synchronous `XMLHttpRequest` cannot await asynchronous mock or throttle handlers.

Hover the badge to inspect the exact skip reason.

## Lifecycle & Limits

- Refreshes automatically (~1 s debounce) via session storage mirrors while the panel is open.
- Resets automatically on every top-level `main_frame` navigation (hash and SPA route transitions preserve hits).
- Keeps up to **1,000 hits per tab** and **30 active tabs** in memory + `storage.session` (never persisted to disk).
- DNR hits are predicted from rules actually accepted by Chrome; rejected DNR rules never generate hits. Non-tab DNR requests (`tabId = -1`) take effect at the network layer but are not archived in the tab log.
