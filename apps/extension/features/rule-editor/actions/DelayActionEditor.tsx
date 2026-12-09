import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import type { PagePatchAction } from '@req-freedom/shared';
import {
  kilobitsPerSecondToKilobytesPerSecond,
  kilobytesPerSecondToKilobitsPerSecond,
  NETWORK_SPEED_DISPLAY_UNIT,
  NETWORK_THROTTLE_PRESET_SETTINGS,
  NetworkThrottlePreset,
  RuleActionType,
} from '@req-freedom/shared';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useLabels } from '@/lib/labels';

/** DelayActionEditor 组件属性。 */
interface DelayActionEditorProps {
  /** 当前网络限速动作配置。 */
  action: Extract<PagePatchAction, { type: RuleActionType.Delay }>;
  /** 动作变更回调。 */
  onChange: (action: PagePatchAction) => void;
}

/**
 * 网络限速参数编辑器：支持预设档位与自定义延迟/上下行带宽。
 * @param props 限速动作配置与变更回调
 */
export function DelayActionEditor({ action, onChange }: DelayActionEditorProps) {
  /** 国际化翻译函数。 */
  const { t } = useTranslation();
  /** 控件 DOM ID 前缀。 */
  const idPrefix = useId();
  /** 预设下拉 DOM ID。 */
  const presetId = `${idPrefix}-preset`;
  /** 延迟输入框 DOM ID。 */
  const latencyId = `${idPrefix}-latency`;
  /** 下行带宽输入框 DOM ID。 */
  const downloadId = `${idPrefix}-download`;
  /** 上行带宽输入框 DOM ID。 */
  const uploadId = `${idPrefix}-upload`;
  /** 各枚举展示名映射。 */
  const labels = useLabels();

  /**
   * 切换预设并同步对应参数。
   * @param value 预设值
   */
  const changePreset = (value: string): void => {
    /** 新预设。 */
    const preset = value as NetworkThrottlePreset;
    /** 非自定义预设的固定参数。 */
    const settings =
      preset === NetworkThrottlePreset.Custom
        ? undefined
        : NETWORK_THROTTLE_PRESET_SETTINGS[preset];
    onChange({ ...action, throttlePreset: preset, ...(settings ?? {}) });
  };

  /**
   * 手动修改延迟/带宽字段。预设档位在运行时只认固定常量，因此任何手填都必须同步切到「自定义」，
   * 否则填入的值会被静默忽略。
   * @param patch 待写入的字段增量（latencyMs / downloadKbps / uploadKbps）
   */
  const editField = (
    patch: Partial<Pick<typeof action, 'latencyMs' | 'downloadKbps' | 'uploadKbps'>>,
  ): void => {
    onChange({ ...action, throttlePreset: NetworkThrottlePreset.Custom, ...patch });
  };

  // 右栏 detail 列偏窄，四列并排会把「下行(KB/s)」等标签挤到放不下，改 2×2 每格更从容
  return (
    <div className="grid grid-cols-2 gap-3">
      <div className="space-y-1">
        <Label htmlFor={presetId} className="text-xs text-muted-foreground">
          {t('ruleEditor.delayActionEditor.preset')}
        </Label>
        <Select value={action.throttlePreset} onValueChange={changePreset}>
          <SelectTrigger id={presetId}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {Object.values(NetworkThrottlePreset).map((preset) => (
              <SelectItem key={preset} value={preset}>
                {labels.NETWORK_THROTTLE_PRESET_LABELS[preset]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1">
        <Label htmlFor={latencyId} className="text-xs text-muted-foreground">
          {t('ruleEditor.delayActionEditor.latency')}
        </Label>
        <Input
          id={latencyId}
          type="number"
          min={0}
          value={action.latencyMs}
          onChange={(event) => editField({ latencyMs: Number(event.target.value) })}
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor={downloadId} className="text-xs text-muted-foreground">
          {t('ruleEditor.delayActionEditor.download', { unit: NETWORK_SPEED_DISPLAY_UNIT })}
        </Label>
        <Input
          id={downloadId}
          type="number"
          min={0}
          step="0.1"
          value={kilobitsPerSecondToKilobytesPerSecond(action.downloadKbps)}
          onChange={(event) =>
            editField({ downloadKbps: kilobytesPerSecondToKilobitsPerSecond(Number(event.target.value)) })
          }
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor={uploadId} className="text-xs text-muted-foreground">
          {t('ruleEditor.delayActionEditor.upload', { unit: NETWORK_SPEED_DISPLAY_UNIT })}
        </Label>
        <Input
          id={uploadId}
          type="number"
          min={0}
          step="0.1"
          value={kilobitsPerSecondToKilobytesPerSecond(action.uploadKbps)}
          onChange={(event) =>
            editField({ uploadKbps: kilobytesPerSecondToKilobitsPerSecond(Number(event.target.value)) })
          }
        />
      </div>
    </div>
  );
}
