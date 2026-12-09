import { useId } from 'react';
import { AlertTriangle, Check, ChevronDown } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { RuleImportCandidate } from '@req-freedom/core';
import type { PagePatchRule, Rule } from '@req-freedom/shared';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { summarizeRule } from '@/lib/rule-summary';
import type { ValidationError } from '@/lib/rule-validation';
import RuleEditor from '@/features/rule-editor/RuleEditor';

/** HAR 批量候选的 UI 状态。 */
export interface BatchCandidateState {
  /** core 生成的候选元数据（HAR 批量导入产出 `PagePatchRule`）。 */
  candidate: RuleImportCandidate<PagePatchRule>;
  /** 是否导入。 */
  selected: boolean;
  /** 当前编辑中的规则草稿。 */
  rule: Rule;
  /** 保存校验错误。 */
  error: ValidationError | null;
}

/** HarCandidateItem 组件属性。 */
interface HarCandidateItemProps {
  /** 当前候选状态。 */
  item: BatchCandidateState;
  /** 当前项是否展开。 */
  expanded: boolean;
  /** 当前选中的目标分组 ID。 */
  targetGroupId: string;
  /** 切换勾选状态的回调。 */
  onToggleSelected: () => void;
  /** 切换展开/折叠状态的回调。 */
  onToggleExpanded: () => void;
  /** 更新当前候选规则草稿的回调。 */
  onRuleChange: (rule: Rule) => void;
}

/**
 * HAR 批量导入中的单条候选手风琴项：支持勾选、展开预览与嵌入规则编辑器微调。
 * @param props 候选数据、展开状态与交互回调
 */
export function HarCandidateItem({
  item,
  expanded,
  targetGroupId,
  onToggleSelected,
  onToggleExpanded,
  onRuleChange,
}: HarCandidateItemProps) {
  /** 国际化翻译函数。 */
  const { t } = useTranslation();
  /** 候选规则名称输入框 DOM ID。 */
  const nameInputId = `${useId()}-candidate-name`;
  /** 通道安全的折叠头展示摘要，避免直接读取混合字段。 */
  const summary = summarizeRule(t, item.rule);

  return (
    <div
      className={`overflow-hidden rounded-lg border ${
        item.error ? 'border-destructive' : 'border-border'
      }`}
    >
      <div className="flex items-center gap-2 bg-muted/20 px-3 py-2">
        <button
          type="button"
          className="flex size-5 items-center justify-center rounded border border-input"
          aria-label={t('ruleImport.har.toggleSelection')}
          aria-pressed={item.selected}
          onClick={onToggleSelected}
        >
          {item.selected && <Check className="size-3.5 text-primary" />}
        </button>
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
          aria-expanded={expanded}
          onClick={onToggleExpanded}
        >
          <ChevronDown
            className={`size-4 shrink-0 transition-transform ${expanded ? '' : '-rotate-90'}`}
          />
          <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-xs">
            {summary.methodsCompactLabel}
          </span>
          <span className="min-w-0 flex-1 truncate text-sm font-medium">{item.rule.name}</span>
          <span
            className="max-w-72 truncate font-mono text-xs text-muted-foreground"
            title={summary.patternTitle}
          >
            {summary.patternText}
          </span>
          {(item.error || item.candidate.warnings.length > 0) && (
            <AlertTriangle
              className={`size-4 shrink-0 ${item.error ? 'text-destructive' : 'text-warning'}`}
            />
          )}
        </button>
      </div>
      {expanded && (
        <div className="border-t border-border">
          <div className="space-y-2 border-b border-border px-4 py-4">
            <Label htmlFor={nameInputId}>{t('ruleEditor.name')}</Label>
            <Input
              id={nameInputId}
              value={item.rule.name}
              aria-invalid={item.error?.field === 'name'}
              onChange={(event) => onRuleChange({ ...item.rule, name: event.target.value })}
            />
            {item.error?.field === 'name' && (
              <p className="text-xs text-destructive">{item.error.message}</p>
            )}
            {item.candidate.warnings.map((warning) => (
              <p key={warning} className="text-xs text-warning">
                {t(`ruleImport.warnings.${warning}`)}
              </p>
            ))}
          </div>
          <RuleEditor
            key={item.rule.id}
            rule={item.rule}
            isNew
            groups={[]}
            groupId={targetGroupId}
            embedded
            showGroup={false}
            showName={false}
            externalError={item.error}
            onDraftChange={onRuleChange}
            onSave={() => undefined}
            onCancel={() => undefined}
          />
        </div>
      )}
    </div>
  );
}
