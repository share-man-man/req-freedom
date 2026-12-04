import {
  DEFAULT_REQUEST_BODY_SOURCE_MODE,
  isPlainRecord,
  LEGACY_MODIFY_REQUEST_BODY_ACTION_TYPE,
  RequestBodyMode,
  RequestBodySourceMode,
  RuleActionType,
  type ModifyRequestAction,
  type RequestBodyModification,
  type Rule,
  type RuleAction,
  type RuleGroup,
} from '@req-freedom/shared';

/** 规则分组迁移结果。 */
export interface RuleGroupsMigrationResult {
  /** 迁移后的最新规则分组列表。 */
  groups: RuleGroup[];
  /** 是否实际发生了旧数据迁移。 */
  migrated: boolean;
}

/**
 * 判断原始动作对象是否为历史版本的 `modify-request-body` 动作。
 * @param record 原始动作对象
 * @returns 属于历史请求体改写动作时返回 true
 */
export function isLegacyModifyRequestBodyAction(record: Record<string, unknown>): boolean {
  return record.type === LEGACY_MODIFY_REQUEST_BODY_ACTION_TYPE;
}

/**
 * 将请求体改写配置封装为统一的 `modify-request` 动作，供存储迁移与旧版配置导入共用。
 * @param body 已归一化或已校验的请求体改写配置
 * @returns 迁移后的请求改写动作
 */
export function createMigratedModifyRequestAction(
  body: RequestBodyModification,
): ModifyRequestAction {
  return {
    type: RuleActionType.ModifyRequest,
    body,
  };
}

/**
 * 将历史版本中的 `modify-request-body` 动作迁移为统一的 `modify-request` 动作。
 *
 * 非历史动作原样返回；若历史字段缺省，按旧版默认语义补齐，确保已持久化数据始终可读。
 * @param rawAction 存储或旧版配置中的原始动作对象
 * @returns 迁移后的动作与迁移标记
 */
function migrateLegacyRuleAction(rawAction: unknown): {
  /** 迁移后的动作对象。 */
  action: RuleAction;
  /** 是否由历史结构迁移而来。 */
  migrated: boolean;
} {
  if (!isPlainRecord(rawAction)) {
    return { action: rawAction as RuleAction, migrated: false };
  }
  /** 便于字段检查的原始动作记录。 */
  const record = rawAction;
  if (!isLegacyModifyRequestBodyAction(record)) {
    return { action: rawAction as unknown as RuleAction, migrated: false };
  }
  /** 历史动作中的请求体内容来源，异常值回退到默认来源。 */
  const sourceMode = Object.values(RequestBodySourceMode).includes(
    record.sourceMode as RequestBodySourceMode,
  )
    ? (record.sourceMode as RequestBodySourceMode)
    : DEFAULT_REQUEST_BODY_SOURCE_MODE;
  /** 历史动作中的静态改写模式，异常值回退到整体替换。 */
  const mode = Object.values(RequestBodyMode).includes(record.mode as RequestBodyMode)
    ? (record.mode as RequestBodyMode)
    : RequestBodyMode.Replace;
  /** 历史动作中的静态请求体内容。 */
  const content = typeof record.content === 'string' ? record.content : '';
  /** 迁移后的统一请求改写动作。 */
  const action = createMigratedModifyRequestAction({
    sourceMode,
    mode,
    content,
    ...(typeof record.functionCode === 'string' ? { functionCode: record.functionCode } : {}),
  });
  return { action, migrated: true };
}

/**
 * 幂等迁移规则分组中的历史动作结构，不修改原始入参。
 * @param rawGroups storage 中读取的规则分组列表
 * @returns 迁移后的分组列表及是否发生迁移的标记
 */
export function migrateRuleGroups(rawGroups: readonly RuleGroup[]): RuleGroupsMigrationResult {
  /** 是否存在任意规则动作被迁移。 */
  let migrated = false;
  /** 迁移后的规则分组列表。 */
  const groups = rawGroups.map((group): RuleGroup => {
    /** 当前分组内是否有规则动作发生迁移。 */
    let groupChanged = false;
    /** 迁移后的组内规则列表。 */
    const rules = group.rules.map((rule): Rule => {
      /** 当前规则内是否有动作发生迁移。 */
      let ruleChanged = false;
      /** 迁移后的规则动作列表。 */
      const actions = rule.actions.map((action) => {
        /** 单个动作的迁移结果。 */
        const result = migrateLegacyRuleAction(action);
        if (result.migrated) {
          ruleChanged = true;
        }
        return result.action;
      });
      if (!ruleChanged) {
        return rule;
      }
      groupChanged = true;
      return { ...rule, actions };
    });
    if (!groupChanged) {
      return group;
    }
    migrated = true;
    return { ...group, rules };
  });
  return { groups: migrated ? groups : [...rawGroups], migrated };
}
