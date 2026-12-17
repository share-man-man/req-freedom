<p align="center">
  <img src="./apps/docs/docs/public/logo.svg" width="76" alt="ReqFreedom logo" />
</p>

<h1 align="center">ReqFreedom</h1>

<p align="center">
  无需外部代理，在浏览器里就能轻松调试、重定向与模拟网页请求。
</p>

<p align="center">
  <a href="./README.md">English</a> | <strong>简体中文</strong>
</p>

<p align="center">
  <a href="https://share-man-man.github.io/req-freedom/zh/"><strong>在线文档站</strong></a> ·
  <a href="https://share-man-man.github.io/req-freedom/zh/guide/getting-started">快速开始</a> ·
  <a href="https://share-man-man.github.io/req-freedom/zh/privacy">隐私政策</a>
</p>

<p align="center">
  <img src="https://github.com/user-attachments/assets/ce1252bf-16c4-47a5-81b0-f1db08312e55" alt="ReqFreedom 功能演示动图" width="100%" />
</p>

## 核心功能

- **拦截、重定向与修改网址**：[屏蔽指定请求](https://share-man-man.github.io/req-freedom/zh/guide/features/block)、[将线上接口转发到本地](https://share-man-man.github.io/req-freedom/zh/guide/features/redirect)、[自动增删网址参数](https://share-man-man.github.io/req-freedom/zh/guide/features/inject-params)，或强制跳转 HTTPS。
- **改写请求头与响应头**：[快速添加、修改或移除头信息](https://share-man-man.github.io/req-freedom/zh/guide/features/modify-headers)，轻松应对跨域调试、身份认证、禁用缓存与移动端切换。
- **模拟接口返回与弱网环境**：[自定义状态码、响应头与返回内容](https://share-man-man.github.io/req-freedom/zh/guide/features/mock)，或在真实返回的基础上局部修改数据；支持 [3G 与自定义弱网限速](https://share-man-man.github.io/req-freedom/zh/guide/features/delay)。
- **改写请求内容与注入代码**：[发包前修改请求数据](https://share-man-man.github.io/req-freedom/zh/guide/features/modify-request-body)，或[按网页地址自动注入自定义样式与脚本](https://share-man-man.github.io/req-freedom/zh/guide/features/insert-script)。
- **随手开关与请求日志**：在弹窗中即时启停规则并查看当前页命中状态；通过[请求命中日志](https://share-man-man.github.io/req-freedom/zh/guide/features/request-log)逐条核对生效与跳过原因，一键跳回对应规则，随时撤销修改。
- **开箱即用，隐私安心**：内置[常用规则模板](https://share-man-man.github.io/req-freedom/zh/guide/features/template-library)、[便捷导入导出](https://share-man-man.github.io/req-freedom/zh/guide/import-export)、[按标签页限定范围](https://share-man-man.github.io/req-freedom/zh/guide/features/scope-filter)、深色模式与 10 种界面语言；无账号、无追踪，所有配置仅保存在本地。

## 界面预览

### 规则管理工作台

按项目分组整理规则，支持搜索筛选、拖拽排序与随时撤销重做。

<p align="center">
  <img src="https://github.com/user-attachments/assets/ae3fee27-e386-49d3-ab4b-c07732efbd26" alt="ReqFreedom 规则管理主页" width="100%" />
</p>

### 重定向与头信息规则

在编辑器内即时测试网址是否命中，轻松配置重定向与请求 / 响应头改写。

<p align="center">
  <img src="https://github.com/user-attachments/assets/bd221ca4-de9c-4daa-95dd-9f2df656b32a" alt="ReqFreedom 头信息规则编辑器" width="100%" />
</p>

### 模拟返回与请求改写

不用等待后端接口变更，自定义返回状态与内容，或针对指定接口模拟弱网加载。

<p align="center">
  <img src="https://github.com/user-attachments/assets/9e0867b9-fdb4-41a2-9b67-bb79cd4e2d1b" alt="ReqFreedom 模拟返回编辑器" width="100%" />
</p>

### 实时请求日志

逐条查看每条规则命中的具体请求，分辨「已生效」与「未应用」原因，点击规则名一键跳回定位。

<p align="center">
  <img src="https://github.com/user-attachments/assets/4b7c234f-aa83-441c-bfa9-8c4efa7d0510" alt="ReqFreedom 请求命中日志" width="100%" />
</p>

### 弹窗快捷控制

在正在调试的页面直接开关任意分组或单条规则，一眼确认哪些规则已在当前页生效。

<p align="center">
  <img src="https://github.com/user-attachments/assets/7516c002-43bf-4f12-9481-00278767094e" alt="ReqFreedom 弹窗快捷控制" width="100%" />
</p>

## 通过 MCP 插件让 AI 实时改配置（Antigravity / Claude Code / Codex）

无需安装 npm 包，复制下方脚本即可直接从 GitHub 一键安装跨端 ReqFreedom MCP 插件（需本机 Node.js >= 22），通过本机回环 WebSocket（`127.0.0.1`）实时增删改规则、查看命中日志与排查 DNR 报错：

**macOS / Linux：**

```bash
curl -fsSL https://raw.githubusercontent.com/share-man-man/req-freedom/main/scripts/install-mcp-plugin.sh | sh
```

**Windows（PowerShell）：**

```powershell
irm https://raw.githubusercontent.com/share-man-man/req-freedom/main/scripts/install-mcp-plugin.ps1 | iex
```

随后打开 **ReqFreedom 规则管理页 -> 顶栏 MCP**，开启本地桥接并粘贴终端打印的配对 Token 即可连通（默认禁止动态 JS 规则，所有修改均支持一键撤销）。详见 [本地 MCP 桥接文档](https://share-man-man.github.io/req-freedom/zh/guide/features/mcp)。

## 让 AI 帮你生成配置

把下面这段提示词发给 AI 助手，即可生成可直接导入 ReqFreedom 的配置文件：

```text
请先阅读 ReqFreedom 的配置格式说明，然后按我的需求生成一份可直接导入的完整 JSON 配置文件：
https://github.com/share-man-man/req-freedom/raw/refs/heads/main/apps/docs/docs/zh/guide/configuration-format.md
```

---

本地构建、仓库结构与工程规范请见 [AGENTS.md](./AGENTS.md) 与 [在线文档站](https://share-man-man.github.io/req-freedom/zh/)。

基于 [MIT 协议](./LICENSE) 开源 · [隐私政策](https://share-man-man.github.io/req-freedom/zh/privacy)。
