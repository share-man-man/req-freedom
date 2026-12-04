import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { createRuleFromCurl, parseCurlRequest } from '@req-freedom/core';
import type { Rule } from '@req-freedom/shared';
import { RuleActionType } from '@req-freedom/shared';
import { AlertBanner } from '@/components/ui/alert-banner';
import { Button } from '@/components/ui/button';
import { DialogFooter } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

/** CurlImportDialog 组件属性。 */
interface CurlImportDialogProps {
  /** 取消导入。 */
  onCancel: () => void;
  /** 解析成功后进入原有单条规则编辑器。 */
  onContinue: (rule: Rule) => void;
}

/**
 * cURL 单条导入：只负责解析请求并生成规则草稿，后续继续复用原有单条编辑交互。
 * @param props 取消与继续回调
 */
export function CurlImportDialog({ onCancel, onContinue }: CurlImportDialogProps) {
  const { t } = useTranslation();
  /** cURL 文本。 */
  const [content, setContent] = useState('');
  /** 解析错误文案。 */
  const [error, setError] = useState<string | null>(null);

  /**
   * 解析 cURL 并打开单条规则编辑器。
   */
  const handleContinue = (): void => {
    try {
      /** 解析出的 HTTP 请求。 */
      const request = parseCurlRequest(content);
      // cURL 的价值是「拿到一个真实请求」，落到 Mock 才能立刻改响应；
      // 需要重定向的话在编辑器里换动作即可，不必在导入阶段先做选择。
      /** 固定按返回值 Mock 生成的规则草稿。 */
      const rule = createRuleFromCurl(request, RuleActionType.MockResponse);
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
        <p className="text-sm text-muted-foreground">{t('ruleImport.curl.hint')}</p>
        <div className="space-y-2">
          <Label htmlFor="curl-import-content">{t('ruleImport.curl.command')}</Label>
          <Textarea
            id="curl-import-content"
            className="min-h-64 resize-y font-mono text-xs"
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
