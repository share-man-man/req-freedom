# cURL 与 HAR 导入

点击规则管理页右上角「更多 → 导入规则」即可打开统一导入弹窗，在 **ReqFreedom**（完整 JSON 配置）、**cURL**（单条规则草稿）与 **HAR**（批量 Mock）之间切换。

## 从 cURL 创建单条规则

切换到 **cURL** 标签页（或在指定分组的「添加规则」下拉中点击「从 cURL 创建」），粘贴从浏览器 DevTools 复制的 cURL 命令并选择目标通道：

- **页面补丁 · 返回值 Mock（默认）**：提取 URL、HTTP 方法与 GraphQL `operationName`（如存在），生成 Mock 草稿。
- **网络层 DNR · 重定向**：按 `urlFilter` 与小写 `requestMethods` 预填原生 DNR 重定向草稿。

点击「继续编辑」会直接进入规则编辑器，可微调分组、条件与动作，也可在保存前自由切换执行通道。

> cURL 仅做静态解析，绝不执行命令；不支持管道、变量展开、配置文件或 `@file` 本地文件读取。

## 从 HAR 批量创建 Mock

切换到 **HAR** 标签页，拖拽 / 选择 `.har` 文件或直接粘贴 HAR JSON，点击「解析 HAR」。插件会自动提取文本类 `fetch` / `XHR` 响应作为静态页面补丁 Mock 候选：

- 自动保留 URL、HTTP 方法、状态码、状态说明、响应头与响应体。
- 自动识别 JSON、HTML、XML、JavaScript、CSS 与纯文本内容类型。
- 自动识别 GraphQL `operationName` 以区分同一端点下的不同操作。
- 相同 URL、方法与 GraphQL 操作的重复项默认取消勾选，避免规则互相覆盖。
- 自动过滤二进制资源、超长响应与非 `fetch` / `XHR` 资源。

展开任意候选行即可通过内嵌编辑器调整名称与完整配置，最终整批原子写入。

## 安全启用策略

为避免导入后立刻接管线上流量：

- 导入到新建分组时，**整个新分组默认停用**。
- 追加到已有分组时，**每条新规则默认单独停用**。

需要导入后立即生效时，勾选「导入后立即启用」即可。

## XHR Mock 兼容

页面补丁的 XHR Mock 完整模拟常用响应接口，包括 `getResponseHeader()`、`getAllResponseHeaders()`、`status` / `statusText`、`responseURL`、文本 / JSON / Blob / ArrayBuffer `responseType` 与 `HEADERS_RECEIVED` / `LOADING` / `DONE` 状态机，同时遵循浏览器规范隐藏 `Set-Cookie` / `Set-Cookie2`。
