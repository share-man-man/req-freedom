import { useEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { ChevronDown } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { normalizeRuleDraft } from '@req-freedom/core';
import type { Rule } from '@req-freedom/shared';
import { ALL_URLS_PATTERN, MatchType } from '@req-freedom/shared';
import { Button } from '@/components/ui/button';
import { DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useAsyncSubmitGuard } from '@/hooks/use-async-submit-guard';
import { useLabels } from '@/utils/labels';
import { validateRuleForSave, type ValidationError } from '@/utils/rule-validation';
import { ActionWorkbench } from './rule-editor/ActionWorkbench';
import { BodyMatchEditor } from './rule-editor/BodyMatchEditor';
import { MatchTester } from './rule-editor/MatchTester';
import { MethodPicker } from './rule-editor/MethodPicker';
import { ScopeEditor } from './rule-editor/ScopeEditor';
import { usePatternValidation } from './rule-editor/usePatternValidation';
import { useRuleDraft } from './rule-editor/useRuleDraft';

/** 供所属分组下拉选择的分组简要信息。 */
export interface GroupOption {
  /** 分组 ID。 */
  id: string;
  /** 分组名称。 */
  name: string;
}

/** RuleEditor 组件属性。 */
interface RuleEditorProps {
  /** 待编辑的规则初始值。 */
  rule: Rule;
  /** 是否处于新建规则模式。 */
  isNew: boolean;
  /** 可选目标分组列表。 */
  groups: GroupOption[];
  /** 当前规则所属的目标分组 ID。 */
  groupId: string;
  /** 保存校验通过后的提交回调。 */
  onSave: (rule: Rule, groupId: string) => void;
  /** 取消编辑回调。 */
  onCancel: () => void;
  /** 嵌入批量手风琴时隐藏对话框标题、滚动容器与底部按钮。 */
  embedded?: boolean;
  /** 是否展示所属分组字段，单条编辑默认展示。 */
  showGroup?: boolean;
  /** 是否展示规则名称字段，单条编辑默认展示。 */
  showName?: boolean;
  /** 嵌入模式下把草稿变化同步给父级。 */
  onDraftChange?: (rule: Rule) => void;
  /** 批量容器统一校验后传入的错误。 */
  externalError?: ValidationError | null;
}

/** 两栏表单字段属性。 */
interface FieldProps {
  /** 字段标签文案。 */
  label: string;
  /** 字段控件内容。 */
  children: ReactNode;
  /** 字段级校验错误提示。 */
  error?: string;
  /** 滚动锚点引用。 */
  innerRef?: Ref<HTMLDivElement>;
}

/**
 * 两栏表单字段：左列固定 80px 标签，右列 minmax(0,1fr) 防止长文本撑破布局。
 * @param props 字段标签、控件、校验错误与滚动锚点 ref
 * @returns 两栏字段布局元素
 */
function Field({ label, children, error, innerRef }: FieldProps) {
  return (
    <div ref={innerRef} className="grid grid-cols-[80px_minmax(0,1fr)] items-start gap-4">
      <Label className={`flex h-9 items-center ${error ? 'text-destructive' : 'text-muted-foreground'}`}>
        {label}
      </Label>
      <div className="min-w-0">
        {children}
        {error && <p className="mt-1 text-xs text-destructive">{error}</p>}
      </div>
    </div>
  );
}

/**
 * 规则编辑器主壳：先选「执行动作」明确要做什么，再配「命中条件」明确对谁生效。
 * 执行通道由动作类型自动推导，方法可选集随动作收敛，用户无需感知底层通道。
 * @param props 编辑器参数
 * @returns 规则编辑表单元素
 */
export default function RuleEditor({
  rule,
  isNew,
  groups,
  groupId,
  onSave,
  onCancel,
  embedded = false,
  showGroup = true,
  showName = true,
  onDraftChange,
  externalError,
}: RuleEditorProps) {
  /** 国际化翻译函数。 */
  const { t } = useTranslation();
  /** 各枚举展示名映射。 */
  const labels = useLabels();
  /** 规则草稿状态与动作/通道/方法联动控制器。 */
  const {
    baseDraft,
    actionValues,
    selectedActionTypes,
    draft,
    allUrlsSelected,
    focusedActionType,
    channelTab,
    advancedOpen,
    supportsBodyMatch,
    patchBaseDraft,
    setFocusedActionType,
    setChannelTab,
    toggleAdvancedOpen,
    setAction,
    toggleMethod,
    selectAllMethods,
    changeMatchType,
    toggleAction,
    removeAction,
    setBodyMatch,
    setScope,
    revealErrorField,
  } = useRuleDraft(rule);
  /** 保存目标分组。 */
  const [targetGroupId, setTargetGroupId] = useState(groupId);
  /** 异步保存防重入与过期草稿守卫。 */
  const { submitting: saving, run: runGuardedSave } = useAsyncSubmitGuard({ draft, targetGroupId });
  /** 表单校验错误（含定位字段）。 */
  const [error, setError] = useState<ValidationError | null>(null);
  /** 匹配内容在输入、失焦时的即时校验状态。 */
  const patternValidation = usePatternValidation(t, draft);
  /** 合并提交校验与当前输入提示，统一显示在匹配内容字段下方。 */
  const patternError =
    error?.field === 'pattern' ? error.message : patternValidation.issue ?? undefined;
  /** 各校验字段的滚动锚点：key 与 validateRule 返回的 field 对齐。 */
  const fieldRefs = useRef<Record<string, HTMLElement | null>>({});

  useEffect(() => {
    setError(null);
  }, [draft, targetGroupId]);

  useEffect(() => {
    onDraftChange?.(draft);
  }, [draft]);

  useEffect(() => {
    if (!externalError) {
      return;
    }
    setError(externalError);
    revealErrorField(externalError.field);
  }, [externalError, revealErrorField]);

  /**
   * 生成注册某个字段锚点的 ref 回调。
   * @param key 字段锚点 key
   * @returns 写入 fieldRefs 的 ref 回调
   */
  const registerField = (key: string) => (element: HTMLElement | null): void => {
    fieldRefs.current[key] = element;
  };

  /**
   * 执行异步校验与保存提交。
   * @returns 异步保存流程完成后的 Promise
   */
  const handleSave = async (): Promise<void> => {
    await runGuardedSave(async (isCurrent) => {
      /** 剥离不适用隐藏条件后的规则草稿。 */
      const normalized = normalizeRuleDraft(draft);
      /** 校验结果。 */
      const validation = await validateRuleForSave(t, normalized);
      if (!isCurrent()) return;
      if (validation) {
        setError(validation);
        revealErrorField(validation.field);
        requestAnimationFrame(() =>
          fieldRefs.current[validation.field]?.scrollIntoView({ behavior: 'smooth', block: 'center' }),
        );
        return;
      }
      onSave(normalized, targetGroupId);
    });
  };

  /** 高级面板内已配置的条件摘要，折叠时显示，便于发现隐藏其中的条件。 */
  const advancedSummary = [
    ...(supportsBodyMatch && draft.bodyMatch ? [t('ruleEditor.bodyMatchLabel')] : []),
    ...(draft.scope ? [labels.RULE_SCOPE_TYPE_LABELS[draft.scope.type]] : []),
  ].join(' · ');

  return (
    <div className={embedded ? 'min-w-0' : 'flex min-h-0 flex-1 flex-col overflow-hidden'}>
      {!embedded && (
        <DialogHeader className="shrink-0">
          <DialogTitle>{isNew ? t('ruleEditor.titleNew') : t('ruleEditor.titleEdit')}</DialogTitle>
        </DialogHeader>
      )}
      <div className={embedded ? 'space-y-6 px-4 py-4' : 'min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-5 [scrollbar-gutter:stable]'}>
        {(showGroup || showName) && (
          <div className={`grid gap-4 ${showGroup && showName ? 'grid-cols-2' : 'grid-cols-1'}`}>
            {showGroup && (
              <Field label={t('ruleEditor.group')}>
                <Select value={targetGroupId} onValueChange={setTargetGroupId}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {groups.map((group) => <SelectItem key={group.id} value={group.id}>{group.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Field>
            )}
            {showName && (
              <Field label={t('ruleEditor.name')} error={error?.field === 'name' ? error.message : undefined} innerRef={registerField('name')}>
                <Input aria-invalid={error?.field === 'name'} value={baseDraft.name} onChange={(event) => patchBaseDraft({ name: event.target.value })} />
              </Field>
            )}
          </div>
        )}
        <section className="space-y-4">
          <div ref={registerField('actions')}>
            <ActionWorkbench
              selectedTypes={selectedActionTypes}
              actionValues={actionValues}
              focusedType={focusedActionType}
              channelTab={channelTab}
              onChannelTab={setChannelTab}
              onToggle={toggleAction}
              onFocus={setFocusedActionType}
              onChange={setAction}
              onRemove={removeAction}
              errorField={error?.field}
              errorMessage={error?.message}
              registerField={registerField}
            />
            {error?.field === 'actions' && <p className="mt-2 text-xs text-destructive">{error.message}</p>}
          </div>
        </section>
        <section className="space-y-4">
          <Field label={t('ruleEditor.matchType')}>
            <Select
              value={allUrlsSelected ? ALL_URLS_PATTERN : baseDraft.matchType}
              onValueChange={(value) => {
                patternValidation.onChange();
                changeMatchType(value as MatchType | typeof ALL_URLS_PATTERN);
              }}
            >
              <SelectTrigger className="w-[180px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_URLS_PATTERN}>{t('ruleEditor.matchMode.allUrls')}</SelectItem>
                {Object.values(MatchType).map((type) => <SelectItem key={type} value={type}>{labels.MATCH_TYPE_LABELS[type]}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
          {allUrlsSelected ? (
            <p className="text-sm text-muted-foreground">{t('ruleEditor.matchMode.allUrlsHint')}</p>
          ) : (
            <Field label={t('ruleEditor.pattern')} error={patternError} innerRef={registerField('pattern')}>
              <div className="flex items-center gap-2">
                <Input
                  className="flex-1"
                  aria-invalid={Boolean(patternError)}
                  value={baseDraft.pattern}
                  onChange={(event) => {
                    patternValidation.onChange();
                    patchBaseDraft({ pattern: event.target.value });
                  }}
                  onBlur={patternValidation.onBlur}
                />
                <MatchTester draft={draft} />
              </div>
            </Field>
          )}
          <Field label={t('ruleEditor.methods')} error={error?.field === 'methods' ? error.message : undefined} innerRef={registerField('methods')}>
            <MethodPicker draft={draft} onToggle={toggleMethod} onSelectAll={selectAllMethods} />
          </Field>
          <div className="rounded-lg border border-border">
            <button type="button" onClick={toggleAdvancedOpen} className="flex w-full items-center gap-2 px-3 py-2.5 text-left" aria-expanded={advancedOpen}>
              <ChevronDown className={`size-4 shrink-0 text-muted-foreground transition-transform ${advancedOpen ? '' : '-rotate-90'}`} />
              <span className="text-sm font-medium">{t('ruleEditor.advanced')}</span>
              <span className="text-xs text-muted-foreground">{t('ruleEditor.optional')}</span>
              {!advancedOpen && advancedSummary && <span className="ml-auto truncate text-xs text-primary">{advancedSummary}</span>}
            </button>
            {advancedOpen && (
              <div className="space-y-4 border-t border-border px-3 py-4">
                {supportsBodyMatch && (
                  <Field label={t('ruleEditor.bodyMatchLabel')} error={error?.field === 'bodyMatch' ? error.message : undefined} innerRef={registerField('bodyMatch')}>
                    <BodyMatchEditor value={draft.bodyMatch} invalid={error?.field === 'bodyMatch'} onChange={setBodyMatch} />
                  </Field>
                )}
                <Field label={t('ruleEditor.scope')} error={error?.field === 'scope' ? error.message : undefined} innerRef={registerField('scope')}>
                  <ScopeEditor value={draft.scope} invalid={error?.field === 'scope'} onChange={setScope} />
                </Field>
              </div>
            )}
          </div>
        </section>
      </div>
      {!embedded && (
        <DialogFooter className="shrink-0">
          <Button variant="outline" onClick={onCancel}>{t('ruleEditor.cancel')}</Button>
          <Button disabled={saving} onClick={() => void handleSave()}>{t(saving ? 'ruleEditor.validating' : 'ruleEditor.save')}</Button>
        </DialogFooter>
      )}
    </div>
  );
}
