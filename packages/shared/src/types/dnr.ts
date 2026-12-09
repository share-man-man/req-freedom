import type { DNR_ALLOWED_TRANSFORM_SCHEMES } from '../constants/dnr';
import type {
  DnrDomainType,
  DnrRequestMethod,
  DnrResourceType,
  DnrRuleActionType,
} from '../enums/dnr';
import type { HeaderOperation } from '../enums/rule';
import type { DnrRuleWarningCode } from '../enums/validation';

/** `URLTransform.scheme` 允许的协议字面量联合。 */
export type DnrTransformScheme = (typeof DNR_ALLOWED_TRANSFORM_SCHEMES)[number];

/** `QueryTransform.addOrReplaceParams` 中的单条查询参数操作项。 */
export interface DnrQueryKeyValue {
  /** 查询参数名（必填非空）。 */
  key: string;
  /** 查询参数值（允许为空串 `""`）。 */
  value: string;
  /** 为 `true` 时仅替换已存在的同名参数，缺省或 `false` 时不存在则追加。 */
  replaceOnly?: boolean;
}

/** `URLTransform.queryTransform` 查询参数增量改写配置。 */
export interface DnrQueryTransform {
  /** 要从查询串中移除的参数名列表。 */
  removeParams?: string[];
  /** 要新增或替换的查询参数键值对列表。 */
  addOrReplaceParams?: DnrQueryKeyValue[];
}

/** `URLTransform` 除 `query` / `queryTransform` 互斥字段外的公共字段。 */
interface DnrUrlTransformBase {
  /** 替换后的协议（不允许 `""`）。 */
  scheme?: DnrTransformScheme;
  /** 替换后的主机名（ASCII / punycode 或方括号 IPv6，不允许 `""`）。 */
  host?: string;
  /** 替换后的端口；`""` 表示移除端口，非空为 `1`–`65535` 纯数字串。 */
  port?: string;
  /** 替换后的路径；`""` 表示清空路径。 */
  path?: string;
  /** 替换后的用户名；`""` 表示清空用户名（仅协议/JSON 导入保留）。 */
  username?: string;
  /** 替换后的密码；`""` 表示清空密码（仅协议/JSON 导入保留）。 */
  password?: string;
  /** 替换后的 fragment；`""` 表示清空，非空必须以 `#` 开头。 */
  fragment?: string;
}

/**
 * Chrome DNR `URLTransform`（`query` 与 `queryTransform` 编译期互斥）。
 *
 * `port`、`path`、`query`、`fragment`、`username`、`password` 传 `""` 表示清空该段，
 * `undefined`（省略）表示保持原 URL 对应部分不变。
 */
export type DnrUrlTransform = DnrUrlTransformBase &
  (
    | {
        /** 完整替换查询串；`""` 表示清空，非空必须以 `?` 开头。 */
        query?: string;
        /** 与 `query` 互斥。 */
        queryTransform?: never;
      }
    | {
        /** 与 `queryTransform` 互斥。 */
        query?: never;
        /** 增量增删改查询参数。 */
        queryTransform?: DnrQueryTransform;
      }
  );

/** Chrome DNR `Redirect`（四选一严格互斥）。 */
export type DnrRedirect =
  | {
      /** 重定向目标绝对 URL（允许 `http:` / `https:` / `chrome-extension:`）。 */
      url: string;
      /** 与 `url` 互斥。 */
      extensionPath?: never;
      /** 与 `url` 互斥。 */
      regexSubstitution?: never;
      /** 与 `url` 互斥。 */
      transform?: never;
    }
  | {
      /** 扩展包内相对路径，必须以 `/` 开头（仅协议/JSON 导入保留）。 */
      extensionPath: string;
      /** 与 `extensionPath` 互斥。 */
      url?: never;
      /** 与 `extensionPath` 互斥。 */
      regexSubstitution?: never;
      /** 与 `extensionPath` 互斥。 */
      transform?: never;
    }
  | {
      /** 正则替换模板，需配合 `condition.regexFilter` 使用（支持 `\0` 与 `\1`–`\9`）。 */
      regexSubstitution: string;
      /** 与 `regexSubstitution` 互斥。 */
      url?: never;
      /** 与 `regexSubstitution` 互斥。 */
      extensionPath?: never;
      /** 与 `regexSubstitution` 互斥。 */
      transform?: never;
    }
  | {
      /** 按 URL 组件执行的声明式变换（至少包含 1 个已定义子字段）。 */
      transform: DnrUrlTransform;
      /** 与 `transform` 互斥。 */
      url?: never;
      /** 与 `transform` 互斥。 */
      extensionPath?: never;
      /** 与 `transform` 互斥。 */
      regexSubstitution?: never;
    };

