import type {
  PAGE_PORT_MSG_RULE_HITS,
  PAGE_PORT_MSG_RULES,
  PAGE_PORT_MSG_SSE_COMMAND_RESULT,
  PAGE_PORT_MSG_SSE_SEND_NEXT,
  PAGE_PORT_MSG_SSE_SESSION_OPENED,
  PAGE_PORT_MSG_SSE_SESSION_UPDATED,
  RUNTIME_MSG_CLEAR_RULE_HITS,
  RUNTIME_MSG_GET_RULE_HIT_LOG,
  RUNTIME_MSG_GET_RULE_HIT_SUMMARY,
  RUNTIME_MSG_GET_SCOPE_CONTEXT,
  RUNTIME_MSG_LIST_RULE_HIT_TABS,
  RUNTIME_MSG_LIST_SSE_SESSIONS,
  RUNTIME_MSG_MCP_RECONNECT,
  RUNTIME_MSG_RULE_HIT,
  RUNTIME_MSG_SCOPE_CONTEXT_CHANGED,
  RUNTIME_MSG_SSE_SEND_NEXT,
  RUNTIME_MSG_SSE_SESSION_CHANGED,
} from '../constants/messages';
import type { RuleHit } from './hit';
import type { PagePatchRule, ScopeContext } from './rule';
import type {
  SseDebugCommandResult,
  SseDebugSendNextCommand,
  SseDebugSession,
} from './sse-debug';

/**
 * 扩展各上下文（background / bridge / popup / options）经 runtime / tabs 消息通道交换的协议体。
 */
export type RuntimeMessage =
  | {
      /** 桥接脚本上报页面补丁命中。 */
      type: typeof RUNTIME_MSG_RULE_HIT;
      /** 本次上报的命中记录。 */
      hits: RuleHit[];
    }
  | {
      /** 请求日志视图查询仍有命中日志的标签页列表。 */
      type: typeof RUNTIME_MSG_LIST_RULE_HIT_TABS;
    }
  | {
      /** popup 查询某个标签页的命中摘要。 */
      type: typeof RUNTIME_MSG_GET_RULE_HIT_SUMMARY;
      /** 目标标签页 ID。 */
      tabId: number;
    }
  | {
      /** 请求日志视图查询某个标签页的完整命中日志。 */
      type: typeof RUNTIME_MSG_GET_RULE_HIT_LOG;
      /** 目标标签页 ID。 */
      tabId: number;
    }
  | {
      /** 清空某个标签页的命中日志。 */
      type: typeof RUNTIME_MSG_CLEAR_RULE_HITS;
      /** 目标标签页 ID。 */
      tabId: number;
    }
  | {
      /** 桥接脚本向 background 请求自身标签作用域上下文。 */
      type: typeof RUNTIME_MSG_GET_SCOPE_CONTEXT;
    }
  | {
      /** background 向桥接脚本主动推送最新标签作用域上下文。 */
      type: typeof RUNTIME_MSG_SCOPE_CONTEXT_CHANGED;
      /** 最新作用域上下文。 */
      context: ScopeContext;
    }
  | {
      /** popup 向当前标签页 bridge 查询手动 SSE 调试会话列表。 */
      type: typeof RUNTIME_MSG_LIST_SSE_SESSIONS;
    }
  | ({
      /** popup 经 bridge 请求手动发送下一条 SSE 事件。 */
      type: typeof RUNTIME_MSG_SSE_SEND_NEXT;
    } & SseDebugSendNextCommand)
  | {
      /** bridge 通知 popup 当前页面的手动 SSE 会话快照已变化。 */
      type: typeof RUNTIME_MSG_SSE_SESSION_CHANGED;
    }
  | {
      /** options 页面通知 background 立即重连本地 MCP WebSocket Bridge。 */
      type: typeof RUNTIME_MSG_MCP_RECONNECT;
    };

/**
 * ISOLATED world bridge 与 MAIN world interceptor 通过私有 MessagePort 交换的协议体。
 */
export type PagePortMessage =
  | {
      /** bridge 向 MAIN world 推送最新生效规则与全局开关。 */
      type: typeof PAGE_PORT_MSG_RULES;
      /** 全局规则总开关。 */
      enabled: boolean;
      /** 作用域已过滤的生效页面补丁规则列表（不包含 DNR 规则）。 */
      rules: PagePatchRule[];
    }
  | {
      /** MAIN world 向 bridge 上报页面补丁命中。 */
      type: typeof PAGE_PORT_MSG_RULE_HITS;
      /** 本次命中记录。 */
      hits: RuleHit[];
    }
  | {
      /** MAIN world 向 bridge 上报新建的手动 SSE 会话。 */
      type: typeof PAGE_PORT_MSG_SSE_SESSION_OPENED;
      /** 会话状态快照。 */
      session: SseDebugSession;
    }
  | {
      /** MAIN world 向 bridge 上报手动 SSE 会话状态变更。 */
      type: typeof PAGE_PORT_MSG_SSE_SESSION_UPDATED;
      /** 会话状态快照。 */
      session: SseDebugSession;
    }
  | ({
      /** bridge 向 MAIN world 转发手动发送下一条 SSE 事件的命令。 */
      type: typeof PAGE_PORT_MSG_SSE_SEND_NEXT;
      /** 用于关联回传 ACK 的命令唯一 ID。 */
      commandId: string;
    } & SseDebugSendNextCommand)
  | {
      /** MAIN world 向 bridge 返回单步 SSE 命令处理结果。 */
      type: typeof PAGE_PORT_MSG_SSE_COMMAND_RESULT;
      /** 对应命令的唯一 ID。 */
      commandId: string;
      /** 执行结果。 */
      result: SseDebugCommandResult;
    };
