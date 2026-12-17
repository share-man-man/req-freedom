# ReqFreedom Agent Plugin

Cross-agent plugin bundle (Antigravity, Claude Code, Codex) for dynamically managing ReqFreedom Chrome extension rules and inspecting live request hit logs over a loopback WebSocket (`127.0.0.1`).

## Contents

- `server/req-freedom-mcp.mjs`: Zero-dependency single-file Node.js (>= 22) MCP server with automatic multi-client Leader/Proxy broker sharing.
- `skills/req-freedom/SKILL.md`: Agent workflow guide covering DNR vs Page Patch selection, dynamic JS guardrails, and hit log verification.
- `plugin.json` + `mcp_config.json`: Antigravity plugin manifest & MCP config.
- `.claude-plugin/plugin.json` + `.mcp.json`: Claude Code plugin manifest & MCP config.
- `.codex-plugin/plugin.json` + `.mcp.json`: Codex plugin manifest & MCP config.

## Quick Install

Run from any terminal (macOS / Linux):

```bash
curl -fsSL https://raw.githubusercontent.com/share-man-man/req-freedom/main/scripts/install-mcp-plugin.sh | sh
```

Windows PowerShell:

```powershell
irm https://raw.githubusercontent.com/share-man-man/req-freedom/main/scripts/install-mcp-plugin.ps1 | iex
```

Then open **ReqFreedom Options -> MCP**, enable the local WebSocket bridge, and paste the printed pairing token (or run the printed `pair` command).
