import { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  Plug,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  MCP_BRIDGE_DEFAULT_HOST,
  MCP_BRIDGE_DEFAULT_PORT,
  MCP_BRIDGE_MAX_PORT,
  MCP_BRIDGE_MIN_PORT,
  McpConnectionStatus,
  McpErrorCode,
  type McpBridgeRuntimeState,
  type McpBridgeSettings,
} from '@req-freedom/shared';
import { AlertBanner } from '@/components/ui/alert-banner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { generateMcpToken } from '@/lib/mcp-storage';

/** `McpSettingsDialog` 组件属性。 */
interface McpSettingsDialogProps {
  /** 弹窗是否打开。 */
  open: boolean;
  /** 当前持久化的 MCP 桥接设置。 */
  settings: McpBridgeSettings;
  /** 当前会话的实时连接状态与最近操作审计记录。 */
  runtimeState: McpBridgeRuntimeState;
  /** 关闭弹窗回调。 */
  onClose: () => void;
  /** 保存最新 MCP 桥接设置的回调。 */
  onSaveSettings: (next: McpBridgeSettings) => Promise<void>;
  /** 立即请求后台重连的回调。 */
  onReconnect: () => Promise<void>;
}

/** 连接状态对应的指示点样式映射。 */
const STATUS_DOT_CLASSES: Record<McpConnectionStatus, string> = {
  [McpConnectionStatus.Disabled]: 'bg-muted-foreground/50',
  [McpConnectionStatus.Disconnected]: 'bg-muted-foreground',
  [McpConnectionStatus.Connecting]: 'bg-warning animate-pulse',
  [McpConnectionStatus.Connected]: 'bg-success',
  [McpConnectionStatus.Error]: 'bg-destructive',
};

/**
 * 格式化审计日志条目时间为简洁的时:分:秒文本。
 * @param timestamp 毫秒级 Unix 时间戳
 * @returns 本地时间字符串
 */
