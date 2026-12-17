# Import & Export

Open **More → Import rules** or **More → Export rules** in the Rule Manager top bar to back up configurations, share presets across a team, or migrate between browsers.

## Export

Clicking **Export rules** downloads a single versioned JSON file containing:

- The global enable switch (`enabled`)
- All rule groups, their enable state, and display order
- Every rule inside each group with its complete channel configuration
- `schemaVersion` and `exportedAt` timestamp

Exported files never include browsing history, request payloads, or hit logs.

## Import

Open **More → Import rules** and stay on the **ReqFreedom** tab. You can drag and drop a `.json` file, pick a file from disk, or paste JSON directly into the editor.

Before writing anything, ReqFreedom validates JSON syntax, schema version, execution channels, action invariants, HTTP methods, enum values, duplicate IDs, and regex patterns. After validation passes, a confirmation prompt shows how many groups and rules will be imported.

> **Full replacement**: Importing a ReqFreedom configuration file **replaces** all existing groups and the global switch state rather than merging. Export your current setup first if you want a backup. To add individual rules without replacing your workspace, use [cURL or HAR import](./features/curl-har-import.md).

## File Format (`schemaVersion: 6`)

```json
{
  "schemaVersion": 6,
  "exportedAt": "2026-12-09T08:00:00.000Z",
  "enabled": true,
  "groups": []
}
```

Every rule uses `channel` to enter one of two strict, non-overlapping branches:

- **`"dnr"`**: Uses `dnr` to map 1:1 onto `chrome.declarativeNetRequest.Rule` (1 rule = 1 native action, covering all 6 actions and 20 condition fields).
- **`"page-patch"`**: Uses `pagePatch` split by `target` (`"request"` for `mock-response` / `delay` / `modify-request`, or `"document"` for `insert-script`), stripping cross-variant fields.

## Backward Compatibility (v2–v5)

The importer continues to accept legacy `schemaVersion` `2`, `3`, `4`, and `5` exports and migrates them automatically to v6 while displaying non-blocking migration notices:

- Splits multi-action legacy DNR rules into deterministic 1:1 `DnrRule` entries.
- Maps legacy `inject-params` → `redirect.transform.queryTransform`, `modify-headers` → `modifyHeaders`, and `modify-request-body` → `modify-request`.
- Converts legacy flat `page-patch` rules into `pagePatch` (`request` / `document`) and merges legacy `mock-response.delayMs` into a `delay` action.
- Disables legacy DNR rules that relied on unsupported `window` / `tab-group` scopes (fail-closed).

See the complete [Configuration Format (v6)](./configuration-format.md) specification for every field, invariant, and migration notice code.
