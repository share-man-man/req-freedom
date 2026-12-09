# 架构设计

## 仓库结构

```text
req-freedom/
├── apps/
│   ├── extension/          # 浏览器插件（WXT + React，MV3）
│   │   ├── entrypoints/
│   │   │   ├── background/              # 同步规则到 declarativeNetRequest、汇总命中日志
│   │   │   ├── bridge.content/          # ISOLATED world，读 storage 并仅推送页面补丁规则
│   │   │   ├── interceptor.content/     # MAIN world，fetch/XHR 补丁（Mock、网络限速、改请求体）
│   │   │   ├── popup/                   # 快速启停薄入口
│   │   │   └── options/                 # 规则管理薄入口
│   │   ├── runtime/                     # 扩展运行时（dnr / interceptor / background）
│   │   ├── lib/                         # 跨入口基础设施（storage、历史、i18n、主题、clients、hooks 等）
│   │   ├── features/                    # 按业务域拆分的 UI 模块（rules / rule-editor / rule-import / request-log / dashboard / sse-debug）
│   │   └── components/                  # 无业务 UI 原语（ui/）与共享业务组件（shared/）
│   └── docs/               # 文档站（Rspress）
└── packages/
    ├── shared/             # 跨包协议、枚举、常量与共享类型
    └── core/               # 平台无关的规则引擎、执行计划、配置校验、导入与 SSE 编解码
```

## 双通道拦截架构

不同能力由两条链路分别承载：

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
    updateDynamicRules /│          │ interceptor.content  │ (MAIN)
    updateSessionRules  ▼          │ fetch / XHR 补丁      │
              ┌────────────────┐   │ + 脚本 / 样式注入     │
              │ declarativeNet │   └──────────┬───────────┘
              │ Request (DNR)  │              │
              └──────┬─────────┘              ▼
                     │        返回值 Mock、网络限速、脚本注入、请求改写
                     ▼
        拦截、重定向/URL 变换、放行、协议升级、Header 改写
