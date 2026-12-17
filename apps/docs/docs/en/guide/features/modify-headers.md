# Modify Headers

Set, append, or remove request and response headers natively at the network layer — ideal for injecting auth tokens, switching User-Agent, or unblocking CORS during local debugging.

![DNR Header Rule Editor](https://github.com/user-attachments/assets/bd221ca4-de9c-4daa-95dd-9f2df656b32a)

## How It Works

Powered by Chrome's native `declarativeNetRequest` `modifyHeaders` action. One rule can configure `requestHeaders`, `responseHeaders`, or both (at least one must be present and non-empty):

- **`remove` must omit `value`**; `set` and `append` require a string `value` (`""` is allowed).
- **Request header `append` allowlist**: Chrome allows `append` only on 21 standard multi-value request headers (`accept`, `accept-encoding`, `accept-language`, `access-control-request-headers`, `cache-control`, `connection`, `content-language`, `cookie`, `forwarded`, `if-match`, `if-none-match`, `keep-alive`, `range`, `te`, `trailer`, `transfer-encoding`, `upgrade`, `user-agent`, `via`, `want-digest`, `x-forwarded-for`). Use `set` for custom request headers. Response headers have no allowlist restriction.
- **Dynamic variables**: DNR rules submit strings literally without resolving `{{uuid}}` placeholders. To inject per-request dynamic headers (for non-protected headers), use Page Patch [Modify Request](./modify-request-body.md).
- Combining `condition.responseHeaders` / `excludedResponseHeaders` with `action.requestHeaders` triggers a non-blocking warning because request headers have already been sent by the response stage.

## Rule Fields

| Field | Description |
| --- | --- |
| `dnr.action.type` | `"modifyHeaders"` |
| `dnr.action.requestHeaders` | Optional non-empty array of request header edits |
| `dnr.action.responseHeaders` | Optional non-empty array of response header edits |
| `[].header` | Non-empty HTTP token name |
| `[].operation` | `"set"` / `"append"` / `"remove"` |
| `[].value` | Required for `"set"` and `"append"`; **forbidden** for `"remove"` |

## Example

Inject a staging bearer token and allow CORS on staging API responses:

```json
{
  "id": "rule-cors",
  "name": "Allow CORS on staging API",
  "enabled": true,
  "channel": "dnr",
  "dnr": {
    "id": 1005,
    "action": {
      "type": "modifyHeaders",
      "requestHeaders": [
        { "header": "Authorization", "operation": "set", "value": "Bearer demo-staging-token" }
      ],
      "responseHeaders": [
        { "header": "Access-Control-Allow-Origin", "operation": "set", "value": "*" }
      ]
    },
    "condition": {
      "urlFilter": "https://staging.example.com/api/*"
    }
  }
}
```