/** Chrome DNR `ModifyHeaderInfo`（`remove` 禁填 `value`；`set`/`append` 必填 `value`，允许 `""`）。 */
export type DnrModifyHeaderInfo =
  | {
      /** HTTP Header 名称。 */
      header: string;
      /** 移除操作。 */
      operation: HeaderOperation.Remove;
      /** Chrome DNR 禁止 `remove` 携带 `value`。 */
      value?: never;
    }
  | {
      /** HTTP Header 名称。 */
      header: string;
      /** 设置或追加操作。 */
      operation: HeaderOperation.Set | HeaderOperation.Append;
      /** Header 值（允许为空串 `""`）。 */
      value: string;
    };

/** DNR 重定向动作。 */
interface DnrRedirectAction {
  /** 动作类型。 */
  type: DnrRuleActionType.Redirect;
  /** 四选一重定向配置。 */
  redirect: DnrRedirect;
}

/** DNR 修改请求/响应头动作（`requestHeaders` 与 `responseHeaders` 至少填一个且均不可为 `[]`）。 */
interface DnrModifyHeadersAction {
  /** 动作类型。 */
  type: DnrRuleActionType.ModifyHeaders;
  /** 请求头修改项列表；指定时不可为空数组。 */
  requestHeaders?: DnrModifyHeaderInfo[];
  /** 响应头修改项列表；指定时不可为空数组。 */
  responseHeaders?: DnrModifyHeaderInfo[];
}

/** Chrome DNR `RuleAction` 判别联合（覆盖全部 6 种原生动作）。 */
export type DnrRuleAction =
  | {
      /** 拦截请求。 */
      type: DnrRuleActionType.Block;
    }
  | {
      /** 放行当前请求。 */
      type: DnrRuleActionType.Allow;
    }
  | {
      /** 协议升级为 HTTPS。 */
      type: DnrRuleActionType.UpgradeScheme;
    }
  | {
      /** 放行整个文档树请求（仅允许 `main_frame` / `sub_frame`）。 */
      type: DnrRuleActionType.AllowAllRequests;
    }
  | DnrRedirectAction
  | DnrModifyHeadersAction;

/** Chrome DNR `HeaderInfo`（用于 `responseHeaders` / `excludedResponseHeaders` 条件，Chrome 128+）。 */
export interface DnrHeaderInfo {
  /** 响应头名称（归一化转小写）。 */
  header: string;
  /** 允许匹配的 glob 值列表；支持 `*`（任意字符）、`?`（0 或 1 个字符）与 `\*`/`\?` 转义，允许 `""`。 */
  values?: string[];
  /** 排除匹配的 glob 值列表；语法同 `values`，仅设本字段时仍要求头存在。 */
  excludedValues?: string[];
}