```

- **DNR 通道**：与 `chrome.declarativeNetRequest.Rule` 保持 **1:1 映射**（1 条规则 = 1 个原生动作），在网络层由浏览器原生执行，覆盖 `block`、`redirect`（`url` / `extensionPath` / `regexSubstitution` / `transform`）、`allow`、`upgradeScheme`、`modifyHeaders`、`allowAllRequests` 与全部 20 个原生条件字段，性能好、覆盖所有请求与所有 frame。含 `tabIds` / 非空 `excludedTabIds` 的规则自动走 `updateSessionRules`，其余走可跨重启保留的 `updateDynamicRules`；扩展最低版本要求为 Chrome 123（`minimum_chrome_version: "123"`），高版本字段（如 Chrome 128+ `responseHeaders`、Chrome 145+ `topDomains`）不会被静默剔除，而是由逐条注册隔离报错规则。
- **页面补丁通道**：`bridge.content` 仅向 MAIN world 下发 `PagePatchRule[]`（不暴露 DNR 规则）。在页面内区分请求侧（请求改写：自定义请求头与请求体）与返回侧（返回 Mock：状态码、自定义响应头与响应体，支持静态 / 动态 / 基于真实响应 / SSE），并可组合网络限速；通过 MAIN world 内容脚本改写 `fetch` 与 `XMLHttpRequest` 实现，仅作用于页面脚本发起的请求；SSE Mock 额外代理原生 `EventSource`，并以 `ReadableStream` 支持 fetch 流式消费，未命中时回落原生实现；`fetch` 的响应流可按下行带宽精确交付，XHR 则仅能模拟请求前的延迟和上行带宽；脚本注入亦复用该通道，按页面 URL 命中后注入自定义 JS / CSS
  - 只注入顶层文档，子框架内的请求不经过该通道；同步 XHR 也不在作用范围内，二者均见下方[已知限制](#已知限制)

## 命中统计

统计的唯一原始数据是**命中日志**（`RuleHit`：规则 ID、动作类型、请求 URL、方法、时间、执行结果）。界面上的各种投影都由它派生，不单独维护计数器。

- **图标徽标只表达状态**，不表达数量：全局停用时显示 `OFF`；全局启用时，当前标签页有任意规则生效则点亮一个小圆点。popup 展示按规则去重后的命中规则数，逐规则以图标标记而非数字角标——次数信息仍完整保留在命中日志里，留给后续的请求日志视图。
- **DNR 通道的命中来自观测式 `chrome.webRequest`**。`onRuleMatchedDebug` 仅未打包扩展可用，`getMatchedRules` 只有 pull 且受 20 次 / 10 分钟配额与 5 分钟保留窗口限制，都无法驱动实时状态。观测到请求后由 `packages/core` 的 `matchDnrCondition` 按原生 DNR 语义判定命中（页面补丁通道继续使用 `matchUrl` / `findMatchedRules`，两者不再混用）。
  - 这是**预测**而非事实：网络层真正执行的是提交给 Chrome 的 DNR 规则。`matchDnrCondition` 覆盖 `urlFilter` / `regexFilter`、域名、资源类型（含省略时默认排除 `main_frame` 与 `excludedResourceTypes: []` 全匹配）、请求方法、`tabIds` 与响应头条件。
  - 响应头条件（`responseHeaders` / `excludedResponseHeaders`）需在响应阶段评估：后台仅在存在已注册的响应头条件 DNR 规则时，**按需注册** `webRequest.onHeadersReceived` 监听，避免无谓唤醒 Service Worker。
  - 预测以**实际注册成功的规则**为准，而非规则配置是否开启。DNR 规则由浏览器校验，非法或当前 Chrome 版本不支持的规则会被拒绝且不会执行；注册结果由提交阶段逐条回填进快照，同时写入 `storage.session` 供 options 与 popup 标出「未被浏览器接受」的规则。
  - 子资源监听按需注册：不存在启用的 DNR 通道规则时注销，避免无谓唤醒 Service Worker。顶层文档监听常驻，否则没有规则时导航重置会一并失效。
  - 当前命中日志按标签页（`tabId >= 0`）归档，非标签页请求（`tabId = -1`，如 Service Worker 后台请求）可由 DNR `tabIds: [-1]` 正常生效，但暂不写入命中日志。
- **页面补丁通道逐条自报**。执行计划（`packages/core/src/page-plan.ts`）在决定动作的同时产出命中记录，不做事后推导。
  - 命中记录带**执行结果**：`applied` 表示动作真的发生了，`skipped` 表示规则匹配上、但浏览器限制导致本次请求无法应用（不透明响应读不到响应体、同步 XHR 容不下异步处理），此时一律 fail-open 原样放行。两者用判别联合表达，跳过必带原因。
  - 因此 Mock 的命中不随计划一起上报：短路 Mock 必定应用，而「基于真实响应」的 Mock 要等真实响应回来才知道能否读取。限速与改请求体则在计划成立时即可上报。
  - `skipped` 不计入命中；popup 用单独的状态位标出，让「规则匹配了却没生效」有处可看，而不是只在页面控制台留一行 warn。徽标同样不因它点亮——徽标的判据是「日志里有已执行的命中」，而不是「日志非空」，否则会出现徽标说有规则生效、popup 说什么都没生效的矛盾。
- **状态以内存为权威**，`storage.session` 只作防抖镜像。命中是逐请求写入的，若以 storage 为权威，每条命中都要全量序列化整个数组。
  - 镜像顺带承担 popup 的实时刷新：popup 首次读取走消息（取权威值、无等待），随后订阅镜像变化。这样既不轮询、也不必为刷新界面额外唤醒 Service Worker，代价是最多滞后一个防抖窗口。
  - 冷启动恢复时与存活标签页对账：`tabs.onRemoved` 若因崩溃或扩展更新的事件真空期而丢失，镜像里会留下等不到回收的孤儿日志；查询失败时全量恢复，不做回收。
  - 全局预算按标签页数量设：单标签页 1000 条的上限约束不了标签页数量，而 `storage.session` 配额是全局的。超出上限时**整份**丢弃最久未更新的标签页，而不是跨标签页削减条数——后者会让某个标签页的数字变成静默的半截。活跃度由日志中最后一条命中的时间还原，镜像无需额外字段。
- **重置点是顶层 `main_frame` 请求**（`webRequest.onBeforeRequest`）。重置与该请求自身的命中来自同一事件，天然有序，因此不需要统计窗口时间戳或 Document token。
  - 顶层文档请求由常驻监听**独占**处理：重置与记录是同一个回调里的两条相邻语句，子资源监听显式跳过 `main_frame`。拆成两个监听器时「重置先于记录」只能依赖派发顺序，而 webRequest 并未承诺同一扩展内多个观测监听器的先后。
  - 重定向跳按 `requestId` 与新导航区分：主文档被重定向时会以同一 `requestId` 再次触发 `onBeforeRequest`，此时不重置，否则这次导航自己的重定向命中会被抹掉。
- MAIN world 与 ISOLATED world 在 `document_start` 建立一次 `MessageChannel`，命中记录只通过私有端口传递；bridge 仍按当前生效规则 ID 校验上报内容。记录时间由接收方盖章，不采信上报值——它参与标签页淘汰的活跃度排序，页面报一个远期时间就能把自己的日志钉住、把别的标签页挤出预算。

## 已知限制

- **页面补丁通道只作用于顶层文档**。两个内容脚本都未开启 `all_frames`，因此 iframe（同域与跨域皆然）内部由页面 JS 发起的 fetch / XHR 不经过该通道：Mock、网络限速、改请求体、脚本注入在子框架内一律不生效。命中统计随之也不包含它们——页面补丁的命中是执行的产物，没有执行就没有可记的命中，这里显示为零是如实反映，而非漏记。
  - 与「iframe 的文档请求本身拦不到」是两回事：后者说的是请求由浏览器而非页面 JS 发起（`document` / `img` / `iframe` 一类），前者说的是文档层级。
  - **DNR 通道不受此限**：它在网络层生效，覆盖所有 frame。因此需要覆盖 iframe 且动作属于拦截 / 重定向 / URL 变换 / 放行 / 协议升级 / Header 改写时，选 DNR 通道即可。
- **DNR 规则默认不包含 `main_frame`**：若同时省略 `resourceTypes` 与 `excludedResourceTypes`，Chrome 仅匹配其余 14 种资源类型；需命中页面导航时请显式包含 `main_frame` 或设置 `excludedResourceTypes: []`。
- **DNR 非标签页请求（`tabId = -1`）暂不记入命中日志**：`tabIds: [-1]` 可正常作用于 Service Worker / 后台请求，但请求日志目前仅归档 `tabId >= 0` 的标签页。
- 页面加载极早期（规则尚未通过 MessagePort 送达时）发起的请求不会被 Mock / 延迟
- **同步 XHR（`open(..., false)`）一律原样放行，页面补丁规则不生效**。该通道的处理全是异步的——读请求体、执行动态函数、发影子请求都要等微任务或事件；而同步 XHR 要求 `send` 返回时响应已就绪，插进去只会让页面读到空响应。这里刻意选择 fail-open：宁可规则不生效，也不破坏页面。命中过页面补丁规则时会在页面控制台提示一次，并在 popup 中把该规则标为「匹配上但未应用」，便于排查「为什么规则没生效」。DNR 通道的规则不受影响，仍在网络层照常执行
- **SSE Mock 不作用于 XHR**。XHR 的渐进式 `responseText` 不能替换为自定义 `ReadableStream`，因此 SSE 动作会被忽略；同一规则内的限速等其他可执行动作仍照常处理。SSE 请通过 `fetch` 或原生 `EventSource` 消费。
