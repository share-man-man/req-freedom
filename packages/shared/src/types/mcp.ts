import type {
  McpConnectionStatus,
  McpDynamicJsViolationReason,
  McpErrorCode,
  McpRpcMethod,
} from '../enums/mcp';
import type { RuleExecutionChannel } from '../enums/rule';
import type { DnrRegistrationIssues } from './hit';
import type { MigrationWarning } from './rule';

/** 持久化在 `storage.local` 中的 MCP 桥接设置（默认关闭且默认禁止动态 JS 规则）。 */
export interface McpBridgeSettings {
  /** 是否开启本地 MCP WebSocket 桥接（默认 `false`）。 */
  enabled: boolean;
  /** 本地 MCP Broker 监听端口（默认 `4319`）。 */
  port: number;
  /** 扩展与本地 MCP 进程共享的高熵配对 Token。 */
  token: string;
  /** 是否允许 MCP 写入含可执行 JS 代码的规则（默认 `false`）。 */
  allowDynamicJs: boolean;
}

/** 单条 MCP 操作审计日志，展示在扩展 Options 的 MCP 设置面板中。 */
export interface McpAuditLogEntry {
  /** 本条审计记录的唯一 ID。 */
  id: string;
  /** 操作发生时的毫秒级 Unix 时间戳。 */
  timestamp: number;
  /** 调用的 RPC 方法名。 */
  method: McpRpcMethod;
  /** 便于用户快速理解的简明摘要（如分组名 / 规则名 / 动作）。 */
  summary: string;
  /** 本次调用是否执行成功。 */
  ok: boolean;
  /** 失败时记录的结构化错误码。 */
  errorCode?: McpErrorCode;
}

/** 存放在 `storage.session` 中的 MCP 桥接实时运行状态，供扩展 UI 订阅展示。 */
export interface McpBridgeRuntimeState {
  /** 当前连接状态。 */
  status: McpConnectionStatus;
  /** 最近一次成功建立认证连接的时间戳（毫秒）。 */
  connectedAt?: number;
  /** 最近一次连接或认证错误信息。 */
  lastError?: string;
  /** 最近一次错误对应的结构化错误码。 */
  lastErrorCode?: McpErrorCode;
  /** 已连接的本地 MCP Server 版本号。 */
  serverVersion?: string;
  /** 按时间倒序排列的最近 MCP 操作记录（最多保留 `MCP_AUDIT_LOG_MAX_ENTRIES` 条）。 */
  auditLog: McpAuditLogEntry[];
}

/** 触发动态 JS 安全拦截时的单条违规明细。 */
export interface McpDynamicJsViolation {
  /** 违规规则的业务 ID。 */
  ruleId: string;
  /** 违规规则名称。 */
  ruleName: string;
  /** 违规原因分类。 */
  reason: McpDynamicJsViolationReason;
  /** 触发违规的精确字段路径。 */
  field: string;
}

/** 供 AI 选用作用域与 `tabIds` 的浏览器标签页摘要。 */
export interface McpTabInfo {
  /** Chrome 标签页 ID。 */
  tabId: number;
  /** 所属窗口 ID。 */
  windowId: number;
  /** 所属标签组 ID（未分组时省略或为 `-1`）。 */
  groupId?: number;
  /** 标签页标题。 */
  title: string;
  /** 标签页 URL。 */
  url: string;
  /** 是否为当前激活标签页。 */
  active: boolean;
}

/** 配置摘要中的单条规则概览（省略大体积响应体与脚本内容，节省 AI 上下文）。 */
export interface McpRuleSummary {
  /** 业务规则唯一 ID。 */
  id: string;
  /** 规则名称。 */
  name: string;
  /** 是否启用。 */
  enabled: boolean;
  /** 执行通道（`dnr` / `page-patch`）。 */
  channel: RuleExecutionChannel;
  /** 若为 DNR 规则，附带其内部数字 ID。 */
  dnrId?: number;
  /** 匹配条件简述（URL pattern / urlFilter / regexFilter）。 */
  matchSummary: string;
  /** 动作类型列表简述。 */
  actionSummary: string[];
  /** 是否存在 DNR 注册失败问题。 */
  hasDnrIssue: boolean;
}

/** 配置摘要中的单个分组概览。 */
export interface McpGroupSummary {
  /** 分组 ID。 */
  id: string;
  /** 分组名称。 */
  name: string;
  /** 分组启用状态。 */
  enabled: boolean;
  /** 最近更新时间（ISO 8601）。 */
  updatedAt: string;
  /** 分组内规则概览列表。 */
  rules: McpRuleSummary[];
}

