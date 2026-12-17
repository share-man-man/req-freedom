import {
  buildMcpConfigSummary,
  createConfigurationExport,
  deleteGroupFromList,
  deleteRuleFromGroups,
  findDynamicJsViolationsInGroups,
  findDynamicJsViolationsInRule,
  findRuleWithGroup,
  parseConfigurationExportWithReport,
  prepareRuleForMcpUpsert,
  setRuleEnabledInGroups,
  upsertGroupInList,
  upsertRuleInGroups,
  type ConfigurationHistoryStatus,
  type ConfigurationSnapshot,
} from '@req-freedom/core';
import {
  MCP_HISTORY_LABEL_PREFIX,
  McpErrorCode,
  McpRpcMethod,
  MockResponseDelivery,
  RuleActionType,
  SseDebugSendKind,
  SseDebugSessionStatus,
  SseEndBehavior,
  isDnrRule,
  isDocumentPagePatchRule,
  isPlainRecord,
  parseSseEvent,
  type DnrRegistrationIssues,
  type McpBridgeSettings,
  type McpDynamicJsViolation,
  type McpHistoryStateSummary,
  type McpMutationResult,
  type McpRpcError,
  type McpTabInfo,
  type MigrationWarning,
  type Rule,
  type RuleGroup,
  type RuleHitLog,
  type RuleHitSummary,
  type RuleHitTabSummary,
  type SseDebugSendNextCommand,
  type SseDebugSession,
  type SseEvent,
} from '@req-freedom/shared';

/** 扩展侧执行单条 MCP RPC 命令所需的外部依赖（便于单测完全隔离浏览器全局变量）。 */
export interface McpCommandDependencies {
  /** 读取全部规则分组。 */
  getGroups: () => Promise<RuleGroup[]>;
  /** 读取全局总开关。 */
  getEnabled: () => Promise<boolean>;
  /** 读取当前 DNR 注册失败记录。 */
  getDnrIssues: () => Promise<DnrRegistrationIssues>;
  /** 读取最新 MCP 设置（用于二次校验 `allowDynamicJs` 安全策略）。 */
  getSettings: () => Promise<McpBridgeSettings>;
  /** 提交配置变更并追加到撤销历史栈。 */
  commitConfiguration: (
    snapshot: ConfigurationSnapshot,
    label: string,
  ) => Promise<ConfigurationHistoryStatus>;
  /** 撤销最近一次配置修改。 */
  undoConfiguration: () => Promise<{
    snapshot: ConfigurationSnapshot;
    status: ConfigurationHistoryStatus;
  } | null>;
  /** 重做最近一次被撤销的配置修改。 */
  redoConfiguration: () => Promise<{
    snapshot: ConfigurationSnapshot;
    status: ConfigurationHistoryStatus;
  } | null>;
  /** 立即同步 DNR 规则集并返回同步完成后的 Promise。 */
  syncDnrRuleSets: () => Promise<void>;
  /** 刷新工具栏扩展图标状态。 */
  syncActionIcons: () => Promise<void>;
  /** 列出当前浏览器全部标签页信息。 */
  listTabs: () => Promise<McpTabInfo[]>;
  /** 列出当前留有命中日志的标签页摘要。 */
  listHitTabs: () => RuleHitTabSummary[];
  /** 获取指定标签页的命中摘要。 */
  getHitSummary: (tabId: number) => RuleHitSummary;
  /** 获取指定标签页的完整命中日志。 */
  getHitLog: (tabId: number) => RuleHitLog;
  /** 清空指定标签页的命中日志并返回最新摘要。 */
  clearHits: (tabId: number) => RuleHitSummary;
  /** 列出指定标签页中的手动 SSE 会话。 */
  listSseSessions: (tabId: number) => Promise<SseDebugSession[]>;
  /** 向指定标签页的手动 SSE 会话发送下一条事件。 */
  sendSseNext: (tabId: number, command: SseDebugSendNextCommand) => Promise<SseDebugSession>;
}

