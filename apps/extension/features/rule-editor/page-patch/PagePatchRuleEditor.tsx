import { useEffect, useId, useRef, useState } from 'react';
import { Columns2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { BaseRule, PagePatchRule } from '@req-freedom/shared';
import {
  ALL_URLS_PATTERN,
  isRequestPagePatchRule,
  MatchType,
  MockResponseDelivery,
  MockResponseMode,
  RuleActionType,
} from '@req-freedom/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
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
import {
  getExactFieldError,
  getPrefixFieldError,
  type RevealErrorRequest,
} from '../dnr/dnr-error-paths';
import { MatchTester } from '../MatchTester';
import { MethodPicker } from '../MethodPicker';
import { ScopeEditor } from '../ScopeEditor';
import { CollapsibleSection } from '../shared/CollapsibleSection';
import { FieldRow } from '../shared/FieldRow';
import { SchemaFieldKey, SchemaObjectContainer } from '../shared/SchemaNode';
import { usePatternValidation } from '../usePatternValidation';
import { isAdvancedPagePatchField } from './page-patch-error-paths';
import { PagePatchRuleJsonPreview } from './PagePatchRuleJsonPreview';
import { usePagePatchDraft } from './usePagePatchDraft';

/** `PagePatchRuleEditor` 组件属性。 */
interface PagePatchRuleEditorProps {
  /** 初始页面补丁规则快照（挂载时读取）。 */
  initialRule: PagePatchRule;
  /** 顶层壳管理的公共元信息（`id`、`name`、`enabled`）。 */
  baseMeta: BaseRule;
  /** 是否处于 HAR 批量嵌入模式（嵌入时隐藏宽屏分栏预览并改用内联高级折叠区）。 */
  embedded?: boolean;
  /** 桌面宽屏下是否开启右侧并排 JSON 预览。 */
  splitPreview?: boolean;
  /** 切换并排 JSON 预览回调。 */
  onSplitPreviewChange?: (next: boolean) => void;
  /** 受控的「高级配置」展开态（由 `RuleEditor` 底栏开关管理，默认 `false`）。 */
  showAllFields?: boolean;
  /** 校验出错命中隐藏高级字段时通知父级打开底栏「高级配置」开关。 */
  onShowAllFieldsChange?: (next: boolean) => void;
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
 * 页面补丁规则编辑器分支（对齐 DNR 编辑器结构）：
 * - Level 1 渲染顺序为 `condition` → `actions`（文档注入时为 `action`），附带 `target` 徽标与真实 JSON 键名；
 * - 动作区保留左选右配 `ActionWorkbench`，内部展示真实键名与精确字段报错；
 * - 底栏「高级配置」开关控制 `bodyMatch`、`scope` 与 Mock `statusText`（嵌入模式回退为内联折叠区）；
 * - 提供底部折叠 / 桌面宽屏右侧并排的 `pagePatch` 实时只读 JSON 预览。
 * @param props 初始规则、公共元信息、布局与高级展开态控制、校验错误与锚点注册器
 * @returns 页面补丁配置表单元素
 */
export function PagePatchRuleEditor({
  initialRule,
  baseMeta,
  embedded = false,
  splitPreview = false,
  onSplitPreviewChange,
  showAllFields = false,
  onShowAllFieldsChange,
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
  /** 底部规则预览折叠区展开状态（未开启分栏预览时使用）。 */
  const [bottomPreviewOpen, setBottomPreviewOpen] = useState(false);
  /** 页面补丁草稿状态控制器。 */
  const {
    conditionDraft,
    actionValues,
    selectedActionTypes,
    draft,
    previewPagePatch,
    isDocumentTarget,
    allUrlsSelected,
    focusedActionType,
    embeddedAdvancedOpen,
    supportsBodyMatch,
    getActionPath,
    patchConditionDraft,
    setFocusedActionType,
    setEmbeddedAdvancedOpen,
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
  const patternValidation = usePatternValidation(t, draft.pagePatch.condition);
  /** 合并提交校验与当前输入提示，统一显示在匹配内容字段下方。 */
  const patternError =
    getExactFieldError(error, 'pagePatch.condition.pattern') ??
    (patternValidation.issue ?? undefined);
  /** 条件容器级校验错误。 */
  const conditionError = getExactFieldError(error, 'pagePatch.condition');
  /** 请求方法校验错误。 */
  const methodsError = getExactFieldError(error, 'pagePatch.condition.methods');
  /** 请求体匹配校验错误。 */
  const bodyMatchError = getPrefixFieldError(error, ['pagePatch.condition.bodyMatch']);
  /** 作用域校验错误。 */
  const scopeError = getPrefixFieldError(error, ['pagePatch.condition.scope']);
  /** 动作容器级精确键名（请求级 `actions`，文档级 `action`）。 */
  const actionsFieldKey = isDocumentTarget ? 'action' : 'actions';
  /** 动作容器级精确字段路径。 */
  const actionsPath = `pagePatch.${actionsFieldKey}`;
  /** 动作容器级校验错误。 */
  const actionsError = getExactFieldError(error, actionsPath);
  /** 顶层 `pagePatch` 容器错误。 */
  const rootError =
    getExactFieldError(error, 'pagePatch') ?? getExactFieldError(error, 'pagePatch.target');
  /** 嵌入模式下判断当前 Mock 是否已携带非空 `statusText`，确保 HAR 导入后可直接编辑。 */
  const hasMockStatusText =
    isRequestPagePatchRule(draft) &&
    draft.pagePatch.actions.some(
      (action) =>
        action.type === RuleActionType.MockResponse &&
        action.delivery === MockResponseDelivery.Buffered &&
        !(action.mode === MockResponseMode.Dynamic && action.passthrough === true) &&
        Boolean(action.statusText),
    );
  /** 动作子表单内是否展开高级字段（如 Mock `statusText`）。 */
  const showActionAdvancedFields = embedded
    ? embeddedAdvancedOpen || hasMockStatusText
    : showAllFields;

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
    if (!revealRequest) {
      return;
    }
    revealErrorField(revealRequest.field);
    if (!embedded && isAdvancedPagePatchField(revealRequest.field)) {
      onShowAllFieldsChange?.(true);
    }
  }, [embedded, onShowAllFieldsChange, revealErrorField, revealRequest]);

  /** 嵌入模式下高级折叠区的已配置摘要。 */
  const embeddedAdvancedSummary = [
    ...(supportsBodyMatch && isRequestPagePatchRule(draft) && draft.pagePatch.condition.bodyMatch
      ? [t('ruleEditor.bodyMatchLabel')]
      : []),
    ...(draft.pagePatch.condition.scope
      ? [labels.RULE_SCOPE_TYPE_LABELS[draft.pagePatch.condition.scope.type]]
      : []),
  ].join(' · ');
  /** 高级条件字段区域（`bodyMatch` 与 `scope`）。 */
  const advancedConditionFields = (
    <>
      {supportsBodyMatch && (
        <FieldRow
          layout="vertical"
          label={t('ruleEditor.bodyMatchLabel')}
          badge={<SchemaFieldKey name="bodyMatch" />}
          error={bodyMatchError}
          ref={registerField('pagePatch.condition.bodyMatch')}
        >
          <BodyMatchEditor
            value={isRequestPagePatchRule(draft) ? draft.pagePatch.condition.bodyMatch : undefined}
            invalid={Boolean(bodyMatchError)}
            valueRef={registerField('pagePatch.condition.bodyMatch.value')}
            showFieldKeys
            onChange={setBodyMatch}
          />
        </FieldRow>
      )}
      <FieldRow
        layout="vertical"
        label={t('ruleEditor.scope')}
        badge={<SchemaFieldKey name="scope" />}
        error={scopeError}
        ref={registerField('pagePatch.condition.scope.targets')}
      >
        <ScopeEditor
          value={draft.pagePatch.condition.scope}
          invalid={Boolean(scopeError)}
          onChange={setScope}
        />
      </FieldRow>
    </>
  );

  /** 当前是否激活宽屏分栏布局。 */
  const isSplitActive = splitPreview && !embedded;

  /** 主表单区：`condition` → `actions` / `action` → 底部折叠 JSON 预览。 */
  const formContent = (
    <div ref={registerField('pagePatch')} className="min-w-0 space-y-4">
      {rootError && <p className="text-xs text-destructive">{rootError}</p>}

      <SchemaObjectContainer
        dataNamespace="page-patch"
        level={1}
        fieldKey="condition"
        path="condition"
        title={t('ruleEditor.dnr.condition.sectionTitle')}
        badges={
          <Badge variant="muted" className="px-1.5 py-0 font-mono text-[10px] font-normal">
            {`target: ${draft.pagePatch.target}`}
          </Badge>
        }
        error={conditionError}
        containerRef={registerField('pagePatch.condition')}
      >
        <FieldRow
          layout="vertical"
          label={t('ruleEditor.matchType')}
          htmlFor={matchTypeSelectId}
          badge={<SchemaFieldKey name="matchType" />}
        >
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
          <p className="text-xs text-muted-foreground">
            {t('ruleEditor.pagePatch.allUrlsSerializedHint')}
          </p>
        ) : (
          <FieldRow
            layout="vertical"
            label={t('ruleEditor.pattern')}
            htmlFor={patternInputId}
            required
            badge={<SchemaFieldKey name="pattern" />}
            error={patternError}
            ref={registerField('pagePatch.condition.pattern')}
          >
            <div className="flex items-center gap-2">
              <Input
                id={patternInputId}
                className="flex-1 font-mono text-xs"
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

        {isDocumentTarget ? (
          <p className="text-xs text-muted-foreground">
            {t('ruleEditor.pagePatch.documentConditionHint')}
          </p>
        ) : (
          <FieldRow
            layout="vertical"
            label={t('ruleEditor.methods')}
            badge={<SchemaFieldKey name="methods" />}
            error={methodsError}
            ref={registerField('pagePatch.condition.methods')}
          >
            <MethodPicker draft={draft} onToggle={toggleMethod} onSelectAll={selectAllMethods} />
          </FieldRow>
        )}

        {embedded ? (
          <CollapsibleSection
            title={t('ruleEditor.advanced')}
            badges={
              <span className="text-xs font-normal text-muted-foreground">
                {t('ruleEditor.optional')}
              </span>
            }
            summary={embeddedAdvancedSummary || undefined}
            open={embeddedAdvancedOpen}
            onOpenChange={setEmbeddedAdvancedOpen}
            hasError={Boolean(bodyMatchError || scopeError)}
          >
            {advancedConditionFields}
          </CollapsibleSection>
        ) : (
          showAllFields && advancedConditionFields
        )}
      </SchemaObjectContainer>

      <SchemaObjectContainer
        dataNamespace="page-patch"
        level={1}
        fieldKey={actionsFieldKey}
        path={actionsFieldKey}
        title={t('ruleEditor.dnr.action.sectionTitle')}
        hint={
          <div className="space-y-1">
            <span className="block">{t('ruleEditor.actionGroup.pagePatch.hint')}</span>
            <span className="block text-muted-foreground">
              {t('ruleEditor.actionGroup.pagePatch.note')}
            </span>
          </div>
        }
        error={actionsError}
        containerRef={registerField(actionsPath)}
      >
        <ActionWorkbench
          selectedTypes={selectedActionTypes}
          actionValues={actionValues}
          focusedType={focusedActionType}
          getActionPath={getActionPath}
          showAdvancedFields={showActionAdvancedFields}
          onToggle={toggleAction}
          onFocus={setFocusedActionType}
          onChange={setAction}
          onRemove={removeAction}
          error={error}
          registerField={registerField}
        />
      </SchemaObjectContainer>

      {/* 未开启分栏预览时（或在窄屏回退时）提供底部可折叠规则预览 */}
      <div className={isSplitActive ? 'lg:hidden' : undefined}>
        <CollapsibleSection
          title={t('ruleEditor.jsonPreview.title')}
          open={bottomPreviewOpen}
          onOpenChange={setBottomPreviewOpen}
          headerEnd={
            !embedded && onSplitPreviewChange ? (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                className="hidden h-6 px-2 text-[11px] lg:inline-flex"
                onClick={() => onSplitPreviewChange(true)}
              >
                <Columns2 className="size-3" />
                {t('ruleEditor.jsonPreview.openSplit')}
              </Button>
            ) : undefined
          }
        >
          <PagePatchRuleJsonPreview pagePatch={previewPagePatch} />
        </CollapsibleSection>
      </div>
    </div>
  );

  if (!isSplitActive) {
    return formContent;
  }

  return (
    <div className="min-w-0 lg:grid lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start lg:gap-4">
      {formContent}
      <aside className="hidden lg:sticky lg:top-0 lg:block">
        <PagePatchRuleJsonPreview
          pagePatch={previewPagePatch}
          onCloseSplit={onSplitPreviewChange ? () => onSplitPreviewChange(false) : undefined}
          className="[&_.cm-scroller]:max-h-[54vh]"
        />
      </aside>
    </div>
  );
}
