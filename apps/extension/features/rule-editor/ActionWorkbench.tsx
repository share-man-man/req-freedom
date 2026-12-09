import { useId } from 'react';
import { Check, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { PagePatchAction, PagePatchActionType } from '@req-freedom/shared';
import { InfoHint } from '@/components/ui/info-hint';
import { useLabels } from '@/lib/labels';
import type { ValidationError } from '@/lib/rule-validation';
import { ActionEditor } from './actions/ActionEditor';
import {
  describeAction,
  getActionDescriptions,
  getPagePatchActionSelectionGroups,
} from './describe-action';
import { hasActionPathError } from './page-patch/page-patch-error-paths';

/** `ActionWorkbench` 组件属性（专用于页面补丁通道）。 */
interface ActionWorkbenchProps {
  /** 当前已勾选的页面补丁动作类型列表。 */
  selectedTypes: readonly PagePatchActionType[];
  /** 全部页面补丁动作的表单值表（单一数据源）。 */
  actionValues: Readonly<Record<PagePatchActionType, PagePatchAction>>;
  /** 当前聚焦、正在配置的动作类型。 */
  focusedType: PagePatchActionType | null;
  /** 根据动作类型查询其在 `pagePatch` JSON 中的精确路径；未勾选时返回 `undefined`。 */
  getActionPath: (type: PagePatchActionType) => string | undefined;
  /** 是否展示高级字段（如 Mock `statusText`）。 */
  showAdvancedFields: boolean;
  /** 勾选 / 取消动作的回调。 */
  onToggle: (type: PagePatchActionType) => void;
  /** 切换聚焦动作的回调。 */
  onFocus: (type: PagePatchActionType) => void;
  /** 动作字段更新回调。 */
  onChange: (action: PagePatchAction) => void;
  /** 删除动作的回调。 */
  onRemove: (type: PagePatchActionType) => void;
  /** 当前校验错误。 */
  error: ValidationError | null;
  /** 注册字段滚动锚点的工厂。 */
  registerField: (key: string) => (element: HTMLElement | null) => void;
}

/**
 * 页面补丁动作工作台：保留左选右配主从布局，在左侧行内标注真实 `type` 字面量并汇总子字段错误高亮，
 * 在右侧透传精确 JSON 路径给各动作子表单。
 * @param props 工作台参数
 * @returns 页面补丁动作工作台元素
 */
export function ActionWorkbench({
  selectedTypes,
  actionValues,
  focusedType,
  getActionPath,
  showAdvancedFields,
  onToggle,
  onFocus,
  onChange,
  onRemove,
  error,
  registerField,
}: ActionWorkbenchProps) {
  /** 国际化翻译函数。 */
  const { t } = useTranslation();
  /** 各枚举展示名映射。 */
  const labels = useLabels();
  /** 当前语言下的页面补丁动作选择分组。 */
  const selectionGroups = getPagePatchActionSelectionGroups(t);
  /** 当前语言下各页面补丁动作的一句话说明。 */
  const actionDescriptions = getActionDescriptions(t);
  /** 当前工作台实例的唯一标识，隔离批量编辑场景下不同规则的原生 radio 分组。 */
  const workbenchId = useId();
  /** 当前聚焦的动作类型：优先沿用聚焦项（含未勾选预览），否则回退到首个已选动作。 */
  const activeType = focusedType ?? selectedTypes[0] ?? null;
  /** 当前聚焦项是否已勾选。 */
  const activeSelected = activeType !== null && selectedTypes.includes(activeType);
  /** 当前聚焦项在 `pagePatch` JSON 中的精确路径。 */
  const activePath = activeType ? getActionPath(activeType) : undefined;
  /** 右列展示的动作表单值；未勾选时以禁用态预览同一份表单值。 */
  const activeAction = activeType ? actionValues[activeType] : undefined;
  /** 页面补丁通道标题（用于空状态引导）。 */
  const groupTitle = t('ruleEditor.actionGroup.pagePatch.title');

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-[224px_1fr]">
      <div className="flex flex-col sm:border-r sm:border-border sm:pr-3">
        <div className="flex flex-col gap-3">
          {selectionGroups.map((selectionGroup, selectionGroupIndex) => (
            <div
              key={selectionGroup.title}
              role={selectionGroup.control === 'radio' ? 'radiogroup' : 'group'}
              aria-label={selectionGroup.title}
              className={selectionGroupIndex === 0 ? '' : 'border-t border-border pt-3'}
            >
              <div className="px-2 pb-1 text-[11px] font-medium text-muted-foreground">
                {selectionGroup.title}
              </div>
              <div className="flex flex-col gap-0.5">
                {selectionGroup.types.map((type) => {
                  /** 该动作是否已勾选。 */
                  const selected = selectedTypes.includes(type);
                  /** 该动作是否为当前聚焦项（含未勾选预览态）。 */
                  const active = type === activeType;
                  /** 该动作或其任意子字段是否存在校验错误。 */
                  const hasError = selected && hasActionPathError(error, getActionPath(type));
                  /** 当前选择控件所属的原生 radio/checkbox name。 */
                  const controlName = `${workbenchId}-action-choice-page-patch-${selectionGroupIndex}`;
                  /** 当前选择控件的唯一 id。 */
                  const controlId = `${controlName}-${type}`;
                  /** 当前分组是否为可组合多选。 */
                  const isCheckbox = selectionGroup.control === 'checkbox';
                  /** 动作名称按钮 id，供原生单选/多选框通过 aria-labelledby 关联而不触发点击联动。 */
                  const labelId = `${controlId}-label`;
                  return (
                    <div
                      key={type}
                      className={`group flex items-center rounded-md pr-1 transition-colors ${
                        active ? 'bg-primary/10' : 'hover:bg-muted/50'
                      }`}
                    >
                      <span className="relative ml-2.5 size-4 shrink-0">
                        <input
                          id={controlId}
                          type={selectionGroup.control}
                          name={controlName}
                          checked={selected}
                          aria-labelledby={labelId}
                          aria-invalid={hasError}
                          className={`peer absolute inset-0 size-4 cursor-pointer appearance-none border border-input bg-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 ${
                            isCheckbox
                              ? 'rounded-[3px] checked:border-primary checked:bg-primary'
                              : 'rounded-full checked:border-primary'
                          } ${hasError ? 'outline outline-2 outline-offset-1 outline-destructive' : ''}`}
                          onClick={() => {
                            if (!isCheckbox && selected) {
                              onFocus(type);
                            }
                          }}
                          onChange={() => onToggle(type)}
                        />
                        {isCheckbox ? (
                          <Check
                            className="pointer-events-none absolute inset-0.5 size-3 text-primary-foreground opacity-0 transition-opacity peer-checked:opacity-100"
                            strokeWidth={3}
                          />
                        ) : (
                          <span className="pointer-events-none absolute left-1/2 top-1/2 size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary opacity-0 transition-opacity peer-checked:opacity-100" />
                        )}
                      </span>
                      <button
                        type="button"
                        id={labelId}
                        onClick={() => onFocus(type)}
                        className="block min-w-0 cursor-pointer rounded-sm py-1.5 pl-1.5 pr-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <span
                          className={`block truncate text-sm font-medium leading-tight ${
                            hasError
                              ? 'text-destructive'
                              : selected
                                ? 'text-foreground'
                                : 'text-muted-foreground'
                          }`}
                        >
                          {labels.RULE_ACTION_TYPE_LABELS[type]}
                        </span>
                        <span className="block truncate font-mono text-[10px] leading-tight text-muted-foreground">
                          {type}
                        </span>
                      </button>
                      <InfoHint className="shrink-0" contentClassName="w-56">
                        {selected ? describeAction(t, actionValues[type]) : actionDescriptions[type]}
                      </InfoHint>
                      <span
                        aria-hidden="true"
                        onClick={() => onFocus(type)}
                        className="min-w-0 flex-1 cursor-pointer self-stretch"
                      />
                      {!isCheckbox && selected && (
                        <button
                          type="button"
                          title={t('ruleEditor.deleteAction', {
                            actionLabel: labels.RULE_ACTION_TYPE_LABELS[type],
                          })}
                          onClick={() => onRemove(type)}
                          className={`shrink-0 rounded p-1 text-muted-foreground transition-opacity hover:text-destructive ${
                            active ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                          }`}
                        >
                          <Trash2 className="size-3.5" />
                          <span className="sr-only">{t('ruleEditor.deleteActionSr')}</span>
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>
      {/* 右列：聚焦动作的参数编辑器（detail）；未勾选预览时表单置灰禁用，无聚焦项时给出引导 */}
      <div className="min-w-0">
        {activeAction ? (
          <ActionEditor
            key={activeAction.type}
            action={activeAction}
            actionPath={activePath}
            showAdvancedFields={showAdvancedFields}
            disabled={!activeSelected}
            error={error}
            registerField={registerField}
            onChange={onChange}
            innerRef={activeSelected && activePath ? registerField(activePath) : undefined}
          />
        ) : (
          <div className="flex h-full min-h-[120px] items-center justify-center text-center text-xs text-muted-foreground">
            {t('ruleEditor.selectActionHint', { groupTitle })}
          </div>
        )}
      </div>
    </div>
  );
}
