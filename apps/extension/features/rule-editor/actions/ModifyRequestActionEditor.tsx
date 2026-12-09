import { useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { createDefaultRequestBody } from '@req-freedom/core';
import type {
  DynamicRequestBodyModification,
  ModifyRequestAction,
  PagePatchAction,
  RequestBodyModification,
  StaticRequestBodyModification,
} from '@req-freedom/shared';
import {
  DEFAULT_DYNAMIC_REQUEST_BODY_FUNCTION_CODE,
  RequestBodyMode,
  RequestBodySourceMode,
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
import type { ValidationError } from '@/lib/rule-validation';
import { getExactFieldError } from '../dnr/dnr-error-paths';
import PageRequestHeadersEditor from '../PageRequestHeadersEditor';
import { SchemaFieldKey } from '../shared/SchemaNode';

/** ModifyRequestActionEditor 组件属性。 */
interface ModifyRequestActionEditorProps {
  /** 当前请求改写动作配置。 */
  action: ModifyRequestAction;
  /** 动作在规则 JSON 中的精确路径（如 `pagePatch.actions[0]`）。 */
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
 * 请求改写参数编辑器（页面补丁请求侧：请求头 + 严格判别的可选请求体）。
 * 分别缓存静态与动态请求体草稿，切模式时不丢输入且落盘不含跨变体冗余字段。
 * @param props 请求改写动作配置、路径、禁用态、校验错误与变更回调
 * @returns 请求改写编辑区元素
 */
export function ModifyRequestActionEditor({
  action,
  actionPath,
  disabled = false,
  error = null,
  registerField,
  onChange,
}: ModifyRequestActionEditorProps) {
  /** 国际化翻译函数。 */
  const { t } = useTranslation();
  /** 各枚举展示名映射。 */
  const labels = useLabels();
  /** 静态请求体变体缓存。 */
  const staticBodyRef = useRef<StaticRequestBodyModification>(
    action.body?.sourceMode === RequestBodySourceMode.Static
      ? action.body
      : createDefaultRequestBody(),
  );
  /** 动态请求体变体缓存。 */
  const dynamicBodyRef = useRef<DynamicRequestBodyModification>(
    action.body?.sourceMode === RequestBodySourceMode.Dynamic
      ? action.body
      : {
          sourceMode: RequestBodySourceMode.Dynamic,
          functionCode: DEFAULT_DYNAMIC_REQUEST_BODY_FUNCTION_CODE,
        },
  );
  /** 最近一次启用的请求体来源模式（关闭再打开开关时恢复）。 */
  const lastBodySourceModeRef = useRef<RequestBodySourceMode>(
    action.body?.sourceMode ?? RequestBodySourceMode.Static,
  );
  if (action.body) {
    lastBodySourceModeRef.current = action.body.sourceMode;
    if (action.body.sourceMode === RequestBodySourceMode.Static) {
      staticBodyRef.current = action.body;
    } else {
      dynamicBodyRef.current = action.body;
    }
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
  /** 请求头数组字段路径。 */
  const headersPath = actionPath ? `${actionPath}.headers` : undefined;
  /** 请求体对象字段路径。 */
  const bodyPath = actionPath ? `${actionPath}.body` : undefined;
  /** 静态请求体内容字段路径。 */
  const bodyContentPath = bodyPath ? `${bodyPath}.content` : undefined;
  /** 动态请求体函数字段路径。 */
  const bodyFunctionPath = bodyPath ? `${bodyPath}.functionCode` : undefined;
  /** 请求头数组级错误文案。 */
  const headersError = headersPath ? getExactFieldError(error, headersPath) : undefined;
  /** 静态请求体内容错误文案。 */
  const bodyContentError = bodyContentPath ? getExactFieldError(error, bodyContentPath) : undefined;
  /** 动态请求体函数错误文案。 */
  const bodyFunctionError = bodyFunctionPath
    ? getExactFieldError(error, bodyFunctionPath)
    : undefined;
  /** 当前激活的请求体正文错误文案。 */
  const activeBodyEditorError =
    action.body?.sourceMode === RequestBodySourceMode.Dynamic
      ? bodyFunctionError
      : bodyContentError;

  /**
   * 开关请求体改写；关闭时仅移除 `body` 字段，保留缓存草稿。
   * @param enabled 是否启用请求体改写
   */
  const toggleBody = (enabled: boolean): void => {
    if (!enabled) {
      const { body: _removed, ...rest } = action;
      onChange(rest);
      return;
    }
    /** 恢复最近一次激活的严格请求体变体。 */
    const restored: RequestBodyModification =
      lastBodySourceModeRef.current === RequestBodySourceMode.Dynamic
        ? structuredClone(dynamicBodyRef.current)
        : structuredClone(staticBodyRef.current);
    onChange({ ...action, body: restored });
  };

  /**
   * 更新请求体改写配置中的严格变体。
   * @param next 更新后的请求体改写配置
   */
  const updateBody = (next: RequestBodyModification): void => {
    lastBodySourceModeRef.current = next.sourceMode;
    if (next.sourceMode === RequestBodySourceMode.Static) {
      staticBodyRef.current = next;
    } else {
      dynamicBodyRef.current = next;
    }
    onChange({ ...action, body: next });
  };

  /**
   * 切换请求体内容来源并恢复对应变体的缓存草稿。
   * @param value 目标来源模式
   */
  const changeSourceMode = (value: string): void => {
    /** 切换后的内容来源模式。 */
    const sourceMode = value as RequestBodySourceMode;
    if (sourceMode === RequestBodySourceMode.Dynamic) {
      updateBody({
        sourceMode: RequestBodySourceMode.Dynamic,
        functionCode: dynamicBodyRef.current.functionCode.trim()
          ? dynamicBodyRef.current.functionCode
          : DEFAULT_DYNAMIC_REQUEST_BODY_FUNCTION_CODE,
      });
      return;
    }
    updateBody(structuredClone(staticBodyRef.current));
  };

  return (
    <div className="space-y-4">
      {/* 请求头区块：始终可用，支持 GET / HEAD 与逐请求动态变量。 */}
      <div
        ref={headersPath && registerField ? registerField(headersPath) : undefined}
        className="space-y-2"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <span className={`text-xs font-medium ${headersError ? 'text-destructive' : 'text-foreground'}`}>
              {t('ruleEditor.modifyRequestActionEditor.headersSectionLabel')}
            </span>
            <SchemaFieldKey name="headers" className="text-[10px]" />
          </div>
          {!disabled && <DynamicVariableHint />}
        </div>
        {headersError && <p className="text-xs text-destructive">{headersError}</p>}
        <PageRequestHeadersEditor
          value={action.headers ?? []}
          basePath={headersPath}
          error={error}
          registerField={registerField}
          showFieldKeys
          onChange={(headers) => {
            const { headers: _omitted, ...rest } = action;
            onChange(headers.length > 0 ? { ...rest, headers } : rest);
          }}
        />
      </div>
      {/* 请求体区块：按需开启，仅 POST / PUT / PATCH / DELETE / OPTIONS 生效。 */}
      <div
        ref={bodyPath && registerField ? registerField(bodyPath) : undefined}
        className={`rounded-md border ${activeBodyEditorError ? 'border-destructive' : 'border-border'}`}
      >
        <div className="flex items-center justify-between gap-3 bg-muted/40 px-3 py-2">
          <div className="flex items-center gap-1.5">
            <Label className="flex items-center gap-1.5 text-xs font-medium" htmlFor={bodySwitchId}>
              {t('ruleEditor.modifyRequestActionEditor.bodySectionLabel')}
            </Label>
            <SchemaFieldKey name="body" className="text-[10px]" />
          </div>
          <Switch id={bodySwitchId} checked={bodyEnabled} onCheckedChange={toggleBody} />
        </div>
        {action.body && (
          <div className="space-y-3 border-t border-border p-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-1">
                  <Label className="text-xs text-muted-foreground" htmlFor={sourceModeId}>
                    {t('ruleEditor.requestBodyActionEditor.sourceModeLabel')}
                  </Label>
                  <SchemaFieldKey name="sourceMode" className="text-[10px]" />
                </div>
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
              {action.body.sourceMode === RequestBodySourceMode.Static && (
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-1">
                    <Label className="text-xs text-muted-foreground" htmlFor={bodyModeId}>
                      {t('ruleEditor.requestBodyActionEditor.modeLabel')}
                    </Label>
                    <SchemaFieldKey name="mode" className="text-[10px]" />
                  </div>
                  <Select
                    value={action.body.mode}
                    onValueChange={(value) =>
                      updateBody({
                        ...(action.body as StaticRequestBodyModification),
                        mode: value as RequestBodyMode,
                      })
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
            <div
              ref={
                registerField &&
                (action.body.sourceMode === RequestBodySourceMode.Dynamic
                  ? bodyFunctionPath
                  : bodyContentPath)
                  ? registerField(
                      action.body.sourceMode === RequestBodySourceMode.Dynamic
                        ? (bodyFunctionPath as string)
                        : (bodyContentPath as string),
                    )
                  : undefined
              }
              className="space-y-1.5"
            >
              <CodeEditor
                language={
                  action.body.sourceMode === RequestBodySourceMode.Dynamic ? 'javascript' : 'json'
                }
                disabled={disabled}
                value={
                  action.body.sourceMode === RequestBodySourceMode.Dynamic
                    ? action.body.functionCode
                    : action.body.content
                }
                headerStart={
                  <SchemaFieldKey
                    name={
                      action.body.sourceMode === RequestBodySourceMode.Dynamic
                        ? 'functionCode'
                        : 'content'
                    }
                    className="text-[10px]"
                  />
                }
                onChange={(next) => {
                  if (action.body?.sourceMode === RequestBodySourceMode.Dynamic) {
                    updateBody({ sourceMode: RequestBodySourceMode.Dynamic, functionCode: next });
                  } else if (action.body) {
                    updateBody({ ...action.body, content: next });
                  }
                }}
                headerEnd={
                  action.body.sourceMode === RequestBodySourceMode.Static ? (
                    <DynamicVariableHint />
                  ) : undefined
                }
              />
              {activeBodyEditorError && (
                <p className="text-xs text-destructive">{activeBodyEditorError}</p>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              {t('ruleEditor.requestBodyActionEditor.hint')}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
