/** 规则草稿同步校验错误码，与扩展端 `ruleEditor.validation.*` 文案键一一对应。 */
export enum RuleValidationCode {
  /** 未选择任何动作。 */
  ActionsRequired = 'actionsRequired',
  /** 动作类型与规则执行通道不匹配。 */
  ActionChannelMismatch = 'actionChannelMismatch',
  /** 规则内存在重复的动作类型。 */
  DuplicateActionType = 'duplicateActionType',
  /** 脚本注入必须单独使用，不能与其他动作组合。 */
  InsertScriptMustBeStandalone = 'insertScriptMustBeStandalone',
  /** 脚本注入按页面 GET 导航匹配，限定方法时必须包含 GET。 */
  InsertScriptMethodInvalid = 'insertScriptMethodInvalid',
  /** 规则名称为空。 */
  NameRequired = 'nameRequired',
  /** URL 匹配内容为空。 */
  PatternRequired = 'patternRequired',
  /** DNR 网络层匹配内容包含非 ASCII 字符。 */
  PatternAsciiOnly = 'patternAsciiOnly',
  /** 完全相等匹配的 URL 不是完整绝对 HTTP(S) 地址。 */
  PatternUrlAbsolute = 'patternUrlAbsolute',
  /** URL 匹配正则语法错误。 */
  PatternRegexInvalid = 'patternRegexInvalid',
  /** 改写请求体时包含了无请求体方法（GET / HEAD 或全部方法）。 */
  BodyMethodsRequired = 'bodyMethodsRequired',
  /** 请求体匹配仅适用于不含脚本注入的页面补丁规则。 */
  BodyMatchChannelInvalid = 'bodyMatchChannelInvalid',
  /** 请求体匹配值为空。 */
  BodyMatchValueRequired = 'bodyMatchValueRequired',
  /** 请求体匹配正则语法错误。 */
  BodyMatchRegexInvalid = 'bodyMatchRegexInvalid',
  /** 限定作用域时未选择任何目标对象。 */
  ScopeTargetRequired = 'scopeTargetRequired',
  /** 同时选择了多个互斥的 DNR 路由动作。 */
  ExclusiveDnrActions = 'exclusiveDnrActions',
  /** 重定向目标地址为空。 */
  RedirectUrlRequired = 'redirectUrlRequired',
  /** 非正则重定向目标地址不是绝对 HTTP(S) 地址。 */
  RedirectUrlAbsolute = 'redirectUrlAbsolute',
  /** 正则重定向引用了超出捕获组数量的反向引用。 */
  RedirectCaptureGroupOutOfRange = 'redirectCaptureGroupOutOfRange',
  /** 参数注入未配置任何有效参数。 */
  InjectParamsEmpty = 'injectParamsEmpty',
  /** DNR Header 改写未配置任何修改项。 */
  ModifyHeadersEmpty = 'modifyHeadersEmpty',
  /** DNR Header 名称为空。 */
  HeaderNameRequired = 'headerNameRequired',
  /** Header 名称不符合 HTTP token 规范。 */
  HeaderNameInvalid = 'headerNameInvalid',
  /** Header 值包含换行、空字符或非 Latin-1 字符。 */
  HeaderValueInvalid = 'headerValueInvalid',
  /** DNR 请求头追加使用了不在浏览器白名单中的名称。 */
  DnrAppendHeaderUnsupported = 'dnrAppendHeaderUnsupported',
  /** 注入脚本/样式代码为空。 */
  InsertScriptCodeRequired = 'insertScriptCodeRequired',
  /** Mock 状态码超出合法 HTTP 状态码范围或不是整数。 */
  MockStatusCodeRange = 'mockStatusCodeRange',
  /** Mock 状态说明包含非法字符。 */
  MockStatusTextInvalid = 'mockStatusTextInvalid',
  /** Mock 延迟不是非负有限数字。 */
  MockDelayInvalid = 'mockDelayInvalid',
  /** Mock 基于真实响应开关未配合动态模式使用。 */
  MockPassthroughRequiresDynamic = 'mockPassthroughRequiresDynamic',
  /** SSE Mock 组合配置或事件字段不合法。 */
  MockSseConfigInvalid = 'mockSseConfigInvalid',
  /** SSE Mock 未配置任何事件。 */
  SseEventsRequired = 'sseEventsRequired',
  /** 动态 Mock 函数代码为空。 */
  DynamicMockFunctionRequired = 'dynamicMockFunctionRequired',
  /** 网络限速档位或延迟/带宽数值不合法。 */
  DelayConfigInvalid = 'delayConfigInvalid',
  /** 页面请求改写中存在空请求头名称。 */
  RequestHeaderNameRequired = 'requestHeaderNameRequired',
  /** 页面请求改写既未配置请求头也未开启请求体改写。 */
  ModifyRequestEmpty = 'modifyRequestEmpty',
  /** 静态请求体改写内容为空。 */
  RequestBodyContentRequired = 'requestBodyContentRequired',
  /** 动态请求体改写函数代码为空。 */
  RequestBodyFunctionRequired = 'requestBodyFunctionRequired',
}

