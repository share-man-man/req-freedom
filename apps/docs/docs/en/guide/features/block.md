# Block & Allow Requests

Block matching requests directly at the browser network layer to verify fallback states, error handling, and third-party tracker isolation — or carve out higher-priority allowlists.

## How It Works

Powered by Chrome's native `declarativeNetRequest` actions (`block`, `allow`, and `allowAllRequests`), running across every frame (including iframes) with one native action per rule:

- **`block`**: Drops matched requests immediately before leaving the browser.
- **`allow`**: Overrides equal or lower `priority` block/redirect rules for matching requests.
- **`allowAllRequests`**: Allows every request initiated inside matched document frames; requires `condition.resourceTypes` to contain only `"main_frame"` and/or `"sub_frame"` (and forbids `excludedResourceTypes`).

When both `condition.resourceTypes` and `condition.excludedResourceTypes` are omitted, Chrome matches the 14 non-navigation resource types (excluding `main_frame`). To block top-level document navigations as well, include `"main_frame"` or set `"excludedResourceTypes": []`.

## Rule Fields

| Field | Description |
| --- | --- |
| `dnr.id` | Positive integer rule ID (auto-allocated starting from `1000`) |
| `dnr.priority` | Optional positive integer priority (defaults to `1`; higher wins) |
| `dnr.action.type` | `"block"`, `"allow"`, or `"allowAllRequests"` |
| `dnr.condition` | Native DNR match condition (`urlFilter` or `regexFilter`, domains, resource types, lowercase `requestMethods`, `tabIds`, `responseHeaders`, etc. — see [Configuration Format (v6)](../configuration-format.md)) |

## Example

Block all third-party analytics beacons:

```json
{
  "id": "rule-block-analytics",
  "name": "Block analytics beacons",
  "enabled": true,
  "channel": "dnr",
  "dnr": {
    "id": 1000,
    "action": { "type": "block" },
    "condition": {
      "urlFilter": "||analytics.example.com/report",
      "domainType": "thirdParty"
    }
  }
}
```
