import { Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { RequestHeaderModification } from '@req-freedom/shared';
import { HeaderOperation, isForbiddenPageRequestHeader } from '@req-freedom/shared';
import { AlertBanner } from '@/components/ui/alert-banner';
import { Button } from '@/components/ui/button';
import { HeaderRowCard } from './HeaderRowCard';

/** PageRequestHeadersEditor 组件属性。 */
interface PageRequestHeadersEditorProps {
  /** 当前请求头修改项列表。 */
  value: RequestHeaderModification[];
  /** 修改项变化回调。 */
  onChange: (next: RequestHeaderModification[]) => void;
}

/**
 * 页面内补丁请求头编辑器：支持设置、追加与移除操作，并提示浏览器受保护请求头限制。
 * @param props 当前列表与变更回调
 */
export default function PageRequestHeadersEditor({
  value,
  onChange,
}: PageRequestHeadersEditorProps) {
  const { t } = useTranslation();

  /**
   * 修改某一行的字段。
   * @param index 行下标
   * @param patch 要修改的字段
   */
  const handleRowChange = (
    index: number,
    patch: Partial<RequestHeaderModification>,
  ): void => {
    onChange(
      value.map((item, currentIndex) => {
        if (currentIndex !== index) {
          return item;
        }
        /** 应用字段补丁后的新行。 */
        const next: RequestHeaderModification = { ...item, ...patch };
        if (next.operation === HeaderOperation.Remove) {
          delete next.value;
        } else if (next.value === undefined) {
          next.value = '';
        }
        return next;
      }),
    );
  };

  /** 新增一行默认请求头修改项。 */
  const handleAdd = (): void => {
    onChange([
      ...value,
      {
        operation: HeaderOperation.Set,
        header: '',
        value: '',
      },
    ]);
  };

  return (
    <div className="flex w-full flex-col items-start gap-2">
      {value.map((item, index) => (
        // 行没有稳定 ID，用下标作为 key（仅增删改场景，无排序需求）
        <HeaderRowCard
          key={index}
          operation={item.operation}
          onOperationChange={(operation) => handleRowChange(index, { operation })}
          header={item.header}
          onHeaderChange={(header) => handleRowChange(index, { header })}
          value={item.value ?? ''}
          onValueChange={(nextValue) => handleRowChange(index, { value: nextValue })}
          onDelete={() => onChange(value.filter((_, currentIndex) => currentIndex !== index))}
        >
          {/* 浏览器规范会静默忽略页面脚本对受保护请求头的修改，行内及时提醒切换网络层。 */}
          {isForbiddenPageRequestHeader(item.header) && (
            <AlertBanner variant="warning" className="mt-1.5">
              {t('ruleEditor.modifyRequestActionEditor.forbiddenHeaderWarning')}
            </AlertBanner>
          )}
        </HeaderRowCard>
      ))}
      <Button type="button" variant="outline" size="sm" onClick={handleAdd}>
        <Plus />
        {t('ruleEditor.modifyRequestActionEditor.addHeader')}
      </Button>
      <AlertBanner variant="info">
        {t('ruleEditor.modifyRequestActionEditor.headersHint')}
      </AlertBanner>
    </div>
  );
}
