import type { ReactNode } from 'react';
import { Info } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/utils/cn';
import { HoverHint } from './hover-hint';

/** InfoHint 组件属性。 */
interface InfoHintProps {
  /** 气泡内容。 */
  children: ReactNode;
  /** 附加到触发器的样式类（如需要 `shrink-0` 时传入）。 */
  className?: string;
  /** 附加到气泡本体的样式类，用于调整宽度或内部间距。 */
  contentClassName?: string;
}

/**
 * 信息气泡：一个 info 小图标，悬停或键盘聚焦时浮出说明文字。
 *
 * 基于 `HoverHint` 组合（Portal + `position: fixed`），不会被滚动容器或模态框裁剪；
 * 触发器本身是 `<button>`，不能嵌套在另一个按钮内部。
 * @param props 气泡内容与样式类
 */
export function InfoHint({ children, className, contentClassName }: InfoHintProps) {
  const { t } = useTranslation();
  return (
    <HoverHint
      label={t('infoHint.trigger')}
      content={children}
      align="start"
      className={cn(
        'rounded-full text-muted-foreground transition-colors hover:text-foreground',
        className,
      )}
      contentClassName={cn('w-64', contentClassName)}
    >
      <Info aria-hidden="true" className="size-3" />
    </HoverHint>
  );
}
