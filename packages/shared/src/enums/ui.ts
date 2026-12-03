/** 扩展界面可持久化的明暗主题。 */
export enum ThemeMode {
  /** 跟随操作系统的颜色方案。 */
  System = 'system',
  /** 固定使用浅色主题。 */
  Light = 'light',
  /** 固定使用深色主题。 */
  Dark = 'dark',
}

/** 通用异步数据加载状态。 */
export enum LoadStatus {
  /** 正在读取数据。 */
  Loading = 'loading',
  /** 数据已经成功读取。 */
  Ready = 'ready',
  /** 数据读取失败。 */
  Error = 'error',
}

/** 下拉筛选中表示“全部（不过滤）”的统一哨兵值。 */
export const FILTER_ALL = 'all' as const;

/** 规则状态筛选的统一取值。 */
export enum RuleStatusFilter {
  /** 展示全部规则分组。 */
  All = 'all',
  /** 仅展示已启用分组。 */
  Enabled = 'enabled',
  /** 仅展示已停用分组。 */
  Disabled = 'disabled',
}

/** 规则管理页的主视图。 */
export enum OptionsView {
  /** 规则与分组管理视图。 */
  Rules = 'rules',
  /** 请求命中日志视图。 */
  Logs = 'logs',
}

/** 规则导入对话框支持的导入方式标签页。 */
export enum RuleImportTab {
  /** 导入 ReqFreedom 配置文件。 */
  Config = 'config',
  /** 从 HAR 批量导入 Mock 规则。 */
  Har = 'har',
  /** 从 cURL 创建单条规则。 */
  Curl = 'curl',
}
