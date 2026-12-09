import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import type { PagePatchAction } from '@req-freedom/shared';
import { InsertScriptCodeType, InsertScriptTiming, RuleActionType } from '@req-freedom/shared';
import { CodeEditor } from '@/components/shared/code-editor';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useLabels } from '@/lib/labels';

/** InsertScriptActionEditor 组件属性。 */
interface InsertScriptActionEditorProps {
  /** 当前脚本注入动作配置。 */
  action: Extract<PagePatchAction, { type: RuleActionType.InsertScript }>;
  /** 是否处于禁用预览态。 */
  disabled?: boolean;
  /** 动作变更回调。 */
  onChange: (action: PagePatchAction) => void;
}

/**
 * 脚本注入参数编辑器：选择 JS / CSS、注入时机并编辑源码。
 * @param props 注入动作配置、禁用态与变更回调
 */
export function InsertScriptActionEditor({
  action,
  disabled = false,
  onChange,
}: InsertScriptActionEditorProps) {
  const { t } = useTranslation();
  /** 各枚举展示名映射。 */
  const labels = useLabels();
  /** 控件 DOM ID 前缀，避免批量嵌入多实例时出现重复 ID。 */
  const fieldIdPrefix = useId();
  /** 代码类型选择器 DOM ID。 */
  const codeTypeId = `${fieldIdPrefix}-code-type`;
  /** 注入时机选择器 DOM ID。 */
  const timingId = `${fieldIdPrefix}-timing`;

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1">
          <Label className="text-xs text-muted-foreground" htmlFor={codeTypeId}>
            {t('ruleEditor.insertScriptActionEditor.codeTypeLabel')}
          </Label>
          <Select
            value={action.codeType}
            onValueChange={(value) =>
              onChange({ ...action, codeType: value as InsertScriptCodeType })
            }
          >
            <SelectTrigger id={codeTypeId}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.values(InsertScriptCodeType).map((codeType) => (
                <SelectItem key={codeType} value={codeType}>
                  {labels.INSERT_SCRIPT_CODE_TYPE_LABELS[codeType]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label className="text-xs text-muted-foreground" htmlFor={timingId}>
            {t('ruleEditor.insertScriptActionEditor.timingLabel')}
          </Label>
          <Select
            value={action.timing}
            onValueChange={(value) => onChange({ ...action, timing: value as InsertScriptTiming })}
          >
            <SelectTrigger id={timingId}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.values(InsertScriptTiming).map((timing) => (
                <SelectItem key={timing} value={timing}>
                  {labels.INSERT_SCRIPT_TIMING_LABELS[timing]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <CodeEditor
        language={action.codeType === InsertScriptCodeType.Css ? 'css' : 'javascript'}
        disabled={disabled}
        value={action.code}
        onChange={(next) => onChange({ ...action, code: next })}
      />
    </div>
  );
}
