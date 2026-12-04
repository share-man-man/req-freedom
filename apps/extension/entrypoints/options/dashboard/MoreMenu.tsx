import { useState } from 'react';
import {
  Check,
  ChevronLeft,
  Download,
  Info,
  Languages,
  Monitor,
  Moon,
  MoreHorizontal,
  Sun,
  Upload,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { browser } from 'wxt/browser';
import { ThemeMode } from '@req-freedom/shared';
import { Button } from '@/components/ui/button';
import {
  PopoverMenu,
  PopoverMenuItem,
  PopoverMenuSeparator,
} from '@/components/ui/popover-menu';
import {
  changeLocale,
  LOCALE_DISPLAY_NAMES,
  SUPPORTED_LOCALES,
  type SupportedLocale,
} from '@/utils/i18n';
import { getThemeMode, setTheme } from '@/utils/theme';

/** GitHub Pages 上的在线文档站地址，「关于」菜单项指向这里。 */
const DOCS_SITE_URL = 'https://share-man-man.github.io/req-freedom/';

/** 主题模式切换入口的图标。 */
const THEME_MODE_ICON: Record<ThemeMode, typeof Sun> = {
  [ThemeMode.System]: Monitor,
  [ThemeMode.Light]: Sun,
  [ThemeMode.Dark]: Moon,
};

/** 各主题模式对应的本地化文案键。 */
const THEME_MODE_LABEL_KEY: Record<ThemeMode, string> = {
  [ThemeMode.System]: 'dashboard.header.themeSystem',
  [ThemeMode.Light]: 'dashboard.header.themeLight',
  [ThemeMode.Dark]: 'dashboard.header.themeDark',
};

/** MoreMenu 组件属性。 */
interface MoreMenuProps {
  /** 点击导入规则后的回调。 */
  onImport: () => void;
  /** 点击导出规则后的回调。 */
  onExport: () => void;
}

/**
 * 顶栏「更多」菜单：收纳导入 / 导出规则、界面语言与主题切换以及文档链接等低频全局操作。
 *
 * 复用 `PopoverMenu`（Portal + fixed 定位 + 外部点击与 Esc 收起），避免被顶栏自身的裁剪或层叠上下文影响。
 * @param props 导入 / 导出回调
 */
export function MoreMenu({ onImport, onExport }: MoreMenuProps) {
  const { t, i18n } = useTranslation();
  /** 语言二级菜单是否展开。 */
  const [languageOpen, setLanguageOpen] = useState(false);
  /** 主题二级菜单是否展开。 */
  const [themeOpen, setThemeOpen] = useState(false);
  /** 当前已生效的主题偏好。 */
  const [theme, setThemeState] = useState<ThemeMode>(() => getThemeMode());

  /** 当前主题对应的菜单图标。 */
  const ThemeIcon = THEME_MODE_ICON[theme];

  return (
    <PopoverMenu
      contentClassName="w-56 overflow-visible"
      onClose={() => {
        setLanguageOpen(false);
        setThemeOpen(false);
      }}
      trigger={({ open, toggle }) => (
        <Button
          variant="outline"
          size="icon"
          onClick={toggle}
          aria-haspopup="menu"
          aria-expanded={open}
          title={t('dashboard.moreMenu.trigger')}
        >
          <MoreHorizontal />
        </Button>
      )}
    >
      {({ choose }) => (
        <>
          <PopoverMenuItem onClick={() => choose(onImport)}>
            <Upload className="size-4 text-muted-foreground" />
            {t('dashboard.header.import')}
          </PopoverMenuItem>
          <PopoverMenuItem onClick={() => choose(onExport)}>
            <Download className="size-4 text-muted-foreground" />
            {t('dashboard.header.export')}
          </PopoverMenuItem>
          <PopoverMenuSeparator />
          <div className="relative">
            <PopoverMenuItem
              aria-haspopup="menu"
              aria-expanded={languageOpen}
              onClick={() => {
                setLanguageOpen((value) => !value);
                setThemeOpen(false);
              }}
            >
              <Languages className="size-4 text-muted-foreground" />
              <span className="flex-1">{t('dashboard.moreMenu.language')}</span>
              <span className="text-xs text-muted-foreground">
                {LOCALE_DISPLAY_NAMES[i18n.language as SupportedLocale]}
              </span>
              <ChevronLeft className="size-3.5 text-muted-foreground" />
            </PopoverMenuItem>
            {languageOpen && (
              <div
                role="menu"
                aria-label={t('dashboard.moreMenu.language')}
                className="absolute right-[calc(100%+0.5rem)] top-0 z-10 max-h-[min(20rem,calc(100vh-1rem))] w-48 overflow-y-auto rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-md"
              >
                {SUPPORTED_LOCALES.map((locale) => (
                  <PopoverMenuItem
                    key={locale}
                    role="menuitemradio"
                    aria-checked={i18n.language === locale}
                    onClick={() => choose(() => void changeLocale(locale))}
                  >
                    <Check
                      className={`size-3.5 shrink-0 ${
                        i18n.language === locale ? 'text-primary' : 'text-transparent'
                      }`}
                    />
                    {LOCALE_DISPLAY_NAMES[locale]}
                  </PopoverMenuItem>
                ))}
              </div>
            )}
          </div>
          <div className="relative">
            <PopoverMenuItem
              aria-haspopup="menu"
              aria-expanded={themeOpen}
              onClick={() => {
                setThemeOpen((value) => !value);
                setLanguageOpen(false);
              }}
            >
              <ThemeIcon className="size-4 text-muted-foreground" />
              <span className="flex-1">{t('dashboard.header.theme')}</span>
              <span className="text-xs text-muted-foreground">
                {t(THEME_MODE_LABEL_KEY[theme])}
              </span>
              <ChevronLeft className="size-3.5 text-muted-foreground" />
            </PopoverMenuItem>
            {themeOpen && (
              <div
                role="menu"
                aria-label={t('dashboard.header.theme')}
                className="absolute right-[calc(100%+0.5rem)] top-0 z-10 w-44 overflow-hidden rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-md"
              >
                {[ThemeMode.System, ThemeMode.Light, ThemeMode.Dark].map((mode) => {
                  /** 当前主题选项对应的图标。 */
                  const ModeIcon = THEME_MODE_ICON[mode];
                  return (
                    <PopoverMenuItem
                      key={mode}
                      role="menuitemradio"
                      aria-checked={theme === mode}
                      onClick={() => {
                        setThemeState(mode);
                        choose(() => void setTheme(mode));
                      }}
                    >
                      <Check
                        className={`size-3.5 shrink-0 ${
                          theme === mode ? 'text-primary' : 'text-transparent'
                        }`}
                      />
                      <ModeIcon className="size-4 text-muted-foreground" />
                      {t(THEME_MODE_LABEL_KEY[mode])}
                    </PopoverMenuItem>
                  );
                })}
              </div>
            )}
          </div>
          <PopoverMenuSeparator />
          <PopoverMenuItem
            onClick={() => choose(() => void browser.tabs.create({ url: DOCS_SITE_URL }))}
          >
            <Info className="size-4 text-muted-foreground" />
            {t('dashboard.moreMenu.about')}
          </PopoverMenuItem>
        </>
      )}
    </PopoverMenu>
  );
}
