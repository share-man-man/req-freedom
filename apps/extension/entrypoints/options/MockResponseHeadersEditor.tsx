import { useTranslation } from 'react-i18next';
import { isForbiddenPageResponseHeader } from '@req-freedom/shared';
import { AlertBanner } from '@/components/ui/alert-banner';
import KeyValueEditor from './KeyValueEditor';

/** MockResponseHeadersEditor 组件属性。 */
interface MockResponseHeadersEditorProps {
  /** 初始响应头键值映射（挂载时读取，保留未填完的临时空行）。 */
  initialValue?: Record<string, string>;
  /** 是否处于「基于真实响应改写」模式。 */
  passthrough?: boolean;
  /** 是否处于 SSE 事件流模式。 */
  sse?: boolean;
  /** 响应头变更回调；全部为空时返回 undefined。 */
  onChange: (next: Record<string, string> | undefined) => void;
}

/**
 * Mock 返回响应头编辑器：基于通用 `KeyValueEditor` 薄包装，
 * 并针对受保护响应头（如 `Set-Cookie`）、基于真实响应与 SSE 场景补充对应提示。
 * @param props 初始响应头、模式标记与变更回调
 */
export default function MockResponseHeadersEditor({
  initialValue,
  passthrough = false,
  sse = false,
  onChange,
}: MockResponseHeadersEditorProps) {
  const { t } = useTranslation();

  /** 按当前 Mock 模式选择对应的响应头生效说明文案键。 */
  const hintKey = sse
    ? 'ruleEditor.mockActionEditor.responseHeadersSseHint'
    : passthrough
      ? 'ruleEditor.mockActionEditor.responseHeadersPassthroughHint'
      : 'ruleEditor.mockActionEditor.responseHeadersHint';

  return (
    <KeyValueEditor
      initialValue={initialValue}
      keyPlaceholder={t('headersEditor.headerNamePlaceholder')}
      valuePlaceholder={t('headersEditor.valuePlaceholder')}
      deleteLabel={t('headersEditor.delete')}
      addLabel={t('ruleEditor.mockActionEditor.addResponseHeader')}
      onChange={(record) => onChange(Object.keys(record).length > 0 ? record : undefined)}
      renderRowExtra={(row) =>
        isForbiddenPageResponseHeader(row.key) ? (
          <AlertBanner variant="warning">
            {t('ruleEditor.mockActionEditor.forbiddenResponseHeaderWarning')}
          </AlertBanner>
        ) : null
      }
      footer={<AlertBanner variant="info">{t(hintKey)}</AlertBanner>}
    />
  );
}
