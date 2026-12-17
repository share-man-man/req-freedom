# 本地 MCP 桥接与 AI 插件

ReqFreedom 内置本地 **Model Context Protocol (MCP)** 服务与跨端 Agent 插件包（支持 **Antigravity**、**Claude Code**、**Codex**），通过本机回环 WebSocket（`127.0.0.1`）让 AI 助手实时查看与修改规则、获取 DNR 注册报错、排查标签页命中日志以及一键撤销变更，无需发 npm 包、不依赖外部中转服务。

## 架构概览

```text
AI 助手（Antigravity / Claude Code / Codex）
   │  MCP（stdio 或可选 --http Streamable HTTP）
   ▼
req-freedom-mcp.mjs（单文件零依赖 Node >= 22 产物）
   │  127.0.0.1:4319 自动 Leader / Proxy 多客户端复用
   │  ws://127.0.0.1:4319/ws（扩展 Origin 校验 + 配对 Token + 20s 心跳保活）
   ▼
ReqFreedom 扩展 Background Service Worker
   │  扩展侧二次动态 JS 拦截 + commitConfiguration() 撤销事务
   ▼
storage.local ──► DNR 双规则集同步 + 页面补丁热推送 + UI 与撤销历史实时更新
```

- **多端并发复用**：同时打开 Codex、Claude Code 和 Antigravity 时，首个进程自动竞选成为 Leader Broker 承接唯一扩展 WebSocket 连接，其余进程自动作为 Proxy 透传并在 Leader 退出时自动故障转移。
- **零新增浏览器权限**：复用扩展现有网络能力，不增加 Chrome 应用商店权限警告，也不影响老用户静默更新。

## 一键安装（无需 npm）

本机需要 **Node.js >= 22**。

### macOS / Linux

```bash
curl -fsSL https://raw.githubusercontent.com/share-man-man/req-freedom/main/scripts/install-mcp-plugin.sh | sh
```

### Windows（PowerShell）

```powershell
irm https://raw.githubusercontent.com/share-man-man/req-freedom/main/scripts/install-mcp-plugin.ps1 | iex
```

安装脚本会自动将自包含插件目录同步至 `~/.req-freedom/plugin/`，检测并写入本机已安装的 Antigravity / Claude Code / Codex 插件目录，同时以 `0600` 权限初始化 `~/.req-freedom/bridge.json` 并打印配对 Token。

### 与 Chrome 扩展配对

1. 打开 **ReqFreedom 规则管理页（Options）**，点击顶栏 **MCP** 按钮。
2. 打开 **启用本地 MCP WebSocket 桥接** 开关。
3. 粘贴安装脚本打印的配对 Token（或复制弹窗内生成的 `pair` 命令到终端执行一次）。

顶栏状态点变为绿色即表示已连通，且三端 AI 工具共用同一份配对凭据。

## 安全防护机制

- **默认关闭**：只有你在设置弹窗中主动开启桥接，扩展才会连接本地端口；关闭后立即断开。
- **回环 + Origin + 密钥三道防线**：本地 Broker 仅绑定 `127.0.0.1`，WebSocket 握手仅放行 `chrome-extension://` / `moz-extension://` 来源以防网页跨站 WebSocket 劫持，并以常量时间比对校验高熵 Token。
- **默认禁止动态 JS 规则**：MCP Server 与扩展端双层拦截以下可执行 JS 的规则：
  - `insert-script` 且 `codeType === "js"`（CSS 样式注入默认允许）
  - `mock-response` 且 `mode === "dynamic"`
  - `modify-request` 且 `body.sourceMode === "dynamic"`
  
  若确实需要由 AI 编写动态脚本，可在 **Options -> MCP** 中显式开启 **允许 MCP 写入动态 JS 规则（高风险）**。
- **审计记录与一键撤销**：AI 的每一次配置改动都会记录在 MCP 弹窗的「最近操作记录」中，并写入统一撤销时间线（`MCP: ...`），随时可在顶栏撤销或由 AI 调用 `undo_last_change` 回滚。

## 暴露的 MCP 工具与资源

- **只读查询**：`get_bridge_status`、`get_config_summary`、`export_configuration`、`get_rule`、`get_dnr_issues`、`list_tabs`
- **配置变更**：`set_global_enabled`、`upsert_group`、`delete_group`、`upsert_rule`、`toggle_rule`、`delete_rule`、`import_configuration`、`undo_last_change`、`redo_last_change`
- **命中日志与 SSE 调试**：`list_hit_tabs`、`get_rule_hit_summary`、`get_rule_hit_log`、`clear_rule_hits`、`list_sse_sessions`、`send_sse_next`
- **只读资源**：`req-freedom://config/summary`、`req-freedom://schema/v6-reference`
