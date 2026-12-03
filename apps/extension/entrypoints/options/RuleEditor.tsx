import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import { Check, CheckCircle2, ChevronDown, ClipboardPaste, FlaskConical, RefreshCw, Trash2, XCircle } from 'lucide-react';
import type { ReactNode, Ref } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import type { BodyMatcher, RequestBodyModification, Rule, RuleAction, RuleScope, ScopeTarget, SseEvent } from '@req-freedom/shared';
import { isAllUrlsRule, matchUrl } from '@req-freedom/core';
import {
  ALL_URLS_PATTERN,
  BodyMatchType,
  DEFAULT_DYNAMIC_MOCK_FUNCTION_CODE,
  DEFAULT_DYNAMIC_REQUEST_BODY_FUNCTION_CODE,
  DEFAULT_MOCK_BODY_TYPE,
  DEFAULT_MOCK_RESPONSE_DELIVERY,
  DEFAULT_MOCK_RESPONSE_MODE,
  DEFAULT_MOCK_STATUS,
  DEFAULT_NETWORK_THROTTLE_PRESET,
  DEFAULT_PASSTHROUGH_MOCK_FUNCTION_CODE,
  DEFAULT_REQUEST_BODY_SOURCE_MODE,
  HeaderOperation,
  HeaderTarget,
  HttpMethod,
  InsertScriptCodeType,
  InsertScriptTiming,
  kilobitsPerSecondToKilobytesPerSecond,
  kilobytesPerSecondToKilobitsPerSecond,
  MatchType,
  MockBodyType,
  MockResponseDelivery,
  MockResponseMode,
  NETWORK_SPEED_DISPLAY_UNIT,
  NETWORK_THROTTLE_PRESET_SETTINGS,
  NetworkThrottlePreset,
  RequestBodyMode,
  RequestBodySourceMode,
  RuleActionType,
  RuleExecutionChannel,
  RuleScopeType,
  SseEndBehavior,
  SseSendMode,
} from '@req-freedom/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { SseEventFields } from '@/components/sse-event-fields';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { CodeEditor, type CodeEditorLanguage } from '@/components/ui/code-editor';
import { DynamicVariableHint } from '@/components/ui/dynamic-variable-hint';
import { InfoHint } from '@/components/ui/info-hint';
import HeadersEditor from './HeadersEditor';
import KeyValueEditor from './KeyValueEditor';
import MockResponseHeadersEditor from './MockResponseHeadersEditor';
import PageRequestHeadersEditor from './PageRequestHeadersEditor';
import { getLabels } from '@/utils/labels';
import { toDnrCondition } from '@/utils/dnr';
import { matchDnrCondition } from '@/utils/dnr-match';
import { parseSseEventStream } from '@/utils/sse';

/** 供所属分组下拉选择的分组简要信息。 */
export interface GroupOption { id: string; name: string; }

interface RuleEditorProps {
  rule: Rule;
  isNew: boolean;
  groups: GroupOption[];
  groupId: string;
  onSave: (rule: Rule, groupId: string) => void;
  onCancel: () => void;
  /** 嵌入批量手风琴时隐藏对话框标题、滚动容器与底部按钮。 */
  embedded?: boolean;
  /** 是否展示所属分组字段，单条编辑默认展示。 */
  showGroup?: boolean;
  /** 是否展示规则名称字段，单条编辑默认展示。 */
  showName?: boolean;
  /** 嵌入模式下把草稿变化同步给父级。 */
  onDraftChange?: (rule: Rule) => void;
  /** 批量容器统一校验后传入的错误。 */
  externalError?: ValidationError | null;
}

/** DNR 通道可用的动作。 */
const DNR_ACTIONS = [RuleActionType.Block, RuleActionType.Redirect, RuleActionType.InjectParams, RuleActionType.ModifyHeaders] as const;
/** 页面内补丁页签可用的请求/返回处理动作（按请求生命周期顺序排列）。 */
const PAGE_PATCH_ACTIONS = [RuleActionType.ModifyRequest, RuleActionType.MockResponse, RuleActionType.Delay] as const;
/** 不能在一次请求中同时执行的 DNR 路由动作。 */
const EXCLUSIVE_DNR_ACTIONS = [RuleActionType.Block, RuleActionType.Redirect, RuleActionType.InjectParams] as const;
/** 页面内补丁中需单独使用的脚本注入动作。 */
const SCRIPT_ACTIONS = [RuleActionType.InsertScript] as const;
/** 页面内补丁页签的全部动作。 */
const PAGE_ACTIONS = [...PAGE_PATCH_ACTIONS, ...SCRIPT_ACTIONS] as const;
/** 可携带请求体的 HTTP 方法（改请求体动作专用）。 */
const BODY_METHODS = [HttpMethod.Post, HttpMethod.Put, HttpMethod.Patch, HttpMethod.Delete, HttpMethod.Options] as const;
/** 请求体条件下拉里「不启用」选项的哨兵值（不与任何 BodyMatchType 冲突）。 */
const BODY_MATCH_OFF = 'off';

/** 静态 Mock 响应体类型 → CodeEditor 高亮语言；HTML/XML/文本无内置高亮，回退纯文本。 */
const MOCK_BODY_TYPE_EDITOR_LANGUAGE: Record<MockBodyType, CodeEditorLanguage> = {
  [MockBodyType.Json]: 'json',
  [MockBodyType.Text]: 'text',
  [MockBodyType.Html]: 'text',
  [MockBodyType.Xml]: 'text',
  [MockBodyType.JavaScript]: 'javascript',
  [MockBodyType.Css]: 'css',
};

/**
 * 按当前语言构建动作的一句话说明，帮助用户在选择前理解各动作的作用。
 * @param t 当前语言下的翻译函数
 * @returns 各动作类型 → 说明文案的映射
 */
