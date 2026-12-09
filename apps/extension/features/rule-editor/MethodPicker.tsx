import { useTranslation } from 'react-i18next';
import { hasModifyRequestBody, isAllUrlsRule } from '@req-freedom/core';
import type { PagePatchRule } from '@req-freedom/shared';
import {
  BODY_HTTP_METHODS,
  HttpMethod,
  isDocumentPagePatchRule,
} from '@req-freedom/shared';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/cn';

/** MethodPicker 组件属性。 */
interface MethodPickerProps {
  /** 当前页面补丁规则草稿。 */
  draft: PagePatchRule;
  /** 单个方法切换回调。 */
  onToggle: (method: HttpMethod) => void;
  /** 选择「全部方法」（清空方法列表）回调。 */
  onSelectAll: () => void;
}

/**
 * 请求方法选择器：可选集随已选动作收敛，用户不会构造出非法组合。
 * @param props 方法选择器参数
 */
export function MethodPicker({ draft, onToggle, onSelectAll }: MethodPickerProps) {
  const { t } = useTranslation();
  if (isDocumentPagePatchRule(draft)) {
    return (
      <p className="pt-2 text-sm text-muted-foreground">
        {t('ruleEditor.methodPicker.scriptOnlyHint')}
      </p>
    );
  }
  /** 当前已选中的请求方法（缺省视作全部方法）。 */
  const selectedMethods = draft.pagePatch.condition.methods ?? [];
  /** 当前是否开启了请求体改写；仅改请求头时不限制 GET / HEAD。 */
  const hasRequestBody = hasModifyRequestBody(draft.pagePatch.actions);
  /** 依据动作收敛后的可选方法集：改请求体仅保留可携带 body 的方法。 */
  const methods: readonly HttpMethod[] = hasRequestBody
    ? BODY_HTTP_METHODS
    : Object.values(HttpMethod);

  return (
    <div>
      <div className="flex flex-wrap gap-2">
        {(!hasRequestBody || isAllUrlsRule(draft.pagePatch.condition)) && (
          <Button
            type="button"
            size="sm"
            variant={selectedMethods.length === 0 ? 'default' : 'outline'}
            className={cn('border', selectedMethods.length === 0 && 'border-transparent')}
            onClick={onSelectAll}
          >
            {t('ruleEditor.methodPicker.all')}
          </Button>
        )}
        {methods.map((method) => {
          /** 该请求方法是否已选中。 */
          const selected = selectedMethods.includes(method);
          return (
            <Button
              key={method}
              type="button"
              size="sm"
              variant={selected ? 'default' : 'outline'}
              className={cn('border', selected && 'border-transparent')}
              onClick={() => onToggle(method)}
            >
              {method}
            </Button>
          );
        })}
      </div>
      {hasRequestBody && (
        <p className="mt-1.5 text-xs text-muted-foreground">
          {t('ruleEditor.methodPicker.bodyHint')}
        </p>
      )}
    </div>
  );
}
