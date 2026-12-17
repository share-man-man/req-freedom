# Query Parameter Transform

Append, overwrite, or strip URL query parameters on matching requests natively at the network layer.

## How It Works

ReqFreedom maps directly onto Chrome's native **`redirect.transform.queryTransform`** structure:

- **`addOrReplaceParams`**: Appends or overwrites query parameters in order. Set `replaceOnly: true` to update a key only if it already exists in the original URL.
- **`removeParams`**: Strips matching query parameter names from the URL.
- To replace or wipe the entire query string at once, use `transform.query` (`""` removes all query params; non-empty strings must start with `?`). **`query` and `queryTransform` are mutually exclusive.**

> Legacy v2–v4 configs using `inject-params` migrate automatically to `redirect.transform.queryTransform.addOrReplaceParams`. Because each DNR rule performs one native action, split query transforms and header edits into two DNR rules when both target the same URL.

## Rule Fields

| Field | Description |
| --- | --- |
| `dnr.action.type` | `"redirect"` |
| `dnr.action.redirect.transform.queryTransform.addOrReplaceParams` | `{ key, value, replaceOnly? }[]` (`key` must be non-empty) |
| `dnr.action.redirect.transform.queryTransform.removeParams` | `string[]` of parameter names to strip |

## Example

Inject debug flags and strip tracking parameters on `GET` requests to `api.example.com`:

```json
{
  "id": "rule-query-transform",
  "name": "Force debug flags on every call",
  "enabled": true,
  "channel": "dnr",
  "dnr": {
    "id": 1002,
    "action": {
      "type": "redirect",
      "redirect": {
        "transform": {
          "queryTransform": {
            "removeParams": ["utm_source"],
            "addOrReplaceParams": [
              { "key": "debug", "value": "1" },
              { "key": "env", "value": "gray" }
            ]
          }
        }
      }
    },
    "condition": {
      "requestDomains": ["api.example.com"],
      "requestMethods": ["get"]
    }
  }
}
```
