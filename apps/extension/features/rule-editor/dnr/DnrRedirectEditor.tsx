import { useId } from 'react';
import { ArrowRight, RotateCcw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { AlertBanner } from '@/components/ui/alert-banner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { ValidationError } from '@/lib/rule-validation';
import { FieldRow } from '../shared/FieldRow';
import { SegmentedControl, type SegmentedControlOption } from '../shared/SegmentedControl';
import { DnrFieldKey, DnrObjectContainer } from './DnrSchemaNode';
import { DnrUrlTransformEditor } from './DnrUrlTransformEditor';
import { getExactFieldError } from './dnr-error-paths';
import type { DnrDraftSlots } from './useDnrRuleDraft';

/** UI 暴露的重定向三选一模式（`extensionPath` 已按决策裁剪，仅导入兼容只读保留）。 */
type VisibleRedirectMode = 'url' | 'regexSubstitution' | 'transform';

/** `DnrRedirectEditor` 组件属性。 */
interface DnrRedirectEditorProps {
  /** 当前 DNR 全槽位草稿。 */
  slots: DnrDraftSlots;
  /** 局部更新槽位状态。 */
  patchSlots: (patch: Partial<DnrDraftSlots>) => void;
  /** 一键将 URL 匹配条件切换为 `regexFilter`。 */
  onSwitchToRegexFilter: () => void;
  /** 当前提交/外部校验错误。 */
  error: ValidationError | null;
  /** 注册滚动定位锚点的工厂。 */
  registerField: (key: string) => (element: HTMLElement | null) => void;
}

/**
 * `action.redirect` 编辑器：UI 暴露 `url` / `regexSubstitution` / `transform` 三选一；
 * 若编辑通过 JSON 导入且含 `extensionPath` 的规则，展示只读兼容提示卡并在未切模式时原样保留。
 * @param props 槽位状态、更新回调、快捷切正则回调与校验错误
 * @returns 重定向动作配置元素
 */
export function DnrRedirectEditor({
  slots,
  patchSlots,
  onSwitchToRegexFilter,
  error,
  registerField,
}: DnrRedirectEditorProps) {
  /** 国际化翻译函数。 */
  const { t } = useTranslation();
  /** 控件 DOM ID 前缀。 */
  const idPrefix = useId();
  /** 重定向容器级错误。 */
  const redirectError = getExactFieldError(error, 'dnr.action.redirect');
  /** `redirect.url` 错误。 */
  const urlError = getExactFieldError(error, 'dnr.action.redirect.url');
  /** `redirect.regexSubstitution` 错误。 */
  const regexSubError = getExactFieldError(error, 'dnr.action.redirect.regexSubstitution');
  /** `redirect.extensionPath` 错误（仅导入兼容态）。 */
  const extensionPathError = getExactFieldError(error, 'dnr.action.redirect.extensionPath');
  /** 当前是否处于保留导入 `extensionPath` 的只读兼容态。 */
  const isPreservingExtensionPath =
    slots.redirectMode === 'extensionPath' && slots.preservedExtensionPath !== undefined;
  /** 当前规则是否源自包含 `extensionPath` 的导入规则。 */
  const hasImportedExtensionPath = slots.preservedExtensionPath !== undefined;

  /** 三选一分段切换选项。 */
  const modeOptions: readonly SegmentedControlOption<VisibleRedirectMode>[] = [
    { value: 'url', label: t('ruleEditor.dnr.redirect.modeUrl') },
    { value: 'regexSubstitution', label: t('ruleEditor.dnr.redirect.modeRegexSubstitution') },
    { value: 'transform', label: t('ruleEditor.dnr.redirect.modeTransform') },
  ];

  return (
    <DnrObjectContainer
      level={2}
      fieldKey="redirect"
      path="action.redirect"
      title={t('ruleEditor.dnr.redirect.modeLabel')}
      error={redirectError}
      containerRef={registerField('dnr.action.redirect')}
      headerEnd={
        hasImportedExtensionPath && !isPreservingExtensionPath ? (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => patchSlots({ redirectMode: 'extensionPath' })}
          >
            <RotateCcw className="size-3" />
            {t('ruleEditor.dnr.redirect.restoreExtensionPath')}
          </Button>
        ) : undefined
      }
    >
      <SegmentedControl<VisibleRedirectMode>
        size="sm"
        value={(isPreservingExtensionPath ? '' : slots.redirectMode) as VisibleRedirectMode}
        options={modeOptions}
        ariaLabel={t('ruleEditor.dnr.redirect.modeLabel')}
        onValueChange={(redirectMode) => patchSlots({ redirectMode })}
      />

      {isPreservingExtensionPath && (
        <div
          ref={registerField('dnr.action.redirect.extensionPath')}
          data-dnr-level={3}
          data-dnr-field="action.redirect.extensionPath"
          className="space-y-2 rounded-md border border-warning/40 bg-warning/10 p-3"
        >
          <div className="flex items-center justify-between gap-2">
            <DnrFieldKey name="extensionPath" />
          </div>
          <AlertBanner variant="warning" className="border-0 bg-transparent p-0">
            {t('ruleEditor.dnr.redirect.extensionPathPrunedNotice')}
          </AlertBanner>
          <div className="rounded border border-warning/30 bg-background/80 px-2.5 py-1.5 font-mono text-xs text-foreground">
            {slots.preservedExtensionPath}
          </div>
          {extensionPathError && (
            <p className="text-xs text-destructive">{extensionPathError}</p>
          )}
        </div>
      )}

      {slots.redirectMode === 'url' && (
        <FieldRow
          layout="vertical"
          label={t('ruleEditor.dnr.redirect.urlLabel')}
          badge={<DnrFieldKey name="url" />}
          htmlFor={`${idPrefix}-redirect-url`}
          required
          description={t('ruleEditor.dnr.redirect.urlHint')}
          error={urlError}
          ref={registerField('dnr.action.redirect.url')}
        >
          <Input
            id={`${idPrefix}-redirect-url`}
            className="font-mono text-xs"
            aria-invalid={Boolean(urlError) || undefined}
            placeholder="https://example.com/target"
            value={slots.redirectUrl}
            onChange={(event) => patchSlots({ redirectUrl: event.target.value })}
          />
        </FieldRow>
      )}

      {slots.redirectMode === 'regexSubstitution' && (
        <div className="space-y-2">
          {slots.urlMode !== 'regexFilter' && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-warning/40 bg-warning/10 px-2.5 py-2">
              <AlertBanner variant="warning" className="flex-1 border-0 bg-transparent p-0">
                {t('ruleEditor.dnr.redirect.regexRequiresFilterWarning')}
              </AlertBanner>
              <Button
                type="button"
                variant="outline"
                size="xs"
                className="shrink-0 bg-background"
                onClick={onSwitchToRegexFilter}
              >
                {t('ruleEditor.dnr.redirect.switchToRegexFilter')}
                <ArrowRight className="size-3" />
              </Button>
            </div>
          )}
          <FieldRow
            layout="vertical"
            label={t('ruleEditor.dnr.redirect.regexSubstitutionLabel')}
            badge={<DnrFieldKey name="regexSubstitution" />}
            htmlFor={`${idPrefix}-regex-sub`}
            required
            description={t('ruleEditor.dnr.redirect.regexSubstitutionHint')}
            error={regexSubError}
            ref={registerField('dnr.action.redirect.regexSubstitution')}
          >
            <Input
              id={`${idPrefix}-regex-sub`}
              className="font-mono text-xs"
              aria-invalid={Boolean(regexSubError) || undefined}
              placeholder="https://new.example.com/\1"
              value={slots.regexSubstitution}
              onChange={(event) => patchSlots({ regexSubstitution: event.target.value })}
            />
          </FieldRow>
        </div>
      )}

      {slots.redirectMode === 'transform' && (
        <DnrUrlTransformEditor
          slots={slots}
          patchSlots={patchSlots}
          error={error}
          registerField={registerField}
        />
      )}
    </DnrObjectContainer>
  );
}
