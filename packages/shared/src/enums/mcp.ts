/** MCP 桥接客户端当前的连接状态。 */
export enum McpConnectionStatus {
  /** 用户未开启 MCP 桥接。 */
  Disabled = 'disabled',
  /** 已开启但当前未连接（例如本地 MCP 进程未运行或正在等待重连）。 */
  Disconnected = 'disconnected',
  /** 正在建立 WebSocket 连接或握手认证。 */
  Connecting = 'connecting',
  /** 已与本机 MCP Broker 建立认证连接并就绪。 */
  Connected = 'connected',
  /** 连接或认证发生明确错误（例如 Token 不匹配）。 */
  Error = 'error',
}

/** 扩展侧通过本地 WebSocket 暴露给 MCP Server 的 RPC 方法名。 */
export enum McpRpcMethod {
  /** 读取当前配置紧凑摘要（含全局开关、分组/规则概览、DNR 问题数与策略开关）。 */
  ConfigGetSummary = 'config.getSummary',
  /** 导出完整 v6 配置 JSON。 */
  ConfigExport = 'config.export',
  /** 按规则 ID 读取单条完整规则及其所属分组。 */
  ConfigGetRule = 'config.getRule',
  /** 切换全局规则总开关。 */
  ConfigSetGlobalEnabled = 'config.setGlobalEnabled',
  /** 新建或更新规则分组元信息（名称 / 启用态）。 */
  ConfigUpsertGroup = 'config.upsertGroup',
  /** 删除指定规则分组。 */
  ConfigDeleteGroup = 'config.deleteGroup',
  /** 新建或更新单条规则（自动分配唯一 DNR ID 并执行完整校验）。 */
  ConfigUpsertRule = 'config.upsertRule',
  /** 显式设置单条规则的启用状态。 */
  ConfigToggleRule = 'config.toggleRule',
  /** 删除单条规则。 */
  ConfigDeleteRule = 'config.deleteRule',
  /** 导入完整配置（兼容 v2–v6，经核心层校验与迁移后原子替换）。 */
  ConfigImport = 'config.import',
  /** 撤销最近一次配置修改。 */
  ConfigUndo = 'config.undo',
  /** 重做最近一次被撤销的配置修改。 */
  ConfigRedo = 'config.redo',
  /** 读取当前 DNR 注册失败明细。 */
  ConfigGetDnrIssues = 'config.getDnrIssues',
  /** 列出当前浏览器全部标签页及其窗口/标签组 ID（便于配置 scope 与 tabIds）。 */
  TabsList = 'tabs.list',
  /** 列出当前留有命中日志的标签页摘要列表。 */
  HitsListTabs = 'hits.listTabs',
  /** 读取指定标签页的命中摘要。 */
  HitsGetSummary = 'hits.getSummary',
  /** 读取指定标签页的完整命中日志。 */
  HitsGetLog = 'hits.getLog',
  /** 清空指定标签页的命中日志。 */
  HitsClear = 'hits.clear',
  /** 列出指定标签页中打开的手动 SSE 调试会话。 */
  SseListSessions = 'sse.listSessions',
  /** 向指定标签页的手动 SSE 会话发送下一条事件。 */
  SseSendNext = 'sse.sendNext',
}

/** MCP Bridge RPC 与本地 Broker 返回的结构化错误码。 */
export enum McpErrorCode {
  /** 握手 Token 或 Origin 校验未通过。 */
  Unauthorized = 'UNAUTHORIZED',
  /** 当前没有已连接的 Chrome 扩展客户端。 */
  BridgeDisconnected = 'BRIDGE_DISCONNECTED',
  /** 扩展侧执行超时。 */
  RequestTimeout = 'REQUEST_TIMEOUT',
  /** 入参缺少必填字段或类型非法。 */
  InvalidParams = 'INVALID_PARAMS',
  /** 规则或配置语义校验未通过。 */
  ValidationFailed = 'VALIDATION_FAILED',
  /** 规则包含动态 JS 执行能力，但当前策略禁止 MCP 写入此类规则。 */
  DynamicJsForbidden = 'DYNAMIC_JS_FORBIDDEN',
  /** 目标分组、规则或会话不存在。 */
  NotFound = 'NOT_FOUND',
  /** 内部未预期错误。 */
  InternalError = 'INTERNAL_ERROR',
}

/** 触发默认动态 JS 安全拦截的具体规则动作类别。 */
export enum McpDynamicJsViolationReason {
  /** 文档级页面补丁注入 JavaScript 脚本（`insert-script` 且 `codeType === 'js'`）。 */
  InsertScriptJs = 'insert-script-js',
  /** 响应 Mock 使用动态 JavaScript 函数（`mock-response` 且 `mode === 'dynamic'`）。 */
  DynamicMockResponse = 'dynamic-mock-response',
  /** 请求体改写使用动态 JavaScript 函数（`modify-request` 且 `body.sourceMode === 'dynamic'`）。 */
  DynamicRequestBody = 'dynamic-request-body',
}
