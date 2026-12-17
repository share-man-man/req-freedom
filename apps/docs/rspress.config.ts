import path from 'node:path';
import { defineConfig } from 'rspress/config';

/** GitHub 仓库主页地址。 */
const GITHUB_REPO_URL = 'https://github.com/share-man-man/req-freedom';

/** 英文侧边栏结构（挂载在默认根路径 `/guide/` 下）。 */
const EN_GUIDE_SIDEBAR = [
  {
    text: 'Getting Started',
    collapsible: true,
    collapsed: false,
    items: [
      { text: 'Quick Start', link: '/guide/getting-started' },
      { text: 'Dual-Channel Architecture', link: '/guide/architecture' },
      { text: 'Import & Export', link: '/guide/import-export' },
      { text: 'Configuration Format (v6)', link: '/guide/configuration-format' },
    ],
  },
  {
    text: 'Network Layer (DNR)',
    collapsible: true,
    collapsed: false,
    items: [
      { text: 'Block & Allow', link: '/guide/features/block' },
      { text: 'Redirect & URL Transform', link: '/guide/features/redirect' },
      { text: 'Query Transform', link: '/guide/features/inject-params' },
      { text: 'Modify Headers', link: '/guide/features/modify-headers' },
    ],
  },
  {
    text: 'Page Patch',
    collapsible: true,
    collapsed: false,
    items: [
      { text: 'Response Mock & SSE', link: '/guide/features/mock' },
      { text: 'Modify Request', link: '/guide/features/modify-request-body' },
      { text: 'Network Throttling', link: '/guide/features/delay' },
      { text: 'Script & CSS Injection', link: '/guide/features/insert-script' },
    ],
  },
  {
    text: 'Workflow & Diagnostics',
    collapsible: true,
    collapsed: false,
    items: [
      { text: 'Request Body Match', link: '/guide/features/request-body-match' },
      { text: 'Scope & Tab Filtering', link: '/guide/features/scope-filter' },
      { text: 'Dynamic Variables', link: '/guide/features/dynamic-variables' },
      { text: 'Request Hit Log', link: '/guide/features/request-log' },
      { text: 'Template Library', link: '/guide/features/template-library' },
      { text: 'cURL & HAR Import', link: '/guide/features/curl-har-import' },
      { text: 'Local MCP Bridge & AI Plugin', link: '/guide/features/mcp' },
    ],
  },
];

/** 简体中文侧边栏结构（挂载在 `/zh/guide/` 下，与英文 1:1 对应）。 */
const ZH_GUIDE_SIDEBAR = [
  {
    text: '快速上手',
    collapsible: true,
    collapsed: false,
    items: [
      { text: '快速开始', link: '/zh/guide/getting-started' },
      { text: '双通道架构设计', link: '/zh/guide/architecture' },
      { text: '导入与导出配置', link: '/zh/guide/import-export' },
      { text: '配置文件协议 (v6)', link: '/zh/guide/configuration-format' },
    ],
  },
  {
    text: '网络层（DNR）',
    collapsible: true,
    collapsed: false,
    items: [
      { text: '请求拦截与放行', link: '/zh/guide/features/block' },
      { text: '重定向与 URL 变换', link: '/zh/guide/features/redirect' },
      { text: '查询参数变换', link: '/zh/guide/features/inject-params' },
      { text: 'Header 改写', link: '/zh/guide/features/modify-headers' },
    ],
  },
  {
    text: '页面补丁',
    collapsible: true,
    collapsed: false,
    items: [
      { text: '返回值 Mock 与 SSE 流', link: '/zh/guide/features/mock' },
      { text: '请求改写', link: '/zh/guide/features/modify-request-body' },
      { text: '网络限速模拟', link: '/zh/guide/features/delay' },
      { text: '脚本与样式注入', link: '/zh/guide/features/insert-script' },
    ],
  },
  {
    text: '匹配与效率工具',
    collapsible: true,
    collapsed: false,
    items: [
      { text: '请求体匹配', link: '/zh/guide/features/request-body-match' },
      { text: '作用域与标签页限定', link: '/zh/guide/features/scope-filter' },
      { text: '动态变量', link: '/zh/guide/features/dynamic-variables' },
      { text: '请求命中日志', link: '/zh/guide/features/request-log' },
      { text: '常用规则模板库', link: '/zh/guide/features/template-library' },
      { text: 'cURL 与 HAR 导入', link: '/zh/guide/features/curl-har-import' },
      { text: '本地 MCP 桥接与 AI 插件', link: '/zh/guide/features/mcp' },
    ],
  },
];