/** 命令执行结果（包含正常返回载荷或结构化错误，以及供审计日志展示的摘要）。 */
export type McpCommandExecutionOutcome =
  | {
      /** 执行成功标记。 */
      ok: true;
      /** 响应载荷。 */
      result: unknown;
      /** 审计摘要文案。 */
      auditSummary: string;
    }
  | {
      /** 执行失败标记。 */
      ok: false;
      /** 结构化错误体。 */
      error: McpRpcError;
      /** 审计摘要文案。 */
      auditSummary: string;
    };

/** 命令执行内部抛出的结构化错误。 */
class McpCommandError extends Error {
  /** 稳定错误码。 */
  readonly code: McpErrorCode;
  /** 可选错误明细。 */
  readonly details?: unknown;

  /**
   * 构造命令执行错误。
   * @param code 错误码
   * @param message 错误说明
   * @param details 可选错误明细
   */
  constructor(code: McpErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = 'McpCommandError';
    this.code = code;
    this.details = details;
  }
}

/**
 * 校验并提取合法非负整数 `tabId`。
 * @param params 入参对象
 * @returns 合法标签页 ID
 */
function requireTabId(params: Record<string, unknown> | undefined): number {
  /** 候选标签页 ID。 */
  const raw = params?.tabId;
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 0) {
    throw new McpCommandError(McpErrorCode.InvalidParams, 'tabId must be a non-negative integer.');
  }
  return raw;
}

/**
 * 校验并提取非空字符串参数。
 * @param params 入参对象
 * @param field 字段名
 * @returns 清理首尾空白后的非空字符串
 */
function requireNonEmptyString(
  params: Record<string, unknown> | undefined,
  field: string,
): string {
  /** 原始字段值。 */
  const raw = params?.[field];
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new McpCommandError(McpErrorCode.InvalidParams, `${field} must be a non-empty string.`);
  }
  return raw.trim();
}

/**
 * 校验并提取布尔值参数。
 * @param params 入参对象
 * @param field 字段名
 * @returns 布尔值
 */
function requireBoolean(params: Record<string, unknown> | undefined, field: string): boolean {
  /** 原始字段值。 */
  const raw = params?.[field];
  if (typeof raw !== 'boolean') {
    throw new McpCommandError(McpErrorCode.InvalidParams, `${field} must be a boolean.`);
  }
  return raw;
}

/**
 * 将扩展历史状态对象投影为 MCP 返回协议所需的紧凑历史摘要。
 * @param status 配置历史状态
 * @returns 紧凑历史摘要
 */
function toHistorySummary(status: ConfigurationHistoryStatus): McpHistoryStateSummary {
  return {
    canUndo: status.canUndo,
    canRedo: status.canRedo,
    undoLabel: status.undoLabel,
    redoLabel: status.redoLabel,
  };
}

/**
 * 二次硬校验动态 JS 规则安全策略（绝不轻信外部进程，始终以扩展本机持久化设置为准）。
 * @param allowDynamicJs 扩展端当前是否显式允许动态 JS 规则
 * @param violations 检测到的动态 JS 违规明细列表
 */
function assertDynamicJsPolicy(
  allowDynamicJs: boolean,
  violations: readonly McpDynamicJsViolation[],
): void {
  if (violations.length === 0 || allowDynamicJs) {
    return;
  }
  throw new McpCommandError(
    McpErrorCode.DynamicJsForbidden,
    'Blocked by ReqFreedom extension security policy: dynamic JS rules are disabled. Enable "Allow MCP dynamic JS rules" in ReqFreedom Options -> MCP Bridge if explicitly intended.',
    { violations },
  );
}

/**
 * 在提交配置后等待 DNR 同步并组装统一的变更回执。
 * @param deps 外部依赖集合
 * @param snapshot 生效后的配置快照
 * @param historyStatus 最新历史栈状态
 * @param extra 附带的分组/规则 ID 与迁移警告
 * @returns 统一变更回执
 */
