import { defineConfig } from 'wxt';
import tailwindcss from '@tailwindcss/vite';

// WXT 配置：React 模块 + Tailwind v4 + MV3 manifest
export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  dev: {
    server: {
      // 固定开发服务与产物引用使用同一 IPv4 地址，避免 localhost 被解析到其他 IPv6 服务。
      host: '127.0.0.1',
      origin: '127.0.0.1',
    },
  },
  // Tailwind v4 通过 Vite 插件接入，各 entrypoint 的 CSS 里 @import "tailwindcss" 即可
  vite: () => ({
    plugins: [tailwindcss()],
  }),
  manifest: () => ({
    // 名称/描述走 _locales（浏览器按 UI 语言选取），无法匹配时回退到英文
    default_locale: 'en',
    name: '__MSG_extName__',
    description: '__MSG_extDescription__',
    // 对齐现有 world: 'MAIN'（111+）与 CSS light-dark()（123+）；更高版本 DNR 条件由 commitDnr 逐条隔离报错。
    minimum_chrome_version: '123',
    permissions: [
      'storage',
      'activeTab',
      'declarativeNetRequest',
      'tabGroups',
      // 观测式 webRequest 是唯一可用的 DNR 命中推送信号，且不触发额外的安装警告；
      // webNavigation 会触发「读取您的浏览记录」，改用 main_frame 请求作为重置点后已移除。
      'webRequest',
    ],
    host_permissions: ['<all_urls>'],
  }),
});