/** `config.getSummary` 返回的完整配置概览。 */
export interface McpConfigSummary {
  /** 全局总开关状态。 */
  enabled: boolean;
  /** 分组总数。 */
  groupCount: number;
  /** 规则总数。 */
  ruleCount: number;
  /** 当前实际处于启用状态的规则数（分组与规则均启用）。 */
  enabledRuleCount: number;
  /** 当前存在 DNR 注册失败的规则数。 */
  dnrIssueCount: number;
  /** 当前扩展设置是否允许 MCP 写入动态 JS 规则。 */
  allowDynamicJs: boolean;
  /** 各分组与规则概览。 */
  groups: McpGroupSummary[];
}

/** 历史栈状态摘要（用于回传给 MCP 调用方，支持撤销确认）。 */
export interface McpHistoryStateSummary {
  /** 当前是否可撤销。 */
  canUndo: boolean;
  /** 当前是否可重做。 */
  canRedo: boolean;
  /** 下一条可撤销的操作标签。 */
  undoLabel: string | null;
  /** 下一条可重做的操作标签。 */
  redoLabel: string | null;
}

/** 所有配置变更类 RPC 成功后的统一回执（附带最新 DNR 注册问题与撤销栈状态）。 */
export interface McpMutationResult {
  /** 变更后的全局开关状态。 */
  enabled: boolean;
  /** 变更后的分组总数。 */
  groupCount: number;
  /** 变更后的规则总数。 */
  ruleCount: number;
  /** 本轮 DNR 同步完成后的注册失败明细（空对象表示全部注册成功）。 */
  dnrIssues: DnrRegistrationIssues;
  /** 变更后的历史撤销/重做状态。 */
  history: McpHistoryStateSummary;
  /** 导入旧版配置时的非阻塞迁移提醒（仅 `config.import` 可能返回）。 */
  warnings?: MigrationWarning[];
  /** 受影响的分组 ID（适用时返回）。 */
  groupId?: string;
  /** 受影响的规则 ID（适用时返回）。 */
  ruleId?: string;
}

/** MCP Bridge RPC 失败响应中携带的结构化错误体。 */
export interface McpRpcError {
  /** 稳定错误码。 */
  code: McpErrorCode;
  /** 面向 AI 与开发者的清晰错误说明。 */
  message: string;
  /** 可选的结构化错误明细（如违规字段路径、动态 JS 违规列表）。 */
  details?: unknown;
}

/** 扩展与本地 MCP Broker 经 WebSocket 交换的协议帧。 */
export type McpWsFrame =
  | {
      /** 扩展连入后发送的首帧握手认证消息。 */
      type: 'hello';
      /** 协议版本号。 */
      protocolVersion: number;
      /** 扩展侧配置的配对 Token。 */
      token: string;
      /** 浏览器扩展 ID。 */
      extensionId: string;
      /** 扩展版本号。 */
      extensionVersion: string;
      /** 当前扩展是否开启允许动态 JS 规则开关。 */
      allowDynamicJs: boolean;
    }
  | {
      /** Broker 鉴权通过后返回的握手确认帧。 */
      type: 'hello-ack';
      /** 协议版本号。 */
      protocolVersion: number;
      /** MCP Server 版本号。 */
      serverVersion: string;
      /** 本次连接会话 ID。 */
      sessionId: string;
    }
  | {
      /** 应用层保活心跳请求帧。 */
      type: 'ping';
      /** 发送时间戳（毫秒）。 */
      ts: number;
    }
  | {
      /** 应用层保活心跳响应帧。 */
      type: 'pong';
      /** 回显时间戳（毫秒）。 */
      ts: number;
    }
  | {
      /** Broker 向扩展发起的 RPC 调用请求帧。 */
      type: 'rpc-request';
      /** 单次请求的唯一关联 ID。 */
      id: string;
      /** 调用方法名。 */
      method: McpRpcMethod;
      /** 可选 JSON 参数对象。 */
      params?: Record<string, unknown>;
    }
  | {
      /** 扩展向 Broker 返回的 RPC 成功响应帧。 */
      type: 'rpc-response';
      /** 对应请求 ID。 */
      id: string;
      /** 是否成功。 */
      ok: true;
      /** 响应载荷。 */
      result: unknown;
    }
  | {
      /** 扩展向 Broker 返回的 RPC 失败响应帧。 */
      type: 'rpc-response';
      /** 对应请求 ID。 */
      id: string;
      /** 是否成功。 */
      ok: false;
      /** 结构化错误体。 */
      error: McpRpcError;
    };
