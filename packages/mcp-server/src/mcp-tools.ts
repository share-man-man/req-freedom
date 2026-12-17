import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import {
  findDynamicJsViolationsInGroups,
  findDynamicJsViolationsInRule,
  parseConfigurationExportWithReport,
  prepareRuleForMcpUpsert,
} from '@req-freedom/core';
import {
  McpErrorCode,
  McpRpcMethod,
  RuleHitOutcome,
  isPlainRecord,
  type McpDynamicJsViolation,
  type Rule,
  type RuleHitLog,
} from '@req-freedom/shared';
import { BridgeRpcError } from './bridge-broker';
import type { McpBridgeClient } from './bridge-client';

/** MCP Server 元数据名称。 */
const MCP_SERVER_NAME = 'req-freedom';

/** MCP Server 元数据版本号。 */
export const MCP_SERVER_VERSION = '0.1.0';

/** 面向 AI 的 ReqFreedom v6 规则协议速查文档（按需通过 MCP Resource 读取）。 */
const V6_SCHEMA_REFERENCE_MARKDOWN = `# ReqFreedom Configuration & Rule Reference (schemaVersion: 6)

## Dual-Channel Decision Guide
1. **Use \`channel: "dnr"\` first** when the requirement can be handled at the network layer:
   - Block request (\`action.type = "block"\`)
   - Allow / bypass (\`action.type = "allow"\`, \`"allowAllRequests"\`)
   - Upgrade HTTP to HTTPS (\`action.type = "upgradeScheme"\`)
   - Redirect / URL transform / Query param add-replace-remove (\`action.type = "redirect"\`)
   - Modify request/response headers (\`action.type = "modifyHeaders"\`)
   - Note: Omitting both \`resourceTypes\` and \`excludedResourceTypes\` excludes \`main_frame\` by default. Set \`excludedResourceTypes: []\` to match all resource types.
   - Note: \`dnr.id\` is managed automatically when omitted or conflicting.

2. **Use \`channel: "page-patch"\`** only when network-layer DNR cannot express it:
   - Static buffered response Mock (\`target: "request"\`, \`action.type = "mock-response"\`, \`delivery: "buffered"\`, \`mode: "static"\`)
   - SSE streaming Mock (\`delivery: "sse"\`, \`sseSendMode: "auto" | "manual"\`, works on \`fetch\` & \`EventSource\`, not XHR)
   - Network throttling (\`action.type = "delay"\`, \`throttlePreset: "fast-3g" | "slow-3g" | "custom"\`)
   - Request header / static body rewrite (\`action.type = "modify-request"\`, \`body.sourceMode = "static"\`)
   - Request body / GraphQL \`operationName\` matching (\`condition.bodyMatch\`)
   - CSS document injection (\`target: "document"\`, \`action.type = "insert-script"\`, \`codeType: "css"\`)
   - Built-in dynamic variables in page-patch values: \`{{uuid}}\`, \`{{timestamp}}\`, \`{{timestampMs}}\`, \`{{isoTime}}\`, \`{{randomInt(1,100)}}\`, \`{{randomFloat}}\`, \`{{randomString(8)}}\`
   - Limitation: Page Patch only runs in top-level documents (not inside iframes), and synchronous XHR / \`no-cors\` opaque responses fail open as \`skipped\`.

## Dynamic JS Security Policy (Default: Disabled)
By default, MCP refuses rules containing executable JS:
- \`insert-script\` with \`codeType: "js"\` (CSS injection is allowed)
- \`mock-response\` with \`mode: "dynamic"\`
- \`modify-request\` with \`body.sourceMode: "dynamic"\`
Ask the user to explicitly enable "Allow MCP dynamic JS rules" in ReqFreedom Options -> MCP Bridge if dynamic JS is genuinely required.

## Minimal Valid Rule Examples

### DNR Modify Response Header
\`\`\`json
{
  "name": "Enable CORS for local API",
  "enabled": true,
  "channel": "dnr",
  "dnr": {
    "action": {
      "type": "modifyHeaders",
      "responseHeaders": [
        { "header": "Access-Control-Allow-Origin", "operation": "set", "value": "*" }
      ]
    },
    "condition": {
      "urlFilter": "||api.example.com/",
      "resourceTypes": ["xmlhttprequest"]
    }
  }
}
\`\`\`

### Page Patch Static JSON Mock
\`\`\`json
{
  "name": "Mock user profile",
  "enabled": true,
  "channel": "page-patch",
  "pagePatch": {
    "target": "request",
    "condition": {
      "matchType": "contains",
      "pattern": "/api/user/profile",
      "methods": ["GET"]
    },
    "actions": [
      {
        "type": "mock-response",
        "delivery": "buffered",
        "mode": "static",
        "statusCode": 200,
        "bodyType": "json",
        "body": "{\\"id\\":\\"{{uuid}}\\",\\"name\\":\\"Test User\\"}"
      }
    ]
  }
}
\`\`\`
`;

