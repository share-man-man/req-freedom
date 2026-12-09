import { Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { AlertBanner } from '@/components/ui/alert-banner';
import { Button } from '@/components/ui/button';
import { DnrFieldKey } from './DnrSchemaNode';

/** 单条当前浏览器不支持但规则已包含的条件字段只读条目。 */
export interface UnsupportedConditionItem {
  /** 真实 DNR JSON 字段键名（如 `topDomains`、`responseHeaders`）。 */
  fieldKey: string;
  /** 语义字段路径（如 `condition.topDomains`），用于层级与测试标注。 */
  path: string;
  /** 只读值摘要（如域名列表或响应头名列表）。 */
  summary: string;
  /** 可选提交校验错误文案（导入规则含非法值时仍可展示与定位）。 */
  error?: string;
  /** 滚动定位锚点回调引用。 */
  fieldRef: (element: HTMLElement | null) => void;
  /** 点击「移除」按钮时的清理回调。 */
  onRemove: () => void;
}

/** `DnrUnsupportedConditionNotice` 组件属性。 */
interface DnrUnsupportedConditionNoticeProps {
  /** 不支持字段分组标识（如 `'topDomains'` 或 `'responseHeaders'`）。 */
  groupKey: 'topDomains' | 'responseHeaders';
  /** 已有值的只读条件字段列表（为空时不渲染）。 */
  items: readonly UnsupportedConditionItem[];
}

/**
 * 低版本浏览器遇到高版本导入规则时的高版本条件只读警告条：
 * 复用 `extensionPath` / 凭证裁剪兜底视觉（`border-warning/40 bg-warning/10`），
 * 提示当前浏览器不支持且规则未生效，提供单字段「移除」按钮；不点击移除则原样保留不丢数据。
 * @param props 分组标识与非空只读条件条目列表
 * @returns 紧凑警告条元素；无条目时返回 `null`
 */
export function DnrUnsupportedConditionNotice({
  groupKey,
  items,
}: DnrUnsupportedConditionNoticeProps) {
  /** 国际化翻译函数。 */
  const { t } = useTranslation();

  if (items.length === 0) {
    return null;
  }

  return (
    <div className="border-t border-border/50 pt-3.5">
      <div
        data-dnr-level={2}
        data-dnr-unsupported-field={groupKey}
        className="space-y-2 rounded-md border border-warning/40 bg-warning/10 p-2.5"
      >
        <AlertBanner variant="warning" className="border-0 bg-transparent p-0">
          {t('ruleEditor.dnr.common.unsupportedFieldNotice')}
        </AlertBanner>
        <div className="space-y-1.5">
          {items.map((item) => (
            <div
              key={item.fieldKey}
              ref={item.fieldRef}
              data-dnr-field={item.path}
              className="space-y-1 rounded border border-warning/40 bg-background/80 px-2.5 py-1.5 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                  <DnrFieldKey name={item.fieldKey} className="text-[10px]" />
                  <span className="min-w-0 break-all font-mono text-foreground">
                    {item.summary}
                  </span>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  className="h-5 shrink-0 px-1.5 text-destructive hover:text-destructive"
                  onClick={item.onRemove}
                >
                  <Trash2 className="size-3" />
                  {t('ruleEditor.dnr.common.removeField')}
                </Button>
              </div>
              {item.error && <p className="text-xs text-destructive">{item.error}</p>}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
