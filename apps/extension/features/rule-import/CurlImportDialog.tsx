import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  createRuleFromCurl,
  parseCurlRequest,
  type CurlRuleTarget,
} from '@req-freedom/core';
import type { Rule } from '@req-freedom/shared';
import { DnrRuleActionType, RuleActionType } from '@req-freedom/shared';
import { AlertBanner } from '@/components/ui/alert-banner';
import { Button } from '@/components/ui/button';
import { DialogFooter } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

/** cURL 导入可选的目标通道与默认动作。 */
const CURL_TARGET_OPTIONS: ReadonlyArray<{
  /** 目标动作枚举值。 */
  value: CurlRuleTarget;
  /** 按钮展示文案键。 */
  labelKey: string;
  /** 选中后的补充说明文案键。 */
  hintKey: string;
}> = [
  {
    value: RuleActionType.MockResponse,
    labelKey: 'curlImport.targetPagePatch',
    hintKey: 'curlImport.targetPagePatchHint',
  },
  {
    value: DnrRuleActionType.Redirect,
    labelKey: 'curlImport.targetDnr',
    hintKey: 'curlImport.targetDnrHint',
  },
];

/** CurlImportDialog 组件属性。 */
interface CurlImportDialogProps {
  /** 选择导入为 DNR 规则时预分配的全局唯一 `dnr.id`。 */
  nextDnrId: number;
  /** 取消导入。 */
  onCancel: () => void;
  /** 解析成功后进入单条规则编辑器。 */
  onContinue: (rule: Rule) => void;
}

/**
 * cURL 单条导入：支持选择目标通道（默认页面补丁 Mock / 可选网络层 DNR 重定向），
 * 解析请求生成规则草稿后交由单条规则编辑器继续完善。
 * @param props 预分配的 DNR ID 与取消、继续回调
 */
export function CurlImportDialog({ nextDnrId, onCancel, onContinue }: CurlImportDialogProps) {
  /** 国际化翻译函数。 */
  const { t } = useTranslation();
  /** 目标通道分组标题 DOM ID，供 `radiogroup` 的 `aria-labelledby` 引用。 */
  const targetLabelId = `${useId()}-curl-target`;
  /** cURL 文本。 */
  const [content, setContent] = useState('');
  /** 目标通道与默认动作（默认页面补丁 Mock）。 */
  const [target, setTarget] = useState<CurlRuleTarget>(RuleActionType.MockResponse);
  /** 解析错误文案。 */
  const [error, setError] = useState<string | null>(null);
  /** 当前选中目标对应的提示文案键。 */
  const activeHintKey =
    CURL_TARGET_OPTIONS.find((option) => option.value === target)?.hintKey ??
    'curlImport.targetPagePatchHint';

  /**
   * 解析 cURL 并按所选通道生成规则草稿，随后打开单条规则编辑器。
   */
  const handleContinue = (): void => {
    try {
      /** 解析出的 HTTP 请求。 */
      const request = parseCurlRequest(content);
      /** 按所选目标通道生成的规则草稿（DNR 规则预分配全局唯一 `dnr.id`，不附带 `bodyMatch`）。 */
      const rule =
        target === DnrRuleActionType.Redirect
          ? createRuleFromCurl(request, DnrRuleActionType.Redirect, { nextDnrId })
          : createRuleFromCurl(request, RuleActionType.MockResponse);
      onContinue(rule);
    } catch (cause) {
      /** core 返回的稳定错误代码。 */
      const code = cause instanceof Error ? cause.message : 'unknown';
      setError(t(`ruleImport.errors.${code}`, { defaultValue: code }));
    }
  };

  return (
    <div className="flex max-h-[82vh] min-h-0 flex-1 flex-col overflow-hidden">
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-5">
        <div className="space-y-2">
          <span id={targetLabelId} className="block text-sm font-medium leading-none">
            {t('curlImport.targetLabel')}
          </span>
          <div
            className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1"
            role="radiogroup"
            aria-labelledby={targetLabelId}
          >
            {CURL_TARGET_OPTIONS.map((option) => {
              /** 当前选项是否处于选中态。 */
              const active = target === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => setTarget(option.value)}
                  className={`rounded-md px-3 py-2 text-sm font-medium transition-colors ${
                    active
                      ? 'bg-background text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {t(option.labelKey)}
                </button>
              );
            })}
          </div>
          <p className="text-xs text-muted-foreground">{t(activeHintKey)}</p>
        </div>
        <div className="space-y-2">
          <Label htmlFor="curl-import-content">{t('ruleImport.curl.command')}</Label>
          <Textarea
            id="curl-import-content"
            className="min-h-56 resize-y font-mono text-xs"
            placeholder="curl 'https://example.com/api' -H 'Accept: application/json'"
            value={content}
            onChange={(event) => {
              setContent(event.target.value);
              setError(null);
            }}
          />
        </div>
        {error && <AlertBanner variant="destructive">{error}</AlertBanner>}
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onCancel}>
          {t('ruleEditor.cancel')}
        </Button>
        <Button disabled={!content.trim()} onClick={handleContinue}>
          {t('ruleImport.curl.continue')}
        </Button>
      </DialogFooter>
    </div>
  );
}
