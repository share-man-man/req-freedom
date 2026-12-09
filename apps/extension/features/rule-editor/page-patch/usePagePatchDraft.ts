import { useCallback, useMemo, useRef, useState } from 'react';
import { createActionValues, hasBodylessMethod, isAllUrlsRule } from '@req-freedom/core';
import type {
  BaseRule,
  BodyMatcher,
  PagePatchAction,
  PagePatchActionType,
  PagePatchRule,
  RuleScope,
} from '@req-freedom/shared';
import {
  ALL_URLS_PATTERN,
  HttpMethod,
  MatchType,
  RuleActionType,
  RuleExecutionChannel,
} from '@req-freedom/shared';

/** 除公共元信息与动作列表外的页面补丁条件草稿。 */
type PagePatchConditionDraft = Omit<PagePatchRule, keyof BaseRule | 'channel' | 'actions'>;

/** `usePagePatchDraft` Hook 的返回值结构。 */
interface PagePatchDraftController {
  /** 页面补丁条件字段草稿。 */
  conditionDraft: PagePatchConditionDraft;
  /** 全部页面补丁动作的表单值表（单一数据源，取消勾选不清空已填值）。 */
  actionValues: Record<PagePatchActionType, PagePatchAction>;
  /** 当前已勾选的动作类型列表。 */
  selectedActionTypes: PagePatchActionType[];
  /** 结合外部公共元信息与勾选集合派生出的完整页面补丁规则草稿。 */
  draft: PagePatchRule;
  /** 是否选中「全部 URL」。 */
  allUrlsSelected: boolean;
  /** 主从面板当前聚焦的动作类型。 */
  focusedActionType: PagePatchActionType | null;
  /** 高级条件折叠区是否展开。 */
  advancedOpen: boolean;
  /** 当前规则是否支持请求体匹配条件。 */
  supportsBodyMatch: boolean;
  /** 更新条件字段的局部补丁方法。 */
  patchConditionDraft: (patch: Partial<PagePatchConditionDraft>) => void;
  /** 更新聚焦动作类型。 */
  setFocusedActionType: (type: PagePatchActionType | null) => void;
  /** 更新高级条件折叠区展开状态。 */
  setAdvancedOpen: (open: boolean) => void;
  /** 更新单个动作的表单值（不改变勾选态）。 */
  setAction: (next: PagePatchAction) => void;
  /** 切换请求方法勾选态。 */
  toggleMethod: (method: HttpMethod) => void;
  /** 清空方法限制，表示匹配全部方法。 */
  selectAllMethods: () => void;
  /** 切换 URL 匹配算法或「全部 URL」模式。 */
  changeMatchType: (value: MatchType | typeof ALL_URLS_PATTERN) => void;
  /** 切换动作勾选态并同步脚本注入互斥与方法收敛。 */
  toggleAction: (type: PagePatchActionType) => void;
  /** 取消勾选指定动作。 */
  removeAction: (type: PagePatchActionType) => void;
  /** 更新请求体匹配条件。 */
  setBodyMatch: (bodyMatch: BodyMatcher | undefined) => void;
  /** 更新规则作用域条件。 */
  setScope: (scope: RuleScope | undefined) => void;
  /** 校验出错时自动展开高级面板或聚焦到对应动作面板。 */
  revealErrorField: (field: string) => void;
}

/**
 * 管理页面补丁规则编辑器的范式化草稿状态与动作/方法联动状态机（内部语义与 v4 保持 100% 一致）。
 * @param initialRule 初始页面补丁规则快照
 * @param baseMeta 顶层壳管理的公共元信息（`id`、`name`、`enabled`）
 * @returns 页面补丁草稿派生视图与状态变更方法
 */
