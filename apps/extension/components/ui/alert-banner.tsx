import type { ReactNode } from 'react';
import { AlertTriangle, Info } from 'lucide-react';
import { cn } from '@/utils/cn';

/** AlertBanner 支持的视觉语义变体。 */
type AlertBannerVariant = 'warning' | 'destructive' | 'info';

/** AlertBanner 组件属性。 */
interface AlertBannerProps {
  /** 提示语义：警告条、错误条或轻量说明行。 */
  variant: AlertBannerVariant;
  /** 提示内容。 */
  children: ReactNode;
  /** 是否展示前置图标；destructive 默认不展示图标，warning 与 info 默认展示。 */
  showIcon?: boolean;
  /** 附加样式类。 */
  className?: string;
}

/** 各变体对应的容器样式。 */
const VARIANT_CLASSES: Record<AlertBannerVariant, string> = {
  warning:
    'flex items-start gap-1.5 rounded-md border border-warning/40 bg-warning/10 px-2 py-1.5 text-xs leading-relaxed text-warning',
  destructive:
    'rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive',
  info: 'flex items-start gap-1.5 text-xs leading-relaxed text-muted-foreground',
};

/**
 * 行内告警与提示条：统一编辑器和导入弹窗中的警告框、错误框与说明行样式。
 * @param props 变体、内容与图标开关
 */
export function AlertBanner({
  variant,
  children,
  showIcon = variant !== 'destructive',
  className,
}: AlertBannerProps) {
  /** 当前变体对应的前置图标节点。 */
  const icon = !showIcon
    ? null
    : variant === 'info'
      ? <Info className="mt-0.5 size-3.5 shrink-0" />
      : <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />;

  return (
    <p className={cn(VARIANT_CLASSES[variant], className)}>
      {icon}
      {icon ? <span>{children}</span> : children}
    </p>
  );
}
