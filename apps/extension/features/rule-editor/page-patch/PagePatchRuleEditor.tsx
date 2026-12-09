import { useEffect, useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { BaseRule, PagePatchRule } from '@req-freedom/shared';
import { ALL_URLS_PATTERN, MatchType } from '@req-freedom/shared';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useLabels } from '@/lib/labels';
import type { ValidationError } from '@/lib/rule-validation';
import { ActionWorkbench } from '../ActionWorkbench';
import { BodyMatchEditor } from '../BodyMatchEditor';
import { MatchTester } from '../MatchTester';
import { MethodPicker } from '../MethodPicker';
import { ScopeEditor } from '../ScopeEditor';
import { CollapsibleSection } from '../shared/CollapsibleSection';
import { FieldRow } from '../shared/FieldRow';
import { usePatternValidation } from '../usePatternValidation';
import { usePagePatchDraft } from './usePagePatchDraft';

/** 校验错误自动展开/聚焦指令。 */
interface RevealErrorRequest {
  /** 出错字段锚点 key。 */
  field: string;
  /** 递增序号，确保重复提交同一错误时仍触发自动展开。 */
  seq: number;
}

/** `PagePatchRuleEditor` 组件属性。 */
interface PagePatchRuleEditorProps {
  /** 初始页面补丁规则快照（挂载时读取）。 */
  initialRule: PagePatchRule;
  /** 顶层壳管理的公共元信息（`id`、`name`、`enabled`）。 */
  baseMeta: BaseRule;
  /** 草稿变化时回传给顶层壳。 */
  onDraftChange: (rule: PagePatchRule) => void;
  /** 当前提交/外部校验错误。 */
  error: ValidationError | null;
  /** 需要展开/聚焦到出错字段的请求。 */
  revealRequest: RevealErrorRequest | null;
  /** 注册滚动定位锚点的工厂。 */
  registerField: (key: string) => (element: HTMLElement | null) => void;
}

/**
 * 页面补丁规则编辑器分支：完整保留原有动作工作台、URL 匹配、请求方法与高级（请求体匹配 / 作用域）配置，
 * 与网络层（DNR）彻底解耦。
 * @param props 初始规则、公共元信息、变更回调、校验错误与锚点注册器
 * @returns 页面补丁配置表单元素
 */
