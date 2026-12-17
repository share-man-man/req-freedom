# AGENTS.md

## 项目定位

ReqFreedom 是双通道浏览器请求调试扩展（Chrome MV3，最低支持 Chrome 123），规则协议为 `schemaVersion: 6`（向下兼容导入 v2–v5）：

- **网络层通道（`channel: "dnr"`）**：通过 `dnr` 1:1 映射 `chrome.declarativeNetRequest.Rule`（1 条规则 = 1 个原生动作，覆盖全部 6 种原生动作与 20 个条件字段）。
- **页面补丁通道（`channel: "page-patch"`）**：通过 `pagePatch` 按 `target`（`"request"` / `"document"`）严格判别并去除跨变体冗余字段，承载网络层无法表达的返回值 Mock（静态 / JS 动态 / 基于真实响应 / SSE）、请求改写、网络限速、请求体/GraphQL 匹配、动态变量与脚本/样式注入。

## 仓库结构

```text
req-freedom/
├── apps/
│   ├── extension/                       # 浏览器插件（WXT + React 19 + Tailwind v4，MV3）
│   │   ├── entrypoints/
│   │   │   ├── background/              # 同步规则到 declarativeNetRequest、汇总命中日志
│   │   │   ├── bridge.content/          # ISOLATED world，读 storage 并仅推送 PagePatchRule[]
│   │   │   ├── interceptor.content/     # MAIN world，fetch/XHR/EventSource 补丁与脚本注入
│   │   │   ├── popup/                   # 快速启停与本页命中概览薄入口
│   │   │   └── options/                 # 规则管理与请求命中日志薄入口
│   │   ├── runtime/                     # 扩展运行时（dnr / interceptor / background）
│   │   ├── lib/                         # 跨入口基础设施（storage、历史、i18n、主题、clients、hooks 等）
│   │   ├── features/                    # 按业务域拆分的 UI 模块
│   │   └── components/                  # 无业务 UI 原语（ui/）与共享业务组件（shared/）
│   └── docs/                            # 中英双语文档站（Rspress，英文默认根路径，中文 /zh/）
├── packages/
│   ├── shared/                          # 跨包协议、枚举、常量与共享类型
│   ├── core/                            # 平台无关的规则引擎、执行计划、配置校验、迁移、导入、MCP 策略与 SSE 编解码
│   └── mcp-server/                      # 本地 MCP Server + 多客户端自动 Leader/Proxy WebSocket Broker
├── plugins/
│   └── req-freedom/                     # 跨端 Agent 插件包（Antigravity / Claude Code / Codex + 单文件 MCP 产物 + Skill）
├── fixtures/
│   └── request-lab/                     # 本地请求验证服务与端到端测试页
├── scripts/                             # 自动化脚本（零依赖演示录制等）
└── .store-assets/                       # Chrome Web Store 素材配置、种子、宣传图设计稿与上架文案
```

## 环境基线与常用命令

环境要求：Node.js >= 22（版本由 `mise.toml` 锁定）、pnpm 9。执行 `pnpm` / `node` / `git` 时使用 `mise exec -- ...`。

```bash
mise exec -- pnpm install          # 安装工作区依赖
mise exec -- pnpm dev              # 插件开发模式（自动打开带插件 Chrome）+ Request Lab
mise exec -- pnpm dev:extension    # 仅启动插件开发模式
mise exec -- pnpm dev:lab          # 仅启动 Request Lab（默认端口 4317 / 4318）
mise exec -- pnpm dev:docs         # 启动双语文档站
mise exec -- pnpm build            # 全工作区构建
mise exec -- pnpm typecheck        # TypeScript 类型检查 + 10 语言 i18n 校验
mise exec -- pnpm test             # 单元测试（Vitest）
mise exec -- pnpm knip             # 未使用导出与依赖检查
mise exec -- pnpm demo:record      # 零依赖录制英文操作演示 MP4 母带与 GIF（输出到 .output/readme-demo）
```

### 本地加载未打包扩展

执行 `mise exec -- pnpm build` 后，打开 `chrome://extensions`，启用开发者模式，「加载已解压的扩展程序」并选择 `apps/extension/.output/chrome-mv3/`。

## 双通道架构

