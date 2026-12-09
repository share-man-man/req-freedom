import { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { tryParseJson } from '@req-freedom/core';
import type { MockResponseAction, PagePatchAction } from '@req-freedom/shared';
import {
  DEFAULT_DYNAMIC_MOCK_FUNCTION_CODE,
  DEFAULT_MOCK_BODY_TYPE,
  DEFAULT_MOCK_JSON_BODY,
  DEFAULT_MOCK_STATUS,
  MockBodyType,
  MockResponseDelivery,
  MockResponseMode,
  SseEndBehavior,
  SseSendMode,
} from '@req-freedom/shared';
import { CodeEditor, type CodeEditorLanguage } from '@/components/shared/code-editor';
import { DynamicVariableHint } from '@/components/shared/dynamic-variable-hint';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useLabels } from '@/lib/labels';
import type { ValidationError } from '@/lib/rule-validation';
import { getExactFieldError, getPrefixFieldError } from '../dnr/dnr-error-paths';
import MockResponseHeadersEditor from '../MockResponseHeadersEditor';
import { SchemaFieldKey } from '../shared/SchemaNode';
import { MockDeliveryControls, type MockVariantDraftCache } from './MockDeliveryControls';
import { SseEventsEditor } from './SseEventsEditor';

/** 静态 Mock 响应体类型 → CodeEditor 高亮语言；HTML/XML/文本无内置高亮，回退纯文本。 */
const MOCK_BODY_TYPE_EDITOR_LANGUAGE: Record<MockBodyType, CodeEditorLanguage> = {
  [MockBodyType.Json]: 'json',
  [MockBodyType.Text]: 'text',
  [MockBodyType.Html]: 'text',
  [MockBodyType.Xml]: 'text',
  [MockBodyType.JavaScript]: 'javascript',
  [MockBodyType.Css]: 'css',
};

