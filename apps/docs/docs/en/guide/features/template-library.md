# Template Library

Start from battle-tested presets for the most common local debugging tasks instead of building rules from scratch.

## Opening the Library

Click **Add rule → From template library…** on any rule group card (or in the empty state when no rules exist yet).

Choosing a template does **not** save immediately — it opens the rule editor with the native DNR action pre-filled so you can replace the placeholder target URL/domain with your own endpoint before saving.

## Built-In Presets

| Template | Category | Channel | What It Does |
| --- | --- | --- | --- |
| **Disable CORS restriction** | CORS | DNR | Sets `Access-Control-Allow-Origin: *`, `Access-Control-Allow-Methods`, and `Access-Control-Allow-Headers: *` on matching responses |
| **Disable cache** | Cache control | DNR | Sets `Cache-Control` / `Pragma` no-cache headers on both requests and responses |
| **Force HTTPS** | Protocol & redirect | DNR | Uses native `upgradeScheme` with `excludedResourceTypes: []` to upgrade all `http://` requests (including `main_frame` navigations) to `https://` |
| **Mobile UA · iPhone** | User-Agent | DNR | Rewrites `User-Agent` to iOS Safari |
| **Mobile UA · Android** | User-Agent | DNR | Rewrites `User-Agent` to Android Chrome |

## Notes

- Presets instantiate native DNR rules (`modifyHeaders` or `upgradeScheme`) with automatically allocated unique `dnr.id` values.
- **Disable CORS restriction** uses wildcard `*` (Chrome DNR cannot echo the incoming `Origin` header) and omits `Access-Control-Allow-Credentials` so browsers do not reject credentialed wildcard responses.
- Always update the placeholder match pattern on endpoint-specific templates before saving so you do not inadvertently affect unrelated sites.