```text
                     ┌──────────────────────────────┐
                     │   storage.local（规则存储）    │
                     └──────┬──────────────┬────────┘
                            │              │ storage.onChanged
                 onChanged  │              ▼
                            │      ┌────────────────────┐
                            ▼      │ bridge.content     │ (ISOLATED)
                  ┌──────────────┐ └────────┬───────────┘
                  │ background   │          │ MessagePort
                  └──────┬───────┘          ▼
                         │         ┌──────────────────────┐
   updateDynamicRules /  │         │ interceptor.content  │ (MAIN)
   updateSessionRules    ▼         │ fetch / XHR / SSE    │
              ┌────────────────┐   │ + 脚本 / 样式注入      │
              │ declarativeNet │   └──────────┬───────────┘
              │ Request (DNR)  │              │
              └──────┬─────────┘              ▼
                     │        返回值 Mock、网络限速、脚本注入、请求改写
                     ▼
     拦截、重定向 / URL 变换、放行、协议升级、Header 改写
```

- **DNR 通道**：含 `tabIds` / 非空 `excludedTabIds` 的规则自动走 `updateSessionRules`，其余走 `updateDynamicRules`。观测器通过 `packages/core` 的 `matchDnrCondition`（按需挂接 `webRequest.onHeadersReceived`）以实际注册成功的规则预测命中。
- **页面补丁通道**：`bridge.content` 仅向 MAIN world 推送 `PagePatchRule[]`，使用 `matchUrl` / `findMatchedRules` 执行，并显式上报 `applied` / `skipped` 命中结果。

### 已知限制

- 页面补丁通道**只作用于顶层文档**，iframe 内由页面 JS 发起的请求不经过该通道；需要覆盖子框架时改用 DNR 通道。
- DNR 规则同时省略 `resourceTypes` 与 `excludedResourceTypes` 时默认排除 `main_frame`；需匹配全部 15 种资源类型请显式设置 `excludedResourceTypes: []`。
- 同步 XHR（`open(..., false)`）与不透明响应（`no-cors`）无法承载页面补丁处理，一律 fail-open 原样放行，并在命中日志中标为「匹配上但未应用」。
- 页面加载极早期（规则尚未通过 MessagePort 送达时）发起的请求不会被页面补丁处理。
- SSE Mock 不作用于 XHR，请通过 `fetch` 或原生 `EventSource` 消费。
- DNR 非标签页请求（`tabId = -1`）在网络层正常生效，但暂不写入标签页命中日志。

## 架构约束

- 浏览器 DNR API 能实现的功能优先走 DNR 通道；仅在网络层无法实现时使用页面补丁。
- `packages/core` 只放平台无关的规则逻辑，不得依赖浏览器插件全局变量或 React。
- 共享协议、枚举和类型统一维护在 `packages/shared`，不要在应用内重复定义。
- 修改规则协议时，同步检查核心逻辑、插件调用方、持久化数据及迁移逻辑。
- 内容脚本、后台 Service Worker 和 MAIN world 是不同执行上下文；跨上下文通信必须使用类型明确、可序列化的数据。
- 插件运行时代码不得使用仅限 Node.js 的 API，并遵守 MV3 的 Service Worker 与 CSP 限制。

## 开发规范

- 遵循相邻文件现有的 TypeScript、ESM、React 和命名风格。
- 保持模块职责单一，将可复用的规则逻辑从 UI 组件中提取出来。
- UI 改动优先复用现有组件和样式，避免无必要地引入依赖。
- 仅为浏览器限制、跨上下文行为和兼容性处理添加注释。

## 验证要求

- 对所有受影响的 workspace 运行类型检查和最小范围构建。
- 跨包或发布相关改动需运行根目录的 `pnpm typecheck` 与 `pnpm build`。
- 增删依赖或导出时运行 `pnpm knip`。
- 修改插件运行时后，在未打包插件中手动验证相关流程。
- 根级测试脚本为 `pnpm test`；未实际运行测试时，不得声称自动化测试通过。

## 改动原则

- 只修改任务涉及的代码，不改写无关文件或生成产物。
- 用户可见行为、规则语义或架构发生变化时同步更新文档。
- 交付时列出改动文件、实际执行的验证命令及未完成的检查。

## 参考文档

- 技术栈：WXT (MV3) · React 19 · TypeScript · Tailwind v4 · CodeMirror 6 · Radix UI · dnd-kit · Rspress · Vitest · Knip · pnpm workspace
- 架构说明：[`apps/docs/docs/en/guide/architecture.md`](./apps/docs/docs/en/guide/architecture.md) · [`apps/docs/docs/zh/guide/architecture.md`](./apps/docs/docs/zh/guide/architecture.md)
- 配置文件协议（v6）：[`apps/docs/docs/en/guide/configuration-format.md`](./apps/docs/docs/en/guide/configuration-format.md) · [`apps/docs/docs/zh/guide/configuration-format.md`](./apps/docs/docs/zh/guide/configuration-format.md)
