# Scope & Tab Filtering

Restrict where a rule applies so sensitive headers (`Authorization`, `Cookie`) or aggressive mocks never leak into unrelated browser tabs.

Each channel uses the scoping primitive native to its execution layer:

| Channel | Field | Granularity | Underlying Mechanism |
| --- | --- | --- | --- |
| **Page Patch (`page-patch`)** | `pagePatch.condition.scope` | `all-tabs` / `tab` / `window` / `tab-group` | `bridge.content` filters rules using live tab/window/group context |
| **Network (DNR)** | `dnr.condition.tabIds` / `excludedTabIds` | Tab IDs (including `-1` for non-tab requests) | Automatically registered in Chrome's `session` ruleset (`updateSessionRules`) |

## Page Patch: `scope` (Tabs, Windows, Tab Groups)

| Type | Meaning |
| --- | --- |
| `all-tabs` | All tabs (default; `scope` is omitted from serialized JSON) |
| `tab` | Selected tab(s) only |
| `window` | Tabs inside selected browser window(s) only |
| `tab-group` | Tabs inside selected Chrome tab group(s) only |

Under **Advanced settings** in the Page Patch editor, ReqFreedom lists currently open tabs, windows, and tab groups. Closed targets are flagged as **Closed** and fail closed so stale rules stop firing. When a tab moves between windows or tab groups, the background worker pushes the updated context immediately.

## Network (DNR): `tabIds` & `excludedTabIds`

Chrome `declarativeNetRequest` does not natively support windows or tab groups; it scopes by tab IDs inside **session rules**:

- Pick currently open tabs in the DNR editor (under **Advanced settings**), type integer IDs directly, or select **`-1` (Non-tab requests such as Service Workers / background fetches)**.
- Whenever `tabIds` or non-empty `excludedTabIds` is present, ReqFreedom automatically syncs that rule via `updateSessionRules` instead of `updateDynamicRules`.
- Both fields may coexist (`excludedTabIds` overrides `tabIds`); positive `tabIds` cannot be `[]`.
- **Session lifecycle caveat**: Tab IDs reset on browser restart. Prefer positive `tabIds` or domain conditions for sensitive rules, since an `excludedTabIds`-only rule can fail open after old tab IDs disappear.

## Browser Compatibility

- Tab group scoping uses `chrome.tabGroups` (supported on Chromium browsers; hidden when unavailable).
- DNR session `tabIds` / `excludedTabIds` are fully supported on Chromium browsers.