/**
 * 构造成功返回的 MCP Tool 文本载荷（格式化 JSON，便于模型准确解析字段）。
 * @param data 要序列化的返回对象
 * @returns MCP `CallToolResult`
 */
function okResult(data: unknown): CallToolResult {
  return {
    content: [
      {
        type: 'text',
        text: JSON.stringify(data, null, 2),
      },
    ],
  };
}

/**
 * 构造结构化失败的 MCP Tool 文本载荷（设置 `isError: true`，附稳定错误码与修复指引）。
 * @param code 稳定错误码
 * @param message 清晰错误信息
 * @param details 可选错误明细
 * @returns 标记为错误的 `CallToolResult`
 */
function errorResult(code: McpErrorCode, message: string, details?: unknown): CallToolResult {
  return {
    isError: true,
    content: [
      {
        type: 'text',
        text: JSON.stringify(
          {
            error: {
              code,
              message,
              ...(details !== undefined ? { details } : {}),
            },
          },
          null,
          2,
        ),
      },
    ],
  };
}

/**
 * 将执行期间捕获的异常转换为结构化 MCP Tool 错误结果。
 * @param error 捕获到的异常
 * @returns MCP 错误响应
 */
function toToolErrorResult(error: unknown): CallToolResult {
  if (error instanceof BridgeRpcError) {
    return errorResult(error.code, error.message, error.details);
  }
  return errorResult(
    McpErrorCode.InternalError,
    error instanceof Error ? error.message : 'Unexpected MCP tool error.',
  );
}

/**
 * 统一构造动态 JS 被默认策略禁止时的错误提示（明确引导替代方案与开启方式）。
 * @param violations 触发拦截的违规明细列表
 * @returns `BridgeRpcError` 实例
 */
function createDynamicJsForbiddenError(violations: readonly McpDynamicJsViolation[]): BridgeRpcError {
  return new BridgeRpcError(
    McpErrorCode.DynamicJsForbidden,
    'Dynamic JS rules (insert-script JS, dynamic mock-response, dynamic request body) are disabled by default for security. Use static Mock, built-in dynamic variables ({{uuid}}, {{timestamp}}), CSS injection, or DNR rules instead — or ask the user to enable "Allow MCP dynamic JS rules" in ReqFreedom Options -> MCP Bridge.',
    { violations },
  );
}

/**
 * 判断当前连接的扩展是否明确放行动态 JS 规则（未连接或关闭时一律按禁止处理，fail-closed）。
 * @param bridge 本地 Bridge 客户端
 * @returns 仅在已连接且扩展显式上报 `allowDynamicJs === true` 时返回 `true`
 */
async function isDynamicJsAllowedByConnectedExtension(bridge: McpBridgeClient): Promise<boolean> {
  /** 当前桥接与扩展状态快照。 */
  const status = await bridge.getStatus();
  return Boolean(status.bridgeConnected && status.extension?.allowDynamicJs === true);
}

