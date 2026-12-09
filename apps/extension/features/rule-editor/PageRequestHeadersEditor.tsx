import { Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { RequestHeaderModification } from '@req-freedom/shared';
import { HeaderOperation, isForbiddenPageRequestHeader } from '@req-freedom/shared';
import { AlertBanner } from '@/components/ui/alert-banner';
import { Button } from '@/components/ui/button';
import type { ValidationError } from '@/lib/rule-validation';
import { getExactFieldError } from './dnr/dnr-error-paths';
import { HeaderRowCard } from './HeaderRowCard';

/** PageRequestHeadersEditor 组件属性。 */
interface PageRequestHeadersEditorProps {
  /** 当前请求头修改项列表。 */
  value: RequestHeaderModification[];
  /** `headers` 数组在规则 JSON 中的精确路径（如 `pagePatch.actions[0].headers`）。 */
  basePath?: string;
  /** 当前校验错误（用于精确高亮出错行的 `header` / `value`）。 */
  error?: ValidationError | null;
  /** 注册滚动定位锚点的工厂。 */
  registerField?: (key: string) => (element: HTMLElement | null) => void;
  /** 是否展示 `operation` / `header` / `value` 真实字段键名。 */
  showFieldKeys?: boolean;
  /** 修改项变化回调。 */
  onChange: (next: RequestHeaderModification[]) => void;
}

/** 单条请求头修改的局部更新载荷。 */
interface HeaderRowPatch {
  /** 更新后的操作类型。 */
  operation?: HeaderOperation;
  /** 更新后的请求头名称。 */
  header?: string;
  /** 更新后的请求头值。 */
  value?: string;
}

/**
 * 依据局部补丁构造严格判别的 `RequestHeaderModification`（`remove` 省略 `value`）。
 * @param current 当前行数据
 * @param patch 要合并的局部字段
 * @returns 严格符合判别联合约束的新行
 */
function applyHeaderRowPatch(
  current: RequestHeaderModification,
  patch: HeaderRowPatch,
): RequestHeaderModification {
  /** 合并后的操作类型。 */
  const operation = patch.operation ?? current.operation;
  /** 合并后的请求头名称。 */
  const header = patch.header ?? current.header;
  if (operation === HeaderOperation.Remove) {
    return { operation, header };
  }
  /** 合并后的请求头值（从 `remove` 切回 `set`/`append` 时初始化为空串）。 */
  const value = patch.value ?? (current.operation === HeaderOperation.Remove ? '' : current.value);
  return { operation, header, value };
}

/**
 * 页面内补丁请求头编辑器：支持设置、追加与移除操作，并提示浏览器受保护请求头限制与精确字段报错。
 * @param props 当前列表、字段路径、校验错误与变更回调
 * @returns 请求头修改项列表编辑区
 */
export default function PageRequestHeadersEditor({
  value,
  basePath,
  error = null,
  registerField,
  showFieldKeys = false,
  onChange,
}: PageRequestHeadersEditorProps) {
  /** 国际化翻译函数。 */
  const { t } = useTranslation();

  /**
   * 修改某一行的字段。
   * @param index 行下标
   * @param patch 要修改的字段
   */
  const handleRowChange = (index: number, patch: HeaderRowPatch): void => {
    onChange(
      value.map((item, currentIndex) =>
        currentIndex === index ? applyHeaderRowPatch(item, patch) : item,
      ),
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
      {value.map((item, index) => {
        /** 当前行精确字段路径。 */
        const rowPath = basePath ? `${basePath}[${index}]` : undefined;
        /** 当前行头名字段路径。 */
        const headerPath = rowPath ? `${rowPath}.header` : undefined;
        /** 当前行头值字段路径。 */
        const valuePath = rowPath ? `${rowPath}.value` : undefined;
        /** 当前行头名错误文案。 */
        const headerError = headerPath ? getExactFieldError(error, headerPath) : undefined;
        /** 当前行头值错误文案。 */
        const valueError = valuePath ? getExactFieldError(error, valuePath) : undefined;
        /** 当前行容器错误文案。 */
        const rowError =
          (rowPath ? getExactFieldError(error, rowPath) : undefined) ?? headerError ?? valueError;
        return (
          // 行没有稳定 ID，用下标作为 key（仅增删改场景，无排序需求）
          <HeaderRowCard
            key={index}
            rowRef={rowPath && registerField ? registerField(rowPath) : undefined}
            operation={item.operation}
            onOperationChange={(operation) => handleRowChange(index, { operation })}
            header={item.header}
            headerInvalid={Boolean(headerError)}
            headerRef={headerPath && registerField ? registerField(headerPath) : undefined}
            onHeaderChange={(header) => handleRowChange(index, { header })}
            value={item.operation === HeaderOperation.Remove ? '' : item.value}
            valueInvalid={Boolean(valueError)}
            valueRef={valuePath && registerField ? registerField(valuePath) : undefined}
            onValueChange={(nextValue) => handleRowChange(index, { value: nextValue })}
            onDelete={() => onChange(value.filter((_, currentIndex) => currentIndex !== index))}
            showFieldKeys={showFieldKeys}
            error={rowError}
          >
            {/* 浏览器规范会静默忽略页面脚本对受保护请求头的修改，行内及时提醒切换网络层。 */}
            {isForbiddenPageRequestHeader(item.header) && (
              <AlertBanner variant="warning" className="mt-1.5">
                {t('ruleEditor.modifyRequestActionEditor.forbiddenHeaderWarning')}
              </AlertBanner>
            )}
          </HeaderRowCard>
        );
      })}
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
