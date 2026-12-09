import { useCallback, useState } from 'react';
import { FileJson, Terminal } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { normalizeRuleDraft, parseHarRules } from '@req-freedom/core';
import type { Rule } from '@req-freedom/shared';
import { RuleImportWarningCode } from '@req-freedom/shared';
import { AlertBanner } from '@/components/ui/alert-banner';
import { Button } from '@/components/ui/button';
import { DialogFooter } from '@/components/ui/dialog';
import { FileDropZone } from '@/components/ui/file-drop-zone';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useAsyncSubmitGuard } from '@/lib/hooks/use-async-submit-guard';
import { validateRuleForSave } from '@/lib/rule-validation';
import type { GroupOption } from '@/features/rule-editor/RuleEditor';
import { HarCandidateItem, type BatchCandidateState } from './HarCandidateItem';
import { HAR_IMPORT_NEW_GROUP, HarTargetGroupCard } from './HarTargetGroupCard';

/** HAR 批量导入允许的文件扩展名。 */
const HAR_IMPORT_ACCEPT = '.har,application/json';

/**
 * 深度比较两份可序列化规则值是否等价（忽略键序与值为 `undefined` 的属性，严格区分 `""` / `[]` 与缺失）。
 * @param left 左侧值
 * @param right 右侧值
 * @returns 结构与值完全等价时返回 true
 */
function areJsonValuesEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) {
    return true;
  }
  if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object') {
    return false;
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
      return false;
    }
    return left.every((item, index) => areJsonValuesEqual(item, right[index]));
  }
  /** 左侧对象的键值对记录。 */
  const leftRecord = left as Record<string, unknown>;
  /** 右侧对象的键值对记录。 */
  const rightRecord = right as Record<string, unknown>;
  /** 左侧对象中非 `undefined` 的键列表。 */
  const leftKeys = Object.keys(leftRecord).filter((key) => leftRecord[key] !== undefined);
  /** 右侧对象中非 `undefined` 的键数量。 */
  const rightKeyCount = Object.keys(rightRecord).filter(
    (key) => rightRecord[key] !== undefined,
  ).length;
  if (leftKeys.length !== rightKeyCount) {
    return false;
  }
  return leftKeys.every(
    (key) =>
      Object.prototype.hasOwnProperty.call(rightRecord, key) &&
      areJsonValuesEqual(leftRecord[key], rightRecord[key]),
  );
}

/** HAR 批量保存参数。 */
export interface HarImportCommit {
  /** 目标分组 ID，临时值表示创建新分组。 */
  targetGroupId: string;
  /** 新分组名称。 */
  newGroupName: string;
  /** 是否导入后立即启用。 */
  enableImmediately: boolean;
  /** 已选中且通过校验的规则。 */
  rules: Rule[];
}

/** HarImportDialog 组件属性。 */
interface HarImportDialogProps {
  /** 当前可选分组。 */
  groups: GroupOption[];
  /** 取消导入。 */
  onCancel: () => void;
  /** 提交批量规则。 */
  onCommit: (commit: HarImportCommit) => Promise<void>;
}

/**
 * HAR 批量导入：文件解析、统一分组选择、逐条手风琴编辑和一次性提交。
 * @param props 分组选项与关闭、提交回调
 * @returns HAR 批量导入弹窗内容元素
 */