/**
 * 在写入前执行规则规范化与静态校验，避免非法草稿进入浏览器端。
 * @param rawRule MCP 工具传入的原始规则对象
 * @returns 已通过结构与语义预检的规则对象
 */
function prevalidateSingleRule(rawRule: Record<string, unknown>): Rule {
  /** 拷贝一份并补齐 DNR 默认占位 ID，供静态校验器检查其余字段（最终唯一 ID 由扩展侧在当前全量分组下分配）。 */
  const cloned = structuredClone(rawRule);
  if (cloned.channel === 'dnr' && isPlainRecord(cloned.dnr) && cloned.dnr.id === undefined) {
    cloned.dnr.id = 1000;
  }
  /** 经核心层归一化与校验后的结果。 */
  const { rule, issue } = prepareRuleForMcpUpsert(cloned as unknown as Rule, []);
  if (issue) {
    throw new BridgeRpcError(
      McpErrorCode.ValidationFailed,
      `Rule validation failed at "${issue.field}" (${issue.code}).`,
      issue,
    );
  }
  // 恢复省略 dnr.id 的语义：若调用方未显式传入合法 dnr.id，则移除占位值交由扩展侧基于真实分组分配
  if (
    rawRule.channel === 'dnr' &&
    isPlainRecord(rawRule.dnr) &&
    rawRule.dnr.id === undefined &&
    rule.channel === 'dnr'
  ) {
    /** 不携带占位数字 ID 的 DNR 规则副本（扩展侧将自动托管分配唯一 ID）。 */
    const withoutPlaceholderId = structuredClone(rule) as unknown as {
      dnr: { id?: number };
    };
    delete withoutPlaceholderId.dnr.id;
    return withoutPlaceholderId as unknown as Rule;
  }
  return rule;
}

/**
 * 创建并注册完整 ReqFreedom MCP Tools 与 Resources 的 `McpServer` 实例。
 * @param bridge 与 Chrome 扩展通信的桥接客户端
 * @returns 已注册全部工具与资源的 `McpServer`
 */