export function PagePatchRuleEditor({
  initialRule,
  baseMeta,
  onDraftChange,
  error,
  revealRequest,
  registerField,
}: PagePatchRuleEditorProps) {
  /** 国际化翻译函数。 */
  const { t } = useTranslation();
  /** 控件 DOM ID 前缀。 */
  const idPrefix = useId();
  /** 匹配方式下拉 DOM ID。 */
  const matchTypeSelectId = `${idPrefix}-match-type`;
  /** 匹配内容输入框 DOM ID。 */
  const patternInputId = `${idPrefix}-pattern`;
  /** 各枚举展示名映射。 */
  const labels = useLabels();
  /** 页面补丁草稿状态控制器。 */
  const {
    conditionDraft,
    actionValues,
    selectedActionTypes,
    draft,
    allUrlsSelected,
    focusedActionType,
    advancedOpen,
    supportsBodyMatch,
    patchConditionDraft,
    setFocusedActionType,
    setAdvancedOpen,
    setAction,
    toggleMethod,
    selectAllMethods,
    changeMatchType,
    toggleAction,
    removeAction,
    setBodyMatch,
    setScope,
    revealErrorField,
  } = usePagePatchDraft(initialRule, baseMeta);
  /** 匹配内容输入与失焦时的即时校验状态。 */
  const patternValidation = usePatternValidation(t, draft);
  /** 合并提交校验与当前输入提示，统一显示在匹配内容字段下方。 */
  const patternError =
    error?.field === 'pattern' ? error.message : (patternValidation.issue ?? undefined);

  /** 记录上一次同步给顶层壳的草稿引用，跳过首次挂载时的无变更回传。 */
  const lastDraftRef = useRef<PagePatchRule>(draft);

  useEffect(() => {
    if (lastDraftRef.current === draft) {
      return;
    }
    lastDraftRef.current = draft;
    onDraftChange(draft);
  }, [draft, onDraftChange]);

  useEffect(() => {
    if (revealRequest) {
      revealErrorField(revealRequest.field);
    }
  }, [revealRequest, revealErrorField]);

  /** 高级面板内已配置的条件摘要，折叠时显示便于发现隐藏条件。 */
  const advancedSummary = [
    ...(supportsBodyMatch && draft.bodyMatch ? [t('ruleEditor.bodyMatchLabel')] : []),
    ...(draft.scope ? [labels.RULE_SCOPE_TYPE_LABELS[draft.scope.type]] : []),
  ].join(' · ');
  /** 高级面板内部是否存在校验错误。 */
  const hasAdvancedError = error?.field === 'bodyMatch' || error?.field === 'scope';

  return (
    <div className="space-y-6">
      <section className="space-y-4">
        <div ref={registerField('actions')}>
          <ActionWorkbench
            selectedTypes={selectedActionTypes}
            actionValues={actionValues}
            focusedType={focusedActionType}
            onToggle={toggleAction}
            onFocus={setFocusedActionType}
            onChange={setAction}
            onRemove={removeAction}
            errorField={error?.field}
            errorMessage={error?.message}
            registerField={registerField}
          />
          {error?.field === 'actions' && (
            <p className="mt-2 text-xs text-destructive">{error.message}</p>
          )}
        </div>
      </section>
      <section className="space-y-4">
        <FieldRow label={t('ruleEditor.matchType')} htmlFor={matchTypeSelectId}>
          <Select
            value={allUrlsSelected ? ALL_URLS_PATTERN : conditionDraft.matchType}
            onValueChange={(value) => {
              patternValidation.onChange();
              changeMatchType(value as MatchType | typeof ALL_URLS_PATTERN);
            }}
          >
            <SelectTrigger id={matchTypeSelectId} className="w-[180px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_URLS_PATTERN}>
                {t('ruleEditor.matchMode.allUrls')}
              </SelectItem>
              {Object.values(MatchType).map((type) => (
                <SelectItem key={type} value={type}>
                  {labels.MATCH_TYPE_LABELS[type]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FieldRow>
        {allUrlsSelected ? (
          <p className="text-sm text-muted-foreground">
            {t('ruleEditor.matchMode.allUrlsHint')}
          </p>
        ) : (
          <FieldRow
            label={t('ruleEditor.pattern')}
            htmlFor={patternInputId}
            error={patternError}
            ref={registerField('pattern')}
          >
            <div className="flex items-center gap-2">
              <Input
                id={patternInputId}
                className="flex-1"
                aria-invalid={Boolean(patternError)}
                value={conditionDraft.pattern}
                onChange={(event) => {
                  patternValidation.onChange();
                  patchConditionDraft({ pattern: event.target.value });
                }}
                onBlur={patternValidation.onBlur}
              />
              <MatchTester draft={draft} />
            </div>
          </FieldRow>
        )}
        <FieldRow
          label={t('ruleEditor.methods')}
          error={error?.field === 'methods' ? error.message : undefined}
          ref={registerField('methods')}
        >
          <MethodPicker draft={draft} onToggle={toggleMethod} onSelectAll={selectAllMethods} />
        </FieldRow>
        <CollapsibleSection
          title={t('ruleEditor.advanced')}
          badges={
            <span className="text-xs font-normal text-muted-foreground">
              {t('ruleEditor.optional')}
            </span>
          }
          summary={advancedSummary || undefined}
          open={advancedOpen}
          onOpenChange={setAdvancedOpen}
          hasError={hasAdvancedError}
        >
          {supportsBodyMatch && (
            <FieldRow
              label={t('ruleEditor.bodyMatchLabel')}
              error={error?.field === 'bodyMatch' ? error.message : undefined}
              ref={registerField('bodyMatch')}
            >
              <BodyMatchEditor
                value={draft.bodyMatch}
                invalid={error?.field === 'bodyMatch'}
                onChange={setBodyMatch}
              />
            </FieldRow>
          )}
          <FieldRow
            label={t('ruleEditor.scope')}
            error={error?.field === 'scope' ? error.message : undefined}
            ref={registerField('scope')}
          >
            <ScopeEditor
              value={draft.scope}
              invalid={error?.field === 'scope'}
              onChange={setScope}
            />
          </FieldRow>
        </CollapsibleSection>
      </section>
    </div>
  );
}
