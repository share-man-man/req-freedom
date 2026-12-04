import { useCallback, useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { Check, RefreshCw } from 'lucide-react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import type { RuleScope, ScopeTarget } from '@req-freedom/shared';
import { RuleScopeType } from '@req-freedom/shared';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useLabels } from '@/utils/labels';
import { queryAllTabs } from '@/utils/scope';

/** 作用域选择器里一个可勾选的目标对象。 */
interface ScopeOption {
  /** 目标对象的浏览器运行时 ID（tabId / windowId / tabGroup id）。 */
  id: number;
  /** 展示标签。 */
  label: string;
  /** 次要说明（如 URL、标签页数、分组颜色）。 */
  hint?: string;
}

/** ScopeEditor 组件属性。 */
interface ScopeEditorProps {
  /** 当前作用域条件；undefined 表示全部标签页（不限制）。 */
  value?: RuleScope;
  /** 目标列表是否标红（校验失败）。 */
  invalid?: boolean;
  /** 作用域变更回调；传 undefined 表示不限制。 */
  onChange: (value: RuleScope | undefined) => void;
}

/**
 * 加载指定作用域类型当前可选的目标对象。
 * @param t 当前语言下的翻译函数
 * @param type 作用域类型
 * @returns 当前打开的标签页 / 窗口 / 标签组选项列表
 */
async function loadScopeOptions(t: TFunction, type: RuleScopeType): Promise<ScopeOption[]> {
  if (type === RuleScopeType.Tab) {
    /** 当前全部标签页。 */
    const tabs = await queryAllTabs();
    return tabs
      .filter((tab): tab is typeof tab & { id: number } => tab.id !== undefined)
      .map((tab) => ({
        id: tab.id,
        label: tab.title?.trim() || tab.url || t('ruleEditor.scopeEditor.unnamedTab', { id: tab.id }),
        hint: tab.url,
      }));
  }
  if (type === RuleScopeType.Window) {
    /** 当前全部窗口（含标签页以便统计数量）。 */
    const windows = await browser.windows.getAll({ populate: true });
    return windows
      .filter((win): win is typeof win & { id: number } => win.id !== undefined)
      .map((win, index) => ({
        id: win.id,
        label: t('ruleEditor.scopeEditor.windowLabel', { index: index + 1 }),
        hint: t('ruleEditor.scopeEditor.windowHint', {
          count: win.tabs?.length ?? 0,
          current: win.focused ? t('ruleEditor.scopeEditor.currentSuffix') : '',
        }),
      }));
  }
  if (type === RuleScopeType.TabGroup) {
    // tabGroups 在部分浏览器（如 Firefox）不可用，缺失时返回空列表
    if (!browser.tabGroups) {
      return [];
    }
    /** 当前全部标签组。 */
    const groups = await browser.tabGroups.query({});
    return groups.map((group) => ({
      id: group.id,
      label: group.title?.trim() || t('ruleEditor.scopeEditor.unnamedTabGroup'),
      hint: group.color,
    }));
  }
  return [];
}

/**
 * 作用域选择器：把规则的生效范围限定到具体的标签页 / 窗口 / 标签组。
 *
 * 编辑器是整页、没有「当前标签」上下文，故实时查询当前打开的对象供勾选；ID 是会话级的，
 * 已选但当前已关闭的目标仍保留展示并标注失效，方便用户识别与清理。
 * @param props 作用域条件、校验标红与变更回调
 */