export function createReqFreedomMcpServer(bridge: McpBridgeClient): McpServer {
  /** MCP Server 实例。 */
  const server = new McpServer({
    name: MCP_SERVER_NAME,
    version: MCP_SERVER_VERSION,
  });

  // ---------------------------------------------------------------------------
  // Resources（只读上下文资料）
  // ---------------------------------------------------------------------------

  server.registerResource(
    'config-summary',
    'req-freedom://config/summary',
    {
      title: 'ReqFreedom Configuration Summary',
      description: 'Live compact summary of all rule groups, rules, enabled state, and DNR issue counts.',
      mimeType: 'application/json',
    },
    async () => {
      /** 从扩展实时拉取的配置摘要。 */
      const summary = await bridge.call(McpRpcMethod.ConfigGetSummary);
      return {
        contents: [
          {
            uri: 'req-freedom://config/summary',
            mimeType: 'application/json',
            text: JSON.stringify(summary, null, 2),
          },
        ],
      };
    },
  );

  server.registerResource(
    'schema-v6-reference',
    'req-freedom://schema/v6-reference',
    {
      title: 'ReqFreedom v6 Rule Schema & Channel Guide',
      description: 'Concise reference for DNR vs Page Patch rule formats, dynamic variables, and limitations.',
      mimeType: 'text/markdown',
    },
    async () => ({
      contents: [
        {
          uri: 'req-freedom://schema/v6-reference',
          mimeType: 'text/markdown',
          text: V6_SCHEMA_REFERENCE_MARKDOWN,
        },
      ],
    }),
  );

  // ---------------------------------------------------------------------------
  // 1. Bridge 诊断与配置查询（只读）
  // ---------------------------------------------------------------------------

  server.registerTool(
    'get_bridge_status',
    {
      title: 'Get Bridge Status',
      description:
        'Inspect local WebSocket bridge status, broker role (leader/proxy), whether the ReqFreedom Chrome extension is connected, and whether dynamic JS rules are allowed.',
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async () => {
      try {
        /** 本地桥接与扩展在线状态快照。 */
        const status = await bridge.getStatus();
        return okResult(status);
      } catch (error) {
        return toToolErrorResult(error);
      }
    },
  );

  server.registerTool(
    'get_config_summary',
    {
      title: 'Get Configuration Summary',
      description:
        'Return a compact summary of global enabled state, all rule groups, rules (IDs, channels, match patterns, actions, DNR issue flags), and dynamic JS policy. Call this before editing rules.',
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async () => {
      try {
        /** 扩展返回的配置摘要。 */
        const summary = await bridge.call(McpRpcMethod.ConfigGetSummary);
        return okResult(summary);
      } catch (error) {
        return toToolErrorResult(error);
      }
    },
  );

  server.registerTool(
    'export_configuration',
    {
      title: 'Export Full Configuration',
      description:
        'Export the full ReqFreedom v6 configuration JSON including all groups and complete rule definitions.',
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async () => {
      try {
        /** 完整导出的 v6 配置对象。 */
        const exported = await bridge.call(McpRpcMethod.ConfigExport);
        return okResult(exported);
      } catch (error) {
        return toToolErrorResult(error);
      }
    },
  );

  server.registerTool(
    'get_rule',
    {
      title: 'Get Rule Details',
      description: 'Fetch the complete definition and owner group of a single rule by its ruleId.',
      inputSchema: {
        ruleId: z.string().min(1).describe('Business rule UUID.'),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ ruleId }) => {
      try {
        /** 查询到的规则及其所属分组。 */
        const detail = await bridge.call(McpRpcMethod.ConfigGetRule, { ruleId });
        return okResult(detail);
      } catch (error) {
        return toToolErrorResult(error);
      }
    },
  );

  server.registerTool(
    'get_dnr_issues',
    {
      title: 'Get DNR Registration Issues',
      description:
        'List Chrome declarativeNetRequest registration errors from the latest sync, keyed by business ruleId.',
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async () => {
      try {
        /** 最新 DNR 注册失败明细表。 */
        const issues = await bridge.call(McpRpcMethod.ConfigGetDnrIssues);
        return okResult(issues);
      } catch (error) {
        return toToolErrorResult(error);
      }
    },
  );

  // ---------------------------------------------------------------------------
  // 2. 配置修改与撤销（全部进入 Undo 栈并同步返回 DNR 注册状态）
  // ---------------------------------------------------------------------------

  server.registerTool(
    'set_global_enabled',
    {
      title: 'Set Global Enabled State',
      description:
        'Enable or disable ReqFreedom globally. Recorded in undo history and synced immediately to DNR and open tabs.',
      inputSchema: {
        enabled: z.boolean().describe('Target global enabled state.'),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ enabled }) => {
      try {
        /** 变更结果回执。 */
        const result = await bridge.call(McpRpcMethod.ConfigSetGlobalEnabled, { enabled });
        return okResult(result);
      } catch (error) {
        return toToolErrorResult(error);
      }
    },
  );

  server.registerTool(
    'upsert_group',
    {
      title: 'Create or Update Rule Group',
      description:
        'Create a new rule group (omit id) or update an existing group name / enabled state (provide id).',
      inputSchema: {
        id: z.string().min(1).optional().describe('Existing group ID to update; omit to create a new group.'),
        name: z.string().min(1).describe('Group display name.'),
        enabled: z.boolean().optional().describe('Whether the group is enabled (defaults to true on create).'),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ id, name, enabled }) => {
      try {
        /** 变更结果回执（含最终 groupId 与 DNR 同步状态）。 */
        const result = await bridge.call(McpRpcMethod.ConfigUpsertGroup, {
          ...(id !== undefined ? { id } : {}),
          name,
          ...(enabled !== undefined ? { enabled } : {}),
        });
        return okResult(result);
      } catch (error) {
        return toToolErrorResult(error);
      }
    },
  );

  server.registerTool(
    'delete_group',
    {
      title: 'Delete Rule Group',
      description: 'Delete a rule group and all rules inside it. Reversible via undo_last_change.',
      inputSchema: {
        groupId: z.string().min(1).describe('Target group ID to delete.'),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ groupId }) => {
      try {
        /** 删除结果回执。 */
        const result = await bridge.call(McpRpcMethod.ConfigDeleteGroup, { groupId });
        return okResult(result);
      } catch (error) {
        return toToolErrorResult(error);
      }
    },
  );

  server.registerTool(
    'upsert_rule',
    {
      title: 'Create or Update Rule',
      description:
        'Create or update a single ReqFreedom v6 rule (channel: "dnr" or "page-patch"). Omit rule.id to create a new rule, and omit dnr.id to let ReqFreedom allocate a unique DNR numeric ID automatically. Dynamic JS rules are blocked by default unless explicitly enabled in extension settings.',
      inputSchema: {
        groupId: z
          .string()
          .min(1)
          .optional()
          .describe('Target group ID. If omitted, updates keep current group; new rules use the first group or auto-create a default group.'),
        rule: z
          .record(z.string(), z.unknown())
          .describe('Complete ReqFreedom v6 Rule object (DnrRule or PagePatchRule).'),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ groupId, rule }) => {
      try {
        /** 服务端前置格式与语义校验后的规则对象。 */
        const preparedRule = prevalidateSingleRule(rule);
        /** 规则中的动态 JS 违规明细。 */
        const violations = findDynamicJsViolationsInRule(preparedRule);
        if (violations.length > 0) {
          /** 当前扩展是否显式放行动态 JS。 */
          const allowed = await isDynamicJsAllowedByConnectedExtension(bridge);
          if (!allowed) {
            throw createDynamicJsForbiddenError(violations);
          }
        }
        /** 扩展侧落库、二次校验并同步 DNR 后的回执。 */
        const result = await bridge.call(McpRpcMethod.ConfigUpsertRule, {
          ...(groupId !== undefined ? { groupId } : {}),
          rule: preparedRule,
        });
        return okResult(result);
      } catch (error) {
        return toToolErrorResult(error);
      }
    },
  );

  server.registerTool(
    'toggle_rule',
    {
      title: 'Toggle Rule Enabled State',
      description: 'Enable or disable a single rule by its ruleId.',
      inputSchema: {
        ruleId: z.string().min(1).describe('Target business rule UUID.'),
        enabled: z.boolean().describe('Target enabled state.'),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ ruleId, enabled }) => {
      try {
        /** 启停后的结果回执。 */
        const result = await bridge.call(McpRpcMethod.ConfigToggleRule, { ruleId, enabled });
        return okResult(result);
      } catch (error) {
        return toToolErrorResult(error);
      }
    },
  );

  server.registerTool(
    'delete_rule',
    {
      title: 'Delete Rule',
      description: 'Delete a single rule by its ruleId. Reversible via undo_last_change.',
      inputSchema: {
        ruleId: z.string().min(1).describe('Target business rule UUID.'),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ ruleId }) => {
      try {
        /** 删除结果回执。 */
        const result = await bridge.call(McpRpcMethod.ConfigDeleteRule, { ruleId });
        return okResult(result);
      } catch (error) {
        return toToolErrorResult(error);
      }
    },
  );

  server.registerTool(
    'import_configuration',
    {
      title: 'Import Full Configuration',
      description:
        'Validate, migrate (v2–v6), and atomically replace the entire ReqFreedom configuration. Reversible via undo_last_change. Dynamic JS rules are blocked by default unless explicitly enabled in extension settings.',
      inputSchema: {
        content: z
          .union([z.string().min(1), z.record(z.string(), z.unknown())])
          .describe('ReqFreedom configuration JSON string or object (schemaVersion 2–6).'),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ content }) => {
      try {
        /** 规范化为 JSON 字符串原文，交由核心层做统一解析与迁移预检。 */
        const serialized = typeof content === 'string' ? content : JSON.stringify(content);
        /** 核心层解析、迁移与校验结果。 */
        const parsed = parseConfigurationExportWithReport(serialized);
        /** 整份配置中的动态 JS 违规明细。 */
        const violations = findDynamicJsViolationsInGroups(parsed.configuration.groups);
        if (violations.length > 0) {
          /** 当前扩展是否显式放行动态 JS。 */
          const allowed = await isDynamicJsAllowedByConnectedExtension(bridge);
          if (!allowed) {
            throw createDynamicJsForbiddenError(violations);
          }
        }
        /** 扩展侧落库并同步后的回执。 */
        const result = await bridge.call(McpRpcMethod.ConfigImport, { content: serialized });
        return okResult(result);
      } catch (error) {
        return toToolErrorResult(error);
      }
    },
  );

  server.registerTool(
    'undo_last_change',
    {
      title: 'Undo Last Configuration Change',
      description: 'Revert the most recent configuration change in ReqFreedom undo history.',
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async () => {
      try {
        /** 撤销后的状态回执。 */
        const result = await bridge.call(McpRpcMethod.ConfigUndo);
        return okResult(result);
      } catch (error) {
        return toToolErrorResult(error);
      }
    },
  );

  server.registerTool(
    'redo_last_change',
    {
      title: 'Redo Configuration Change',
      description: 'Re-apply the most recently undone configuration change.',
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async () => {
      try {
        /** 重做后的状态回执。 */
        const result = await bridge.call(McpRpcMethod.ConfigRedo);
        return okResult(result);
      } catch (error) {
        return toToolErrorResult(error);
      }
    },
  );

  // ---------------------------------------------------------------------------
  // 3. 标签页作用域、命中日志与手动 SSE 调试闭环
  // ---------------------------------------------------------------------------

  server.registerTool(
    'list_tabs',
    {
      title: 'List Browser Tabs',
      description:
        'List open browser tabs with tabId, windowId, groupId, url, title, and active flag for configuring DNR tabIds, Page Patch scopes, or querying tab hit logs.',
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async () => {
      try {
        /** 当前全部打开标签页列表。 */
        const tabs = await bridge.call(McpRpcMethod.TabsList);
        return okResult(tabs);
      } catch (error) {
        return toToolErrorResult(error);
      }
    },
  );

  server.registerTool(
    'list_hit_tabs',
    {
      title: 'List Tabs With Rule Hit Logs',
      description:
        'List tabs that currently have recorded ReqFreedom rule hits, along with applied/skipped counts and latest hit time.',
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async () => {
      try {
        /** 留有命中日志的标签页摘要列表。 */
        const hitTabs = await bridge.call(McpRpcMethod.HitsListTabs);
        return okResult(hitTabs);
      } catch (error) {
        return toToolErrorResult(error);
      }
    },
  );

  server.registerTool(
    'get_rule_hit_summary',
    {
      title: 'Get Tab Rule Hit Summary',
      description: 'Get aggregated per-rule applied/skipped hit counts for a specific browser tab.',
      inputSchema: {
        tabId: z.number().int().min(0).describe('Target browser tabId (from list_tabs or list_hit_tabs).'),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ tabId }) => {
      try {
        /** 指定标签页的命中摘要。 */
        const summary = await bridge.call(McpRpcMethod.HitsGetSummary, { tabId });
        return okResult(summary);
      } catch (error) {
        return toToolErrorResult(error);
      }
    },
  );

  server.registerTool(
    'get_rule_hit_log',
    {
      title: 'Get Tab Rule Hit Log',
      description:
        'Inspect detailed per-request rule hit records for a browser tab, including action, URL, HTTP method, applied/skipped outcome, and skip reason.',
      inputSchema: {
        tabId: z.number().int().min(0).describe('Target browser tabId.'),
        ruleId: z.string().min(1).optional().describe('Optional filter by business ruleId.'),
        outcome: z
          .enum([RuleHitOutcome.Applied, RuleHitOutcome.Skipped])
          .optional()
          .describe('Optional filter by hit outcome ("applied" or "skipped").'),
        limit: z
          .number()
          .int()
          .min(1)
          .max(200)
          .optional()
          .describe('Maximum number of newest records to return (default 50, max 200).'),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ tabId, ruleId, outcome, limit }) => {
      try {
        /** 从扩展获取的指定标签页完整命中日志。 */
        const log = await bridge.call<RuleHitLog>(McpRpcMethod.HitsGetLog, { tabId });
        /** 过滤后的命中记录列表（按时间倒序展示最新记录）。 */
        let hits = [...(log.hits ?? [])];
        if (ruleId) {
          hits = hits.filter((hit) => hit.ruleId === ruleId);
        }
        if (outcome) {
          hits = hits.filter((hit) => hit.outcome === outcome);
        }
        /** 本次返回的条数上限。 */
        const effectiveLimit = limit ?? 50;
        /** 按最新时间截取后的记录列表。 */
        const sliced = hits.slice(-effectiveLimit).reverse();
        return okResult({
          tabId,
          totalStored: log.hits?.length ?? 0,
          matchedCount: hits.length,
          truncated: log.truncated,
          hits: sliced,
        });
      } catch (error) {
        return toToolErrorResult(error);
      }
    },
  );

  server.registerTool(
    'clear_rule_hits',
    {
      title: 'Clear Tab Rule Hits',
      description: 'Clear all recorded rule hit logs for a specific browser tab.',
      inputSchema: {
        tabId: z.number().int().min(0).describe('Target browser tabId.'),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ tabId }) => {
      try {
        /** 清空后的命中摘要。 */
        const result = await bridge.call(McpRpcMethod.HitsClear, { tabId });
        return okResult(result);
      } catch (error) {
        return toToolErrorResult(error);
      }
    },
  );

  server.registerTool(
    'list_sse_sessions',
    {
      title: 'List Manual SSE Debug Sessions',
      description:
        'List active manual-step SSE mock sessions open in the top-level document of a browser tab.',
      inputSchema: {
        tabId: z.number().int().min(0).describe('Target browser tabId.'),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ tabId }) => {
      try {
        /** 指定标签页中打开的手动 SSE 会话列表。 */
        const sessions = await bridge.call(McpRpcMethod.SseListSessions, { tabId });
        return okResult(sessions);
      } catch (error) {
        return toToolErrorResult(error);
      }
    },
  );

  server.registerTool(
    'send_sse_next',
    {
      title: 'Send Next Manual SSE Event',
      description:
        'Push the next SSE event to an active manual-step SSE debug session in a browser tab. Omit event to send the next configured preset event automatically, or pass event to override/send a custom event.',
      inputSchema: {
        tabId: z.number().int().min(0).describe('Target browser tabId.'),
        sessionId: z.string().min(1).describe('Active SSE session ID from list_sse_sessions.'),
        event: z
          .object({
            event: z.string().optional(),
            data: z.string(),
            id: z.string().optional(),
            retryMs: z.number().int().min(0).optional(),
            delayMs: z.number().int().min(0).optional(),
          })
          .optional()
          .describe('Optional SSE event payload; defaults to the next preset event in the matched rule.'),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ tabId, sessionId, event }) => {
      try {
        /** 推送下一条 SSE 事件后的最新会话快照。 */
        const session = await bridge.call(McpRpcMethod.SseSendNext, {
          tabId,
          sessionId,
          ...(event !== undefined ? { event } : {}),
        });
        return okResult(session);
      } catch (error) {
        return toToolErrorResult(error);
      }
    },
  );

  return server;
}
