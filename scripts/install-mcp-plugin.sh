#!/bin/sh
set -eu

# ReqFreedom 跨端 Agent 插件（Antigravity / Claude Code / Codex）一键安装脚本
# 无需 npm / git，仅需本机 Node.js >= 22；直接拉取内置单文件 MCP Server 并完成本机 Token 初始化。

REPO_OWNER="${REQ_FREEDOM_REPO_OWNER:-share-man-man}"
REPO_NAME="${REQ_FREEDOM_REPO_NAME:-req-freedom}"
REPO_REF="${REQ_FREEDOM_REPO_REF:-main}"
INSTALL_ROOT="${HOME}/.req-freedom/plugin"
CLIENTS_FILTER=""
USE_LOCAL=0
LOCAL_SOURCE_DIR=""

usage() {
  cat <<'EOF'
ReqFreedom MCP Plugin Installer (Antigravity / Claude Code / Codex)

Usage:
  sh install-mcp-plugin.sh [options]

Options:
  --local [dir]       Install from local plugins/req-freedom directory instead of GitHub
  --clients <list>    Comma-separated targets: antigravity,claude,codex (default: auto-detect)
  --ref <branch|tag>  GitHub ref to download (default: main)
  -h, --help          Show help
EOF
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --local)
      USE_LOCAL=1
      if [ "$#" -gt 1 ] && [ "${2#-}" = "$2" ]; then
        LOCAL_SOURCE_DIR="$2"
        shift
      fi
      ;;
    --clients)
      if [ "$#" -lt 2 ]; then
        echo "Error: --clients requires a value." >&2
        exit 1
      fi
      CLIENTS_FILTER="$2"
      shift
      ;;
    --ref)
      if [ "$#" -lt 2 ]; then
        echo "Error: --ref requires a value." >&2
        exit 1
      fi
      REPO_REF="$2"
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
  shift
done

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js (>= 22) is required to run ReqFreedom MCP server." >&2
  exit 1
fi

NODE_MAJOR="$(node -p "Number(process.versions.node.split('.')[0])")"
if [ "$NODE_MAJOR" -lt 22 ]; then
  echo "Error: Node.js >= 22 is required (detected v$(node -v))." >&2
  exit 1
fi

TMP_DIR="$(mktemp -d)"
cleanup() {
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT INT TERM

# 1. 获取插件源目录（本地模式或从 GitHub tarball 仅提取 plugins/req-freedom）
if [ "$USE_LOCAL" -eq 1 ]; then
  if [ -n "$LOCAL_SOURCE_DIR" ]; then
    SOURCE_DIR="$LOCAL_SOURCE_DIR"
  elif [ -f "./plugins/req-freedom/server/req-freedom-mcp.mjs" ]; then
    SOURCE_DIR="./plugins/req-freedom"
  else
    echo "Error: local plugins/req-freedom/server/req-freedom-mcp.mjs not found. Run 'pnpm build' first." >&2
    exit 1
  fi
else
  if ! command -v curl >/dev/null 2>&1 || ! command -v tar >/dev/null 2>&1; then
    echo "Error: curl and tar are required to download from GitHub." >&2
    exit 1
  fi
  TARBALL_URL="https://github.com/${REPO_OWNER}/${REPO_NAME}/archive/${REPO_REF}.tar.gz"
  echo "Downloading ReqFreedom plugin bundle from ${TARBALL_URL} ..."
  curl -fsSL "$TARBALL_URL" -o "${TMP_DIR}/repo.tar.gz"
  tar -xzf "${TMP_DIR}/repo.tar.gz" -C "$TMP_DIR"
  SOURCE_DIR="$(find "$TMP_DIR" -maxdepth 3 -type d -path '*/plugins/req-freedom' | head -n 1)"
  if [ -z "$SOURCE_DIR" ] || [ ! -f "${SOURCE_DIR}/server/req-freedom-mcp.mjs" ]; then
    echo "Error: plugins/req-freedom/server/req-freedom-mcp.mjs missing in downloaded archive." >&2
    exit 1
  fi
fi

# 2. 同步插件母本到 ~/.req-freedom/plugin，并展开绝对路径 MCP 配置
mkdir -p "${HOME}/.req-freedom"
rm -rf "$INSTALL_ROOT"
cp -R "$SOURCE_DIR" "$INSTALL_ROOT"
chmod +x "${INSTALL_ROOT}/server/req-freedom-mcp.mjs"

SERVER_ABS_PATH="${INSTALL_ROOT}/server/req-freedom-mcp.mjs"

write_absolute_mcp_configs() {
  TARGET_DIR="$1"
  node -e '
    const fs = require("node:fs");
    const path = require("node:path");
    const targetDir = process.argv[1];
    const serverPath = process.argv[2];
    const config = {
      mcpServers: {
        "req-freedom": {
          command: "node",
          args: [serverPath],
        },
      },
    };
    const serialized = JSON.stringify(config, null, 2) + "\n";
    fs.writeFileSync(path.join(targetDir, "mcp_config.json"), serialized, "utf8");
    fs.writeFileSync(path.join(targetDir, ".mcp.json"), serialized, "utf8");
  ' "$TARGET_DIR" "$SERVER_ABS_PATH"
}

write_absolute_mcp_configs "$INSTALL_ROOT"

should_install_client() {
  CLIENT="$1"
  if [ -n "$CLIENTS_FILTER" ]; then
    echo ",${CLIENTS_FILTER}," | grep -q ",${CLIENT},"
    return $?
  fi
  case "$CLIENT" in
    antigravity)
      [ -d "${HOME}/.gemini/config" ]
      ;;
    codex)
      [ -d "${HOME}/.agents" ] || [ -d "${HOME}/.codex" ] || command -v codex >/dev/null 2>&1
      ;;
    claude)
      [ -d "${HOME}/.claude" ] || command -v claude >/dev/null 2>&1
      ;;
    *)
      return 1
      ;;
  esac
}

