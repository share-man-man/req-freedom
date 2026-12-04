import type { Ref } from 'react';
import { useTranslation } from 'react-i18next';
import type { RuleAction } from '@req-freedom/shared';
import { RuleActionType } from '@req-freedom/shared';
import { DynamicVariableHint } from '@/components/ui/dynamic-variable-hint';
import { Input } from '@/components/ui/input';
import { useLabels } from '@/utils/labels';
import HeadersEditor from '../../HeadersEditor';
import KeyValueEditor from '../../KeyValueEditor';
import { getActionDescriptions } from '../describe-action';
import { DelayActionEditor } from './DelayActionEditor';
import { InsertScriptActionEditor } from './InsertScriptActionEditor';
import { MockActionEditor } from './MockActionEditor';
import { ModifyRequestActionEditor } from './ModifyRequestActionEditor';

/** ActionEditor 组件属性。 */
interface ActionEditorProps {
  /** 当前动作。 */
  action: RuleAction;
  /** 是否处于未勾选预览态：置灰禁用全部配置控件，防止编辑。 */
  disabled?: boolean;
  /** 动作字段更新回调。 */
  onChange: (action: RuleAction) => void;
  /** 该动作的校验错误文案，非空时卡片标红。 */
  error?: string;
  /** 滚动定位锚点。 */
  innerRef?: Ref<HTMLDivElement>;
}

/**
 * 判断动作的取值字段是否需要在「标题行」展示动态变量提示。
 *
 * 仅覆盖非代码编辑器的取值字段：重定向 URL、注入参数值、Header 值。
 * 静态 Mock 响应体与静态改请求体也支持动态变量，但它们用 CodeEditor，提示改放在编辑器右上角（headerEnd）。
 * @param action 当前动作
 * @returns 需要在标题行展示提示时返回 true
 */
function actionSupportsDynamicVariables(action: RuleAction): boolean {
  switch (action.type) {
    case RuleActionType.Redirect:
    case RuleActionType.InjectParams:
    case RuleActionType.ModifyHeaders:
      return true;
    default:
      return false;
  }
}

/**
 * 单一动作的参数编辑器。删除入口已移至左栏动作行，故此处只留标题与参数。
 * @param props 动作、禁用态、更新回调、校验错误与滚动锚点
 */
export function ActionEditor({
  action,
  disabled = false,
  onChange,
  error,
  innerRef,
}: ActionEditorProps) {
  const { t } = useTranslation();
  /** 各枚举展示名映射。 */
  const labels = useLabels();
  /** 当前语言下各动作的一句话说明，用于无额外字段的拦截动作。 */
  const actionDescriptions = getActionDescriptions(t);

  /**
   * 仅在已勾选可编辑状态下向上透传字段变更，避免预览态写入规则草稿。
   * @param next 更新后的动作
   */
  const handleChange = (next: RuleAction): void => {
    if (!disabled) {
      onChange(next);
    }
  };

  // 常态无边框（外层主从面板已提供边框），仅出错时标红，避免双层边框
  return (
    <div
      ref={innerRef}
      className={`min-w-0 ${error ? 'rounded-lg border border-destructive px-3 py-2' : ''}`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className={`font-medium ${disabled ? 'text-muted-foreground' : ''}`}>
          {labels.RULE_ACTION_TYPE_LABELS[action.type]}
        </span>
        {!disabled && actionSupportsDynamicVariables(action) && <DynamicVariableHint />}
      </div>
      {/* 未勾选预览态通过 fieldset[disabled] 统一驱动原生控件置灰，并叠加 inert 阻止 Radix 浮层与 CodeMirror 交互。 */}
      <div className={disabled ? 'mt-3 cursor-not-allowed select-none' : 'mt-3'}>
        <fieldset disabled={disabled} inert={disabled || undefined} className="min-w-0 border-0 p-0">
          {error && <p className="mb-2 text-xs text-destructive">{error}</p>}
          {action.type === RuleActionType.Block && (
            <p className={`text-xs text-muted-foreground ${disabled ? 'opacity-60' : ''}`}>
              {actionDescriptions[RuleActionType.Block]}
            </p>
          )}
          {action.type === RuleActionType.Redirect && (
            <Input
              aria-invalid={!!error}
              value={action.redirectUrl}
              onChange={(event) => handleChange({ ...action, redirectUrl: event.target.value })}
            />
          )}
          {action.type === RuleActionType.InjectParams && (
            <KeyValueEditor
              initialValue={action.params}
              onChange={(params) => handleChange({ ...action, params })}
            />
          )}
          {action.type === RuleActionType.ModifyHeaders && (
            <HeadersEditor
              value={action.headers}
              onChange={(headers) => handleChange({ ...action, headers })}
            />
          )}
          {action.type === RuleActionType.MockResponse && (
            <MockActionEditor action={action} disabled={disabled} onChange={handleChange} />
          )}
          {action.type === RuleActionType.Delay && (
            <DelayActionEditor action={action} onChange={handleChange} />
          )}
          {action.type === RuleActionType.ModifyRequest && (
            <ModifyRequestActionEditor action={action} disabled={disabled} onChange={handleChange} />
          )}
          {action.type === RuleActionType.InsertScript && (
            <InsertScriptActionEditor action={action} disabled={disabled} onChange={handleChange} />
          )}
        </fieldset>
      </div>
    </div>
  );
}
