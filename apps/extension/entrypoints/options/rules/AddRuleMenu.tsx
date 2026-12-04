import { ChevronDown, LayoutTemplate, Plus, Terminal } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { PopoverMenu, PopoverMenuItem } from '@/components/ui/popover-menu';

/** AddRuleMenu 组件属性。 */
interface AddRuleMenuProps {
  /** 主按钮文案（如「新建规则」「添加规则」）。 */
  label: string;
  /** 选择「空白规则」的回调。 */
  onBlank: () => void;
  /** 选择「从模板库」的回调。 */
  onTemplate: () => void;
  /** 选择「从 cURL 创建」的回调。 */
  onCurl: () => void;
}

/**
 * 新建规则入口：主按钮展开下拉——空白规则 / 从模板库 / 从 cURL。
 *
 * 复用 `PopoverMenu`（Portal + fixed 定位 + 外部点击与 Esc 收起），绕开分组卡片的 overflow-hidden 裁剪。
 * @param props 文案与三种创建方式的回调
 */
export function AddRuleMenu({ label, onBlank, onTemplate, onCurl }: AddRuleMenuProps) {
  const { t } = useTranslation();

  return (
    <PopoverMenu
      contentClassName="w-44 overflow-hidden"
      trigger={({ open, toggle }) => (
        <Button size="sm" onClick={toggle} aria-haspopup="menu" aria-expanded={open}>
          <Plus />
          {label}
          <ChevronDown className="size-3.5 opacity-80" />
        </Button>
      )}
    >
      {({ choose }) => (
        <>
          <PopoverMenuItem onClick={() => choose(onBlank)}>
            <Plus className="size-4 text-muted-foreground" />
            {t('app.addRuleMenu.blank')}
          </PopoverMenuItem>
          <PopoverMenuItem onClick={() => choose(onTemplate)}>
            <LayoutTemplate className="size-4 text-muted-foreground" />
            {t('app.addRuleMenu.fromTemplate')}
          </PopoverMenuItem>
          <PopoverMenuItem onClick={() => choose(onCurl)}>
            <Terminal className="size-4 text-muted-foreground" />
            {t('ruleImport.menu.curl')}
          </PopoverMenuItem>
        </>
      )}
    </PopoverMenu>
  );
}
