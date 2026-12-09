import type { DnrRuleActionType } from '../enums/dnr';
import type {
  BodyMatchType,
  DynamicVariableName,
  HttpMethod,
  InsertScriptCodeType,
  InsertScriptTiming,
  MatchType,
  MockBodyType,
  MockResponseDelivery,
  MockResponseMode,
  NetworkThrottlePreset,
  PagePatchTarget,
  RequestBodyMode,
  RequestBodySourceMode,
  RuleActionType,
  RuleExecutionChannel,
  RuleScopeType,
  SseEndBehavior,
  SseSendMode,
} from '../enums/rule';
import type { MigrationWarningCode } from '../enums/validation';
import type { DnrModifyHeaderInfo, DnrNativeRule } from './dnr';

/**
 * 单个内置动态变量的展示元数据，供编辑器列出与插入占位符。
 *
 * label / description 为语言无关的展示文案，由使用方（UI 层）按 i18n key 翻译，
 * key 固定为 `dynamicVariable.<name>.label` / `dynamicVariable.<name>.description`。
 */
export interface DynamicVariableMeta {
  /** 变量名。 */
  name: DynamicVariableName;
  /** 可直接复制使用的占位符示例（带参数变量含默认参数）。 */
  placeholder: string;
  /** 一个示例输出值，帮助用户预期结果（数值 / 时间戳等，语言无关，无需翻译）。 */
  example: string;
}

/** 单个网络档位的传输参数。 */
export interface NetworkThrottleSettings {
  /** 往返延迟（毫秒）。 */
  latencyMs: number;
  /** 下行带宽（千比特/秒）。 */
  downloadKbps: number;
  /** 上行带宽（千比特/秒）。 */
  uploadKbps: number;
}

/** 所有规则的公共业务元信息（不包含任何通道专属匹配或动作字段）。 */
export interface BaseRule {
  /** 业务规则唯一 ID（UUID 字符串，跨分组唯一；与 DNR 数字 ID 解耦）。 */
  id: string;
  /** 规则名称（展示用）。 */
  name: string;
  /** 是否启用。 */
  enabled: boolean;
}

/** SSE Mock 中按顺序发送的一条事件。 */
export interface SseEvent {
  /** 自定义事件名；缺省时派发 message 事件。 */
  event?: string;
  /** 事件数据；多行内容会编码为多条 data 字段。 */
  data: string;
  /** 可选的事件 ID；EventSource 重连时可用于恢复进度。 */
  id?: string;
  /** 可选的浏览器重连等待时间（毫秒）。 */
  retryMs?: number;
  /** 发送本事件前等待的时间（毫秒）；缺省时使用默认延迟。 */
  delayMs?: number;
}

/** 所有返回值 Mock 动作共享的公共字段。 */
interface MockResponseActionBase {
  /** 动作类型。 */
  type: RuleActionType.MockResponse;
  /** 可选附加响应头；`passthrough: true` 时叠加覆盖到真实响应头上。 */
  responseHeaders?: Record<string, string>;
}

/** 静态一次性返回值 Mock 动作（短路真实请求）。 */
interface StaticBufferedMockResponseAction extends MockResponseActionBase {
  /** 响应交付方式：一次性交付完整响应体。 */
  delivery: MockResponseDelivery.Buffered;
  /** 响应体生成方式：静态文本。 */
  mode: MockResponseMode.Static;
  /** HTTP 响应状态码（200–599 整数）。 */
  statusCode: number;
  /** 可选的 HTTP 状态说明（HAR 导入时保留，高级字段）。 */
  statusText?: string;
  /** 静态响应体的内容类型；决定编辑器高亮与默认 Content-Type。 */
  bodyType: MockBodyType;
  /** 静态响应体文本（JSON 请自行序列化，支持内置动态变量占位符）。 */
  body: string;
}

/** 动态一次性返回值 Mock 动作（短路真实请求，不携带真实响应快照）。 */
interface DynamicBufferedMockResponseAction extends MockResponseActionBase {
  /** 响应交付方式：一次性交付完整响应体。 */
  delivery: MockResponseDelivery.Buffered;
  /** 响应体生成方式：动态 JavaScript 函数。 */
  mode: MockResponseMode.Dynamic;
  /** 是否基于真实响应改写；短路模式省略或为 `false`。 */
  passthrough?: false;
  /** HTTP 响应状态码（200–599 整数）。 */
  statusCode: number;
  /** 可选的 HTTP 状态说明（高级字段）。 */
  statusText?: string;
  /** 动态 JavaScript 函数体；接收 `req` 入参并返回任意响应值。 */
  functionCode: string;
}

