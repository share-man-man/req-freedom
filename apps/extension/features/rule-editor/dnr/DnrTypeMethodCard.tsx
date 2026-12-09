import { Fragment } from 'react';
import { useTranslation } from 'react-i18next';
import {
  DNR_ALL_REQUEST_METHODS,
  DNR_ALL_RESOURCE_TYPES,
  DNR_ALLOW_ALL_REQUESTS_RESOURCE_TYPES,
  DnrRequestMethod,
  DnrResourceType,
  DnrRuleActionType,
} from '@req-freedom/shared';
import { AlertBanner } from '@/components/ui/alert-banner';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/cn';
import type { ValidationError } from '@/lib/rule-validation';
import { FieldRow } from '../shared/FieldRow';
import { SegmentedControl, type SegmentedControlOption } from '../shared/SegmentedControl';
import { DnrFieldKey } from './DnrSchemaNode';
import { getPrefixFieldError } from './dnr-error-paths';
import type {
  DnrDraftSlots,
  DnrRequestMethodMode,
  DnrResourceTypeMode,
} from './useDnrRuleDraft';

/** `allowAllRequests` 允许的资源类型集合。 */
const ALLOW_ALL_FRAME_SET = new Set<DnrResourceType>(DNR_ALLOW_ALL_REQUESTS_RESOURCE_TYPES);

/** API 常用资源类型预设。 */
const API_RESOURCE_TYPES_PRESET: readonly DnrResourceType[] = [
  DnrResourceType.XmlHttpRequest,
  DnrResourceType.WebSocket,
];

/** 页面导航资源类型预设。 */
const NAVIGATION_RESOURCE_TYPES_PRESET: readonly DnrResourceType[] = [DnrResourceType.MainFrame];

/** 静态资源类型预设。 */
const STATIC_RESOURCE_TYPES_PRESET: readonly DnrResourceType[] = [
  DnrResourceType.Stylesheet,
  DnrResourceType.Script,
  DnrResourceType.Image,
  DnrResourceType.Font,
  DnrResourceType.Media,
];

/** `DnrTypeMethodCard` 组件属性。 */
interface DnrTypeMethodCardProps {
  /** 当前 DNR 全槽位草稿。 */
  slots: DnrDraftSlots;
  /** 是否展示资源类型条件（受顶部「高级配置」开关控制）。 */
  showResourceTypes: boolean;
  /** 局部更新槽位状态。 */
  patchSlots: (patch: Partial<DnrDraftSlots>) => void;
  /** 更新资源类型过滤模式。 */
  onResourceTypeModeChange: (mode: DnrResourceTypeMode) => void;
  /** 更新包含或排除的资源类型列表。 */
  onResourceTypeListChange: (mode: 'include' | 'exclude', types: DnrResourceType[]) => void;
  /** 一键应用「全部（含 `main_frame`）」预设（输出 `excludedResourceTypes: []`）。 */
  onApplyAllWithMainFrame: () => void;
  /** 一键应用 `allowAllRequests` 的 `main_frame` + `sub_frame` 预设。 */
  onApplyAllowAllRequestsPreset: () => void;
  /** 当前提交/外部校验错误。 */
  error: ValidationError | null;
  /** 注册滚动定位锚点的工厂。 */
  registerField: (key: string) => (element: HTMLElement | null) => void;
}

/**
 * 切换枚举数组中的单个元素。
 * @param list 当前枚举数组
 * @param item 目标枚举值
 * @returns 切换后的新数组
 */
function toggleEnumItem<T>(list: readonly T[], item: T): T[] {
  return list.includes(item) ? list.filter((entry) => entry !== item) : [...list, item];
}

/**
 * DNR `condition` 下的直接资源类型与请求方法字段（Level 2，无额外外框）：
 * - `resourceTypes` / `excludedResourceTypes` 严格互斥，显式保留 `excludedResourceTypes: []`（匹配全部 15 类含 `main_frame`）；
 * - `allowAllRequests` 动作自动锁定为「仅包含」且仅允许 `main_frame` / `sub_frame`；
 * - `requestMethods` 明确标注仅匹配 HTTP/HTTPS，**`excludedRequestMethods` 明确标注不排除非 HTTP(S)**。
 * @param props 槽位状态、预设与变更回调、校验错误
 * @returns 扁平的 Level 2 资源类型与请求方法字段片段
 */
