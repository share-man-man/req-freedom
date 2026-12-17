# Local MCP Bridge & AI Plugin

ReqFreedom ships a local **Model Context Protocol (MCP)** server and a cross-agent plugin bundle (**Antigravity**, **Claude Code**, and **Codex**) so your AI assistant can inspect rules, apply live updates, check DNR registration errors, inspect tab hit logs, and undo changes — all over a loopback WebSocket (`127.0.0.1`) with zero external services or npm packages.

## Architecture

```text
AI Clients (Antigravity / Claude Code / Codex)
   │  MCP (stdio or optional --http Streamable HTTP)
   ▼
req-freedom-mcp.mjs (single-file Node >= 22 bundle)
   │  Automatic Leader / Proxy broker sharing on 127.0.0.1:4319
   │  ws://127.0.0.1:4319/ws (Extension Origin + Pairing Token + 20s heartbeat)
   ▼
ReqFreedom Extension Background Service Worker
   │  Secondary dynamic-JS guard + commitConfiguration() undo transaction
   ▼
storage.local ──► Chrome DNR sync + Page Patch push + live UI & Undo history
```

- **Multi-client sharing**: Running Codex, Claude Code, and Antigravity at the same time automatically elects one Leader Broker to hold the WebSocket port while additional clients run as transparent Proxies with automatic failover.
- **No extra Chrome permissions**: Connects outward over loopback WebSocket using existing permissions — zero new browser install warnings.

## Quick Install (Zero npm Required)

Requires **Node.js >= 22** on your machine.

### macOS / Linux

```bash
curl -fsSL https://raw.githubusercontent.com/share-man-man/req-freedom/main/scripts/install-mcp-plugin.sh | sh
```

### Windows (PowerShell)

```powershell
irm https://raw.githubusercontent.com/share-man-man/req-freedom/main/scripts/install-mcp-plugin.ps1 | iex
```

The installer copies the self-contained plugin (`plugins/req-freedom/`) to `~/.req-freedom/plugin/`, syncs detected AI clients (Antigravity, Claude Code, Codex), initializes `~/.req-freedom/bridge.json` (mode `0600`), and prints your pairing token.

### Pair With Chrome Extension

1. Open **ReqFreedom Options** and click **MCP** in the top header.
2. Turn **Enable local MCP WebSocket bridge** on.
3. Paste the pairing token printed by the installer (or copy the generated `pair` command and run it once in your terminal).

Once connected, the header indicator turns green and all installed AI clients share the same bridge.

## Security Guardrails

- **Off by default**: Nothing connects until you explicitly enable the bridge in ReqFreedom Options.
- **Loopback + Origin + Token**: The local broker binds strictly to `127.0.0.1`, accepts WebSocket upgrades only from browser extension origins (`chrome-extension://` / `moz-extension://`), and verifies the shared token in constant time.
- **Dynamic JS blocked by default**: Both the MCP server and the extension reject rules containing executable JS:
  - `insert-script` with `codeType: "js"` (CSS injection remains allowed)
  - `mock-response` with `mode: "dynamic"`
  - `modify-request` with `body.sourceMode: "dynamic"`
  
  If you explicitly need dynamic JS via MCP, toggle **Allow MCP to write dynamic JS rules (High Risk)** in **Options -> MCP**.
- **Full audit & undo**: Every mutation is recorded in ReqFreedom's undo history (`MCP: ...`) and listed in the MCP dialog's recent activity log.

## Available MCP Tools & Resources

- **Inspection**: `get_bridge_status`, `get_config_summary`, `export_configuration`, `get_rule`, `get_dnr_issues`, `list_tabs`
- **Mutations**: `set_global_enabled`, `upsert_group`, `delete_group`, `upsert_rule`, `toggle_rule`, `delete_rule`, `import_configuration`, `undo_last_change`, `redo_last_change`
- **Diagnostics & SSE**: `list_hit_tabs`, `get_rule_hit_summary`, `get_rule_hit_log`, `clear_rule_hits`, `list_sse_sessions`, `send_sse_next`
- **Resources**: `req-freedom://config/summary`, `req-freedom://schema/v6-reference`
