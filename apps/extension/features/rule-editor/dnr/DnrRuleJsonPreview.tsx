import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, Copy, ExternalLink, Info, PanelRightClose } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { DnrNativeRule } from '@req-freedom/shared';
import { DnrRuleActionType, DnrRuleTarget } from '@req-freedom/shared';
import { CodeEditor } from '@/components/shared/code-editor';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/cn';
import { useDismissiblePopover } from '@/lib/hooks/use-dismissible-popover';

/** Chrome 官方 `declarativeNetRequest.Rule` 结构参考文档 URL。 */
export const DNR_RULE_DOC_URL =
  'https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest#type-Rule';

/** 复制成功反馈的展示时长（毫秒）。 */
const COPY_FEEDBACK_MS = 1400;

/** 导入 URL 凭证脱敏占位掩码（与 `DnrUrlTransformEditor` 共用，绝不在 DOM 或复制内容中输出明文）。 */
export const MASKED_CREDENTIAL = '••••••';

/**
 * 将原生 DNR 规则序列化为只读预览 JSON：
 * - 省略程序内部自动托管的顶层 `id` 键，按 `condition` → `action` → `priority`（存在时）顺序输出以对齐表单顺序；
 * - 对非空的 `action.redirect.transform.{username, password}` 执行脱敏掩码替换，
 *   同时严格保留 `""`（移除原 URL 凭证）与 `undefined`（省略）语义且不修改原对象。
 * @param dnr 归一化后的原生 DNR 规则对象
 * @returns 去 `id`、脱敏并缩进格式化后的 JSON 文本
 */
export function formatDnrRulePreviewJson(dnr: DnrNativeRule): string {
  /** 脱敏后的动作对象（默认复用原引用，存在非空凭证时浅拷贝）。 */
  let previewAction: unknown = dnr.action;
  if (dnr.action.type === DnrRuleActionType.Redirect && dnr.action.redirect.transform !== undefined) {
    /** 原始 URL 变换配置。 */
    const transform = dnr.action.redirect.transform;
    /** 是否存在需脱敏的非空 `username`。 */
    const shouldMaskUsername =
      typeof transform.username === 'string' && transform.username.length > 0;
    /** 是否存在需脱敏的非空 `password`。 */
    const shouldMaskPassword =
      typeof transform.password === 'string' && transform.password.length > 0;
    if (shouldMaskUsername || shouldMaskPassword) {
      /** 脱敏后的 `URLTransform` 浅拷贝（保留原键顺序与 `""` 清空语义）。 */
      const redactedTransform = {
        ...transform,
        ...(shouldMaskUsername ? { username: MASKED_CREDENTIAL } : {}),
        ...(shouldMaskPassword ? { password: MASKED_CREDENTIAL } : {}),
      };
      previewAction = {
        ...dnr.action,
        redirect: {
          ...dnr.action.redirect,
          transform: redactedTransform,
        },
      };
    }
  }
  /** 省略内部托管 `id` 后的顶层预览对象（键顺序与 UI Level 1 一致：`condition` → `action` → `priority`）。 */
  const visibleRule = {
    condition: dnr.condition,
    action: previewAction,
    ...(dnr.priority !== undefined ? { priority: dnr.priority } : {}),
  };
  return JSON.stringify(visibleRule, null, 2);
}

/** `DnrRuleDocPopover` 组件属性。 */
interface DnrRuleDocPopoverProps {
  /** 气泡相对触发图标的垂直弹出方向；默认 `'bottom'`。 */
  placement?: 'top' | 'bottom';
  /** 气泡相对触发图标的水平对齐方式；默认 `'start'`，右侧窄分栏内采用 `'center'` 避免贴边溢出。 */
  align?: 'start' | 'center';
  /** 仅用于静态测试：默认是否渲染展开态气泡以断言文档链接。 */
  defaultOpen?: boolean;
}

/**
 * 「规则预览」旁的官方文档轻气泡按钮：
 * 全局 `HoverHint` 使用 `pointer-events-none` 无法点击内部链接，此处复用 `useDismissiblePopover`
 * 实现点击展开、点击外链 / 外部区域 / `Escape` 收起的交互式气泡。
 * @param props 气泡弹出方向、水平对齐方式与可选测试初始展开态
 * @returns 文档说明图标按钮与浮层元素
 */
export function DnrRuleDocPopover({
  placement = 'bottom',
  align = 'start',
  defaultOpen = false,
}: DnrRuleDocPopoverProps) {
  /** 国际化翻译函数。 */
  const { t } = useTranslation();
  /** 气泡 DOM ID，供 `aria-controls` 关联。 */
  const popoverId = useId();
  /** 外部点击与捕获阶段 `Escape` 收起控制。 */
  const { open, triggerRef, toggle, close } = useDismissiblePopover();
  /** 延迟关闭气泡的定时器引用，避免外链点击时同步卸载 `<a>` 影响新标签页导航。 */
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** 实际是否展开气泡（兼容静态测试断言）。 */
  const isOpen = open || defaultOpen;

  useEffect(() => () => clearTimeout(closeTimerRef.current), []);

  /** 在浏览器完成外链默认跳转后于下一宏任务收起气泡。 */
  const handleLinkClick = (): void => {
    clearTimeout(closeTimerRef.current);
    closeTimerRef.current = setTimeout(close, 0);
  };

  return (
    <div ref={triggerRef} className="relative inline-flex shrink-0 items-center">
      <button
        type="button"
        data-dnr-rule-doc-trigger=""
        aria-label={t('ruleEditor.jsonPreview.docHintTrigger')}
        aria-expanded={isOpen}
        aria-controls={popoverId}
        onClick={(event) => {
          event.stopPropagation();
          toggle();
        }}
        className="inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full p-0.5 text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Info aria-hidden="true" className="size-3" />
      </button>
      {isOpen && (
        <div
          id={popoverId}
          role="dialog"
          aria-label={t('ruleEditor.jsonPreview.docHintTrigger')}
          className={cn(
            'absolute z-40 w-60 space-y-1.5 rounded-md border border-border bg-popover p-2.5 text-left text-[11px] font-normal leading-snug text-popover-foreground shadow-md',
            align === 'center' ? 'left-1/2 -translate-x-1/2' : 'left-0',
            placement === 'top' ? 'bottom-full mb-1.5' : 'top-full mt-1.5',
          )}
        >
          <p>{t('ruleEditor.jsonPreview.docHint')}</p>
          <a
            href={DNR_RULE_DOC_URL}
            target="_blank"
            rel="noopener noreferrer"
            onClick={handleLinkClick}
            className="inline-flex items-center gap-1 font-medium text-primary underline-offset-2 hover:underline"
          >
            <span>{t('ruleEditor.jsonPreview.docLinkLabel')}</span>
            <ExternalLink aria-hidden="true" className="size-3 shrink-0" />
          </a>
        </div>
      )}
    </div>
  );
}

