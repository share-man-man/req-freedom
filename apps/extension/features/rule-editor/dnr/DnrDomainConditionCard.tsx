import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { DnrDomainType, isValidDnrDomain } from '@req-freedom/shared';
import type { ValidationError } from '@/lib/rule-validation';
import { FieldRow } from '../shared/FieldRow';
import { SegmentedControl, type SegmentedControlOption } from '../shared/SegmentedControl';
import { TokenListInput } from '../shared/TokenListInput';
import { DnrFieldKey } from './DnrSchemaNode';
import {
  DnrUnsupportedConditionNotice,
  type UnsupportedConditionItem,
} from './DnrUnsupportedConditionNotice';
import { getExactFieldError, getPrefixFieldError } from './dnr-error-paths';
import type { DnrDraftSlots } from './useDnrRuleDraft';

/** 域关系三态分段控件值（`'all'` 映射为 `undefined`）。 */
type DomainTypeChoice = 'all' | DnrDomainType;

/** `DnrDomainConditionCard` 组件属性。 */
interface DnrDomainConditionCardProps {
  /** 当前 DNR 全槽位草稿。 */
  slots: DnrDraftSlots;
  /** 局部更新槽位状态。 */
  patchSlots: (patch: Partial<DnrDraftSlots>) => void;
  /** 当前浏览器是否支持 `topDomains` / `excludedTopDomains`。 */
  supportsTopDomains: boolean;
  /** 当前提交/外部校验错误。 */
  error: ValidationError | null;
  /** 注册滚动定位锚点的工厂。 */
  registerField: (key: string) => (element: HTMLElement | null) => void;
}

/**
 * 归一化域名 token：去首尾空白后统一转小写。
 * @param raw 原始输入域名
 * @returns 小写域名
 */
function normalizeDomainToken(raw: string): string {
  return raw.toLowerCase();
}

/**
 * DNR `condition` 下的 7 个域名直接字段（严格扁平 Level 2，无嵌套外框或二级假折叠）：
 * `requestDomains`、`excludedRequestDomains`、`initiatorDomains`、`excludedInitiatorDomains`、
 * `domainType`、`topDomains`、`excludedTopDomains`（低版本自动隐藏，已有值时只读兜底）。
 * 按已锁定决策彻底移除已废弃的 `domains` / `excludedDomains`。
 * @param props 槽位状态、变更回调与校验错误
 * @returns 扁平的 Level 2 域名字段片段
 */
