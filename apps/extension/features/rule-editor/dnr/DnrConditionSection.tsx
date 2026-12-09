import { useTranslation } from 'react-i18next';
import type { DnrNativeRule, DnrRuleWarning } from '@req-freedom/shared';
import type { ValidationError } from '@/lib/rule-validation';
import { DnrDomainConditionCard } from './DnrDomainConditionCard';
import { DnrResponseHeaderCard } from './DnrResponseHeaderCard';
import { DnrObjectContainer } from './DnrSchemaNode';
import { DnrTabConditionCard } from './DnrTabConditionCard';
import { DnrTypeMethodCard } from './DnrTypeMethodCard';
import { DnrUrlConditionCard } from './DnrUrlConditionCard';
import type { DnrBrowserCapabilities } from './dnr-capabilities';
import { getExactFieldError } from './dnr-error-paths';
import type { DnrRuleDraftController } from './useDnrRuleDraft';

/** `DnrConditionSection` 组件属性。 */
interface DnrConditionSectionProps {
  /** DNR 草稿控制器。 */
  controller: DnrRuleDraftController;
  /** 归一化后的原生 DNR 规则。 */
  previewDnr: DnrNativeRule;
  /** 实时非阻塞校验警告。 */
  warnings: readonly DnrRuleWarning[];
  /** 是否开启顶部「高级配置」开关（关闭时仅展示 URL 与请求方法）。 */
  showAllFields: boolean;
  /** 当前浏览器对高版本 DNR 条件字段的支持能力。 */
  browserCapabilities: DnrBrowserCapabilities;
  /** 当前提交/外部校验错误。 */
  error: ValidationError | null;
  /** 注册滚动定位锚点的工厂。 */
  registerField: (key: string) => (element: HTMLElement | null) => void;
  /** 仅用于静态测试：强制展开 `tabIds` 下拉以断言置顶 `-1` 项。 */
  defaultTabIdsDropdownOpen?: boolean;
}

/**
 * DNR 顶层 `condition` 容器（Level 1，排在 `action` 之前且视觉完全同级）：
 * 内部全部条件字段严格处于同一 Level 2 平面，不引入人为中间分组盒；
 * 高级条件字段（`isUrlFilterCaseSensitive`、`resourceTypes`/`excludedResourceTypes` 与域名/标签页/响应头共 13 项）由顶部「高级配置」开关统一控制显隐。
 * @param props 草稿控制器、全部字段开关、校验错误与锚点注册器
 * @returns 顶层 `condition` 卡片元素
 */
export function DnrConditionSection({
  controller,
  previewDnr,
  warnings,
  showAllFields,
  browserCapabilities,
  error,
  registerField,
  defaultTabIdsDropdownOpen = false,
}: DnrConditionSectionProps) {
  /** 国际化翻译函数。 */
  const { t } = useTranslation();
  /** `condition` 容器级错误文案。 */
  const conditionError = getExactFieldError(error, 'dnr.condition');

  return (
    <DnrObjectContainer
      level={1}
      fieldKey="condition"
      path="condition"
      title={t('ruleEditor.dnr.condition.sectionTitle')}
      error={conditionError}
      containerRef={registerField('dnr.condition')}
    >
      <DnrUrlConditionCard
        slots={controller.slots}
        previewDnr={previewDnr}
        warnings={warnings}
        showCaseSensitive={showAllFields}
        patchSlots={controller.patchSlots}
        error={error}
        registerField={registerField}
      />

      <DnrTypeMethodCard
        slots={controller.slots}
        showResourceTypes={showAllFields}
        patchSlots={controller.patchSlots}
        onResourceTypeModeChange={controller.setResourceTypeMode}
        onResourceTypeListChange={controller.setResourceTypeList}
        onApplyAllWithMainFrame={controller.applyAllResourceTypesIncludingMainFrame}
        onApplyAllowAllRequestsPreset={controller.applyAllowAllRequestsResourcePreset}
        error={error}
        registerField={registerField}
      />

      {showAllFields && (
        <>
          <DnrDomainConditionCard
            slots={controller.slots}
            patchSlots={controller.patchSlots}
            supportsTopDomains={browserCapabilities.topDomains}
            error={error}
            registerField={registerField}
          />

          <DnrTabConditionCard
            slots={controller.slots}
            patchSlots={controller.patchSlots}
            error={error}
            registerField={registerField}
            defaultTabIdsDropdownOpen={defaultTabIdsDropdownOpen}
          />

          <DnrResponseHeaderCard
            slots={controller.slots}
            patchSlots={controller.patchSlots}
            supportsResponseHeaders={browserCapabilities.responseHeaders}
            error={error}
            registerField={registerField}
          />
        </>
      )}
    </DnrObjectContainer>
  );
}
