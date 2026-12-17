# Configuration Format (v6)

ReqFreedom uses a strictly versioned JSON schema for rule exports and imports. Both humans and AI assistants generating configurations should follow the fields, enums, and semantic invariants defined on this page; the extension importer runs full validation before saving anything to local storage.

## Reference Examples

- [Complete v6 configuration covering all actions & conditions](https://github.com/share-man-man/req-freedom/raw/refs/heads/main/apps/docs/docs/public/examples/configuration-v6.complete.json)
- [v5 compatible complete example](https://github.com/share-man-man/req-freedom/raw/refs/heads/main/apps/docs/docs/public/examples/configuration-v5.complete.json)
- [v4 compatible complete example](https://github.com/share-man-man/req-freedom/raw/refs/heads/main/apps/docs/docs/public/examples/configuration-v4.complete.json)
- [Minimal Mock example (v3)](https://github.com/share-man-man/req-freedom/raw/refs/heads/main/apps/docs/docs/public/examples/configuration-v3.mock.json)
- [v3 complete example](https://github.com/share-man-man/req-freedom/raw/refs/heads/main/apps/docs/docs/public/examples/configuration-v3.complete.json)
- [v2 compatible example](https://github.com/share-man-man/req-freedom/raw/refs/heads/main/apps/docs/docs/public/examples/configuration-v2.mock.json)

The current export format is `schemaVersion: 6`. Every `Rule` is a strict discriminated union `DnrRule | PagePatchRule`:

- **Network layer (`channel: "dnr"`)**: Maps **1:1** to `chrome.declarativeNetRequest.Rule` via the `dnr` object (1 rule = 1 native action, covering all 6 actions and 20 condition fields).
- **Page patch (`channel: "page-patch"`)**: Starting in v6, flat legacy fields are forbidden; all config lives under `pagePatch` and splits strictly by `target` (`"request"` vs `"document"`), with each action pruned of cross-variant fields.
- **Backward compatibility**: The importer accepts `schemaVersion` `2`, `3`, `4`, and `5`, migrating them automatically to v6 with non-blocking migration notices.

## Top-Level Structure

```json
{
  "schemaVersion": 6,
  "exportedAt": "2026-12-09T08:00:00.000Z",
  "enabled": true,
  "groups": []
}
```

| Field | Required | Description |
| --- | --- | --- |
| `schemaVersion` | Yes | Current export is `6`; imports accept `2`, `3`, `4`, `5`, and `6` |
| `exportedAt` | Yes | ISO 8601 timestamp |
| `enabled` | Yes | Global enable switch |
| `groups` | Yes | Ordered array of rule groups |

Importing replaces all existing groups and the global switch. Avoid embedding secrets, real passwords, or production tokens in shared files.

## Group

```json
{
  "id": "group-api-mocks",
  "name": "API Mocks",
  "enabled": true,
  "updatedAt": "2026-12-09T08:00:00.000Z",
  "rules": []
}
```

Group `id` must be non-empty and unique across the file. `updatedAt` is an ISO 8601 timestamp. Disabling a group disables every rule inside it.

## Shared Rule Metadata

All rules share four base fields before branching by `channel`:

| Field | Required | Description |
| --- | --- | --- |
| `id` | Yes | Non-empty string (max 256 chars), globally unique across all groups |
| `name` | Yes | Display name (leading/trailing whitespace is trimmed on save/import) |
| `enabled` | Yes | Rule toggle (`boolean`) |
| `channel` | Yes | `"dnr"` or `"page-patch"` |

A rule takes effect only when the global switch, its parent group, and the rule itself are all `true`.

---

## Branch 1: Network Layer Rule (`channel: "dnr"`)

DNR rules **must not** contain legacy flat fields (`matchType`, `pattern`, `methods`, `actions`, `bodyMatch`, `scope`). All conditions and actions live inside `dnr`:

```json
{
  "id": "rule-modify-headers",
  "name": "Allow CORS on staging API",
  "enabled": true,
  "channel": "dnr",
  "dnr": {
    "id": 1000,
    "priority": 1,
    "action": {
      "type": "modifyHeaders",
      "responseHeaders": [
        { "header": "Access-Control-Allow-Origin", "operation": "set", "value": "*" }
      ]
    },
    "condition": {
      "urlFilter": "https://api.example.com/",
      "requestMethods": ["get"]
    }
  }
}
```

### `dnr` Top-Level Fields

| Field | Required | Type & Constraints |
| --- | --- | --- |
| `id` | Yes | Integer in `1..2147483647`. Must be unique within the same target ruleset (`dynamic` or `session`). New rules auto-allocate monotonically from `1000`. |
| `priority` | No | Integer in `1..2147483647` (defaults to `1` when omitted; higher wins). |
| `action` | Yes | Native Chrome DNR action object (see below). |
| `condition` | Yes | Native Chrome DNR condition object (see below). |

> Extension minimum browser requirement is Chrome 123 (`minimum_chrome_version: "123"`). Newer condition fields (such as Chrome 128+ `responseHeaders` or Chrome 145+ `topDomains`) are preserved; unsupported rules are isolated during commit and surfaced in the UI without breaking other rules.

### `dnr.action` (6 Native camelCase Actions)

Each DNR rule holds **exactly one** `action` and forbids unexpected fields for its `type`:

| `action.type` | Required / Optional Fields | Semantics & Key Constraints |
| --- | --- | --- |
| `"block"` | None | Blocks matched requests. |
| `"redirect"` | `redirect` (required) | Redirects request; `redirect` must set **exactly one** of `url`, `extensionPath`, `regexSubstitution`, or `transform`. |
| `"allow"` | None | Allows matched requests, overriding lower-priority rules. |
| `"upgradeScheme"` | None | Upgrades `http` / `ftp` requests to `https`. |
| `"modifyHeaders"` | `requestHeaders`, `responseHeaders` (at least one, non-empty) | Modifies request and/or response headers. |
| `"allowAllRequests"` | None | Allows all requests inside matched document frames; **requires** non-empty `condition.resourceTypes` limited to `"main_frame"` / `"sub_frame"` and **forbids** `excludedResourceTypes`. |

#### `action.redirect` (Exactly One Mode)

- `url`: Absolute `http:`, `https:`, or `chrome-extension:` URL string.
- `extensionPath`: Path inside the extension bundle starting with `/` (no whitespace or control chars). Hidden from the default editor UI to prevent accidental misuse, preserved in schema and import/export.
- `regexSubstitution`: Non-empty substitution template supporting `\0` and `\1`–`\9`; **requires** `condition.regexFilter`, and capture references must not exceed group count.
- `transform` (`URLTransform` object with at least one defined subfield):
  - `scheme`: `"http" | "https" | "chrome-extension" | "ftp"`
  - `host`: Non-empty ASCII / punycode hostname, IPv4, or bracketed IPv6
  - `port`: `""` (strip port) or digits `1`–`65535`
  - `path`: String (`""` strips path)
  - `username` / `password`: String (`""` strips credential; masked read-only in UI)
  - `fragment`: `""` (strip) or string starting with `#`
  - `query`: `""` (strip) or string starting with `?`; **mutually exclusive with `queryTransform`**
  - `queryTransform`: Must define at least one of non-empty `removeParams` (`string[]`) or `addOrReplaceParams` (`{ key: string, value: string, replaceOnly?: boolean }[]`, non-empty `key`).

#### `action.requestHeaders` / `action.responseHeaders`

Each entry is `{ header, operation, value? }`:

- `header`: Non-empty valid HTTP token.
- `operation`: `"set" | "append" | "remove"`.
- `value`:
  - `set` / `append`: **Required** string (`""` allowed; no CR/LF/NUL or non-Latin-1 chars).
  - `remove`: **Must be omitted**.
- **Request header `append` allowlist**: Chrome allows `append` only on 21 standard multi-value request headers (`accept`, `accept-encoding`, `accept-language`, `access-control-request-headers`, `cache-control`, `connection`, `content-language`, `cookie`, `forwarded`, `if-match`, `if-none-match`, `keep-alive`, `range`, `te`, `trailer`, `transfer-encoding`, `upgrade`, `user-agent`, `via`, `want-digest`, `x-forwarded-for`). Use `set` for custom request headers. Response headers have no allowlist restriction.

> **Dynamic variables**: DNR rules do **not** evaluate `{{uuid}}` or other dynamic placeholders — all strings are sent literally to Chrome. Use the Page Patch channel when per-request dynamic values are needed.

### `dnr.condition` (All 20 Native Fields)

#### URL Matching

| Field | Constraints & Semantics |
| --- | --- |
| `urlFilter` | Non-empty ASCII string supporting `*`, `^`, `||`, `|`; **cannot** start with `||*`; **mutually exclusive with `regexFilter`**. |
| `regexFilter` | Non-empty ASCII RE2 regex; **mutually exclusive with `urlFilter`**; lookarounds/backreferences trigger a warning and browser RE2 rejection isolation. |
| `isUrlFilterCaseSensitive` | Boolean; defaults to `false` on Chrome 118+. |

#### Domain Matching (ASCII / punycode, includes subdomains; `excluded*` wins)

| Include Field (`[]` forbidden) | Exclude Field | Meaning |
| --- | --- | --- |
| `initiatorDomains` | `excludedInitiatorDomains` | Request initiator document/worker domain (Chrome 101+) |
| `requestDomains` | `excludedRequestDomains` | Target request URL domain (Chrome 101+) |
| `topDomains` | `excludedTopDomains` | Top-level frame domain (Chrome 145+) |
| `domains` | `excludedDomains` | Deprecated since Chrome 101; auto-migrated if not mixed with `initiatorDomains` / `excludedInitiatorDomains`, rejected if mixed |

- `domainType`: `"firstParty" | "thirdParty"`.

Domains must not include leading/trailing dots, `..`, scheme, port, path, or wildcards; trimmed and lowercased automatically on save/import.

#### Resource Types & Request Methods (Include and `excluded*` are mutually exclusive)

- `resourceTypes` / `excludedResourceTypes`: 15 native values — `main_frame`, `sub_frame`, `stylesheet`, `script`, `image`, `font`, `object`, `xmlhttprequest`, `ping`, `csp_report`, `media`, `websocket`, `webtransport`, `webbundle`, `other`.
  - **Important**: Omitting both excludes `main_frame` (matches 14 types). To match **all 15 types including `main_frame`**, explicitly set `"excludedResourceTypes": []` (strictly preserved).
- `requestMethods` / `excludedRequestMethods`: 9 **lowercase** native values — `connect`, `delete`, `get`, `head`, `options`, `patch`, `post`, `put`, `other`.
  - **Important**: Setting `requestMethods` matches HTTP/HTTPS requests only; setting `excludedRequestMethods` does **not** exclude non-HTTP(S) requests.

#### Tab Scoping (Triggers `session` Ruleset)

- `tabIds` (`[]` forbidden) / `excludedTabIds`: `number[]` of safe integers `>= -1` (`-1` matches non-tab requests such as Service Workers).
- Setting `tabIds` or non-empty `excludedTabIds` automatically routes the rule to `updateSessionRules`; otherwise it registers in persistent `updateDynamicRules`.

#### Response Header Conditions (Chrome 128+, evaluated at `onHeadersReceived`)

- `responseHeaders` (`[]` forbidden) / `excludedResponseHeaders`: `HeaderInfo[]` (`excludedResponseHeaders` wins), each item containing:
  - `header`: Non-empty HTTP token (lowercased automatically).
  - `values`: Optional `string[]`; `[]` is **forbidden**, while `[""]` matches an empty header value.
  - `excludedValues`: Optional `string[]`; when `values` is omitted, the header must still exist and not match any excluded glob.
- Glob syntax: `*` matches any sequence, `?` matches **0 or 1** character, `\*` and `\?` match literals.
- Combining response header conditions with `action.requestHeaders` raises a non-blocking warning because request headers are already sent by the response stage.

### Empty-Value Semantics Quick Reference

| Form | Valid? | Meaning & Normalization |
| --- | --- | --- |
| Omit both `resourceTypes` & `excludedResourceTypes` | Valid | Matches 14 types (excludes `main_frame`) |
| `"excludedResourceTypes": []` | Valid | Matches **all 15 types including `main_frame`** — strictly preserved |
| Empty include arrays (`resourceTypes: []`, `requestMethods: []`, `tabIds: []`, `responseHeaders: []`, include domains `[]`) | **Invalid** | Include arrays must be non-empty |
| Other `excluded*: []` (domains / methods / tabs / response headers) | Valid | Equivalent to no exclusion; omitted during normalization |
| `transform` fields (`port` / `path` / `query` / `fragment` / `username` / `password`) set to `""` | Valid | **Strips** that URL component — strictly preserved |
| `HeaderInfo.values: [""]` | Valid | Matches an empty header value — strictly preserved |
| `HeaderInfo.values: []` | **Invalid** | Provide at least one pattern, or omit `values` to test presence only |
| `modifyHeaders` `remove` with `value` | **Invalid** | `remove` forbids `value` |
| `urlFilter: ""` or `regexFilter: ""` | **Invalid** | Omit the field to match all URLs |

---

## Branch 2: Page Patch Rule (`channel: "page-patch"`)

In v6, Page Patch rules **forbid** legacy flat fields (`matchType`, `pattern`, `methods`, `actions`, `bodyMatch`, `scope`). All config lives inside `pagePatch` and branches strictly by `target`:

### Request Patch (`pagePatch.target: "request"`)

```json
{
  "id": "rule-user-profile",
  "name": "Mock user profile",
  "enabled": true,
  "channel": "page-patch",
  "pagePatch": {
    "target": "request",
    "condition": {
      "matchType": "equals",
      "pattern": "https://api.example.com/v1/profile",
      "methods": ["GET"]
    },
    "actions": [
      {
        "type": "mock-response",
        "delivery": "buffered",
        "mode": "static",
        "statusCode": 200,
        "bodyType": "json",
        "body": "{\"name\":\"Alice\"}"
      }
    ]
  }
}
```

| Field | Required | Values / Semantics |
| --- | --- | --- |
| `condition.matchType` | Yes | `"contains"`, `"equals"`, `"wildcard"`, or `"regex"` ("All URLs" serializes as `wildcard` + `"*"`) |
| `condition.pattern` | Yes | URL pattern (`regex` uses JavaScript RegExp syntax) |
| `condition.methods` | No | Non-empty uppercase HTTP methods (`GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD`, `OPTIONS`); **omit** for all methods (`[]` is forbidden) |
| `condition.bodyMatch` | No | Request body filter (`contains` / `regex` / `graphql-operation`) |
| `condition.scope` | No | Tab / window / tab-group scope restriction |
| `actions` | Yes | Non-empty array of request actions (`mock-response`, `delay`, `modify-request`); no duplicate action types |

### Document Injection (`pagePatch.target: "document"`)

```json
{
  "id": "rule-insert-style",
  "name": "Inject debug outline",
  "enabled": true,
  "channel": "page-patch",
  "pagePatch": {
    "target": "document",
    "condition": {
      "matchType": "wildcard",
      "pattern": "https://app.example.com/*"
    },
    "action": {
      "type": "insert-script",
      "codeType": "css",
      "timing": "document_end",
      "code": "body { outline: 2px solid #7c4dff; }"
    }
  }
}
```

Document rules match the top-level page URL, support only `condition.matchType`, `condition.pattern`, and optional `condition.scope` (**no** `methods` or `bodyMatch`), and carry a single `action` (`type: "insert-script"`, `codeType: "js" | "css"`, `timing: "document_start" | "document_end"`, non-empty `code`).

### Mock Response (`type: "mock-response"`, 5 Strict Variants)

Every variant accepts optional `responseHeaders` (`Record<string, string>`). `MockResponseAction.delayMs` was removed in v6 — express latency using a companion `delay` action in the same rule.

| Variant | Required Fields | Optional Fields |
| --- | --- | --- |
| Static buffered | `delivery: "buffered"`, `mode: "static"`, `statusCode`, `bodyType`, `body` | `statusText`, `responseHeaders` |
| Dynamic short-circuit | `delivery: "buffered"`, `mode: "dynamic"`, `statusCode`, `functionCode` | `passthrough: false`, `statusText`, `responseHeaders` |
| Dynamic passthrough (real response) | `delivery: "buffered"`, `mode: "dynamic"`, `passthrough: true`, `functionCode` | `responseHeaders` |
| SSE automatic (HTTP 200) | `delivery: "sse"`, `sseSendMode: "auto"`, non-empty `sseEvents`, `sseEndBehavior` (`"close" \| "keep-open" \| "loop"`) | `responseHeaders` |
| SSE manual step (HTTP 200) | `delivery: "sse"`, `sseSendMode: "manual"`, non-empty `sseEvents`, `sseEndBehavior` (`"close" \| "keep-open"`) | `responseHeaders` |

Manual-step SSE example:

```json
{
  "type": "mock-response",
  "delivery": "sse",
  "sseSendMode": "manual",
  "sseEndBehavior": "close",
  "sseEvents": [
    { "event": "message", "data": "{\"step\":1}" },
    { "event": "message", "data": "{\"step\":2}" }
  ]
}
```

`bodyType` accepts `"json"`, `"text"`, `"html"`, `"xml"`, `"javascript"`, or `"css"`. `statusText` is an optional ByteString (no CR / LF / NUL) exposed under **Advanced settings** in the editor.

### Network Throttling (`type: "delay"`)

- **Preset**: `{ "type": "delay", "throttlePreset": "fast-3g" | "slow-3g" }` (**forbids** `latencyMs`, `downloadKbps`, `uploadKbps`).
- **Custom**: `{ "type": "delay", "throttlePreset": "custom", "latencyMs": number, "downloadKbps": number, "uploadKbps": number }` (non-negative finite numbers; UI edits in `kB/s` with `1 kB/s = 8 kbps`; `0` = unlimited).

### Request Rewrite (`type: "modify-request"`)

Requires at least one of `headers` or `body`:

- `headers`: Optional **non-empty** array sharing the DNR header union (`remove` forbids `value`; `set` / `append` require string `value`).
- `body`: Optional discriminated object:
  - Static: `{ "sourceMode": "static", "mode": "replace" | "merge-json", "content": string }`
  - Dynamic: `{ "sourceMode": "dynamic", "functionCode": string }`

Rules with `modify-request.body` cannot target `GET` or `HEAD` (omitting `condition.methods` is allowed and skips `GET` / `HEAD` at runtime); header-only `modify-request` rules work with any HTTP method.

### Request Body Condition (`page-patch` Only)

```json
{
  "bodyMatch": {
    "type": "graphql-operation",
    "value": "GetOrders"
  }
}
```

`type` is `"contains"` (substring), `"regex"` (JavaScript RegExp), or `"graphql-operation"` (exact `operationName` match on JSON body or batched operation array).

### Scope (`page-patch` Only)

Omit `scope` to apply to all tabs. Explicit form:

```json
{
  "scope": {
    "type": "tab",
    "targets": [{ "id": 123, "label": "Local Checkout" }]
  }
}
```

`type` is `"all-tabs"` (empty `targets`), `"tab"`, `"window"`, or `"tab-group"` (non-empty `targets`). Because browser IDs are session-scoped, shared configs should typically omit `scope`. DNR rules use `dnr.condition.tabIds` / `excludedTabIds` instead.

### Dynamic Variables (`page-patch` Only)

Static mock bodies, SSE event data, mock response header values (including passthrough), and `modify-request` header values and static bodies resolve these placeholders **per request**:

- `{{uuid}}`
- `{{timestamp}}`, `{{timestampMs}}`, `{{isoTime}}`
- `{{randomInt(min,max)}}`, `{{randomFloat}}`
- `{{randomString(length)}}`

---

## Automatic v2–v5 Migration & Notice Codes

When importing v2–v5 files or upgrading local storage, the migrator converts legacy rules automatically and summarizes non-blocking notices:

- **`dnrMultiActionSplit`**: Splits multi-action legacy DNR rules into deterministic 1:1 `DnrRule` records with unique `dnr.id` (`>= 1000`).
- **Legacy action mapping**: `inject-params` → `redirect.transform.queryTransform.addOrReplaceParams`; `modify-headers` → `modifyHeaders` (`remove` drops `value`); `redirect` maps to `regexSubstitution` for regex matchers or `url` otherwise.
- **Legacy matcher mapping**: `contains` / `wildcard` → `urlFilter` (`dnrWildcardSubstringSemantics` notes substring semantics); `equals` → `|...|` anchored `urlFilter`; `regex` → `regexFilter`; `methods` → lowercase `requestMethods`.
- **`dnrScopeWindowOrGroupDisabled`**: Migrates DNR `tab` scope to `condition.tabIds`; disables rules using `window` / `tab-group` scopes (fail-closed).
- **`dnrBodyMatchStripped`**: Removes invalid `bodyMatch` from legacy DNR rules.
- **`dnrDynamicVariablesRemoved`**: Keeps `{{...}}` placeholders in legacy DNR rules as literals.
- **`dnrUrlFilterInvalidPrefix` / `dnrPatternNonAscii`**: Flags legacy DNR patterns starting with `||*` or containing non-ASCII characters.
- **`dnrDeprecatedDomainsMigrated`**: Migrates v5 `domains` / `excludedDomains` to `initiatorDomains` / `excludedInitiatorDomains` when unmixed.
- **Page Patch v6 migration**: Wraps flat rules under `pagePatch` (`insert-script` → `target: "document"`, disabling rules whose legacy `methods` excluded `GET`; others → `target: "request"`), converts `modify-request-body` → `modify-request`, and merges positive `mock-response.delayMs` into `delay` (`pagePatchMockDelayMigrated`).
