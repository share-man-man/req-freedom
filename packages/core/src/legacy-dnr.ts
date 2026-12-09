import type {
  BodyMatcher,
  HeaderOperation,
  HttpMethod,
  MatchType,
  RuleScope,
} from '@req-freedom/shared';
import { isPlainRecord, RuleExecutionChannel } from '@req-freedom/shared';

/** 历史 v2–v4 配置中的 DNR 动作类型标识（仅用于内部兼容导入与迁移，不对外导出）。 */
export enum LegacyDnrActionType {
  /** 拦截请求。 */
  Block = 'block',
  /** 重定向请求。 */
  Redirect = 'redirect',
  /** 注入 URL 查询参数。 */
  InjectParams = 'inject-params',
  /** 修改请求/响应头（历史 kebab-case）。 */
  ModifyHeaders = 'modify-headers',
}

/** 历史 v2–v4 配置中的 Header 修改目标（仅用于内部兼容导入与迁移）。 */
export enum LegacyHeaderTarget {
  /** 请求头。 */
  Request = 'request',
  /** 响应头。 */
  Response = 'response',
}

/** 历史 v2–v4 中单条 DNR 规则内不能共存的互斥路由动作集合。 */
export const LEGACY_EXCLUSIVE_DNR_ACTION_TYPES: ReadonlySet<string> = new Set([
  LegacyDnrActionType.Block,
  LegacyDnrActionType.Redirect,
  LegacyDnrActionType.InjectParams,
]);

/** 历史 v2–v4 中所有 DNR 动作类型集合。 */
export const LEGACY_DNR_ACTION_TYPES: ReadonlySet<string> = new Set(
  Object.values(LegacyDnrActionType),
);

/** 历史 v2–v4 DNR 规则上的混合字段名集合（v5 DNR 规则严禁携带）。 */
export const LEGACY_DNR_MIXED_FIELDS = [
  'matchType',
  'pattern',
  'methods',
  'actions',
  'bodyMatch',
  'scope',
] as const;

/** 历史 v2–v4 DNR Header 修改项结构。 */
export interface LegacyHeaderModification {
  /** 作用目标（请求头或响应头）。 */
  target: LegacyHeaderTarget;
  /** 操作类型。 */
  operation: HeaderOperation;
  /** Header 名称。 */
  header: string;
  /** Header 值（`remove` 时可省略）。 */
  value?: string;
}

/** 历史 v2–v4 DNR 动作判别联合。 */
export type LegacyDnrAction =
  | {
      /** 拦截动作。 */
      type: LegacyDnrActionType.Block;
    }
  | {
      /** 重定向动作。 */
      type: LegacyDnrActionType.Redirect;
      /** 目标地址或正则替换模板。 */
      redirectUrl: string;
    }
  | {
      /** 查询参数注入动作。 */
      type: LegacyDnrActionType.InjectParams;
      /** 参数键值对。 */
      params: Record<string, string>;
    }
  | {
      /** Header 改写动作。 */
      type: LegacyDnrActionType.ModifyHeaders;
      /** 修改项列表。 */
      headers: LegacyHeaderModification[];
    };

/** 历史 v2–v4 平铺 DNR 规则结构。 */
export interface LegacyDnrRule {
  /** 业务规则 ID。 */
  id: string;
  /** 规则名称。 */
  name: string;
  /** 是否启用。 */
  enabled: boolean;
  /** 执行通道（固定为 `dnr`）。 */
  channel: RuleExecutionChannel.Dnr;
  /** 历史 URL 匹配方式。 */
  matchType: MatchType;
  /** 历史 URL 匹配模式。 */
  pattern: string;
  /** 历史大写 HTTP 方法列表。 */
  methods: HttpMethod[];
  /** 历史异常残留的请求体匹配条件。 */
  bodyMatch?: BodyMatcher;
  /** 历史作用域条件。 */
  scope?: RuleScope;
  /** 历史动作列表（1~2 个）。 */
  actions: LegacyDnrAction[];
}

/**
 * 判断未知规则记录是否为尚未迁移到 v5 `dnr` 结构的历史 DNR 规则。
 * @param value 存储或配置中的原始规则值
 * @returns 为历史平铺 DNR 规则时返回 true
 */
export function isLegacyDnrRuleRecord(value: unknown): value is Record<string, unknown> {
  return isPlainRecord(value) && value.channel === RuleExecutionChannel.Dnr && !('dnr' in value);
}