function formatAuditTime(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

/**
 * 构造供用户在终端一键同步 Token 的本机配对命令。
 * @param token 当前配对 Token
 * @param port 当前监听端口
 * @returns 可直接复制执行的终端命令
 */
function buildPairCommand(token: string, port: number): string {
  /** 若用户改用了非默认端口，则附加 `--port` 参数。 */
  const portFlag = port !== MCP_BRIDGE_DEFAULT_PORT ? ` --port ${port}` : '';
  return `node ~/.req-freedom/plugin/server/req-freedom-mcp.mjs pair ${token}${portFlag}`;
}

/**
 * Options 页「MCP 桥接」设置与审计对话框：
 * - 控制本地 WebSocket 桥接开关、端口与配对 Token；
 * - 控制「允许 MCP 写入动态 JS 规则」高危开关（默认关闭）；
 * - 实时展示连接状态与最近 AI 操作审计记录。
 * @param props 设置、运行状态与交互回调
 */
export function McpSettingsDialog({
  open,
  settings,
  runtimeState,
  onClose,
  onSaveSettings,
  onReconnect,
}: McpSettingsDialogProps) {
  /** 国际化翻译函数。 */
  const { t } = useTranslation();
  /** 正在编辑的表单端口字符串。 */
  const [portInput, setPortInput] = useState(String(settings.port));
  /** 正在编辑的表单配对 Token。 */
  const [tokenInput, setTokenInput] = useState(settings.token);
  /** Token 输入框是否明文展示。 */
  const [tokenVisible, setTokenVisible] = useState(false);
  /** 当前处于「已复制」反馈状态的字段标识。 */
  const [copiedField, setCopiedField] = useState<'token' | 'command' | null>(null);
  /** 表单校验错误提示文案。 */
  const [formError, setFormError] = useState<string | null>(null);
  /** 是否正在提交保存或重连。 */
  const [busy, setBusy] = useState(false);

  // 每次打开弹窗或外部设置同步变化时刷新草稿输入
  useEffect(() => {
    if (open) {
      setPortInput(String(settings.port));
      setTokenInput(settings.token);
      setFormError(null);
    }
  }, [open, settings.port, settings.token]);

  /**
   * 复制文本到剪贴板并展示短暂成功反馈。
   * @param text 待复制文本
   * @param field 被复制的目标标识
   */
  const copyToClipboard = async (text: string, field: 'token' | 'command'): Promise<void> => {
    if (!text) {
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      setTimeout(() => {
        setCopiedField((current) => (current === field ? null : current));
      }, 1_800);
    } catch {
      // 忽略剪贴板不可用异常
    }
  };

  /**
   * 校验当前表单输入的端口与 Token，合法时返回归一化后的数值。
   * @param requireToken 是否要求 Token 必填（开启桥接时必填）
   * @returns 校验结果
   */
  const parseDraftEndpoint = (
    requireToken: boolean,
  ): { port: number; token: string } | null => {
    /** 转换后的端口号。 */
    const parsedPort = Number(portInput.trim());
    if (
      !Number.isInteger(parsedPort) ||
      parsedPort < MCP_BRIDGE_MIN_PORT ||
      parsedPort > MCP_BRIDGE_MAX_PORT
    ) {
      setFormError(
        t('mcp.validation.portRange', {
          min: MCP_BRIDGE_MIN_PORT,
          max: MCP_BRIDGE_MAX_PORT,
        }),
      );
      return null;
    }
    /** 清理首尾空白后的 Token。 */
    const trimmedToken = tokenInput.trim();
    if (requireToken && trimmedToken.length < 16) {
      setFormError(t('mcp.validation.tokenTooShort'));
      return null;
    }
    setFormError(null);
    return { port: parsedPort, token: trimmedToken };
  };

  /**
   * 立即切换 MCP 桥接总开关（首次开启若无 Token 自动生成高熵密钥）。
   * @param nextEnabled 目标开关状态
   */
  const handleToggleEnabled = async (nextEnabled: boolean): Promise<void> => {
    /** 已有或自动生成的配对 Token。 */
    const resolvedToken = tokenInput.trim() || (nextEnabled ? generateMcpToken() : '');
    if (resolvedToken !== tokenInput) {
      setTokenInput(resolvedToken);
    }
    /** 端口号解析（非法时回落到已保存端口）。 */
    const parsedPort = Number(portInput.trim());
    /** 合法生效端口。 */
    const resolvedPort =
      Number.isInteger(parsedPort) &&
      parsedPort >= MCP_BRIDGE_MIN_PORT &&
      parsedPort <= MCP_BRIDGE_MAX_PORT
        ? parsedPort
        : settings.port;

    setFormError(null);
    setBusy(true);
    try {
      await onSaveSettings({
        ...settings,
        enabled: nextEnabled,
        port: resolvedPort,
        token: resolvedToken,
      });
    } finally {
      setBusy(false);
    }
  };

  /**
   * 立即切换高危「允许 MCP 写入动态 JS 规则」开关。
   * @param nextAllow 目标开关状态
   */
  const handleToggleAllowDynamicJs = async (nextAllow: boolean): Promise<void> => {
    setBusy(true);
    try {
      await onSaveSettings({
        ...settings,
        allowDynamicJs: nextAllow,
      });
    } finally {
      setBusy(false);
    }
  };

  /**
   * 生成新配对 Token；若桥接已开启则立即写回并触发后台重连。
   */
  const handleRegenerateToken = async (): Promise<void> => {
    /** 新生成的 64 位十六进制 Token。 */
    const nextToken = generateMcpToken();
    setTokenInput(nextToken);
    setTokenVisible(true);
    setFormError(null);
    if (settings.enabled) {
      setBusy(true);
      try {
        await onSaveSettings({
          ...settings,
          token: nextToken,
        });
      } finally {
        setBusy(false);
      }
    }
  };

  /**
   * 保存端口与 Token 修改。
   */
  const handleSaveEndpoint = async (): Promise<void> => {
    /** 校验后的端口与 Token。 */
    const parsed = parseDraftEndpoint(settings.enabled);
    if (!parsed) {
      return;
    }
    setBusy(true);
    try {
      await onSaveSettings({
        ...settings,
        port: parsed.port,
        token: parsed.token,
      });
    } finally {
      setBusy(false);
    }
  };

  /**
   * 手动触发重连。
   */
  const handleReconnect = async (): Promise<void> => {
    setBusy(true);
    try {
      await onReconnect();
    } finally {
      setBusy(false);
    }
  };

  /** 当前连接状态对应的本地化标签。 */
  const statusLabel = t(`mcp.status.${runtimeState.status}`);
  /** 端口或 Token 输入是否存在尚未保存的草稿改动。 */
  const hasUnsavedEndpoint =
    portInput.trim() !== String(settings.port) || tokenInput.trim() !== settings.token;
  /** 可复制的一键终端配对命令。 */
  const pairCommand =
    tokenInput.trim().length >= 16
      ? buildPairCommand(tokenInput.trim(), Number(portInput.trim()) || settings.port)
      : '';

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => !nextOpen && onClose()}>
      <DialogContent className="max-h-[88vh] max-w-2xl">
        <DialogHeader className="pr-10">
          <Plug className="size-4 text-primary" />
          <DialogTitle>{t('mcp.dialog.title')}</DialogTitle>
          <Badge variant="outline" className="ml-auto gap-1.5 font-normal">
            <span className={`size-2 rounded-full ${STATUS_DOT_CLASSES[runtimeState.status]}`} />
            {statusLabel}
          </Badge>
        </DialogHeader>

        <div className="space-y-4 overflow-y-auto px-5 py-4">
          <p className="text-xs leading-relaxed text-muted-foreground">
            {t('mcp.dialog.description')}
          </p>

          {/* 主启用开关与重连操作 */}
          <div className="flex items-center justify-between gap-4 rounded-lg border border-border/80 bg-muted/30 p-3.5">
            <div className="min-w-0 space-y-0.5">
              <div className="text-sm font-medium">{t('mcp.enable.label')}</div>
              <p className="text-xs text-muted-foreground">{t('mcp.enable.hint')}</p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {settings.enabled && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => void handleReconnect()}
                >
                  <RefreshCw className="size-3.5" />
                  {t('mcp.actions.reconnect')}
                </Button>
              )}
              <Switch
                checked={settings.enabled}
                disabled={busy}
                onCheckedChange={(checked) => void handleToggleEnabled(checked)}
                aria-label={t('mcp.enable.label')}
              />
            </div>
          </div>

          {/* 错误提示（如 Token 鉴权失败） */}
          {runtimeState.status === McpConnectionStatus.Error && (
            <AlertBanner variant="destructive" showIcon>
              {runtimeState.lastErrorCode === McpErrorCode.Unauthorized
                ? t('mcp.errors.unauthorized')
                : runtimeState.lastError || t('mcp.errors.generic')}
            </AlertBanner>
          )}

          {/* 端口与配对 Token 配置 */}
          <div className="space-y-3 rounded-lg border border-border/80 p-3.5">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="mcp-port">{t('mcp.fields.port')}</Label>
                <div className="flex items-center gap-1.5">
                  <span className="shrink-0 font-mono text-xs text-muted-foreground">
                    {MCP_BRIDGE_DEFAULT_HOST}:
                  </span>
                  <Input
                    id="mcp-port"
                    type="number"
                    min={MCP_BRIDGE_MIN_PORT}
                    max={MCP_BRIDGE_MAX_PORT}
                    value={portInput}
                    onChange={(event) => setPortInput(event.target.value)}
                    className="h-8 font-mono text-xs"
                  />
                </div>
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="mcp-token">{t('mcp.fields.token')}</Label>
                <div className="flex items-center gap-1.5">
                  <Input
                    id="mcp-token"
                    type={tokenVisible ? 'text' : 'password'}
                    value={tokenInput}
                    onChange={(event) => setTokenInput(event.target.value)}
                    placeholder={t('mcp.fields.tokenPlaceholder')}
                    className="h-8 font-mono text-xs"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="size-8 shrink-0"
                    onClick={() => setTokenVisible((value) => !value)}
                    title={tokenVisible ? t('mcp.actions.hideToken') : t('mcp.actions.showToken')}
                    aria-label={
                      tokenVisible ? t('mcp.actions.hideToken') : t('mcp.actions.showToken')
                    }
                  >
                    {tokenVisible ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="size-8 shrink-0"
                    disabled={!tokenInput.trim()}
                    onClick={() => void copyToClipboard(tokenInput.trim(), 'token')}
                    title={t('mcp.actions.copyToken')}
                    aria-label={t('mcp.actions.copyToken')}
                  >
                    {copiedField === 'token' ? (
                      <Check className="size-3.5 text-success" />
                    ) : (
                      <Copy className="size-3.5" />
                    )}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="size-8 shrink-0"
                    disabled={busy}
                    onClick={() => void handleRegenerateToken()}
                    title={t('mcp.actions.generateToken')}
                    aria-label={t('mcp.actions.generateToken')}
                  >
                    <Sparkles className="size-3.5" />
                  </Button>
                </div>
              </div>
            </div>

            {formError && <AlertBanner variant="destructive">{formError}</AlertBanner>}

            {hasUnsavedEndpoint && (
              <div className="flex justify-end">
                <Button
                  type="button"
                  size="sm"
                  disabled={busy}
                  onClick={() => void handleSaveEndpoint()}
                >
                  {t('mcp.actions.saveEndpoint')}
                </Button>
              </div>
            )}

            {pairCommand && (
              <div className="space-y-1.5 border-t border-border/60 pt-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-muted-foreground">
                    {t('mcp.pairing.commandLabel')}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-6 px-2 text-xs"
                    onClick={() => void copyToClipboard(pairCommand, 'command')}
                  >
                    {copiedField === 'command' ? (
                      <>
                        <Check className="size-3 text-success" />
                        {t('mcp.actions.copied')}
                      </>
                    ) : (
                      <>
                        <Copy className="size-3" />
                        {t('mcp.actions.copyCommand')}
                      </>
                    )}
                  </Button>
                </div>
                <pre className="overflow-x-auto rounded-md bg-muted/60 px-2.5 py-2 font-mono text-[11px] text-foreground">
                  {pairCommand}
                </pre>
                <p className="text-[11px] text-muted-foreground">{t('mcp.pairing.hint')}</p>
              </div>
            )}
          </div>

          {/* 高危开关：允许动态 JS 规则（默认关闭） */}
          <div className="space-y-2 rounded-lg border border-warning/40 bg-warning/5 p-3.5">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0 space-y-0.5">
                <div className="flex items-center gap-1.5 text-sm font-medium">
                  <ShieldAlert className="size-4 shrink-0 text-warning" />
                  <span>{t('mcp.security.allowDynamicJsLabel')}</span>
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {t('mcp.security.allowDynamicJsHint')}
                </p>
              </div>
              <Switch
                checked={settings.allowDynamicJs}
                disabled={busy}
                onCheckedChange={(checked) => void handleToggleAllowDynamicJs(checked)}
                aria-label={t('mcp.security.allowDynamicJsLabel')}
              />
            </div>
          </div>

          {/* 最近 MCP 操作审计日志 */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {t('mcp.audit.title')}
              </h3>
              <span className="text-[11px] text-muted-foreground">{t('mcp.audit.undoHint')}</span>
            </div>
            {runtimeState.auditLog.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border/80 px-3 py-4 text-center text-xs text-muted-foreground">
                {t('mcp.audit.empty')}
              </p>
            ) : (
              <ul className="max-h-44 divide-y divide-border/60 overflow-y-auto rounded-lg border border-border/80">
                {runtimeState.auditLog.map((entry) => (
                  <li key={entry.id} className="flex items-center gap-2 px-3 py-2 text-xs">
                    {entry.ok ? (
                      <CheckCircle2 className="size-3.5 shrink-0 text-success" />
                    ) : (
                      <XCircle className="size-3.5 shrink-0 text-destructive" />
                    )}
                    <span className="min-w-0 flex-1 truncate font-medium">{entry.summary}</span>
                    {!entry.ok && entry.errorCode && (
                      <Badge variant="muted" className="shrink-0 font-mono text-[10px]">
                        {entry.errorCode}
                      </Badge>
                    )}
                    <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                      {formatAuditTime(entry.timestamp)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {t('dialog.close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