/** 基于真实响应的动态 Mock 动作（先发真实请求，状态码与状态说明沿用真实响应）。 */
export interface DynamicPassthroughMockResponseAction extends MockResponseActionBase {
  /** 响应交付方式：一次性交付完整响应体。 */
  delivery: MockResponseDelivery.Buffered;
  /** 响应体生成方式：动态 JavaScript 函数。 */
  mode: MockResponseMode.Dynamic;
  /** 开启基于真实响应包装语义，动态函数额外获得 `res` 快照。 */
  passthrough: true;
  /** 动态 JavaScript 函数体；接收 `(req, res)` 入参并返回改写后的响应值。 */
  functionCode: string;
}

/** 自动发送模式的 SSE 流式 Mock 动作（固定 HTTP 200）。 */
export interface AutoSseMockResponseAction extends MockResponseActionBase {
  /** 响应交付方式：按 Server-Sent Events 协议逐事件交付。 */
  delivery: MockResponseDelivery.Sse;
  /** SSE 事件发送方式：按事件延迟自动发送。 */
  sseSendMode: SseSendMode.Auto;
  /** 按顺序发送的非空事件列表。 */
  sseEvents: SseEvent[];
  /** SSE 事件发送完毕后的行为。 */
  sseEndBehavior: SseEndBehavior;
}

/** 手动单步发送模式的 SSE 流式 Mock 动作（固定 HTTP 200，不支持循环）。 */
export interface ManualSseMockResponseAction extends MockResponseActionBase {
  /** 响应交付方式：按 Server-Sent Events 协议逐事件交付。 */
  delivery: MockResponseDelivery.Sse;
  /** SSE 事件发送方式：建立连接后等待用户逐条发送。 */
  sseSendMode: SseSendMode.Manual;
  /** 按顺序预设的非空事件列表。 */
  sseEvents: SseEvent[];
  /** SSE 事件发送完毕后的行为（手动模式仅支持关闭或保持打开）。 */
  sseEndBehavior: Exclude<SseEndBehavior, SseEndBehavior.Loop>;
}

/** 动态 Mock 响应动作（含短路与基于真实响应改写）。 */
export type DynamicMockResponseAction =
  | DynamicBufferedMockResponseAction
  | DynamicPassthroughMockResponseAction;

/** SSE 流式 Mock 响应动作（含自动与手动单步模式）。 */
export type SseMockResponseAction = AutoSseMockResponseAction | ManualSseMockResponseAction;

/** 返回值 Mock 动作（按 `delivery` / `mode` / `passthrough` / `sseSendMode` 严格判别）。 */
export type MockResponseAction =
  | StaticBufferedMockResponseAction
  | DynamicBufferedMockResponseAction
  | DynamicPassthroughMockResponseAction
  | AutoSseMockResponseAction
  | ManualSseMockResponseAction;

/** 预设档位网络限速动作（参数固定读取 `NETWORK_THROTTLE_PRESET_SETTINGS`）。 */
interface PresetDelayAction {
  /** 动作类型。 */
  type: RuleActionType.Delay;
  /** 预设网络档位。 */
  throttlePreset: Exclude<NetworkThrottlePreset, NetworkThrottlePreset.Custom>;
}

/** 自定义参数网络限速动作（带宽内部沿用 kbps，UI 按 kB/s 展示，1 kB/s = 8 kbps）。 */
interface CustomDelayAction extends NetworkThrottleSettings {
  /** 动作类型。 */
  type: RuleActionType.Delay;
  /** 自定义网络档位。 */
  throttlePreset: NetworkThrottlePreset.Custom;
}

/** 延迟模拟动作（非自定义预设不再携带被运行时忽略的延迟与带宽数值）。 */
export type DelayAction = PresetDelayAction | CustomDelayAction;

/**
 * 脚本 / 样式注入动作。
 *
 * 按顶层文档 URL 命中，向页面注入自定义 JS 或 CSS（仅用于 `PagePatchTarget.Document`）。
 */
