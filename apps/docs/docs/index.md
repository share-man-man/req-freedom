---
pageType: home

hero:
  name: ReqFreedom
  text: 浏览器请求调试插件
  tagline: 网络层（DNR 原生 1:1）与页面补丁双通道协同：拦截、重定向与 URL 变换、放行、协议升级、Header 改写、返回值 Mock、限速、请求改写与脚本注入
  actions:
    - theme: brand
      text: 快速开始
      link: /guide/getting-started
    - theme: alt
      text: 架构设计
      link: /guide/architecture

features:
  - title: 请求拦截
    details: 按 URL 匹配规则直接阻断请求，快速验证降级与兜底逻辑。
    icon: 🚫
  - title: 重定向与 URL 变换
    details: 把线上接口重定向到本地或测试环境，支持正则捕获组替换、协议升级与 URL 各分段变换。
    icon: 🔀
  - title: 参数注入（QueryTransform）
    details: 通过 DNR 原生 URLTransform 向命中请求的 URL 自动追加、覆盖或删除查询参数。
    icon: 💉
  - title: Header 改写
    details: 对请求头 / 响应头进行设置、追加、移除，轻松处理鉴权与 CORS 调试。
    icon: 📝
  - title: 返回值 Mock
    details: 拦截请求并返回静态或 JavaScript 动态生成的响应体，前端开发不再等后端。
    icon: 🎭
  - title: 延迟模拟
    details: 为命中请求注入人为延迟，验证 loading 态与超时处理。
    icon: ⏱️
  - title: 脚本注入
    details: 按页面 URL 注入自定义 JS / CSS，临时改样式、打日志、注入调试工具。
    icon: 🧩
  - title: 改请求体
    details: 在请求发出前静态替换、JSON 深合并或 JavaScript 动态生成请求体，联调时微调接口参数与 GraphQL variables。
    icon: 🩹
---
