import { useCallback, useMemo, useRef, useState } from 'react';
import {
  createActionValues,
  getActionChannel,
  hasBodylessMethod,
  isAllUrlsRule,
  isExclusiveDnrAction,
} from '@req-freedom/core';
import type { BodyMatcher, Rule, RuleAction, RuleScope } from '@req-freedom/shared';
import {
  ALL_URLS_PATTERN,
  HttpMethod,
  MatchType,
  RuleActionType,
  RuleExecutionChannel,
} from '@req-freedom/shared';

/** `useRuleDraft` Hook 的返回值结构。 */
interface RuleDraftController {
  /** 除动作列表外的规则基础字段草稿。 */
  baseDraft: Omit<Rule, 'actions'>;
  /** 全部动作的表单值表（单一数据源）。 */
  actionValues: Record<RuleActionType, RuleAction>;
  /** 当前已勾选的动作类型列表。 */
  selectedActionTypes: RuleActionType[];
  /** 按勾选集合派生出的完整规则草稿。 */
  draft: Rule;
  /** 是否选中「全部 URL」。 */
  allUrlsSelected: boolean;
  /** 主从面板当前聚焦的动作类型。 */
  focusedActionType: RuleActionType | null;
  /** 左栏当前激活的执行通道页签。 */
  channelTab: RuleExecutionChannel;
  /** 高级条件折叠区是否展开。 */
  advancedOpen: boolean;
  /** 当前规则是否支持请求体匹配条件。 */
  supportsBodyMatch: boolean;
  /** 更新规则基础字段的局部补丁方法。 */
  patchBaseDraft: (patch: Partial<Omit<Rule, 'actions'>>) => void;
  /** 更新聚焦动作类型。 */
  setFocusedActionType: (type: RuleActionType | null) => void;
  /** 切换动作左栏通道页签。 */
  setChannelTab: (channel: RuleExecutionChannel) => void;
  /** 切换高级条件折叠区展开状态。 */
  toggleAdvancedOpen: () => void;
  /** 更新单个动作的表单值（不改变勾选态）。 */
  setAction: (next: RuleAction) => void;
  /** 切换请求方法勾选态。 */
  toggleMethod: (method: HttpMethod) => void;
  /** 清空方法限制，表示匹配全部方法。 */
  selectAllMethods: () => void;
  /** 切换 URL 匹配算法或「全部 URL」模式。 */
  changeMatchType: (value: MatchType | typeof ALL_URLS_PATTERN) => void;
  /** 切换动作勾选态并同步通道、互斥关系与方法收敛。 */
  toggleAction: (type: RuleActionType) => void;
  /** 取消勾选指定动作。 */
  removeAction: (type: RuleActionType) => void;
  /** 更新请求体匹配条件。 */
  setBodyMatch: (bodyMatch: BodyMatcher | undefined) => void;
  /** 更新规则作用域条件。 */
  setScope: (scope: RuleScope | undefined) => void;
  /** 校验出错时自动展开对应高级面板或切到对应动作面板。 */
  revealErrorField: (field: string) => void;
}

/**
 * 管理规则编辑器的范式化草稿状态与动作/通道/方法联动状态机。
 * @param rule 待编辑的规则初始值
 * @returns 规则草稿派生视图与状态变更方法
 */
