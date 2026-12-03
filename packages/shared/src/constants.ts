import {
  DynamicVariableName,
  MockBodyType,
  MockResponseDelivery,
  MockResponseMode,
  NetworkThrottlePreset,
  RequestBodySourceMode,
} from './enums';

/** 匹配全部 URL 使用的通配模式，两条执行通道均匹配所有 URL。 */
export const ALL_URLS_PATTERN = '*';

/** storage 中规则分组列表的键名（顶层文档模型：分组内嵌套规则） */
export const STORAGE_KEY_GROUPS = 'req-freedom:groups';

/** storage 中全局开关的键名 */
export const STORAGE_KEY_ENABLED = 'req-freedom:enabled';

/** storage.session 中配置撤销 / 重做历史的键名。 */
export const STORAGE_KEY_CONFIGURATION_HISTORY = 'req-freedom:configuration-history';

/** 单次浏览器会话最多保留的配置快照数量。 */
export const MAX_CONFIGURATION_HISTORY_ENTRIES = 50;

/**
 * 配置历史在 storage.session 中允许占用的字节上限。
 *
 * storage.session 总配额为 10MB 且与命中日志等其他会话数据共享，
 * 单份配置可能包含大体积 Mock 响应体，因此历史必须按字节而非仅按条数裁剪。
 */
export const MAX_CONFIGURATION_HISTORY_BYTES = 4 * 1024 * 1024;

/** 跨 options / popup 串行提交配置历史时使用的 Web Lock 名称。 */
export const CONFIGURATION_HISTORY_LOCK_NAME = 'req-freedom:configuration-history-write';

/** storage 中界面语言的键名（值为 i18next 语言代码，如 'zh-CN' / 'en'） */
export const STORAGE_KEY_LOCALE = 'req-freedom:locale';

/** storage 中界面主题的键名（值为 ThemeMode）。 */
export const STORAGE_KEY_THEME = 'req-freedom:theme';

/** 导入 / 导出文件当前使用的配置 schema 版本。 */
export const CONFIG_EXPORT_SCHEMA_VERSION = 4;

/** 当前版本可以导入的配置 schema 版本。 */
export const SUPPORTED_CONFIG_EXPORT_SCHEMA_VERSIONS = [2, 3, 4] as const;

/** 旧版本规则中「改请求体」动作的类型标识，用于兼容迁移到 ModifyRequest。 */
export const LEGACY_MODIFY_REQUEST_BODY_ACTION_TYPE = 'modify-request-body';

/** 导出配置文件的文件名固定前缀。 */
export const CONFIG_EXPORT_FILE_NAME_PREFIX = 'req-freedom-config';

/** MAIN world 拦截脚本请求与 ISOLATED world bridge 建立私有 MessagePort 的握手来源。 */
export const PAGE_MESSAGE_CHANNEL_REQUEST_SOURCE = 'req-freedom:page-channel-request';

/** bridge 通过私有 MessagePort 向 MAIN world 推送规则的消息类型。 */
export const PAGE_PORT_MSG_RULES = 'req-freedom:page-rules';

/** MAIN world 通过私有 MessagePort 上报页面补丁命中的消息类型。 */
export const PAGE_PORT_MSG_RULE_HITS = 'req-freedom:page-rule-hits';

/** MAIN world 通过私有端口上报新手动 SSE 连接的消息类型。 */
export const PAGE_PORT_MSG_SSE_SESSION_OPENED = 'req-freedom:sse-session-opened';

/** MAIN world 通过私有端口上报手动 SSE 连接状态变化的消息类型。 */
export const PAGE_PORT_MSG_SSE_SESSION_UPDATED = 'req-freedom:sse-session-updated';

/** bridge 通过私有端口请求 MAIN world 发送下一条 SSE 事件的消息类型。 */
export const PAGE_PORT_MSG_SSE_SEND_NEXT = 'req-freedom:sse-send-next';

/** MAIN world 通过私有端口返回手动 SSE 命令结果的消息类型。 */
export const PAGE_PORT_MSG_SSE_COMMAND_RESULT = 'req-freedom:sse-command-result';

/** 桥接脚本把页面补丁命中转交 background 的消息类型。 */
export const RUNTIME_MSG_RULE_HIT = 'req-freedom:rule-hit';

/** popup 向当前标签页 bridge 查询手动 SSE 会话的消息类型。 */
export const RUNTIME_MSG_LIST_SSE_SESSIONS = 'req-freedom:list-sse-sessions';