async function buildMutationResult(
  deps: McpCommandDependencies,
  snapshot: ConfigurationSnapshot,
  historyStatus: ConfigurationHistoryStatus,
  extra?: {
    groupId?: string;
    ruleId?: string;
    warnings?: MigrationWarning[];
  },
): Promise<McpMutationResult> {
  // 关键步骤：显式等待本轮 DNR 同步完成，确保回传的 dnrIssues 反映最新注册状态。
  await deps.syncDnrRuleSets();
  await deps.syncActionIcons();
  /** 最新 DNR 注册失败明细。 */
  const dnrIssues = await deps.getDnrIssues();
  /** 最新规则总数。 */
  const ruleCount = snapshot.groups.reduce((count, group) => count + group.rules.length, 0);
  return {
    enabled: snapshot.enabled,
    groupCount: snapshot.groups.length,
    ruleCount,
    dnrIssues,
    history: toHistorySummary(historyStatus),
    ...(extra?.groupId ? { groupId: extra.groupId } : {}),
    ...(extra?.ruleId ? { ruleId: extra.ruleId } : {}),
    ...(extra?.warnings && extra.warnings.length > 0 ? { warnings: extra.warnings } : {}),
  };
}

/**
 * 统一执行来自本地 MCP Broker 的单条 RPC 命令，并产出审计日志摘要。
 * @param method RPC 方法名
 * @param params 可选参数对象
 * @param deps 扩展运行时依赖
 * @returns 结构化执行结果（不向外抛未捕获异常）
 */
