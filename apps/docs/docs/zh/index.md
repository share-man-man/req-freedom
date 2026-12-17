---
pageType: home

hero:
  name: ReqFreedom
  text: 双通道请求调试插件
  tagline: 网络层（Chrome DNR 原生 1:1）与页面补丁协同：拦截、重定向与 URL 变换、改头、Mock、限速、请求改写与脚本注入，一站式本地调试工作台。
  image:
    src: /logo.svg
    alt: ReqFreedom logo
  actions:
    - theme: brand
      text: 快速开始
      link: /guide/getting-started
    - theme: alt
      text: 功能详解
      link: /guide/features/block
    - theme: alt
      text: 双通道架构
      link: /guide/architecture

features:
  - title: Chrome DNR 原生 1:1
    details: 直接映射 chrome.declarativeNetRequest.Rule，覆盖全部 6 种原生动作与 20 个条件字段；内置 RE2 正则预检、匹配测试器与宽屏分栏 JSON 预览。
    icon: ⚡
  - title: 静态 / 动态 / SSE 返回 Mock
    details: 无需等待后端接口即可自定义状态码、响应头与响应体；支持基于真实响应局部改写，以及自动 / 手动单步 SSE 事件流调试。
    icon: 🎭
  - title: 请求改写与 GraphQL 精确匹配
    details: 发包前改写请求头与请求体（整体替换、JSON 深合并或 JS 动态生成），并支持按子串、正则或 GraphQL operationName 精准命中。
    icon: 🩹
  - title: 弱网限速与脚本 / 样式注入
    details: 内置 Fast 3G、Slow 3G 及自定义延迟与上下行带宽模拟；按页面 URL 在 document_start / document_end 注入 JS 或 CSS。
    icon: ⏱️
  - title: 实时请求命中日志
    details: 逐条追踪哪条规则命中了哪个请求，清晰区分「已生效」与「未应用（fail-open）」原因，点击规则名一键跳回定位并高亮。
    icon: 📋
  - title: 效率工具与本地隐私优先
    details: 内置模板库、cURL / HAR 导入、v6 配置导入导出与撤销重做、10 种界面语言与暗色主题；零埋点、零上传，所有数据仅存本地。
    icon: 🔒
---