/** popup 经当前标签页 bridge 请求手动发送下一条 SSE 事件的消息类型。 */
export const RUNTIME_MSG_SSE_SEND_NEXT = 'req-freedom:sse-send-next';

/** bridge 通知 popup 当前页面的手动 SSE 会话发生变化。 */
export const RUNTIME_MSG_SSE_SESSION_CHANGED = 'req-freedom:sse-session-changed';

/** 单个页面最多同时保留的可控制 SSE 连接数。 */
export const MAX_SSE_DEBUG_SESSIONS_PER_PAGE = 50;

/** bridge 等待 MAIN world 返回单步命令结果的最长时间。 */
export const SSE_DEBUG_COMMAND_TIMEOUT_MS = 5000;

/** popup 向 background 查询当前标签页命中摘要的消息类型。 */
export const RUNTIME_MSG_GET_RULE_HIT_SUMMARY = 'req-freedom:get-rule-hit-summary';

/** popup 通知 background 清空当前标签页命中日志的消息类型。 */
export const RUNTIME_MSG_CLEAR_RULE_HITS = 'req-freedom:clear-rule-hits';

/** 请求日志视图向 background 查询某个标签页完整命中日志的消息类型。 */
export const RUNTIME_MSG_GET_RULE_HIT_LOG = 'req-freedom:get-rule-hit-log';

/** 请求日志视图向 background 查询当前仍有命中日志的标签页列表的消息类型。 */
export const RUNTIME_MSG_LIST_RULE_HIT_TABS = 'req-freedom:list-rule-hit-tabs';

/** storage.session 中按标签页镜像命中日志的键名前缀。 */
export const STORAGE_KEY_RULE_HITS = 'req-freedom:rule-hits';

/**
 * storage.session 中记录 DNR 注册失败规则的键名。
 *
 * 放在 session 而非 local：注册结果随浏览器会话有效，且扩展页面可直接订阅
 * storage.onChanged 拿到更新，无需额外的消息往返。
 */
export const STORAGE_KEY_DNR_ISSUES = 'req-freedom:dnr-issues';

/** options 页面用于定位并高亮规则的查询参数名。 */
export const RULE_HIGHLIGHT_QUERY_PARAM = 'highlightRuleId';

/** storage.session 中暂存 options 页面待处理规则定位请求的键名。 */
export const STORAGE_KEY_PENDING_RULE_HIGHLIGHT = 'req-freedom:pending-rule-highlight';

/** declarativeNetRequest 动态规则 ID 起始偏移，避免与其他来源的规则 ID 冲突 */
export const DNR_RULE_ID_OFFSET = 1000;

/**
 * 桥接内容脚本向 background 请求自身标签上下文（tabId / windowId / groupId）的消息类型
 *
 * 内容脚本拿不到自己的 tabId，需由 background 从 sender.tab 读取后回传，
 * 才能按规则作用域过滤要推送给页面的规则。
 */
export const RUNTIME_MSG_GET_SCOPE_CONTEXT = 'req-freedom:get-scope-context';

/**
 * background 主动向某个标签推送最新作用域上下文的消息类型
 *
 * 标签被移入 / 移出分组、或在窗口间移动后，其 groupId / windowId 会变化，
 * background 监听到后把新的上下文推给对应标签，让页面补丁通道的规则过滤保持实时。
 */
export const RUNTIME_MSG_SCOPE_CONTEXT_CHANGED = 'req-freedom:scope-context-changed';

/** Mock 响应的默认状态码 */
export const DEFAULT_MOCK_STATUS = 200;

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

/** 各静态响应体类型对应的 Content-Type。 */
export const MOCK_BODY_TYPE_CONTENT_TYPES: Record<MockBodyType, string> = {
  [MockBodyType.Json]: 'application/json',
  [MockBodyType.Text]: 'text/plain',
  [MockBodyType.Html]: 'text/html',
  [MockBodyType.Xml]: 'application/xml',
  [MockBodyType.JavaScript]: 'text/javascript',
  [MockBodyType.Css]: 'text/css',
};

/** Mock 响应的默认 Content-Type（缺省 bodyType 与动态模式回落到此）。 */
export const DEFAULT_MOCK_CONTENT_TYPE = MOCK_BODY_TYPE_CONTENT_TYPES[DEFAULT_MOCK_BODY_TYPE];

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

/** 单个网络档位的传输参数 */
export interface NetworkThrottleSettings {
  /** 往返延迟（毫秒） */
  latencyMs: number;
  /** 下行带宽（千比特/秒） */
  downloadKbps: number;
  /** 上行带宽（千比特/秒） */
  uploadKbps: number;
}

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

