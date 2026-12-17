# 快速开始

ReqFreedom 运行在 Chromium 浏览器本地（最低要求 Chrome 123），将浏览器原生网络层（Chrome `declarativeNetRequest`）与页面补丁能力整合到同一套规则工作台中。

![ReqFreedom 规则管理主页](https://github.com/user-attachments/assets/ae3fee27-e386-49d3-ab4b-c07732efbd26)

## 安装与本地启动

环境要求：**Node.js >= 22** 与 **pnpm 9**，推荐使用 [mise](https://mise.jdx.dev/) 自动匹配仓库 `mise.toml` 锁定的版本。

```bash
mise exec -- pnpm install
mise exec -- pnpm dev
```

开发模式会自动打开加载扩展的 Chrome，并启动本地 Request Lab 验证页服务（`http://127.0.0.1:4317`）。

如需构建生产版未打包扩展：

```bash
mise exec -- pnpm build
```

打开 `chrome://extensions`，启用「开发者模式」，点击「加载已解压的扩展程序」并选择 `apps/extension/.output/chrome-mv3/`。

## 创建第一条规则

1. 点击浏览器工具栏的 ReqFreedom 图标，点击「管理规则」（或直接在弹窗中快捷启停已有规则）。
2. 在任意分组内点击「添加规则」，选择「空白规则」「从模板库…」或「从 cURL 创建」。
3. 填写规则名称并选择执行通道：
   - **网络层（DNR）**：用于拦截、放行、重定向 / URL 变换、强制 HTTPS 与请求/响应头改写。
   - **页面补丁**：用于静态 / 动态 / SSE 返回值 Mock、请求改写、弱网限速与 JS / CSS 脚本注入。
   - 编辑期间可随时切换通道，两条通道的草稿在当前弹窗会话中均无损保留。
4. 点击保存，确认全局开关、所属分组与规则本身均已开启，然后在目标页面触发请求。

也可以直接从[常用规则模板库](./features/template-library.md)或 [cURL / HAR 导入](./features/curl-har-import.md)快速起步。

## 配置匹配条件

两条通道分别使用各自原生的匹配模型，语义边界清晰透明：

- **网络层（DNR）**：1:1 对应 Chrome 原生 `declarativeNetRequest.RuleCondition`（`urlFilter` / `regexFilter`、域名、资源类型、小写 HTTP 方法、`tabIds`、响应头条件等），1 条规则对应 1 个原生动作；同时省略 `resourceTypes` 与 `excludedResourceTypes` 时默认排除 `main_frame`。
- **页面补丁**：使用 `matchType`（`contains` / `equals` / `wildcard` / `regex`）与 `pattern`，并支持按 HTTP 方法、[请求体匹配](./features/request-body-match.md)与[标签页 / 窗口 / 标签组作用域](./features/scope-filter.md)收敛范围。

输入时自动实时校验：DNR 检查 ASCII 字符、互斥字段、`remove` 禁填 `value` 与浏览器 RE2 正则预检（`isRegexSupported`）；页面补丁校验完全匹配绝对 URL 与 JS 正则语法。

## 查看规则命中

![ReqFreedom 弹窗快捷控制](https://github.com/user-attachments/assets/7516c002-43bf-4f12-9481-00278767094e)

- 扩展图标亮起小圆点表示当前标签页已有规则生效，`OFF` 表示全局停用。
- 打开扩展弹窗即可快捷启停当前规则，并查看本页哪些规则实际触发过。
- 点击规则管理页顶部的**「命中记录」**卡片，进入完整的[请求命中日志](./features/request-log.md)查看时间、URL、执行结果（已生效 / 未应用）并一键跳回对应规则。

规则未生效时，请先检查各级开关与匹配条件，查看 DNR 注册失败提示或[请求命中日志](./features/request-log.md)，并核对[已知限制](./architecture.md#已知限制)。

## 撤销与重做

每次配置保存均记录在当前浏览器会话历史中，可通过顶栏按钮或快捷键撤回：

- **macOS**：`⌘Z` 撤销，`⌘⇧Z` 重做。
- **Windows / Linux**：`Ctrl+Z` 撤销，`Ctrl+Shift+Z` 或 `Ctrl+Y` 重做。

## 常用工作区命令

```bash
mise exec -- pnpm dev          # 启动插件开发模式与 Request Lab
mise exec -- pnpm dev:docs     # 启动本地文档站
mise exec -- pnpm build        # 全工作区构建
mise exec -- pnpm typecheck    # TypeScript 与 10 语言 i18n 校验
mise exec -- pnpm test         # 单元测试
mise exec -- pnpm knip         # 未使用导出与依赖检查
mise exec -- pnpm demo:record  # 自动录制英文演示 MP4 与 GIF
```