export interface InsertScriptAction {
  /** 动作类型。 */
  type: RuleActionType.InsertScript;
  /** 注入代码的类型（JS / CSS）。 */
  codeType: InsertScriptCodeType;
  /** 注入时机（`document_start` / `document_end`）。 */
  timing: InsertScriptTiming;
  /** 要注入的代码内容。 */
  code: string;
}

/** 页面补丁请求改写中的单条请求头修改项（与 DNR 共用判别联合：`remove` 禁填 `value`，`set`/`append` 必填 `value`）。 */
export type RequestHeaderModification = DnrModifyHeaderInfo;

/** 静态请求体改写配置。 */
export interface StaticRequestBodyModification {
  /** 内容来源：静态文本。 */
  sourceMode: RequestBodySourceMode.Static;
  /** 改写模式：整体替换 / JSON 深合并。 */
  mode: RequestBodyMode;
  /** 静态内容：`replace` 为新的请求体文本；`merge-json` 为要深合并进原请求体的 JSON 文本。 */
  content: string;
}

/** 动态请求体改写配置。 */
export interface DynamicRequestBodyModification {
  /** 内容来源：动态 JavaScript 函数。 */
  sourceMode: RequestBodySourceMode.Dynamic;
  /** 动态 JavaScript 函数体；接收 `req` 入参并返回最终请求体。 */
  functionCode: string;
}

/** 页面补丁请求改写中的请求体配置（按 `sourceMode` 严格判别）。 */
export type RequestBodyModification =
  | StaticRequestBodyModification
  | DynamicRequestBodyModification;

/**
 * 请求改写动作（页面补丁请求侧）。
 *
 * 在真实请求发出前改写请求头和/或请求体。走页面补丁通道（MAIN world），仅作用于页面脚本
 * 发起的 fetch / 异步 XHR；`headers`（非空）与 `body` 至少配置一项。
 */
export interface ModifyRequestAction {
  /** 动作类型。 */
  type: RuleActionType.ModifyRequest;
  /** 可选的请求头修改项列表；指定时不可为空数组。 */
  headers?: RequestHeaderModification[];
  /** 可选的请求体改写配置；缺省表示不改写请求体（GET / HEAD 自动跳过）。 */
  body?: RequestBodyModification;
}

/** 请求级页面补丁支持的动作类型联合（可同规则组合）。 */
export type PagePatchRequestActionType =
  | RuleActionType.MockResponse
  | RuleActionType.Delay
  | RuleActionType.ModifyRequest;

/** 请求级页面补丁可组合的具体动作。 */
export type PagePatchRequestAction = MockResponseAction | DelayAction | ModifyRequestAction;

/** 页面补丁通道支持的全部动作类型联合（含文档级脚本注入）。 */
export type PagePatchActionType = PagePatchRequestActionType | RuleActionType.InsertScript;

/** 页面补丁通道的全部具体动作联合。 */
export type PagePatchAction = PagePatchRequestAction | InsertScriptAction;

/** 命中日志统一记录的动作类型联合（6 种 DNR 原生动作 + 4 种页面补丁动作）。 */
export type RuleHitAction = DnrRuleActionType | PagePatchActionType;

/**
 * 请求体匹配条件。
 *
 * 在 URL 与方法之外，按请求体内容进一步收敛命中范围。仅请求级页面补丁可读取请求体。
 */
export interface BodyMatcher {
  /** 请求体匹配方式。 */
  type: BodyMatchType;
  /** 匹配值：Contains 为子串、Regex 为正则、GraphQlOperation 为 operationName。 */
  value: string;
}

/**
 * 作用域内的单个目标对象。
 *
 * 记录浏览器运行时的数字 ID 与选择时的展示标签：运行时匹配只依赖 id，label 仅供 UI 展示与失效标注。
 * tab / window / tabGroup 的 ID 都是会话级的，浏览器重启后即失效（fail-closed）。
 */
export interface ScopeTarget {
  /** 目标对象的浏览器运行时数字 ID（tabId / windowId / tabGroup id）。 */
  id: number;
  /** 选择时记录的展示标签（标签页标题 / 窗口名 / 分组名），仅用于 UI 展示。 */
  label: string;
}

