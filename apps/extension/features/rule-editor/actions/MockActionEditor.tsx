import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { tryParseJson } from '@req-freedom/core';
import type { MockResponseAction, PagePatchAction } from '@req-freedom/shared';
import {
  DEFAULT_MOCK_BODY_TYPE,
  MockBodyType,
  MockResponseDelivery,
  MockResponseMode,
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
import MockResponseHeadersEditor from '../MockResponseHeadersEditor';
import { MockDeliveryControls } from './MockDeliveryControls';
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
  /** 是否处于禁用预览态。 */
  disabled?: boolean;
  /** 动作变更回调。 */
  onChange: (action: PagePatchAction) => void;
}

/**
 * 返回值 Mock 动作编辑器：组合交付控制区、自定义响应头折叠区及静态/动态/SSE 响应体编辑器。
 * @param props Mock 动作配置、禁用态与变更回调
 * @returns 返回值 Mock 编辑区元素
 */
export function MockActionEditor({ action, disabled = false, onChange }: MockActionEditorProps) {
  /** 国际化翻译函数。 */
  const { t } = useTranslation();
  /** 各枚举展示名映射。 */
  const labels = useLabels();
  /** 当前是否为静态响应体模式。 */
  const isStatic = action.mode === MockResponseMode.Static;
  /** 静态模式的响应体类型（缺省 JSON，兼容旧数据）。 */
  const bodyType = action.bodyType ?? DEFAULT_MOCK_BODY_TYPE;
  /** 仅在 JSON 类型下才把「非合法 JSON」当作提示——其他类型本就允许任意文本。 */
  const invalidJsonBody =
    isStatic &&
    bodyType === MockBodyType.Json &&
    action.body.trim().length > 0 &&
    !tryParseJson(action.body).ok;
  /** 编辑器高亮语言：动态模式为 JS；静态模式按响应体类型映射（HTML/XML/文本回退纯文本）。 */
  const editorLanguage: CodeEditorLanguage = isStatic
    ? MOCK_BODY_TYPE_EDITOR_LANGUAGE[bodyType]
    : 'javascript';
  /** 是否已开启「基于真实响应」：状态码沿用真实响应，自定义响应头会叠加到真实响应头上。 */
  const isPassthrough = action.passthrough === true;
  /** 当前响应是否以 SSE 事件流方式交付。 */
  const isSse = action.delivery === MockResponseDelivery.Sse;
  /** 已配置的自定义响应头数量。 */
  const responseHeaderCount = Object.keys(action.responseHeaders ?? {}).length;
  /** 响应头编辑区是否展开；已有自定义响应头时默认展开，避免隐藏配置被忽略。 */
  const [headersOpen, setHeadersOpen] = useState(() => responseHeaderCount > 0);
  /** SSE 事件的发送方式；缺省自动发送以兼容已有规则。 */
  const sseSendMode = action.sseSendMode ?? SseSendMode.Auto;
  /** SSE 编辑器使用的事件列表。 */
  const sseEvents = action.sseEvents ?? [];

  return (
    <div className="space-y-3">
      <MockDeliveryControls action={action} onChange={onChange} />
      {/* 响应头（选填）：位于状态码与响应体之间，贴合 HTTP 报文结构；未配置时默认折叠节省空间。 */}
      <div className="rounded-md border border-border">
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
            <span className="text-xs font-medium">
              {t('ruleEditor.mockActionEditor.responseHeadersLabel')}
            </span>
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
          <div className="border-t border-border px-3 py-3">
            <MockResponseHeadersEditor
              initialValue={action.responseHeaders}
              passthrough={isPassthrough}
              sse={isSse}
              onChange={(responseHeaders) => onChange({ ...action, responseHeaders })}
            />
          </div>
        )}
      </div>
      {isSse ? (
        <SseEventsEditor
          events={sseEvents}
          sendMode={sseSendMode}
          disabled={disabled}
          onEventsChange={(nextSseEvents) => onChange({ ...action, sseEvents: nextSseEvents })}
        />
      ) : (
        <CodeEditor
          language={editorLanguage}
          value={isStatic ? action.body : action.functionCode ?? ''}
          disabled={disabled}
          onChange={(next) =>
            onChange(isStatic ? { ...action, body: next } : { ...action, functionCode: next })
          }
          headerStart={
            isStatic ? (
              <Select
                value={bodyType}
                onValueChange={(value) => onChange({ ...action, bodyType: value as MockBodyType })}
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
            ) : undefined
          }
          headerEnd={isStatic ? <DynamicVariableHint /> : undefined}
        />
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
