# Quick Start

ReqFreedom runs locally in Chromium browsers (Chrome 123+ minimum) and pairs native Chrome `declarativeNetRequest` (DNR) rules with Page Patch instrumentation in one rule workspace.

![ReqFreedom Rule Manager](https://github.com/user-attachments/assets/ae3fee27-e386-49d3-ab4b-c07732efbd26)

## Install & Run Locally

Prerequisites: **Node.js >= 22** and **pnpm 9**. Using [mise](https://mise.jdx.dev/) is recommended to automatically pick up the versions locked in `mise.toml`.

```bash
mise exec -- pnpm install
mise exec -- pnpm dev
```

Development mode launches Chrome with the unpacked extension loaded and starts the local Request Lab test bench (`http://127.0.0.1:4317`).

To build a production unpacked bundle instead:

```bash
mise exec -- pnpm build
```

Then open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select `apps/extension/.output/chrome-mv3/`.

## Create Your First Rule

1. Click the ReqFreedom toolbar icon and open **Manage rules** (or toggle existing rules directly in the popup).
2. Click **Add rule** inside any group and choose **Blank rule**, **From template library…**, or **Create from cURL**.
3. Give the rule a name and select its execution channel:
   - **Network (DNR)** for native blocking, redirects, URL/query transforms, HTTPS upgrades, and request/response header edits.
   - **Page patch** for static/dynamic/SSE response mocks, request rewriting, throttling, or JS/CSS injection.
   - You can switch channels while editing — both drafts stay intact in memory until you save.
4. Click **Save**, confirm the global switch, group switch, and rule switch are enabled, then trigger a request on your target page.

You can also jump-start rules from the [Template Library](./features/template-library.md) or [cURL & HAR Import](./features/curl-har-import.md).

## Matching Conditions at a Glance

The two channels keep their own native condition models so browser semantics stay crystal clear:

- **Network (DNR)**: Maps 1:1 to Chrome's `declarativeNetRequest.RuleCondition` (`urlFilter` / `regexFilter`, domains, resource types, lowercase HTTP methods, `tabIds`, response headers, etc.). One DNR rule performs one native action. When both `resourceTypes` and `excludedResourceTypes` are omitted, Chrome excludes `main_frame` by default.
- **Page patch**: Uses `matchType` (`contains` / `equals` / `wildcard` / `regex`) and `pattern`, plus optional HTTP methods, [request body matching](./features/request-body-match.md), and [tab / window / tab-group scope](./features/scope-filter.md).

Live validation runs as you type: DNR rules check ASCII constraints, mutually exclusive fields, forbidden `value` on `remove`, and Chrome RE2 regex compatibility (via `isRegexSupported`); Page Patch rules validate absolute URLs for `equals` and JS regex syntax.

## Inspecting Rule Hits

![ReqFreedom Popup Quick Controls](https://github.com/user-attachments/assets/7516c002-43bf-4f12-9481-00278767094e)

- A subtle indicator dot on the extension icon means at least one rule fired on the active tab; `OFF` means all rules are globally paused.
- Open the extension popup to toggle rules on the fly and see which rules matched the current tab.
- Click the **Hit records** card in the Rule Manager to open the full [Request Hit Log](./features/request-log.md) with per-request timing, URLs, outcomes (`Applied` vs `Not applied`), and jump-to-rule links.

If a rule is not firing, check switches and conditions first, look for browser registration warnings, inspect the [Request Hit Log](./features/request-log.md), and review [Known Limitations](./architecture.md#known-limitations).

## Undo & Redo

Every configuration change is recorded in the current browser session. Use the top bar buttons or shortcuts:

- **macOS**: `⌘Z` to undo, `⌘⇧Z` to redo.
- **Windows / Linux**: `Ctrl+Z` to undo, `Ctrl+Shift+Z` or `Ctrl+Y` to redo.

## Common Workspace Commands

```bash
mise exec -- pnpm dev          # Extension dev mode + Request Lab
mise exec -- pnpm dev:docs     # Local documentation site
mise exec -- pnpm build        # Build all workspaces
mise exec -- pnpm typecheck    # TypeScript + 10-locale validation
mise exec -- pnpm test         # Unit tests
mise exec -- pnpm knip         # Unused exports & dependency check
mise exec -- pnpm demo:record  # Record English walkthrough MP4 + GIF
```