export function usePagePatchDraft(
  initialRule: PagePatchRule,
  baseMeta: BaseRule,
): PagePatchDraftController {
  /** 条件部分草稿（与顶层 `name`/`enabled` 解耦，避免改名时重置内部状态）。 */
  const [conditionDraft, setConditionDraft] = useState<PagePatchConditionDraft>(() => {
    /** 深拷贝后的初始规则，剥离公共字段与动作列表。 */
    const cloned = structuredClone(initialRule);
    return {
      matchType: cloned.matchType,
      pattern: cloned.pattern,
      methods: cloned.methods,
      ...(cloned.bodyMatch !== undefined ? { bodyMatch: cloned.bodyMatch } : {}),
      ...(cloned.scope !== undefined ? { scope: cloned.scope } : {}),
    };
  });
  /** 全部页面补丁动作的表单值表（单一数据源）：切换聚焦或取消勾选均不清空已填值。 */
  const [actionValues, setActionValues] = useState<Record<PagePatchActionType, PagePatchAction>>(
    () => createActionValues(initialRule.actions),
  );
  /** 当前已勾选的动作类型列表，决定实时联动与最终保存提交包含哪些动作。 */
  const [selectedActionTypes, setSelectedActionTypes] = useState<PagePatchActionType[]>(() =>
    initialRule.actions.map((action) => action.type),
  );
  /** 派生出的完整页面补丁规则草稿，供即时校验、命中测试、批量同步与提交共用。 */
  const draft = useMemo<PagePatchRule>(
    () => ({
      id: baseMeta.id,
      name: baseMeta.name,
      enabled: baseMeta.enabled,
      channel: RuleExecutionChannel.PagePatch,
      ...conditionDraft,
      actions: selectedActionTypes.map((type) => actionValues[type]),
    }),
    [baseMeta.id, baseMeta.name, baseMeta.enabled, conditionDraft, selectedActionTypes, actionValues],
  );
  /** 是否选中「全部 URL」；局部状态允许在通配模式下输入 `*` 时继续编辑。 */
  const [allUrlsSelected, setAllUrlsSelected] = useState(() => isAllUrlsRule(initialRule));
  /** 暂存切换为「全部 URL」前的 URL 匹配内容。 */
  const conditionalPattern = useRef<string | null>(null);
  /** 主从面板中当前聚焦、正在配置的动作类型；`null` 表示尚无动作。 */
  const [focusedActionType, setFocusedActionType] = useState<PagePatchActionType | null>(
    () => initialRule.actions[0]?.type ?? null,
  );
  /** 高级条件面板（请求体匹配 / 作用域）是否展开；已配置任一条件时默认展开。 */
  const [advancedOpen, setAdvancedOpen] = useState(
    () => initialRule.bodyMatch !== undefined || initialRule.scope !== undefined,
  );

  /** 当前规则是否支持请求体匹配条件（脚本注入不支持）。 */
  const supportsBodyMatch = !selectedActionTypes.includes(RuleActionType.InsertScript);

  /**
   * 对条件字段做浅合并更新。
   * @param patch 需要覆盖的条件字段子集
   */
  const patchConditionDraft = useCallback((patch: Partial<PagePatchConditionDraft>): void => {
    setConditionDraft((current) => ({ ...current, ...patch }));
  }, []);

  /**
   * 校验出错时自动展开高级面板或聚焦到对应出错动作。
   * @param field 校验错误定位字段标识
   */
  const revealErrorField = useCallback((field: string): void => {
    if (field === 'bodyMatch' || field === 'scope') {
      setAdvancedOpen(true);
    }
    if (field.startsWith('action:')) {
      /** 出错动作类型。 */
      const erroredType = field.slice('action:'.length) as PagePatchActionType;
      setFocusedActionType(erroredType);
    }
  }, []);

  /**
   * 更新单个动作的表单值（写入单一数据源，不直接改变勾选态）。
   * @param next 下一个动作
   */
  const setAction = (next: PagePatchAction): void => {
    setActionValues((current) => ({ ...current, [next.type]: next }));
    if (
      next.type === RuleActionType.ModifyRequest &&
      next.body !== undefined &&
      selectedActionTypes.includes(RuleActionType.ModifyRequest) &&
      !(isAllUrlsRule(draft) && conditionDraft.methods.length === 0) &&
      hasBodylessMethod(conditionDraft.methods)
    ) {
      setConditionDraft((current) => ({ ...current, methods: [HttpMethod.Post] }));
    }
  };

  /**
   * 切换请求方法；方法可选集已由动作收敛，此处只做纯粹的增删。
   * @param method 目标方法
   */
  const toggleMethod = (method: HttpMethod): void => {
    /** 切换后的方法列表。 */
    const methods = conditionDraft.methods.includes(method)
      ? conditionDraft.methods.filter((item) => item !== method)
      : [...conditionDraft.methods, method];
    setConditionDraft((current) => ({ ...current, methods }));
  };

  /**
   * 清空方法列表，表示匹配全部请求方法。
   */
  const selectAllMethods = (): void => {
    setConditionDraft((current) => ({ ...current, methods: [] }));
  };

  /**
   * 切换 URL 匹配选项，保留当前请求方法、请求体及作用域条件。
   * @param value 全部 URL 选项或具体 URL 匹配算法
   */
  const changeMatchType = (value: MatchType | typeof ALL_URLS_PATTERN): void => {
    if (value === ALL_URLS_PATTERN) {
      if (allUrlsSelected) {
        return;
      }
      setAllUrlsSelected(true);
      conditionalPattern.current = conditionDraft.pattern;
      setConditionDraft((current) => ({
        ...current,
        matchType: MatchType.Wildcard,
        pattern: ALL_URLS_PATTERN,
      }));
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
      hasBodylessMethod(conditionDraft.methods);
    setConditionDraft((current) => ({
      ...current,
      matchType: value,
      pattern: allUrlsSelected ? (conditionalPattern.current ?? '') : current.pattern,
      methods: needsBodyMethods ? [HttpMethod.Post] : current.methods,
    }));
  };

  /**
   * 切换动作勾选态；只变更 `selectedActionTypes` 与方法，绝不清空 `actionValues` 中的表单值。
   * @param type 动作类型
   */
  const toggleAction = (type: PagePatchActionType): void => {
    if (selectedActionTypes.includes(type)) {
      setSelectedActionTypes(selectedActionTypes.filter((item) => item !== type));
      return;
    }
    setFocusedActionType(type);
    if (type === RuleActionType.InsertScript) {
      setConditionDraft((current) => ({ ...current, methods: [HttpMethod.Get] }));
      setSelectedActionTypes([type]);
      return;
    }
    /** 去除不能与按请求匹配动作共存的脚本注入动作。 */
    const compatibleTypes = selectedActionTypes.filter(
      (item) => item !== RuleActionType.InsertScript,
    );
    /** 目标动作草稿。 */
    const targetAction = actionValues[type];
    /** 目标请求改写草稿是否开启了请求体改写。 */
    const enablesRequestBody =
      targetAction.type === RuleActionType.ModifyRequest && targetAction.body !== undefined;
    /** 勾选含请求体的请求改写时排除无请求体方法。 */
    const methods =
      !(isAllUrlsRule(draft) && conditionDraft.methods.length === 0) &&
      enablesRequestBody &&
      hasBodylessMethod(conditionDraft.methods)
        ? [HttpMethod.Post]
        : conditionDraft.methods;
    setConditionDraft((current) => ({ ...current, methods }));
    setSelectedActionTypes([...compatibleTypes, type]);
  };

  /**
   * 从已选动作列表中移除指定动作类型。
   * @param type 待取消勾选的动作类型
   */
  const removeAction = (type: PagePatchActionType): void => {
    setSelectedActionTypes((current) => current.filter((item) => item !== type));
  };

  /**
   * 更新请求体匹配条件。
   * @param bodyMatch 最新的请求体匹配配置或 `undefined`
   */
  const setBodyMatch = (bodyMatch: BodyMatcher | undefined): void => {
    setConditionDraft((current) => ({ ...current, bodyMatch }));
  };

  /**
   * 更新规则作用域条件。
   * @param scope 最新的作用域配置或 `undefined`
   */
  const setScope = (scope: RuleScope | undefined): void => {
    setConditionDraft((current) => ({ ...current, scope }));
  };

  return {
    conditionDraft,
    actionValues,
    selectedActionTypes,
    draft,
    allUrlsSelected,
    focusedActionType,
    advancedOpen,
    supportsBodyMatch,
    patchConditionDraft,
    setFocusedActionType,
    setAdvancedOpen,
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
