import { useId } from 'react';
import { Check, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { actionFieldKey } from '@req-freedom/core';
import type { RuleAction } from '@req-freedom/shared';
import { RuleActionType, RuleExecutionChannel } from '@req-freedom/shared';
import { InfoHint } from '@/components/ui/info-hint';
import { useLabels } from '@/utils/labels';
import { ActionEditor } from './actions/ActionEditor';
import { describeAction, getActionDescriptions, getActionGroups } from './describe-action';

/** ActionWorkbench 组件属性。 */
interface ActionWorkbenchProps {
  /** 当前已勾选的动作类型列表。 */
  selectedTypes: readonly RuleActionType[];
  /** 全部动作的表单值表（单一数据源）。 */
  actionValues: Readonly<Record<RuleActionType, RuleAction>>;
  /** 当前聚焦、正在配置的动作类型。 */
  focusedType: RuleActionType | null;
  /** 左栏当前展示的动作页签。 */
  channelTab: RuleExecutionChannel;
  /** 切换动作页签的回调。 */
  onChannelTab: (channel: RuleExecutionChannel) => void;
  /** 勾选 / 取消动作的回调。 */
  onToggle: (type: RuleActionType) => void;
  /** 切换聚焦动作的回调。 */
  onFocus: (type: RuleActionType) => void;
  /** 动作字段更新回调。 */
  onChange: (action: RuleAction) => void;
  /** 删除动作的回调。 */
  onRemove: (type: RuleActionType) => void;
  /** 当前校验错误定位的字段 key。 */
  errorField?: string;
  /** 当前校验错误文案。 */
  errorMessage?: string;
  /** 注册字段滚动锚点的工厂。 */
  registerField: (key: string) => (element: HTMLElement | null) => void;
}

/**
 * 动作工作台：左列把「选择器」与「动作浏览/配置 master」合二为一——按作用范围分组列出全部动作，
 * 单选与多选统一为仅点击表单控件本身才变更勾选态，点击任意行仅切换当前查看的选项（未勾选时右列以禁用态预览配置）。
 * @param props 工作台参数
 */
export function ActionWorkbench({
  selectedTypes,
  actionValues,
  focusedType,
  channelTab,
  onChannelTab,
  onToggle,
  onFocus,
  onChange,
  onRemove,
  errorField,
  errorMessage,
  registerField,
}: ActionWorkbenchProps) {
  const { t } = useTranslation();
  /** 各枚举展示名映射。 */
  const labels = useLabels();
  /** 当前语言下的动作分组元信息。 */
  const actionGroups = getActionGroups(t);
  /** 当前语言下各动作的一句话说明。 */
  const actionDescriptions = getActionDescriptions(t);
  /** 当前工作台实例的唯一标识，隔离批量编辑场景下不同规则的原生 radio 分组。 */
  const workbenchId = useId();
  /** 当前 tab 对应的动作分组。 */
  const currentGroup =
    actionGroups.find((group) => group.channel === channelTab) ?? actionGroups[0];
  /** 当前 tab 内聚焦的动作类型：优先沿用当前 tab 内的聚焦项（含未勾选预览），否则回退到当前 tab 首个已选动作。 */
  const activeType =
    focusedType && currentGroup.types.includes(focusedType)
      ? focusedType
      : selectedTypes.find((type) => currentGroup.types.includes(type)) ?? null;
  /** 当前聚焦项是否已勾选。 */
  const activeSelected = activeType !== null && selectedTypes.includes(activeType);
  /** 右列展示的动作表单值；未勾选时以禁用态预览同一份表单值。 */
  const activeAction = activeType ? actionValues[activeType] : undefined;
  /** 聚焦动作的校验错误文案；仅已勾选动作显示错误。 */
  const activeError =
    activeSelected && activeType && errorField === actionFieldKey(activeType)
      ? errorMessage
      : undefined;

  return (
    <div className="rounded-lg border border-border">
      {/* 动作 tab：横跨整个面板作为标题头，网络层 / 页面内补丁二选一 */}
      <div className="flex gap-1 border-b border-border px-2 pt-2">
        {actionGroups.map((group) => {
          /** 该通道是否为当前 tab。 */
          const activeTab = group.channel === channelTab;
          /** 选中动作落在「另一个（非当前）」通道时，用小圆点提示选择在别的 tab。 */
          const hasSelection =
            !activeTab && selectedTypes.some((type) => group.types.includes(type));
          // 说明气泡的触发器是按钮，不能嵌在 tab 按钮内，故拆成「切换按钮 + 气泡」两个兄弟节点
          return (
            <div key={group.channel} className="relative flex items-center gap-1.5 pr-3">
              <button
                type="button"
                onClick={() => onChannelTab(group.channel)}
                className={`py-1.5 pl-3 text-xs font-medium transition-colors ${
                  activeTab
                    ? 'text-foreground'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {group.title}
              </button>
              <InfoHint contentClassName="space-y-1">
                <span className="block">{group.hint}</span>
                <span className="block text-muted-foreground">{group.note}</span>
              </InfoHint>
              {hasSelection && <span className="size-1.5 rounded-full bg-primary" />}
              {activeTab && <span className="absolute inset-x-0 -bottom-px h-0.5 bg-primary" />}
            </div>
          );
        })}
      </div>
      {/* 双栏：左列该通道动作清单（选择器 + master），右列聚焦动作配置（detail） */}
      <div className="grid grid-cols-[224px_1fr] gap-4 p-3">
        <div className="flex flex-col border-r border-border pr-3">
          <div className="flex flex-col gap-3">
            {currentGroup.selectionGroups.map((selectionGroup, selectionGroupIndex) => (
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
                    /** 该动作是否存在校验错误。 */
                    const hasError = selected && errorField === actionFieldKey(type);
                    /** 当前选择控件所属的原生 radio/checkbox name。 */
                    const controlName = `${workbenchId}-action-choice-${currentGroup.channel}-${selectionGroupIndex}`;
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
                            className={`block truncate text-sm font-medium ${
                              selected ? 'text-foreground' : 'text-muted-foreground'
                            }`}
                          >
                            {labels.RULE_ACTION_TYPE_LABELS[type]}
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
        {/* 右列：聚焦动作的参数编辑器（detail）；未勾选预览时表单置灰禁用，当前 tab 无聚焦项时给出引导 */}
        <div className="min-w-0">
          {activeAction ? (
            <ActionEditor
              key={activeAction.type}
              action={activeAction}
              disabled={!activeSelected}
              onChange={onChange}
              error={activeError}
              innerRef={activeSelected ? registerField(actionFieldKey(activeAction.type)) : undefined}
            />
          ) : (
            <div className="flex h-full min-h-[120px] items-center justify-center text-center text-xs text-muted-foreground">
              {t('ruleEditor.selectActionHint', { groupTitle: currentGroup.title })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