/** 配置文件导入解析错误码，与扩展端 `configTransfer.*` 文案键一一对应。 */
export enum ConfigExportErrorCode {
  /** 文件不是合法 JSON。 */
  InvalidJson = 'invalidJson',
  /** 目标节点必须是普通对象。 */
  MustBeObject = 'mustBeObject',
  /** 必填字符串为空。 */
  RequiredNonEmpty = 'requiredNonEmpty',
  /** 数值必须为非负有限数。 */
  MustBeNonNegativeNumber = 'mustBeNonNegativeNumber',
  /** 映射表中的值必须全为字符串。 */
  ValuesMustBeStrings = 'valuesMustBeStrings',
  /** schemaVersion 不在受支持版本列表内。 */
  SchemaVersionUnsupported = 'schemaVersionUnsupported',
  /** 缺少合法的导出时间戳。 */
  MissingExportedAt = 'missingExportedAt',
  /** 顶层 enabled 或 groups 字段不合法。 */
  InvalidEnabledOrGroups = 'invalidEnabledOrGroups',
  /** 存在重复的分组 ID。 */
  DuplicateGroupId = 'duplicateGroupId',
  /** 分组基础字段不合法。 */
  InvalidGroupFormat = 'invalidGroupFormat',
  /** 分组缺少合法更新时间。 */
  MissingGroupUpdatedAt = 'missingGroupUpdatedAt',
  /** 存在重复的规则 ID。 */
  DuplicateRuleId = 'duplicateRuleId',
  /** 规则基础字段不合法。 */
  InvalidRuleBaseFields = 'invalidRuleBaseFields',
  /** 规则执行通道不合法。 */
  InvalidRuleChannel = 'invalidRuleChannel',
  /** 规则 HTTP 方法列表不合法。 */
  InvalidRuleMethods = 'invalidRuleMethods',
  /** 规则未配置任何动作。 */
  RuleActionsRequired = 'ruleActionsRequired',
  /** 规则 URL 匹配正则语法错误。 */
  InvalidRuleRegex = 'invalidRuleRegex',
  /** 规则同时包含多个互斥 DNR 路由动作。 */
  ExclusiveActionsConflict = 'exclusiveActionsConflict',
  /** 含 GET / HEAD 的规则配置了请求体改写。 */
  GetHeadCannotModifyBody = 'getHeadCannotModifyBody',
  /** 作用域类型不合法。 */
  InvalidScopeType = 'invalidScopeType',
  /** 限定作用域缺少目标列表。 */
  ScopeTargetsRequired = 'scopeTargetsRequired',
  /** 作用域目标 ID 不是整数。 */
  ScopeTargetIdMustBeInteger = 'scopeTargetIdMustBeInteger',
  /** 非页面补丁通道配置了请求体匹配条件。 */
  BodyMatchChannelInvalid = 'bodyMatchChannelInvalid',
  /** 请求体匹配方式不合法。 */
  InvalidBodyMatchType = 'invalidBodyMatchType',
  /** 请求体匹配正则语法错误。 */
  InvalidBodyMatchRegex = 'invalidBodyMatchRegex',
  /** 动作类型不在受支持枚举中。 */
  InvalidActionType = 'invalidActionType',
  /** 动作类型与规则执行通道不匹配。 */
  ActionChannelMismatch = 'actionChannelMismatch',
  /** Mock 动作核心配置不合法。 */
  InvalidMockConfig = 'invalidMockConfig',
  /** Mock passthrough 字段不是布尔值。 */
  InvalidMockPassthrough = 'invalidMockPassthrough',
  /** Mock passthrough 未配合动态模式使用。 */
  MockPassthroughRequiresDynamic = 'mockPassthroughRequiresDynamic',
  /** 动态 Mock 缺少函数代码。 */
  DynamicMockFunctionRequired = 'dynamicMockFunctionRequired',
  /** 网络限速档位不合法。 */
  InvalidThrottlePreset = 'invalidThrottlePreset',
  /** 脚本注入动作配置不合法。 */
  InvalidInsertScriptConfig = 'invalidInsertScriptConfig',
  /** 请求体改写动作配置不合法。 */
  InvalidRequestBodyConfig = 'invalidRequestBodyConfig',
  /** 动态请求体改写缺少函数代码。 */
  DynamicRequestBodyFunctionRequired = 'dynamicRequestBodyFunctionRequired',
  /** 请求改写既无请求头也无请求体配置。 */
  InvalidModifyRequestConfig = 'invalidModifyRequestConfig',
  /** Header 修改项不是数组。 */
  HeadersMustBeArray = 'headersMustBeArray',
  /** Header 修改项的目标或操作不合法。 */
  InvalidHeaderTargetOrOperation = 'invalidHeaderTargetOrOperation',
  /** 规则未通过统一语义校验（复用 `RuleValidationCode` 错误文案）。 */
  RuleSemanticInvalid = 'ruleSemanticInvalid',
}