function getActionDescriptions(t: TFunction): Record<RuleActionType, string> {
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
function getActionGroups(t: TFunction): ReadonlyArray<{
  /** 组对应的执行通道。 */
  channel: RuleExecutionChannel;
  /** 组标题。 */
  title: string;
  /** 组作用范围提示。 */
  hint: string;
  /** 组内动作类型。 */
  types: readonly RuleActionType[];
  /** 按组合约束拆分后的选择区。 */
  selectionGroups: ReadonlyArray<{
    /** 选择区标题，用于明确互斥或组合关系。 */
    title: string;
    /** 选择区内的动作类型。 */
    types: readonly RuleActionType[];
    /** 原生选择控件类型：互斥用 radio，可多选用 checkbox。 */
    control: 'radio' | 'checkbox';
  }>;
  /** 组内动作的组合约束说明。 */
  note: string;
}> {
  return [
    {
      channel: RuleExecutionChannel.Dnr,
      title: t('ruleEditor.actionGroup.dnr.title'),
      hint: t('ruleEditor.actionGroup.dnr.hint'),
      types: DNR_ACTIONS,
      selectionGroups: [
        { title: t('ruleEditor.actionGroup.selectionMode.exclusive'), types: EXCLUSIVE_DNR_ACTIONS, control: 'radio' },
        { title: t('ruleEditor.actionGroup.selectionMode.combinable'), types: [RuleActionType.ModifyHeaders], control: 'checkbox' },
      ],
      note: t('ruleEditor.actionGroup.dnr.note'),
    },
    {
      channel: RuleExecutionChannel.PagePatch,
      title: t('ruleEditor.actionGroup.pagePatch.title'),
      hint: t('ruleEditor.actionGroup.pagePatch.hint'),
      types: PAGE_ACTIONS,
      selectionGroups: [
        { title: t('ruleEditor.actionGroup.selectionMode.combinable'), types: PAGE_PATCH_ACTIONS, control: 'checkbox' },
        { title: t('ruleEditor.actionGroup.selectionMode.standalone'), types: SCRIPT_ACTIONS, control: 'radio' },
      ],
      note: t('ruleEditor.actionGroup.pagePatch.note'),
    },
  ];
}

/**
 * 按动作类型解析其工作台页签。
 * @param type 动作类型
 * @returns 动作所属的工作台页签
 */
function getActionGroupId(type: RuleActionType): RuleExecutionChannel {
  return DNR_ACTIONS.includes(type as (typeof DNR_ACTIONS)[number])
    ? RuleExecutionChannel.Dnr
    : RuleExecutionChannel.PagePatch;
}

/** 一次规则命中测试的结果。 */
interface TestResult {
  /** 测试的 URL 是否命中该规则。 */
  matched: boolean;
  /** 命中后各动作的效果预览（未命中时为空）。 */
  effect: string;
}

/**
 * 按规则所在通道判断测试 URL 是否命中。
 *
 * 两条通道的匹配语义并不相同，必须分别求值：DNR 通道由网络层执行编译后的 condition
 * （子串匹配、大小写不敏感、`*` 与 `^` 有特殊含义），页面补丁通道走 `core.matchUrl`
 * （通配模式首尾锚定、大小写敏感）。用单一匹配器预览会对通配规则给出与实际相反的答案。
 * @param rule 规则草稿
 * @param url 待测试的 URL
 * @returns 该通道下是否命中
 */
function matchRuleUrl(rule: Rule, url: string): boolean {
  return rule.channel === RuleExecutionChannel.Dnr
    ? matchDnrCondition(toDnrCondition(rule), { url })
    : matchUrl(url, rule.matchType, rule.pattern);
}

/**
 * 根据 pattern 猜一个默认测试 URL 预填到测试框，并补全协议头。
 *
 * 只有正则匹配才需要剥离元字符（此时 . * 等是语法而非字面量）；
 * 包含 / 相等 / 通配下这些字符是字面量，必须原样保留，否则预填 URL 反而不命中。
 * @param pattern 规则的匹配模式
 * @param matchType 匹配方式
 * @returns 供测试输入框预填的 URL
 */
function guessTestUrl(pattern: string, matchType: MatchType): string {
  /** 处理元字符后的裸串。 */
  let bare = pattern;
  if (matchType === MatchType.Regex) {
    // 正则：去掉转义符与常见元字符，还原成一个可能命中的普通 URL
    bare = pattern.replace(/\\/g, '').replace(/[.^$(|)?+[\]{}]/g, '').replace(/\*/g, '');
  } else if (matchType === MatchType.Wildcard) {
    // 通配：仅 * 是通配符，去掉即可（* 匹配任意长度，空串也命中）
    bare = pattern.replace(/\*/g, '');
  }
  return /^https?:\/\//.test(bare) ? bare : `https://${bare.replace(/^\/+/, '')}`;
}

/**
 * 计算单个动作命中后的效果预览文案（仅用于测试展示，不真正发请求）。
 * @param t 当前语言下的翻译函数
 * @param action 命中的动作
 * @returns 人类可读的效果描述
 */
function describeAction(t: TFunction, action: RuleAction): string {
  /** 各枚举展示名映射。 */
  const labels = getLabels(t);
  switch (action.type) {
    case RuleActionType.Block: return t('ruleEditor.describeAction.block');
    case RuleActionType.Redirect: return t('ruleEditor.describeAction.redirect', { url: action.redirectUrl });
    case RuleActionType.InjectParams: {
      /** 注入参数的键值对预览。 */
      const pairs = Object.entries(action.params).map(([key, value]) => `${key}=${value}`);
      return t('ruleEditor.describeAction.injectParams', { params: pairs.length ? pairs.join('&') : t('ruleEditor.describeAction.empty') });
    }
    case RuleActionType.ModifyHeaders: return t('ruleEditor.describeAction.modifyHeaders', { count: action.headers.length });
    // 基于真实响应时状态码来自服务端，摘要里再展示规则内的状态码会误导
    case RuleActionType.MockResponse: return action.delivery === MockResponseDelivery.Sse
      ? t('ruleEditor.describeAction.mockResponseSse', { count: action.sseEvents?.length ?? 0 })
      : action.passthrough === true
        ? t('ruleEditor.describeAction.mockResponsePassthrough')
        : t('ruleEditor.describeAction.mockResponse', { statusCode: action.statusCode });
    case RuleActionType.Delay: return t('ruleEditor.describeAction.delay', { preset: labels.NETWORK_THROTTLE_PRESET_LABELS[action.throttlePreset] });
    case RuleActionType.ModifyRequest: {
      /** 已配置的有效请求头改写条数。 */
      const headerCount = action.headers?.filter((item) => item.header.trim()).length ?? 0;
      /** 拼接请求头与请求体的分段描述。 */
      const parts: string[] = [];
      if (headerCount > 0) {
        parts.push(t('ruleEditor.describeAction.modifyRequestHeaders', { count: headerCount }));
      }
      if (action.body) {
        parts.push(t('ruleEditor.describeAction.modifyRequestBody', {
          sourceMode: labels.REQUEST_BODY_SOURCE_MODE_LABELS[action.body.sourceMode],
        }));
      }
      return parts.length > 0 ? parts.join(' · ') : t('ruleEditor.describeAction.empty');
    }
    case RuleActionType.InsertScript: return t('ruleEditor.describeAction.insertScript', { codeType: labels.INSERT_SCRIPT_CODE_TYPE_LABELS[action.codeType], timing: labels.INSERT_SCRIPT_TIMING_LABELS[action.timing] });
  }
}

/**
 * 汇总命中后全部动作的效果预览。
 * @param t 当前语言下的翻译函数
 * @param rule 规则草稿
 * @returns 各动作效果的合并描述；无动作时为提示文案
 */
function describeEffect(t: TFunction, rule: Rule): string {
  if (rule.actions.length === 0) return t('ruleEditor.describeEffect.none');
  return rule.actions.map((action) => describeAction(t, action)).join(t('ruleEditor.describeEffect.separator'));
}

interface FieldProps { label: string; children: ReactNode; error?: string; innerRef?: Ref<HTMLDivElement>; }

/**
 * 两栏表单字段。
 * @param props 字段标签、控件、校验错误与滚动锚点 ref
 */
function Field({ label, children, error, innerRef }: FieldProps) {
  // 标签与表单项等高（h-9）且顶对齐：行不再整体垂直居中，标签固定贴合首行控件高度
  // 内容列用 minmax(0,1fr)+min-w-0 兜底：裸 1fr track 的 auto 最小值会被长文本（如长分组名的下拉）撑破，
  // 溢出到相邻列造成重叠；限定最小为 0 后，下拉值由 SelectTrigger 内的 truncate 收敛。
  return <div ref={innerRef} className="grid grid-cols-[80px_minmax(0,1fr)] items-start gap-4"><Label className={`flex h-9 items-center ${error ? 'text-destructive' : 'text-muted-foreground'}`}>{label}</Label><div className="min-w-0">{children}{error && <p className="mt-1 text-xs text-destructive">{error}</p>}</div></div>;
}

/**
 * 判断方法列表是否包含不允许携带请求体的方法（空数组表示全部方法，默认包含 GET / HEAD）。
 * @param methods 规则当前选择的 HTTP 方法
 * @returns 包含无请求体方法时返回 true
 */
function hasBodylessMethod(methods: readonly HttpMethod[]): boolean {
  return methods.length === 0 || methods.includes(HttpMethod.Get) || methods.includes(HttpMethod.Head);
}

/**
 * 判断动作列表中是否存在开启了「改写请求体」的请求改写动作。
 * @param actions 规则动作列表
 * @returns 需要改写请求体时返回 true
 */
function hasModifyRequestBody(actions: readonly RuleAction[]): boolean {
  return actions.some(
    (action) => action.type === RuleActionType.ModifyRequest && action.body !== undefined,
  );
}

/**
 * 创建请求体改写的默认草稿。
 * @returns 预填示例的请求体改写配置
 */
function createDefaultRequestBody(): RequestBodyModification {
  return {
    sourceMode: DEFAULT_REQUEST_BODY_SOURCE_MODE,
    mode: RequestBodyMode.MergeJson,
    content: '{\n  "injectedBy": "req-freedom"\n}',
    functionCode: DEFAULT_DYNAMIC_REQUEST_BODY_FUNCTION_CODE,
  };
}

/**
 * 创建动作默认值。
 * @param type 动作类型
 * @returns 对应的动作草稿
 */
function createAction(type: RuleActionType): RuleAction {
  /** 默认限速档位对应的固定参数。 */
  const defaultPresetSettings = NETWORK_THROTTLE_PRESET_SETTINGS[DEFAULT_NETWORK_THROTTLE_PRESET];
  switch (type) {
    case RuleActionType.Block: return { type };
    case RuleActionType.Redirect: return { type, redirectUrl: 'https://example.com/target' };
    case RuleActionType.InjectParams: return { type, params: { debug: '1' } };
    case RuleActionType.ModifyHeaders: return { type, headers: [{ target: HeaderTarget.Request, operation: HeaderOperation.Set, header: 'X-Req-Freedom', value: '1' }] };
    case RuleActionType.MockResponse: return { type, mode: DEFAULT_MOCK_RESPONSE_MODE, delivery: DEFAULT_MOCK_RESPONSE_DELIVERY, bodyType: DEFAULT_MOCK_BODY_TYPE, statusCode: DEFAULT_MOCK_STATUS, body: '{\n  "code": 0\n}', functionCode: DEFAULT_DYNAMIC_MOCK_FUNCTION_CODE };
    case RuleActionType.Delay: return { type, throttlePreset: DEFAULT_NETWORK_THROTTLE_PRESET, ...defaultPresetSettings };
    case RuleActionType.ModifyRequest: return { type, headers: [{ operation: HeaderOperation.Set, header: 'X-Req-Freedom', value: '1' }] };
    case RuleActionType.InsertScript: return { type, codeType: InsertScriptCodeType.JavaScript, timing: InsertScriptTiming.DocumentEnd, code: "console.log('injected by req-freedom');" };
  }
}

/**
 * 构建全量动作表单值表：以各类动作默认配置打底，并用规则已有动作覆盖。
 * @param actions 规则当前的动作列表
 * @returns 以动作类型为键的完整动作表单值映射
 */
export function createActionValues(actions: readonly RuleAction[]): Record<RuleActionType, RuleAction> {
  /** 全部动作类型的默认表单值表。 */
  const values = Object.fromEntries(
    Object.values(RuleActionType).map((type) => [type, createAction(type)]),
  ) as Record<RuleActionType, RuleAction>;
  for (const action of actions) {
    values[action.type] = structuredClone(action);
  }
  return values;
}

/**
 * 判断字符串是否为带 http/https 协议的绝对 URL。
 *
 * DNR 的 redirect.url 只接受绝对地址，相对路径会导致整批规则被 Chrome 拒绝。
 * @param value 待判断的字符串
 * @returns 是绝对 http(s) URL 时返回 true
 */
function isAbsoluteHttpUrl(value: string): boolean {
  try {
    /** 解析后的 URL 对象，非绝对地址会抛错。 */
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * 校验完全相等匹配的完整 HTTP(S) URL，避免 URL 构造器自动补正缺失斜杠或吞掉空白。
 * @param value 已移除首尾空白的匹配内容
 * @returns 是否具有显式协议、主机和合法 URL 结构
 */
function isExactMatchUrl(value: string): boolean {
  return /^https?:\/\/[^/?#]+(?:[/?#]|$)/i.test(value)
    && !/[\s\\]/.test(value)
    && isAbsoluteHttpUrl(value);
}

/**
 * 判断字符串是否为合法 JSON。
 * @param value 待判断的字符串
 * @returns 能被 JSON.parse 解析时返回 true
 */
function isValidJson(value: string): boolean {
  try {
    JSON.parse(value);
    return true;
  } catch {
    return false;
  }
}

/** 校验错误：定位到具体表单项的锚点 key 与提示文案。 */
export interface ValidationError {
  /** 出错字段的锚点 key，用于标红与滚动定位。'actions' / 'name' / 'pattern' / 'methods' 或 `action:<类型>`。 */
  field: string;
  /** 展示给用户的错误说明。 */
  message: string;
}

/**
 * 生成动作卡片的错误锚点 key。
 * @param type 动作类型
 * @returns 与 ActionEditor 注册 ref 一致的 key
 */
function actionFieldKey(type: RuleActionType): string {
  return `action:${type}`;
}

/**
 * 仅校验 URL 匹配内容，避免其他未填写字段遮挡输入期间的提示。
 * @param t 当前语言下的翻译函数
 * @param rule 当前规则草稿
 * @returns 匹配内容的同步错误，没有错误时为 null
 */
function getPatternIssue(t: TFunction, rule: Rule): string | null {
  /** 与保存时保持一致的匹配内容。 */
  const pattern = rule.pattern.trim();
  if (!pattern) return t('ruleEditor.validation.patternRequired');
  if (rule.matchType === MatchType.Equals && !isExactMatchUrl(pattern)) return t('ruleEditor.validation.patternUrlAbsolute');
  if (rule.matchType === MatchType.Regex) {
    try { new RegExp(pattern); } catch { return t('ruleEditor.validation.patternRegexInvalid'); }
  }
  return null;
}

/**
 * 校验规则草稿。
 * @param t 当前语言下的翻译函数
 * @param rule 待保存的规则
 * @returns 首个校验错误（含定位字段），合法时为 null
 */
export function validateRule(t: TFunction, rule: Rule): ValidationError | null {
  if (rule.actions.length === 0) return { field: 'actions', message: t('ruleEditor.validation.actionsRequired') };
  if (!rule.name.trim()) return { field: 'name', message: t('ruleEditor.validation.nameRequired') };
  /** 输入提示与最终提交共用的匹配内容校验。 */
  const patternIssue = getPatternIssue(t, rule);
  if (patternIssue) return { field: 'pattern', message: patternIssue };
  if (!(isAllUrlsRule(rule) && rule.methods.length === 0) && hasBodylessMethod(rule.methods) && hasModifyRequestBody(rule.actions)) return { field: 'methods', message: t('ruleEditor.validation.bodyMethodsRequired') };
  if (rule.bodyMatch !== undefined) {
    if (!rule.bodyMatch.value.trim()) return { field: 'bodyMatch', message: t('ruleEditor.validation.bodyMatchValueRequired') };
    if (rule.bodyMatch.type === BodyMatchType.Regex) { try { new RegExp(rule.bodyMatch.value); } catch { return { field: 'bodyMatch', message: t('ruleEditor.validation.bodyMatchRegexInvalid') }; } }
  }
  // 作用域限定了范围（非全部标签页）时，必须至少选中一个目标对象，否则规则永远命不中
  if (rule.scope !== undefined && rule.scope.type !== RuleScopeType.AllTabs && rule.scope.targets.length === 0) {
    /** 作用域名词（不带「指定」前缀），用于拼接成「请至少选择一个 X」。 */
    const scopeNounKey =
      rule.scope.type === RuleScopeType.Tab ? 'ruleEditor.validation.scopeNoun.tab'
      : rule.scope.type === RuleScopeType.Window ? 'ruleEditor.validation.scopeNoun.window'
      : 'ruleEditor.validation.scopeNoun.tabGroup';
    return { field: 'scope', message: t('ruleEditor.validation.scopeTargetRequired', { scopeNoun: t(scopeNounKey) }) };
  }
  /** 当前选择的 DNR 路由动作数量。 */
  const exclusiveDnrCount = rule.actions.filter((action) => EXCLUSIVE_DNR_ACTIONS.includes(action.type as (typeof EXCLUSIVE_DNR_ACTIONS)[number])).length;
  if (exclusiveDnrCount > 1) return { field: 'actions', message: t('ruleEditor.validation.exclusiveDnrActions') };
  for (const action of rule.actions) {
    if (action.type === RuleActionType.Redirect) {
      if (!action.redirectUrl.trim()) return { field: actionFieldKey(action.type), message: t('ruleEditor.validation.redirectUrlRequired') };
      // 正则匹配可用 \1 等捕获组动态拼装目标，无法静态判定为合法 URL，此处放行
      if (rule.matchType !== MatchType.Regex && !isAbsoluteHttpUrl(action.redirectUrl)) return { field: actionFieldKey(action.type), message: t('ruleEditor.validation.redirectUrlAbsolute') };
    }
    if (action.type === RuleActionType.InsertScript && !action.code.trim()) return { field: actionFieldKey(action.type), message: t('ruleEditor.validation.insertScriptCodeRequired') };
    if (action.type === RuleActionType.MockResponse) {
      if (action.statusCode < 100 || action.statusCode > 599) return { field: actionFieldKey(action.type), message: t('ruleEditor.validation.mockStatusCodeRange') };
      if (action.delivery === MockResponseDelivery.Sse && (!action.sseEvents || action.sseEvents.length === 0)) return { field: actionFieldKey(action.type), message: t('ruleEditor.validation.sseEventsRequired') };
      // 扩展页禁用 eval，无法在保存时静态执行/编译校验动态函数；以完整命名函数模板降低写错概率，运行期错误由运行时兜底
      if (action.mode === MockResponseMode.Dynamic && !action.functionCode?.trim()) return { field: actionFieldKey(action.type), message: t('ruleEditor.validation.dynamicMockFunctionRequired') };
    }
    if (action.type === RuleActionType.ModifyRequest) {
      /** 请求改写中的请求头列表。 */
      const headers = action.headers ?? [];
      if (headers.some((item) => !item.header.trim())) return { field: actionFieldKey(action.type), message: t('ruleEditor.validation.requestHeaderNameRequired') };
      if (headers.length === 0 && action.body === undefined) return { field: actionFieldKey(action.type), message: t('ruleEditor.validation.modifyRequestEmpty') };
      if (action.body) {
        if (action.body.sourceMode === RequestBodySourceMode.Static && !action.body.content.trim()) return { field: actionFieldKey(action.type), message: t('ruleEditor.validation.requestBodyContentRequired') };
        if (action.body.sourceMode === RequestBodySourceMode.Dynamic && !action.body.functionCode?.trim()) return { field: actionFieldKey(action.type), message: t('ruleEditor.validation.requestBodyFunctionRequired') };
      }
    }
  }
  return null;
}

/**
 * 询问浏览器是否支持待保存的网络层正则。
 * @param t 当前语言下的翻译函数
 * @param rule 已归一化的规则草稿
 * @returns 浏览器明确拒绝时的错误；支持、不适用或 API 不可用时为 null
 */
async function getDnrRegexIssue(t: TFunction, rule: Rule): Promise<string | null> {
  if (rule.channel !== RuleExecutionChannel.Dnr || rule.matchType !== MatchType.Regex || !rule.pattern) return null;
  try {
    /** 与规则注册保持一致的浏览器校验结果。 */
    const result = await browser.declarativeNetRequest.isRegexSupported({
      regex: rule.pattern,
      isCaseSensitive: false,
      requireCapturing: rule.actions.some((action) => action.type === RuleActionType.Redirect && /\\[1-9]/.test(action.redirectUrl)),
    });
    return result.isSupported ? null : t(result.reason === 'memoryLimitExceeded'
      ? 'ruleEditor.dnrRegex.memoryLimitExceeded'
      : 'ruleEditor.dnrRegex.syntaxError');
  } catch {
    // 浏览器缺少 API 或查询失败不等于拒绝该正则，沿用实际注册时的错误反馈。
    return null;
  }
}

/**
 * 输入期间与最终提交共用的匹配内容校验，包含网络层正则兼容性检查。
 * @param t 当前语言下的翻译函数
 * @param rule 当前规则草稿，匹配内容会按保存规则 trim
 * @returns 匹配内容的错误，不校验名称和动作等其他字段
 */
export async function validateRulePattern(t: TFunction, rule: Rule): Promise<ValidationError | null> {
  /** 本次匹配内容的同步或浏览器校验结果。 */
  const issue = getPatternIssue(t, rule) ?? await getDnrRegexIssue(t, { ...rule, pattern: rule.pattern.trim() });
  return issue ? { field: 'pattern', message: issue } : null;
}

/**
 * 单条与批量提交共用的最终校验，直接检查本次草稿，不复用输入期间的异步提示。
 * @param t 当前语言下的翻译函数
 * @param rule 已归一化的待保存规则
 * @returns 首个同步或浏览器校验错误
 */
export async function validateRuleForSave(t: TFunction, rule: Rule): Promise<ValidationError | null> {
  /** 基础表单校验结果。 */
  const validation = validateRule(t, rule);
  if (validation) return validation;
  return validateRulePattern(t, rule);
}

/**
 * 清理键值表中的名称，保留值的原始空白。
 * @param values 参数或响应头键值表
 * @returns 去掉空名称和名称首尾空白的副本
 */
function normalizeRecordNames(values: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(values)
    .filter(([name]) => name.trim())
    .map(([name, value]) => [name.trim(), value]));
}

/**
 * 清理动作中的地址和名称字段，保留请求和响应的原始数据。
 * @param action 待保存的动作
 * @returns 归一化动作
 */
function normalizeActionDraft(action: RuleAction): RuleAction {
  switch (action.type) {
    case RuleActionType.Redirect:
      return { ...action, redirectUrl: action.redirectUrl.trim() };
    case RuleActionType.InjectParams:
      return { ...action, params: normalizeRecordNames(action.params) };
    case RuleActionType.ModifyHeaders:
      return { ...action, headers: action.headers.map((header) => ({ ...header, header: header.header.trim() })) };
    case RuleActionType.MockResponse: {
      if (!action.responseHeaders) return action;
      /** 清理空名称与首尾空白后的响应头表。 */
      const normalizedHeaders = normalizeRecordNames(action.responseHeaders);
      if (Object.keys(normalizedHeaders).length > 0) {
        return { ...action, responseHeaders: normalizedHeaders };
      }
      /** 省略空响应头映射后的动作副本。 */
      const { responseHeaders: _unused, ...rest } = action;
      return rest;
    }
    case RuleActionType.ModifyRequest: {
      /** 清理请求头名称首尾空白后的列表。 */
      const headers = action.headers?.map((header) => ({ ...header, header: header.header.trim() }));
      return {
        type: action.type,
        ...(headers && headers.length > 0 ? { headers } : {}),
        ...(action.body ? { body: action.body } : {}),
      };
    }
    default:
      return action;
  }
}

/**
 * 保存前清理名称与地址的首尾空白，并剥离不适用于当前动作组合的隐藏条件。
 * @param rule 待归一化规则
 * @returns 可安全校验和落库的规则副本
 */
export function normalizeRuleDraft(rule: Rule): Rule {
  /** 待归一化的规则副本。 */
  const normalized = {
    ...rule,
    name: rule.name.trim(),
    pattern: rule.pattern.trim(),
    actions: rule.actions.map(normalizeActionDraft),
    ...(rule.bodyMatch?.type === BodyMatchType.GraphQlOperation
      ? { bodyMatch: { ...rule.bodyMatch, value: rule.bodyMatch.value.trim() } }
      : {}),
  };
  /** 当前动作组合是否支持请求体匹配。 */
  const supportsBodyMatch =
    rule.channel === RuleExecutionChannel.PagePatch &&
    !rule.actions.some((action) => action.type === RuleActionType.InsertScript);
  if (!supportsBodyMatch) {
    delete normalized.bodyMatch;
  }
  if (normalized.scope?.type === RuleScopeType.AllTabs) {
    delete normalized.scope;
  }
  return normalized;
}

/** 匹配内容输入的校验去抖时长（毫秒），避免连续输入时频繁报错。 */
const PATTERN_VALIDATION_DEBOUNCE_MS = 400;

/**
 * 输入停顿后检查匹配内容，失焦时立即检查；过期的异步结果不会覆盖当前输入。
 * @param t 当前语言下的翻译函数
 * @param draft 当前规则草稿
 * @returns 当前错误、输入变更通知和失焦时的立即校验入口
 */
function usePatternValidation(t: TFunction, draft: Rule) {
  /** 初始空字段不报错，用户输入或离开字段后才开始校验。 */
  const [touched, setTouched] = useState(() => draft.pattern.trim().length > 0);
  /** 最近一次校验的输入标识及结果。 */
  const [result, setResult] = useState<{ key: string; issue: string | null } | null>(null);
  /** 失焦时需要立即检查的输入标识。 */
  const [immediateKey, setImmediateKey] = useState<string | null>(null);
  /** 重定向目标引用捕获组时，需要同步重新检查浏览器的捕获支持。 */
  const requireCapturing = draft.actions.some((action) => action.type === RuleActionType.Redirect && /\\[1-9]/.test(action.redirectUrl));
  /** 影响匹配内容校验的字段标识，避免动作正文等无关变化重复触发检查。 */
  const key = JSON.stringify([draft.pattern.trim(), draft.matchType, draft.channel, requireCapturing]);
  useEffect(() => {
    if (!touched) return;
    /** 输入变化或组件卸载后，丢弃未完成的校验。 */
    let cancelled = false;
    /** 对当前输入执行校验，并且只接收仍有效的结果。 */
    const check = (): void => {
      void validateRulePattern(t, draft).then((validation) => {
        if (!cancelled) setResult({ key, issue: validation?.message ?? null });
      });
    };
    /** 输入期间的去抖任务；失焦时直接运行校验。 */
    const timer = immediateKey === key ? undefined : setTimeout(check, PATTERN_VALIDATION_DEBOUNCE_MS);
    if (immediateKey === key) check();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [key, touched, immediateKey, t]);
  /** 输入后清除失焦标记，让新输入继续使用去抖校验。 */
  const onChange = (): void => {
    setTouched(true);
    setImmediateKey(null);
  };
  /** 离开字段时立即检查当前输入，不等待去抖计时结束。 */
  const onBlur = (): void => {
    setTouched(true);
    setImmediateKey(key);
  };
  return { issue: result?.key === key ? result.issue : null, onChange, onBlur };
}

/**
 * 规则编辑器：先选「执行动作」明确要做什么，再配「命中条件」明确对谁生效。
 * 执行通道由动作类型自动推导，方法可选集随动作收敛，用户无需感知底层通道。
 * @param props 编辑器参数
 */
export default function RuleEditor({
  rule,
  isNew,
  groups,
  groupId,
  onSave,
  onCancel,
  embedded = false,
  showGroup = true,
  showName = true,
  onDraftChange,
  externalError,
}: RuleEditorProps) {
  const { t } = useTranslation();
  /** 各枚举展示名映射。 */
  const labels = getLabels(t);
  /** 除动作列表外的规则基础字段草稿。 */
  const [baseDraft, setBaseDraft] = useState<Omit<Rule, 'actions'>>(() => {
    /** 深拷贝后的初始规则，剥离 actions 后由范式化状态单独管理。 */
    const initial: Partial<Rule> = structuredClone(rule);
    delete initial.actions;
    return initial as Omit<Rule, 'actions'>;
  });
  /** 全部动作的表单值表（单一数据源）：切页签、切换互斥项或取消勾选均不清空已填值。 */
  const [actionValues, setActionValues] = useState<Record<RuleActionType, RuleAction>>(() => createActionValues(rule.actions));
  /** 当前已勾选的动作类型列表，决定实时联动与最终保存提交包含哪些动作。 */
  const [selectedActionTypes, setSelectedActionTypes] = useState<RuleActionType[]>(() => rule.actions.map((action) => action.type));
  /** 按勾选集合过滤 actionValues 派生的生效规则草稿，供实时联动、批量同步与提交校验共用。 */
  const draft = useMemo<Rule>(() => ({
    ...baseDraft,
    actions: selectedActionTypes.map((type) => actionValues[type]),
  }), [baseDraft, selectedActionTypes, actionValues]);
  /** 是否选中「全部 URL」；局部状态允许在通配模式下输入 * 时继续编辑。 */
  const [allUrlsSelected, setAllUrlsSelected] = useState(() => isAllUrlsRule(rule));
  /** 暂存切换前的 URL 匹配内容，方法和高级条件始终使用当前草稿。 */
  const conditionalPattern = useRef<string | null>(null);
  /** 保存目标分组。 */
  const [targetGroupId, setTargetGroupId] = useState(groupId);
  /** 正在校验保存请求，防止重复提交。 */
  const [saving, setSaving] = useState(false);
  /** 同步提交锁，避免 React 状态更新前发生重复点击。 */
  const savePending = useRef(false);
  /** 最新表单快照；关闭编辑器后置空，使未完成的校验不能触发保存。 */
  const latestForm = useRef<{ draft: Rule; targetGroupId: string } | null>(null);
  latestForm.current = { draft, targetGroupId };
  useEffect(() => {
    latestForm.current = { draft, targetGroupId };
    return () => { latestForm.current = null; };
  }, []);
  /** 表单校验错误（含定位字段）。 */
  const [error, setError] = useState<ValidationError | null>(null);
  /** 主从面板中当前聚焦、正在配置的动作类型；null 表示尚无动作。 */
  const [focusedActionType, setFocusedActionType] = useState<RuleActionType | null>(() => draft.actions[0]?.type ?? null);
  /** 左栏当前展示的动作页签（网络层 / 页面内补丁）。 */
  const [channelTab, setChannelTab] = useState<RuleExecutionChannel>(() => draft.channel);
  /** 高级条件面板（请求体匹配 / 作用域）是否展开；已配置任一条件时默认展开。 */
  const [advancedOpen, setAdvancedOpen] = useState(() => draft.bodyMatch !== undefined || draft.scope !== undefined);
  /** 匹配内容在输入、失焦时的即时校验状态。 */
  const patternValidation = usePatternValidation(t, draft);
  /** 合并提交校验与当前输入提示，统一显示在匹配内容字段下方。 */
  const patternError = error?.field === 'pattern' ? error.message : patternValidation.issue ?? undefined;
  // 草稿或目标分组一经改动即清除上次校验错误，避免用户修好后仍残留旧提示
  useEffect(() => { setError(null); }, [draft, targetGroupId]);
  // 批量编辑父级持有完整草稿，折叠卸载后再次展开仍能恢复用户修改。
  useEffect(() => {
    onDraftChange?.(draft);
  }, [draft]);
  // 批量提交校验失败后，把父级错误同步到当前展开项。
  useEffect(() => {
    if (externalError) {
      setError(externalError);
      if (externalError.field === 'bodyMatch' || externalError.field === 'scope') {
        setAdvancedOpen(true);
      }
      if (externalError.field.startsWith('action:')) {
        /** 出错动作类型。 */
        const erroredType = externalError.field.slice('action:'.length) as RuleActionType;
        setFocusedActionType(erroredType);
        setChannelTab(getActionGroupId(erroredType));
      }
    }
  }, [externalError]);
  /** 各校验字段的滚动锚点：key 与 validateRule 返回的 field 对齐。 */
  const fieldRefs = useRef<Record<string, HTMLElement | null>>({});
  /**
   * 生成注册某个字段锚点的 ref 回调。
   * @param key 字段锚点 key
   * @returns 写入 fieldRefs 的 ref 回调
   */
  const registerField = (key: string) => (element: HTMLElement | null): void => { fieldRefs.current[key] = element; };
  /**
   * 更新单个动作的表单值（写入单一数据源，不直接改变勾选态）。
   *
   * 在已勾选「请求改写」并新启用「改写请求体」时，若当前方法含 GET / HEAD 且非全部 URL，
   * 自动把方法收敛为 POST，与旧版勾选改请求体的操作体验保持一致。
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
    const methods = baseDraft.methods.includes(method) ? baseDraft.methods.filter((item) => item !== method) : [...baseDraft.methods, method];
    setBaseDraft({ ...baseDraft, methods });
  };
  // 请求体条件仅页面补丁通道能读到请求体；按页面 URL 命中的脚本注入也没有可匹配的请求体
  /** 当前规则是否支持请求体匹配条件。 */
  const supportsBodyMatch = baseDraft.channel === RuleExecutionChannel.PagePatch && !selectedActionTypes.includes(RuleActionType.InsertScript);
  /**
   * 更新请求体匹配条件；传 undefined 表示关闭条件。
   * @param bodyMatch 新的请求体匹配条件
   */
  const setBodyMatch = (bodyMatch: BodyMatcher | undefined): void => setBaseDraft({ ...baseDraft, bodyMatch });
  /**
   * 更新作用域条件；传 undefined 表示不限制（全部标签页）。
   * @param scope 新的作用域条件
   */
  const setScope = (scope: RuleScope | undefined): void => setBaseDraft({ ...baseDraft, scope });
  /**
   * 切换 URL 匹配选项，保留当前请求方法、请求体及作用域条件。
   * @param value 全部 URL 选项或具体 URL 匹配算法
   */
  const changeMatchType = (value: MatchType | typeof ALL_URLS_PATTERN): void => {
    patternValidation.onChange();
    if (value === ALL_URLS_PATTERN) {
      if (allUrlsSelected) return;
      setAllUrlsSelected(true);
      conditionalPattern.current = baseDraft.pattern;
      setBaseDraft({ ...baseDraft, matchType: MatchType.Wildcard, pattern: ALL_URLS_PATTERN });
      return;
    }
    setAllUrlsSelected(false);
    /** 当前已勾选的请求改写动作是否开启了请求体改写。 */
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
    const channel = getActionGroupId(type);
    /** 当前动作是否已勾选。 */
    const active = selectedActionTypes.includes(type);
    if (active) {
      setSelectedActionTypes(selectedActionTypes.filter((item) => item !== type));
      return;
    }
    // 新增动作后聚焦到它、并把左栏 tab 切到其所属通道，主从面板右侧立即展示其配置
    setFocusedActionType(type);
    setChannelTab(channel);
    if (type === RuleActionType.InsertScript) {
      setBaseDraft({ ...baseDraft, channel: RuleExecutionChannel.PagePatch, methods: [HttpMethod.Get] });
      setSelectedActionTypes([type]);
      return;
    }
    /** 去除不能与按请求匹配动作共存的脚本注入动作。 */
    const compatibleTypes = selectedActionTypes.filter((item) => item !== RuleActionType.InsertScript);
    /** 目标请求改写草稿是否开启了请求体改写；仅改请求头时不限制 GET / HEAD。 */
    const targetAction = actionValues[type];
    const enablesRequestBody =
      targetAction.type === RuleActionType.ModifyRequest && targetAction.body !== undefined;
    /** 勾选含请求体的请求改写时排除无请求体的方法；全部 URL 模式允许不限方法并由运行时跳过 GET / HEAD。 */
    const methods = !(isAllUrlsRule(draft) && baseDraft.methods.length === 0) && enablesRequestBody && hasBodylessMethod(baseDraft.methods)
      ? [HttpMethod.Post]
      : baseDraft.methods;
    if (channel !== baseDraft.channel) {
      setBaseDraft({ ...baseDraft, channel, methods });
      setSelectedActionTypes([type]);
      return;
    }
    /** 新的勾选动作类型集合。 */
    const nextTypes = EXCLUSIVE_DNR_ACTIONS.includes(type as (typeof EXCLUSIVE_DNR_ACTIONS)[number])
      ? [...compatibleTypes.filter((item) => !EXCLUSIVE_DNR_ACTIONS.includes(item as (typeof EXCLUSIVE_DNR_ACTIONS)[number])), type]
      : [...compatibleTypes, type];
    setBaseDraft({ ...baseDraft, methods });
    setSelectedActionTypes(nextTypes);
  };
  /**
   * 取消已勾选的动作（仅移除勾选态，保留表单值）。
   * @param type 要取消的动作类型
   */
  const removeAction = (type: RuleActionType): void => {
    setSelectedActionTypes((current) => current.filter((item) => item !== type));
  };
  /**
   * 执行保存。
   */
  const handleSave = async (): Promise<void> => {
    if (savePending.current) return;
    savePending.current = true;
    setSaving(true);
    try {
      /** 剥离不适用隐藏条件后的规则草稿。 */
      const normalized = normalizeRuleDraft(draft);
      /** 校验结果。 */
      const validation = await validateRuleForSave(t, normalized);
      if (latestForm.current?.draft !== draft || latestForm.current.targetGroupId !== targetGroupId) return;
      if (validation) {
        setError(validation);
        // 出错项在高级面板内（请求体匹配 / 作用域）时先展开面板，否则字段未挂载滚不到、也看不见标红
        if (validation.field === 'bodyMatch' || validation.field === 'scope') {
          setAdvancedOpen(true);
        }
        // 出错项是某个动作时，先聚焦它、并把左栏 tab 切到其通道——右侧仅挂载当前 tab 的聚焦动作，不切过去就滚不到
        if (validation.field.startsWith('action:')) {
          /** 出错动作的类型。 */
          const erroredType = validation.field.slice('action:'.length) as RuleActionType;
          setFocusedActionType(erroredType);
          setChannelTab(getActionGroupId(erroredType));
        }
        // 等标红渲染后再滚动定位到出错项，居中显示便于用户立即看到
        requestAnimationFrame(() => fieldRefs.current[validation.field]?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
        return;
      }
      onSave(normalized, targetGroupId);
    } finally {
      savePending.current = false;
      setSaving(false);
    }
  };

  /** 高级面板内已配置的条件摘要，折叠时显示，便于发现隐藏其中的条件。 */
  const advancedSummary = [
    ...(supportsBodyMatch && draft.bodyMatch ? [t('ruleEditor.bodyMatchLabel')] : []),
    ...(draft.scope ? [labels.RULE_SCOPE_TYPE_LABELS[draft.scope.type]] : []),
  ].join(' · ');
  return <div className={embedded ? 'min-w-0' : 'flex min-h-0 flex-1 flex-col overflow-hidden'}>
    {!embedded && <DialogHeader className="shrink-0"><DialogTitle>{isNew ? t('ruleEditor.titleNew') : t('ruleEditor.titleEdit')}</DialogTitle></DialogHeader>}
    <div className={embedded ? 'space-y-6 px-4 py-4' : 'min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-5 [scrollbar-gutter:stable]'}>

      {/* 基本信息：所属分组与规则名称同行排列 */}
      {(showGroup || showName) && (
        <div className={`grid gap-4 ${showGroup && showName ? 'grid-cols-2' : 'grid-cols-1'}`}>
          {showGroup && <Field label={t('ruleEditor.group')}><Select value={targetGroupId} onValueChange={setTargetGroupId}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{groups.map((group) => <SelectItem key={group.id} value={group.id}>{group.name}</SelectItem>)}</SelectContent></Select></Field>}
          {showName && <Field label={t('ruleEditor.name')} error={error?.field === 'name' ? error.message : undefined} innerRef={registerField('name')}><Input aria-invalid={error?.field === 'name'} value={baseDraft.name} onChange={(event) => setBaseDraft({ ...baseDraft, name: event.target.value })} /></Field>}
        </div>
      )}

      {/* 第一步：这条规则要做什么（动作工作台自带通道标签页，无需额外标题） */}
      <section className="space-y-4">
        <div ref={registerField('actions')}>
          <ActionWorkbench
            selectedTypes={selectedActionTypes}
            actionValues={actionValues}
            focusedType={focusedActionType}
            channelTab={channelTab}
            onChannelTab={setChannelTab}
            onToggle={toggleAction}
            onFocus={setFocusedActionType}
            onChange={setAction}
            onRemove={removeAction}
            errorField={error?.field}
            errorMessage={error?.message}
            registerField={registerField}
          />
          {error?.field === 'actions' && <p className="mt-2 text-xs text-destructive">{error.message}</p>}
        </div>
      </section>

      {/* 第二步：对哪些请求生效 */}
      <section className="space-y-4">
        <Field label={t('ruleEditor.matchType')}>
          <Select value={allUrlsSelected ? ALL_URLS_PATTERN : baseDraft.matchType} onValueChange={(value) => changeMatchType(value as MatchType | typeof ALL_URLS_PATTERN)}>
            <SelectTrigger className="w-[180px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_URLS_PATTERN}>{t('ruleEditor.matchMode.allUrls')}</SelectItem>
              {Object.values(MatchType).map((type) => <SelectItem key={type} value={type}>{labels.MATCH_TYPE_LABELS[type]}</SelectItem>)}
            </SelectContent>
          </Select>
        </Field>
        {allUrlsSelected
          ? <p className="text-sm text-muted-foreground">{t('ruleEditor.matchMode.allUrlsHint')}</p>
          : <>
            <Field label={t('ruleEditor.pattern')} error={patternError} innerRef={registerField('pattern')}>
              <div className="flex items-center gap-2">
                <Input className="flex-1" aria-invalid={Boolean(patternError)} value={baseDraft.pattern} onChange={(event) => { patternValidation.onChange(); setBaseDraft({ ...baseDraft, pattern: event.target.value }); }} onBlur={patternValidation.onBlur} />
                <MatchTester draft={draft} />
              </div>
            </Field>
        </>}
        <Field label={t('ruleEditor.methods')} error={error?.field === 'methods' ? error.message : undefined} innerRef={registerField('methods')}><MethodPicker draft={draft} onToggle={toggleMethod} onSelectAll={() => setBaseDraft({ ...baseDraft, methods: [] })} /></Field>

        {/* 高级（选填）：请求体匹配 / 作用域，默认折叠，收纳不常用的收敛条件 */}
        <div className="rounded-lg border border-border">
          <button type="button" onClick={() => setAdvancedOpen((open) => !open)} className="flex w-full items-center gap-2 px-3 py-2.5 text-left" aria-expanded={advancedOpen}>
            <ChevronDown className={`size-4 shrink-0 text-muted-foreground transition-transform ${advancedOpen ? '' : '-rotate-90'}`} />
            <span className="text-sm font-medium">{t('ruleEditor.advanced')}</span>
            <span className="text-xs text-muted-foreground">{t('ruleEditor.optional')}</span>
            {/* 折叠时展示已配置条件摘要，避免隐藏在里面的条件被忽略 */}
            {!advancedOpen && advancedSummary && <span className="ml-auto truncate text-xs text-primary">{advancedSummary}</span>}
          </button>
          {advancedOpen && (
            <div className="space-y-4 border-t border-border px-3 py-4">
              {supportsBodyMatch && (
                <Field label={t('ruleEditor.bodyMatchLabel')} error={error?.field === 'bodyMatch' ? error.message : undefined} innerRef={registerField('bodyMatch')}>
                  <BodyMatchEditor value={draft.bodyMatch} invalid={error?.field === 'bodyMatch'} onChange={setBodyMatch} />
                </Field>
              )}
              <Field label={t('ruleEditor.scope')} error={error?.field === 'scope' ? error.message : undefined} innerRef={registerField('scope')}>
                <ScopeEditor value={draft.scope} invalid={error?.field === 'scope'} onChange={setScope} />
              </Field>
            </div>
          )}
        </div>
      </section>
    </div>
    {!embedded && <DialogFooter className="shrink-0"><Button variant="outline" onClick={onCancel}>{t('ruleEditor.cancel')}</Button><Button disabled={saving} onClick={() => void handleSave()}>{t(saving ? 'ruleEditor.validating' : 'ruleEditor.save')}</Button></DialogFooter>}
  </div>;
}

interface MatchTesterProps {
  /** 当前规则草稿，用于命中判断与效果预览。 */
  draft: Rule;
}

/**
 * 命中测试：匹配内容右侧的「测试」按钮，点开后弹出气泡，气泡内输入测试路径并执行命中判断。
 * @param props 命中测试参数
 */
function MatchTester({ draft }: MatchTesterProps) {
  const { t } = useTranslation();
  /** 气泡是否展开。 */
  const [open, setOpen] = useState(false);
  /** 测试输入的 URL（首次按当前匹配模式预填）。 */
  const [testUrl, setTestUrl] = useState(() => guessTestUrl(draft.pattern, draft.matchType));
  /** 最近一次测试结果；null 表示尚未测试。 */
  const [result, setResult] = useState<TestResult | null>(null);
  /** 测试区根节点，用于点击外部时收起气泡。 */
  const rootRef = useRef<HTMLDivElement>(null);

  // 气泡展开时，点击气泡外部或按 Esc 收起
  useEffect(() => {
    if (!open) return;
    /** 点击测试区外部则收起气泡。 */
    const onPointerDown = (event: PointerEvent): void => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    /**
     * 按 Esc 收起气泡。
     *
     * 捕获阶段拦截并 stopPropagation，避免内嵌在 Radix Dialog 中时按 Esc 连同整个规则编辑器一起关闭。
     */
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open]);

  /** 用当前草稿对测试 URL 做命中判断并生成效果预览。 */
  const handleTest = (): void => {
    /** 测试 URL 是否命中草稿的匹配条件（按草稿所在通道的语义判定）。 */
    const matched = matchRuleUrl(draft, testUrl);
    setResult({ matched, effect: matched ? describeEffect(t, draft) : '' });
  };

  /** 当前判定采用的通道名称，复用工作台页签标题，避免为此单独引入文案。 */
  const channelTitle = getActionGroups(t).find((group) => group.channel === draft.channel)?.title ?? '';

  return <div ref={rootRef} className="relative shrink-0">
    <Button type="button" variant="outline" size="icon" aria-label={t('ruleEditor.matchTester.trigger')} title={t('ruleEditor.matchTester.trigger')} onClick={() => setOpen((value) => !value)}>
      <FlaskConical className="size-4" />
    </Button>
    {open && (
      <div className="absolute right-0 top-full z-50 mt-2 w-80 rounded-lg border border-border bg-popover p-3 text-popover-foreground shadow-md">
        {/* 标明判定采用的通道语义：同一模式在两条通道下的命中范围并不相同 */}
        <div className="mb-2 flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>{t('ruleEditor.matchTester.trigger')}</span>
          <span className="rounded bg-muted px-1.5 py-0.5 font-medium">{channelTitle}</span>
        </div>
        <div className="flex items-center gap-2">
          <Input
            autoFocus
            className="h-8 flex-1 font-mono text-xs"
            placeholder={t('ruleEditor.matchTester.placeholder')}
            value={testUrl}
            onChange={(event) => setTestUrl(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter') handleTest(); }}
          />
          <Button type="button" size="sm" className="shrink-0" onClick={handleTest}>{t('ruleEditor.matchTester.test')}</Button>
        </div>
        {result && (
          <div className={`mt-2 flex items-start gap-1.5 text-xs leading-relaxed ${result.matched ? 'text-success' : 'text-muted-foreground'}`}>
            {result.matched ? <CheckCircle2 className="mt-0.5 size-3.5 shrink-0" /> : <XCircle className="mt-0.5 size-3.5 shrink-0" />}
            <span className="min-w-0 break-all">
              {result.matched
                ? <><strong className="font-medium text-foreground">{t('ruleEditor.matchTester.matched')}</strong>{t('ruleEditor.matchTester.matchedEffect', { effect: result.effect })}</>
                : t('ruleEditor.matchTester.notMatched')}
            </span>
          </div>
        )}
      </div>
    )}
  </div>;
}

interface ActionWorkbenchProps {
  /** 当前已勾选的动作类型列表。 */
  selectedTypes: readonly RuleActionType[];
  /** 全部动作的表单值表（单一数据源）。 */
  actionValues: Readonly<Record<RuleActionType, RuleAction>>;
  /** 当前聚焦、正在配置的动作类型。 */
  focusedType: RuleActionType | null;
  /** 左栏当前展示的动作页签。 */
  channelTab: RuleExecutionChannel;
  /** 切换动作页签的回调。 */
  onChannelTab: (channel: RuleExecutionChannel) => void;
  /** 勾选 / 取消动作的回调。 */
  onToggle: (type: RuleActionType) => void;
  /** 切换聚焦动作的回调。 */
  onFocus: (type: RuleActionType) => void;
  /** 动作字段更新回调。 */
  onChange: (action: RuleAction) => void;
  /** 删除动作的回调。 */
  onRemove: (type: RuleActionType) => void;
  /** 当前校验错误定位的字段 key。 */
  errorField?: string;
  /** 当前校验错误文案。 */
  errorMessage?: string;
  /** 注册字段滚动锚点的工厂。 */
  registerField: (key: string) => (element: HTMLElement | null) => void;
}

/**
 * 动作工作台：左列把「选择器」与「动作浏览/配置 master」合二为一——按作用范围分组列出全部动作，
 * 单选与多选统一为仅点击表单控件本身才变更勾选态，点击任意行仅切换当前查看的选项（未勾选时右列以禁用态预览配置）。
 * @param props 工作台参数
 */
export function ActionWorkbench({ selectedTypes, actionValues, focusedType, channelTab, onChannelTab, onToggle, onFocus, onChange, onRemove, errorField, errorMessage, registerField }: ActionWorkbenchProps) {
  const { t } = useTranslation();
  /** 各枚举展示名映射。 */
  const labels = getLabels(t);
  /** 当前语言下的动作分组元信息。 */
  const actionGroups = getActionGroups(t);
  /** 当前语言下各动作的一句话说明。 */
  const actionDescriptions = getActionDescriptions(t);
  /** 当前工作台实例的唯一标识，隔离批量编辑场景下不同规则的原生 radio 分组。 */
  const workbenchId = useId();
  /** 当前 tab 对应的动作分组。 */
  const currentGroup = actionGroups.find((group) => group.channel === channelTab) ?? actionGroups[0];
  /** 当前 tab 内聚焦的动作类型：优先沿用当前 tab 内的聚焦项（含未勾选预览），否则回退到当前 tab 首个已选动作。 */
  const activeType = focusedType && currentGroup.types.includes(focusedType)
    ? focusedType
    : selectedTypes.find((type) => currentGroup.types.includes(type)) ?? null;
  /** 当前聚焦项是否已勾选。 */
  const activeSelected = activeType !== null && selectedTypes.includes(activeType);
  /** 右列展示的动作表单值；未勾选时以禁用态预览同一份表单值。 */
  const activeAction = activeType ? actionValues[activeType] : undefined;
  /** 聚焦动作的校验错误文案；仅已勾选动作显示错误。 */
  const activeError = activeSelected && activeType && errorField === actionFieldKey(activeType) ? errorMessage : undefined;
  return <div className="rounded-lg border border-border">
    {/* 动作 tab：横跨整个面板作为标题头，网络层 / 页面内补丁二选一 */}
    <div className="flex gap-1 border-b border-border px-2 pt-2">
      {actionGroups.map((group) => {
        /** 该通道是否为当前 tab。 */
        const activeTab = group.channel === channelTab;
        /** 选中动作落在「另一个（非当前）」通道时，用小圆点提示选择在别的 tab。 */
        const hasSelection = !activeTab && selectedTypes.some((type) => group.types.includes(type));
        // 说明气泡的触发器是按钮，不能嵌在 tab 按钮内，故把 tab 拆成「切换按钮 + 气泡」两个兄弟节点，
        // 外层 div 承载原来的行布局与底部下划线；左内边距留在按钮上，保证标题周围仍可点击切换。
        return <div key={group.channel} className="relative flex items-center gap-1.5 pr-3">
          <button type="button" onClick={() => onChannelTab(group.channel)} className={`py-1.5 pl-3 text-xs font-medium transition-colors ${activeTab ? 'text-foreground' : 'text-muted-foreground hover:text-foreground'}`}>
            {group.title}
          </button>
          {/* 通道说明 + 组合约束：文字右侧 info 图标，悬停或聚焦浮出气泡 */}
          <InfoHint contentClassName="space-y-1">
            <span className="block">{group.hint}</span>
            <span className="block text-muted-foreground">{group.note}</span>
          </InfoHint>
          {hasSelection && <span className="size-1.5 rounded-full bg-primary" />}
          {/* 当前 tab 的底部下划线，压在面板顶边上 */}
          {activeTab && <span className="absolute inset-x-0 -bottom-px h-0.5 bg-primary" />}
        </div>;
      })}
    </div>
    {/* 双栏：左列该通道动作清单（选择器 + master），右列聚焦动作配置（detail） */}
    <div className="grid grid-cols-[224px_1fr] gap-4 p-3">
      <div className="flex flex-col border-r border-border pr-3">
        <div className="flex flex-col gap-3">
          {currentGroup.selectionGroups.map((selectionGroup, selectionGroupIndex) => (
            <div key={selectionGroup.title} role={selectionGroup.control === 'radio' ? 'radiogroup' : 'group'} aria-label={selectionGroup.title} className={selectionGroupIndex === 0 ? '' : 'border-t border-border pt-3'}>
              {/* 不额外包裹卡片，仅用分割线区分互斥与可组合动作。 */}
              <div className="px-2 pb-1 text-[11px] font-medium text-muted-foreground">{selectionGroup.title}</div>
              <div className="flex flex-col gap-0.5">
                {selectionGroup.types.map((type) => {
                  /** 该动作是否已勾选。 */
                  const selected = selectedTypes.includes(type);
                  /** 该动作是否为当前聚焦项（含未勾选预览态）。 */
                  const active = type === activeType;
                  /** 该动作是否存在校验错误。 */
                  const hasError = selected && errorField === actionFieldKey(type);
                  /** 当前选择控件所属的原生 radio/checkbox name。 */
                  const controlName = `${workbenchId}-action-choice-${currentGroup.channel}-${selectionGroupIndex}`;
                  /** 当前选择控件的唯一 id。 */
                  const controlId = `${controlName}-${type}`;
                  /** 当前分组是否为可组合多选。 */
                  const isCheckbox = selectionGroup.control === 'checkbox';
                  /** 动作名称按钮 id，供原生单选/多选框通过 aria-labelledby 关联而不触发点击联动。 */
                  const labelId = `${controlId}-label`;
                  // 行本身不能嵌套按钮，故拆成「控件 + 名称按钮 + 说明气泡 + 空白区 + 删除按钮」，让说明图标紧跟动作名称。
                  // 单选与多选统一不绑定 <label htmlFor>：仅点击表单控件本身才选中/取消，点击行名称或空白区只切换当前查看的选项。
                  return <div key={type} className={`group flex items-center rounded-md pr-1 transition-colors ${active ? 'bg-primary/10' : 'hover:bg-muted/50'}`}>
                    {/* 互斥动作使用 radio，可叠加动作使用 checkbox；原生控件同时提供键盘与读屏语义。 */}
                    <span className="relative ml-2.5 size-4 shrink-0">
                      <input
                        id={controlId}
                        type={selectionGroup.control}
                        name={controlName}
                        checked={selected}
                        aria-labelledby={labelId}
                        aria-invalid={hasError}
                        className={`peer absolute inset-0 size-4 cursor-pointer appearance-none border border-input bg-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 ${isCheckbox ? 'rounded-[3px] checked:border-primary checked:bg-primary' : 'rounded-full checked:border-primary'} ${hasError ? 'outline outline-2 outline-offset-1 outline-destructive' : ''}`}
                        onClick={() => { if (!isCheckbox && selected) onFocus(type); }}
                        onChange={() => onToggle(type)}
                      />
                      {isCheckbox
                        ? <Check className="pointer-events-none absolute inset-0.5 size-3 text-primary-foreground opacity-0 transition-opacity peer-checked:opacity-100" strokeWidth={3} />
                        : <span className="pointer-events-none absolute left-1/2 top-1/2 size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary opacity-0 transition-opacity peer-checked:opacity-100" />}
                    </span>
                    <button
                      type="button"
                      id={labelId}
                      onClick={() => onFocus(type)}
                      className="block min-w-0 cursor-pointer rounded-sm py-1.5 pl-1.5 pr-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span className={`block truncate text-sm font-medium ${selected ? 'text-foreground' : 'text-muted-foreground'}`}>
                        {labels.RULE_ACTION_TYPE_LABELS[type]}
                      </span>
                    </button>
                    {/* 动作说明移入气泡：默认展示动作用途，已选时展示当前配置预览 */}
                    <InfoHint className="shrink-0" contentClassName="w-56">
                      {selected ? describeAction(t, actionValues[type]) : actionDescriptions[type]}
                    </InfoHint>
                    <span aria-hidden="true" onClick={() => onFocus(type)} className="min-w-0 flex-1 cursor-pointer self-stretch" />
                    {/* 删除入口：仅已选单选动作保留（多选可直接取消勾选，原生单选无法二次点击取消）；聚焦行常显，其余行悬停浮现 */}
                    {!isCheckbox && selected && (
                      <button type="button" title={t('ruleEditor.deleteAction', { actionLabel: labels.RULE_ACTION_TYPE_LABELS[type] })} onClick={() => onRemove(type)} className={`shrink-0 rounded p-1 text-muted-foreground transition-opacity hover:text-destructive ${active ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`}>
                        <Trash2 className="size-3.5" />
                        <span className="sr-only">{t('ruleEditor.deleteActionSr')}</span>
                      </button>
                    )}
                  </div>;
                })}
              </div>
            </div>
          ))}
        </div>
      </div>
      {/* 右列：聚焦动作的参数编辑器（detail）；未勾选预览时表单置灰禁用，当前 tab 无聚焦项时给出引导 */}
      <div className="min-w-0">
        {activeAction
          ? <ActionEditor
              key={activeAction.type}
              action={activeAction}
              disabled={!activeSelected}
              onChange={onChange}
              error={activeError}
              innerRef={activeSelected ? registerField(actionFieldKey(activeAction.type)) : undefined}
            />
          : <div className="flex h-full min-h-[120px] items-center justify-center text-center text-xs text-muted-foreground">{t('ruleEditor.selectActionHint', { groupTitle: currentGroup.title })}</div>}
      </div>
    </div>
  </div>;
}

interface MethodPickerProps {
  /** 当前规则草稿。 */
  draft: Rule;
  /** 单个方法切换回调。 */
  onToggle: (method: HttpMethod) => void;
  /** 选择「全部方法」（清空方法列表）回调。 */
  onSelectAll: () => void;
}

/**
 * 请求方法选择器：可选集随已选动作收敛，用户不会构造出非法组合。
 * @param props 方法选择器参数
 */
function MethodPicker({ draft, onToggle, onSelectAll }: MethodPickerProps) {
  const { t } = useTranslation();
  /** 当前是否仅为按页面 URL 命中的脚本注入。 */
  const isScriptOnly = draft.actions.length === 1 && draft.actions[0].type === RuleActionType.InsertScript;
  if (isScriptOnly) {
    return <p className="pt-2 text-sm text-muted-foreground">{t('ruleEditor.methodPicker.scriptOnlyHint')}</p>;
  }
  /** 当前是否开启了请求体改写；仅改请求头时不限制 GET / HEAD。 */
  const hasRequestBody = hasModifyRequestBody(draft.actions);
  /** 依据动作收敛后的可选方法集：改请求体仅保留可携带 body 的方法。 */
  const methods: readonly HttpMethod[] = hasRequestBody ? BODY_METHODS : Object.values(HttpMethod);
  return <div>
    <div className="flex flex-wrap gap-2">
      {(!hasRequestBody || isAllUrlsRule(draft)) && <Button size="sm" variant={draft.methods.length === 0 ? 'default' : 'outline'} onClick={onSelectAll}>{t('ruleEditor.methodPicker.all')}</Button>}
      {methods.map((method) => <Button key={method} size="sm" variant={draft.methods.includes(method) ? 'default' : 'outline'} onClick={() => onToggle(method)}>{method}</Button>)}
    </div>
    {hasRequestBody && <p className="mt-1.5 text-xs text-muted-foreground">{t('ruleEditor.methodPicker.bodyHint')}</p>}
  </div>;
}

interface BodyMatchEditorProps {
  /** 当前请求体匹配条件；undefined 表示未启用。 */
  value?: BodyMatcher;
  /** 值输入框是否标红（校验失败）。 */
  invalid?: boolean;
  /** 条件变更回调；传 undefined 表示关闭条件。 */
  onChange: (value: BodyMatcher | undefined) => void;
}

/**
 * 请求体命中条件编辑器：在 URL + 方法之外，按请求体子串 / 正则 / GraphQL 操作名进一步收敛。
 * 选「不限制请求体」即关闭条件；切换匹配方式时保留已填的匹配值。
 * @param props 请求体条件、校验标红与变更回调
 */
function BodyMatchEditor({ value, invalid, onChange }: BodyMatchEditorProps) {
  const { t } = useTranslation();
  /** 各枚举展示名映射。 */
  const labels = getLabels(t);
  return <div className="space-y-1.5">
    <div className="flex items-center gap-2">
      <Select value={value?.type ?? BODY_MATCH_OFF} onValueChange={(next) => onChange(next === BODY_MATCH_OFF ? undefined : { type: next as BodyMatchType, value: value?.value ?? '' })}>
        <SelectTrigger className="w-40 shrink-0"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value={BODY_MATCH_OFF}>{t('ruleEditor.bodyMatchEditor.off')}</SelectItem>
          {Object.values(BodyMatchType).map((type) => <SelectItem key={type} value={type}>{labels.BODY_MATCH_TYPE_LABELS[type]}</SelectItem>)}
        </SelectContent>
      </Select>
      {value && <Input className="flex-1 font-mono text-xs" aria-invalid={invalid} placeholder={labels.BODY_MATCH_VALUE_PLACEHOLDERS[value.type]} value={value.value} onChange={(event) => onChange({ ...value, value: event.target.value })} />}
    </div>
    <p className="text-xs text-muted-foreground">{t('ruleEditor.bodyMatchEditor.hint')}</p>
  </div>;
}

/** 作用域选择器里一个可勾选的目标对象。 */
interface ScopeOption {
  /** 目标对象的浏览器运行时 ID（tabId / windowId / tabGroup id）。 */
  id: number;
  /** 展示标签。 */
  label: string;
  /** 次要说明（如 URL、标签页数、分组颜色）。 */
  hint?: string;
}

/**
 * 加载指定作用域类型当前可选的目标对象。
 * @param t 当前语言下的翻译函数
 * @param type 作用域类型
 * @returns 当前打开的标签页 / 窗口 / 标签组选项列表
 */
async function loadScopeOptions(t: TFunction, type: RuleScopeType): Promise<ScopeOption[]> {
  if (type === RuleScopeType.Tab) {
    /** 当前全部标签页。 */
    const tabs = await browser.tabs.query({});
    return tabs
      .filter((tab): tab is typeof tab & { id: number } => tab.id !== undefined)
      .map((tab) => ({ id: tab.id, label: tab.title?.trim() || tab.url || t('ruleEditor.scopeEditor.unnamedTab', { id: tab.id }), hint: tab.url }));
  }
  if (type === RuleScopeType.Window) {
    /** 当前全部窗口（含标签页以便统计数量）。 */
    const windows = await browser.windows.getAll({ populate: true });
    return windows
      .filter((win): win is typeof win & { id: number } => win.id !== undefined)
      .map((win, index) => ({
        id: win.id,
        label: t('ruleEditor.scopeEditor.windowLabel', { index: index + 1 }),
        hint: t('ruleEditor.scopeEditor.windowHint', { count: win.tabs?.length ?? 0, current: win.focused ? t('ruleEditor.scopeEditor.currentSuffix') : '' }),
      }));
  }
  if (type === RuleScopeType.TabGroup) {
    // tabGroups 在部分浏览器（如 Firefox）不可用，缺失时返回空列表
    if (!browser.tabGroups) return [];
    /** 当前全部标签组。 */
    const groups = await browser.tabGroups.query({});
    return groups.map((group) => ({ id: group.id, label: group.title?.trim() || t('ruleEditor.scopeEditor.unnamedTabGroup'), hint: group.color }));
  }
  return [];
}

interface ScopeEditorProps {
  /** 当前作用域条件；undefined 表示全部标签页（不限制）。 */
  value?: RuleScope;
  /** 目标列表是否标红（校验失败）。 */
  invalid?: boolean;
  /** 作用域变更回调；传 undefined 表示不限制。 */
  onChange: (value: RuleScope | undefined) => void;
}

/**
 * 作用域选择器：把规则的生效范围限定到具体的标签页 / 窗口 / 标签组。
 *
 * 编辑器是整页、没有「当前标签」上下文，故实时查询当前打开的对象供勾选；ID 是会话级的，
 * 已选但当前已关闭的目标仍保留展示并标注失效，方便用户识别与清理。
 * @param props 作用域条件、校验标红与变更回调
 */
function ScopeEditor({ value, invalid, onChange }: ScopeEditorProps) {
  const { t } = useTranslation();
  /** 各枚举展示名映射。 */
  const labels = getLabels(t);
  /** 当前作用域类型（缺省为全部标签页）。 */
  const type = value?.type ?? RuleScopeType.AllTabs;
  /** 当前已选目标对象。 */
  const targets = value?.targets ?? [];
  /** 当前类型下可选的目标对象。 */
  const [options, setOptions] = useState<ScopeOption[]>([]);
  /** 是否正在加载可选对象。 */
  const [loading, setLoading] = useState(false);

  /**
   * 加载某个作用域类型当前可选的目标对象。
   * @param nextType 作用域类型
   */
  const refresh = useCallback(async (nextType: RuleScopeType): Promise<void> => {
    if (nextType === RuleScopeType.AllTabs) {
      setOptions([]);
      return;
    }
    setLoading(true);
    try {
      setOptions(await loadScopeOptions(t, nextType));
    } catch {
      setOptions([]);
    } finally {
      setLoading(false);
    }
  }, [t]);

  // 类型变化时重新拉取可选对象
  useEffect(() => { void refresh(type); }, [type, refresh]);

  /**
   * 切换作用域类型。
   * @param next 目标类型
   */
  const handleTypeChange = (next: string): void => {
    /** 切换后的作用域类型。 */
    const nextType = next as RuleScopeType;
    if (nextType === RuleScopeType.AllTabs) {
      onChange(undefined);
      return;
    }
    // 不同类型的 ID 空间不通用，切换类型时清空已选目标
    onChange({ type: nextType, targets: [] });
  };

  /**
   * 勾选 / 取消一个目标对象。
   * @param option 目标对象
   */
  const toggleTarget = (option: ScopeOption): void => {
    if (type === RuleScopeType.AllTabs) return;
    /** 该对象是否已选中。 */
    const exists = targets.some((target) => target.id === option.id);
    /** 切换后的目标列表。 */
    const nextTargets: ScopeTarget[] = exists
      ? targets.filter((target) => target.id !== option.id)
      : [...targets, { id: option.id, label: option.label }];
    onChange({ type, targets: nextTargets });
  };

  /** 当前可选对象的 ID 集合，用于识别已选但已关闭的目标。 */
  const availableIds = new Set(options.map((option) => option.id));
  /** 已选但当前不在可选列表里的目标（可能已关闭 / 失效）。 */
  const staleTargets = targets.filter((target) => !availableIds.has(target.id));
  /** 合并可选对象与失效已选目标后的展示行。 */
  const rows: Array<ScopeOption & { stale: boolean }> = [
    ...options.map((option) => ({ ...option, stale: false })),
    ...staleTargets.map((target) => ({ id: target.id, label: target.label, hint: undefined, stale: true })),
  ];

  return <div className="space-y-1.5">
    <div className="flex items-center gap-2">
      <Select value={type} onValueChange={handleTypeChange}>
        <SelectTrigger className="w-40 shrink-0"><SelectValue /></SelectTrigger>
        <SelectContent>
          {Object.values(RuleScopeType).map((scopeType) => <SelectItem key={scopeType} value={scopeType}>{labels.RULE_SCOPE_TYPE_LABELS[scopeType]}</SelectItem>)}
        </SelectContent>
      </Select>
      {type !== RuleScopeType.AllTabs && (
        <Button type="button" variant="outline" size="icon" title={t('ruleEditor.scopeEditor.refresh')} onClick={() => void refresh(type)}>
          <RefreshCw className={`size-4 ${loading ? 'animate-spin' : ''}`} />
        </Button>
      )}
    </div>
    {type !== RuleScopeType.AllTabs && (
      <div className={`max-h-48 overflow-y-auto rounded-md border ${invalid ? 'border-destructive' : 'border-border'}`}>
        {loading && rows.length === 0
          ? <p className="px-3 py-4 text-center text-xs text-muted-foreground">{t('ruleEditor.scopeEditor.loading')}</p>
          : rows.length === 0
            ? <p className="px-3 py-4 text-center text-xs text-muted-foreground">{t('ruleEditor.scopeEditor.noOptions')}</p>
            : rows.map((row) => {
                /** 该对象是否已选中。 */
                const selected = targets.some((target) => target.id === row.id);
                return <button key={row.id} type="button" onClick={() => toggleTarget(row)} className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left transition-colors hover:bg-muted/50">
                  <Check className={`size-3.5 shrink-0 ${selected ? 'text-primary' : 'text-transparent'}`} />
                  <span className="min-w-0 flex-1 truncate text-sm" title={row.hint ?? row.label}>{row.label}</span>
                  {row.stale
                    ? <span className="shrink-0 text-[11px] text-warning">{t('ruleEditor.scopeEditor.closed')}</span>
                    : row.hint && <span className="max-w-[45%] shrink-0 truncate text-[11px] text-muted-foreground">{row.hint}</span>}
                </button>;
              })}
      </div>
    )}
    <p className="text-xs text-muted-foreground">
      {type === RuleScopeType.AllTabs
        ? t('ruleEditor.scopeEditor.allTabsHint')
        : t('ruleEditor.scopeEditor.limitedHint', { emptyHint: labels.RULE_SCOPE_EMPTY_HINTS[type] })}
    </p>
  </div>;
}

interface ActionEditorProps {
  /** 当前动作。 */
  action: RuleAction;
  /** 是否处于未勾选预览态：置灰禁用全部配置控件，防止编辑。 */
  disabled?: boolean;
  /** 动作字段更新回调。 */
  onChange: (action: RuleAction) => void;
  /** 该动作的校验错误文案，非空时卡片标红。 */
  error?: string;
  /** 滚动定位锚点。 */
  innerRef?: Ref<HTMLDivElement>;
}

/**
 * 判断动作的取值字段是否需要在「标题行」展示动态变量提示。
 *
 * 仅覆盖非代码编辑器的取值字段：重定向 URL、注入参数值、Header 值。
 * 静态 Mock 响应体与静态改请求体也支持动态变量，但它们用 CodeEditor，提示改放在编辑器右上角（headerEnd）。
 * @param action 当前动作
 * @returns 需要在标题行展示提示时返回 true
 */
function actionSupportsDynamicVariables(action: RuleAction): boolean {
  switch (action.type) {
    case RuleActionType.Redirect:
    case RuleActionType.InjectParams:
    case RuleActionType.ModifyHeaders:
      return true;
    default:
      return false;
  }
}

/**
 * 单一动作的参数编辑器。删除入口已移至左栏动作行，故此处只留标题与参数。
 * @param props 动作、禁用态、更新回调、校验错误与滚动锚点
 */
function ActionEditor({ action, disabled = false, onChange, error, innerRef }: ActionEditorProps) {
  const { t } = useTranslation();
  /** 各枚举展示名映射。 */
  const labels = getLabels(t);
  /** 当前语言下各动作的一句话说明，用于无额外字段的拦截动作。 */
  const actionDescriptions = getActionDescriptions(t);
  /**
   * 仅在已勾选可编辑状态下向上透传字段变更，避免预览态写入规则草稿。
   * @param next 更新后的动作
   */
  const handleChange = (next: RuleAction): void => {
    if (!disabled) onChange(next);
  };
  // 常态无边框（外层主从面板已提供边框），仅出错时标红，避免双层边框
  return <div ref={innerRef} className={`min-w-0 ${error ? 'rounded-lg border border-destructive px-3 py-2' : ''}`}>
    <div className="flex items-center justify-between gap-2">
      <span className={`font-medium ${disabled ? 'text-muted-foreground' : ''}`}>{labels.RULE_ACTION_TYPE_LABELS[action.type]}</span>
      {!disabled && actionSupportsDynamicVariables(action) && <DynamicVariableHint />}
    </div>
    {/* 未勾选预览态通过 fieldset[disabled] 统一驱动原生控件置灰，并叠加 inert 阻止 Radix 浮层与 CodeMirror 交互。 */}
    <div className={disabled ? 'mt-3 cursor-not-allowed select-none' : 'mt-3'}>
      <fieldset disabled={disabled} inert={disabled || undefined} className="min-w-0 border-0 p-0">
        {error && <p className="mb-2 text-xs text-destructive">{error}</p>}
        {action.type === RuleActionType.Block && <p className={`text-xs text-muted-foreground ${disabled ? 'opacity-60' : ''}`}>{actionDescriptions[RuleActionType.Block]}</p>}
        {action.type === RuleActionType.Redirect && <Input aria-invalid={!!error} value={action.redirectUrl} onChange={(event) => handleChange({ ...action, redirectUrl: event.target.value })} />}
        {action.type === RuleActionType.InjectParams && <KeyValueEditor initialValue={action.params} onChange={(params) => handleChange({ ...action, params })} />}
        {action.type === RuleActionType.ModifyHeaders && <HeadersEditor value={action.headers} onChange={(headers) => handleChange({ ...action, headers })} />}
        {action.type === RuleActionType.MockResponse && <MockActionEditor action={action} disabled={disabled} onChange={handleChange} />}
        {action.type === RuleActionType.Delay && <DelayActionEditor action={action} onChange={handleChange} />}
        {action.type === RuleActionType.ModifyRequest && <ModifyRequestActionEditor action={action} disabled={disabled} onChange={handleChange} />}
        {action.type === RuleActionType.InsertScript && <InsertScriptActionEditor action={action} disabled={disabled} onChange={handleChange} />}
      </fieldset>
    </div>
  </div>;
}

/** Mock 参数编辑器。 */
/**
 * 切换「基于真实响应」时同步替换仍是预填示例的函数代码。
 *
 * 两种模式的示例函数签名不同（`(req)` 与 `(req, res)`），保持预填示例与开关一致能少一次手改；
 * 用户已改过代码时原样保留，绝不覆盖用户输入。
 * @param functionCode 当前的动态函数代码
 * @param passthrough 切换后是否为「基于真实响应」
 * @returns 应写入规则的函数代码
 */
function swapDefaultMockFunctionCode(functionCode: string | undefined, passthrough: boolean): string | undefined {
  if (passthrough && functionCode === DEFAULT_DYNAMIC_MOCK_FUNCTION_CODE) {
    return DEFAULT_PASSTHROUGH_MOCK_FUNCTION_CODE;
  }
  if (!passthrough && functionCode === DEFAULT_PASSTHROUGH_MOCK_FUNCTION_CODE) {
    return DEFAULT_DYNAMIC_MOCK_FUNCTION_CODE;
  }
  return functionCode;
}

/** Mock 动作编辑器。 */
function MockActionEditor({ action, disabled = false, onChange }: { action: Extract<RuleAction, { type: RuleActionType.MockResponse }>; disabled?: boolean; onChange: (action: RuleAction) => void; }) {
  const { t } = useTranslation();
  /** 各枚举展示名映射。 */
  const labels = getLabels(t);
  /** 控件 DOM ID 前缀，避免批量嵌入多实例时出现重复 ID。 */
  const fieldIdPrefix = useId();
  /** 交付方式选择器 DOM ID。 */
  const deliveryId = `${fieldIdPrefix}-delivery`;
  /** SSE 发送方式选择器 DOM ID。 */
  const sseSendModeId = `${fieldIdPrefix}-sse-send-mode`;
  /** SSE 结束行为选择器 DOM ID。 */
  const sseEndBehaviorId = `${fieldIdPrefix}-sse-end-behavior`;
  /** 响应生成方式选择器 DOM ID。 */
  const modeId = `${fieldIdPrefix}-mode`;
  /** 状态码输入框 DOM ID。 */
  const statusCodeId = `${fieldIdPrefix}-status-code`;
  /** 基于真实响应开关 DOM ID。 */
  const passthroughId = `${fieldIdPrefix}-passthrough`;
  /** 当前是否为静态响应体模式。 */
  const isStatic = action.mode === MockResponseMode.Static;
  /** 静态模式的响应体类型（缺省 JSON，兼容旧数据）。 */
  const bodyType = action.bodyType ?? DEFAULT_MOCK_BODY_TYPE;
  /** 仅在 JSON 类型下才把「非合法 JSON」当作提示——其他类型本就允许任意文本。 */
  const invalidJsonBody = isStatic && bodyType === MockBodyType.Json && action.body.trim().length > 0 && !isValidJson(action.body);
  /** 编辑器高亮语言：动态模式为 JS；静态模式按响应体类型映射（HTML/XML/文本回退纯文本）。 */
  const editorLanguage: CodeEditorLanguage = isStatic ? MOCK_BODY_TYPE_EDITOR_LANGUAGE[bodyType] : 'javascript';
  /** 是否已开启「基于真实响应」：状态码沿用真实响应，自定义响应头会叠加到真实响应头上。 */
  const isPassthrough = action.passthrough === true;
  /** 当前响应是否以 SSE 事件流方式交付。 */
  const isSse = action.delivery === MockResponseDelivery.Sse;
  /** 已配置的自定义响应头数量。 */
  const responseHeaderCount = Object.keys(action.responseHeaders ?? {}).length;
  /** 响应头编辑区是否展开；已有自定义响应头时默认展开，避免隐藏配置被忽略。 */
  const [headersOpen, setHeadersOpen] = useState(() => responseHeaderCount > 0);
  /** SSE 事件的发送方式；缺省自动发送以兼容已有规则。 */
  const sseSendMode = action.sseSendMode ?? SseSendMode.Auto;
  /** SSE 事件发送完毕后的行为。 */
  const sseEndBehavior = action.sseEndBehavior ?? SseEndBehavior.Close;
  /** SSE 编辑器使用的事件列表。 */
  const sseEvents = action.sseEvents ?? [];
  /**
   * 切换响应体生成方式。
   * @param value 目标模式
   */
  const changeMode = (value: string): void => {
    /** 切换后的响应体生成方式。 */
    const mode = value as MockResponseMode;
    // 切回静态模式时必须清掉 passthrough：静态模式没有 res 入参，残留该字段会让导入校验直接判失败
    if (mode === MockResponseMode.Static) {
      onChange({ ...action, mode, passthrough: undefined });
      return;
    }
    // 首次切到动态模式时补上预填示例：functionCode 是可选字段，导入或手写的静态 Mock 规则
    // 通常只带 body，直接切过去编辑器会是空白（界面新建的规则在创建时两种模式的初值都写好了，不受影响）
    onChange({
      ...action,
      mode,
      functionCode: action.functionCode?.trim()
        ? action.functionCode
        : isPassthrough
          ? DEFAULT_PASSTHROUGH_MOCK_FUNCTION_CODE
          : DEFAULT_DYNAMIC_MOCK_FUNCTION_CODE,
    });
  };
  /**
   * 切换 Mock 的响应交付方式。
   * @param value 目标交付方式
   */
  const changeDelivery = (value: string): void => {
    /** 切换后的交付方式。 */
    const delivery = value as MockResponseDelivery;
    if (delivery === MockResponseDelivery.Sse) {
      // SSE 使用静态事件序列并固定 200；同时清除真实响应包装，避免产生无法流式处理的组合。
      onChange({
        ...action,
        delivery,
        mode: MockResponseMode.Static,
        statusCode: 200,
        passthrough: undefined,
        sseSendMode: action.sseSendMode ?? SseSendMode.Auto,
        sseEndBehavior: action.sseEndBehavior ?? SseEndBehavior.Close,
        sseEvents: action.sseEvents?.length
          ? action.sseEvents
          : [{ data: '{"message":"hello"}' }],
      });
      return;
    }
    onChange({
      ...action,
      delivery,
      sseEvents: undefined,
      sseSendMode: undefined,
      sseEndBehavior: undefined,
    });
  };
  /**
   * 切换 SSE 事件的发送方式。
   * @param value 目标发送方式
   */
  const changeSseSendMode = (value: string): void => {
    /** 切换后的发送方式。 */
    const nextSendMode = value as SseSendMode;
    // 手动模式第一版不支持循环；进入手动模式时把已有循环配置收敛为正常关闭。
    onChange({
      ...action,
      sseSendMode: nextSendMode,
      sseEndBehavior:
        nextSendMode === SseSendMode.Manual && sseEndBehavior === SseEndBehavior.Loop
          ? SseEndBehavior.Close
          : sseEndBehavior,
    });
  };
  return <div className="space-y-3">
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
      <div className="space-y-1">
        <Label className="text-xs text-muted-foreground" htmlFor={deliveryId}>{t('ruleEditor.mockActionEditor.deliveryLabel')}</Label>
        <Select value={action.delivery ?? DEFAULT_MOCK_RESPONSE_DELIVERY} onValueChange={changeDelivery}><SelectTrigger id={deliveryId}><SelectValue /></SelectTrigger><SelectContent><SelectItem value={MockResponseDelivery.Buffered}>{t('ruleEditor.mockActionEditor.deliveryBuffered')}</SelectItem><SelectItem value={MockResponseDelivery.Sse}>{t('ruleEditor.mockActionEditor.deliverySse')}</SelectItem></SelectContent></Select>
      </div>
      {isSse && <div className="space-y-1">
        <Label className="text-xs text-muted-foreground" htmlFor={sseSendModeId}>{t('ruleEditor.mockActionEditor.sseSendModeLabel')}</Label>
        <Select value={sseSendMode} onValueChange={changeSseSendMode}><SelectTrigger id={sseSendModeId}><SelectValue /></SelectTrigger><SelectContent><SelectItem value={SseSendMode.Auto}>{t('ruleEditor.mockActionEditor.sseSendAuto')}</SelectItem><SelectItem value={SseSendMode.Manual}>{t('ruleEditor.mockActionEditor.sseSendManual')}</SelectItem></SelectContent></Select>
      </div>}
      {isSse && <div className="space-y-1">
        <Label className="text-xs text-muted-foreground" htmlFor={sseEndBehaviorId}>{t('ruleEditor.mockActionEditor.sseEndBehaviorLabel')}</Label>
        <Select value={sseEndBehavior} onValueChange={(value) => onChange({ ...action, sseEndBehavior: value as SseEndBehavior })}><SelectTrigger id={sseEndBehaviorId}><SelectValue /></SelectTrigger><SelectContent><SelectItem value={SseEndBehavior.Close}>{t('ruleEditor.mockActionEditor.sseEndClose')}</SelectItem><SelectItem value={SseEndBehavior.KeepOpen}>{t('ruleEditor.mockActionEditor.sseEndKeepOpen')}</SelectItem>{sseSendMode === SseSendMode.Auto && <SelectItem value={SseEndBehavior.Loop}>{t('ruleEditor.mockActionEditor.sseEndLoop')}</SelectItem>}</SelectContent></Select>
      </div>}
      {!isSse && <div className="space-y-1">
        <Label className="text-xs text-muted-foreground" htmlFor={modeId}>{t('ruleEditor.mockActionEditor.modeLabel')}</Label>
        <Select value={action.mode} onValueChange={changeMode}><SelectTrigger id={modeId}><SelectValue /></SelectTrigger><SelectContent>{Object.values(MockResponseMode).map((mode) => <SelectItem key={mode} value={mode}>{labels.MOCK_RESPONSE_MODE_LABELS[mode]}</SelectItem>)}</SelectContent></Select>
      </div>}
      {/* 基于真实响应时状态码来自服务端；SSE 固定 200，均隐藏输入框避免产生无效配置。 */}
      {!isPassthrough && !isSse && <div className="space-y-1">
        <Label className="text-xs text-muted-foreground" htmlFor={statusCodeId}>{t('ruleEditor.mockActionEditor.statusCodeLabel')}</Label>
        <Input id={statusCodeId} type="number" value={action.statusCode} onChange={(event) => onChange({ ...action, statusCode: Number(event.target.value) })} />
      </div>}
    </div>
    {/* 「基于真实响应」只在动态模式可用：静态模式发一次真实请求再整体丢弃没有意义 */}
    {!isSse && !isStatic && <div className="flex items-center justify-between gap-3 rounded-md border border-border bg-muted/40 px-3 py-2">
      <Label className="flex items-center gap-1.5 text-xs font-medium" htmlFor={passthroughId}>
        {t('ruleEditor.mockActionEditor.passthroughLabel')}
        {/* 开关语义一句话说不完，收进 info 图标的悬停气泡，避免长文案把这一行撑高 */}
        <InfoHint>{t('ruleEditor.mockActionEditor.passthroughHint')}</InfoHint>
      </Label>
      <Switch id={passthroughId} checked={isPassthrough} onCheckedChange={(checked) => onChange({ ...action, passthrough: checked ? true : undefined, functionCode: swapDefaultMockFunctionCode(action.functionCode, checked) })} />
    </div>}
    {/* 响应头（选填）：位于状态码与响应体之间，贴合 HTTP 报文结构；未配置时默认折叠节省空间。 */}
    <div className="rounded-md border border-border">
      <div className="flex items-center gap-2 px-3 py-2">
        <button
          type="button"
          onClick={() => setHeadersOpen((open) => !open)}
          aria-expanded={headersOpen}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
        >
          <ChevronDown className={`size-4 shrink-0 text-muted-foreground transition-transform ${headersOpen ? '' : '-rotate-90'}`} />
          <span className="text-xs font-medium">{t('ruleEditor.mockActionEditor.responseHeadersLabel')}</span>
          {responseHeaderCount > 0
            ? <span className="text-xs text-primary">{t('ruleEditor.mockActionEditor.responseHeadersCount', { count: responseHeaderCount })}</span>
            : <span className="text-xs text-muted-foreground">{t('ruleEditor.optional')}</span>}
        </button>
        {headersOpen && !disabled && <DynamicVariableHint />}
      </div>
      {headersOpen && (
        <div className="border-t border-border px-3 py-3">
          <MockResponseHeadersEditor
            initialValue={action.responseHeaders}
            passthrough={isPassthrough}
            sse={isSse}
            onChange={(responseHeaders) => onChange({ ...action, responseHeaders })}
          />
        </div>
      )}
    </div>
    {isSse
      ? <SseEventsEditor
          events={sseEvents}
          sendMode={sseSendMode}
          disabled={disabled}
          onEventsChange={(sseEvents) => onChange({ ...action, sseEvents })}
        />
      : <CodeEditor
      language={editorLanguage}
      value={isStatic ? action.body : action.functionCode ?? ''}
      disabled={disabled}
      onChange={(next) => onChange(isStatic ? { ...action, body: next } : { ...action, functionCode: next })}
      headerStart={isStatic
        ? <Select value={bodyType} onValueChange={(value) => onChange({ ...action, bodyType: value as MockBodyType })}>
            <SelectTrigger className="h-6 w-auto gap-1 border-0 bg-transparent px-1 py-0 text-[11px] font-medium text-muted-foreground shadow-none hover:text-foreground focus:border-0 focus:ring-0" aria-label={t('ruleEditor.mockActionEditor.bodyTypeAriaLabel')}><SelectValue /></SelectTrigger>
            <SelectContent>{Object.values(MockBodyType).map((type) => <SelectItem key={type} value={type}>{labels.MOCK_BODY_TYPE_LABELS[type]}</SelectItem>)}</SelectContent>
          </Select>
        : undefined}
      headerEnd={isStatic ? <DynamicVariableHint /> : undefined}
    />}
    {!isSse && invalidJsonBody && <p className="text-xs text-warning">{t('ruleEditor.mockActionEditor.invalidJsonHint')}</p>}
    {!isSse && !isStatic && <p className="text-xs text-muted-foreground">{isPassthrough ? t('ruleEditor.mockActionEditor.passthroughFunctionHint') : t('ruleEditor.mockActionEditor.dynamicHint')}</p>}
  </div>;
}

interface SseEventsEditorProps {
  /** 按发送顺序排列的 SSE 事件。 */
  events: SseEvent[];
  /** 当前 SSE 事件发送方式。 */
  sendMode: SseSendMode;
  /** 是否处于禁用预览态。 */
  disabled?: boolean;
  /** 事件列表变化回调。 */
  onEventsChange: (events: SseEvent[]) => void;
}

/**
 * SSE 事件序列编辑器。
 * @param props 事件列表、结束行为及其变更回调
 */
function SseEventsEditor({ events, sendMode, disabled = false, onEventsChange }: SseEventsEditorProps) {
  const { t } = useTranslation();
  /** 当前是否启用手动单步发送。 */
  const isManual = sendMode === SseSendMode.Manual;
  /** 当前处于折叠状态的事件下标。 */
  const [collapsedEventIndexes, setCollapsedEventIndexes] = useState<Set<number>>(() => new Set());
  /** 批量导入对话框是否打开。 */
  const [importDialogOpen, setImportDialogOpen] = useState(false);
  /** 待解析的原始 text/event-stream 文本。 */
  const [importSource, setImportSource] = useState('');
  /** 批量导入解析失败时的提示。 */
  const [importError, setImportError] = useState<string | null>(null);
  /** 事件正文区域 ID 的稳定前缀。 */
  const eventContentIdPrefix = useId();
  /**
   * 更新指定下标的一条事件。
   * @param index 事件下标
   * @param patch 要合并的字段
   */
  const updateEvent = (index: number, patch: Partial<SseEvent>): void => {
    onEventsChange(events.map((event, eventIndex) => eventIndex === index ? { ...event, ...patch } : event));
  };
  /** 新增事件时使用的默认内容。 */
  const appendEvent = (): void => onEventsChange([...events, { data: '' }]);
  /** 打开批量导入对话框并清理上次的临时内容。 */
  const openImportDialog = (): void => {
    setImportSource('');
    setImportError(null);
    setImportDialogOpen(true);
  };
  /**
   * 解析粘贴内容，并用导入结果替换当前事件列表。
   */
  const importEvents = (): void => {
    /** 从原始响应解析出的事件列表。 */
    const importedEvents = parseSseEventStream(importSource);
    if (importedEvents.length === 0) {
      setImportError(t('ruleEditor.mockActionEditor.sseImportInvalid'));
      return;
    }
    onEventsChange(importedEvents);
    // 新列表默认折叠，避免一次导入大量事件后把规则编辑页撑得过长。
    setCollapsedEventIndexes(new Set(importedEvents.map((_, index) => index)));
    setImportDialogOpen(false);
  };
  /**
   * 切换指定事件卡片的折叠状态。
   * @param index 事件下标
   */
  const toggleEvent = (index: number): void => {
    setCollapsedEventIndexes((currentIndexes) => {
      /** 下一次渲染使用的折叠下标集合。 */
      const nextIndexes = new Set(currentIndexes);
      if (nextIndexes.has(index)) {
        nextIndexes.delete(index);
      } else {
        nextIndexes.add(index);
      }
      return nextIndexes;
    });
  };
  /**
   * 删除指定事件，并同步后续卡片的折叠状态下标。
   * @param index 事件下标
   */
  const removeEvent = (index: number): void => {
    onEventsChange(events.filter((_, eventIndex) => eventIndex !== index));
    setCollapsedEventIndexes((currentIndexes) => {
      /** 删除事件后重新对齐的折叠下标集合。 */
      const nextIndexes = new Set<number>();
      currentIndexes.forEach((collapsedIndex) => {
        if (collapsedIndex < index) {
          nextIndexes.add(collapsedIndex);
        } else if (collapsedIndex > index) {
          nextIndexes.add(collapsedIndex - 1);
        }
      });
      return nextIndexes;
    });
  };
  return <div className="space-y-3">
    <div className="flex justify-end">
      <Button type="button" size="sm" variant="outline" onClick={openImportDialog}><ClipboardPaste />{t('ruleEditor.mockActionEditor.sseImport')}</Button>
    </div>
    {events.map((event, index) => {
      /** 当前事件卡片是否折叠。 */
      const collapsed = collapsedEventIndexes.has(index);
      /** 当前事件正文区域 ID。 */
      const contentId = `${eventContentIdPrefix}-event-${index}`;
      return <div key={index} className="overflow-hidden rounded-md border border-border bg-muted/20">
        <div className="flex items-center gap-1.5 px-1.5 py-1">
          <button type="button" className="flex min-w-0 flex-1 items-center gap-1.5 rounded-sm px-0.5 py-0.5 text-left hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-expanded={!collapsed} aria-controls={contentId} onClick={() => toggleEvent(index)}>
            <ChevronDown className={`size-4 shrink-0 text-muted-foreground transition-transform ${collapsed ? '-rotate-90' : ''}`} />
            <span className="truncate text-xs font-medium">{t('ruleEditor.mockActionEditor.sseEventTitle', { index: index + 1 })}{event.event ? ` · ${event.event}` : ''}</span>
          </button>
          <Button type="button" size="xs" className="size-7 shrink-0 p-0" variant="ghost" aria-label={t('ruleEditor.mockActionEditor.sseRemoveEvent')} disabled={events.length <= 1} onClick={() => removeEvent(index)}><Trash2 className="size-3.5" /></Button>
        </div>
        {!collapsed && <div id={contentId} className="space-y-1.5 border-t border-border p-2">
          <SseEventFields
            value={event}
            showDelay={!isManual}
            onChange={(patch) => updateEvent(index, patch)}
          />
          <CodeEditor language="text" disabled={disabled} value={event.data} onChange={(data) => updateEvent(index, { data })} headerStart={<span className="px-1 text-[11px] font-medium text-muted-foreground">data</span>} headerEnd={<DynamicVariableHint />} />
        </div>}
      </div>;
    })}
    <Button type="button" className="w-full" size="sm" variant="outline" onClick={appendEvent}>{t('ruleEditor.mockActionEditor.sseAddEvent')}</Button>
    <p className="text-xs text-muted-foreground">{t(isManual ? 'ruleEditor.mockActionEditor.sseManualHint' : 'ruleEditor.mockActionEditor.sseHint')}</p>
    <Dialog open={importDialogOpen} onOpenChange={setImportDialogOpen}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('ruleEditor.mockActionEditor.sseImportTitle')}</DialogTitle>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-5 py-5">
          <p className="text-xs text-muted-foreground">{t('ruleEditor.mockActionEditor.sseImportHint')}</p>
          <CodeEditor
            language="text"
            value={importSource}
            onChange={(value) => {
              setImportSource(value);
              setImportError(null);
            }}
            ariaLabel={t('ruleEditor.mockActionEditor.sseImportAriaLabel')}
            placeholder={t('ruleEditor.mockActionEditor.sseImportPlaceholder')}
          />
          {importError && <p className="text-xs text-destructive">{importError}</p>}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setImportDialogOpen(false)}>{t('ruleEditor.cancel')}</Button>
          <Button type="button" disabled={!importSource.trim()} onClick={importEvents}>{t('ruleEditor.mockActionEditor.sseImportConfirm')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>;
}

/** 限速参数编辑器。 */
function DelayActionEditor({ action, onChange }: { action: Extract<RuleAction, { type: RuleActionType.Delay }>; onChange: (action: RuleAction) => void; }) {
  const { t } = useTranslation();
  /** 各枚举展示名映射。 */
  const labels = getLabels(t);
  /**
   * 切换预设并同步对应参数。
   * @param value 预设值
   */
  const changePreset = (value: string): void => {
    /** 新预设。 */
    const preset = value as NetworkThrottlePreset;
    /** 非自定义预设的固定参数。 */
    const settings = preset === NetworkThrottlePreset.Custom ? undefined : NETWORK_THROTTLE_PRESET_SETTINGS[preset];
    onChange({ ...action, throttlePreset: preset, ...(settings ?? {}) });
  };
  /**
   * 手动修改延迟/带宽字段。预设档位在运行时只认固定常量，因此任何手填都必须同步切到「自定义」，否则填入的值会被静默忽略。
   * @param patch 待写入的字段增量（latencyMs / downloadKbps / uploadKbps）
   */
  const editField = (patch: Partial<Pick<typeof action, 'latencyMs' | 'downloadKbps' | 'uploadKbps'>>): void => {
    onChange({ ...action, throttlePreset: NetworkThrottlePreset.Custom, ...patch });
  };
  // 右栏 detail 列偏窄，四列并排会把「下行(KB/s)」等标签挤到放不下，改 2×2 每格更从容
  return <div className="grid grid-cols-2 gap-3">
    <div className="space-y-1"><Label className="text-xs text-muted-foreground">{t('ruleEditor.delayActionEditor.preset')}</Label><Select value={action.throttlePreset} onValueChange={changePreset}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{Object.values(NetworkThrottlePreset).map((preset) => <SelectItem key={preset} value={preset}>{labels.NETWORK_THROTTLE_PRESET_LABELS[preset]}</SelectItem>)}</SelectContent></Select></div>
    <div className="space-y-1"><Label className="text-xs text-muted-foreground">{t('ruleEditor.delayActionEditor.latency')}</Label><Input type="number" min={0} value={action.latencyMs} onChange={(event) => editField({ latencyMs: Number(event.target.value) })} /></div>
    <div className="space-y-1"><Label className="text-xs text-muted-foreground">{t('ruleEditor.delayActionEditor.download', { unit: NETWORK_SPEED_DISPLAY_UNIT })}</Label><Input type="number" min={0} step="0.1" value={kilobitsPerSecondToKilobytesPerSecond(action.downloadKbps)} onChange={(event) => editField({ downloadKbps: kilobytesPerSecondToKilobitsPerSecond(Number(event.target.value)) })} /></div>
    <div className="space-y-1"><Label className="text-xs text-muted-foreground">{t('ruleEditor.delayActionEditor.upload', { unit: NETWORK_SPEED_DISPLAY_UNIT })}</Label><Input type="number" min={0} step="0.1" value={kilobitsPerSecondToKilobytesPerSecond(action.uploadKbps)} onChange={(event) => editField({ uploadKbps: kilobytesPerSecondToKilobitsPerSecond(Number(event.target.value)) })} /></div>
  </div>;
}

/** 请求改写参数编辑器（页面补丁请求侧：请求头 + 可选请求体）。 */
function ModifyRequestActionEditor({ action, disabled = false, onChange }: { action: Extract<RuleAction, { type: RuleActionType.ModifyRequest }>; disabled?: boolean; onChange: (action: RuleAction) => void; }) {
  const { t } = useTranslation();
  /** 各枚举展示名映射。 */
  const labels = getLabels(t);
  /** 暂存上次编辑的请求体配置，关闭再打开「改写请求体」开关时不丢用户输入。 */
  const cachedBodyRef = useRef<RequestBodyModification>(action.body ?? createDefaultRequestBody());
  if (action.body) {
    cachedBodyRef.current = action.body;
  }
  /** 当前是否启用了请求体改写。 */
  const bodyEnabled = action.body !== undefined;
  /** 控件 DOM ID 前缀，避免批量嵌入多实例时出现重复 ID。 */
  const fieldIdPrefix = useId();
  /** 开关 ID，供 Label 关联。 */
  const bodySwitchId = `${fieldIdPrefix}-body-enabled`;
  /** 请求体内容来源选择器 DOM ID。 */
  const sourceModeId = `${fieldIdPrefix}-source-mode`;
  /** 请求体改写模式选择器 DOM ID。 */
  const bodyModeId = `${fieldIdPrefix}-body-mode`;
  /**
   * 开关请求体改写；关闭时仅移除 body 字段，保留请求头与缓存的请求体草稿。
   * @param enabled 是否启用请求体改写
   */
  const toggleBody = (enabled: boolean): void => {
    if (!enabled) {
      /** 剥离 body 后的请求改写动作副本。 */
      const { body: _removed, ...rest } = action;
      onChange(rest);
      return;
    }
    onChange({ ...action, body: structuredClone(cachedBodyRef.current) });
  };
  /**
   * 更新请求体改写配置中的字段。
   * @param next 更新后的请求体改写配置
   */
  const updateBody = (next: RequestBodyModification): void => {
    cachedBodyRef.current = next;
    onChange({ ...action, body: next });
  };
  /**
   * 切换请求体内容来源。
   * @param value 目标来源模式
   */
  const changeSourceMode = (value: string): void => {
    if (!action.body) return;
    /** 切换后的内容来源模式。 */
    const sourceMode = value as RequestBodySourceMode;
    // 与 Mock 同理：functionCode 是可选字段，只带 content 的规则切到动态模式会是空白编辑器
    updateBody({
      ...action.body,
      sourceMode,
      ...(sourceMode === RequestBodySourceMode.Dynamic && !action.body.functionCode?.trim()
        ? { functionCode: DEFAULT_DYNAMIC_REQUEST_BODY_FUNCTION_CODE }
        : {}),
    });
  };
  return <div className="space-y-4">
    {/* 请求头区块：始终可用，支持 GET / HEAD 与逐请求动态变量。 */}
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-foreground">{t('ruleEditor.modifyRequestActionEditor.headersSectionLabel')}</span>
        {!disabled && <DynamicVariableHint />}
      </div>
      <PageRequestHeadersEditor
        value={action.headers ?? []}
        onChange={(headers) => onChange({ ...action, headers: headers.length > 0 ? headers : undefined })}
      />
    </div>
    {/* 请求体区块：按需开启，仅 POST / PUT / PATCH / DELETE / OPTIONS 生效。 */}
    <div className="rounded-md border border-border">
      <div className="flex items-center justify-between gap-3 bg-muted/40 px-3 py-2">
        <Label className="flex items-center gap-1.5 text-xs font-medium" htmlFor={bodySwitchId}>
          {t('ruleEditor.modifyRequestActionEditor.bodySectionLabel')}
        </Label>
        <Switch id={bodySwitchId} checked={bodyEnabled} onCheckedChange={toggleBody} />
      </div>
      {action.body && (
        <div className="space-y-3 border-t border-border p-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground" htmlFor={sourceModeId}>{t('ruleEditor.requestBodyActionEditor.sourceModeLabel')}</Label>
              <Select value={action.body.sourceMode} onValueChange={changeSourceMode}><SelectTrigger id={sourceModeId}><SelectValue /></SelectTrigger><SelectContent>{Object.values(RequestBodySourceMode).map((mode) => <SelectItem key={mode} value={mode}>{labels.REQUEST_BODY_SOURCE_MODE_LABELS[mode]}</SelectItem>)}</SelectContent></Select>
            </div>
            {/* 动态生成时整段请求体由函数返回，深合并 / 整体替换无从谈起，连标签一起收起 */}
            {action.body.sourceMode === RequestBodySourceMode.Static && <div className="space-y-1">
              <Label className="text-xs text-muted-foreground" htmlFor={bodyModeId}>{t('ruleEditor.requestBodyActionEditor.modeLabel')}</Label>
              <Select value={action.body.mode} onValueChange={(value) => updateBody({ ...action.body!, mode: value as RequestBodyMode })}><SelectTrigger id={bodyModeId}><SelectValue /></SelectTrigger><SelectContent>{Object.values(RequestBodyMode).map((mode) => <SelectItem key={mode} value={mode}>{labels.REQUEST_BODY_MODE_LABELS[mode]}</SelectItem>)}</SelectContent></Select>
            </div>}
          </div>
          <CodeEditor
            language={action.body.sourceMode === RequestBodySourceMode.Dynamic ? 'javascript' : 'json'}
            disabled={disabled}
            value={action.body.sourceMode === RequestBodySourceMode.Dynamic ? action.body.functionCode ?? '' : action.body.content}
            onChange={(next) => updateBody(action.body!.sourceMode === RequestBodySourceMode.Dynamic ? { ...action.body!, functionCode: next } : { ...action.body!, content: next })}
            headerEnd={action.body.sourceMode === RequestBodySourceMode.Static ? <DynamicVariableHint /> : undefined}
          />
          <p className="text-xs text-muted-foreground">{t('ruleEditor.requestBodyActionEditor.hint')}</p>
        </div>
      )}
    </div>
  </div>;
}

/** 脚本注入参数编辑器。 */
function InsertScriptActionEditor({ action, disabled = false, onChange }: { action: Extract<RuleAction, { type: RuleActionType.InsertScript }>; disabled?: boolean; onChange: (action: RuleAction) => void; }) {
  const { t } = useTranslation();
  /** 各枚举展示名映射。 */
  const labels = getLabels(t);
  /** 控件 DOM ID 前缀，避免批量嵌入多实例时出现重复 ID。 */
  const fieldIdPrefix = useId();
  /** 代码类型选择器 DOM ID。 */
  const codeTypeId = `${fieldIdPrefix}-code-type`;
  /** 注入时机选择器 DOM ID。 */
  const timingId = `${fieldIdPrefix}-timing`;
  return <div className="space-y-3"><div className="grid grid-cols-2 gap-3">
    <div className="space-y-1">
      <Label className="text-xs text-muted-foreground" htmlFor={codeTypeId}>{t('ruleEditor.insertScriptActionEditor.codeTypeLabel')}</Label>
      <Select value={action.codeType} onValueChange={(value) => onChange({ ...action, codeType: value as InsertScriptCodeType })}><SelectTrigger id={codeTypeId}><SelectValue /></SelectTrigger><SelectContent>{Object.values(InsertScriptCodeType).map((codeType) => <SelectItem key={codeType} value={codeType}>{labels.INSERT_SCRIPT_CODE_TYPE_LABELS[codeType]}</SelectItem>)}</SelectContent></Select>
    </div>
    <div className="space-y-1">
      <Label className="text-xs text-muted-foreground" htmlFor={timingId}>{t('ruleEditor.insertScriptActionEditor.timingLabel')}</Label>
      <Select value={action.timing} onValueChange={(value) => onChange({ ...action, timing: value as InsertScriptTiming })}><SelectTrigger id={timingId}><SelectValue /></SelectTrigger><SelectContent>{Object.values(InsertScriptTiming).map((timing) => <SelectItem key={timing} value={timing}>{labels.INSERT_SCRIPT_TIMING_LABELS[timing]}</SelectItem>)}</SelectContent></Select>
    </div>
  </div><CodeEditor language={action.codeType === InsertScriptCodeType.Css ? 'css' : 'javascript'} disabled={disabled} value={action.code} onChange={(next) => onChange({ ...action, code: next })} /></div>;
}
