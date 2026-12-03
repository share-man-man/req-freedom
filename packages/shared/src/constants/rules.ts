import {
  DynamicVariableName,
  HttpMethod,
  MockBodyType,
  MockResponseDelivery,
  MockResponseMode,
  NetworkThrottlePreset,
  RequestBodySourceMode,
  RuleActionType,
} from '../enums/rule';
import type { DynamicVariableMeta, NetworkThrottleSettings } from '../types/rule';

/** 匹配全部 URL 使用的通配模式，两条执行通道均匹配所有 URL。 */
export const ALL_URLS_PATTERN = '*';

/** declarativeNetRequest 动态规则 ID 起始偏移，避免与其他来源的规则 ID 冲突。 */
export const DNR_RULE_ID_OFFSET = 1000;

/** DNR 网络层通道支持的全部动作类型。 */
export const DNR_ACTION_TYPES = [
  RuleActionType.Block,
  RuleActionType.Redirect,
  RuleActionType.InjectParams,
  RuleActionType.ModifyHeaders,
] as const;

/** 不能在单条 DNR 规则中同时生效的互斥路由动作类型。 */
export const EXCLUSIVE_DNR_ACTION_TYPES = [
  RuleActionType.Block,
  RuleActionType.Redirect,
  RuleActionType.InjectParams,
] as const;

/** 页面内补丁通道中可叠加组合的请求/响应动作类型（按请求生命周期排序）。 */
export const PAGE_PATCH_ACTION_TYPES = [
  RuleActionType.ModifyRequest,
  RuleActionType.MockResponse,
  RuleActionType.Delay,
] as const;

/** 页面内补丁通道中按文档 URL 独立执行的脚本注入动作类型。 */
export const SCRIPT_ACTION_TYPES = [RuleActionType.InsertScript] as const;

/** 允许携带请求体的 HTTP 方法集合（排除 GET / HEAD）。 */
export const BODY_HTTP_METHODS = [
  HttpMethod.Post,
  HttpMethod.Put,
  HttpMethod.Patch,
  HttpMethod.Delete,
  HttpMethod.Options,
] as const;

/** Mock 响应的默认状态码。 */
export const DEFAULT_MOCK_STATUS = 200;

/** 新建重定向规则或导入草稿时使用的默认目标地址占位符。 */
export const DEFAULT_REDIRECT_URL = 'https://example.com/target';

/** 新建静态 JSON Mock 规则时使用的默认响应体文本。 */
export const DEFAULT_MOCK_JSON_BODY = '{\n  "code": 0\n}';

/** 新建动态 Mock 时预填的函数示例（完整命名函数，运行时以 req 调用）。 */
export const DEFAULT_DYNAMIC_MOCK_FUNCTION_CODE = `function mock(req) {
  return {
    code: 0,
    data: {
      method: req.method,
      query: req.query,
      body: req.json ?? req.body,
    },
  };
}`;

/** 开启「基于真实响应」后预填的函数示例（运行时以 req、res 调用，res 为真实响应快照）。 */
export const DEFAULT_PASSTHROUGH_MOCK_FUNCTION_CODE = `function mock(req, res) {
  return {
    ...res.json,
    patchedBy: 'req-freedom',
  };
}`;

/** 新建 Mock 规则时采用的默认响应模式。 */
export const DEFAULT_MOCK_RESPONSE_MODE = MockResponseMode.Static;

/** 新建 Mock 规则时采用的默认响应交付方式。 */
export const DEFAULT_MOCK_RESPONSE_DELIVERY = MockResponseDelivery.Buffered;

/** SSE 事件未填写发送前延迟时采用的默认毫秒数。 */
export const DEFAULT_SSE_EVENT_DELAY_MS = 1000;

/** 新建动态改请求体规则时预填的函数示例（完整命名函数，运行时以 req 调用）。 */
export const DEFAULT_DYNAMIC_REQUEST_BODY_FUNCTION_CODE = `function modify(req) {
  return {
    ...req.json,
    variables: {
      ...req.json?.variables,
      first: 100,
    },
  };
}`;

/** 新建改请求体规则时采用的默认内容来源。 */
export const DEFAULT_REQUEST_BODY_SOURCE_MODE = RequestBodySourceMode.Static;

/** 新建 Mock 规则时静态响应体的默认类型。 */
export const DEFAULT_MOCK_BODY_TYPE = MockBodyType.Json;

/**
 * 内置动态变量清单（编辑器据此列出可用变量并支持一键复制占位符）。
 *
 * 顺序即展示顺序：无参数的常用变量在前，带参数的在后。
 */
export const DYNAMIC_VARIABLES: readonly DynamicVariableMeta[] = [
  { name: DynamicVariableName.Uuid, placeholder: '{{uuid}}', example: '3f9a1c7e-9b2d-4e1a-8c7f-2b6d0a5e4c31' },
  { name: DynamicVariableName.Timestamp, placeholder: '{{timestamp}}', example: '1753228800' },
  { name: DynamicVariableName.TimestampMs, placeholder: '{{timestampMs}}', example: '1753228800123' },
  { name: DynamicVariableName.IsoTime, placeholder: '{{isoTime}}', example: '2026-07-23T00:00:00.000Z' },
  { name: DynamicVariableName.RandomFloat, placeholder: '{{randomFloat}}', example: '0.6273481902' },
  { name: DynamicVariableName.RandomInt, placeholder: '{{randomInt(1,100)}}', example: '42' },
  { name: DynamicVariableName.RandomString, placeholder: '{{randomString(8)}}', example: 'a1B2c3D4' },
];

/** 网络档位的默认参数；Custom 由用户在规则中单独填写。 */
export const NETWORK_THROTTLE_PRESET_SETTINGS: Readonly<
  Record<Exclude<NetworkThrottlePreset, NetworkThrottlePreset.Custom>, NetworkThrottleSettings>
> = {
  [NetworkThrottlePreset.Fast3G]: { latencyMs: 150, downloadKbps: 1600, uploadKbps: 750 },
  [NetworkThrottlePreset.Slow3G]: { latencyMs: 400, downloadKbps: 400, uploadKbps: 400 },
};

/** 新建网络限速规则时采用的默认档位。 */
export const DEFAULT_NETWORK_THROTTLE_PRESET = NetworkThrottlePreset.Fast3G;

/** 每字节包含的位数。 */
export const BITS_PER_BYTE = 8;

/** 每千比特包含的比特数。 */
export const BITS_PER_KILOBIT = 1000;

/** 限速配置面向用户展示的带宽单位，与 Chrome Network 面板保持一致。 */
export const NETWORK_SPEED_DISPLAY_UNIT = 'kB/s';
