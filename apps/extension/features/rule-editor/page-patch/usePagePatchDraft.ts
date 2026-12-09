import { useCallback, useMemo, useRef, useState } from 'react';
import {
  createActionValues,
  hasBodylessMethod,
  isAllUrlsRule,
  normalizeRuleDraft,
} from '@req-freedom/core';
import type {
  BaseRule,
  BodyMatcher,
  HttpMethod as HttpMethodType,
  InsertScriptAction,
  PagePatchAction,
  PagePatchActionType,
  PagePatchConfig,
  PagePatchRequestAction,
  PagePatchRule,
  RuleScope,
} from '@req-freedom/shared';
import {
  ALL_URLS_PATTERN,
  getPagePatchActions,
  HttpMethod,
  isRequestPagePatchRule,
  MatchType,
  PagePatchTarget,
  RuleActionType,
  RuleExecutionChannel,
} from '@req-freedom/shared';
import { resolvePagePatchActionErrorType } from './page-patch-error-paths';

/** 编辑器内缓存的全量条件槽位（切到文档注入时不丢失已填 `methods` / `bodyMatch`）。 */
interface PagePatchConditionDraft {
  /** URL 匹配方式。 */
  matchType: MatchType;
  /** URL 匹配模式。 */
  pattern: string;
  /** 选中的大写 HTTP 方法列表；空数组表示全部方法（序列化时省略 `methods`）。 */
  methods: HttpMethodType[];
  /** 可选请求体匹配条件（仅 `target: 'request'` 序列化）。 */
  bodyMatch?: BodyMatcher;
  /** 可选作用域条件。 */
  scope?: RuleScope;
}

/** `usePagePatchDraft` Hook 的返回值结构。 */
interface PagePatchDraftController {
  /** 页面补丁条件全槽位草稿。 */
  conditionDraft: PagePatchConditionDraft;
  /** 全部页面补丁动作的表单值表（单一数据源，取消勾选不清空已填值）。 */
  actionValues: Record<PagePatchActionType, PagePatchAction>;
  /** 当前已勾选的动作类型列表。 */
  selectedActionTypes: PagePatchActionType[];
  /** 派生出的严格 v6 页面补丁规则草稿。 */
  draft: PagePatchRule;
  /** 归一化后的 `pagePatch` 配置，供只读 JSON 预览展示。 */
  previewPagePatch: PagePatchConfig;
  /** 当前规则是否处于文档注入目标态（`target: 'document'`）。 */
  isDocumentTarget: boolean;
  /** 是否选中「全部 URL」。 */
  allUrlsSelected: boolean;
  /** 主从面板当前聚焦的动作类型。 */
  focusedActionType: PagePatchActionType | null;
  /** 嵌入模式下的内联高级条件折叠状态。 */
  embeddedAdvancedOpen: boolean;
  /** 当前规则是否支持请求体匹配条件。 */
  supportsBodyMatch: boolean;
  /** 根据动作类型计算当前在 `pagePatch` JSON 中的精确路径；未勾选时返回 `undefined`。 */
  getActionPath: (type: PagePatchActionType) => string | undefined;
  /** 更新条件字段的局部补丁方法。 */
  patchConditionDraft: (patch: Partial<PagePatchConditionDraft>) => void;
  /** 更新聚焦动作类型。 */
  setFocusedActionType: (type: PagePatchActionType | null) => void;
  /** 更新嵌入模式下的高级条件折叠状态。 */
  setEmbeddedAdvancedOpen: (open: boolean) => void;
  /** 更新单个动作的表单值（不改变勾选态）。 */
  setAction: (next: PagePatchAction) => void;
  /** 切换请求方法勾选态。 */
  toggleMethod: (method: HttpMethodType) => void;
  /** 清空方法限制，表示匹配全部方法。 */
  selectAllMethods: () => void;
  /** 切换 URL 匹配算法或「全部 URL」模式。 */
  changeMatchType: (value: MatchType | typeof ALL_URLS_PATTERN) => void;
  /** 切换动作勾选态并同步请求/文档目标切换与方法收敛。 */
  toggleAction: (type: PagePatchActionType) => void;
  /** 取消勾选指定动作。 */
  removeAction: (type: PagePatchActionType) => void;
  /** 更新请求体匹配条件。 */
  setBodyMatch: (bodyMatch: BodyMatcher | undefined) => void;
  /** 更新规则作用域条件。 */
  setScope: (scope: RuleScope | undefined) => void;
  /** 校验出错时聚焦到出错动作（必要时返回是否命中高级字段）。 */
  revealErrorField: (field: string) => void;
}

