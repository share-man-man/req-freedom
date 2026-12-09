import type { DnrRuleActionType } from '../enums/dnr';
import type {
  BodyMatchType,
  DynamicVariableName,
  HeaderOperation,
  HttpMethod,
  InsertScriptCodeType,
  InsertScriptTiming,
  MatchType,
  MockBodyType,
  MockResponseDelivery,
  MockResponseMode,
  NetworkThrottlePreset,
  RequestBodyMode,
  RequestBodySourceMode,
  RuleActionType,
  RuleExecutionChannel,
  RuleScopeType,
  SseEndBehavior,
  SseSendMode,
} from '../enums/rule';
import type { MigrationWarningCode } from '../enums/validation';
import type { DnrNativeRule } from './dnr';

/**
 * 单个内置动态变量的展示元数据，供编辑器列出与插入占位符。
 *
 * label / description 为语言无关的展示文案，由使用方（UI 层）按 i18n key 翻译，
 * key 固定为 `dynamicVariable.<name>.label` / `dynamicVariable.<name>.description`。
 */
export interface DynamicVariableMeta {
  /** 变量名 */
  name: DynamicVariableName;
  /** 可直接复制使用的占位符示例（带参数变量含默认参数） */
  placeholder: string;
  /** 一个示例输出值，帮助用户预期结果（数值 / 时间戳等，语言无关，无需翻译） */
  example: string;
}

