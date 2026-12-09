import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import type { InsertScriptAction, PagePatchAction } from '@req-freedom/shared';
import { InsertScriptCodeType, InsertScriptTiming } from '@req-freedom/shared';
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
import type { ValidationError } from '@/lib/rule-validation';
import { getExactFieldError } from '../dnr/dnr-error-paths';
import { SchemaFieldKey } from '../shared/SchemaNode';

/** InsertScriptActionEditor 组件属性。 */
interface InsertScriptActionEditorProps {
  /** 当前脚本注入动作配置。 */
  action: InsertScriptAction;
  /** 动作在规则 JSON 中的精确路径（文档级固定为 `pagePatch.action`）。 */
  actionPath?: string;
  /** 是否处于禁用预览态。 */
  disabled?: boolean;
  /** 当前校验错误。 */
  error?: ValidationError | null;
  /** 注册滚动定位锚点的工厂。 */
  registerField?: (key: string) => (element: HTMLElement | null) => void;
  /** 动作变更回调。 */
  onChange: (action: PagePatchAction) => void;
}

/**
 * 脚本注入参数编辑器：选择 JS / CSS、注入时机并编辑源码，标注真实 JSON 字段键名与精确错误。
 * @param props 注入动作配置、路径、禁用态、校验错误与变更回调
 * @returns 脚本注入编辑区元素
 */
export function InsertScriptActionEditor({
  action,
  actionPath,
  disabled = false,
  error = null,
  registerField,
  onChange,
}: InsertScriptActionEditorProps) {
  /** 国际化翻译函数。 */
  const { t } = useTranslation();
  /** 各枚举展示名映射。 */
  const labels = useLabels();
  /** 控件 DOM ID 前缀，避免批量嵌入多实例时出现重复 ID。 */
  const fieldIdPrefix = useId();
  /** 代码类型选择器 DOM ID。 */
  const codeTypeId = `${fieldIdPrefix}-code-type`;
  /** 注入时机选择器 DOM ID。 */
  const timingId = `${fieldIdPrefix}-timing`;
  /** 代码内容字段路径。 */
  const codePath = actionPath ? `${actionPath}.code` : undefined;
  /** 代码内容字段错误文案。 */
  const codeError = codePath ? getExactFieldError(error, codePath) : undefined;

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-1">
            <Label className="text-xs text-muted-foreground" htmlFor={codeTypeId}>
              {t('ruleEditor.insertScriptActionEditor.codeTypeLabel')}
            </Label>
            <SchemaFieldKey name="codeType" className="text-[10px]" />
          </div>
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
          <div className="flex flex-wrap items-center gap-1">
            <Label className="text-xs text-muted-foreground" htmlFor={timingId}>
              {t('ruleEditor.insertScriptActionEditor.timingLabel')}
            </Label>
            <SchemaFieldKey name="timing" className="text-[10px]" />
          </div>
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
      <div
        ref={codePath && registerField ? registerField(codePath) : undefined}
        className="space-y-1.5"
      >
        <CodeEditor
          language={action.codeType === InsertScriptCodeType.Css ? 'css' : 'javascript'}
          disabled={disabled}
          value={action.code}
          headerStart={<SchemaFieldKey name="code" className="text-[10px]" />}
          onChange={(next) => onChange({ ...action, code: next })}
        />
        {codeError && <p className="text-xs text-destructive">{codeError}</p>}
      </div>
    </div>
  );
}