export function ScopeEditor({ value, invalid, onChange }: ScopeEditorProps) {
  const { t } = useTranslation();
  /** 各枚举展示名映射。 */
  const labels = useLabels();
  /** 当前作用域类型（缺省为全部标签页）。 */
  const type = value?.type ?? RuleScopeType.AllTabs;
  /** 当前已选目标对象。 */
  const targets = value?.targets ?? [];
  /** 当前类型下可选的目标对象。 */
  const [options, setOptions] = useState<ScopeOption[]>([]);
  /** 是否正在加载可选对象。 */
  const [loading, setLoading] = useState(false);

  /**
   * 加载某个作用域类型当前可选的目标对象。
   * @param nextType 作用域类型
   */
  const refresh = useCallback(
    async (nextType: RuleScopeType): Promise<void> => {
      if (nextType === RuleScopeType.AllTabs) {
        setOptions([]);
        return;
      }
      setLoading(true);
      try {
        setOptions(await loadScopeOptions(t, nextType));
      } catch {
        setOptions([]);
      } finally {
        setLoading(false);
      }
    },
    [t],
  );

  // 类型变化时重新拉取可选对象
  useEffect(() => {
    void refresh(type);
  }, [type, refresh]);

  /**
   * 切换作用域类型。
   * @param next 目标类型
   */
  const handleTypeChange = (next: string): void => {
    /** 切换后的作用域类型。 */
    const nextType = next as RuleScopeType;
    if (nextType === RuleScopeType.AllTabs) {
      onChange(undefined);
      return;
    }
    // 不同类型的 ID 空间不通用，切换类型时清空已选目标
    onChange({ type: nextType, targets: [] });
  };

  /**
   * 勾选 / 取消一个目标对象。
   * @param option 目标对象
   */
  const toggleTarget = (option: ScopeOption): void => {
    if (type === RuleScopeType.AllTabs) {
      return;
    }
    /** 该对象是否已选中。 */
    const exists = targets.some((target) => target.id === option.id);
    /** 切换后的目标列表。 */
    const nextTargets: ScopeTarget[] = exists
      ? targets.filter((target) => target.id !== option.id)
      : [...targets, { id: option.id, label: option.label }];
    onChange({ type, targets: nextTargets });
  };

  /** 当前可选对象的 ID 集合，用于识别已选但已关闭的目标。 */
  const availableIds = new Set(options.map((option) => option.id));
  /** 已选但当前不在可选列表里的目标（可能已关闭 / 失效）。 */
  const staleTargets = targets.filter((target) => !availableIds.has(target.id));
  /** 合并可选对象与失效已选目标后的展示行。 */
  const rows: Array<ScopeOption & { stale: boolean }> = [
    ...options.map((option) => ({ ...option, stale: false })),
    ...staleTargets.map((target) => ({
      id: target.id,
      label: target.label,
      hint: undefined,
      stale: true,
    })),
  ];

  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2">
        <Select value={type} onValueChange={handleTypeChange}>
          <SelectTrigger className="w-40 shrink-0">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {Object.values(RuleScopeType).map((scopeType) => (
              <SelectItem key={scopeType} value={scopeType}>
                {labels.RULE_SCOPE_TYPE_LABELS[scopeType]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {type !== RuleScopeType.AllTabs && (
          <Button
            type="button"
            variant="outline"
            size="icon"
            title={t('ruleEditor.scopeEditor.refresh')}
            onClick={() => void refresh(type)}
          >
            <RefreshCw className={`size-4 ${loading ? 'animate-spin' : ''}`} />
          </Button>
        )}
      </div>
      {type !== RuleScopeType.AllTabs && (
        <div
          className={`max-h-48 overflow-y-auto rounded-md border ${
            invalid ? 'border-destructive' : 'border-border'
          }`}
        >
          {loading && rows.length === 0 ? (
            <p className="px-3 py-4 text-center text-xs text-muted-foreground">
              {t('ruleEditor.scopeEditor.loading')}
            </p>
          ) : rows.length === 0 ? (
            <p className="px-3 py-4 text-center text-xs text-muted-foreground">
              {t('ruleEditor.scopeEditor.noOptions')}
            </p>
          ) : (
            rows.map((row) => {
              /** 该对象是否已选中。 */
              const selected = targets.some((target) => target.id === row.id);
              return (
                <button
                  key={row.id}
                  type="button"
                  onClick={() => toggleTarget(row)}
                  className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left transition-colors hover:bg-muted/50"
                >
                  <Check
                    className={`size-3.5 shrink-0 ${selected ? 'text-primary' : 'text-transparent'}`}
                  />
                  <span className="min-w-0 flex-1 truncate text-sm" title={row.hint ?? row.label}>
                    {row.label}
                  </span>
                  {row.stale ? (
                    <span className="shrink-0 text-[11px] text-warning">
                      {t('ruleEditor.scopeEditor.closed')}
                    </span>
                  ) : (
                    row.hint && (
                      <span className="max-w-[45%] shrink-0 truncate text-[11px] text-muted-foreground">
                        {row.hint}
                      </span>
                    )
                  )}
                </button>
              );
            })
          )}
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        {type === RuleScopeType.AllTabs
          ? t('ruleEditor.scopeEditor.allTabsHint')
          : t('ruleEditor.scopeEditor.limitedHint', {
              emptyHint: labels.RULE_SCOPE_EMPTY_HINTS[type],
            })}
      </p>
    </div>
  );
}