/** 单个网络档位的传输参数。 */
export interface NetworkThrottleSettings {
  /** 往返延迟（毫秒） */
  latencyMs: number;
  /** 下行带宽（千比特/秒） */
  downloadKbps: number;
  /** 上行带宽（千比特/秒） */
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

/** 返回值 Mock 规则。 */
export interface MockResponseAction {
  /** 动作类型。 */
  type: RuleActionType.MockResponse;
  /** 响应体生成方式：静态文本 / 动态 JavaScript 函数 */
  mode: MockResponseMode;
  /** 响应交付方式；缺省为一次性交付，兼容历史规则。SSE 仅支持静态 Mock。 */
  delivery?: MockResponseDelivery;
  /** 响应状态码 */
  statusCode: number;
  /** 可选的 HTTP 状态说明；HAR 导入时保留原始 statusText，缺省为空字符串 */
  statusText?: string;
  /** 附加响应头 */
  responseHeaders?: Record<string, string>;
  /** 静态模式下响应体的内容类型；决定编辑器高亮与默认 Content-Type（缺省 JSON，向后兼容旧数据） */
  bodyType?: MockBodyType;
  /** 静态模式下的响应体（字符串形式，JSON 请自行序列化） */
  body: string;
  /** 动态模式下的 JavaScript 函数体；可使用 req 入参并返回任意响应值 */
  functionCode?: string;
  /**
   * 是否先发出真实请求，再把真实响应交给动态函数改写（「基于真实响应」模式）。
   *
   * 缺省或 false 时 Mock 是短路的：不产生任何真实网络请求，响应完全由规则构造。
   * 置为 true 时改为包装语义，动态函数额外获得 `res` 快照，状态码一律沿用真实响应；
   * 若配置了 `responseHeaders`，会叠加覆盖或追加到真实响应头之上（规则自身的 `statusCode` / `statusText` 不再参与）。
   * 仅 `MockResponseMode.Dynamic` 有效——静态模式下发真实请求再整体丢弃没有意义。
   */
  passthrough?: boolean;
  /** SSE 模式下按顺序发送的事件列表。 */
  sseEvents?: SseEvent[];
  /** SSE 事件发送完毕后的行为；缺省关闭。 */
  sseEndBehavior?: SseEndBehavior;
  /** SSE 事件发送方式；缺省为自动发送，以兼容已有规则。 */
  sseSendMode?: SseSendMode;
  /** 返回前的额外延迟（毫秒） */
  delayMs?: number;
}

/** 延迟模拟规则。 */
export interface DelayAction {
  /** 动作类型。 */
  type: RuleActionType.Delay;
  /** 网络档位。 */
  throttlePreset: NetworkThrottlePreset;
  /** 往返延迟（毫秒）；仅自定义档位使用。 */
  latencyMs: number;
  /** 内部下行带宽（千比特/秒）；仅自定义档位使用，0 表示不限制。UI 按 kB/s 展示。 */
  downloadKbps: number;
  /** 内部上行带宽（千比特/秒）；仅自定义档位使用，0 表示不限制。UI 按 kB/s 展示。 */
  uploadKbps: number;
}

/**
 * 脚本 / 样式注入规则
 *
 * 按页面 URL 命中，向页面注入自定义 JS 或 CSS。走页面补丁通道（MAIN world），
 * 匹配的是顶层文档 URL 而非单个请求。
 */
export interface InsertScriptAction {
  /** 动作类型。 */
  type: RuleActionType.InsertScript;
  /** 注入代码的类型（JS / CSS） */
  codeType: InsertScriptCodeType;
  /** 注入时机（document_start / document_end） */
  timing: InsertScriptTiming;
  /** 要注入的代码内容 */
  code: string;
}

/** 页面补丁请求改写中的单条请求头修改项。 */
export interface RequestHeaderModification {
  /** 操作类型（设置 / 追加 / 移除） */
  operation: HeaderOperation;
  /** 请求头名称 */
  header: string;
  /** 请求头值（Remove 操作时可省略） */
  value?: string;
}

/** 页面补丁请求改写中的请求体配置。 */
export interface RequestBodyModification {
  /** 内容来源：静态文本 / 动态 JavaScript 函数 */
  sourceMode: RequestBodySourceMode;
  /** 静态内容的改写模式：整体替换 / JSON 深合并；动态模式下保留以兼容旧配置但不参与执行 */
  mode: RequestBodyMode;
  /** 静态内容：Replace 模式为新的请求体文本；MergeJson 模式为要深合并进原请求体的 JSON 文本 */
  content: string;
  /** 动态模式下的 JavaScript 函数体；可使用 req 入参并返回最终请求体 */
  functionCode?: string;
}

/**
 * 请求改写规则（页面补丁请求侧）
 *
 * 在真实请求发出前改写请求头和/或请求体。走页面补丁通道（MAIN world），仅作用于页面脚本
 * 发起的 fetch / 异步 XHR；浏览器原生请求（页面导航、静态资源）不在作用范围内。
 * `headers` 与 `body` 至少配置一项。
 */
export interface ModifyRequestAction {
  /** 动作类型。 */
  type: RuleActionType.ModifyRequest;
  /** 可选的请求头修改项列表；缺省或空数组表示不改写请求头 */
  headers?: RequestHeaderModification[];
  /** 可选的请求体改写配置；缺省表示不改写请求体（GET / HEAD 自动跳过） */
  body?: RequestBodyModification;
}

/** 页面补丁通道支持的动作类型联合（100% 保持 v4 语义）。 */
export type PagePatchActionType =
  | RuleActionType.MockResponse
  | RuleActionType.Delay
  | RuleActionType.InsertScript
  | RuleActionType.ModifyRequest;

/** 页面补丁规则内可组合的具体动作。 */
export type PagePatchAction =
  | MockResponseAction
  | DelayAction
  | InsertScriptAction
  | ModifyRequestAction;

/** 命中日志统一记录的动作类型联合（6 种 DNR 原生动作 + 4 种页面补丁动作）。 */
export type RuleHitAction = DnrRuleActionType | PagePatchActionType;

/**
 * 请求体匹配条件
 *
 * 在 URL 与方法之外，按请求体内容进一步收敛命中范围。仅页面补丁通道能读取请求体，
 * 因此该条件只对页面补丁规则生效；DNR 规则携带该字段时运行时会忽略它。
 */
export interface BodyMatcher {
  /** 请求体匹配方式 */
  type: BodyMatchType;
  /** 匹配值：Contains 为子串、Regex 为正则、GraphQlOperation 为 operationName */
  value: string;
}

/**
 * 作用域内的单个目标对象
 *
 * 记录浏览器运行时的数字 ID 与选择时的展示标签：运行时匹配只依赖 id，label 仅供 UI 展示与失效标注。
 * tab / window / tabGroup 的 ID 都是会话级的，浏览器重启后即失效——对安全用途而言这是 fail-closed 的，
 * 失效后规则不再命中，不会把敏感请求误发出去。
 */
export interface ScopeTarget {
  /** 目标对象的浏览器运行时数字 ID（tabId / windowId / tabGroup id） */
  id: number;
  /** 选择时记录的展示标签（标签页标题 / 窗口名 / 分组名），仅用于 UI 展示 */
  label: string;
}

/**
 * 规则作用域条件
 *
 * 在 URL / 方法 / 请求体之外，把规则的生效范围限定到具体的浏览器上下文。
 * 缺省或 `type` 为 AllTabs 时不限制作用范围（等价于历史行为）。
 */
export interface RuleScope {
  /** 作用域类型 */
  type: RuleScopeType;
  /** 目标对象列表；AllTabs 时为空数组 */
  targets: ScopeTarget[];
}

/**
 * 作用域匹配所需的运行时上下文
 *
 * 由页面补丁通道的桥接脚本从自身标签解析得到；字段缺省（如 background 尚未回传上下文）时，
 * 只应命中 AllTabs 规则，避免作用域规则在上下文未知时误生效。
 */
export interface ScopeContext {
  /** 当前标签页 ID */
  tabId?: number;
  /** 当前标签所在窗口 ID */
  windowId?: number;
  /** 当前标签所属标签组 ID；未归组时为浏览器的 chrome.tabGroups.TAB_GROUP_ID_NONE（-1） */
  groupId?: number;
}

/** 网络层（Chrome declarativeNetRequest）规则：1 规则严格对应 1 条原生 DNR 规则。 */
export interface DnrRule extends BaseRule {
  /** 执行通道判别字段。 */
  channel: RuleExecutionChannel.Dnr;
  /** 与 `chrome.declarativeNetRequest.Rule` 1:1 对应的纯数据配置。 */
  dnr: DnrNativeRule;
}

/** 页面补丁（MAIN world）规则；持久化字段与 v4 完全一致，零改动兼容。 */
export interface PagePatchRule extends BaseRule {
  /** 执行通道判别字段。 */
  channel: RuleExecutionChannel.PagePatch;
  /** URL 匹配方式。 */
  matchType: MatchType;
  /** URL 匹配模式（子串 / 完整 URL / 通配符 / 正则，取决于 `matchType`）。 */
  pattern: string;
  /** 允许命中的 HTTP 方法；空数组表示全部方法。 */
  methods: HttpMethod[];
  /** 可选的请求体匹配条件；缺省表示不按请求体收敛。 */
  bodyMatch?: BodyMatcher;
  /** 可选的作用域条件；缺省或 `AllTabs` 表示不限制生效范围。 */
  scope?: RuleScope;
  /** 命中后依次执行的页面补丁动作。 */
  actions: PagePatchAction[];
}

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
    };

/**
 * 规则分组：一组规则的收纳容器，可整组启停
 *
 * 分组是存储的顶层文档模型：规则嵌套在分组内，数组顺序即展示与匹配顺序。
 * 一条规则最终是否生效，取决于「全局开关 && 分组 enabled && 规则 enabled」三者同时为真。
 */
export interface RuleGroup {
  /** 分组唯一 ID */
  id: string;
  /** 分组名称（展示用） */
  name: string;
  /** 分组是否启用；关闭后组内所有规则一律不生效 */
  enabled: boolean;
  /** 最近一次修改分组或其内部规则的时间（ISO 8601） */
  updatedAt: string;
  /** 组内规则列表（数组顺序即展示与匹配顺序） */
  rules: Rule[];
}

/**
 * 可移植的插件配置文件。
 *
 * `schemaVersion` 让后续存储模型变更可通过迁移兼容，而不会把版本差异隐含在规则数据中。
 */
export interface ConfigurationExport {
  /** 配置文件 schema 版本 */
  schemaVersion: number;
  /** 导出时间（ISO 8601） */
  exportedAt: string;
  /** 全局规则开关 */
  enabled: boolean;
  /** 按顺序保存的全部规则分组 */
  groups: RuleGroup[];
}