export async function executeMcpRpcCommand(
  method: McpRpcMethod,
  params: Record<string, unknown> | undefined,
  deps: McpCommandDependencies,
): Promise<McpCommandExecutionOutcome> {
  /** 用于记录到扩展设置面板审计列表的简明摘要。 */
  let auditSummary: string = method;

  try {
    switch (method) {
      case McpRpcMethod.ConfigGetSummary: {
        /** 并行读取最新分组、开关、DNR 失败记录与 MCP 策略设置。 */
        const [groups, enabled, dnrIssues, settings] = await Promise.all([
          deps.getGroups(),
          deps.getEnabled(),
          deps.getDnrIssues(),
          deps.getSettings(),
        ]);
        /** 紧凑配置摘要。 */
        const summary = buildMcpConfigSummary(groups, enabled, dnrIssues, settings.allowDynamicJs);
        return { ok: true, result: summary, auditSummary: 'Read config summary' };
      }

      case McpRpcMethod.ConfigExport: {
        /** 并行读取完整分组与全局开关。 */
        const [groups, enabled] = await Promise.all([deps.getGroups(), deps.getEnabled()]);
        /** 标准 v6 导出配置对象。 */
        const exported = createConfigurationExport(groups, enabled);
        return { ok: true, result: exported, auditSummary: 'Export full configuration' };
      }

      case McpRpcMethod.ConfigGetRule: {
        /** 目标规则 ID。 */
        const ruleId = requireNonEmptyString(params, 'ruleId');
        auditSummary = `Read rule ${ruleId}`;
        /** 当前全部分组。 */
        const groups = await deps.getGroups();
        /** 查找结果。 */
        const found = findRuleWithGroup(groups, ruleId);
        if (!found) {
          throw new McpCommandError(McpErrorCode.NotFound, `Rule "${ruleId}" not found.`);
        }
        return {
          ok: true,
          result: {
            groupId: found.group.id,
            groupName: found.group.name,
            rule: found.rule,
          },
          auditSummary: `Read rule "${found.rule.name}"`,
        };
      }

      case McpRpcMethod.ConfigGetDnrIssues: {
        /** 当前 DNR 注册失败映射。 */
        const issues = await deps.getDnrIssues();
        return { ok: true, result: issues, auditSummary: 'Read DNR issues' };
      }

      case McpRpcMethod.ConfigSetGlobalEnabled: {
        /** 目标全局开关状态。 */
        const enabled = requireBoolean(params, 'enabled');
        auditSummary = enabled ? 'Enable ReqFreedom globally' : 'Disable ReqFreedom globally';
        /** 当前分组快照。 */
        const groups = await deps.getGroups();
        /** 新配置快照。 */
        const snapshot: ConfigurationSnapshot = { enabled, groups };
        /** 提交并记录到撤销栈。 */
        const historyStatus = await deps.commitConfiguration(
          snapshot,
          `${MCP_HISTORY_LABEL_PREFIX}: ${auditSummary}`,
        );
        /** 同步 DNR 后的完整变更回执。 */
        const result = await buildMutationResult(deps, snapshot, historyStatus);
        return { ok: true, result, auditSummary };
      }

      case McpRpcMethod.ConfigUpsertGroup: {
        /** 分组名称。 */
        const name = requireNonEmptyString(params, 'name');
        /** 可选已有分组 ID。 */
        const id = typeof params?.id === 'string' && params.id.trim() ? params.id.trim() : undefined;
        /** 可选启用态。 */
        const enabledParam = typeof params?.enabled === 'boolean' ? params.enabled : undefined;
        /** 当前分组与全局开关。 */
        const [groups, globalEnabled] = await Promise.all([deps.getGroups(), deps.getEnabled()]);
        /** 不可变更新后的分组结果。 */
        const { nextGroups, groupId, created } = upsertGroupInList(groups, {
          id,
          name,
          enabled: enabledParam,
        });
        auditSummary = created ? `Create group "${name}"` : `Update group "${name}"`;
        /** 新配置快照。 */
        const snapshot: ConfigurationSnapshot = { enabled: globalEnabled, groups: nextGroups };
        /** 提交变更并记录历史。 */
        const historyStatus = await deps.commitConfiguration(
          snapshot,
          `${MCP_HISTORY_LABEL_PREFIX}: ${auditSummary}`,
        );
        /** 同步 DNR 后的回执。 */
        const result = await buildMutationResult(deps, snapshot, historyStatus, { groupId });
        return { ok: true, result, auditSummary };
      }

      case McpRpcMethod.ConfigDeleteGroup: {
        /** 目标分组 ID。 */
        const groupId = requireNonEmptyString(params, 'groupId');
        auditSummary = `Delete group ${groupId}`;
        /** 当前分组与全局开关。 */
        const [groups, globalEnabled] = await Promise.all([deps.getGroups(), deps.getEnabled()]);
        /** 删除后的新分组列表。 */
        const { nextGroups, deletedGroup } = deleteGroupFromList(groups, groupId);
        if (!deletedGroup) {
          throw new McpCommandError(McpErrorCode.NotFound, `Group "${groupId}" not found.`);
        }
        auditSummary = `Delete group "${deletedGroup.name}"`;
        /** 新配置快照。 */
        const snapshot: ConfigurationSnapshot = { enabled: globalEnabled, groups: nextGroups };
        /** 提交变更并记录历史。 */
        const historyStatus = await deps.commitConfiguration(
          snapshot,
          `${MCP_HISTORY_LABEL_PREFIX}: ${auditSummary}`,
        );
        /** 同步 DNR 后的回执。 */
        const result = await buildMutationResult(deps, snapshot, historyStatus, { groupId });
        return { ok: true, result, auditSummary };
      }

      case McpRpcMethod.ConfigUpsertRule: {
        if (!isPlainRecord(params?.rule)) {
          throw new McpCommandError(McpErrorCode.InvalidParams, 'rule must be an object.');
        }
        /** 可选目标分组 ID。 */
        const targetGroupId =
          typeof params?.groupId === 'string' && params.groupId.trim()
            ? params.groupId.trim()
            : undefined;
        /** 并行读取当前分组、全局开关与 MCP 安全策略。 */
        const [groups, globalEnabled, settings] = await Promise.all([
          deps.getGroups(),
          deps.getEnabled(),
          deps.getSettings(),
        ]);
        /** 规范化、自动分配唯一 DNR ID 并执行全量校验。 */
        const { rule, issue } = prepareRuleForMcpUpsert(params.rule as unknown as Rule, groups);
        if (issue) {
          throw new McpCommandError(
            McpErrorCode.ValidationFailed,
            `Rule validation failed at "${issue.field}" (${issue.code}).`,
            issue,
          );
        }
        // 关键步骤：扩展侧二次硬校验动态 JS 规则安全策略，绝不信任外部输入。
        assertDynamicJsPolicy(settings.allowDynamicJs, findDynamicJsViolationsInRule(rule));

        /** 插入或更新规则后的新分组列表。 */
        const upserted = upsertRuleInGroups(groups, rule, targetGroupId);
        if (!upserted) {
          throw new McpCommandError(
            McpErrorCode.NotFound,
            `Target group "${targetGroupId ?? ''}" not found.`,
          );
        }
        auditSummary = upserted.created
          ? `Create rule "${rule.name}"`
          : `Update rule "${rule.name}"`;
        /** 新配置快照。 */
        const snapshot: ConfigurationSnapshot = {
          enabled: globalEnabled,
          groups: upserted.nextGroups,
        };
        /** 提交变更并记录历史。 */
        const historyStatus = await deps.commitConfiguration(
          snapshot,
          `${MCP_HISTORY_LABEL_PREFIX}: ${auditSummary}`,
        );
        /** 同步 DNR 后的回执。 */
        const result = await buildMutationResult(deps, snapshot, historyStatus, {
          groupId: upserted.groupId,
          ruleId: rule.id,
        });
        return { ok: true, result, auditSummary };
      }

      case McpRpcMethod.ConfigToggleRule: {
        /** 目标规则 ID。 */
        const ruleId = requireNonEmptyString(params, 'ruleId');
        /** 目标启用态。 */
        const enabled = requireBoolean(params, 'enabled');
        auditSummary = `${enabled ? 'Enable' : 'Disable'} rule ${ruleId}`;
        /** 当前分组与全局开关。 */
        const [groups, globalEnabled] = await Promise.all([deps.getGroups(), deps.getEnabled()]);
        /** 切换启用状态后的分组列表。 */
        const toggled = setRuleEnabledInGroups(groups, ruleId, enabled);
        if (!toggled) {
          throw new McpCommandError(McpErrorCode.NotFound, `Rule "${ruleId}" not found.`);
        }
        auditSummary = `${enabled ? 'Enable' : 'Disable'} rule "${toggled.rule.name}"`;
        /** 新配置快照。 */
        const snapshot: ConfigurationSnapshot = {
          enabled: globalEnabled,
          groups: toggled.nextGroups,
        };
        /** 提交变更并记录历史。 */
        const historyStatus = await deps.commitConfiguration(
          snapshot,
          `${MCP_HISTORY_LABEL_PREFIX}: ${auditSummary}`,
        );
        /** 同步 DNR 后的回执。 */
        const result = await buildMutationResult(deps, snapshot, historyStatus, {
          groupId: toggled.groupId,
          ruleId,
        });
        return { ok: true, result, auditSummary };
      }

      case McpRpcMethod.ConfigDeleteRule: {
        /** 目标规则 ID。 */
        const ruleId = requireNonEmptyString(params, 'ruleId');
        auditSummary = `Delete rule ${ruleId}`;
        /** 当前分组与全局开关。 */
        const [groups, globalEnabled] = await Promise.all([deps.getGroups(), deps.getEnabled()]);
        /** 删除规则后的分组列表。 */
        const deleted = deleteRuleFromGroups(groups, ruleId);
        if (!deleted) {
          throw new McpCommandError(McpErrorCode.NotFound, `Rule "${ruleId}" not found.`);
        }
        auditSummary = `Delete rule "${deleted.deletedRule.name}"`;
        /** 新配置快照。 */
        const snapshot: ConfigurationSnapshot = {
          enabled: globalEnabled,
          groups: deleted.nextGroups,
        };
        /** 提交变更并记录历史。 */
        const historyStatus = await deps.commitConfiguration(
          snapshot,
          `${MCP_HISTORY_LABEL_PREFIX}: ${auditSummary}`,
        );
        /** 同步 DNR 后的回执。 */
        const result = await buildMutationResult(deps, snapshot, historyStatus, {
          groupId: deleted.groupId,
          ruleId,
        });
        return { ok: true, result, auditSummary };
      }

      case McpRpcMethod.ConfigImport: {
        /** 配置 JSON 原文。 */
        const content = requireNonEmptyString(params, 'content');
        auditSummary = 'Import configuration';
        /** 核心层解析、迁移与校验结果。 */
        let parsed: ReturnType<typeof parseConfigurationExportWithReport>;
        try {
          parsed = parseConfigurationExportWithReport(content);
        } catch (error) {
          throw new McpCommandError(
            McpErrorCode.ValidationFailed,
            error instanceof Error ? error.message : 'Configuration validation failed.',
          );
        }
        /** 最新扩展安全设置。 */
        const settings = await deps.getSettings();
        // 关键步骤：整包导入同样在扩展侧强制校验动态 JS 安全策略。
        assertDynamicJsPolicy(
          settings.allowDynamicJs,
          findDynamicJsViolationsInGroups(parsed.configuration.groups),
        );
        /** 导入后的完整配置快照。 */
        const snapshot: ConfigurationSnapshot = {
          enabled: parsed.configuration.enabled,
          groups: parsed.configuration.groups,
        };
        /** 提交变更并记录历史。 */
        const historyStatus = await deps.commitConfiguration(
          snapshot,
          `${MCP_HISTORY_LABEL_PREFIX}: Import configuration`,
        );
        /** 同步 DNR 后的回执（附迁移警告）。 */
        const result = await buildMutationResult(deps, snapshot, historyStatus, {
          warnings: parsed.warnings,
        });
        return { ok: true, result, auditSummary };
      }

      case McpRpcMethod.ConfigUndo: {
        auditSummary = 'Undo last change';
        /** 撤销恢复结果。 */
        const restored = await deps.undoConfiguration();
        if (!restored) {
          throw new McpCommandError(McpErrorCode.NotFound, 'Nothing to undo in configuration history.');
        }
        /** 同步 DNR 后的回执。 */
        const result = await buildMutationResult(deps, restored.snapshot, restored.status);
        return { ok: true, result, auditSummary };
      }

      case McpRpcMethod.ConfigRedo: {
        auditSummary = 'Redo configuration change';
        /** 重做恢复结果。 */
        const restored = await deps.redoConfiguration();
        if (!restored) {
          throw new McpCommandError(McpErrorCode.NotFound, 'Nothing to redo in configuration history.');
        }
        /** 同步 DNR 后的回执。 */
        const result = await buildMutationResult(deps, restored.snapshot, restored.status);
        return { ok: true, result, auditSummary };
      }

      case McpRpcMethod.TabsList: {
        /** 当前浏览器全部标签页摘要。 */
        const tabs = await deps.listTabs();
        return { ok: true, result: tabs, auditSummary: 'List browser tabs' };
      }

      case McpRpcMethod.HitsListTabs: {
        /** 留有命中日志的标签页摘要。 */
        const hitTabs = deps.listHitTabs();
        return { ok: true, result: hitTabs, auditSummary: 'List hit log tabs' };
      }

      case McpRpcMethod.HitsGetSummary: {
        /** 目标标签页 ID。 */
        const tabId = requireTabId(params);
        /** 标签页命中摘要。 */
        const summary = deps.getHitSummary(tabId);
        return { ok: true, result: summary, auditSummary: `Read hit summary (tab #${tabId})` };
      }

      case McpRpcMethod.HitsGetLog: {
        /** 目标标签页 ID。 */
        const tabId = requireTabId(params);
        /** 标签页完整命中日志。 */
        const log = deps.getHitLog(tabId);
        return { ok: true, result: log, auditSummary: `Read hit log (tab #${tabId})` };
      }

      case McpRpcMethod.HitsClear: {
        /** 目标标签页 ID。 */
        const tabId = requireTabId(params);
        /** 清空后的命中摘要。 */
        const summary = deps.clearHits(tabId);
        return { ok: true, result: summary, auditSummary: `Clear hit log (tab #${tabId})` };
      }

      case McpRpcMethod.SseListSessions: {
        /** 目标标签页 ID。 */
        const tabId = requireTabId(params);
        /** 页面当前打开的手动 SSE 会话列表。 */
        const sessions = await deps.listSseSessions(tabId);
        return { ok: true, result: sessions, auditSummary: `List SSE sessions (tab #${tabId})` };
      }

      case McpRpcMethod.SseSendNext: {
        /** 目标标签页 ID。 */
        const tabId = requireTabId(params);
        /** 目标手动 SSE 会话 ID。 */
        const sessionId = requireNonEmptyString(params, 'sessionId');
        /** 查询当前标签页的手动 SSE 会话以获取最新游标与关联规则。 */
        const sessions = await deps.listSseSessions(tabId);
        /** 命中的目标运行时会话。 */
        const currentSession = sessions.find((item) => item.id === sessionId);
        if (!currentSession) {
          throw new McpCommandError(
            McpErrorCode.NotFound,
            `SSE debug session "${sessionId}" not found on tab #${tabId}.`,
          );
        }
        /** 关联的业务规则，用于读取预设事件与流结束行为。 */
        const groups = await deps.getGroups();
        /** 查找到的规则详情。 */
        const matchedRule = findRuleWithGroup(groups, currentSession.ruleId)?.rule;
        /** 若规则包含 SSE Mock 动作，提取其预设事件列表与结束行为。 */
        const sseAction =
          matchedRule && !isDnrRule(matchedRule) && !isDocumentPagePatchRule(matchedRule)
            ? matchedRule.pagePatch.actions.find(
                (action) =>
                  action.type === RuleActionType.MockResponse &&
                  action.delivery === MockResponseDelivery.Sse,
              )
            : undefined;
        /** 规则预设事件列表。 */
        const presetEvents: readonly SseEvent[] =
          sseAction && sseAction.type === RuleActionType.MockResponse && sseAction.delivery === MockResponseDelivery.Sse
            ? sseAction.sseEvents
            : [];
        /** 规则配置的流结束行为（缺省关闭）。 */
        const defaultEndBehavior: SseEndBehavior =
          sseAction && sseAction.type === RuleActionType.MockResponse && sseAction.delivery === MockResponseDelivery.Sse
            ? sseAction.sseEndBehavior
            : SseEndBehavior.Close;
        /** 发送模式：会话处于 KeptOpen 时默认发自定义事件，否则按游标发预设事件。 */
        const kind =
          params?.kind === SseDebugSendKind.Custom ||
          currentSession.status === SseDebugSessionStatus.KeptOpen ||
          currentSession.nextEventIndex >= currentSession.eventCount
            ? SseDebugSendKind.Custom
            : SseDebugSendKind.Preset;
        /** 待发送的事件内容（允许传入自定义 event 覆盖，否则取当前游标预设事件）。 */
        const rawEvent = params?.event ?? presetEvents[currentSession.nextEventIndex];
        /** 净化后的单条 SSE 事件。 */
        const event = parseSseEvent(rawEvent);
        if (!event) {
          throw new McpCommandError(
            McpErrorCode.InvalidParams,
            'Valid SSE event payload is required when no preset event is available at current index.',
          );
        }
        /** 实际使用的流结束行为（允许参数覆盖，默认取规则配置）。 */
        const endBehavior = Object.values(SseEndBehavior).includes(
          params?.endBehavior as SseEndBehavior,
        )
          ? (params?.endBehavior as SseEndBehavior)
          : defaultEndBehavior;
        /** 组装符合扩展内部协议的单步发送命令。 */
        const command: SseDebugSendNextCommand = {
          sessionId,
          kind,
          eventIndex: currentSession.nextEventIndex,
          event,
          eventCount: currentSession.eventCount,
          endBehavior,
        };
        /** 推进后的最新会话状态。 */
        const session = await deps.sendSseNext(tabId, command);
        return {
          ok: true,
          result: session,
          auditSummary: `Push SSE event #${command.eventIndex} (tab #${tabId})`,
        };
      }
    }
  } catch (error) {
    /** 归一化后的结构化错误体。 */
    const rpcError: McpRpcError =
      error instanceof McpCommandError
        ? {
            code: error.code,
            message: error.message,
            ...(error.details !== undefined ? { details: error.details } : {}),
          }
        : {
            code: McpErrorCode.InternalError,
            message: error instanceof Error ? error.message : 'Unexpected extension command error.',
          };
    return {
      ok: false,
      error: rpcError,
      auditSummary,
    };
  }
}
