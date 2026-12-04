import { useState } from 'react';
import { Upload } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { AlertBanner } from '@/components/ui/alert-banner';
import { Button } from '@/components/ui/button';
import { DialogFooter } from '@/components/ui/dialog';
import { FileDropZone } from '@/components/ui/file-drop-zone';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

/** ReqFreedom 配置导入允许的文件扩展名。 */
const CONFIG_IMPORT_ACCEPT = '.json,application/json';

/** ConfigImportDialog 组件属性。 */
interface ConfigImportDialogProps {
  /** 打开 ReqFreedom Tab 时自动回填的本地配置 JSON。 */
  initialContent: string;
  /** 取消导入。 */
  onCancel: () => void;
  /** 校验并保存配置文本；返回 false 表示用户取消了覆盖确认。 */
  onImport: (content: string) => Promise<boolean>;
}

/**
 * ReqFreedom 配置导入：支持拖拽/选择 JSON 文件，也支持直接粘贴 JSON。
 * @param props 初始配置内容与取消、导入回调
 */
export function ConfigImportDialog({
  initialContent,
  onCancel,
  onImport,
}: ConfigImportDialogProps) {
  const { t } = useTranslation();
  /** 待导入的 JSON 文本。 */
  const [content, setContent] = useState(initialContent);
  /** 最近选择或拖入的文件名。 */
  const [fileName, setFileName] = useState('');
  /** 读取、校验或保存错误。 */
  const [error, setError] = useState<string | null>(null);
  /** 是否正在保存配置。 */
  const [saving, setSaving] = useState(false);

  /**
   * 读取配置文件到编辑区。
   * @param file 用户选择或拖入的 JSON 文件
   */
  const loadFile = async (file: File): Promise<void> => {
    try {
      /** 文件中的原始文本。 */
      const nextContent = await file.text();
      setContent(nextContent);
      setFileName(file.name);
      setError(null);
    } catch {
      setError(t('ruleImport.config.readFailure'));
    }
  };

  /** 校验并保存当前 JSON。 */
  const handleImport = async (): Promise<void> => {
    setSaving(true);
    setError(null);
    try {
      await onImport(content);
    } catch (cause) {
      /** 可直接展示给用户的导入失败原因。 */
      const message = cause instanceof Error ? cause.message : String(cause);
      setError(message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-5">
        <p className="text-sm text-muted-foreground">{t('ruleImport.config.hint')}</p>
        <FileDropZone
          accept={CONFIG_IMPORT_ACCEPT}
          icon={<Upload className="size-6 text-primary" />}
          title={t('ruleImport.config.dropTitle')}
          hint={t('ruleImport.config.dropHint')}
          fileName={fileName}
          onFileSelect={(file) => void loadFile(file)}
        />
        <div className="space-y-2">
          <Label htmlFor="config-import-content">{t('ruleImport.config.pasteLabel')}</Label>
          <Textarea
            id="config-import-content"
            className="min-h-64 resize-y font-mono text-xs"
            placeholder={t('ruleImport.config.pastePlaceholder')}
            value={content}
            onChange={(event) => {
              setContent(event.target.value);
              setFileName('');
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
        <Button disabled={!content.trim() || saving} onClick={() => void handleImport()}>
          {saving ? t('ruleImport.config.importing') : t('ruleImport.config.import')}
        </Button>
      </DialogFooter>
    </div>
  );
}