/** 配置导入错误中用于定位字段的标签键，与扩展端 `configTransfer.label.*` 一一对应。 */
export enum ConfigExportLabelKey {
  /** 顶层配置对象。 */
  ConfigRoot = 'configRoot',
  /** 第 N 个分组。 */
  NthGroup = 'nthGroup',
  /** 分组 ID。 */
  GroupId = 'groupId',
  /** 分组名称。 */
  GroupName = 'groupName',
  /** 分组内第 N 条规则。 */
  NthRuleInGroup = 'nthRuleInGroup',
  /** 规则 ID。 */
  RuleId = 'ruleId',
  /** 规则匹配内容。 */
  RulePattern = 'rulePattern',
  /** 规则名称。 */
  RuleName = 'ruleName',
  /** 规则作用域。 */
  RuleScope = 'ruleScope',
  /** 作用域目标项。 */
  ScopeTarget = 'scopeTarget',
  /** 请求体匹配条件。 */
  RuleBodyMatch = 'ruleBodyMatch',
  /** 请求体匹配值。 */
  RuleBodyMatchValue = 'ruleBodyMatchValue',
  /** 规则内第 N 个动作。 */
  NthActionInRule = 'nthActionInRule',
  /** 重定向目标地址。 */
  RedirectUrl = 'redirectUrl',
  /** 参数注入映射。 */
  Params = 'params',
  /** Mock 响应延迟。 */
  MockDelay = 'mockDelay',
  /** Mock 自定义响应头。 */
  MockResponseHeaders = 'mockResponseHeaders',
  /** 网络延迟。 */
  NetworkLatency = 'networkLatency',
  /** 下行带宽。 */
  DownloadBandwidth = 'downloadBandwidth',
  /** 上行带宽。 */
  UploadBandwidth = 'uploadBandwidth',
  /** 注入脚本/样式代码。 */
  InsertScriptCode = 'insertScriptCode',
  /** Header 修改项对象。 */
  HeaderModification = 'headerModification',
  /** Header 名称。 */
  HeaderName = 'headerName',
  /** 请求体改写配置对象。 */
  RequestBody = 'requestBody',
}
