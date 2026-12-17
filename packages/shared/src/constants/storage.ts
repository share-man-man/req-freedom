/** storage 中规则分组列表的键名（顶层文档模型：分组内嵌套规则）。 */
export const STORAGE_KEY_GROUPS = 'req-freedom:groups';

/** storage 中全局开关的键名。 */
export const STORAGE_KEY_ENABLED = 'req-freedom:enabled';

/** storage.session 中配置撤销 / 重做历史的键名。 */
export const STORAGE_KEY_CONFIGURATION_HISTORY = 'req-freedom:configuration-history';

/** 跨 options / popup 串行提交配置历史时使用的 Web Lock 名称。 */
export const CONFIGURATION_HISTORY_LOCK_NAME = 'req-freedom:configuration-history-write';

/** storage 中界面语言的键名（值为 i18next 语言代码，如 'zh-CN' / 'en'）。 */
export const STORAGE_KEY_LOCALE = 'req-freedom:locale';

/** storage 中界面主题的键名（值为 ThemeMode）。 */
export const STORAGE_KEY_THEME = 'req-freedom:theme';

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

/** 导入 / 导出文件当前使用的配置 schema 版本。 */
export const CONFIG_EXPORT_SCHEMA_VERSION = 6;

/** 当前版本可以导入的配置 schema 版本。 */
export const SUPPORTED_CONFIG_EXPORT_SCHEMA_VERSIONS = [2, 3, 4, 5, 6] as const;

/** 旧版本规则中「改请求体」动作的类型标识，用于兼容迁移到 ModifyRequest。 */
export const LEGACY_MODIFY_REQUEST_BODY_ACTION_TYPE = 'modify-request-body';

/** 导出配置文件的文件名固定前缀。 */
export const CONFIG_EXPORT_FILE_NAME_PREFIX = 'req-freedom-config';

/** storage.local 中保存本地 MCP WebSocket 桥接配置的键名。 */
export const STORAGE_KEY_MCP_SETTINGS = 'req-freedom:mcp-settings';

/** storage.session 中保存 MCP 桥接实时连接状态与最近操作记录的键名。 */
export const STORAGE_KEY_MCP_RUNTIME_STATE = 'req-freedom:mcp-runtime-state';
