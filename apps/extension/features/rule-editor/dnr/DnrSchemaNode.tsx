import type { ReactNode } from 'react';
import { InfoHint } from '@/components/ui/info-hint';
import { cn } from '@/lib/cn';

/** DNR 嵌套对象/数组容器对应的 JSON 深度层级（`1` 为 `Rule` 顶层字段）。 */
type DnrObjectLevel = 1 | 2 | 3 | 4;

/** 不同 JSON 深度对应的阶梯式边框与交替底色样式，使视觉嵌套与字段层级 1:1 对齐。 */
const CONTAINER_LEVEL_CLASSES: Record<DnrObjectLevel, string> = {
  1: 'space-y-4 rounded-lg border border-border bg-background p-3.5',
  2: 'space-y-3 rounded-md border border-border/80 border-l-2 border-l-border bg-muted/20 p-3 pl-3.5',
  3: 'space-y-3 rounded-md border border-border/80 border-l-2 border-l-primary/35 bg-background/90 p-3 pl-3.5',
  4: 'space-y-3 rounded-md border border-border/80 border-l-2 border-l-border bg-muted/25 p-3 pl-3.5',
};

/** 不同 JSON 深度对应的容器标题字号样式。 */
const TITLE_LEVEL_CLASSES: Record<DnrObjectLevel, string> = {
  1: 'text-sm font-medium text-foreground',
  2: 'text-xs font-semibold text-foreground',
  3: 'text-xs font-medium text-foreground',
  4: 'text-xs font-medium text-foreground',
};

/** `DnrFieldKey` 组件属性。 */
interface DnrFieldKeyProps {
  /** 与 `chrome.declarativeNetRequest.Rule` 一致的真实 JSON 字段键名。 */
  name: string;
  /** 附加样式类。 */
  className?: string;
}

/**
 * 渲染等宽真实 DNR JSON 字段键名徽片（如 `urlFilter`、`isUrlFilterCaseSensitive`、`key`）。
 * @param props 字段键名与附加样式类
 * @returns 等宽键名元素
 */
export function DnrFieldKey({ name, className }: DnrFieldKeyProps) {
  return (
    <code
      className={cn(
        'rounded bg-muted/70 px-1 py-0.5 font-mono text-[10.5px] font-normal leading-none text-muted-foreground',
        className,
      )}
    >
      {name}
    </code>
  );
}

/** `DnrObjectContainer` 组件属性。 */
interface DnrObjectContainerProps {
  /** 容器在 `chrome.declarativeNetRequest.Rule` 中的 JSON 嵌套深度（1–4）。 */
  level: DnrObjectLevel;
  /** 展示在容器右上角的真实 JSON 字段键名（如 `action`、`redirect`、`transform`）。 */
  fieldKey: string;
  /** 用于语义标注与自动化断言的完整字段路径（如 `action.redirect.transform`）。 */
  path: string;
  /** 人类可读的本地化字段标题。 */
  title: ReactNode;
  /** 可选说明气泡内容（渲染在标题旁）。 */
  hint?: ReactNode;
  /** 说明气泡浮层的附加样式类。 */
  hintContentClassName?: string;
  /** 标题旁的附加徽标（如 `Chrome 128+`、`Session`、选填标签）。 */
  badges?: ReactNode;
  /** 右侧键名之前的可选扩展内容（如恢复按钮或目标池徽标）。 */
  headerEnd?: ReactNode;
  /** 容器级校验错误文案（展示在头部下方并标红边框）。 */
  error?: string;
  /** 是否存在仅需标红边框的内部/关联错误。 */
  hasError?: boolean;
  /** 用于校验失败滚动定位的 DOM 回调引用（兼容 `<section>` 与 `<div>`）。 */
  containerRef?: (element: HTMLElement | null) => void;
  /** 附加到外层容器的样式类。 */
  className?: string;
  /** 子字段内容。 */
  children: ReactNode;
}

/**
 * 与 `chrome.declarativeNetRequest.Rule` 实际对象/数组层级严格 1:1 对应的嵌套容器：
 * 顶层（L1）使用 `<section>` 卡片，内层（L2–L4）使用交替底色与左侧层级竖线，右上角标明真实等宽字段键名。
 * @param props 层级深度、真实字段键名、标题、错误态与子字段
 * @returns 层级化对象容器元素
 */
export function DnrObjectContainer({
  level,
  fieldKey,
  path,
  title,
  hint,
  hintContentClassName,
  badges,
  headerEnd,
  error,
  hasError = false,
  containerRef,
  className,
  children,
}: DnrObjectContainerProps) {
  /** 是否以错误态高亮外框。 */
  const invalid = Boolean(error) || hasError;
  /** 合并层级样式与错误态后的容器类名。 */
  const containerClass = cn(
    CONTAINER_LEVEL_CLASSES[level],
    invalid && (level === 1 ? 'border-destructive' : 'border-destructive border-l-destructive'),
    className,
  );
  /** 容器头部（标题 + 说明气泡 + 徽标 | 扩展槽 + 真实等宽键名）。 */
  const header = (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <span className={cn(TITLE_LEVEL_CLASSES[level], invalid && 'text-destructive')}>
          {title}
        </span>
        {hint !== undefined && hint !== null && (
          <InfoHint className="shrink-0" contentClassName={hintContentClassName}>
            {hint}
          </InfoHint>
        )}
        {badges}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {headerEnd}
        <code className="font-mono text-[11px] text-muted-foreground">{fieldKey}</code>
      </div>
    </div>
  );

  if (level === 1) {
    return (
      <section
        ref={containerRef}
        data-dnr-level={level}
        data-dnr-field={path}
        className={containerClass}
      >
        {header}
        {error && <p className="text-xs text-destructive">{error}</p>}
        {children}
      </section>
    );
  }

  return (
    <div
      ref={containerRef}
      data-dnr-level={level}
      data-dnr-field={path}
      className={containerClass}
    >
      {header}
      {error && <p className="text-xs text-destructive">{error}</p>}
      {children}
    </div>
  );
}
