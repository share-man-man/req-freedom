import { useId, useState } from 'react';
import { ChevronDown, ClipboardPaste, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { parseSseEventStream } from '@req-freedom/core';
import type { SseEvent } from '@req-freedom/shared';
import { SseSendMode } from '@req-freedom/shared';
import { SseEventFields } from '@/components/shared/sse-event-fields';
import { Button } from '@/components/ui/button';
import { CodeEditor } from '@/components/shared/code-editor';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { DynamicVariableHint } from '@/components/shared/dynamic-variable-hint';
import { useSetToggle } from '@/lib/hooks/use-set-toggle';

/** SseEventsEditor 组件属性。 */
interface SseEventsEditorProps {
  /** 按发送顺序排列的 SSE 事件。 */
  events: SseEvent[];
  /** 当前 SSE 事件发送方式。 */
  sendMode: SseSendMode;
  /** 是否处于禁用预览态。 */
  disabled?: boolean;
  /** 事件列表变化回调。 */
  onEventsChange: (events: SseEvent[]) => void;
}

/**
 * SSE 事件序列编辑器。
 * @param props 事件列表、发送方式及其变更回调
 */
export function SseEventsEditor({
  events,
  sendMode,
  disabled = false,
  onEventsChange,
}: SseEventsEditorProps) {
  const { t } = useTranslation();
  /** 当前是否启用手动单步发送。 */
  const isManual = sendMode === SseSendMode.Manual;
  /** 当前处于折叠状态的事件下标集合。 */
  const collapsedEvents = useSetToggle<number>();
  /** 批量导入对话框是否打开。 */
  const [importDialogOpen, setImportDialogOpen] = useState(false);
  /** 待解析的原始 text/event-stream 文本。 */
  const [importSource, setImportSource] = useState('');
  /** 批量导入解析失败时的提示。 */
  const [importError, setImportError] = useState<string | null>(null);
  /** 事件正文区域 ID 的稳定前缀。 */
  const eventContentIdPrefix = useId();

  /**
   * 更新指定下标的一条事件。
   * @param index 事件下标
   * @param patch 要合并的字段
   */
  const updateEvent = (index: number, patch: Partial<SseEvent>): void => {
    onEventsChange(
      events.map((event, eventIndex) => (eventIndex === index ? { ...event, ...patch } : event)),
    );
  };

  /** 新增一条默认事件。 */
  const appendEvent = (): void => onEventsChange([...events, { data: '' }]);

  /** 打开批量导入对话框并清理上次的临时内容。 */
  const openImportDialog = (): void => {
    setImportSource('');
    setImportError(null);
    setImportDialogOpen(true);
  };

  /**
   * 解析粘贴内容，并用导入结果替换当前事件列表。
   */
  const importEvents = (): void => {
    /** 从原始响应解析出的事件列表。 */
    const importedEvents = parseSseEventStream(importSource);
    if (importedEvents.length === 0) {
      setImportError(t('ruleEditor.mockActionEditor.sseImportInvalid'));
      return;
    }
    onEventsChange(importedEvents);
    // 新列表默认折叠，避免一次导入大量事件后把规则编辑页撑得过长。
    collapsedEvents.reset(importedEvents.map((_, index) => index));
    setImportDialogOpen(false);
  };

  /**
   * 删除指定事件，并同步后续卡片的折叠状态下标。
   * @param index 事件下标
   */
  const removeEvent = (index: number): void => {
    onEventsChange(events.filter((_, eventIndex) => eventIndex !== index));
    collapsedEvents.setItems((currentIndexes) => {
      /** 删除事件后重新对齐的折叠下标集合。 */
      const nextIndexes = new Set<number>();
      currentIndexes.forEach((collapsedIndex) => {
        if (collapsedIndex < index) {
          nextIndexes.add(collapsedIndex);
        } else if (collapsedIndex > index) {
          nextIndexes.add(collapsedIndex - 1);
        }
      });
      return nextIndexes;
    });
  };

  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <Button type="button" size="sm" variant="outline" onClick={openImportDialog}>
          <ClipboardPaste />
          {t('ruleEditor.mockActionEditor.sseImport')}
        </Button>
      </div>
      {events.map((event, index) => {
        /** 当前事件卡片是否折叠。 */
        const collapsed = collapsedEvents.has(index);
        /** 当前事件正文区域 ID。 */
        const contentId = `${eventContentIdPrefix}-event-${index}`;
        return (
          <div key={index} className="overflow-hidden rounded-md border border-border bg-muted/20">
            <div className="flex items-center gap-1.5 px-1.5 py-1">
              <button
                type="button"
                className="flex min-w-0 flex-1 items-center gap-1.5 rounded-sm px-0.5 py-0.5 text-left hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-expanded={!collapsed}
                aria-controls={contentId}
                onClick={() => collapsedEvents.toggle(index)}
              >
                <ChevronDown
                  className={`size-4 shrink-0 text-muted-foreground transition-transform ${
                    collapsed ? '-rotate-90' : ''
                  }`}
                />
                <span className="truncate text-xs font-medium">
                  {t('ruleEditor.mockActionEditor.sseEventTitle', { index: index + 1 })}
                  {event.event ? ` · ${event.event}` : ''}
                </span>
              </button>
              <Button
                type="button"
                size="xs"
                className="size-7 shrink-0 p-0"
                variant="ghost"
                aria-label={t('ruleEditor.mockActionEditor.sseRemoveEvent')}
                disabled={events.length <= 1}
                onClick={() => removeEvent(index)}
              >
                <Trash2 className="size-3.5" />
              </Button>
            </div>
            {!collapsed && (
              <div id={contentId} className="space-y-1.5 border-t border-border p-2">
                <SseEventFields
                  value={event}
                  showDelay={!isManual}
                  onChange={(patch) => updateEvent(index, patch)}
                />
                <CodeEditor
                  language="text"
                  disabled={disabled}
                  value={event.data}
                  onChange={(data) => updateEvent(index, { data })}
                  headerStart={
                    <span className="px-1 text-[11px] font-medium text-muted-foreground">data</span>
                  }
                  headerEnd={<DynamicVariableHint />}
                />
              </div>
            )}
          </div>
        );
      })}
      <Button type="button" className="w-full" size="sm" variant="outline" onClick={appendEvent}>
        {t('ruleEditor.mockActionEditor.sseAddEvent')}
      </Button>
      <p className="text-xs text-muted-foreground">
        {t(isManual ? 'ruleEditor.mockActionEditor.sseManualHint' : 'ruleEditor.mockActionEditor.sseHint')}
      </p>
      <Dialog open={importDialogOpen} onOpenChange={setImportDialogOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t('ruleEditor.mockActionEditor.sseImportTitle')}</DialogTitle>
          </DialogHeader>
          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-5 py-5">
            <p className="text-xs text-muted-foreground">
              {t('ruleEditor.mockActionEditor.sseImportHint')}
            </p>
            <CodeEditor
              language="text"
              value={importSource}
              onChange={(value) => {
                setImportSource(value);
                setImportError(null);
              }}
              ariaLabel={t('ruleEditor.mockActionEditor.sseImportAriaLabel')}
              placeholder={t('ruleEditor.mockActionEditor.sseImportPlaceholder')}
            />
            {importError && <p className="text-xs text-destructive">{importError}</p>}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setImportDialogOpen(false)}>
              {t('ruleEditor.cancel')}
            </Button>
            <Button type="button" disabled={!importSource.trim()} onClick={importEvents}>
              {t('ruleEditor.mockActionEditor.sseImportConfirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
