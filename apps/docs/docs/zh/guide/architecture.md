# 双通道架构设计

ReqFreedom 将能力清晰拆分到两条独立执行通道：浏览器原生网络层负责高性能全帧拦截与改写，页面上下文补丁负责请求体读取、响应流 Mock 与 DOM 注入。

## 仓库结构

```text
req-freedom/
├── apps/
│   ├── extension/                     # 浏览器插件（WXT + React 19，MV3）
│   │   ├── entrypoints/
│   │   │   ├── background/            # 同步规则到 declarativeNetRequest、汇总命中日志
│   │   │   ├── bridge.content/        # ISOLATED world，读 storage 并仅推送 PagePatchRule[]
│   │   │   ├── interceptor.content/   # MAIN world，fetch/XHR/EventSource 补丁与脚本注入
│   │   │   ├── popup/                 # 快速启停与本页命中概览薄入口
│   │   │   └── options/               # 规则管理与请求命中日志薄入口
│   │   ├── runtime/                   # 扩展运行时（dnr / interceptor / background）
│   │   ├── lib/                       # 跨入口基础设施（storage、历史、i18n、主题、clients、hooks）
│   │   ├── features/                  # 按业务域拆分的 UI 模块（rules / rule-editor / rule-import / request-log / dashboard / sse-debug）
│   │   └── components/                # 无业务 UI 原语（ui/）与共享业务组件（shared/）
│   └── docs/                          # 双语文档站（Rspress）
├── fixtures/
│   └── request-lab/                   # 本地端到端验证服务与测试页
└── packages/
    ├── shared/                        # 跨包协议、枚举、常量与共享类型
    └── core/                          # 平台无关的规则引擎、执行计划、配置校验、迁移与 SSE 编解码
```

## 双通道拦截流程

```text
                     ┌──────────────────────────────┐
                     │   storage.local（规则存储）   │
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
    updateSessionRules   ▼         │ fetch / XHR / SSE    │
              ┌────────────────┐   │ + JS / CSS 注入      │
              │ declarativeNet │   └──────────┬───────────┘
              │ Request (DNR)  │              │
              └──────┬─────────┘              ▼
                     │        返回值 Mock、网络限速、请求改写、脚本注入
                     ▼
     拦截、重定向 / URL 变换、放行、协议升级、Header 改写
```

### 网络层（Chrome DNR）

- 与 `chrome.declarativeNetRequest.Rule` 保持 **1:1 映射**（1 条规则 = 1 个原生动作），覆盖全部 6 种原生动作（`block`、`redirect`、`allow`、`upgradeScheme`、`modifyHeaders`、`allowAllRequests`）与全部 20 个原生条件字段。
- 在浏览器网络层原生执行，覆盖全部资源类型与所有 frame（含 iframe），零页面脚本开销。
- 配置了 `tabIds` 或非空 `excludedTabIds` 的规则自动走 `updateSessionRules`，其余规则通过 `updateDynamicRules` 跨重启持久保存。
- 最低要求 Chrome 123（`minimum_chrome_version: "123"`）。高版本字段（如 Chrome 128+ `responseHeaders`、Chrome 145+ `topDomains`）不会被静默剔除；若当前浏览器不支持某条规则，同步器会逐条隔离报错规则并在界面标注，其余规则照常生效。

### 页面补丁层（MAIN World）

- `bridge.content`（ISOLATED world）在 `document_start` 建立私有 `MessageChannel`，仅向 `interceptor.content`（MAIN world）推送 `PagePatchRule[]`，不向页面暴露 DNR 规则。
- 按 `target` 严格区分请求补丁（`"request"`：`modify-request`、`mock-response`、`delay`）与文档注入（`"document"`：`insert-script`）。
- 代理页面 `fetch`、`XMLHttpRequest` 与原生 `EventSource`（用于 SSE Mock），未命中规则时无缝回落原生实现。
- `fetch` 支持请求前延迟、上行带宽与基于 `ReadableStream` 的精确下行带宽限速；XHR 支持请求前延迟与上行带宽限速。

## 命中统计与诊断

命中统计的唯一数据源是**命中日志**（`RuleHit`：规则 ID、动作类型、请求 URL、方法、时间、执行结果），图标徽标、popup 标记与请求日志均由它派生：

- **徽标只表达状态**：全局停用时显示 `OFF`，全局启用且当前标签页至少有一条 `applied` 命中时点亮小圆点；完整明细与次数见[请求命中日志](./features/request-log.md)。
- **DNR 命中观测**：通过只读 `chrome.webRequest` 结合 `packages/core` 的 `matchDnrCondition` 对**实际注册成功**的规则进行预测；子资源监听仅在存在启用 DNR 规则时挂载，`webRequest.onHeadersReceived` 仅在存在响应头条件规则时按需挂载。
- **页面补丁逐条自报**：执行计划（`packages/core/src/page-plan.ts`）显式产出判别结果：
  - `applied`：动作实际执行。
  - `skipped`：规则匹配上但因浏览器限制（不透明响应 `opaque-response` 或同步 XHR `sync-xhr`）刻意 fail-open 原样放行，在界面清晰标出原因且不误点亮徽标。
- **内存权威 + 防抖会话镜像**：后台 Service Worker 在内存中维护每个标签页最近 1000 条记录（全局最多 30 个活跃标签页，超限时整份淘汰最久未活跃标签页），并通过防抖镜像同步到 `storage.session`，驱动打开的管理页与 popup 自动刷新而无需轮询。
- **顶层导航重置**：在 `main_frame` 顶层请求时原子重置（同一 `requestId` 的重定向跳不重置），Hash 与 SPA 路由切换保留当前页记录。

## 已知限制

- **页面补丁通道只作用于顶层文档**：内容脚本未开启 `all_frames`，iframe（同域或跨域）内页面 JS 发起的 `fetch` / `XHR` 不经过页面补丁通道（Mock、限速、请求改写、脚本注入在子框架内不生效）。**DNR 通道不受此限**，在网络层覆盖所有 frame。
- **DNR 规则默认不包含 `main_frame`**：同时省略 `resourceTypes` 与 `excludedResourceTypes` 时，Chrome 仅匹配其余 14 种资源类型；需命中页面导航请显式包含 `main_frame` 或设置 `"excludedResourceTypes": []`。
- **DNR 非标签页请求（`tabId = -1`）暂不写入命中日志**：`tabIds: [-1]` 可在网络层正常作用于 Service Worker / 后台请求，但命中日志当前仅归档 `tabId >= 0` 的标签页。
- **页面加载极早期的请求**：在 `document_start` 首次 `MessagePort` 规则同步完成前发出的极早期请求可能跳过页面补丁拦截。
- **同步 XHR（`open(..., false)`）一律 fail-open 放行**：页面补丁全链路为异步处理，强行拦截会破坏同步调用；命中时会在控制台输出一次提示，并在日志中记为「未应用（`sync-xhr`）」。DNR 规则不受影响。
- **SSE Mock 不作用于 XHR**：XHR 无法把 `responseText` 替换为增量 `ReadableStream`，因此 XHR 请求会忽略 SSE Mock（同规则中的限速等其他动作照常生效）。消费 SSE 流请使用 `fetch` 或 `EventSource`。
