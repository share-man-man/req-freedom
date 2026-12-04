import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import { browser } from 'wxt/browser';
import { STORAGE_KEY_LOCALE } from '@req-freedom/shared';
import de from '@/locales/de.json';
import en from '@/locales/en.json';
import es from '@/locales/es.json';
import fr from '@/locales/fr.json';
import ja from '@/locales/ja.json';
import ko from '@/locales/ko.json';
import ptBR from '@/locales/pt-BR.json';
import ru from '@/locales/ru.json';
import zhCN from '@/locales/zh-CN.json';
import zhTW from '@/locales/zh-TW.json';
import localeMetadata from './locale-metadata.json';
import { watchStorageKey } from './storage';

/** 单条受支持语言的元数据。 */
interface LocaleMetadataEntry {
  /** 应用语言代码（如 `zh-CN`）。 */
  code: SupportedLocale;
  /** 该语言的自称展示名（不随界面语言翻译）。 */
  displayName: string;
  /** Chrome 扩展 `_locales` 下对应的目录名（如 `zh_CN`）。 */
  manifestDir: string;
}

/** 全部受支持语言的 i18next 翻译资源映射。 */
const LOCALE_RESOURCES = {
  'zh-CN': { translation: zhCN },
  en: { translation: en },
  'zh-TW': { translation: zhTW },
  ja: { translation: ja },
  ko: { translation: ko },
  es: { translation: es },
  'pt-BR': { translation: ptBR },
  fr: { translation: fr },
  de: { translation: de },
  ru: { translation: ru },
} as const;

/** 支持的界面语言代码类型。 */
export type SupportedLocale = keyof typeof LOCALE_RESOURCES;

/** 单源化语言元数据列表（顺序即语言菜单展示顺序）。 */
const LOCALE_METADATA = localeMetadata as readonly LocaleMetadataEntry[];

/** 支持的界面语言代码有序列表。 */
export const SUPPORTED_LOCALES: readonly SupportedLocale[] = LOCALE_METADATA.map(
  (entry) => entry.code,
);

/** 各受支持语言的自称展示名映射（由 `locale-metadata.json` 单源派生）。 */
export const LOCALE_DISPLAY_NAMES: Readonly<Record<SupportedLocale, string>> = Object.fromEntries(
  LOCALE_METADATA.map((entry) => [entry.code, entry.displayName]),
) as Record<SupportedLocale, string>;

/** 未持久化语言、也无法匹配浏览器语言时的兜底语言。 */
const FALLBACK_LOCALE: SupportedLocale = 'en';

/**
 * 判断给定值是否为受支持的语言代码。
 * @param value 待判断的值
 * @returns 是否为 SupportedLocale
 */
function isSupportedLocale(value: unknown): value is SupportedLocale {
  return typeof value === 'string' && value in LOCALE_RESOURCES;
}

/**
 * 把浏览器 UI 语言归一化为受支持的语言代码，用于首次安装时的默认值。
 * @returns 归一化后的语言代码
 */
function detectBrowserLocale(): SupportedLocale {
  /** 浏览器上报的 UI 语言（如 zh-CN / zh-TW / en-US）。 */
  const uiLanguage = browser.i18n.getUILanguage().replace('_', '-').toLowerCase();
  if (uiLanguage.startsWith('zh')) {
    return /(?:^|-)(?:tw|hk|mo|hant)(?:-|$)/.test(uiLanguage) ? 'zh-TW' : 'zh-CN';
  }
  if (uiLanguage.startsWith('pt')) return 'pt-BR';
  /** 去掉地区后缀的基础语言代码。 */
  const baseLanguage = uiLanguage.split('-')[0];
  return isSupportedLocale(baseLanguage) ? baseLanguage : FALLBACK_LOCALE;
}

/**
 * 根据已读取的持久化值初始化 i18next。
 *
 * popup 与 options 均先批量读取语言与主题偏好后调用本入口，避免首次渲染前重复等待 storage；
 * 非法或缺省值回退到浏览器 UI 语言。
 * @param storedLocale storage 中读取到的语言原始值
 * @returns 初始化完成的 i18next 实例
 */
export async function initI18nFromStoredLocale(storedLocale: unknown): Promise<typeof i18next> {
  /** 校验后用于初始化的语言。 */
  const initialLocale = isSupportedLocale(storedLocale) ? storedLocale : detectBrowserLocale();
  await i18next.use(initReactI18next).init({
    resources: LOCALE_RESOURCES,
    lng: initialLocale,
    fallbackLng: FALLBACK_LOCALE,
    interpolation: { escapeValue: false },
  });
  // 跨页面同步：options 与 popup 是独立文档，语言切换需靠 storage.onChanged 互相感知
  watchStorageKey('local', STORAGE_KEY_LOCALE, (nextLocale) => {
    if (isSupportedLocale(nextLocale) && nextLocale !== i18next.language) {
      void i18next.changeLanguage(nextLocale);
    }
  });
  return i18next;
}

/**
 * 切换界面语言并持久化到 storage，供 storage.onChanged 同步其他打开中的页面。
 * @param locale 目标语言代码
 */
export async function changeLocale(locale: SupportedLocale): Promise<void> {
  await browser.storage.local.set({ [STORAGE_KEY_LOCALE]: locale });
  await i18next.changeLanguage(locale);
}
