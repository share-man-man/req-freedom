import { useTranslation } from 'react-i18next';
import type { Rule } from '@req-freedom/shared';
import { RuleImportTab } from '@req-freedom/shared';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { GroupOption } from '@/features/rule-editor/RuleEditor';
import { ConfigImportDialog } from './ConfigImportDialog';
import { CurlImportDialog } from './CurlImportDialog';
import { HarImportDialog, type HarImportCommit } from './HarImportDialog';

/** 导入弹窗支持的 Tab 展示顺序。 */
const IMPORT_TABS: readonly RuleImportTab[] = [
  RuleImportTab.Config,
  RuleImportTab.Har,
  RuleImportTab.Curl,
];

/** RuleImportModal 组件属性。 */
interface RuleImportModalProps {
  /** 当前激活的导入 Tab；null 表示弹窗关闭。 */
  activeTab: RuleImportTab | null;
  /** 是否锁定为仅允许 cURL 导入（从某分组的添加规则菜单进入时）。 */
  curlOnly: boolean;
  /** ReqFreedom 配置导入的初始回填 JSON。 */
  configInitialContent: string;
  /** HAR 批量导入可选的现有分组。 */
  groups: GroupOption[];
  /** cURL 导入为 DNR 规则时预分配的全局唯一 `dnr.id`。 */
  nextDnrId: number;
  /** 切换当前导入 Tab 的回调。 */
  onTabChange: (tab: RuleImportTab) => void;
  /** 关闭弹窗的回调。 */
  onClose: () => void;
  /** 执行整库配置导入的回调。 */
  onImportConfig: (content: string) => Promise<boolean>;
  /** cURL 解析完成、进入单条规则编辑器的回调。 */
  onContinueCurl: (rule: Rule) => void;
  /** 提交 HAR 批量规则的回调。 */
  onCommitHar: (commit: HarImportCommit) => Promise<void>;
}

/**
 * 规则与配置统一导入弹窗：承载 ReqFreedom 配置 / HAR / cURL 三个导入页签。
 * @param props 当前 Tab、配置回填内容、分组选项与各模式提交回调
 */
export function RuleImportModal({
  activeTab,
  curlOnly,
  configInitialContent,
  groups,
  nextDnrId,
  onTabChange,
  onClose,
  onImportConfig,
  onContinueCurl,
  onCommitHar,
}: RuleImportModalProps) {
  const { t } = useTranslation();

  return (
    <Dialog open={activeTab !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="h-[min(52rem,calc(100vh-2rem))] max-h-none w-[min(64rem,calc(100vw-2rem))] max-w-none"
        onPointerDownOutside={(event) => event.preventDefault()}
      >
        <DialogHeader className="flex-col items-stretch gap-4 pr-10">
          <DialogTitle>{t('dashboard.header.import')}</DialogTitle>
          <div className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1" role="tablist">
            {IMPORT_TABS.map((tab) => {
              /** 从分组的添加规则菜单进入时，只允许使用带目标分组的 cURL 导入。 */
              const disabled = curlOnly && tab !== RuleImportTab.Curl;
              return (
                <button
                  key={tab}
                  type="button"
                  role="tab"
                  disabled={disabled}
                  aria-selected={activeTab === tab}
                  onClick={() => onTabChange(tab)}
                  className={`rounded-md px-3 py-2 text-sm font-medium transition-colors ${
                    activeTab === tab
                      ? 'bg-background text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  } disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:text-muted-foreground`}
                >
                  {t(`ruleImport.tabs.${tab}`)}
                </button>
              );
            })}
          </div>
        </DialogHeader>
        {activeTab === RuleImportTab.Config && (
          <ConfigImportDialog
            initialContent={configInitialContent}
            onCancel={onClose}
            onImport={onImportConfig}
          />
        )}
        {activeTab === RuleImportTab.Curl && (
          <CurlImportDialog
            nextDnrId={nextDnrId}
            onCancel={onClose}
            onContinue={onContinueCurl}
          />
        )}
        {activeTab === RuleImportTab.Har && (
          <HarImportDialog groups={groups} onCancel={onClose} onCommit={onCommitHar} />
        )}
      </DialogContent>
    </Dialog>
  );
}