/**
 * Rspress 双语文档站配置：
 * - 英文（en）为默认语言，挂载于站点根路径 `/req-freedom/`；
 * - 简体中文（zh）挂载于 `/req-freedom/zh/`，与英文文档 1:1 对应。
 */
export default defineConfig({
  root: 'docs',
  base: '/req-freedom/',
  lang: 'en',
  title: 'ReqFreedom',
  description:
    'Browser request debugging extension combining native Chrome DNR 1:1 rules with Page Patch mocks, request rewrites, throttling, and script injection.',
  logo: '/logo.svg',
  logoText: 'ReqFreedom',
  icon: '/logo.svg',
  themeDir: path.join(__dirname, 'theme'),
  globalStyles: path.join(__dirname, 'styles/index.css'),
  locales: [
    {
      lang: 'en',
      label: 'English',
      title: 'ReqFreedom',
      description:
        'Browser request debugging extension combining native Chrome DNR 1:1 rules with Page Patch mocks, request rewrites, throttling, and script injection.',
    },
    {
      lang: 'zh',
      label: '简体中文',
      title: 'ReqFreedom',
      description:
        '浏览器请求调试插件：网络层（Chrome DNR 原生 1:1）与页面补丁双通道协同，一站式覆盖拦截、重定向、改头、Mock、限速、请求改写与脚本注入。',
    },
  ],
  markdown: {
    checkDeadLinks: true,
    showLineNumbers: true,
  },
  themeConfig: {
    lastUpdated: false,
    localeRedirect: 'never',
    socialLinks: [
      {
        icon: 'github',
        mode: 'link',
        content: GITHUB_REPO_URL,
      },
    ],
    locales: [
      {
        lang: 'en',
        label: 'English',
        outlineTitle: 'On This Page',
        prevPageText: 'Previous',
        nextPageText: 'Next',
        searchPlaceholderText: 'Search docs',
        searchNoResultsText: 'No matching results',
        searchSuggestedQueryText: 'Try searching for',
        nav: [
          { text: 'Guide', link: '/guide/getting-started', activeMatch: '^/guide/(getting-started|architecture|import-export)' },
          { text: 'Features', link: '/guide/features/block', activeMatch: '^/guide/features/' },
          { text: 'Schema v6', link: '/guide/configuration-format', activeMatch: '^/guide/configuration-format' },
          { text: 'Privacy', link: '/privacy', activeMatch: '^/privacy' },
        ],
        sidebar: {
          '/guide/': EN_GUIDE_SIDEBAR,
        },
      },
      {
        lang: 'zh',
        label: '简体中文',
        outlineTitle: '本页内容',
        prevPageText: '上一页',
        nextPageText: '下一页',
        searchPlaceholderText: '搜索文档',
        searchNoResultsText: '未找到匹配结果',
        searchSuggestedQueryText: '尝试搜索',
        nav: [
          { text: '指南', link: '/zh/guide/getting-started', activeMatch: '^/zh/guide/(getting-started|architecture|import-export)' },
          { text: '功能详解', link: '/zh/guide/features/block', activeMatch: '^/zh/guide/features/' },
          { text: '配置协议 v6', link: '/zh/guide/configuration-format', activeMatch: '^/zh/guide/configuration-format' },
          { text: '隐私政策', link: '/zh/privacy', activeMatch: '^/zh/privacy' },
        ],
        sidebar: {
          '/zh/guide/': ZH_GUIDE_SIDEBAR,
        },
      },
    ],
  },
});
