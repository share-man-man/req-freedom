import { useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { createDefaultRequestBody } from '@req-freedom/core';
import type { PagePatchAction, RequestBodyModification } from '@req-freedom/shared';
import {
  DEFAULT_DYNAMIC_REQUEST_BODY_FUNCTION_CODE,
  RequestBodyMode,
  RequestBodySourceMode,
  RuleActionType,
} from '@req-freedom/shared';
import { CodeEditor } from '@/components/shared/code-editor';
import { DynamicVariableHint } from '@/components/shared/dynamic-variable-hint';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { useLabels } from '@/lib/labels';
import PageRequestHeadersEditor from '../PageRequestHeadersEditor';

/** ModifyRequestActionEditor 组件属性。 */
interface ModifyRequestActionEditorProps {
  /** 当前请求改写动作配置。 */
  action: Extract<PagePatchAction, { type: RuleActionType.ModifyRequest }>;
  /** 是否处于禁用预览态。 */
  disabled?: boolean;
  /** 动作变更回调。 */
  onChange: (action: PagePatchAction) => void;
}

/**
 * 请求改写参数编辑器（页面补丁请求侧：请求头 + 可选请求体）。
 * @param props 请求改写动作配置、禁用态与变更回调
 */
export function ModifyRequestActionEditor({
  action,
  disabled = false,
  onChange,
}: ModifyRequestActionEditorProps) {
  const { t } = useTranslation();
  /** 各枚举展示名映射。 */
  const labels = useLabels();
  /** 暂存上次编辑的请求体配置，关闭再打开「改写请求体」开关时不丢用户输入。 */
  const cachedBodyRef = useRef<RequestBodyModification>(action.body ?? createDefaultRequestBody());
  if (action.body) {
    cachedBodyRef.current = action.body;
  }
  /** 当前是否启用了请求体改写。 */
  const bodyEnabled = action.body !== undefined;
  /** 控件 DOM ID 前缀，避免批量嵌入多实例时出现重复 ID。 */
  const fieldIdPrefix = useId();
  /** 开关 ID，供 Label 关联。 */
  const bodySwitchId = `${fieldIdPrefix}-body-enabled`;
  /** 请求体内容来源选择器 DOM ID。 */
  const sourceModeId = `${fieldIdPrefix}-source-mode`;
  /** 请求体改写模式选择器 DOM ID。 */
  const bodyModeId = `${fieldIdPrefix}-body-mode`;

  /**
   * 开关请求体改写；关闭时仅移除 body 字段，保留请求头与缓存的请求体草稿。
   * @param enabled 是否启用请求体改写
   */
  const toggleBody = (enabled: boolean): void => {
    if (!enabled) {
      /** 剥离 body 后的请求改写动作副本。 */
      const { body: _removed, ...rest } = action;
      onChange(rest);
      return;
    }
    onChange({ ...action, body: structuredClone(cachedBodyRef.current) });
  };

  /**
   * 更新请求体改写配置中的字段。
   * @param next 更新后的请求体改写配置
   */
  const updateBody = (next: RequestBodyModification): void => {
    cachedBodyRef.current = next;
    onChange({ ...action, body: next });
  };

  /**
   * 切换请求体内容来源。
   * @param value 目标来源模式
   */
  const changeSourceMode = (value: string): void => {
    if (!action.body) {
      return;
    }
    /** 切换后的内容来源模式。 */
    const sourceMode = value as RequestBodySourceMode;
    // 与 Mock 同理：functionCode 是可选字段，只带 content 的规则切到动态模式会是空白编辑器
    updateBody({
      ...action.body,
      sourceMode,
      ...(sourceMode === RequestBodySourceMode.Dynamic && !action.body.functionCode?.trim()
        ? { functionCode: DEFAULT_DYNAMIC_REQUEST_BODY_FUNCTION_CODE }
        : {}),
    });
  };

  return (
    <div className="space-y-4">
      {/* 请求头区块：始终可用，支持 GET / HEAD 与逐请求动态变量。 */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-foreground">
            {t('ruleEditor.modifyRequestActionEditor.headersSectionLabel')}
          </span>
          {!disabled && <DynamicVariableHint />}
        </div>
        <PageRequestHeadersEditor
          value={action.headers ?? []}
          onChange={(headers) =>
            onChange({ ...action, headers: headers.length > 0 ? headers : undefined })
          }
        />
      </div>
      {/* 请求体区块：按需开启，仅 POST / PUT / PATCH / DELETE / OPTIONS 生效。 */}
      <div className="rounded-md border border-border">
        <div className="flex items-center justify-between gap-3 bg-muted/40 px-3 py-2">
          <Label className="flex items-center gap-1.5 text-xs font-medium" htmlFor={bodySwitchId}>
            {t('ruleEditor.modifyRequestActionEditor.bodySectionLabel')}
          </Label>
          <Switch id={bodySwitchId} checked={bodyEnabled} onCheckedChange={toggleBody} />
        </div>
        {action.body && (
          <div className="space-y-3 border-t border-border p-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground" htmlFor={sourceModeId}>
                  {t('ruleEditor.requestBodyActionEditor.sourceModeLabel')}
                </Label>
                <Select value={action.body.sourceMode} onValueChange={changeSourceMode}>
                  <SelectTrigger id={sourceModeId}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.values(RequestBodySourceMode).map((mode) => (
                      <SelectItem key={mode} value={mode}>
                        {labels.REQUEST_BODY_SOURCE_MODE_LABELS[mode]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {/* 动态生成时整段请求体由函数返回，深合并 / 整体替换无从谈起，连标签一起收起 */}
              {action.body.sourceMode === RequestBodySourceMode.Static && (
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground" htmlFor={bodyModeId}>
                    {t('ruleEditor.requestBodyActionEditor.modeLabel')}
                  </Label>
                  <Select
                    value={action.body.mode}
                    onValueChange={(value) =>
                      updateBody({ ...action.body!, mode: value as RequestBodyMode })
                    }
                  >
                    <SelectTrigger id={bodyModeId}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Object.values(RequestBodyMode).map((mode) => (
                        <SelectItem key={mode} value={mode}>
                          {labels.REQUEST_BODY_MODE_LABELS[mode]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>
            <CodeEditor
              language={
                action.body.sourceMode === RequestBodySourceMode.Dynamic ? 'javascript' : 'json'
              }
              disabled={disabled}
              value={
                action.body.sourceMode === RequestBodySourceMode.Dynamic
                  ? action.body.functionCode ?? ''
                  : action.body.content
              }
              onChange={(next) =>
                updateBody(
                  action.body!.sourceMode === RequestBodySourceMode.Dynamic
                    ? { ...action.body!, functionCode: next }
                    : { ...action.body!, content: next },
                )
              }
              headerEnd={
                action.body.sourceMode === RequestBodySourceMode.Static ? (
                  <DynamicVariableHint />
                ) : undefined
              }
            />
            <p className="text-xs text-muted-foreground">
              {t('ruleEditor.requestBodyActionEditor.hint')}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
