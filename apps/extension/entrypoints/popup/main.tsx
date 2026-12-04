import { browser } from 'wxt/browser';
import { BOOTSTRAP_MESSAGE_KEY, bootstrapExtensionPage } from '@/utils/page-bootstrap';
import App from './App';
import './style.css';

bootstrapExtensionPage({
  entryName: 'popup',
  App,
  beforeStart: (rootElement) => {
    /** HTML 阶段的启动状态节点，在应用 i18next 初始化前使用浏览器语言补充无障碍文案。 */
    const loadingStatus = rootElement.querySelector<HTMLElement>('[data-popup-loading]');
    loadingStatus?.setAttribute(
      'aria-label',
      browser.i18n.getMessage(BOOTSTRAP_MESSAGE_KEY.loading),
    );
  },
});