/**
 * 规则作用域条件。
 *
 * 缺省或 `type` 为 AllTabs 时不限制作用范围。
 */
export interface RuleScope {
  /** 作用域类型。 */
  type: RuleScopeType;
  /** 目标对象列表；AllTabs 时为空数组。 */
  targets: ScopeTarget[];
}

/**
 * 作用域匹配所需的运行时上下文。
 *
 * 字段缺省（如 background 尚未回传上下文）时，只命中未限定作用域的规则。
 */
export interface ScopeContext {
  /** 当前标签页 ID。 */
  tabId?: number;
  /** 当前标签所在窗口 ID。 */
  windowId?: number;
  /** 当前标签所属标签组 ID；未归组时为 `chrome.tabGroups.TAB_GROUP_ID_NONE`（-1）。 */
  groupId?: number;
}

/** 文档级页面补丁的匹配条件（按顶层文档 URL 匹配，不含 `methods` 与 `bodyMatch`）。 */
export interface PagePatchDocumentCondition {
  /** URL 匹配方式。 */
  matchType: MatchType;
  /** URL 匹配模式（子串 / 完整 URL / 通配符 / 正则，取决于 `matchType`）。 */
  pattern: string;
  /** 可选的作用域条件；缺省表示不限制生效范围。 */
  scope?: RuleScope;
}

/** 请求级页面补丁的匹配条件。 */
export interface PagePatchRequestCondition extends PagePatchDocumentCondition {
  /** 允许命中且去重的大写 HTTP 方法列表；省略表示全部方法，指定时不可为空数组。 */
  methods?: HttpMethod[];
  /** 可选的请求体匹配条件；缺省表示不按请求体收敛。 */
  bodyMatch?: BodyMatcher;
}

/** 请求级页面补丁纯数据配置（拦截 fetch / XHR / EventSource，支持多动作组合）。 */
export interface RequestPagePatch {
  /** 补丁作用目标：页面网络请求。 */
  target: PagePatchTarget.Request;
  /** 请求匹配条件。 */
  condition: PagePatchRequestCondition;
  /** 命中后执行的非空动作列表（同类动作不可重复）。 */
  actions: PagePatchRequestAction[];
}

/** 文档级页面补丁纯数据配置（按顶层文档 URL 注入 JS / CSS）。 */
interface DocumentPagePatch {
  /** 补丁作用目标：顶层文档。 */
  target: PagePatchTarget.Document;
  /** 文档 URL 匹配条件。 */
  condition: PagePatchDocumentCondition;
  /** 命中后执行的单个脚本 / 样式注入动作。 */
  action: InsertScriptAction;
}

/** 与落盘 JSON 1:1 对应的页面补丁纯数据配置（按 `target` 严格判别）。 */
export type PagePatchConfig = RequestPagePatch | DocumentPagePatch;

/** 网络层（Chrome declarativeNetRequest）规则：1 规则严格对应 1 条原生 DNR 规则。 */
export interface DnrRule extends BaseRule {
  /** 执行通道判别字段。 */
  channel: RuleExecutionChannel.Dnr;
  /** 与 `chrome.declarativeNetRequest.Rule` 1:1 对应的纯数据配置。 */
  dnr: DnrNativeRule;
}

/** 请求级页面补丁规则。 */
export interface RequestPagePatchRule extends BaseRule {
  /** 执行通道判别字段。 */
  channel: RuleExecutionChannel.PagePatch;
  /** 请求级页面补丁纯数据配置。 */
  pagePatch: RequestPagePatch;
}

/** 文档级页面补丁规则（脚本 / 样式注入）。 */
export interface DocumentPagePatchRule extends BaseRule {
  /** 执行通道判别字段。 */
  channel: RuleExecutionChannel.PagePatch;
  /** 文档级页面补丁纯数据配置。 */
  pagePatch: DocumentPagePatch;
}

/** 页面补丁（MAIN world）规则（按 `pagePatch.target` 区分请求补丁与文档注入）。 */
export type PagePatchRule = RequestPagePatchRule | DocumentPagePatchRule;

/** 统一规则判别联合。 */
export type Rule = DnrRule | PagePatchRule;