INSTALLED_TARGETS=""

# 3. 安装到 Antigravity (~/.gemini/config/plugins/req-freedom)
if should_install_client antigravity; then
  AGY_PLUGIN_DIR="${HOME}/.gemini/config/plugins/req-freedom"
  mkdir -p "${HOME}/.gemini/config/plugins"
  rm -rf "$AGY_PLUGIN_DIR"
  cp -R "$INSTALL_ROOT" "$AGY_PLUGIN_DIR"
  write_absolute_mcp_configs "$AGY_PLUGIN_DIR"
  INSTALLED_TARGETS="${INSTALLED_TARGETS} antigravity"
  echo "  [OK] Installed Antigravity plugin -> ${AGY_PLUGIN_DIR}"
fi

# 4. 安装到 Codex (~/.agents/plugins/req-freedom + 合并 ~/.agents/plugins/marketplace.json)
if should_install_client codex; then
  CODEX_PLUGIN_ROOT="${HOME}/.agents/plugins"
  CODEX_PLUGIN_DIR="${CODEX_PLUGIN_ROOT}/req-freedom"
  mkdir -p "$CODEX_PLUGIN_ROOT"
  rm -rf "$CODEX_PLUGIN_DIR"
  cp -R "$INSTALL_ROOT" "$CODEX_PLUGIN_DIR"
  write_absolute_mcp_configs "$CODEX_PLUGIN_DIR"
  node -e '
    const fs = require("node:fs");
    const path = require("node:path");
    const marketPath = path.join(process.argv[1], "marketplace.json");
    let data = { name: "local-plugins", interface: { displayName: "Local Plugins" }, plugins: [] };
    try {
      const parsed = JSON.parse(fs.readFileSync(marketPath, "utf8"));
      if (parsed && typeof parsed === "object" && Array.isArray(parsed.plugins)) {
        data = parsed;
      }
    } catch {}
    const entry = {
      name: "req-freedom",
      source: { source: "local", path: "./req-freedom" },
      policy: { installation: "AVAILABLE", authentication: "ON_INSTALL" },
      category: "Developer Tools",
    };
    const idx = data.plugins.findIndex((item) => item && item.name === "req-freedom");
    if (idx >= 0) data.plugins[idx] = entry;
    else data.plugins.push(entry);
    fs.writeFileSync(marketPath, JSON.stringify(data, null, 2) + "\n", "utf8");
  ' "$CODEX_PLUGIN_ROOT"
  INSTALLED_TARGETS="${INSTALLED_TARGETS} codex"
  echo "  [OK] Installed Codex plugin -> ${CODEX_PLUGIN_DIR}"
fi

# 5. 安装到 Claude Code（若 claude CLI 可用则提示 marketplace 或直接注册；同时同步独立插件目录）
if should_install_client claude; then
  CLAUDE_PLUGIN_DIR="${HOME}/.claude/plugins/req-freedom"
  mkdir -p "${HOME}/.claude/plugins"
  rm -rf "$CLAUDE_PLUGIN_DIR"
  cp -R "$INSTALL_ROOT" "$CLAUDE_PLUGIN_DIR"
  write_absolute_mcp_configs "$CLAUDE_PLUGIN_DIR"
  INSTALLED_TARGETS="${INSTALLED_TARGETS} claude"
  echo "  [OK] Installed Claude Code plugin files -> ${CLAUDE_PLUGIN_DIR}"
  echo "       In Claude Code, you can also run:"
  echo "         /plugin marketplace add ${REPO_OWNER}/${REPO_NAME}"
  echo "         /plugin install req-freedom@req-freedom"
fi

# 6. 初始化或读取本机共享 Token (~/.req-freedom/bridge.json, mode 0600)
TOKEN="$(node "$SERVER_ABS_PATH" token)"

echo ""
echo "============================================================"
echo " ReqFreedom MCP Plugin installed successfully!"
echo "============================================================"
echo "Server bundle : ${SERVER_ABS_PATH}"
echo "Bridge config : ${HOME}/.req-freedom/bridge.json (mode 0600)"
if [ -n "$INSTALLED_TARGETS" ]; then
  echo "Clients synced:${INSTALLED_TARGETS}"
else
  echo "Clients synced: (none auto-detected; pass --clients antigravity,claude,codex)"
fi
echo ""
echo "Next steps in Chrome:"
echo "  1. Open ReqFreedom Options -> click 'MCP' in the top header"
echo "  2. Toggle 'Enable local MCP WebSocket bridge' ON"
echo "  3. Paste this pairing token into the extension (shared by all clients):"
echo ""
echo "     ${TOKEN}"
echo ""
echo "Dynamic JS rules remain DISABLED by default for security."
