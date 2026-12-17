<p align="center">
  <img src="./apps/docs/docs/public/logo.svg" width="76" alt="ReqFreedom logo" />
</p>

<h1 align="center">ReqFreedom</h1>

<p align="center">
  Debug, redirect, and mock web requests right inside your browser — no external proxy needed.
</p>

<p align="center">
  <strong>English</strong> | <a href="./README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <a href="https://share-man-man.github.io/req-freedom/"><strong>Documentation</strong></a> ·
  <a href="https://share-man-man.github.io/req-freedom/guide/getting-started">Quick Start</a> ·
  <a href="https://share-man-man.github.io/req-freedom/privacy">Privacy</a>
</p>

<p align="center">
  <img src="https://github.com/user-attachments/assets/ce1252bf-16c4-47a5-81b0-f1db08312e55" alt="ReqFreedom live walkthrough" width="100%" />
</p>

## Features

- **Block, Redirect & Edit URLs**: [Block unwanted requests](https://share-man-man.github.io/req-freedom/guide/features/block), [redirect live endpoints](https://share-man-man.github.io/req-freedom/guide/features/redirect) to your local server, [modify URL parameters](https://share-man-man.github.io/req-freedom/guide/features/inject-params), or force HTTPS automatically.
- **Modify Request & Response Headers**: [Add, update, or remove headers](https://share-man-man.github.io/req-freedom/guide/features/modify-headers) in seconds for cross-origin debugging, authentication, cache control, or mobile device switching.
- **Mock Responses & Slow Networks**: [Return custom status codes, headers, and data](https://share-man-man.github.io/req-freedom/guide/features/mock) — or tweak real server responses on the fly — and [simulate slow 3G or custom network speeds](https://share-man-man.github.io/req-freedom/guide/features/delay).
- **Rewrite Requests & Inject Code**: [Edit outgoing request data](https://share-man-man.github.io/req-freedom/guide/features/modify-request-body) before it is sent, or [inject custom styles and scripts](https://share-man-man.github.io/req-freedom/guide/features/insert-script) into matching web pages.
- **Instant Controls & Request Log**: Toggle groups and rules straight from the popup, see which rules fired on the current tab, [inspect every match in the request log](https://share-man-man.github.io/req-freedom/guide/features/request-log), and undo changes anytime.
- **Ready Out of the Box & Private**: Includes [ready-made templates](https://share-man-man.github.io/req-freedom/guide/features/template-library), [easy import & export](https://share-man-man.github.io/req-freedom/guide/import-export), [tab scoping](https://share-man-man.github.io/req-freedom/guide/features/scope-filter), dark mode, and 10 UI languages. No accounts, no tracking — everything stays locally in your browser.

## Preview

### Organized Rule Workspace

Group rules by project, search and filter at a glance, and switch any rule on or off with instant undo support.

<p align="center">
  <img src="https://github.com/user-attachments/assets/ae3fee27-e386-49d3-ab4b-c07732efbd26" alt="ReqFreedom rule workspace" width="100%" />
</p>

### Redirect & Header Rules

Configure URL matching, test whether an address matches right in the editor, and adjust request or response headers cleanly.

<p align="center">
  <img src="https://github.com/user-attachments/assets/bd221ca4-de9c-4daa-95dd-9f2df656b32a" alt="ReqFreedom header rule editor" width="100%" />
</p>

### Response Mock & Request Rewrite

Customize response status codes, headers, and payloads without waiting for backend changes, or simulate slow connections on specific endpoints.

<p align="center">
  <img src="https://github.com/user-attachments/assets/9e0867b9-fdb4-41a2-9b67-bb79cd4e2d1b" alt="ReqFreedom response mock editor" width="100%" />
</p>

### Live Request Log

See exactly which rule matched each request, check whether it was applied or skipped, and jump straight back to edit the rule.

<p align="center">
  <img src="https://github.com/user-attachments/assets/4b7c234f-aa83-441c-bfa9-8c4efa7d0510" alt="ReqFreedom request hit log" width="100%" />
</p>

### Quick Popup Controls

Flip rules on or off directly from the tab you are debugging and confirm at a glance which rules are active on the page.

<p align="center">
  <img src="https://github.com/user-attachments/assets/7516c002-43bf-4f12-9481-00278767094e" alt="ReqFreedom popup quick controls" width="100%" />
</p>

## Live AI Control via MCP Plugin (Antigravity / Claude Code / Codex)

Install the cross-agent ReqFreedom MCP plugin directly from GitHub (no npm publish needed, requires Node.js >= 22) so your AI assistant can edit rules, inspect hit logs, and verify DNR sync live over a local loopback WebSocket (`127.0.0.1`):

**macOS / Linux:**

```bash
curl -fsSL https://raw.githubusercontent.com/share-man-man/req-freedom/main/scripts/install-mcp-plugin.sh | sh
```

**Windows (PowerShell):**

```powershell
irm https://raw.githubusercontent.com/share-man-man/req-freedom/main/scripts/install-mcp-plugin.ps1 | iex
```

Then open **ReqFreedom Options -> MCP**, turn the local bridge on, and paste the printed pairing token. Dynamic JS rules are blocked by default for security and every AI edit is undoable. See the [MCP Bridge Guide](https://share-man-man.github.io/req-freedom/guide/features/mcp) for details.

## Generate Rules with AI

Ask your AI assistant to build a ready-to-import ReqFreedom configuration file for you:

```text
Please read the ReqFreedom configuration guide first, then generate a complete, import-ready JSON configuration file for my rules:
https://github.com/share-man-man/req-freedom/raw/refs/heads/main/apps/docs/docs/en/guide/configuration-format.md
```

---

Looking to build locally or contribute? See [AGENTS.md](./AGENTS.md) and the [Documentation](https://share-man-man.github.io/req-freedom/).

Released under the [MIT License](./LICENSE) · [Privacy Policy](https://share-man-man.github.io/req-freedom/privacy).
