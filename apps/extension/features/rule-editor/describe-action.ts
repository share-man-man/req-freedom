import type { TFunction } from 'i18next';
import type { Rule, RuleAction } from '@req-freedom/shared';
import {
  DNR_ACTION_TYPES,
  EXCLUSIVE_DNR_ACTION_TYPES,
  MockResponseDelivery,
  PAGE_PATCH_ACTION_TYPES,
  RuleActionType,
  RuleExecutionChannel,
  SCRIPT_ACTION_TYPES,
} from '@req-freedom/shared';
import { getLabels } from '@/lib/labels';

/** 页面内补丁页签的全部动作。 */
const PAGE_ACTIONS = [...PAGE_PATCH_ACTION_TYPES, ...SCRIPT_ACTION_TYPES] as const;

/** 动作工作台中按组合约束划分的选择区元信息。 */
interface ActionSelectionGroup {
  /** 选择区标题，用于明确互斥或组合关系。 */
  title: string;
  /** 选择区内的动作类型。 */
  types: readonly RuleActionType[];
  /** 原生选择控件类型：互斥用 radio，可多选用 checkbox。 */
  control: 'radio' | 'checkbox';
}

/** 动作工作台单个通道页签的分组元信息。 */
interface ActionGroupMeta {
  /** 组对应的执行通道。 */
  channel: RuleExecutionChannel;
  /** 组标题。 */
  title: string;
  /** 组作用范围提示。 */
  hint: string;
  /** 组内动作类型。 */
  types: readonly RuleActionType[];
  /** 按组合约束拆分后的选择区。 */
  selectionGroups: readonly ActionSelectionGroup[];
  /** 组内动作的组合约束说明。 */
  note: string;
}

/**
 * 按当前语言构建动作的一句话说明，帮助用户在选择前理解各动作的作用。
 * @param t 当前语言下的翻译函数
 * @returns 各动作类型 → 说明文案的映射
 */
export function getActionDescriptions(t: TFunction): Record<RuleActionType, string> {
  return {
    [RuleActionType.Block]: t('ruleEditor.actionDescription.block'),
    [RuleActionType.Redirect]: t('ruleEditor.actionDescription.redirect'),
    [RuleActionType.InjectParams]: t('ruleEditor.actionDescription.injectParams'),
    [RuleActionType.ModifyHeaders]: t('ruleEditor.actionDescription.modifyHeaders'),
    [RuleActionType.MockResponse]: t('ruleEditor.actionDescription.mockResponse'),
    [RuleActionType.Delay]: t('ruleEditor.actionDescription.delay'),
    [RuleActionType.ModifyRequest]: t('ruleEditor.actionDescription.modifyRequest'),
    [RuleActionType.InsertScript]: t('ruleEditor.actionDescription.insertScript'),
  };
}

/**
 * 按当前语言构建动作分组元信息：以用户视角描述作用范围与组合规则，隐藏底层执行通道细节。
 * @param t 当前语言下的翻译函数
 * @returns 各动作页签对应的分组元信息
 */
export function getActionGroups(t: TFunction): readonly [ActionGroupMeta, ActionGroupMeta] {
  return [
    {
      channel: RuleExecutionChannel.Dnr,
      title: t('ruleEditor.actionGroup.dnr.title'),
      hint: t('ruleEditor.actionGroup.dnr.hint'),
      types: DNR_ACTION_TYPES,
      selectionGroups: [
        {
          title: t('ruleEditor.actionGroup.selectionMode.exclusive'),
          types: EXCLUSIVE_DNR_ACTION_TYPES,
          control: 'radio',
        },
        {
          title: t('ruleEditor.actionGroup.selectionMode.combinable'),
          types: [RuleActionType.ModifyHeaders],
          control: 'checkbox',
        },
      ],
      note: t('ruleEditor.actionGroup.dnr.note'),
    },
    {
      channel: RuleExecutionChannel.PagePatch,
      title: t('ruleEditor.actionGroup.pagePatch.title'),
      hint: t('ruleEditor.actionGroup.pagePatch.hint'),
      types: PAGE_ACTIONS,
      selectionGroups: [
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
      ],
      note: t('ruleEditor.actionGroup.pagePatch.note'),
    },
  ];
}

/**
 * 计算单个动作命中后的效果预览文案（仅用于测试展示，不真正发请求）。
 * @param t 当前语言下的翻译函数
 * @param action 命中的动作
 * @returns 人类可读的效果描述
 */
export function describeAction(t: TFunction, action: RuleAction): string {
  /** 各枚举展示名映射。 */
  const labels = getLabels(t);
  switch (action.type) {
    case RuleActionType.Block:
      return t('ruleEditor.describeAction.block');
    case RuleActionType.Redirect:
      return t('ruleEditor.describeAction.redirect', { url: action.redirectUrl });
    case RuleActionType.InjectParams: {
      /** 注入参数的键值对预览。 */
      const pairs = Object.entries(action.params).map(([key, value]) => `${key}=${value}`);
      return t('ruleEditor.describeAction.injectParams', {
        params: pairs.length ? pairs.join('&') : t('ruleEditor.describeAction.empty'),
      });
    }
    case RuleActionType.ModifyHeaders:
      return t('ruleEditor.describeAction.modifyHeaders', { count: action.headers.length });
    // 基于真实响应时状态码来自服务端，摘要里再展示规则内的状态码会误导
    case RuleActionType.MockResponse:
      return action.delivery === MockResponseDelivery.Sse
        ? t('ruleEditor.describeAction.mockResponseSse', { count: action.sseEvents?.length ?? 0 })
        : action.passthrough === true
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
 * 汇总命中后全部动作的效果预览。
 * @param t 当前语言下的翻译函数
 * @param rule 规则草稿
 * @returns 各动作效果的合并描述；无动作时为提示文案
 */
export function describeEffect(t: TFunction, rule: Rule): string {
  if (rule.actions.length === 0) {
    return t('ruleEditor.describeEffect.none');
  }
  return rule.actions
    .map((action) => describeAction(t, action))
    .join(t('ruleEditor.describeEffect.separator'));
}