/**
 * 管理 v6 页面补丁规则编辑器的全槽位草稿状态与动作/目标联动状态机：
 * 切到 `insert-script` 时输出 `target: 'document'` 并省略 `methods`/`bodyMatch`，
 * 但仍将两者保留在内存槽位中，切回请求级动作时无损恢复。
 * @param initialRule 初始 v6 页面补丁规则快照
 * @param baseMeta 顶层壳管理的公共元信息（`id`、`name`、`enabled`）
 * @returns 页面补丁草稿派生视图与状态变更方法
 */
export function usePagePatchDraft(
  initialRule: PagePatchRule,
  baseMeta: BaseRule,
): PagePatchDraftController {
  /** 条件部分全槽位草稿（与顶层 `name`/`enabled` 解耦，避免改名时重置内部状态）。 */
  const [conditionDraft, setConditionDraft] = useState<PagePatchConditionDraft>(() => {
    /** 深拷贝后的初始规则。 */
    const cloned = structuredClone(initialRule);
    /** 初始规则匹配条件。 */
    const { condition } = cloned.pagePatch;
    return {
      matchType: condition.matchType,
      pattern: condition.pattern,
      methods: isRequestPagePatchRule(cloned) ? [...(cloned.pagePatch.condition.methods ?? [])] : [],
      ...(isRequestPagePatchRule(cloned) && cloned.pagePatch.condition.bodyMatch !== undefined
        ? { bodyMatch: cloned.pagePatch.condition.bodyMatch }
        : {}),
      ...(condition.scope !== undefined ? { scope: condition.scope } : {}),
    };
  });
  /** 全部页面补丁动作的表单值表（取消勾选或切换聚焦均不清空已填值）。 */
  const [actionValues, setActionValues] = useState<Record<PagePatchActionType, PagePatchAction>>(
    () => createActionValues(getPagePatchActions(initialRule)),
  );
  /** 当前已勾选的动作类型列表，决定派生 `target` 与最终提交动作。 */
  const [selectedActionTypes, setSelectedActionTypes] = useState<PagePatchActionType[]>(() =>
    getPagePatchActions(initialRule).map((action) => action.type),
  );
  /** 当前是否处于文档注入目标态。 */
  const isDocumentTarget =
    selectedActionTypes.length === 1 && selectedActionTypes[0] === RuleActionType.InsertScript;
  /** 派生出的严格 v6 页面补丁规则草稿。 */
  const draft = useMemo<PagePatchRule>(() => {
    if (isDocumentTarget) {
      return {
        id: baseMeta.id,
        name: baseMeta.name,
        enabled: baseMeta.enabled,
        channel: RuleExecutionChannel.PagePatch,
        pagePatch: {
          target: PagePatchTarget.Document,
          condition: {
            matchType: conditionDraft.matchType,
            pattern: conditionDraft.pattern,
            ...(conditionDraft.scope !== undefined ? { scope: conditionDraft.scope } : {}),
          },
          action: actionValues[RuleActionType.InsertScript] as InsertScriptAction,
        },
      };
    }
    return {
      id: baseMeta.id,
      name: baseMeta.name,
      enabled: baseMeta.enabled,
      channel: RuleExecutionChannel.PagePatch,
      pagePatch: {
        target: PagePatchTarget.Request,
        condition: {
          matchType: conditionDraft.matchType,
          pattern: conditionDraft.pattern,
          ...(conditionDraft.methods.length > 0 ? { methods: conditionDraft.methods } : {}),
          ...(conditionDraft.bodyMatch !== undefined ? { bodyMatch: conditionDraft.bodyMatch } : {}),
          ...(conditionDraft.scope !== undefined ? { scope: conditionDraft.scope } : {}),
        },
        actions: selectedActionTypes
          .filter((type) => type !== RuleActionType.InsertScript)
          .map((type) => actionValues[type] as PagePatchRequestAction),
      },
    };
  }, [
    baseMeta.id,
    baseMeta.name,
    baseMeta.enabled,
    conditionDraft,
    selectedActionTypes,
    actionValues,
    isDocumentTarget,
  ]);
  /** 归一化后的 `pagePatch` 配置，供 JSON 预览直接渲染。 */
  const previewPagePatch = useMemo(() => normalizeRuleDraft(draft).pagePatch, [draft]);
  /** 是否选中「全部 URL」；局部状态允许在通配模式下输入 `*` 时继续编辑。 */
  const [allUrlsSelected, setAllUrlsSelected] = useState(() =>
    isAllUrlsRule(initialRule.pagePatch.condition),
  );
  /** 暂存切换为「全部 URL」前的 URL 匹配内容。 */
  const conditionalPattern = useRef<string | null>(null);
  /** 主从面板中当前聚焦的动作类型；`null` 表示尚无动作。 */
  const [focusedActionType, setFocusedActionType] = useState<PagePatchActionType | null>(
    () => getPagePatchActions(initialRule)[0]?.type ?? null,
  );
  /** 嵌入模式（无弹窗底栏）下的内联高级条件折叠状态；已有条件时默认展开。 */
  const [embeddedAdvancedOpen, setEmbeddedAdvancedOpen] = useState(
    () =>
      (isRequestPagePatchRule(initialRule) &&
        initialRule.pagePatch.condition.bodyMatch !== undefined) ||
      initialRule.pagePatch.condition.scope !== undefined,
  );
  /** 当前规则是否支持请求体匹配条件（文档注入不支持）。 */
  const supportsBodyMatch = !isDocumentTarget;

  /**
   * 计算指定动作类型在当前 `pagePatch` JSON 中的精确路径；未勾选时返回 `undefined`。
   * @param type 页面补丁动作类型
   * @returns 精确字段路径或 `undefined`
   */
  const getActionPath = useCallback(
    (type: PagePatchActionType): string | undefined => {
      if (!selectedActionTypes.includes(type)) {
        return undefined;
      }
      if (type === RuleActionType.InsertScript) {
        return isDocumentTarget ? 'pagePatch.action' : undefined;
      }
      /** 该动作在 `pagePatch.actions` 中的下标。 */
      const index = selectedActionTypes
        .filter((item) => item !== RuleActionType.InsertScript)
        .indexOf(type);
      return index >= 0 ? `pagePatch.actions[${index}]` : undefined;
    },
    [isDocumentTarget, selectedActionTypes],
  );

  /**
   * 对条件字段做浅合并更新。
   * @param patch 需要覆盖的条件字段子集
   */
  const patchConditionDraft = useCallback((patch: Partial<PagePatchConditionDraft>): void => {
    setConditionDraft((current) => ({ ...current, ...patch }));
  }, []);

  /**
   * 校验出错时自动展开嵌入态高级面板并聚焦到对应出错动作。
   * @param field 校验错误精确路径
   */
  const revealErrorField = useCallback(
    (field: string): void => {
      if (
        field.startsWith('pagePatch.condition.bodyMatch') ||
        field.startsWith('pagePatch.condition.scope')
      ) {
        setEmbeddedAdvancedOpen(true);
      }
      /** 精确路径对应的动作类型。 */
      const erroredActionType = resolvePagePatchActionErrorType(draft, field);
      if (erroredActionType) {
        setFocusedActionType(erroredActionType);
      }
    },
    [draft],
  );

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
      !(isAllUrlsRule(conditionDraft) && conditionDraft.methods.length === 0) &&
      hasBodylessMethod(conditionDraft.methods)
    ) {
      setConditionDraft((current) => ({ ...current, methods: [HttpMethod.Post] }));
    }
  };

  /**
   * 切换请求方法；方法可选集已由动作收敛。
   * @param method 目标方法
   */
  const toggleMethod = (method: HttpMethodType): void => {
    /** 切换后的方法列表。 */
    const methods = conditionDraft.methods.includes(method)
      ? conditionDraft.methods.filter((item) => item !== method)
      : [...conditionDraft.methods, method];
    setConditionDraft((current) => ({ ...current, methods }));
  };

  /** 清空方法列表，表示匹配全部请求方法（落盘省略 `methods`）。 */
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
    /** 当前缓存的请求改写动作草稿。 */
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
   * 切换动作勾选态；切到文档注入时保留内存中的 `methods` / `bodyMatch` 以便切回无损恢复。
   * @param type 动作类型
   */
  const toggleAction = (type: PagePatchActionType): void => {
    if (selectedActionTypes.includes(type)) {
      setSelectedActionTypes(selectedActionTypes.filter((item) => item !== type));
      return;
    }
    setFocusedActionType(type);
    if (type === RuleActionType.InsertScript) {
      setSelectedActionTypes([type]);
      return;
    }
    /** 去除文档注入动作后的兼容请求级动作列表。 */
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
      !(isAllUrlsRule(conditionDraft) && conditionDraft.methods.length === 0) &&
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
    previewPagePatch,
    isDocumentTarget,
    allUrlsSelected,
    focusedActionType,
    embeddedAdvancedOpen,
    supportsBodyMatch,
    getActionPath,
    patchConditionDraft,
    setFocusedActionType,
    setEmbeddedAdvancedOpen,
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
