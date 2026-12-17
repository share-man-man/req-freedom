---
name: req-freedom
description: Manage ReqFreedom Chrome extension rules (DNR & Page Patch), debug request hits, inspect DNR registration issues, and step through manual SSE mocks via the ReqFreedom MCP server. Activate whenever the user wants to inspect, create, update, toggle, delete, import, undo, or diagnose browser request interception, header rewrites, redirects, response mocks, network throttling, or hit logs in ReqFreedom.
---

# ReqFreedom Live Debugging Workflow

Use the bundled `req-freedom` MCP server to inspect and modify rules in the user's running Chrome extension in real time.

## 1. Always Start With Status & Summary

1. Call `get_bridge_status` if you are unsure whether the Chrome extension is connected.
   - If `bridgeConnected` is `false`, tell the user to open **ReqFreedom Options -> MCP**, enable the local WebSocket bridge, and pair the token stored in `~/.req-freedom/bridge.json`.
2. Call `get_config_summary` before making edits so you know existing group IDs, rule IDs, channels, and whether `allowDynamicJs` is enabled.
3. Read the resource `req-freedom://schema/v6-reference` whenever you need exact `schemaVersion: 6` field shapes or examples.

## 2. Dual-Channel Selection Rules

Always pick the right channel before constructing a rule:

- **Prefer `channel: "dnr"`** for anything Chrome `declarativeNetRequest` can execute natively:
  - Block (`block`), Allow (`allow`, `allowAllRequests`), HTTPS upgrade (`upgradeScheme`)
  - Redirect, URL transform, query parameter add/replace/remove (`redirect`)
  - Request and response header modification (`modifyHeaders`)
  - Pitfall: omitting both `resourceTypes` and `excludedResourceTypes` excludes `main_frame` by default. Set `excludedResourceTypes: []` when you need to cover top-level page navigations too.
  - Omit `dnr.id` when creating new DNR rules; ReqFreedom allocates a globally unique integer ID automatically.
- **Use `channel: "page-patch"`** only when DNR cannot express the requirement:
  - Response Mock (`mock-response`, buffered static or SSE streaming)
  - Network throttling (`delay`: `fast-3g`, `slow-3g`, or `custom`)
  - Request header + request body rewrite (`modify-request`)
  - Request body or GraphQL `operationName` matching (`condition.bodyMatch`)
  - CSS injection (`target: "document"`, `insert-script` with `codeType: "css"`)
  - Built-in dynamic variables work in page-patch string values: `{{uuid}}`, `{{timestamp}}`, `{{timestampMs}}`, `{{isoTime}}`, `{{randomInt(min,max)}}`, `{{randomFloat}}`, `{{randomString(len)}}`.
  - Known limits: Page Patch only runs in top-level documents (use DNR for iframes); synchronous XHR and `no-cors` opaque responses fail open as `skipped`; SSE Mock works on `fetch` and `EventSource` (not XHR).

## 3. Respect the Dynamic JS Security Policy

By default, ReqFreedom blocks MCP from writing executable JS rules:
- `insert-script` with `codeType: "js"` (CSS injection is allowed)
- `mock-response` with `mode: "dynamic"`
- `modify-request` with `body.sourceMode: "dynamic"`

Never attempt to bypass this guard. Prefer static mocks with dynamic variables, CSS injection, or DNR rules. If dynamic JS is genuinely required, explain why and ask the user to explicitly enable **"Allow MCP to write dynamic JS rules"** in **ReqFreedom Options -> MCP**.

## 4. Verify Every Change With DNR Issues & Hit Logs

1. After every write (`upsert_rule`, `toggle_rule`, `import_configuration`, etc.), inspect `dnrIssues` in the mutation response. If Chrome rejected a DNR rule, fix the field and retry.
2. To verify runtime behavior on a live page:
   - Call `list_tabs` (or `list_hit_tabs`) to find the target `tabId`.
   - Call `get_rule_hit_log` (filter by `ruleId` or `outcome: "skipped"` when diagnosing why a rule did not apply).
   - If a manual SSE mock is active, use `list_sse_sessions` and `send_sse_next` to advance events step by step.
3. Every mutation enters ReqFreedom's undo timeline. If a change breaks the page, call `undo_last_change` immediately.