/**
 * 将内部使用的千比特每秒转换为用户可见的千字节每秒。
 * @param kbps 千比特每秒（Kbps）
 * @returns 千字节每秒（kB/s）
 */
export function kilobitsPerSecondToKilobytesPerSecond(kbps: number): number {
  return kbps / BITS_PER_BYTE;
}

/**
 * 将用户输入的千字节每秒转换为内部使用的千比特每秒。
 * @param kilobytesPerSecond 千字节每秒（kB/s）
 * @returns 千比特每秒（Kbps）
 */
export function kilobytesPerSecondToKilobitsPerSecond(kilobytesPerSecond: number): number {
  return kilobytesPerSecond * BITS_PER_BYTE;
}

/**
 * declarativeNetRequest 允许对「请求头」执行 append 操作的白名单（全部小写）
 *
 * Chrome 规定：只有这些天然可多值的请求头才能用 append 追加，
 * 其余自定义头（如 X-AA）用 append 会被静默忽略，必须改用 set。
 * 参考：https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest#type-HeaderInfo
 */
export const APPENDABLE_REQUEST_HEADERS: readonly string[] = [
  'accept',
  'accept-encoding',
  'accept-language',
  'access-control-request-headers',
  'cache-control',
  'connection',
  'content-language',
  'cookie',
  'forwarded',
  'if-match',
  'if-none-match',
  'keep-alive',
  'range',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'user-agent',
  'via',
  'want-digest',
  'x-forwarded-for',
];

/**
 * 判断某个请求头是否允许 append（大小写不敏感）
 * @param header 请求头名称
 * @returns 该请求头是否在 append 白名单内
 */
export function isAppendableRequestHeader(header: string): boolean {
  return APPENDABLE_REQUEST_HEADERS.includes(header.trim().toLowerCase());
}

/**
 * 浏览器 Fetch / XHR 规范禁止页面脚本修改的请求头名称（全部小写）
 *
 * 页面内补丁运行在 MAIN world，对这些请求头的增删改会被浏览器静默忽略或拒绝；
 * 需要修改此类请求头时应使用网络层（DNR）通道。
 * 参考：https://fetch.spec.whatwg.org/#forbidden-request-header
 */
const FORBIDDEN_PAGE_REQUEST_HEADERS: readonly string[] = [
  'accept-charset',
  'accept-encoding',
  'access-control-request-headers',
  'access-control-request-method',
  'connection',
  'content-length',
  'cookie',
  'cookie2',
  'date',
  'dnt',
  'expect',
  'host',
  'keep-alive',
  'origin',
  'referer',
  'set-cookie',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'via',
];

/** 浏览器规范禁止页面脚本修改的请求头名称前缀（全部小写）。 */
const FORBIDDEN_PAGE_REQUEST_HEADER_PREFIXES = ['proxy-', 'sec-'] as const;

/**
 * 判断某个请求头是否属于浏览器禁止页面脚本修改的受保护请求头（大小写不敏感）。
 * @param header 请求头名称
 * @returns 该请求头在页面内补丁中无法生效时返回 true
 */
export function isForbiddenPageRequestHeader(header: string): boolean {
  /** 去除首尾空白并转小写的请求头名称。 */
  const normalized = header.trim().toLowerCase();
  if (!normalized) {
    return false;
  }
  return (
    FORBIDDEN_PAGE_REQUEST_HEADERS.includes(normalized) ||
    FORBIDDEN_PAGE_REQUEST_HEADER_PREFIXES.some((prefix) => normalized.startsWith(prefix))
  );
}

/**
 * 浏览器规范禁止页面脚本伪造或经 XHR 读取的响应头名称（全部小写）。
 *
 * 在页面内补丁构造的 Response / 伪造 XHR 中写入这些头无法写入浏览器 Cookie 存储，
 * 且 XHR 的 getResponseHeader / getAllResponseHeaders 按规范会屏蔽它们。
 */
const FORBIDDEN_PAGE_RESPONSE_HEADERS: readonly string[] = [
  'set-cookie',
  'set-cookie2',
];

/**
 * 判断某个响应头是否属于页面内补丁无法生效的受保护响应头（大小写不敏感）。
 * @param header 响应头名称
 * @returns 属于页面内补丁受限响应头时返回 true
 */
export function isForbiddenPageResponseHeader(header: string): boolean {
  /** 去除首尾空白并转小写的响应头名称。 */
  const normalized = header.trim().toLowerCase();
  return normalized !== '' && FORBIDDEN_PAGE_RESPONSE_HEADERS.includes(normalized);
}