export function DnrTypeMethodCard({
  slots,
  showResourceTypes,
  patchSlots,
  onResourceTypeModeChange,
  onResourceTypeListChange,
  onApplyAllWithMainFrame,
  onApplyAllowAllRequestsPreset,
  error,
  registerField,
}: DnrTypeMethodCardProps) {
  /** 国际化翻译函数。 */
  const { t } = useTranslation();
  /** 当前动作是否为 `allowAllRequests`。 */
  const isAllowAllRequests = slots.actionType === DnrRuleActionType.AllowAllRequests;
  /** 资源类型校验错误文案。 */
  const resourceTypeError = getPrefixFieldError(error, [
    'dnr.condition.resourceTypes',
    'dnr.condition.excludedResourceTypes',
  ]);
  /** 请求方法校验错误文案。 */
  const requestMethodError = getPrefixFieldError(error, [
    'dnr.condition.requestMethods',
    'dnr.condition.excludedRequestMethods',
  ]);

  /** 资源类型模式分段选项。 */
  const resourceModeOptions: readonly SegmentedControlOption<DnrResourceTypeMode>[] = [
    {
      value: 'default',
      label: t('ruleEditor.dnr.typeMethod.resourceModeDefault'),
      disabled: isAllowAllRequests,
    },
    { value: 'include', label: t('ruleEditor.dnr.typeMethod.modeInclude') },
    {
      value: 'exclude',
      label: t('ruleEditor.dnr.typeMethod.modeExclude'),
      disabled: isAllowAllRequests,
    },
  ];

  /** 请求方法模式分段选项。 */
  const methodModeOptions: readonly SegmentedControlOption<DnrRequestMethodMode>[] = [
    { value: 'all', label: t('ruleEditor.dnr.typeMethod.methodModeAll') },
    { value: 'include', label: t('ruleEditor.dnr.typeMethod.modeInclude') },
    { value: 'exclude', label: t('ruleEditor.dnr.typeMethod.modeExclude') },
  ];

  /** 当前是否正好处于「全部（含 `main_frame`）」即 `excludedResourceTypes: []` 态。 */
  const isAllWithMainFrameActive =
    slots.resourceTypeMode === 'exclude' && slots.excludedResourceTypes.length === 0;
  /** 当前正在编辑的资源类型选中列表。 */
  const activeResourceList =
    slots.resourceTypeMode === 'exclude' ? slots.excludedResourceTypes : slots.resourceTypes;
  /** 当前正在编辑的请求方法选中列表。 */
  const activeMethodList =
    slots.requestMethodMode === 'exclude' ? slots.excludedRequestMethods : slots.requestMethods;
  /** 当前激活的资源类型真实键名。 */
  const activeResourceKey =
    slots.resourceTypeMode === 'include'
      ? 'resourceTypes'
      : slots.resourceTypeMode === 'exclude'
        ? 'excludedResourceTypes'
        : 'resourceTypes | excludedResourceTypes';
  /** 当前激活的请求方法真实键名。 */
  const activeMethodKey =
    slots.requestMethodMode === 'include'
      ? 'requestMethods'
      : slots.requestMethodMode === 'exclude'
        ? 'excludedRequestMethods'
        : 'requestMethods | excludedRequestMethods';

  /** 常规动作下的 4 项轻量一键填充预设（纯文本动作链接，与下方带边框芯片区隔）。 */
  const quickPresets = [
    {
      id: 'all-with-main-frame',
      label: t('ruleEditor.dnr.typeMethod.presetAllWithMainFrame'),
      active: isAllWithMainFrameActive,
      onClick: onApplyAllWithMainFrame,
    },
    {
      id: 'api',
      label: t('ruleEditor.dnr.typeMethod.presetApi'),
      active: false,
      onClick: () => onResourceTypeListChange('include', [...API_RESOURCE_TYPES_PRESET]),
    },
    {
      id: 'navigation',
      label: t('ruleEditor.dnr.typeMethod.presetNavigation'),
      active: false,
      onClick: () => onResourceTypeListChange('include', [...NAVIGATION_RESOURCE_TYPES_PRESET]),
    },
    {
      id: 'static',
      label: t('ruleEditor.dnr.typeMethod.presetStatic'),
      active: false,
      onClick: () => onResourceTypeListChange('include', [...STATIC_RESOURCE_TYPES_PRESET]),
    },
  ];

  return (
    <>
      {showResourceTypes && (
        <div
          data-dnr-level={2}
          data-dnr-field={`condition.${activeResourceKey}`}
          className="border-t border-border/60 pt-3.5"
        >
          <FieldRow
            layout="vertical"
            label={t('ruleEditor.dnr.typeMethod.resourceTypesLabel')}
            badge={<DnrFieldKey name={activeResourceKey} />}
            hint={t('ruleEditor.dnr.typeMethod.resourceTypesHint')}
            error={resourceTypeError}
            ref={(element) => {
              registerField('dnr.condition.resourceTypes')(element);
              registerField('dnr.condition.excludedResourceTypes')(element);
            }}
            labelEnd={
              <SegmentedControl
                size="xs"
                value={slots.resourceTypeMode}
                options={resourceModeOptions}
                ariaLabel={t('ruleEditor.dnr.typeMethod.resourceTypesLabel')}
                onValueChange={onResourceTypeModeChange}
              />
            }
          >
            {/* 轻量纯文本快捷填充条：无边框、无胶囊底色且字重恒定，明显区分于下方 15 个可多选芯片 */}
            <div
              data-dnr-resource-presets=""
              className="mb-2.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[11px]"
            >
              <span className="text-muted-foreground">
                {t('ruleEditor.dnr.typeMethod.presetsLabel')}
              </span>
              {isAllowAllRequests ? (
                <button
                  type="button"
                  onClick={onApplyAllowAllRequestsPreset}
                  className="cursor-pointer font-mono text-[11px] font-normal text-primary/85 underline-offset-2 transition-colors hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  {t('ruleEditor.dnr.action.allowAllRequestsPreset')}
                </button>
              ) : (
                quickPresets.map((preset, index) => (
                  <Fragment key={preset.id}>
                    {index > 0 && (
                      <span aria-hidden="true" className="select-none text-border">
                        ·
                      </span>
                    )}
                    <button
                      type="button"
                      data-dnr-preset={preset.id}
                      onClick={preset.onClick}
                      className={cn(
                        'cursor-pointer text-[11px] font-normal underline-offset-2 transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
                        preset.active
                          ? 'text-primary underline'
                          : 'text-primary/85 hover:text-primary hover:underline',
                      )}
                    >
                      {preset.label}
                    </button>
                  </Fragment>
                ))
              )}
            </div>

            {slots.resourceTypeMode === 'default' ? (
              <AlertBanner variant="info">
                {t('ruleEditor.dnr.typeMethod.defaultMainFrameExcludedNotice')}
              </AlertBanner>
            ) : (
              <div className="space-y-2">
                <div className="flex flex-wrap gap-1.5">
                  {DNR_ALL_RESOURCE_TYPES.map((type) => {
                    /** 该资源类型是否已选中。 */
                    const selected = activeResourceList.includes(type);
                    /** `allowAllRequests` 下禁用除 `main_frame`/`sub_frame` 外的 13 种类型。 */
                    const chipDisabled = isAllowAllRequests && !ALLOW_ALL_FRAME_SET.has(type);
                    return (
                      <Button
                        key={type}
                        type="button"
                        size="xs"
                        disabled={chipDisabled}
                        aria-pressed={selected}
                        variant={
                          selected
                            ? slots.resourceTypeMode === 'exclude'
                              ? 'destructive'
                              : 'default'
                            : 'outline'
                        }
                        // 选中态补 1px 透明边框，与 outline 变体保持恒定盒宽，消除切换时的 2px 水平抖动。
                        className={cn(
                          'h-7 border font-mono text-[11px]',
                          selected && 'border-transparent',
                        )}
                        onClick={() =>
                          onResourceTypeListChange(
                            slots.resourceTypeMode === 'exclude' ? 'exclude' : 'include',
                            toggleEnumItem(activeResourceList, type),
                          )
                        }
                      >
                        {type}
                      </Button>
                    );
                  })}
                </div>
                {slots.resourceTypeMode === 'exclude' && (
                  <AlertBanner variant="info">
                    {slots.excludedResourceTypes.length === 0
                      ? t('ruleEditor.dnr.typeMethod.excludedEmptyAllMatchedNotice')
                      : !slots.excludedResourceTypes.includes(DnrResourceType.MainFrame)
                        ? t('ruleEditor.dnr.typeMethod.excludedIncludesMainFrameNotice')
                        : t('ruleEditor.dnr.typeMethod.excludedExcludesMainFrameNotice')}
                  </AlertBanner>
                )}
                {isAllowAllRequests && (
                  <p className="text-xs text-muted-foreground">
                    {t('ruleEditor.dnr.typeMethod.allowAllRequestsLockedHint')}
                  </p>
                )}
              </div>
            )}
          </FieldRow>
        </div>
      )}

      <div
        data-dnr-level={2}
        data-dnr-field={`condition.${activeMethodKey}`}
        className="border-t border-border/60 pt-3.5"
      >
        <FieldRow
          layout="vertical"
          label={t('ruleEditor.dnr.typeMethod.requestMethodsLabel')}
          badge={<DnrFieldKey name={activeMethodKey} />}
          hint={t('ruleEditor.dnr.typeMethod.requestMethodsHint')}
          error={requestMethodError}
          ref={(element) => {
            registerField('dnr.condition.requestMethods')(element);
            registerField('dnr.condition.excludedRequestMethods')(element);
          }}
          labelEnd={
            <SegmentedControl
              size="xs"
              value={slots.requestMethodMode}
              options={methodModeOptions}
              ariaLabel={t('ruleEditor.dnr.typeMethod.requestMethodsLabel')}
              onValueChange={(requestMethodMode) => patchSlots({ requestMethodMode })}
            />
          }
        >
          {slots.requestMethodMode === 'all' ? (
            <p className="text-xs text-muted-foreground">
              {t('ruleEditor.dnr.typeMethod.methodModeAllHint')}
            </p>
          ) : (
            <div className="space-y-2">
              <div className="flex flex-wrap gap-1.5">
                {DNR_ALL_REQUEST_METHODS.map((method: DnrRequestMethod) => {
                  /** 该请求方法是否已选中。 */
                  const selected = activeMethodList.includes(method);
                  return (
                    <Button
                      key={method}
                      type="button"
                      size="xs"
                      aria-pressed={selected}
                      variant={
                        selected
                          ? slots.requestMethodMode === 'exclude'
                            ? 'destructive'
                            : 'default'
                          : 'outline'
                      }
                      // 选中态补 1px 透明边框，与 outline 变体保持恒定盒宽，消除切换时的 2px 水平抖动。
                      className={cn(
                        'h-7 border font-mono text-[11px]',
                        selected && 'border-transparent',
                      )}
                      onClick={() =>
                        patchSlots(
                          slots.requestMethodMode === 'exclude'
                            ? {
                                excludedRequestMethods: toggleEnumItem(
                                  slots.excludedRequestMethods,
                                  method,
                                ),
                              }
                            : {
                                requestMethods: toggleEnumItem(slots.requestMethods, method),
                              },
                        )
                      }
                    >
                      {method.toUpperCase()}
                    </Button>
                  );
                })}
              </div>
              <AlertBanner variant="info">
                {slots.requestMethodMode === 'include'
                  ? t('ruleEditor.dnr.typeMethod.requestMethodsHttpOnlyNotice')
                  : t('ruleEditor.dnr.typeMethod.excludedRequestMethodsNonHttpNotice')}
              </AlertBanner>
            </div>
          )}
        </FieldRow>
      </div>
    </>
  );
}