/** 存储迁移或旧版配置导入过程中产生的结构化非阻塞提醒。 */
export type MigrationWarning =
  | {
      /** 旧版多动作 DNR 规则已拆分为多条相邻 `DnrRule`。 */
      code: MigrationWarningCode.DnrMultiActionSplit;
      /** 原规则业务 ID。 */
      sourceRuleId: string;
      /** 拆分后生成的全部规则业务 ID（含保留原 ID 的首条）。 */
      generatedRuleIds: string[];
    }
  | {
      /** 旧版 `window` / `tab-group` 作用域 DNR 规则已 fail-closed 停用。 */
      code: MigrationWarningCode.DnrScopeWindowOrGroupDisabled;
      /** 规则业务 ID。 */
      ruleId: string;
      /** 原作用域类型。 */
      scopeType: RuleScopeType.Window | RuleScopeType.TabGroup;
    }
  | {
      /** 旧版 DNR 规则异常携带的 `bodyMatch` 已被剥离。 */
      code: MigrationWarningCode.DnrBodyMatchStripped;
      /** 规则业务 ID。 */
      ruleId: string;
    }
  | {
      /** 旧版 DNR `wildcard` 规则迁移为未锚定的 `urlFilter` 子串语义。 */
      code: MigrationWarningCode.DnrWildcardSubstringSemantics;
      /** 规则业务 ID。 */
      ruleId: string;
      /** 原始匹配模式。 */
      pattern: string;
    }
  | {
      /** 旧版 DNR 规则匹配模式以 `||*` 开头，Chrome DNR 拒绝该前缀。 */
      code: MigrationWarningCode.DnrUrlFilterInvalidPrefix;
      /** 规则业务 ID。 */
      ruleId: string;
      /** 原始匹配模式。 */
      pattern: string;
    }
  | {
      /** 旧版 DNR 规则匹配模式包含非 ASCII 字符。 */
      code: MigrationWarningCode.DnrPatternNonAscii;
      /** 规则业务 ID。 */
      ruleId: string;
      /** 原始匹配模式。 */
      pattern: string;
    }
  | {
      /** 旧版 DNR 字符串字段包含 `{{...}}` 动态变量占位符，已按字面量保留。 */
      code: MigrationWarningCode.DnrDynamicVariablesRemoved;
      /** 规则业务 ID。 */
      ruleId: string;
      /** 命中动态变量占位符的字段路径列表。 */
      fields: string[];
    }
  | {
      /** v5 配置中的 `domains` / `excludedDomains` 已自动迁移至新字段。 */
      code: MigrationWarningCode.DnrDeprecatedDomainsMigrated;
      /** 规则业务 ID。 */
      ruleId: string;
    }
  | {
      /** 旧版页面补丁 Mock 动作中的 `delayMs` 已合并或转换为同规则的 `delay` 动作。 */
      code: MigrationWarningCode.PagePatchMockDelayMigrated;
      /** 规则业务 ID。 */
      ruleId: string;
      /** 迁移的延迟毫秒数。 */
      delayMs: number;
    };

/**
 * 规则分组：一组规则的收纳容器，可整组启停。
 *
 * 分组是存储的顶层文档模型：规则嵌套在分组内，数组顺序即展示与匹配顺序。
 * 一条规则最终是否生效，取决于「全局开关 && 分组 enabled && 规则 enabled」三者同时为真。
 */
export interface RuleGroup {
  /** 分组唯一 ID。 */
  id: string;
  /** 分组名称（展示用）。 */
  name: string;
  /** 分组是否启用；关闭后组内所有规则一律不生效。 */
  enabled: boolean;
  /** 最近一次修改分组或其内部规则的时间（ISO 8601）。 */
  updatedAt: string;
  /** 组内规则列表（数组顺序即展示与匹配顺序）。 */
  rules: Rule[];
}

/**
 * 可移植的插件配置文件。
 *
 * `schemaVersion` 让后续存储模型变更可通过迁移兼容，而不会把版本差异隐含在规则数据中。
 */
export interface ConfigurationExport {
  /** 配置文件 schema 版本。 */
  schemaVersion: number;
  /** 导出时间（ISO 8601）。 */
  exportedAt: string;
  /** 全局规则开关。 */
  enabled: boolean;
  /** 按顺序保存的全部规则分组。 */
  groups: RuleGroup[];
}
