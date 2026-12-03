/** cURL / HAR 导入过程中可能展示给用户的非阻塞警告代码。 */
export enum RuleImportWarningCode {
  /** 查询串包含疑似 token、密钥或签名参数。 */
  SensitiveQuery = 'sensitive-query',
  /** 存在相同 URL、方法与 GraphQL 操作名的重复请求。 */
  DuplicateRequest = 'duplicate-request',
}

/** cURL / HAR 解析失败时抛出的稳定错误代码（对应界面 `ruleImport.errors.*` 文案键）。 */
export enum RuleImportErrorCode {
  /** 未粘贴 cURL 命令内容。 */
  CurlEmpty = 'curl-empty',
  /** cURL 中包含不支持的 shell 管道/重定向/变量语法。 */
  CurlShellSyntaxUnsupported = 'curl-shell-syntax-unsupported',
  /** cURL 中存在未闭合引号或转义符。 */
  CurlQuoteUnclosed = 'curl-quote-unclosed',
  /** 请求方法不在受支持列表中。 */
  HttpMethodUnsupported = 'http-method-unsupported',
  /** 命令不以 curl 开头。 */
  CurlCommandRequired = 'curl-command-required',
  /** cURL 选项缺少必需参数值。 */
  CurlOptionValueRequired = 'curl-option-value-required',
  /** cURL 的 `@file` 本地文件读取输入不受支持。 */
  CurlFileInputUnsupported = 'curl-file-input-unsupported',
  /** cURL 的 `-K` / `--config` 配置文件选项不受支持。 */
  CurlConfigUnsupported = 'curl-config-unsupported',
  /** cURL 中未提供请求 URL。 */
  CurlUrlRequired = 'curl-url-required',
  /** cURL 的请求 URL 非法或非 http(s) 协议。 */
  CurlUrlInvalid = 'curl-url-invalid',
  /** HAR 文本不是合法 JSON。 */
  HarJsonInvalid = 'har-json-invalid',
  /** HAR JSON 缺少 `log.entries` 数组结构。 */
  HarStructureInvalid = 'har-structure-invalid',
}
