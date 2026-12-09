import type { ReactNode } from 'react';
import { InfoHint } from '@/components/ui/info-hint';
import { cn } from '@/lib/cn';

/** 嵌套对象 / 数组容器对应的 JSON 深度层级（`1` 为通道规则配置顶层字段）。 */
type SchemaObjectLevel = 1 | 2 | 3 | 4;

/** 容器语义 `data-*` 属性的通道命名空间。 */
type SchemaDataNamespace = 'dnr' | 'page-patch';

/** 不同 JSON 深度对应的阶梯式边框与交替底色样式，使视觉嵌套与字段层级 1:1 对齐。 */
const CONTAINER_LEVEL_CLASSES: Record<SchemaObjectLevel, string> = {
  1: 'space-y-4 rounded-lg border border-border bg-background p-3.5',
  2: 'space-y-3 rounded-md border border-border/80 border-l-2 border-l-border bg-muted/20 p-3 pl-3.5',
  3: 'space-y-3 rounded-md border border-border/80 border-l-2 border-l-primary/35 bg-background/90 p-3 pl-3.5',
  4: 'space-y-3 rounded-md border border-border/80 border-l-2 border-l-border bg-muted/25 p-3 pl-3.5',
};

/** 不同 JSON 深度对应的容器标题字号样式。 */
const TITLE_LEVEL_CLASSES: Record<SchemaObjectLevel, string> = {
  1: 'text-sm font-medium text-foreground',
  2: 'text-xs font-semibold text-foreground',
  3: 'text-xs font-medium text-foreground',
  4: 'text-xs font-medium text-foreground',
};

/** `SchemaFieldKey` 组件属性。 */
interface SchemaFieldKeyProps {
  /** 与持久化 JSON 一致的真实字段键名。 */
  name: string;
  /** 附加样式类。 */
  className?: string;
}

/**
 * 渲染等宽真实 JSON 字段键名徽片（如 `urlFilter`、`matchType`、`throttlePreset`）。
 * @param props 字段键名与附加样式类
 * @returns 等宽键名元素
 */
export function SchemaFieldKey({ name, className }: SchemaFieldKeyProps) {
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

/** `SchemaObjectContainer` 组件属性。 */
export interface SchemaObjectContainerProps {
  /** 容器在规则 JSON 中的嵌套深度（1–4）。 */
  level: SchemaObjectLevel;
  /** 展示在容器右上角的真实 JSON 字段键名（如 `condition`、`action`、`actions`）。 */
  fieldKey: string;
  /** 用于语义标注与自动化断言的完整字段路径。 */
  path: string;
  /** 通道命名空间，决定 `data-dnr-*` 或 `data-page-patch-*` 标注属性。 */
  dataNamespace: SchemaDataNamespace;
  /** 人类可读的本地化字段标题。 */
  title: ReactNode;
  /** 可选说明气泡内容（渲染在标题旁）。 */
  hint?: ReactNode;
  /** 说明气泡浮层的附加样式类。 */
  hintContentClassName?: string;
  /** 标题旁的附加徽标。 */
  badges?: ReactNode;
  /** 右侧键名之前的可选扩展内容。 */
  headerEnd?: ReactNode;
  /** 容器级校验错误文案（展示在头部下方并标红边框）。 */
  error?: string;
  /** 是否存在仅需标红边框的内部 / 关联错误。 */
  hasError?: boolean;
  /** 用于校验失败滚动定位的 DOM 回调引用。 */
  containerRef?: (element: HTMLElement | null) => void;
  /** 附加到外层容器的样式类。 */
  className?: string;
  /** 子字段内容。 */
  children: ReactNode;
}

/**
 * 与规则实际 JSON 对象 / 数组层级 1:1 对应的通用嵌套容器（DNR 与页面补丁双通道共用）。
 * @param props 层级深度、真实字段键名、命名空间、标题、错误态与子字段
 * @returns 层级化对象容器元素
 */
export function SchemaObjectContainer({
  level,
  fieldKey,
  path,
  dataNamespace,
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
}: SchemaObjectContainerProps) {
  /** 是否以错误态高亮外框。 */
  const invalid = Boolean(error) || hasError;
  /** 合并层级样式与错误态后的容器类名。 */
  const containerClass = cn(
    CONTAINER_LEVEL_CLASSES[level],
    invalid && (level === 1 ? 'border-destructive' : 'border-destructive border-l-destructive'),
    className,
  );
  /** 按通道生成的语义标注属性，保持现有测试选择器稳定。 */
  const dataAttrs =
    dataNamespace === 'dnr'
      ? { 'data-dnr-level': level, 'data-dnr-field': path }
      : { 'data-page-patch-level': level, 'data-page-patch-field': path };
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
      <section ref={containerRef} {...dataAttrs} className={containerClass}>
        {header}
        {error && <p className="text-xs text-destructive">{error}</p>}
        {children}
      </section>
    );
  }

  return (
    <div ref={containerRef} {...dataAttrs} className={containerClass}>
      {header}
      {error && <p className="text-xs text-destructive">{error}</p>}
      {children}
    </div>
  );
}