/** `DnrRuleJsonPreview` 组件属性。 */
interface DnrRuleJsonPreviewProps {
  /** 归一化后的原生 DNR 规则对象。 */
  dnr: DnrNativeRule;
  /** 目标规则集（`dynamic` 或 `session`）。 */
  target: DnrRuleTarget;
  /** 传入时表示处于右侧停靠分栏态，在头部右侧展示「收起分栏」按钮。 */
  onCloseSplit?: () => void;
  /** 附加到编辑器容器的样式类。 */
  className?: string;
}

/**
 * 实时只读 `chrome.declarativeNetRequest.Rule` 规则预览：复用 `CodeEditor(readOnly)`，
 * 展示「规则预览」标题、可点击官方文档轻气泡、`Dynamic` / `Session` 目标池徽标、
 * 等宽防抖动复制按钮及可选的「收起分栏」按钮。
 * @param props 原生 DNR 对象、目标规则集、关闭分栏回调与附加样式类
 * @returns 只读规则预览元素
 */
export function DnrRuleJsonPreview({
  dnr,
  target,
  onCloseSplit,
  className,
}: DnrRuleJsonPreviewProps) {
  /** 国际化翻译函数。 */
  const { t } = useTranslation();
  /** 是否处于「已复制」短暂反馈态。 */
  const [copied, setCopied] = useState(false);
  /** 清除「已复制」状态的定时器引用。 */
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(timerRef.current), []);

  /** 格式化后的脱敏 JSON 文本（预览与一键复制共用，避免泄漏导入凭证）。 */
  const jsonText = useMemo(() => formatDnrRulePreviewJson(dnr), [dnr]);

  /** 将当前脱敏 JSON 复制到剪贴板。 */
  const handleCopy = (): void => {
    void navigator.clipboard
      ?.writeText(jsonText)
      .then(() => {
        setCopied(true);
        clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => setCopied(false), COPY_FEEDBACK_MS);
      })
      .catch(() => undefined);
  };

  /** 是否为会话级规则。 */
  const isSession = target === DnrRuleTarget.Session;

  return (
    <CodeEditor
      language="json"
      value={jsonText}
      readOnly
      ariaLabel={t('ruleEditor.jsonPreview.ariaLabel')}
      className={className}
      headerStart={
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-xs font-medium text-foreground">
            {t('ruleEditor.jsonPreview.title')}
          </span>
          <DnrRuleDocPopover placement="bottom" align={onCloseSplit ? 'center' : 'start'} />
          <Badge
            variant={isSession ? 'outline' : 'muted'}
            className="shrink-0 px-1.5 py-0 text-[10px]"
          >
            {isSession
              ? t('ruleEditor.dnr.target.session')
              : t('ruleEditor.dnr.target.dynamic')}
          </Badge>
        </div>
      }
      headerEnd={
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-grid cursor-pointer items-center rounded px-1.5 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {/* 关键步骤：使用 inline-grid 同格叠加两态文案并以 invisible 占位，消除复制状态切换时的按钮宽度跳动。 */}
            <span
              aria-hidden={copied || undefined}
              className={cn(
                'col-start-1 row-start-1 inline-flex items-center justify-center gap-1 whitespace-nowrap',
                copied && 'invisible',
              )}
            >
              <Copy aria-hidden="true" className="size-3 shrink-0" />
              <span>{t('ruleEditor.jsonPreview.copy')}</span>
            </span>
            <span
              aria-hidden={!copied || undefined}
              className={cn(
                'col-start-1 row-start-1 inline-flex items-center justify-center gap-1 whitespace-nowrap text-success',
                !copied && 'invisible',
              )}
            >
              <Check aria-hidden="true" className="size-3 shrink-0" />
              <span>{t('ruleEditor.jsonPreview.copied')}</span>
            </span>
          </button>
          {onCloseSplit && (
            <button
              type="button"
              data-dnr-preview-close-split=""
              onClick={onCloseSplit}
              aria-label={t('ruleEditor.jsonPreview.closeSplit')}
              title={t('ruleEditor.jsonPreview.closeSplit')}
              className="inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <PanelRightClose aria-hidden="true" className="size-3 shrink-0" />
              <span>{t('ruleEditor.jsonPreview.closeSplit')}</span>
            </button>
          )}
        </div>
      }
    />
  );
}
