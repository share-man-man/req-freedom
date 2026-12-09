import { useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { getNetworkThrottleSettings } from '@req-freedom/core';
import type { DelayAction, NetworkThrottleSettings, PagePatchAction } from '@req-freedom/shared';
import {
  kilobitsPerSecondToKilobytesPerSecond,
  kilobytesPerSecondToKilobitsPerSecond,
  NETWORK_SPEED_DISPLAY_UNIT,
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
import type { ValidationError } from '@/lib/rule-validation';
import { getExactFieldError } from '../dnr/dnr-error-paths';
import { SchemaFieldKey } from '../shared/SchemaNode';

/** DelayActionEditor 组件属性。 */
interface DelayActionEditorProps {
  /** 当前网络限速动作配置（预设档位仅含 `throttlePreset`，自定义档位含三项数值）。 */
  action: DelayAction;
  /** 动作在规则 JSON 中的精确路径（如 `pagePatch.actions[0]`）。 */
  actionPath?: string;
  /** 当前校验错误。 */
  error?: ValidationError | null;
  /** 注册滚动定位锚点的工厂。 */
  registerField?: (key: string) => (element: HTMLElement | null) => void;
  /** 动作变更回调。 */
  onChange: (action: PagePatchAction) => void;
}

/**
 * 网络限速参数编辑器：预设档位严格仅序列化 `throttlePreset`，
 * 手动编辑任一数值自动切换为 `custom` 并明确标注 UI `kB/s` 与持久化 `kbps`（1 kB/s = 8 kbps）换算关系。
 * @param props 限速动作配置、路径、校验错误与变更回调
 * @returns 网络限速编辑区元素
 */
export function DelayActionEditor({
  action,
  actionPath,
  error = null,
  registerField,
  onChange,
}: DelayActionEditorProps) {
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
  /** 当前档位实际生效的传输参数（预设读常量，自定义读规则字段）。 */
  const effectiveSettings = getNetworkThrottleSettings(action);
  /** 缓存最近一次自定义参数，在 `custom` ↔ 预设间切换时不丢失手填值。 */
  const customSettingsRef = useRef<NetworkThrottleSettings>(effectiveSettings);
  /** 是否为自定义档位。 */
  const isCustom = action.throttlePreset === NetworkThrottlePreset.Custom;
  if (isCustom) {
    customSettingsRef.current = {
      latencyMs: action.latencyMs,
      downloadKbps: action.downloadKbps,
      uploadKbps: action.uploadKbps,
    };
  }
  /** 延迟字段路径。 */
  const latencyPath = actionPath ? `${actionPath}.latencyMs` : undefined;
  /** 下行带宽字段路径。 */
  const downloadPath = actionPath ? `${actionPath}.downloadKbps` : undefined;
  /** 上行带宽字段路径。 */
  const uploadPath = actionPath ? `${actionPath}.uploadKbps` : undefined;
  /** 延迟字段错误文案。 */
  const latencyError = latencyPath ? getExactFieldError(error, latencyPath) : undefined;
  /** 下行带宽字段错误文案。 */
  const downloadError = downloadPath ? getExactFieldError(error, downloadPath) : undefined;
  /** 上行带宽字段错误文案。 */
  const uploadError = uploadPath ? getExactFieldError(error, uploadPath) : undefined;

  /**
   * 切换网络档位：非自定义预设严格省略三项数值字段。
   * @param value 目标档位
   */
  const changePreset = (value: string): void => {
    /** 切换后的档位枚举。 */
    const preset = value as NetworkThrottlePreset;
    if (preset === NetworkThrottlePreset.Custom) {
      onChange({
        type: RuleActionType.Delay,
        throttlePreset: NetworkThrottlePreset.Custom,
        ...customSettingsRef.current,
      });
      return;
    }
    onChange({
      type: RuleActionType.Delay,
      throttlePreset: preset,
    });
  };

  /**
   * 手动修改延迟或带宽字段：立即切到 `custom` 变体，确保输入值被持久化并生效。
   * @param patch 待写入的数值增量
   */
  const editField = (patch: Partial<NetworkThrottleSettings>): void => {
    /** 合并后的自定义传输参数。 */
    const nextSettings: NetworkThrottleSettings = { ...effectiveSettings, ...patch };
    customSettingsRef.current = nextSettings;
    onChange({
      type: RuleActionType.Delay,
      throttlePreset: NetworkThrottlePreset.Custom,
      ...nextSettings,
    });
  };

  return (
    <div className="space-y-2.5">
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-1">
            <Label htmlFor={presetId} className="text-xs text-muted-foreground">
              {t('ruleEditor.delayActionEditor.preset')}
            </Label>
            <SchemaFieldKey name="throttlePreset" className="text-[10px]" />
          </div>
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
        <div
          ref={latencyPath && registerField ? registerField(latencyPath) : undefined}
          className="space-y-1"
        >
          <div className="flex flex-wrap items-center gap-1">
            <Label
              htmlFor={latencyId}
              className={`text-xs ${latencyError ? 'text-destructive' : 'text-muted-foreground'}`}
            >
              {t('ruleEditor.delayActionEditor.latency')}
            </Label>
            {isCustom && <SchemaFieldKey name="latencyMs" className="text-[10px]" />}
          </div>
          <Input
            id={latencyId}
            type="number"
            min={0}
            aria-invalid={Boolean(latencyError) || undefined}
            className={isCustom ? undefined : 'text-muted-foreground'}
            value={isCustom ? action.latencyMs : effectiveSettings.latencyMs}
            onChange={(event) => editField({ latencyMs: Number(event.target.value) })}
          />
          {latencyError && <p className="text-xs text-destructive">{latencyError}</p>}
        </div>
        <div
          ref={downloadPath && registerField ? registerField(downloadPath) : undefined}
          className="space-y-1"
        >
          <div className="flex flex-wrap items-center gap-1">
            <Label
              htmlFor={downloadId}
              className={`text-xs ${downloadError ? 'text-destructive' : 'text-muted-foreground'}`}
            >
              {t('ruleEditor.delayActionEditor.download', { unit: NETWORK_SPEED_DISPLAY_UNIT })}
            </Label>
            {isCustom && <SchemaFieldKey name="downloadKbps" className="text-[10px]" />}
          </div>
          <Input
            id={downloadId}
            type="number"
            min={0}
            step="0.1"
            aria-invalid={Boolean(downloadError) || undefined}
            className={isCustom ? undefined : 'text-muted-foreground'}
            value={kilobitsPerSecondToKilobytesPerSecond(
              isCustom ? action.downloadKbps : effectiveSettings.downloadKbps,
            )}
            onChange={(event) =>
              editField({
                downloadKbps: kilobytesPerSecondToKilobitsPerSecond(Number(event.target.value)),
              })
            }
          />
          {downloadError && <p className="text-xs text-destructive">{downloadError}</p>}
        </div>
        <div
          ref={uploadPath && registerField ? registerField(uploadPath) : undefined}
          className="space-y-1"
        >
          <div className="flex flex-wrap items-center gap-1">
            <Label
              htmlFor={uploadId}
              className={`text-xs ${uploadError ? 'text-destructive' : 'text-muted-foreground'}`}
            >
              {t('ruleEditor.delayActionEditor.upload', { unit: NETWORK_SPEED_DISPLAY_UNIT })}
            </Label>
            {isCustom && <SchemaFieldKey name="uploadKbps" className="text-[10px]" />}
          </div>
          <Input
            id={uploadId}
            type="number"
            min={0}
            step="0.1"
            aria-invalid={Boolean(uploadError) || undefined}
            className={isCustom ? undefined : 'text-muted-foreground'}
            value={kilobitsPerSecondToKilobytesPerSecond(
              isCustom ? action.uploadKbps : effectiveSettings.uploadKbps,
            )}
            onChange={(event) =>
              editField({
                uploadKbps: kilobytesPerSecondToKilobitsPerSecond(Number(event.target.value)),
              })
            }
          />
          {uploadError && <p className="text-xs text-destructive">{uploadError}</p>}
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        {t(
          isCustom
            ? 'ruleEditor.delayActionEditor.unitConversionHint'
            : 'ruleEditor.delayActionEditor.presetOmitHint',
          { unit: NETWORK_SPEED_DISPLAY_UNIT },
        )}
      </p>
    </div>
  );
}
