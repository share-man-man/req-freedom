import {
  useId,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from 'react';
import { Plus, X } from 'lucide-react';
import { cn } from '@/lib/cn';

/** 启用逗号分隔时用于拆分粘贴文本的正则（匹配换行与英文逗号）。 */
const PASTE_SPLIT_WITH_COMMA_PATTERN = /[\r\n,]+/;

/** 关闭逗号分隔时用于拆分粘贴文本的正则（仅匹配换行）。 */
const PASTE_SPLIT_NEWLINE_ONLY_PATTERN = /[\r\n]+/;

/** `TokenListInput` 组件属性。 */
interface TokenListInputProps {
  /** 可选 DOM ID，绑定到内部文本输入框以支持 `Label htmlFor`。 */
  id?: string;
  /** 外层容器元素引用，用于校验失败时滚动定位。 */
  ref?: Ref<HTMLDivElement>;
  /** 当前已添加的标签值列表。 */
  value: readonly string[];
  /** 标签列表变更回调。 */
  onChange: (next: string[]) => void;
  /** 输入框为空时的占位提示文案。 */
  placeholder?: string;
  /** 输入框的无障碍标签。 */
  ariaLabel?: string;
  /** 是否禁用整个输入控件。 */
  disabled?: boolean;
  /** 外层容器是否标红（如提交校验失败）。 */
  invalid?: boolean;
  /** 是否在提交前对输入项执行 `trim()`；默认 `true`。 */
  trim?: boolean;
  /** 是否自动跳过重复项；默认 `true`。 */
  dedupe?: boolean;
  /** 是否按英文逗号拆分输入与粘贴内容；默认 `true`（含逗号的 Header 值可设为 `false`）。 */
  splitOnComma?: boolean;
  /** 输入框失焦时是否自动提交尚未按 Enter 的草稿文本；默认 `true`。 */
  commitOnBlur?: boolean;
  /** 是否允许添加并展示显式空字符串项 `""`（如 DNR `HeaderInfo.values: [""]`）；默认 `false`。 */
  allowEmpty?: boolean;
  /** 显式空字符串标签的展示文案；默认 `'""'`。 */
  emptyTokenLabel?: string;
  /** 允许空字符串时，快捷添加按钮的展示文案；默认 `'""'`。 */
  addEmptyLabel?: string;
  /** 快捷添加空字符串按钮的 `title` 提示。 */
  addEmptyTitle?: string;
  /** 可选的值归一化函数（在 `trim` 之后、去重之前执行，如域名转小写）。 */
  normalizeToken?: (raw: string) => string;
  /** 可选的单项校验函数；返回非空错误文案时对应标签标红。 */
  validateToken?: (token: string, index: number) => string | null | undefined;
  /** 是否在控件下方直接显示首个非法标签的错误文案；默认 `true`（外层已显示提交错误时可传 `false`）。 */
  showTokenErrorHint?: boolean;
  /** 自定义标签内容渲染器；缺省时展示原文本（空字符串展示 `emptyTokenLabel`）。 */
  renderToken?: (token: string, index: number) => ReactNode;
  /** 生成单个删除按钮无障碍标签的函数。 */
  getRemoveLabel?: (token: string) => string;
  /** 受控临时输入文本（用于联动外部下拉搜索过滤）；缺省时由组件内部维护。 */
  inputValue?: string;
  /** 临时输入文本变更回调。 */
  onInputValueChange?: (next: string) => void;
  /** 内部文本输入框获得焦点时触发（如展开下拉选项）。 */
  onInputFocus?: () => void;
  /** 点击输入条非按钮区域时触发（即使输入框已聚焦也会调用，便于重开已收起的下拉面板）。 */
  onContainerClick?: () => void;
  /** 固定展示在输入条最右侧的扩展节点（如多选下拉箭头按钮），多行换行时不随芯片折行。 */
  suffix?: ReactNode;
  /** 内部输入框可选的 ARIA 角色（如 `'combobox'`）。 */
  inputRole?: 'combobox';
  /** 内部输入框关联弹层的展开态（配合 `inputRole="combobox"`）。 */
  inputAriaExpanded?: boolean;
  /** 内部输入框关联弹层的 DOM ID（配合 `inputRole="combobox"`）。 */
  inputAriaControls?: string;
  /** 是否使用等宽字体展示标签与输入；默认 `true`。 */
  mono?: boolean;
  /** 附加到外层容器的样式类。 */
  className?: string;
  /** 附加到单个标签芯片的样式类。 */
  tokenClassName?: string;
  /** 附加到内部文本输入框的样式类。 */
  inputClassName?: string;
}

/**
 * 轻量多值标签输入框：支持 Enter / 逗号 / 粘贴换行拆分、自动去空白、可选去重、
 * 显式空字符串项（`allowEmpty`）、单项校验标红、单条删除与 Backspace 删除末项。
 * @param props 标签列表、分隔与去重选项、校验回调及样式类
 * @returns 渲染后的多值标签输入控件
 */
export function TokenListInput({
  id,
  ref,
  value,
  onChange,
  placeholder,
  ariaLabel,
  disabled = false,
  invalid = false,
  trim = true,
  dedupe = true,
  splitOnComma = true,
  commitOnBlur = true,
  allowEmpty = false,
  emptyTokenLabel = '""',
  addEmptyLabel = '""',
  addEmptyTitle,
  normalizeToken,
  validateToken,
  showTokenErrorHint = true,
  renderToken,
  getRemoveLabel,
  inputValue,
  onInputValueChange,
  onInputFocus,
  onContainerClick,
  suffix,
  inputRole,
  inputAriaExpanded,
  inputAriaControls,
  mono = true,
  className,
  tokenClassName,
  inputClassName,
}: TokenListInputProps) {
  /** 调用方未显式传入 `id` 时的兜底 DOM ID。 */
  const fallbackInputId = `${useId()}-token-input`;
  /** 内部文本输入框引用，供点击容器空白区时聚焦。 */
  const inputRef = useRef<HTMLInputElement>(null);
  /** 非受控模式下尚未提交为标签芯片的临时输入文本。 */
  const [uncontrolledDraftText, setUncontrolledDraftText] = useState('');
  /** 当前临时输入文本是否由外部受控管理。 */
  const isControlledInput = inputValue !== undefined;
  /** 当前生效的临时输入文本。 */
  const draftText = isControlledInput ? inputValue : uncontrolledDraftText;

  /**
   * 更新临时输入文本（兼容受控与非受控模式）。
   * @param next 新的输入文本
   */
  const setDraftText = (next: string): void => {
    if (!isControlledInput) {
      setUncontrolledDraftText(next);
    }
    onInputValueChange?.(next);
  };

  /**
   * 批量归一化并追加候选标签项。
   * @param rawItems 原始候选字符串列表
   * @param includeEmpty 是否允许把归一化后的空字符串写入列表
   */
  const appendTokens = (rawItems: readonly string[], includeEmpty = false): void => {
    if (disabled || rawItems.length === 0) {
      return;
    }
    /** 已有标签的副本，用于累加新项。 */
    const nextTokens = [...value];
    /** 用于 O(1) 去重判定的集合。 */
    const seen = dedupe ? new Set(value) : null;
    /** 是否有实际新增项，避免无意义触发 `onChange`。 */
    let changed = false;

    for (const rawItem of rawItems) {
      /** 去除首尾空白后的候选值。 */
      const trimmedItem = trim ? rawItem.trim() : rawItem;
      /** 经外部归一化函数处理后的最终值。 */
      const normalizedItem = normalizeToken ? normalizeToken(trimmedItem) : trimmedItem;
      if (normalizedItem === '' && !includeEmpty) {
        continue;
      }
      if (seen?.has(normalizedItem)) {
        continue;
      }
      nextTokens.push(normalizedItem);
      seen?.add(normalizedItem);
      changed = true;
    }

    if (changed) {
      onChange(nextTokens);
    }
  };

  /**
   * 提交当前输入框中的草稿文本并清空输入框。
   * @param sourceText 待提交文本，缺省使用当前 `draftText`
   */
  const commitDraft = (sourceText = draftText): void => {
    /** 拆分后的候选片段列表。 */
    const candidates = splitOnComma ? sourceText.split(',') : [sourceText];
    appendTokens(candidates, false);
    setDraftText('');
  };

  /**
   * 删除指定下标的标签项。
   * @param targetIndex 待删除标签在 `value` 中的下标
   */
  const removeAt = (targetIndex: number): void => {
    if (disabled) {
      return;
    }
    onChange(value.filter((_, currentIndex) => currentIndex !== targetIndex));
  };

  /**
   * 显式追加一个空字符串标签 `""`（仅 `allowEmpty` 开启时调用）。
   */
  const handleAddEmptyToken = (): void => {
    if (!allowEmpty || disabled) {
      return;
    }
    appendTokens([''], true);
    inputRef.current?.focus();
  };

  /**
   * 处理输入法确认后的 Enter、逗号分隔与空输入 Backspace 删末项。
   * @param event 键盘事件
   */
  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (disabled || event.nativeEvent.isComposing) {
      return;
    }
    if (event.key === 'Enter') {
      if (draftText.length > 0) {
        event.preventDefault();
        commitDraft(draftText);
      }
      return;
    }
    if (splitOnComma && event.key === ',') {
      event.preventDefault();
      if (draftText.length > 0) {
        commitDraft(draftText);
      }
      return;
    }
    if (event.key === 'Backspace' && draftText === '' && value.length > 0) {
      event.preventDefault();
      removeAt(value.length - 1);
    }
  };

  /**
   * 处理多行或含逗号文本粘贴，仅当包含分隔符时接管并批量拆分。
   * @param event 粘贴事件
   */
  const handlePaste = (event: ClipboardEvent<HTMLInputElement>): void => {
    if (disabled) {
      return;
    }
    /** 剪贴板中的纯文本内容。 */
    const pastedText = event.clipboardData.getData('text');
    /** 当前配置对应的粘贴拆分正则。 */
    const splitPattern = splitOnComma
      ? PASTE_SPLIT_WITH_COMMA_PATTERN
      : PASTE_SPLIT_NEWLINE_ONLY_PATTERN;
    if (!splitPattern.test(pastedText)) {
      return;
    }
    event.preventDefault();
    /** 合并已有草稿前缀后的待拆分文本，避免粘贴丢掉光标前输入。 */
    const combinedText = draftText ? `${draftText}\n${pastedText}` : pastedText;
    appendTokens(combinedText.split(splitPattern), false);
    setDraftText('');
  };

  /** 每个标签对应的校验错误文案列表。 */
  const tokenErrors = validateToken
    ? value.map((token, index) => validateToken(token, index) ?? null)
    : [];
  /** 首个非法标签的错误文案，用于行内即时提示。 */
  const firstTokenError = tokenErrors.find((message): message is string => Boolean(message)) ?? null;
  /** 外层容器是否应呈现错误边框。 */
  const hasInvalidState = invalid || firstTokenError !== null;
  /** 快捷添加空字符串按钮是否应禁用（开启去重且列表已含 `""` 时禁用）。 */
  const isAddEmptyDisabled = disabled || (dedupe && value.includes(''));

  /** 是否渲染右侧固定后缀槽位（如多选下拉触发箭头）。 */
  const hasSuffix = suffix !== undefined && suffix !== null;
  /** 芯片列表、文本输入框与可选空串按钮的主体内容。 */
  const tokenAndInputNodes = (
    <>
      {value.map((token, index) => {
        /** 当前标签的校验错误文案。 */
        const tokenError = tokenErrors[index] ?? null;
        /** 当前标签是否为显式空字符串。 */
        const isEmptyToken = token === '';
        /** 删除按钮的无障碍提示文案。 */
        const removeLabel = getRemoveLabel
          ? getRemoveLabel(token)
          : `Remove ${isEmptyToken ? emptyTokenLabel : token}`;

        return (
          // 标签允许在 dedupe=false 时出现重复值，故组合值与下标生成稳定 key
          <span
            key={`${token}-${index}`}
            title={tokenError ?? (isEmptyToken ? emptyTokenLabel : token)}
            aria-invalid={tokenError ? true : undefined}
            className={cn(
              'inline-flex max-w-full items-center gap-1 rounded border px-1.5 py-0.5 text-xs leading-tight',
              mono && 'font-mono',
              tokenError
                ? 'border-destructive/60 bg-destructive/10 text-destructive'
                : 'border-border bg-secondary text-secondary-foreground',
              isEmptyToken && !tokenError && 'border-dashed text-muted-foreground',
              tokenClassName,
            )}
          >
            <span className="min-w-0 truncate">
              {renderToken
                ? renderToken(token, index)
                : isEmptyToken
                  ? emptyTokenLabel
                  : token}
            </span>
            {!disabled && (
              <button
                type="button"
                aria-label={removeLabel}
                title={removeLabel}
                onMouseDown={(event) => event.preventDefault()}
                onClick={(event) => {
                  event.stopPropagation();
                  removeAt(index);
                }}
                className={cn(
                  'shrink-0 cursor-pointer rounded-sm p-0.5 transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
                  tokenError
                    ? 'text-destructive/80 hover:bg-destructive/15 hover:text-destructive'
                    : 'text-muted-foreground hover:bg-accent hover:text-destructive',
                )}
              >
                <X className="size-3" />
              </button>
            )}
          </span>
        );
      })}
      <input
        ref={inputRef}
        id={id ?? fallbackInputId}
        type="text"
        role={inputRole}
        aria-expanded={inputAriaExpanded}
        aria-controls={inputAriaControls}
        value={draftText}
        disabled={disabled}
        placeholder={value.length === 0 ? placeholder : undefined}
        aria-label={ariaLabel}
        aria-invalid={hasInvalidState || undefined}
        onFocus={onInputFocus}
        onChange={(event) => {
          /** 最新输入内容。 */
          const nextText = event.target.value;
          if (splitOnComma && nextText.includes(',')) {
            // 关键步骤：兼容直接输入或移动端键盘一次性注入英文逗号的场景，立即拆分前段并保留末尾草稿。
            /** 按逗号拆分后的全部片段。 */
            const parts = nextText.split(',');
            /** 最后一个逗号后尚未结束输入的尾部文本。 */
            const trailing = parts.pop() ?? '';
            appendTokens(parts, false);
            setDraftText(trailing);
            return;
          }
          setDraftText(nextText);
        }}
        onKeyDown={handleKeyDown}
        onPaste={handlePaste}
        onBlur={() => {
          if (commitOnBlur && draftText.length > 0) {
            commitDraft(draftText);
          }
        }}
        className={cn(
          'min-w-24 flex-1 bg-transparent px-1 py-0.5 text-xs text-foreground outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed',
          mono && 'font-mono',
          inputClassName,
        )}
      />
      {allowEmpty && !disabled && (
        <button
          type="button"
          disabled={isAddEmptyDisabled}
          title={addEmptyTitle}
          onMouseDown={(event) => event.preventDefault()}
          onClick={(event) => {
            event.stopPropagation();
            handleAddEmptyToken();
          }}
          className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-0.5 rounded border border-dashed border-border px-1.5 font-mono text-[11px] text-muted-foreground transition-colors hover:border-ring hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Plus className="size-3" />
          <span>{addEmptyLabel}</span>
        </button>
      )}
    </>
  );

  return (
    <div ref={ref} className="w-full min-w-0">
      <div
        onClick={(event) => {
          if (disabled) {
            return;
          }
          /** 点击目标对应的元素节点（兼容文本节点）。 */
          const targetElement =
            event.target instanceof Element ? event.target : (event.target as Node).parentElement;
          if (targetElement?.closest('button')) {
            return;
          }
          inputRef.current?.focus();
          onContainerClick?.();
        }}
        className={cn(
          'flex min-h-9 w-full items-center rounded-md border border-input bg-transparent px-2 py-1.5 text-sm shadow-sm transition-[color,box-shadow,border-color] focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/35',
          hasSuffix ? 'gap-1 pr-1' : 'flex-wrap gap-1.5',
          hasInvalidState &&
            'border-destructive ring-destructive/30 focus-within:border-destructive focus-within:ring-destructive/30',
          disabled ? 'cursor-not-allowed opacity-50' : 'cursor-text',
          className,
        )}
      >
        {hasSuffix ? (
          <>
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
              {tokenAndInputNodes}
            </div>
            <div className="flex shrink-0 items-center self-stretch">{suffix}</div>
          </>
        ) : (
          tokenAndInputNodes
        )}
      </div>
      {showTokenErrorHint && firstTokenError && (
        <p className="mt-1 text-xs text-destructive">{firstTokenError}</p>
      )}
    </div>
  );
}
