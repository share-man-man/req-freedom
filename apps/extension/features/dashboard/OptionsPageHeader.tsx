import { Plug, Redo2, Undo2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { McpConnectionStatus } from '@req-freedom/shared';
import { LogoMark } from '@/components/shared/logo-mark';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { MoreMenu } from './MoreMenu';

/** MCP 顶栏按钮状态点样式映射。 */
const MCP_HEADER_DOT_CLASSES: Record<McpConnectionStatus, string> = {
  [McpConnectionStatus.Disabled]: 'bg-muted-foreground/45',
  [McpConnectionStatus.Disconnected]: 'bg-muted-foreground',
  [McpConnectionStatus.Connecting]: 'bg-warning animate-pulse',
  [McpConnectionStatus.Connected]: 'bg-success',
  [McpConnectionStatus.Error]: 'bg-destructive',
};

/** OptionsPageHeader 组件属性。 */
interface OptionsPageHeaderProps {
  /** 全局开关状态，与 popup 顶部的开关同源。 */
  enabled: boolean;
  /** 切换全局开关后的回调。 */
  onToggleEnabled: (next: boolean) => void;
  /** 当前是否可以撤销。 */
  canUndo: boolean;
  /** 当前是否可以重做。 */
  canRedo: boolean;
  /** 即将撤销的操作名称。 */
  undoLabel: string | null;
  /** 即将重做的操作名称。 */
  redoLabel: string | null;
  /** 点击撤销后的回调。 */
  onUndo: () => void;
  /** 点击重做后的回调。 */
  onRedo: () => void;
  /** 当前 MCP 桥接实时连接状态。 */
  mcpStatus: McpConnectionStatus;
  /** 点击打开 MCP 桥接设置弹窗的回调。 */
  onOpenMcpSettings: () => void;
  /** 点击导入规则后的回调。 */
  onImport: () => void;
  /** 点击导出规则后的回调。 */
  onExport: () => void;
}

/**
 * 规则管理页顶栏：产品标识、撤销/重做、全局开关与「更多」菜单。
 * @param props 顶栏交互状态与回调
 */
export function OptionsPageHeader({
  enabled,
  onToggleEnabled,
  canUndo,
  canRedo,
  undoLabel,
  redoLabel,
  onUndo,
  onRedo,
  mcpStatus,
  onOpenMcpSettings,
  onImport,
  onExport,
}: OptionsPageHeaderProps) {
  const { t } = useTranslation();

  return (
    <header className="sticky top-0 z-40 border-b border-border/80 bg-background/70 backdrop-blur-xl">
      <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-6 px-6 py-4">
        <div className="flex min-w-0 items-center gap-3">
          <span className="aurora-badge flex size-11 shrink-0 items-center justify-center rounded-2xl shadow-lg shadow-primary/20">
            <LogoMark className="size-6" />
          </span>
          <div className="min-w-0">
            <h1 className="truncate text-xl font-semibold tracking-tight">
              {t('dashboard.header.title')}
            </h1>
            <p className="mt-0.5 truncate text-sm text-muted-foreground">
              {t('dashboard.header.subtitle')}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <div className="flex items-center rounded-lg border border-border/70 bg-card/60 p-0.5">
            <Button
              variant="ghost"
              size="icon"
              className="size-8"
              disabled={!canUndo}
              onClick={onUndo}
              aria-label={t('dashboard.header.undo')}
              title={
                undoLabel
                  ? t('dashboard.header.undoWithLabel', { label: undoLabel })
                  : t('dashboard.header.undo')
              }
            >
              <Undo2 className="size-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="size-8"
              disabled={!canRedo}
              onClick={onRedo}
              aria-label={t('dashboard.header.redo')}
              title={
                redoLabel
                  ? t('dashboard.header.redoWithLabel', { label: redoLabel })
                  : t('dashboard.header.redo')
              }
            >
              <Redo2 className="size-4" />
            </Button>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="gap-1.5 rounded-full bg-card/60 px-3"
            onClick={onOpenMcpSettings}
            title={t('mcp.headerButtonTitle', { status: t(`mcp.status.${mcpStatus}`) })}
          >
            <span className={`size-2 rounded-full ${MCP_HEADER_DOT_CLASSES[mcpStatus]}`} />
            <Plug className="size-3.5 text-muted-foreground" />
            <span>{t('mcp.headerButton')}</span>
          </Button>
          {/* 全局开关与 popup 顶部同源：停用时下方所有规则都不生效，用红色状态文案强调 */}
          <div className="flex items-center gap-2 rounded-full border border-border/70 bg-card/60 px-3 py-1.5">
            <span
              className={`text-xs font-medium ${
                enabled ? 'text-muted-foreground' : 'text-destructive'
              }`}
            >
              {enabled
                ? t('dashboard.header.globalEnabled')
                : t('dashboard.header.globalDisabled')}
            </span>
            <Switch
              checked={enabled}
              onCheckedChange={onToggleEnabled}
              aria-label={t('dashboard.header.globalToggle')}
            />
          </div>
          <MoreMenu onImport={onImport} onExport={onExport} />
        </div>
      </div>
    </header>
  );
}