export function HarImportDialog({ groups, onCancel, onCommit }: HarImportDialogProps) {
  /** 国际化翻译函数。 */
  const { t } = useTranslation();
  /** 文件名。 */
  const [fileName, setFileName] = useState('');
  /** 待解析的 HAR JSON 文本。 */
  const [content, setContent] = useState('');
  /** 批量候选状态。 */
  const [items, setItems] = useState<BatchCandidateState[]>([]);
  /** 当前展开的候选规则 ID。 */
  const [expandedId, setExpandedId] = useState<string | null>(null);
  /** 目标分组。 */
  const [targetGroupId, setTargetGroupId] = useState(HAR_IMPORT_NEW_GROUP);
  /** 新建分组名称。 */
  const [newGroupName, setNewGroupName] = useState(t('ruleImport.har.defaultGroupName'));
  /** 是否导入后立即启用。 */
  const [enableImmediately, setEnableImmediately] = useState(false);
  /** 文件解析或提交错误。 */
  const [error, setError] = useState<string | null>(null);
  /** 异步提交防重入与过期表单守卫。 */
  const { submitting: saving, run: runGuardedCommit } = useAsyncSubmitGuard({
    items,
    targetGroupId,
    newGroupName,
    enableImmediately,
  });

  /**
   * 解析 HAR 文本并生成规则候选。
   * @param nextContent HAR JSON 原始文本
   * @param sourceName 可选的来源文件名，用于生成默认分组名
   */
  const parseContent = (nextContent: string, sourceName = ''): void => {
    try {
      /** core 生成的规则候选。 */
      const candidates = parseHarRules(nextContent);
      /** 重复请求默认不选，防止同一 URL + 方法产生互相覆盖的规则。 */
      const nextItems = candidates.map((candidate) => ({
        candidate,
        selected: !candidate.warnings.includes(RuleImportWarningCode.DuplicateRequest),
        rule: candidate.rule,
        error: null,
      }));
      setItems(nextItems);
      setExpandedId(nextItems[0]?.rule.id ?? null);
      setError(candidates.length === 0 ? t('ruleImport.har.noCandidates') : null);
      setNewGroupName(
        sourceName.replace(/\.har$/i, '').trim() || t('ruleImport.har.defaultGroupName'),
      );
    } catch (cause) {
      /** core 返回的稳定错误代码。 */
      const code = cause instanceof Error ? cause.message : 'unknown';
      setItems([]);
      setExpandedId(null);
      setError(t(`ruleImport.errors.${code}`, { defaultValue: code }));
    }
  };

  /**
   * 读取并解析选择或拖入的 HAR 文件。
   * @param file 用户提供的 HAR 文件
   * @returns 异步读取解析完成后的 Promise
   */
  const loadFile = async (file: File): Promise<void> => {
    try {
      /** HAR 文件中的原始文本。 */
      const nextContent = await file.text();
      setContent(nextContent);
      setFileName(file.name);
      parseContent(nextContent, file.name);
    } catch {
      setItems([]);
      setExpandedId(null);
      setError(t('ruleImport.har.readFailure'));
    }
  };

  /**
   * 切换指定候选的勾选状态；取消勾选时顺带清除其过期校验错误。
   * @param id 候选规则 ID
   */
  const handleToggleSelected = useCallback((id: string): void => {
    setItems((previous) =>
      previous.map((item) => {
        if (item.rule.id !== id) {
          return item;
        }
        /** 切换后的勾选态。 */
        const nextSelected = !item.selected;
        return {
          ...item,
          selected: nextSelected,
          error: nextSelected ? item.error : null,
        };
      }),
    );
  }, []);

  /**
   * 稳定引用的候选规则更新回调；仅当规则内容实际变化时替换条目并清除过期错误，
   * 避免嵌入编辑器挂载/同步触发无限重渲染或在展开失败项时瞬间抹掉 `item.error`。
   * @param nextRule 编辑器或名称输入框回传的最新规则草稿
   */
  const handleRuleChange = useCallback((nextRule: Rule): void => {
    setItems((previous) => {
      /** 目标候选项在列表中的位置。 */
      const index = previous.findIndex((item) => item.rule.id === nextRule.id);
      if (index < 0) {
        return previous;
      }
      /** 更新前的候选项状态。 */
      const current = previous[index];
      if (!current || areJsonValuesEqual(current.rule, nextRule)) {
        return previous;
      }
      /** 仅替换发生实质变更的候选项的新数组。 */
      const next = [...previous];
      next[index] = { ...current, rule: nextRule, error: null };
      return next;
    });
  }, []);

  /**
   * 校验全部选中规则并一次性提交。
   * @returns 异步校验与提交完成后的 Promise
   */
  const handleCommit = async (): Promise<void> => {
    /** 选中的候选项。 */
    const selectedItems = items.filter((item) => item.selected);
    if (
      selectedItems.length === 0 ||
      (targetGroupId === HAR_IMPORT_NEW_GROUP && !newGroupName.trim())
    ) {
      setError(t('ruleImport.har.selectionRequired'));
      return;
    }
    await runGuardedCommit(async (isCurrent) => {
      setError(null);
      try {
        /** 并行检查所有选中草稿，保留原列表顺序以稳定定位首个错误。 */
        const validatedItems = await Promise.all(
          items.map(async (item) => {
            if (!item.selected) return { ...item, error: null };
            /** 归一化后的规则。 */
            const normalized = normalizeRuleDraft(item.rule);
            /** 本次提交的最终校验结果，含浏览器正则兼容性检查。 */
            const validation = await validateRuleForSave(t, normalized);
            return { ...item, rule: normalized, error: validation };
          }),
        );
        if (!isCurrent()) return;
        setItems(validatedItems);
        /** 按列表顺序找到的第一条无效规则。 */
        const firstInvalid = validatedItems.find((item) => item.selected && item.error);
        if (firstInvalid) {
          setExpandedId(firstInvalid.rule.id);
          setError(t('ruleImport.har.fixErrors'));
          return;
        }
        /** 最终提交的规则列表。 */
        const rules = validatedItems.filter((item) => item.selected).map((item) => item.rule);
        await onCommit({
          targetGroupId,
          newGroupName: newGroupName.trim(),
          enableImmediately,
          rules,
        });
      } catch (cause) {
        /** 存储失败提示。 */
        const message = cause instanceof Error ? cause.message : String(cause);
        setError(t('ruleImport.har.saveFailure', { message }));
      }
    });
  };

  /** 已选规则数量。 */
  const selectedCount = items.filter((item) => item.selected).length;
  /** 已选响应体总字节数。 */
  const selectedBytes = items
    .filter((item) => item.selected)
    .reduce((total, item) => total + item.candidate.bodyBytes, 0);

  return (
    <div className="flex max-h-[88vh] min-h-0 flex-1 flex-col overflow-hidden">
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-5">
        <p className="text-sm text-muted-foreground">{t('ruleImport.har.chooseHint')}</p>
        <FileDropZone
          accept={HAR_IMPORT_ACCEPT}
          icon={<FileJson className="size-6 text-primary" />}
          title={t('ruleImport.har.dropTitle')}
          hint={t('ruleImport.har.dropHint')}
          fileName={fileName}
          onFileSelect={(file) => void loadFile(file)}
        />
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="har-import-content">{t('ruleImport.har.pasteLabel')}</Label>
            <Button
              variant="outline"
              size="sm"
              disabled={!content.trim()}
              onClick={() => parseContent(content)}
            >
              {t('ruleImport.har.parse')}
            </Button>
          </div>
          <Textarea
            id="har-import-content"
            className="min-h-40 resize-y font-mono text-xs"
            placeholder={t('ruleImport.har.pastePlaceholder')}
            value={content}
            onChange={(event) => {
              setContent(event.target.value);
              setFileName('');
              setItems([]);
              setExpandedId(null);
              setError(null);
            }}
          />
        </div>

        {items.length > 0 && (
          <>
            <p className="rounded-lg border border-border bg-muted/20 px-3 py-2 text-xs text-muted-foreground">
              {t('ruleImport.har.summary', {
                selected: selectedCount,
                total: items.length,
                size: Math.ceil(selectedBytes / 1024),
              })}
            </p>
            <HarTargetGroupCard
              groups={groups}
              targetGroupId={targetGroupId}
              newGroupName={newGroupName}
              enableImmediately={enableImmediately}
              onTargetGroupChange={setTargetGroupId}
              onNewGroupNameChange={setNewGroupName}
              onEnableImmediatelyChange={setEnableImmediately}
            />
            <div className="flex items-center justify-between">
              <p className="text-xs text-muted-foreground">{t('ruleImport.har.disabledHint')}</p>
              <div className="flex gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    setItems((previous) => previous.map((item) => ({ ...item, selected: true })))
                  }
                >
                  {t('ruleImport.har.selectAll')}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    setItems((previous) => previous.map((item) => ({ ...item, selected: false })))
                  }
                >
                  {t('ruleImport.har.selectNone')}
                </Button>
              </div>
            </div>
            <div className="space-y-2">
              {items.map((item) => (
                <HarCandidateItem
                  key={item.rule.id}
                  item={item}
                  expanded={expandedId === item.rule.id}
                  targetGroupId={targetGroupId}
                  onToggleSelected={() => handleToggleSelected(item.rule.id)}
                  onToggleExpanded={() =>
                    setExpandedId(expandedId === item.rule.id ? null : item.rule.id)
                  }
                  onRuleChange={handleRuleChange}
                />
              ))}
            </div>
          </>
        )}

        {error && <AlertBanner variant="destructive">{error}</AlertBanner>}
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onCancel}>
          {t('ruleEditor.cancel')}
        </Button>
        <Button disabled={selectedCount === 0 || saving} onClick={() => void handleCommit()}>
          <Terminal />
          {saving ? t('ruleImport.har.saving') : t('ruleImport.har.importSelected')}
        </Button>
      </DialogFooter>
    </div>
  );
}
