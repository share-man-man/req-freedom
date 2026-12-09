import type { Ref } from 'react';
import type { PagePatchAction } from '@req-freedom/shared';
import { RuleActionType } from '@req-freedom/shared';
import { useLabels } from '@/lib/labels';
import { DelayActionEditor } from './DelayActionEditor';
import { InsertScriptActionEditor } from './InsertScriptActionEditor';
import { MockActionEditor } from './MockActionEditor';
import { ModifyRequestActionEditor } from './ModifyRequestActionEditor';

/** `ActionEditor` 组件属性。 */
interface ActionEditorProps {
  /** 当前页面补丁动作。 */
  action: PagePatchAction;
  /** 是否处于未勾选预览态：置灰禁用全部配置控件，防止编辑。 */
  disabled?: boolean;
  /** 动作字段更新回调。 */
  onChange: (action: PagePatchAction) => void;
  /** 该动作的校验错误文案，非空时卡片标红。 */
  error?: string;
  /** 滚动定位锚点。 */
  innerRef?: Ref<HTMLDivElement>;
}

/**
 * 单一页面补丁动作的参数编辑器。删除入口位于左栏动作行，此处仅呈现标题与参数。
 * @param props 动作、禁用态、更新回调、校验错误与滚动锚点
 * @returns 动作参数编辑区域元素
 */
export function ActionEditor({
  action,
  disabled = false,
  onChange,
  error,
  innerRef,
}: ActionEditorProps) {
  /** 各枚举展示名映射。 */
  const labels = useLabels();

  /**
   * 仅在已勾选可编辑状态下向上透传字段变更，避免预览态写入规则草稿。
   * @param next 更新后的动作
   */
  const handleChange = (next: PagePatchAction): void => {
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
      </div>
      {/* 未勾选预览态通过 fieldset[disabled] 统一驱动原生控件置灰，并叠加 inert 阻止 Radix 浮层与 CodeMirror 交互。 */}
      <div className={disabled ? 'mt-3 cursor-not-allowed select-none' : 'mt-3'}>
        <fieldset disabled={disabled} inert={disabled || undefined} className="min-w-0 border-0 p-0">
          {error && <p className="mb-2 text-xs text-destructive">{error}</p>}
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
