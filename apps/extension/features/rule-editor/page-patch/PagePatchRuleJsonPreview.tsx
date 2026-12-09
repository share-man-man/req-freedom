import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, PanelRightClose } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { PagePatchConfig } from '@req-freedom/shared';
import { PagePatchTarget } from '@req-freedom/shared';
import { CodeEditor } from '@/components/shared/code-editor';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/cn';

/** 复制成功反馈的展示时长（毫秒）。 */
const COPY_FEEDBACK_MS = 1400;

/**
 * 将 v6 页面补丁纯数据配置按 `target` → `condition` → `actions`/`action` 键顺序序列化为只读预览 JSON。
 * @param pagePatch 归一化后的页面补丁配置
 * @returns 缩进格式化后的 JSON 文本
 */
export function formatPagePatchPreviewJson(pagePatch: PagePatchConfig): string {
  /** 与编辑器层级顺序对齐的可见配置对象。 */
  const ordered =
    pagePatch.target === PagePatchTarget.Document
      ? {
          target: pagePatch.target,
          condition: pagePatch.condition,
          action: pagePatch.action,
        }
      : {
          target: pagePatch.target,
          condition: pagePatch.condition,
          actions: pagePatch.actions,
        };
  return JSON.stringify(ordered, null, 2);
}

/** `PagePatchRuleJsonPreview` 组件属性。 */
interface PagePatchRuleJsonPreviewProps {
  /** 归一化后的页面补丁配置。 */
  pagePatch: PagePatchConfig;
  /** 桌面宽屏分栏模式下收起右侧预览的回调。 */
  onCloseSplit?: () => void;
  /** 附加到外层容器的样式类。 */
  className?: string;
}

/**
 * 页面补丁规则实时只读 JSON 预览面板（复用 `CodeEditor`，展示与落盘结构 1:1 对应的 `pagePatch` JSON）。
 * @param props 页面补丁配置、分栏关闭回调与样式类
 * @returns 只读 JSON 预览卡片元素
 */
export function PagePatchRuleJsonPreview({
  pagePatch,
  onCloseSplit,
  className,
}: PagePatchRuleJsonPreviewProps) {
  /** 国际化翻译函数。 */
  const { t } = useTranslation();
  /** 是否处于复制成功反馈态。 */
  const [copied, setCopied] = useState(false);
  /** 复制反馈复位定时器句柄。 */
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** 格式化后的 `pagePatch` JSON 预览文本。 */
  const jsonText = useMemo(() => formatPagePatchPreviewJson(pagePatch), [pagePatch]);

  useEffect(() => () => clearTimeout(resetTimerRef.current), []);

  /** 复制当前 JSON 文本到剪贴板。 */
  const handleCopy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(jsonText);
      setCopied(true);
      clearTimeout(resetTimerRef.current);
      resetTimerRef.current = setTimeout(() => setCopied(false), COPY_FEEDBACK_MS);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div
      data-page-patch-json-preview=""
      className={cn(
        'overflow-hidden rounded-lg border border-border/80 bg-muted/15',
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2 border-b border-border/70 px-3 py-1.5">
        <div className="flex min-w-0 items-center gap-1.5">
          {onCloseSplit && (
            <span className="truncate text-xs font-medium text-foreground">
              {t('ruleEditor.jsonPreview.title')}
            </span>
          )}
          <Badge variant="muted" className="px-1.5 py-0 font-mono text-[10px]">
            {pagePatch.target}
          </Badge>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            className="inline-flex h-6 cursor-pointer items-center gap-1 rounded px-1.5 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            onClick={() => void handleCopy()}
          >
            {copied ? <Check className="size-3 text-success" /> : <Copy className="size-3" />}
            {t(copied ? 'ruleEditor.jsonPreview.copied' : 'ruleEditor.jsonPreview.copy')}
          </button>
          {onCloseSplit && (
            <button
              type="button"
              className="inline-flex size-6 cursor-pointer items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              aria-label={t('ruleEditor.jsonPreview.closeSplit')}
              title={t('ruleEditor.jsonPreview.closeSplit')}
              onClick={onCloseSplit}
            >
              <PanelRightClose className="size-3.5" />
            </button>
          )}
        </div>
      </div>
      <CodeEditor
        language="json"
        value={jsonText}
        readOnly
        ariaLabel={t('ruleEditor.pagePatch.jsonPreviewAriaLabel')}
        className="rounded-none border-0"
        onChange={() => undefined}
      />
    </div>
  );
}
