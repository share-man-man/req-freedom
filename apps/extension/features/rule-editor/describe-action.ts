import type { TFunction } from 'i18next';
import type { PagePatchAction, PagePatchActionType, PagePatchRule } from '@req-freedom/shared';
import {
  getPagePatchActions,
  MockResponseDelivery,
  MockResponseMode,
  PAGE_PATCH_ACTION_TYPES,
  RuleActionType,
  SCRIPT_ACTION_TYPES,
} from '@req-freedom/shared';
import { getLabels } from '@/lib/labels';

/** 页面补丁动作工作台中按组合约束划分的选择区元信息。 */
interface ActionSelectionGroup {
  /** 选择区标题，用于明确互斥或组合关系。 */
  title: string;
  /** 选择区内的页面补丁动作类型。 */
  types: readonly PagePatchActionType[];
  /** 原生选择控件类型：单独使用用 radio，可多选用 checkbox。 */
  control: 'radio' | 'checkbox';
}

/**
 * 按当前语言构建页面补丁动作的一句话说明，帮助用户在选择前理解各动作的作用。
 * @param t 当前语言下的翻译函数
 * @returns 各页面补丁动作类型 → 说明文案的映射
 */
export function getActionDescriptions(t: TFunction): Record<PagePatchActionType, string> {
  return {
    [RuleActionType.MockResponse]: t('ruleEditor.actionDescription.mockResponse'),
    [RuleActionType.Delay]: t('ruleEditor.actionDescription.delay'),
    [RuleActionType.ModifyRequest]: t('ruleEditor.actionDescription.modifyRequest'),
    [RuleActionType.InsertScript]: t('ruleEditor.actionDescription.insertScript'),
  };
}

/**
 * 按当前语言构建页面补丁通道的动作选择分组（可组合动作 + 单独使用的脚本注入）。
 * @param t 当前语言下的翻译函数
 * @returns 页面补丁动作选择区列表
 */
export function getPagePatchActionSelectionGroups(t: TFunction): readonly ActionSelectionGroup[] {
  return [
    {
      title: t('ruleEditor.actionGroup.selectionMode.combinable'),
      types: PAGE_PATCH_ACTION_TYPES,
      control: 'checkbox',
    },
    {
      title: t('ruleEditor.actionGroup.selectionMode.standalone'),
      types: SCRIPT_ACTION_TYPES,
      control: 'radio',
    },
  ];
}

/**
 * 计算单个页面补丁动作命中后的效果预览文案（仅用于测试展示，不真正发请求）。
 * @param t 当前语言下的翻译函数
 * @param action 命中的页面补丁动作
 * @returns 人类可读的效果描述
 */
export function describeAction(t: TFunction, action: PagePatchAction): string {
  /** 各枚举展示名映射。 */
  const labels = getLabels(t);
  switch (action.type) {
    // 基于真实响应时状态码来自服务端，摘要里再展示规则内的状态码会误导
    case RuleActionType.MockResponse:
      return action.delivery === MockResponseDelivery.Sse
        ? t('ruleEditor.describeAction.mockResponseSse', { count: action.sseEvents.length })
        : action.mode === MockResponseMode.Dynamic && action.passthrough === true
          ? t('ruleEditor.describeAction.mockResponsePassthrough')
          : t('ruleEditor.describeAction.mockResponse', { statusCode: action.statusCode });
    case RuleActionType.Delay:
      return t('ruleEditor.describeAction.delay', {
        preset: labels.NETWORK_THROTTLE_PRESET_LABELS[action.throttlePreset],
      });
    case RuleActionType.ModifyRequest: {
      /** 已配置的有效请求头改写条数。 */
      const headerCount = action.headers?.filter((item) => item.header.trim()).length ?? 0;
      /** 拼接请求头与请求体的分段描述。 */
      const parts: string[] = [];
      if (headerCount > 0) {
        parts.push(t('ruleEditor.describeAction.modifyRequestHeaders', { count: headerCount }));
      }
      if (action.body) {
        parts.push(
          t('ruleEditor.describeAction.modifyRequestBody', {
            sourceMode: labels.REQUEST_BODY_SOURCE_MODE_LABELS[action.body.sourceMode],
          }),
        );
      }
      return parts.length > 0 ? parts.join(' · ') : t('ruleEditor.describeAction.empty');
    }
    case RuleActionType.InsertScript:
      return t('ruleEditor.describeAction.insertScript', {
        codeType: labels.INSERT_SCRIPT_CODE_TYPE_LABELS[action.codeType],
        timing: labels.INSERT_SCRIPT_TIMING_LABELS[action.timing],
      });
  }
}

/**
 * 汇总页面补丁规则命中后全部动作的效果预览。
 * @param t 当前语言下的翻译函数
 * @param rule 页面补丁规则草稿
 * @returns 各动作效果的合并描述；无动作时为提示文案
 */
export function describeEffect(t: TFunction, rule: PagePatchRule): string {
  /** 当前页面补丁规则包含的全部动作。 */
  const actions = getPagePatchActions(rule);
  if (actions.length === 0) {
    return t('ruleEditor.describeEffect.none');
  }
  return actions
    .map((action) => describeAction(t, action))
    .join(t('ruleEditor.describeEffect.separator'));
}
