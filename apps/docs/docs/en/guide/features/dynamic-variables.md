# Dynamic Variables

Embed `{{variable}}` placeholders inside **Page Patch** value fields to generate fresh UUIDs, timestamps, or random values on **every individual request**.

> **Channel note**: Network layer (DNR) rules are declarative and evaluated natively by Chrome without per-request JS hooks, so **DNR rules do not resolve dynamic variables** — placeholders are submitted literally. Use Page Patch rules whenever per-request dynamic values are required.

## Supported Fields (`page-patch` Only)

Placeholders resolve only in output/value fields (never in match conditions):

| Field | Channel | Evaluation Timing |
| --- | --- | --- |
| Static Mock body & SSE event `data` | Page Patch | **Per request** |
| Mock `responseHeaders` values (including passthrough) | Page Patch | **Per request** |
| `modify-request` header values & static body `content` | Page Patch | **Per request** |

> Dynamic JavaScript modes (`function mock(req)` / `function modify(req)`) generate values directly in JS and do not expand `{{...}}` placeholders.

## Built-In Variables

| Placeholder | Meaning | Example Output |
| --- | --- | --- |
| `{{uuid}}` | Random UUID v4 | `3f9a1c7e-9b2d-4e1a-8c7f-2b6d0a5e4c31` |
| `{{timestamp}}` | Current Unix timestamp (seconds) | `1753228800` |
| `{{timestampMs}}` | Current Unix timestamp (milliseconds) | `1753228800123` |
| `{{isoTime}}` | Current ISO 8601 UTC timestamp | `2026-12-09T08:00:00.000Z` |
| `{{randomFloat}}` | Random float in `[0, 1)` | `0.6273481902` |
| `{{randomInt(min,max)}}` | Inclusive random integer in `[min, max]` (default `0`–`100`) | `42` |
| `{{randomString(length)}}` | Random alphanumeric string (default length `8`) | `a1B2c3D4` |

Whitespace inside braces is allowed (`{{ randomInt(1, 100) }}` equals `{{randomInt(1,100)}}`). Unknown placeholders remain untouched so template syntaxes belonging to your own app are never corrupted.

## Example

Static JSON mock with fresh IDs and timestamps on every call:

```json
{
  "id": "{{uuid}}",
  "createdAt": "{{isoTime}}",
  "score": {{randomInt(1,100)}}
}
```
