import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { Check, ChevronDown, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { DNR_TAB_ID_NONE } from '@req-freedom/shared';
import { AlertBanner } from '@/components/ui/alert-banner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useDismissiblePopover } from '@/lib/hooks/use-dismissible-popover';
import type { ValidationError } from '@/lib/rule-validation';
import { queryAllTabs } from '@/lib/scope';
import { FieldRow } from '../shared/FieldRow';
import { TokenListInput } from '../shared/TokenListInput';
import { DnrFieldKey } from './DnrSchemaNode';
import { getPrefixFieldError } from './dnr-error-paths';
import { isValidTabIdToken, parseTabIdToken, type DnrDraftSlots } from './useDnrRuleDraft';

/** 当前浏览器打开的单个标签页快照。 */
interface OpenTabOption {
  /** 标签页数字 ID。 */
  id: number;
  /** 展示标题。 */
  title: string;
  /** 标签页 URL。 */
  url?: string;
}

/** 单个标签页多选下拉输入属性（类 Ant Design `<Select mode="tags">` 交互）。 */
interface DnrTabIdFieldProps {
  /** 输入框 DOM ID。 */
  id: string;
  /** 真实 DNR JSON 字段键名（`tabIds` 或 `excludedTabIds`）。 */
  fieldKey: 'tabIds' | 'excludedTabIds';
  /** 字段标签。 */
  label: string;
  /** 字段说明气泡。 */
  hint: string;
  /** 当前标签页 ID 原始文本列表。 */
  tokens: readonly string[];
  /** 列表变更回调。 */
  onChange: (next: string[]) => void;
  /** 当前打开的全部标签页列表。 */
  openTabs: readonly OpenTabOption[];
  /** 是否正在加载标签页列表。 */
  loadingTabs: boolean;
  /** 刷新标签页列表回调。 */
  onRefreshTabs: () => void;
  /** 提交校验错误文案。 */
  error?: string;
  /** 滚动锚点引用。 */
  fieldRef: (element: HTMLElement | null) => void;
  /** 仅用于静态测试：初始是否渲染展开态下拉列表。 */
  forceDropdownOpen?: boolean;
}

/** 非标签页请求哨兵 ID 的字符串形式（`"-1"`）。 */
const TAB_ID_NONE_TOKEN = String(DNR_TAB_ID_NONE);

/**
 * 按搜索关键字实时过滤置顶 `-1` 非标签页选项与已打开标签页列表（支持 `#id`、标题、URL 与关键字）。
 * @param query 当前输入框临时搜索文本
 * @param openTabs 已打开的标签页快照列表
 * @param nonTabKeywords 匹配 `-1` 非标签页选项的本地化关键字列表
 * @returns 是否展示置顶 `-1` 选项及命中的标签页子集
 */
export function filterTabSelectOptions(
  query: string,
  openTabs: readonly OpenTabOption[],
  nonTabKeywords: readonly string[],
): { showNonTab: boolean; matchedTabs: OpenTabOption[] } {
  /** 归一化后的小写搜索关键字。 */
  const normalized = query.trim().toLowerCase();
  if (normalized === '') {
    return { showNonTab: true, matchedTabs: [...openTabs] };
  }
  /** 置顶 `-1`（`TAB_ID_NONE`）选项是否命中关键字。 */
  const showNonTab = [TAB_ID_NONE_TOKEN, `#${TAB_ID_NONE_TOKEN}`, 'tab_id_none', ...nonTabKeywords].some(
    (keyword) => keyword.toLowerCase().includes(normalized),
  );
  /** 命中的已打开标签页列表。 */
  const matchedTabs = openTabs.filter((tab) => {
    /** 标签 ID 文本。 */
    const idStr = String(tab.id);
    return (
      idStr.includes(normalized) ||
      `#${idStr}`.includes(normalized) ||
      tab.title.toLowerCase().includes(normalized) ||
      (tab.url?.toLowerCase().includes(normalized) ?? false)
    );
  });
  return { showNonTab, matchedTabs };
}

/**
 * 单个 DNR `tabIds` / `excludedTabIds` 多选下拉标签控件（参考 Ant Design `<Select mode="tags">`）：
 * - 输入框右侧集成下拉箭头（展开旋转 180°），聚焦/输入/点击箭头弹出浮动多选面板；
 * - `-1`（非标签页请求）置顶展示在下拉列表内，点击选项多选/取消后保持下拉展开；
 * - 支持按 `#id` / 标题 / URL / `-1` 关键字实时过滤，也支持手填整数 ID 按 Enter / 逗号 / 粘贴生成标签；
 * - 关闭 `commitOnBlur`，避免输入搜索关键词后失焦误生成非法红标。
 * @param props 字段键名、标签、当前列表、已打开标签页快照与回调
 * @returns 多选下拉标签页 ID 编辑字段元素
 */
function DnrTabIdField({
  id,
  fieldKey,
  label,
  hint,
  tokens,
  onChange,
  openTabs,
  loadingTabs,
  onRefreshTabs,
  error,
  fieldRef,
  forceDropdownOpen = false,
}: DnrTabIdFieldProps) {
  /** 国际化翻译函数。 */
  const { t } = useTranslation();
  /** 下拉列表 DOM ID，供 `aria-controls` 关联。 */
  const listboxId = `${id}-listbox`;
  /** 临时输入/过滤关键字（关闭弹层时自动清空）。 */
  const [searchText, setSearchText] = useState('');
  /** 浮动多选面板的外部点击与捕获阶段 `Escape` 关闭控制。 */
  const { open, triggerRef, openPopover, toggle, close } = useDismissiblePopover({
    onClose: () => setSearchText(''),
  });
  /** 实际是否展示下拉面板（兼容静态测试断言）。 */
  const isDropdownOpen = open || forceDropdownOpen;
  /** `tabId -> OpenTabOption` 快速查找表。 */
  const tabMap = useMemo(() => new Map(openTabs.map((tab) => [tab.id, tab])), [openTabs]);
  /** `-1` 置顶选项本地化主文案。 */
  const nonTabOptionLabel = t('ruleEditor.dnr.tabs.nonTabOption');
  /** `-1` 芯片简短标签。 */
  const nonTabShortLabel = t('ruleEditor.dnr.tabs.nonTabShort');
  /** 过滤后的置顶 `-1` 可见性与已打开标签页列表。 */
  const { showNonTab, matchedTabs } = useMemo(
    () => filterTabSelectOptions(searchText, openTabs, [nonTabOptionLabel, nonTabShortLabel]),
    [searchText, openTabs, nonTabOptionLabel, nonTabShortLabel],
  );
  /** `-1` 非标签页请求是否已选中。 */
  const isNonTabSelected = tokens.includes(TAB_ID_NONE_TOKEN);

  /** 幂等展开下拉面板；首次展开且列表为空且未在加载时主动拉取标签页。 */
  const ensureDropdownOpen = (): void => {
    openPopover();
    if (!open && openTabs.length === 0 && !loadingTabs) {
      onRefreshTabs();
    }
  };

  /** 点击右侧下拉箭头时切换展开态，展开且无数据且未在加载时触发刷新。 */
  const handleToggleDropdown = (): void => {
    /** 切换后的目标展开态。 */
    const nextOpen = !open;
    toggle();
    if (nextOpen && openTabs.length === 0 && !loadingTabs) {
      onRefreshTabs();
    }
  };

  /**
   * 勾选或取消单个标签页 token（操作后保持下拉展开以便连续多选，并清空搜索词）。
   * @param token 标签页 ID 字符串（支持 `"-1"`）
   */
  const toggleToken = (token: string): void => {
    if (tokens.includes(token)) {
      onChange(tokens.filter((item) => item !== token));
    } else {
      onChange([...tokens, token]);
    }
    if (searchText !== '') {
      setSearchText('');
    }
  };

  /** 下拉内是否没有任何匹配项可展示。 */
  const hasAnyOption = showNonTab || matchedTabs.length > 0;

  return (
    <FieldRow
      layout="vertical"
      label={label}
      badge={
        <>
          <DnrFieldKey name={fieldKey} />
          <Badge variant="outline" className="px-1.5 py-0 text-[10px]">
            {t('ruleEditor.dnr.target.session')}
          </Badge>
        </>
      }
      htmlFor={id}
      hint={hint}
      error={error}
      ref={fieldRef}
    >
      <div
        ref={triggerRef}
        onBlur={(event) => {
          /** 失焦后焦点即将移入的目标节点。 */
          const nextFocusTarget = event.relatedTarget as Node | null;
          if (open && !triggerRef.current?.contains(nextFocusTarget)) {
            close();
          }
        }}
        className="relative w-full"
      >
        <TokenListInput
          id={id}
          value={tokens}
          onChange={onChange}
          commitOnBlur={false}
          invalid={Boolean(error)}
          showTokenErrorHint={!error}
          placeholder={t('ruleEditor.dnr.tabs.inputPlaceholder')}
          inputValue={searchText}
          onInputValueChange={(next) => {
            setSearchText(next);
            if (next.length > 0) {
              ensureDropdownOpen();
            }
          }}
          onInputFocus={ensureDropdownOpen}
          onContainerClick={ensureDropdownOpen}
          inputRole="combobox"
          inputAriaExpanded={isDropdownOpen}
          inputAriaControls={listboxId}
          validateToken={(token) =>
            isValidTabIdToken(token) ? null : t('ruleEditor.validation.dnrTabIdInvalid')
          }
          renderToken={(token) => {
            /** 解析后的数字 ID。 */
            const parsed = parseTabIdToken(token);
            if (parsed === DNR_TAB_ID_NONE) {
              return `${TAB_ID_NONE_TOKEN} · ${nonTabShortLabel}`;
            }
            /** 对应的存活标签页信息。 */
            const matchedTab = Number.isSafeInteger(parsed) ? tabMap.get(parsed) : undefined;
            if (matchedTab) {
              return `#${parsed} · ${matchedTab.title}`;
            }
            return token;
          }}
          getRemoveLabel={(token) => t('ruleEditor.dnr.common.removeToken', { token })}
          suffix={
            <button
              type="button"
              data-dnr-tab-dropdown-trigger={fieldKey}
              aria-label={t('ruleEditor.dnr.tabs.pickOpenTabs')}
              title={t('ruleEditor.dnr.tabs.pickOpenTabs')}
              aria-expanded={isDropdownOpen}
              aria-controls={listboxId}
              onMouseDown={(event) => event.preventDefault()}
              onClick={(event) => {
                event.stopPropagation();
                handleToggleDropdown();
              }}
              className="inline-flex h-full min-h-6 w-7 cursor-pointer items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
              <ChevronDown
                aria-hidden="true"
                className={`size-3.5 transition-transform duration-150 ${
                  isDropdownOpen ? 'rotate-180' : ''
                }`}
              />
            </button>
          }
        />

        {isDropdownOpen && (
          <div
            tabIndex={-1}
            className="absolute left-0 top-full z-30 mt-1 w-full rounded-md border border-border bg-popover text-popover-foreground shadow-md outline-none"
          >
            <div className="flex items-center justify-between border-b border-border/80 px-2.5 py-1.5">
              <span className="text-[11px] font-medium text-muted-foreground">
                {t('ruleEditor.dnr.tabs.openTabsTitle')}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                className="h-6 px-1.5 text-[11px]"
                onMouseDown={(event) => event.preventDefault()}
                onClick={onRefreshTabs}
              >
                <RefreshCw className={`size-3 ${loadingTabs ? 'animate-spin' : ''}`} />
                {t('ruleEditor.scopeEditor.refresh')}
              </Button>
            </div>
            <div
              id={listboxId}
              role="listbox"
              aria-multiselectable="true"
              className="max-h-48 overflow-y-auto py-1"
            >
              {showNonTab && (
                <button
                  type="button"
                  role="option"
                  aria-selected={isNonTabSelected}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => toggleToken(TAB_ID_NONE_TOKEN)}
                  className={`flex w-full cursor-pointer items-center gap-2 px-2.5 py-1.5 text-left transition-colors ${
                    isNonTabSelected
                      ? 'bg-primary/10 text-foreground'
                      : 'hover:bg-accent/70 hover:text-accent-foreground'
                  }`}
                >
                  <Check
                    aria-hidden="true"
                    className={`size-3.5 shrink-0 ${
                      isNonTabSelected ? 'text-primary' : 'text-transparent'
                    }`}
                  />
                  <code className="shrink-0 font-mono text-[11px] text-muted-foreground">
                    {TAB_ID_NONE_TOKEN}
                  </code>
                  <span className="min-w-0 flex-1 truncate text-xs font-medium">
                    {nonTabOptionLabel}
                  </span>
                </button>
              )}

              {showNonTab && (matchedTabs.length > 0 || (loadingTabs && openTabs.length === 0)) && (
                <div className="my-1 h-px bg-border/60" aria-hidden="true" />
              )}

              {loadingTabs && openTabs.length === 0 ? (
                <p className="px-3 py-2.5 text-center text-xs text-muted-foreground">
                  {t('ruleEditor.scopeEditor.loading')}
                </p>
              ) : !hasAnyOption ? (
                <p className="px-3 py-2.5 text-center text-xs text-muted-foreground">
                  {t('ruleEditor.scopeEditor.noOptions')}
                </p>
              ) : (
                matchedTabs.map((tab) => {
                  /** 标签页 ID 的字符串表示。 */
                  const token = String(tab.id);
                  /** 当前标签页是否已被选中。 */
                  const selected = tokens.includes(token);
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => toggleToken(token)}
                      className={`flex w-full cursor-pointer items-center gap-2 px-2.5 py-1.5 text-left transition-colors ${
                        selected
                          ? 'bg-primary/10 text-foreground'
                          : 'hover:bg-accent/70 hover:text-accent-foreground'
                      }`}
                    >
                      <Check
                        aria-hidden="true"
                        className={`size-3.5 shrink-0 ${
                          selected ? 'text-primary' : 'text-transparent'
                        }`}
                      />
                      <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                        #{tab.id}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-xs" title={tab.url ?? tab.title}>
                        {tab.title}
                      </span>
                      {tab.url && (
                        <span className="max-w-[40%] shrink-0 truncate font-mono text-[10px] text-muted-foreground">
                          {tab.url}
                        </span>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>
    </FieldRow>
  );
}

/** `DnrTabConditionCard` 组件属性。 */
interface DnrTabConditionCardProps {
  /** 当前 DNR 全槽位草稿。 */
  slots: DnrDraftSlots;
  /** 局部更新槽位状态。 */
  patchSlots: (patch: Partial<DnrDraftSlots>) => void;
  /** 当前提交/外部校验错误。 */
  error: ValidationError | null;
  /** 注册滚动定位锚点的工厂。 */
  registerField: (key: string) => (element: HTMLElement | null) => void;
  /** 仅用于静态测试：强制展开 `tabIds` 下拉以断言 `-1` 置顶项。 */
  defaultTabIdsDropdownOpen?: boolean;
}

/**
 * DNR `condition` 下的 `tabIds` 与 `excludedTabIds` 直接字段（严格扁平 Level 2，无额外外框）：
 * 集成 Ant Design 风格多选下拉（`-1` 置顶于下拉内），并合并展示紧凑的单行会话级与日志边界提示。
 * @param props 槽位状态、变更回调与校验错误
 * @returns 扁平的 Level 2 标签页条件字段片段
 */
export function DnrTabConditionCard({
  slots,
  patchSlots,
  error,
  registerField,
  defaultTabIdsDropdownOpen = false,
}: DnrTabConditionCardProps) {
  /** 国际化翻译函数。 */
  const { t } = useTranslation();
  /** 控件 DOM ID 前缀。 */
  const idPrefix = useId();
  /** 当前浏览器已打开的标签页快照（仅在客户端展开「全部字段」挂载后查询，SSR 安全）。 */
  const [openTabs, setOpenTabs] = useState<OpenTabOption[]>([]);
  /** 是否正在查询标签页。 */
  const [loadingTabs, setLoadingTabs] = useState(false);

  /** 查询当前打开的全部标签页。 */
  const refreshTabs = useCallback(async (): Promise<void> => {
    setLoadingTabs(true);
    try {
      /** 浏览器返回的全部标签页。 */
      const tabs = await queryAllTabs();
      setOpenTabs(
        tabs
          .filter((tab): tab is typeof tab & { id: number } => tab.id !== undefined)
          .map((tab) => ({
            id: tab.id,
            title:
              tab.title?.trim() ||
              tab.url ||
              t('ruleEditor.scopeEditor.unnamedTab', { id: tab.id }),
            url: tab.url,
          })),
      );
    } catch {
      setOpenTabs([]);
    } finally {
      setLoadingTabs(false);
    }
  }, [t]);

  useEffect(() => {
    void refreshTabs();
  }, [refreshTabs]);

  /** `tabIds` 提交错误文案。 */
  const tabIdsError = getPrefixFieldError(error, ['dnr.condition.tabIds']);
  /** `excludedTabIds` 提交错误文案。 */
  const excludedTabIdsError = getPrefixFieldError(error, ['dnr.condition.excludedTabIds']);

  return (
    <>
      <div
        data-dnr-level={2}
        data-dnr-field="condition.tabIds"
        className="border-t border-border/50 pt-3.5"
      >
        <DnrTabIdField
          id={`${idPrefix}-tab-ids`}
          fieldKey="tabIds"
          label={t('ruleEditor.dnr.tabs.tabIdsLabel')}
          hint={t('ruleEditor.dnr.tabs.tabIdsHint')}
          tokens={slots.tabIdTokens}
          onChange={(tabIdTokens) => patchSlots({ tabIdTokens })}
          openTabs={openTabs}
          loadingTabs={loadingTabs}
          onRefreshTabs={() => void refreshTabs()}
          error={tabIdsError}
          fieldRef={registerField('dnr.condition.tabIds')}
          forceDropdownOpen={defaultTabIdsDropdownOpen}
        />
      </div>

      <div
        data-dnr-level={2}
        data-dnr-field="condition.excludedTabIds"
        className="space-y-2 border-t border-border/50 pt-3.5"
      >
        <DnrTabIdField
          id={`${idPrefix}-excluded-tab-ids`}
          fieldKey="excludedTabIds"
          label={t('ruleEditor.dnr.tabs.excludedTabIdsLabel')}
          hint={t('ruleEditor.dnr.tabs.excludedTabIdsHint')}
          tokens={slots.excludedTabIdTokens}
          onChange={(excludedTabIdTokens) => patchSlots({ excludedTabIdTokens })}
          openTabs={openTabs}
          loadingTabs={loadingTabs}
          onRefreshTabs={() => void refreshTabs()}
          error={excludedTabIdsError}
          fieldRef={registerField('dnr.condition.excludedTabIds')}
        />
        <AlertBanner variant="warning">{t('ruleEditor.dnr.tabs.sessionNotice')}</AlertBanner>
      </div>
    </>
  );
}
