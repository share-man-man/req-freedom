import { useId } from 'react';
import { FolderPlus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { GroupOption } from '@/features/rule-editor/RuleEditor';

/** HAR 批量导入时用于表示“创建新分组”的临时值。 */
export const HAR_IMPORT_NEW_GROUP = '__req-freedom:har-new-group__';

/** `HarTargetGroupCard` 组件属性。 */
interface HarTargetGroupCardProps {
  /** 当前可选分组列表。 */
  groups: GroupOption[];
  /** 当前选中的目标分组 ID（可为 `HAR_IMPORT_NEW_GROUP`）。 */
  targetGroupId: string;
  /** 新建分组时的分组名称。 */
  newGroupName: string;
  /** 是否在导入后立即启用新分组或新规则。 */
  enableImmediately: boolean;
  /** 切换目标分组回调。 */
  onTargetGroupChange: (groupId: string) => void;
  /** 修改新分组名称回调。 */
  onNewGroupNameChange: (name: string) => void;
  /** 切换“导入后立即启用”选项回调。 */
  onEnableImmediatelyChange: (checked: boolean) => void;
}

/**
 * HAR 批量导入的目标分组与启停选项配置卡片。
 * @param props 分组列表、选中值与变更回调
 * @returns 目标分组配置卡片元素
 */
export function HarTargetGroupCard({
  groups,
  targetGroupId,
  newGroupName,
  enableImmediately,
  onTargetGroupChange,
  onNewGroupNameChange,
  onEnableImmediatelyChange,
}: HarTargetGroupCardProps) {
  /** 国际化翻译函数。 */
  const { t } = useTranslation();
  /** 控件 DOM ID 前缀。 */
  const idPrefix = useId();
  /** 目标分组下拉 DOM ID。 */
  const groupSelectId = `${idPrefix}-group`;
  /** 新建分组名称输入框 DOM ID。 */
  const groupNameInputId = `${idPrefix}-group-name`;
  /** 立即启用复选框 DOM ID。 */
  const enableCheckboxId = `${idPrefix}-enable-immediately`;
  /** 是否选择了新建分组模式。 */
  const isNewGroup = targetGroupId === HAR_IMPORT_NEW_GROUP;

  return (
    <div className="grid grid-cols-2 gap-4 rounded-lg border border-border p-4">
      <div className="space-y-2">
        <Label htmlFor={groupSelectId}>{t('ruleImport.har.group')}</Label>
        <Select value={targetGroupId} onValueChange={onTargetGroupChange}>
          <SelectTrigger
            id={groupSelectId}
            className={
              isNewGroup ? 'border-primary/40 bg-primary/5 text-primary' : undefined
            }
          >
            {isNewGroup ? (
              <span className="flex min-w-0 items-center gap-2">
                <FolderPlus className="size-4 shrink-0" />
                <span className="truncate">{newGroupName}</span>
              </span>
            ) : (
              <SelectValue />
            )}
          </SelectTrigger>
          <SelectContent>
            <SelectItem
              value={HAR_IMPORT_NEW_GROUP}
              className="border border-primary/20 bg-primary/5 text-primary focus:bg-primary/10 focus:text-primary"
            >
              <span className="flex min-w-0 items-center gap-2">
                <FolderPlus
                  className="size-4 shrink-0"
                  aria-label={t('ruleImport.har.newGroup')}
                />
                <span className="truncate">{newGroupName}</span>
              </span>
            </SelectItem>
            {groups.map((group) => (
              <SelectItem key={group.id} value={group.id}>
                {group.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-2">
        <Label htmlFor={groupNameInputId}>{t('ruleImport.har.groupName')}</Label>
        <Input
          id={groupNameInputId}
          value={newGroupName}
          disabled={!isNewGroup}
          onChange={(event) => onNewGroupNameChange(event.target.value)}
        />
      </div>
      <label htmlFor={enableCheckboxId} className="col-span-2 flex items-center gap-2 text-sm">
        <input
          id={enableCheckboxId}
          type="checkbox"
          checked={enableImmediately}
          onChange={(event) => onEnableImmediatelyChange(event.target.checked)}
        />
        <span>{t('ruleImport.har.enableImmediately')}</span>
      </label>
    </div>
  );
}