export function DnrDomainConditionCard({
  slots,
  patchSlots,
  supportsTopDomains,
  error,
  registerField,
}: DnrDomainConditionCardProps) {
  /** 国际化翻译函数。 */
  const { t } = useTranslation();
  /** 控件 DOM ID 前缀。 */
  const idPrefix = useId();

  /** 单项域名即时校验器。 */
  const validateDomainToken = (token: string): string | null =>
    isValidDnrDomain(token) ? null : t('ruleEditor.validation.dnrDomainInvalid');

  /** 域关系三选一选项。 */
  const domainTypeOptions: readonly SegmentedControlOption<DomainTypeChoice>[] = [
    { value: 'all', label: t('ruleEditor.dnr.domains.domainTypeAll') },
    { value: DnrDomainType.FirstParty, label: t('ruleEditor.dnr.domains.domainType.firstParty') },
    { value: DnrDomainType.ThirdParty, label: t('ruleEditor.dnr.domains.domainType.thirdParty') },
  ];

  /** `requestDomains` 提交错误。 */
  const requestDomainsError = getPrefixFieldError(error, ['dnr.condition.requestDomains']);
  /** `excludedRequestDomains` 提交错误。 */
  const excludedRequestDomainsError = getPrefixFieldError(error, [
    'dnr.condition.excludedRequestDomains',
  ]);
  /** `initiatorDomains` 提交错误（兼顾旧 `domains` 路径）。 */
  const initiatorDomainsError = getPrefixFieldError(error, [
    'dnr.condition.initiatorDomains',
    'dnr.condition.domains',
  ]);
  /** `excludedInitiatorDomains` 提交错误（兼顾旧 `excludedDomains` 路径）。 */
  const excludedInitiatorDomainsError = getPrefixFieldError(error, [
    'dnr.condition.excludedInitiatorDomains',
    'dnr.condition.excludedDomains',
  ]);
  /** `topDomains` 提交错误。 */
  const topDomainsError = getPrefixFieldError(error, ['dnr.condition.topDomains']);
  /** `excludedTopDomains` 提交错误。 */
  const excludedTopDomainsError = getPrefixFieldError(error, ['dnr.condition.excludedTopDomains']);
  /** `domainType` 提交错误。 */
  const domainTypeError = getExactFieldError(error, 'dnr.condition.domainType');
  /** 通用域名输入格式与优先级说明。 */
  const domainCommonHint = `${t('ruleEditor.dnr.domains.sectionHint')} ${t('ruleEditor.dnr.domains.commonHint')}`;
  /** 删除单个标签的无障碍文案工厂。 */
  const getRemoveLabel = (token: string): string =>
    t('ruleEditor.dnr.common.removeToken', { token });
  /** 低版本浏览器下已有值的顶层域名只读兜底条目列表。 */
  const unsupportedTopDomainItems: UnsupportedConditionItem[] = [];
  if (!supportsTopDomains) {
    if (slots.topDomains.length > 0) {
      unsupportedTopDomainItems.push({
        fieldKey: 'topDomains',
        path: 'condition.topDomains',
        summary: slots.topDomains.join(', '),
        error: topDomainsError,
        fieldRef: registerField('dnr.condition.topDomains'),
        onRemove: () => patchSlots({ topDomains: [] }),
      });
    }
    if (slots.excludedTopDomains.length > 0) {
      unsupportedTopDomainItems.push({
        fieldKey: 'excludedTopDomains',
        path: 'condition.excludedTopDomains',
        summary: slots.excludedTopDomains.join(', '),
        error: excludedTopDomainsError,
        fieldRef: registerField('dnr.condition.excludedTopDomains'),
        onRemove: () => patchSlots({ excludedTopDomains: [] }),
      });
    }
  }

  return (
    <>
      <div
        data-dnr-level={2}
        data-dnr-field="condition.requestDomains"
        className="border-t border-border/50 pt-3.5"
      >
        <FieldRow
          layout="vertical"
          label={t('ruleEditor.dnr.domains.requestDomainsLabel')}
          badge={<DnrFieldKey name="requestDomains" />}
          htmlFor={`${idPrefix}-req-domains`}
          hint={`${t('ruleEditor.dnr.domains.requestDomainsHint')} ${domainCommonHint}`}
          error={requestDomainsError}
          ref={registerField('dnr.condition.requestDomains')}
        >
          <TokenListInput
            id={`${idPrefix}-req-domains`}
            value={slots.requestDomains}
            onChange={(requestDomains) => patchSlots({ requestDomains })}
            normalizeToken={normalizeDomainToken}
            validateToken={validateDomainToken}
            showTokenErrorHint={!requestDomainsError}
            invalid={Boolean(requestDomainsError)}
            placeholder="api.example.com"
            getRemoveLabel={getRemoveLabel}
          />
        </FieldRow>
      </div>

      <div
        data-dnr-level={2}
        data-dnr-field="condition.excludedRequestDomains"
        className="border-t border-border/50 pt-3.5"
      >
        <FieldRow
          layout="vertical"
          label={t('ruleEditor.dnr.domains.excludedRequestDomainsLabel')}
          badge={<DnrFieldKey name="excludedRequestDomains" />}
          htmlFor={`${idPrefix}-ex-req-domains`}
          hint={domainCommonHint}
          error={excludedRequestDomainsError}
          ref={registerField('dnr.condition.excludedRequestDomains')}
        >
          <TokenListInput
            id={`${idPrefix}-ex-req-domains`}
            value={slots.excludedRequestDomains}
            onChange={(excludedRequestDomains) => patchSlots({ excludedRequestDomains })}
            normalizeToken={normalizeDomainToken}
            validateToken={validateDomainToken}
            showTokenErrorHint={!excludedRequestDomainsError}
            invalid={Boolean(excludedRequestDomainsError)}
            placeholder="health.example.com"
            getRemoveLabel={getRemoveLabel}
          />
        </FieldRow>
      </div>

      <div
        data-dnr-level={2}
        data-dnr-field="condition.initiatorDomains"
        className="border-t border-border/50 pt-3.5"
      >
        <FieldRow
          layout="vertical"
          label={t('ruleEditor.dnr.domains.initiatorDomainsLabel')}
          badge={<DnrFieldKey name="initiatorDomains" />}
          htmlFor={`${idPrefix}-init-domains`}
          hint={`${t('ruleEditor.dnr.domains.initiatorDomainsHint')} ${domainCommonHint}`}
          error={initiatorDomainsError}
          ref={registerField('dnr.condition.initiatorDomains')}
        >
          <TokenListInput
            id={`${idPrefix}-init-domains`}
            value={slots.initiatorDomains}
            onChange={(initiatorDomains) => patchSlots({ initiatorDomains })}
            normalizeToken={normalizeDomainToken}
            validateToken={validateDomainToken}
            showTokenErrorHint={!initiatorDomainsError}
            invalid={Boolean(initiatorDomainsError)}
            placeholder="app.example.com"
            getRemoveLabel={getRemoveLabel}
          />
        </FieldRow>
      </div>

      <div
        data-dnr-level={2}
        data-dnr-field="condition.excludedInitiatorDomains"
        className="border-t border-border/50 pt-3.5"
      >
        <FieldRow
          layout="vertical"
          label={t('ruleEditor.dnr.domains.excludedInitiatorDomainsLabel')}
          badge={<DnrFieldKey name="excludedInitiatorDomains" />}
          htmlFor={`${idPrefix}-ex-init-domains`}
          hint={domainCommonHint}
          error={excludedInitiatorDomainsError}
          ref={registerField('dnr.condition.excludedInitiatorDomains')}
        >
          <TokenListInput
            id={`${idPrefix}-ex-init-domains`}
            value={slots.excludedInitiatorDomains}
            onChange={(excludedInitiatorDomains) => patchSlots({ excludedInitiatorDomains })}
            normalizeToken={normalizeDomainToken}
            validateToken={validateDomainToken}
            showTokenErrorHint={!excludedInitiatorDomainsError}
            invalid={Boolean(excludedInitiatorDomainsError)}
            placeholder="admin.example.com"
            getRemoveLabel={getRemoveLabel}
          />
        </FieldRow>
      </div>

      <div
        data-dnr-level={2}
        data-dnr-field="condition.domainType"
        className="border-t border-border/50 pt-3.5"
      >
        <FieldRow
          layout="vertical"
          label={t('ruleEditor.dnr.domains.domainTypeLabel')}
          badge={<DnrFieldKey name="domainType" />}
          hint={t('ruleEditor.dnr.domains.domainTypeHint')}
          error={domainTypeError}
          ref={registerField('dnr.condition.domainType')}
        >
          <SegmentedControl
            size="xs"
            value={(slots.domainType || 'all') as DomainTypeChoice}
            options={domainTypeOptions}
            ariaLabel={t('ruleEditor.dnr.domains.domainTypeLabel')}
            onValueChange={(next) =>
              patchSlots({ domainType: next === 'all' ? '' : (next as DnrDomainType) })
            }
          />
        </FieldRow>
      </div>

      {supportsTopDomains ? (
        <>
          <div
            data-dnr-level={2}
            data-dnr-field="condition.topDomains"
            className="border-t border-border/50 pt-3.5"
          >
            <FieldRow
              layout="vertical"
              label={t('ruleEditor.dnr.domains.topDomainsLabel')}
              badge={<DnrFieldKey name="topDomains" />}
              htmlFor={`${idPrefix}-top-domains`}
              hint={`${t('ruleEditor.dnr.domains.topDomainsHint')} ${domainCommonHint}`}
              error={topDomainsError}
              ref={registerField('dnr.condition.topDomains')}
            >
              <TokenListInput
                id={`${idPrefix}-top-domains`}
                value={slots.topDomains}
                onChange={(topDomains) => patchSlots({ topDomains })}
                normalizeToken={normalizeDomainToken}
                validateToken={validateDomainToken}
                showTokenErrorHint={!topDomainsError}
                invalid={Boolean(topDomainsError)}
                placeholder="portal.example.com"
                getRemoveLabel={getRemoveLabel}
              />
            </FieldRow>
          </div>

          <div
            data-dnr-level={2}
            data-dnr-field="condition.excludedTopDomains"
            className="border-t border-border/50 pt-3.5"
          >
            <FieldRow
              layout="vertical"
              label={t('ruleEditor.dnr.domains.excludedTopDomainsLabel')}
              badge={<DnrFieldKey name="excludedTopDomains" />}
              htmlFor={`${idPrefix}-ex-top-domains`}
              hint={`${t('ruleEditor.dnr.domains.topDomainsHint')} ${domainCommonHint}`}
              error={excludedTopDomainsError}
              ref={registerField('dnr.condition.excludedTopDomains')}
            >
              <TokenListInput
                id={`${idPrefix}-ex-top-domains`}
                value={slots.excludedTopDomains}
                onChange={(excludedTopDomains) => patchSlots({ excludedTopDomains })}
                normalizeToken={normalizeDomainToken}
                validateToken={validateDomainToken}
                showTokenErrorHint={!excludedTopDomainsError}
                invalid={Boolean(excludedTopDomainsError)}
                placeholder="sandbox.example.com"
                getRemoveLabel={getRemoveLabel}
              />
            </FieldRow>
          </div>
        </>
      ) : (
        <DnrUnsupportedConditionNotice groupKey="topDomains" items={unsupportedTopDomainItems} />
      )}
    </>
  );
}
