import type {
  BodyMatcher,
  HeaderOperation,
  HttpMethod,
  InsertScriptAction,
  MatchType,
  MockBodyType,
  MockResponseDelivery,
  MockResponseMode,
  NetworkThrottlePreset,
  RequestBodyMode,
  RequestBodySourceMode,
  RuleActionType,
  RuleScope,
  SseEndBehavior,
  SseEvent,
  SseSendMode,
} from '@req-freedom/shared';
import { isPlainRecord, RuleExecutionChannel } from '@req-freedom/shared';

/** 历史 v2–v5 平铺页面补丁规则上的旧字段名集合（v6 页面补丁规则严禁携带）。 */
export const LEGACY_PAGE_PATCH_FLAT_FIELDS = [
  'matchType',
  'pattern',
  'methods',
  'actions',
  'bodyMatch',
  'scope',
] as const;

/** 历史 v2–v5 页面补丁请求头修改项。 */
export interface LegacyPageRequestHeaderModification {
  /** 操作类型。 */
  operation: HeaderOperation;
  /** 请求头名称。 */
  header: string;
  /** 请求头值（`remove` 时可省略）。 */
  value?: string;
}

/** 历史 v2–v5 页面补丁请求体改写配置（宽接口）。 */
export interface LegacyPageRequestBodyModification {
  /** 内容来源。 */
  sourceMode: RequestBodySourceMode;
  /** 静态改写模式（动态模式下可能残留）。 */
  mode: RequestBodyMode;
  /** 静态内容（动态模式下可能残留）。 */
  content: string;
  /** 动态函数体。 */
  functionCode?: string;
}

/** 历史 v2–v5 返回值 Mock 动作（宽接口，含 `delayMs`）。 */
interface LegacyMockResponseAction {
  /** 动作类型。 */
  type: RuleActionType.MockResponse;
  /** 响应体生成方式。 */
  mode: MockResponseMode;
  /** 可选交付方式。 */
  delivery?: MockResponseDelivery;
  /** 响应状态码。 */
  statusCode: number;
  /** 可选 HTTP 状态说明。 */
  statusText?: string;
  /** 可选附加响应头。 */
  responseHeaders?: Record<string, string>;
  /** 可选静态响应体类型。 */
  bodyType?: MockBodyType;
  /** 静态响应体文本。 */
  body: string;
  /** 动态函数体。 */
  functionCode?: string;
  /** 可选基于真实响应开关。 */
  passthrough?: boolean;
  /** 可选 SSE 事件列表。 */
  sseEvents?: SseEvent[];
  /** 可选 SSE 结束行为。 */
  sseEndBehavior?: SseEndBehavior;
  /** 可选 SSE 发送方式。 */
  sseSendMode?: SseSendMode;
  /** 可选额外响应延迟（毫秒；迁移到 v6 时并入同规则 `delay` 动作）。 */
  delayMs?: number;
}

/** 历史 v2–v5 网络限速动作（所有预设均携带三项数值字段）。 */
interface LegacyDelayAction {
  /** 动作类型。 */
  type: RuleActionType.Delay;
  /** 网络档位。 */
  throttlePreset: NetworkThrottlePreset;
  /** 往返延迟（毫秒）。 */
  latencyMs: number;
  /** 下行带宽（kbps）。 */
  downloadKbps: number;
  /** 上行带宽（kbps）。 */
  uploadKbps: number;
}

/** 历史 v2–v5 请求改写动作。 */
interface LegacyModifyRequestAction {
  /** 动作类型。 */
  type: RuleActionType.ModifyRequest;
  /** 可选请求头修改项列表。 */
  headers?: LegacyPageRequestHeaderModification[];
  /** 可选请求体改写配置。 */
  body?: LegacyPageRequestBodyModification;
}

/** 历史 v2–v5 页面补丁动作联合。 */
export type LegacyPagePatchAction =
  | LegacyMockResponseAction
  | LegacyDelayAction
  | InsertScriptAction
  | LegacyModifyRequestAction;

/** 历史 v2–v5 平铺页面补丁规则结构（仅用于内部兼容导入与迁移）。 */
export interface LegacyPagePatchRule {
  /** 业务规则 ID。 */
  id: string;
  /** 规则名称。 */
  name: string;
  /** 是否启用。 */
  enabled: boolean;
  /** 执行通道（固定为 `page-patch`）。 */
  channel: RuleExecutionChannel.PagePatch;
  /** URL 匹配方式。 */
  matchType: MatchType;
  /** URL 匹配模式。 */
  pattern: string;
  /** 允许命中的大写 HTTP 方法；空数组表示全部方法。 */
  methods: HttpMethod[];
  /** 可选请求体匹配条件。 */
  bodyMatch?: BodyMatcher;
  /** 可选作用域条件。 */
  scope?: RuleScope;
  /** 历史动作列表。 */
  actions: LegacyPagePatchAction[];
}

/**
 * 判断未知规则记录是否为尚未迁移到 v6 `pagePatch` 结构的历史页面补丁规则。
 * @param value 存储或配置中的原始规则值
 * @returns 为历史平铺页面补丁规则时返回 `true`
 */
export function isLegacyPagePatchRuleRecord(value: unknown): value is Record<string, unknown> {
  return (
    isPlainRecord(value) &&
    value.channel === RuleExecutionChannel.PagePatch &&
    !('pagePatch' in value)
  );
}
