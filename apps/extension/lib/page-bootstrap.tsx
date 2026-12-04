import React, { type ComponentType } from 'react';
import ReactDOM from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { browser } from 'wxt/browser';
import { LOG_PREFIX } from '@req-freedom/shared';
import { initI18nFromStoredLocale } from './i18n';
import { loadPopupPreferences } from './popup-bootstrap';
import { initThemeFromStoredValue } from './theme';

/** i18next 尚未可用时由浏览器 manifest 国际化提供的启动文案键。 */
export const BOOTSTRAP_MESSAGE_KEY = {
  loading: 'popupLoading',
  startupFailed: 'popupStartupFailed',
  retry: 'popupRetry',
} as const;

/** 扩展页面启动引导配置。 */
interface BootstrapExtensionPageOptions {
  /** 入口名称（如 `popup` / `options`），用于错误日志定位。 */
  entryName: string;
  /** 入口根组件。 */
  App: ComponentType;
  /** 根元素就绪后、异步读取偏好前的可选同步初始化钩子（如设置静态骨架的 aria-label）。 */
  beforeStart?: (rootElement: HTMLElement) => void;
}

/**
 * 统一启动扩展页面（popup / options）：一次批量读取语言与主题偏好、初始化 i18n 与主题，
 * 并在无法恢复的启动异常时展示基于 manifest 多语言的重试错误页。
 * @param options 入口名称、根组件与可选前置钩子
 */
export function bootstrapExtensionPage({
  entryName,
  App,
  beforeStart,
}: BootstrapExtensionPageOptions): void {
  /** 页面挂载容器。 */
  const rootElement = document.getElementById('root');
  if (!rootElement) {
    throw new Error(`${entryName} root element is missing`);
  }
  /** 复用的 React Root，便于在骨架、正式应用与错误页之间无缝切换。 */
  const root = ReactDOM.createRoot(rootElement);
  beforeStart?.(rootElement);

  /**
   * 渲染无法通过默认偏好恢复的启动错误界面。
   * @param error 启动失败原因
   */
  const renderStartupError = (error: unknown): void => {
    console.error(`${LOG_PREFIX} Failed to start ${entryName}:`, error);
    root.render(
      <React.StrictMode>
        <div className="flex min-h-24 flex-col items-center justify-center gap-2 px-4 text-center">
          <p className="text-sm font-medium">
            {browser.i18n.getMessage(BOOTSTRAP_MESSAGE_KEY.startupFailed)}
          </p>
          <button
            type="button"
            className="rounded-md border border-border px-3 py-1 text-xs hover:bg-muted"
            onClick={() => window.location.reload()}
          >
            {browser.i18n.getMessage(BOOTSTRAP_MESSAGE_KEY.retry)}
          </button>
        </div>
      </React.StrictMode>,
    );
  };

  /**
   * 批量读取界面偏好并挂载入口应用。
   */
  const start = async (): Promise<void> => {
    /** 一次批量读取到的语言与主题偏好。 */
    const preferences = await loadPopupPreferences();
    if (preferences.error !== undefined) {
      console.error(
        `${LOG_PREFIX} Failed to load ${entryName} preferences; using defaults:`,
        preferences.error,
      );
    }
    initThemeFromStoredValue(preferences.theme);
    /** 初始化完成的 i18next 实例。 */
    const i18n = await initI18nFromStoredLocale(preferences.locale);
    root.render(
      <React.StrictMode>
        <I18nextProvider i18n={i18n}>
          <App />
        </I18nextProvider>
      </React.StrictMode>,
    );
  };

  void start().catch(renderStartupError);
}