/** Chrome DNR `RuleCondition`（完整覆盖全部 20 个原生字段）。 */
export interface DnrRuleCondition {
  /** URL 过滤表达式（ASCII，非空，禁 `||*` 开头，与 `regexFilter` 互斥）。 */
  urlFilter?: string;
  /** RE2 正则过滤表达式（ASCII，非空，与 `urlFilter` 互斥）。 */
  regexFilter?: string;
  /** `urlFilter` / `regexFilter` 是否区分大小写（Chrome 118+ 默认 `false`）。 */
  isUrlFilterCaseSensitive?: boolean;
  /** 匹配发起方域名列表（Chrome 101+，正向不可为 `[]`，与 `domains`/`excludedDomains` 整对互斥）。 */
  initiatorDomains?: string[];
  /** 排除发起方域名列表（Chrome 101+，优先于 `initiatorDomains`，与旧对互斥）。 */
  excludedInitiatorDomains?: string[];
  /** 匹配目标请求域名列表（Chrome 101+，正向不可为 `[]`）。 */
  requestDomains?: string[];
  /** 排除目标请求域名列表（Chrome 101+，优先于 `requestDomains`）。 */
  excludedRequestDomains?: string[];
  /** 匹配顶层文档域名列表（Chrome 145+，无顶层文档时回退发起方域名，正向不可为 `[]`）。 */
  topDomains?: string[];
  /** 排除顶层文档域名列表（Chrome 145+，优先于 `topDomains`）。 */
  excludedTopDomains?: string[];
  /** 第一方 / 第三方请求过滤。 */
  domainType?: DnrDomainType;
  /**
   * @deprecated Chrome 101 起废弃，请改用 `initiatorDomains`；与 `{initiatorDomains, excludedInitiatorDomains}` 整对互斥。
   */
  domains?: string[];
  /**
   * @deprecated Chrome 101 起废弃，请改用 `excludedInitiatorDomains`；与 `{initiatorDomains, excludedInitiatorDomains}` 整对互斥。
   */
  excludedDomains?: string[];
  /** 匹配资源类型列表（与 `excludedResourceTypes` 互斥，正向不可为 `[]`）。 */
  resourceTypes?: DnrResourceType[];
  /**
   * 排除资源类型列表（与 `resourceTypes` 互斥）。
   *
   * 仅当 `resourceTypes` 与本字段**同时省略**时默认排除 `main_frame`；
   * 显式传入 `[]` 表示不排除任何类型（含 `main_frame`），归一化必须保留。
   */
  excludedResourceTypes?: DnrResourceType[];
  /** 匹配请求方法列表（Chrome 91+，与 `excludedRequestMethods` 互斥，指定后仅匹配 HTTP/HTTPS）。 */
  requestMethods?: DnrRequestMethod[];
  /** 排除请求方法列表（Chrome 91+，与 `requestMethods` 互斥，不排除非 HTTP/HTTPS 请求）。 */
  excludedRequestMethods?: DnrRequestMethod[];
  /** 匹配标签页 ID 列表（仅 session 规则支持，`-1` 表示非标签页请求，正向不可为 `[]`）。 */
  tabIds?: number[];
  /** 排除标签页 ID 列表（仅 session 规则支持，优先于 `tabIds`，`-1` 表示非标签页请求）。 */
  excludedTabIds?: number[];
  /** 匹配响应头条件列表（Chrome 128+，响应头阶段评估，正向不可为 `[]`）。 */
  responseHeaders?: DnrHeaderInfo[];
  /** 排除响应头条件列表（Chrome 128+，优先于 `responseHeaders`）。 */
  excludedResponseHeaders?: DnrHeaderInfo[];
}

/** 与 `chrome.declarativeNetRequest.Rule` 1:1 对应的平台无关纯数据规则结构。 */
export interface DnrNativeRule {
  /** DNR 数字规则 ID（必填，`1..2147483647` 安全整数）。 */
  id: number;
  /** 规则优先级（可选，`1..2147483647` 安全整数，默认 `1`）。 */
  priority?: number;
  /** 命中后执行的单个原生动作。 */
  action: DnrRuleAction;
  /** 规则匹配条件。 */
  condition: DnrRuleCondition;
}

/** DNR 规则的非阻塞校验警告（不阻止保存或导入）。 */
export interface DnrRuleWarning {
  /** 关联字段路径。 */
  field: string;
  /** 稳定的警告码。 */
  code: DnrRuleWarningCode;
  /** 涉及的 DNR 数字 ID（仅跨池重号等场景附带）。 */
  dnrId?: number;
  /** 涉及冲突的业务规则 ID 列表（仅跨池重号场景附带）。 */
  ruleIds?: string[];
}
