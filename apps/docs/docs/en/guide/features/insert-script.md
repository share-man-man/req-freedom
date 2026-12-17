# Script & CSS Injection

Inject custom JavaScript or CSS into matching pages to tweak styles, log state, or mount local debugging helpers without touching application source code.

## How It Works

Runs on the **Page Patch channel** under the dedicated document variant (`pagePatch.target: "document"`):

- Matches the **top-level document URL** (`window.location.href`), not individual API requests.
- Injects into the top-level document only — iframes are not injected (see [Known Limitations](../architecture.md#known-limitations)).
- Runs once per page load per rule; reload the page after editing a rule to re-run injection.
- Must be used standalone (cannot be combined with `mock-response`, `delay`, or `modify-request` in the same rule).

> Inline `<script>` elements are subject to the target site's Content Security Policy (`script-src`); `<style>` CSS injection is not blocked by `script-src`.

## Action Fields (`type: "insert-script"`)

| Field | Description |
| --- | --- |
| `codeType` | `"js"` (JavaScript) or `"css"` (stylesheet) |
| `timing` | `"document_start"` (before page scripts run) or `"document_end"` (after DOM is ready) |
| `code` | Non-empty JS or CSS source text |

### Choosing Timing

- **`document_start`**: Run before the page's own scripts — useful for hooking globals or overriding feature flags early (DOM is not ready yet).
- **`document_end`**: Run once `DOMContentLoaded` fires — best for querying nodes, adding debug overlays, or overriding styles reliably.

## Example

Highlight mocked DOM elements on `https://shop.example.com/*`:

```json
{
  "id": "rule-insert-script",
  "name": "Highlight mocked responses",
  "enabled": true,
  "channel": "page-patch",
  "pagePatch": {
    "target": "document",
    "condition": {
      "matchType": "wildcard",
      "pattern": "https://shop.example.com/*"
    },
    "action": {
      "type": "insert-script",
      "codeType": "css",
      "timing": "document_end",
      "code": "[data-mocked=\"true\"] { outline: 2px dashed #7c4dff; outline-offset: 2px; }"
    }
  }
}
```