export function useRuleDraft(rule: Rule): RuleDraftController {
  /** 除动作列表外的规则基础字段草稿。 */
  const [baseDraft, setBaseDraft] = useState<Omit<Rule, 'actions'>>(() => {
    /** 深拷贝后的初始规则，剥离 actions 后由范式化状态单独管理。 */
    const initial: Partial<Rule> = structuredClone(rule);
    delete initial.actions;
    return initial as Omit<Rule, 'actions'>;
  });
  /** 全部动作的表单值表（单一数据源）：切页签、切换互斥项或取消勾选均不清空已填值。 */
  const [actionValues, setActionValues] = useState<Record<RuleActionType, RuleAction>>(() =>
    createActionValues(rule.actions),
  );
  /** 当前已勾选的动作类型列表，决定实时联动与最终保存提交包含哪些动作。 */
  const [selectedActionTypes, setSelectedActionTypes] = useState<RuleActionType[]>(() =>
    rule.actions.map((action) => action.type),
  );
  /** 按勾选集合过滤 actionValues 派生的生效规则草稿，供实时联动、批量同步与提交校验共用。 */
  const draft = useMemo<Rule>(
    () => ({
      ...baseDraft,
      actions: selectedActionTypes.map((type) => actionValues[type]),
    }),
    [baseDraft, selectedActionTypes, actionValues],
  );
  /** 是否选中「全部 URL」；局部状态允许在通配模式下输入 * 时继续编辑。 */
  const [allUrlsSelected, setAllUrlsSelected] = useState(() => isAllUrlsRule(rule));
  /** 暂存切换前的 URL 匹配内容，方法和高级条件始终使用当前草稿。 */
  const conditionalPattern = useRef<string | null>(null);
  /** 主从面板中当前聚焦、正在配置的动作类型；null 表示尚无动作。 */
  const [focusedActionType, setFocusedActionType] = useState<RuleActionType | null>(
    () => draft.actions[0]?.type ?? null,
  );
  /** 左栏当前展示的动作页签（网络层 / 页面内补丁）。 */
  const [channelTab, setChannelTab] = useState<RuleExecutionChannel>(() => draft.channel);
  /** 高级条件面板（请求体匹配 / 作用域）是否展开；已配置任一条件时默认展开。 */
  const [advancedOpen, setAdvancedOpen] = useState(
    () => draft.bodyMatch !== undefined || draft.scope !== undefined,
  );

  /** 当前规则是否支持请求体匹配条件。 */
  const supportsBodyMatch =
    baseDraft.channel === RuleExecutionChannel.PagePatch &&
    !selectedActionTypes.includes(RuleActionType.InsertScript);

  /**
   * 对基础字段做浅合并更新。
   * @param patch 需要覆盖的基础字段子集
   */
  const patchBaseDraft = useCallback((patch: Partial<Omit<Rule, 'actions'>>): void => {
    setBaseDraft((current) => ({ ...current, ...patch }));
  }, []);

  /**
   * 切换高级条件折叠区展开状态。
   */
  const toggleAdvancedOpen = useCallback((): void => {
    setAdvancedOpen((open) => !open);
  }, []);

  /**
   * 校验出错时自动展开高级面板或切换到对应出错动作页签。
   * @param field 校验错误定位字段标识
   */
  const revealErrorField = useCallback((field: string): void => {
    if (field === 'bodyMatch' || field === 'scope') {
      setAdvancedOpen(true);
    }
    if (field.startsWith('action:')) {
      /** 出错动作类型。 */
      const erroredType = field.slice('action:'.length) as RuleActionType;
      setFocusedActionType(erroredType);
      setChannelTab(getActionChannel(erroredType));
    }
  }, []);

  /**
   * 更新单个动作的表单值（写入单一数据源，不直接改变勾选态）。
   * @param next 下一个动作
   */
  const setAction = (next: RuleAction): void => {
    setActionValues((current) => ({ ...current, [next.type]: next }));
    if (
      next.type === RuleActionType.ModifyRequest &&
      next.body !== undefined &&
      selectedActionTypes.includes(RuleActionType.ModifyRequest) &&
      !(isAllUrlsRule(draft) && baseDraft.methods.length === 0) &&
      hasBodylessMethod(baseDraft.methods)
    ) {
      setBaseDraft((current) => ({ ...current, methods: [HttpMethod.Post] }));
    }
  };

  /**
   * 切换请求方法；方法可选集已由动作收敛，此处只做纯粹的增删。
   * @param method 目标方法
   */
  const toggleMethod = (method: HttpMethod): void => {
    /** 切换后的方法列表。 */
    const methods = baseDraft.methods.includes(method)
      ? baseDraft.methods.filter((item) => item !== method)
      : [...baseDraft.methods, method];
    setBaseDraft({ ...baseDraft, methods });
  };

  /**
   * 清空方法列表，表示匹配全部请求方法。
   */
  const selectAllMethods = (): void => {
    setBaseDraft({ ...baseDraft, methods: [] });
  };

  /**
   * 切换 URL 匹配选项，保留当前请求方法、请求体及作用域条件。
   * @param value 全部 URL 选项或具体 URL 匹配算法
   */
  const changeMatchType = (value: MatchType | typeof ALL_URLS_PATTERN): void => {
    if (value === ALL_URLS_PATTERN) {
      if (allUrlsSelected) return;
      setAllUrlsSelected(true);
      conditionalPattern.current = baseDraft.pattern;
      setBaseDraft({ ...baseDraft, matchType: MatchType.Wildcard, pattern: ALL_URLS_PATTERN });
      return;
    }
    setAllUrlsSelected(false);
    /** 当前已勾选的请求改写动作草稿。 */
    const modifyRequestAction = actionValues[RuleActionType.ModifyRequest];
    /** 切出全部 URL 模式时是否需要把无请求体方法收敛为 POST。 */
    const needsBodyMethods =
      allUrlsSelected &&
      selectedActionTypes.includes(RuleActionType.ModifyRequest) &&
      modifyRequestAction.type === RuleActionType.ModifyRequest &&
      modifyRequestAction.body !== undefined &&
      hasBodylessMethod(baseDraft.methods);
    setBaseDraft({
      ...baseDraft,
      matchType: value,
      pattern: allUrlsSelected ? conditionalPattern.current ?? '' : baseDraft.pattern,
      methods: needsBodyMethods ? [HttpMethod.Post] : baseDraft.methods,
    });
  };

  /**
   * 切换动作勾选态；只变更 selectedActionTypes、通道与方法，绝不清空 actionValues 中的表单值。
   * @param type 动作类型
   */
  const toggleAction = (type: RuleActionType): void => {
    /** 该动作所属的执行通道。 */
    const channel = getActionChannel(type);
    if (selectedActionTypes.includes(type)) {
      setSelectedActionTypes(selectedActionTypes.filter((item) => item !== type));
      return;
    }
    setFocusedActionType(type);
    setChannelTab(channel);
    if (type === RuleActionType.InsertScript) {
      setBaseDraft({ ...baseDraft, channel: RuleExecutionChannel.PagePatch, methods: [HttpMethod.Get] });
      setSelectedActionTypes([type]);
      return;
    }
    /** 去除不能与按请求匹配动作共存的脚本注入动作。 */
    const compatibleTypes = selectedActionTypes.filter((item) => item !== RuleActionType.InsertScript);
    /** 目标动作草稿。 */
    const targetAction = actionValues[type];
    /** 目标请求改写草稿是否开启了请求体改写。 */
    const enablesRequestBody =
      targetAction.type === RuleActionType.ModifyRequest && targetAction.body !== undefined;
    /** 勾选含请求体的请求改写时排除无请求体方法。 */
    const methods =
      !(isAllUrlsRule(draft) && baseDraft.methods.length === 0) &&
      enablesRequestBody &&
      hasBodylessMethod(baseDraft.methods)
        ? [HttpMethod.Post]
        : baseDraft.methods;
    if (channel !== baseDraft.channel) {
      setBaseDraft({ ...baseDraft, channel, methods });
      setSelectedActionTypes([type]);
      return;
    }
    /** 新的勾选动作类型集合。 */
    const nextTypes = isExclusiveDnrAction(type)
      ? [...compatibleTypes.filter((item) => !isExclusiveDnrAction(item)), type]
      : [...compatibleTypes, type];
    setBaseDraft({ ...baseDraft, methods });
    setSelectedActionTypes(nextTypes);
  };

  /**
   * 从已选动作列表中移除指定动作类型。
   * @param type 待取消勾选的动作类型
   */
  const removeAction = (type: RuleActionType): void => {
    setSelectedActionTypes((current) => current.filter((item) => item !== type));
  };

  /**
   * 更新请求体匹配条件。
   * @param bodyMatch 最新的请求体匹配配置或 undefined
   */
  const setBodyMatch = (bodyMatch: BodyMatcher | undefined): void => {
    setBaseDraft((current) => ({ ...current, bodyMatch }));
  };

  /**
   * 更新规则作用域条件。
   * @param scope 最新的作用域配置或 undefined
   */
  const setScope = (scope: RuleScope | undefined): void => {
    setBaseDraft((current) => ({ ...current, scope }));
  };

  return {
    baseDraft,
    actionValues,
    selectedActionTypes,
    draft,
    allUrlsSelected,
    focusedActionType,
    channelTab,
    advancedOpen,
    supportsBodyMatch,
    patchBaseDraft,
    setFocusedActionType,
    setChannelTab,
    toggleAdvancedOpen,
    setAction,
    toggleMethod,
    selectAllMethods,
    changeMatchType,
    toggleAction,
    removeAction,
    setBodyMatch,
    setScope,
    revealErrorField,
  };
}
