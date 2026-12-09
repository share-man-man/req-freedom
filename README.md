# ReqFreedom

> 浏览器请求调试插件 —— 网络层（Chrome DNR 原生 1:1）与页面补丁双通道协同：拦截、重定向 / URL 变换、放行、协议升级、Header 改写、返回值 Mock、网络限速、请求改写、脚本注入，一站式全链路能力。

📖 [在线文档](https://share-man-man.github.io/req-freedom/) · 🚀 [快速开始](https://share-man-man.github.io/req-freedom/guide/getting-started) · 🏗️ [架构设计](https://share-man-man.github.io/req-freedom/guide/architecture)

规则严格按**执行通道**分离配置（`schemaVersion: 6`，向下兼容导入 v2–v5）：**网络层（DNR）**通过 `dnr` 1:1 映射 `chrome.declarativeNetRequest.Rule`（1 条规则 = 1 个原生动作，覆盖全部 6 种动作与 20 个条件字段）；**页面补丁**通过 `pagePatch` 按 `target`（`request` / `document`）严格判别并去除跨变体冗余字段。规则按分组管理，支持导入导出、模板库、cURL / HAR 导入与命中日志排查。

## 功能

| 能力                                                                                       | 通道     | 说明                                                                        |
| ------------------------------------------------------------------------------------------ | -------- | --------------------------------------------------------------------------- |
| [请求拦截 / 放行](https://share-man-man.github.io/req-freedom/guide/features/block)        | DNR      | 原生 `block`、`allow` 与 `allowAllRequests`（文档子树放行），配合 `priority` 与 20 个原生条件精确控制 |
| [重定向 / 协议升级](https://share-man-man.github.io/req-freedom/guide/features/redirect)   | DNR      | 原生 `redirect`（`url` / `regexSubstitution` / `transform` / `extensionPath`）与 `upgradeScheme` 强制 HTTPS |
| [查询参数变换](https://share-man-man.github.io/req-freedom/guide/features/inject-params)   | DNR      | 通过 `redirect.transform.queryTransform` 追加、覆盖或删除查询参数            |
| [Header 改写](https://share-man-man.github.io/req-freedom/guide/features/modify-headers)   | DNR      | 原生 `modifyHeaders` 对请求头 / 响应头设置、追加、移除，处理鉴权与 CORS 调试 |
| [返回 Mock](https://share-man-man.github.io/req-freedom/guide/features/mock) | 页面补丁 | 自定义状态码、响应头与响应体（静态 / JS 动态 / 基于真实响应 / SSE 事件流） |
| [请求改写](https://share-man-man.github.io/req-freedom/guide/features/modify-request-body) | 页面补丁 | 请求发出前改写请求头（覆盖 / 追加 / 移除）与请求体（静态替换 / JSON 深合并 / 动态生成） |
| [网络限速](https://share-man-man.github.io/req-freedom/guide/features/delay) | 页面补丁 | 注入人为延迟与上下行带宽限制，验证 loading 态与超时处理 |
| [脚本注入](https://share-man-man.github.io/req-freedom/guide/features/insert-script) | 页面补丁 | 按页面 URL 注入自定义 JS / CSS，可选 `document_start` / `document_end` 时机 |

配套能力：

- [作用域过滤与标签页限定](https://share-man-man.github.io/req-freedom/guide/features/scope-filter)：页面补丁支持标签页 / 窗口 / 标签组 `scope`；DNR 支持原生 `tabIds` / `excludedTabIds`（含 `-1` 非标签页请求，自动注册为 session 规则）
- [请求体匹配](https://share-man-man.github.io/req-freedom/guide/features/request-body-match)：按请求体子串、正则或 GraphQL `operationName` 收敛命中范围（页面补丁）
- [动态变量](https://share-man-man.github.io/req-freedom/guide/features/dynamic-variables)：页面补丁取值字段支持逐请求实时求值的 `{{uuid}}`、`{{timestamp}}`、`{{randomInt(1,100)}}` 等占位符
- [请求日志](https://share-man-man.github.io/req-freedom/guide/features/request-log)：逐条查看时间、方法、URL、命中规则与执行结果
- [模板库](https://share-man-man.github.io/req-freedom/guide/features/template-library)：解除 CORS、禁用缓存、强制 HTTPS（`upgradeScheme`）、移动端 UA 等一键预设
- [cURL / HAR 导入](https://share-man-man.github.io/req-freedom/guide/features/curl-har-import) 与[配置导入导出](https://share-man-man.github.io/req-freedom/guide/import-export)（cURL 可选目标通道）
- 界面支持 10 种语言与明暗主题

## 让 AI 生成配置

```text
请先阅读 ReqFreedom 配置文件协议，并按协议生成可直接导入的完整 JSON 配置：
https://github.com/share-man-man/req-freedom/raw/refs/heads/main/apps/docs/docs/guide/configuration-format.md
```

## 安装

从源码构建后以未打包扩展加载：

```bash
mise exec -- pnpm install
mise exec -- pnpm build
```

在 `chrome://extensions` 开启开发者模式，「加载已解压的扩展程序」并选择 `apps/extension/.output/chrome-mv3/`。

## 开发

环境要求：Node.js >= 22（版本由 `mise.toml` 锁定）、pnpm 9。

```bash
# 插件开发模式（自动打开带插件的 Chrome）
mise exec -- pnpm dev

# 文档站开发模式
mise exec -- pnpm dev:docs

# 类型检查 / 构建 / 单测 / 依赖检查
mise exec -- pnpm typecheck
mise exec -- pnpm build
mise exec -- pnpm test
mise exec -- pnpm knip
```

## 仓库结构

```text
req-freedom/
├── apps/
│   ├── extension/                       # 浏览器插件（WXT + React 19，MV3）
│   │   ├── entrypoints/
│   │   │   ├── background/              # 同步规则到 declarativeNetRequest、汇总命中日志
│   │   │   ├── bridge.content/          # ISOLATED world，读 storage 并仅推送页面补丁规则
│   │   │   ├── interceptor.content/     # MAIN world，fetch / XHR 补丁与脚本注入
│   │   │   ├── popup/                   # 快速启停与本页命中概览薄入口
│   │   │   └── options/                 # 规则管理与请求日志薄入口
│   │   ├── runtime/                     # 扩展运行时（dnr / interceptor / background）
│   │   ├── lib/                         # 跨入口基础设施（storage、历史、i18n、主题、clients、hooks 等）
│   │   ├── features/                    # 按业务域拆分的 UI 模块
│   │   └── components/                  # 无业务 UI 原语（ui/）与共享业务组件（shared/）
│   └── docs/                            # 文档站（Rspress）
└── packages/
    ├── shared/                          # 跨包协议、枚举、常量与共享类型
    └── core/                            # 平台无关的规则引擎、执行计划、配置校验、导入与 SSE 编解码
```

技术栈：WXT（MV3）+ React 19 + TypeScript + Tailwind v4，文档站 Rspress，pnpm workspace monorepo。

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
   updateDynamicRules / │         │ interceptor.content  │ (MAIN)
   updateSessionRules   ▼         │ fetch / XHR 补丁      │
              ┌────────────────┐   │ + 脚本 / 样式注入      │
              │ declarativeNet │   └──────────┬───────────┘
              │ Request (DNR)  │              │
              └──────┬─────────┘              ▼
                     │        返回值 Mock、网络限速、脚本注入、请求改写
                     ▼
     拦截、重定向/URL 变换、放行、协议升级、Header 改写
```

- **DNR 通道**：1:1 映射 Chrome DNR 规则，在网络层由浏览器原生执行，覆盖所有请求与所有 frame（含 `tabIds` / `excludedTabIds` 走 session 规则，其余走 dynamic 规则；最低要求 Chrome 123）
- **页面补丁通道**：`bridge.content` 仅向 MAIN world 推送 `PagePatchRule[]`，承载 DNR 无法表达的能力，通过改写页面 `fetch` 与 `XMLHttpRequest` 实现

两条通道在 `packages/core` 中分别使用独立匹配器：DNR 观测器使用原生语义的 `matchDnrCondition`（含按需挂接的 `webRequest.onHeadersReceived`），页面补丁使用 `matchUrl` / `findMatchedRules`。

### 已知限制

- 页面补丁通道**只作用于顶层文档**，iframe 内由页面 JS 发起的请求不经过该通道；需要覆盖子框架时改用 DNR 通道
- 同步 XHR、不透明响应（no-cors）无法承载页面补丁处理，一律 fail-open 原样放行，并在命中日志中标为「匹配上但未应用」
- 页面加载极早期（规则尚未通过 MessagePort 送达时）发起的请求不会被处理
- SSE Mock 不作用于 XHR，请通过 `fetch` 或原生 `EventSource` 消费

完整说明见文档的[已知限制](https://share-man-man.github.io/req-freedom/guide/architecture#已知限制)章节。

## 隐私

插件不收集、不上传任何数据，所有规则与命中日志仅存于本地浏览器存储。详见[隐私政策](https://share-man-man.github.io/req-freedom/privacy)。

## License

[MIT](./LICENSE)
