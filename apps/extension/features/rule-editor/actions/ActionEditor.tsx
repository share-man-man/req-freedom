import type { Ref } from 'react';
import type { PagePatchAction } from '@req-freedom/shared';
import { RuleActionType } from '@req-freedom/shared';
import { useLabels } from '@/lib/labels';
import type { ValidationError } from '@/lib/rule-validation';
import { getExactFieldError } from '../dnr/dnr-error-paths';
import { SchemaFieldKey } from '../shared/SchemaNode';
import { DelayActionEditor } from './DelayActionEditor';
import { InsertScriptActionEditor } from './InsertScriptActionEditor';
import { MockActionEditor } from './MockActionEditor';
import { ModifyRequestActionEditor } from './ModifyRequestActionEditor';

/** `ActionEditor` 组件属性。 */
interface ActionEditorProps {
  /** 当前页面补丁动作。 */
  action: PagePatchAction;
  /** 该动作在规则 JSON 中的精确路径（如 `pagePatch.actions[0]` 或 `pagePatch.action`）；未勾选预览态为 `undefined`。 */
  actionPath?: string;
  /** 是否展开高级字段（如 Mock 的 `statusText`）。 */
  showAdvancedFields?: boolean;
  /** 是否处于未勾选预览态：置灰禁用全部配置控件，防止编辑。 */
  disabled?: boolean;
  /** 当前校验错误。 */
  error?: ValidationError | null;
  /** 注册滚动定位锚点的工厂。 */
  registerField?: (key: string) => (element: HTMLElement | null) => void;
  /** 动作字段更新回调。 */
  onChange: (action: PagePatchAction) => void;
  /** 容器滚动定位锚点。 */
  innerRef?: Ref<HTMLDivElement>;
}

/**
 * 单一页面补丁动作的参数编辑器：展示标题与真实 `type` 键名，并把精确字段路径与错误透传到各子表单。
 * @param props 动作、路径、高级开关、禁用态、校验错误、更新回调与滚动锚点
 * @returns 动作参数编辑区域元素
 */
export function ActionEditor({
  action,
  actionPath,
  showAdvancedFields = false,
  disabled = false,
  error = null,
  registerField,
  onChange,
  innerRef,
}: ActionEditorProps) {
  /** 各枚举展示名映射。 */
  const labels = useLabels();
  /** 仅精确落在当前动作对象本身的容器级错误（子字段错误直接在对应控件下方展示）。 */
  const containerError =
    !disabled && actionPath ? getExactFieldError(error, actionPath) : undefined;
  /** 仅已勾选态才向下传递错误与锚点注册器，避免未勾选预览态误标红或抢占锚点。 */
  const activeError = disabled ? null : error;
  /** 仅已勾选态才向下传递锚点注册器。 */
  const activeRegisterField = disabled ? undefined : registerField;

  /**
   * 仅在已勾选可编辑状态下向上透传字段变更，避免预览态写入规则草稿。
   * @param next 更新后的动作
   */
  const handleChange = (next: PagePatchAction): void => {
    if (!disabled) {
      onChange(next);
    }
  };

  return (
    <div
      ref={innerRef}
      className={`min-w-0 ${containerError ? 'rounded-lg border border-destructive px-3 py-2' : ''}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className={`font-medium ${disabled ? 'text-muted-foreground' : ''}`}>
          {labels.RULE_ACTION_TYPE_LABELS[action.type]}
        </span>
        <SchemaFieldKey name={`type: "${action.type}"`} className="text-[10px]" />
      </div>
      {/* 未勾选预览态通过 fieldset[disabled] 统一驱动原生控件置灰，并叠加 inert 阻止 Radix 浮层与 CodeMirror 交互。 */}
      <div className={disabled ? 'mt-3 cursor-not-allowed select-none' : 'mt-3'}>
        <fieldset disabled={disabled} inert={disabled || undefined} className="min-w-0 border-0 p-0">
          {containerError && <p className="mb-2 text-xs text-destructive">{containerError}</p>}
          {action.type === RuleActionType.MockResponse && (
            <MockActionEditor
              action={action}
              actionPath={actionPath}
              showAdvancedFields={showAdvancedFields}
              disabled={disabled}
              error={activeError}
              registerField={activeRegisterField}
              onChange={handleChange}
            />
          )}
          {action.type === RuleActionType.Delay && (
            <DelayActionEditor
              action={action}
              actionPath={actionPath}
              error={activeError}
              registerField={activeRegisterField}
              onChange={handleChange}
            />
          )}
          {action.type === RuleActionType.ModifyRequest && (
            <ModifyRequestActionEditor
              action={action}
              actionPath={actionPath}
              disabled={disabled}
              error={activeError}
              registerField={activeRegisterField}
              onChange={handleChange}
            />
          )}
          {action.type === RuleActionType.InsertScript && (
            <InsertScriptActionEditor
              action={action}
              actionPath={actionPath}
              disabled={disabled}
              error={activeError}
              registerField={activeRegisterField}
              onChange={handleChange}
            />
          )}
        </fieldset>
      </div>
    </div>
  );
}
