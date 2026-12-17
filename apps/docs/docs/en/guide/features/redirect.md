# Redirect & URL Transform

Redirect matching requests to another endpoint, rewrite individual URL components, or force HTTPS — ideal for pointing production APIs at your local dev server.

## How It Works

Runs natively in Chrome's networking stack via `declarativeNetRequest` `redirect` or `upgradeScheme`:

- **`redirect.url`**: Redirects to a fixed absolute `http:`, `https:`, or `chrome-extension:` URL.
- **`redirect.regexSubstitution`**: Pairs with `condition.regexFilter` and supports `\0` and `\1`–`\9` capture group substitutions.
- **`redirect.transform`**: Transforms individual URL parts (`scheme`, `host`, `port`, `path`, `fragment`, `query`, or `queryTransform`). Passing `""` to `port`, `path`, `query`, `fragment`, `username`, or `password` strips that component; `query` and `queryTransform` are mutually exclusive.
- **`redirect.extensionPath`**: Redirects to a `/`-prefixed extension asset (preserved in schema and import/export; hidden from the default UI).
- **`upgradeScheme`**: Standalone action with no `redirect` object that upgrades `http` / `ftp` requests to `https`.

> `redirect` must specify **exactly one** of the 4 modes above. DNR rules do not evaluate `{{uuid}}` dynamic variables.

## Rule Fields

| Field | Description |
| --- | --- |
| `dnr.action.type` | `"redirect"` or `"upgradeScheme"` |
| `dnr.action.redirect.url` | Fixed absolute target URL |
| `dnr.action.redirect.regexSubstitution` | Regex substitution template (requires `dnr.condition.regexFilter`) |
| `dnr.action.redirect.transform` | `URLTransform` object with at least one subfield (`scheme` allows `http` / `https` / `chrome-extension` / `ftp`) |
| `dnr.action.redirect.extensionPath` | Extension-relative `/...` path (schema / import-export only) |

> Chrome MV3 forbids redirecting network requests to local `file:`, `blob:`, or `data:` URLs. For local files, serve them over `http://localhost:<port>`.

## Example

Forward production API calls to a local dev server using regex capture groups:

```json
{
  "id": "rule-redirect-api",
  "name": "Point checkout API to localhost",
  "enabled": true,
  "channel": "dnr",
  "dnr": {
    "id": 1001,
    "action": {
      "type": "redirect",
      "redirect": { "regexSubstitution": "http://localhost:3000/\\1" }
    },
    "condition": {
      "regexFilter": "^https://api\\.example\\.com/(.*)$"
    }
  }
}
```