/** MockActionEditor 组件属性。 */
interface MockActionEditorProps {
  /** 当前返回值 Mock 动作配置。 */
  action: MockResponseAction;
  /** 动作在规则 JSON 中的精确路径（如 `pagePatch.actions[0]`）。 */
  actionPath?: string;
  /** 是否展示高级字段（`statusText`）。 */
  showAdvancedFields?: boolean;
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
 * 从当前严格判别的 Mock 动作同步刷新非激活变体缓存，保证切回时无损恢复用户输入。
 * @param cache 待更新的缓存对象
 * @param action 最新 Mock 动作
 * @returns 同步后的同一缓存对象
 */
function syncMockVariantCache(
  cache: MockVariantDraftCache,
  action: MockResponseAction,
): MockVariantDraftCache {
  if (action.delivery === MockResponseDelivery.Sse) {
    cache.sseSendMode = action.sseSendMode;
    cache.sseEndBehavior = action.sseEndBehavior;
    cache.sseEvents = action.sseEvents;
    return cache;
  }
  cache.bufferedMode = action.mode;
  if (action.mode === MockResponseMode.Static) {
    cache.statusCode = action.statusCode;
    cache.statusText = action.statusText ?? '';
    cache.bodyType = action.bodyType;
    cache.body = action.body;
    return cache;
  }
  cache.passthrough = action.passthrough === true;
  cache.functionCode = action.functionCode;
  if (action.passthrough !== true) {
    cache.statusCode = action.statusCode;
    cache.statusText = action.statusText ?? '';
  }
  return cache;
}

/**
 * 返回值 Mock 动作编辑器：组合交付控制区、自定义响应头折叠区及静态/动态/SSE 响应体编辑器，
 * 并标注与 v6 判别联合 1:1 对应的真实 JSON 字段键名与精确校验定位。
 * @param props Mock 动作配置、路径、高级开关、禁用态、校验错误与变更回调
 * @returns 返回值 Mock 编辑区元素
 */
export function MockActionEditor({
  action,
  actionPath,
  showAdvancedFields = false,
  disabled = false,
  error = null,
  registerField,
  onChange,
}: MockActionEditorProps) {
  /** 国际化翻译函数。 */
  const { t } = useTranslation();
  /** 各枚举展示名映射。 */
  const labels = useLabels();
  /** 跨变体字段缓存（切模式时不丢已编辑内容）。 */
  const variantCacheRef = useRef<MockVariantDraftCache>({
    bufferedMode:
      action.delivery === MockResponseDelivery.Buffered ? action.mode : MockResponseMode.Static,
    passthrough:
      action.delivery === MockResponseDelivery.Buffered &&
      action.mode === MockResponseMode.Dynamic &&
      action.passthrough === true,
    statusCode:
      action.delivery === MockResponseDelivery.Buffered &&
      !(action.mode === MockResponseMode.Dynamic && action.passthrough === true)
        ? action.statusCode
        : DEFAULT_MOCK_STATUS,
    statusText:
      action.delivery === MockResponseDelivery.Buffered &&
      !(action.mode === MockResponseMode.Dynamic && action.passthrough === true)
        ? (action.statusText ?? '')
        : '',
    bodyType:
      action.delivery === MockResponseDelivery.Buffered && action.mode === MockResponseMode.Static
        ? action.bodyType
        : DEFAULT_MOCK_BODY_TYPE,
    body:
      action.delivery === MockResponseDelivery.Buffered && action.mode === MockResponseMode.Static
        ? action.body
        : DEFAULT_MOCK_JSON_BODY,
    functionCode:
      action.delivery === MockResponseDelivery.Buffered && action.mode === MockResponseMode.Dynamic
        ? action.functionCode
        : DEFAULT_DYNAMIC_MOCK_FUNCTION_CODE,
    sseSendMode:
      action.delivery === MockResponseDelivery.Sse ? action.sseSendMode : SseSendMode.Auto,
    sseEndBehavior:
      action.delivery === MockResponseDelivery.Sse ? action.sseEndBehavior : SseEndBehavior.Close,
    sseEvents:
      action.delivery === MockResponseDelivery.Sse
        ? action.sseEvents
        : [{ data: '{"message":"hello"}' }],
  });
  /** 同步最新已激活字段后的缓存视图。 */
  const variantCache = syncMockVariantCache(variantCacheRef.current, action);
  /** 当前是否为 SSE 交付变体。 */
  const isSse = action.delivery === MockResponseDelivery.Sse;
  /** 当前是否为静态响应体变体。 */
  const isStatic = !isSse && action.mode === MockResponseMode.Static;
  /** 是否已开启「基于真实响应」。 */
  const isPassthrough =
    !isSse && action.mode === MockResponseMode.Dynamic && action.passthrough === true;
  /** 仅在 JSON 类型下才把「非合法 JSON」当作提示。 */
  const invalidJsonBody =
    isStatic &&
    action.bodyType === MockBodyType.Json &&
    action.body.trim().length > 0 &&
    !tryParseJson(action.body).ok;
  /** 编辑器高亮语言。 */
  const editorLanguage: CodeEditorLanguage = isStatic
    ? MOCK_BODY_TYPE_EDITOR_LANGUAGE[action.bodyType]
    : 'javascript';
  /** 已配置的自定义响应头数量。 */
  const responseHeaderCount = Object.keys(action.responseHeaders ?? {}).length;
  /** 响应头字段精确路径。 */
  const responseHeadersPath = actionPath ? `${actionPath}.responseHeaders` : undefined;
  /** 动态函数字段精确路径。 */
  const functionCodePath = actionPath ? `${actionPath}.functionCode` : undefined;
  /** SSE 事件数组字段精确路径。 */
  const sseEventsPath = actionPath ? `${actionPath}.sseEvents` : undefined;
  /** 响应头字段错误文案。 */
  const responseHeadersError = responseHeadersPath
    ? getExactFieldError(error, responseHeadersPath)
    : undefined;
  /** 动态函数字段错误文案。 */
  const functionCodeError = functionCodePath
    ? getExactFieldError(error, functionCodePath)
    : undefined;
  /** SSE 事件列表或单项错误文案。 */
  const sseEventsError = sseEventsPath ? getPrefixFieldError(error, [sseEventsPath]) : undefined;
  /** 响应头编辑区是否展开；已有自定义响应头或报错时自动展开。 */
  const [headersOpen, setHeadersOpen] = useState(
    () => responseHeaderCount > 0 || Boolean(responseHeadersError),
  );

  useEffect(() => {
    if (responseHeadersError) {
      setHeadersOpen(true);
    }
  }, [responseHeadersError]);

  return (
    <div className="space-y-3">
      <MockDeliveryControls
        action={action}
        variantCache={variantCache}
        actionPath={actionPath}
        showAdvancedFields={showAdvancedFields}
        error={error}
        registerField={registerField}
        onChange={onChange}
      />
      {/* 响应头（选填）：位于状态码与响应体之间；未配置时默认折叠节省空间。 */}
      <div
        ref={responseHeadersPath && registerField ? registerField(responseHeadersPath) : undefined}
        className={`rounded-md border ${responseHeadersError ? 'border-destructive' : 'border-border'}`}
      >
        <div className="flex items-center gap-2 px-3 py-2">
          <button
            type="button"
            onClick={() => setHeadersOpen((open) => !open)}
            aria-expanded={headersOpen}
            className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
          >
            <ChevronDown
              className={`size-4 shrink-0 text-muted-foreground transition-transform ${
                headersOpen ? '' : '-rotate-90'
              }`}
            />
            <span
              className={`text-xs font-medium ${responseHeadersError ? 'text-destructive' : ''}`}
            >
              {t('ruleEditor.mockActionEditor.responseHeadersLabel')}
            </span>
            <SchemaFieldKey name="responseHeaders" className="text-[10px]" />
            {responseHeaderCount > 0 ? (
              <span className="text-xs text-primary">
                {t('ruleEditor.mockActionEditor.responseHeadersCount', {
                  count: responseHeaderCount,
                })}
              </span>
            ) : (
              <span className="text-xs text-muted-foreground">{t('ruleEditor.optional')}</span>
            )}
          </button>
          {headersOpen && !disabled && <DynamicVariableHint />}
        </div>
        {headersOpen && (
          <div className="space-y-2 border-t border-border px-3 py-3">
            {responseHeadersError && (
              <p className="text-xs text-destructive">{responseHeadersError}</p>
            )}
            <MockResponseHeadersEditor
              initialValue={action.responseHeaders}
              passthrough={isPassthrough}
              sse={isSse}
              onChange={(responseHeaders) => {
                const { responseHeaders: _omitted, ...rest } = action;
                onChange(responseHeaders ? { ...rest, responseHeaders } : rest);
              }}
            />
          </div>
        )}
      </div>
      {isSse ? (
        <div
          ref={sseEventsPath && registerField ? registerField(sseEventsPath) : undefined}
          className="space-y-2"
        >
          <div className="flex items-center gap-1.5">
            <SchemaFieldKey name="sseEvents" className="text-[10px]" />
          </div>
          {sseEventsError && <p className="text-xs text-destructive">{sseEventsError}</p>}
          <SseEventsEditor
            events={action.sseEvents}
            sendMode={action.sseSendMode}
            disabled={disabled}
            onEventsChange={(nextSseEvents) => onChange({ ...action, sseEvents: nextSseEvents })}
          />
        </div>
      ) : (
        <div
          ref={
            !isStatic && functionCodePath && registerField
              ? registerField(functionCodePath)
              : undefined
          }
          className="space-y-1.5"
        >
          <CodeEditor
            language={editorLanguage}
            value={isStatic ? action.body : action.functionCode}
            disabled={disabled}
            onChange={(next) =>
              onChange(isStatic ? { ...action, body: next } : { ...action, functionCode: next })
            }
            headerStart={
              isStatic ? (
                <div className="flex items-center gap-1.5">
                  <SchemaFieldKey name="body" className="text-[10px]" />
                  <Select
                    value={action.bodyType}
                    onValueChange={(value) =>
                      onChange({ ...action, bodyType: value as MockBodyType })
                    }
                  >
                    <SelectTrigger
                      className="h-6 w-auto gap-1 border-0 bg-transparent px-1 py-0 text-[11px] font-medium text-muted-foreground shadow-none hover:text-foreground focus:border-0 focus:ring-0"
                      aria-label={t('ruleEditor.mockActionEditor.bodyTypeAriaLabel')}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Object.values(MockBodyType).map((type) => (
                        <SelectItem key={type} value={type}>
                          {labels.MOCK_BODY_TYPE_LABELS[type]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <SchemaFieldKey name="bodyType" className="text-[10px]" />
                </div>
              ) : (
                <SchemaFieldKey name="functionCode" className="text-[10px]" />
              )
            }
            headerEnd={isStatic ? <DynamicVariableHint /> : undefined}
          />
          {!isStatic && functionCodeError && (
            <p className="text-xs text-destructive">{functionCodeError}</p>
          )}
        </div>
      )}
      {!isSse && invalidJsonBody && (
        <p className="text-xs text-warning">{t('ruleEditor.mockActionEditor.invalidJsonHint')}</p>
      )}
      {!isSse && !isStatic && (
        <p className="text-xs text-muted-foreground">
          {isPassthrough
            ? t('ruleEditor.mockActionEditor.passthroughFunctionHint')
            : t('ruleEditor.mockActionEditor.dynamicHint')}
        </p>
      )}
    </div>
  );
}
