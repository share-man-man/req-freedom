# 配置文件协议

ReqFreedom 配置文件使用带版本号的 JSON 协议。人或 AI 生成配置时，应以本页的字段、枚举和语义约束为准；插件导入器会在写入本地配置前再次执行完整校验。

## 协议资源

- [覆盖全部动作与条件的完整示例（v6）](https://github.com/share-man-man/req-freedom/raw/refs/heads/main/apps/docs/docs/public/examples/configuration-v6.complete.json)
- [v5 兼容完整示例](https://github.com/share-man-man/req-freedom/raw/refs/heads/main/apps/docs/docs/public/examples/configuration-v5.complete.json)
- [v4 兼容完整示例](https://github.com/share-man-man/req-freedom/raw/refs/heads/main/apps/docs/docs/public/examples/configuration-v4.complete.json)
- [最小 Mock 示例（v3）](https://github.com/share-man-man/req-freedom/raw/refs/heads/main/apps/docs/docs/public/examples/configuration-v3.mock.json)
- [v3 完整示例](https://github.com/share-man-man/req-freedom/raw/refs/heads/main/apps/docs/docs/public/examples/configuration-v3.complete.json)
- [v2 兼容示例](https://github.com/share-man-man/req-freedom/raw/refs/heads/main/apps/docs/docs/public/examples/configuration-v2.mock.json)

当前导出协议版本为 `schemaVersion: 6`。`Rule` 为严格的判别联合 `DnrRule | PagePatchRule`：

- **网络层规则（`channel: "dnr"`）**：通过 `dnr` 字段 **1:1 映射** `chrome.declarativeNetRequest.Rule`（1 条规则 = 1 个原生动作，覆盖全部 6 种动作与 20 个条件字段）。
- **页面补丁规则（`channel: "page-patch"`）**：v6 起不再平铺旧版字段，统一收敛在 `pagePatch` 内，并按 `target` 拆分为请求补丁（`"request"`）与文档注入（`"document"`）判别联合，各动作按运行态严格去除跨变体冗余字段。
- **向下兼容**：导入器继续接受 `schemaVersion` 为 `2`、`3`、`4`、`5` 的历史配置，并自动迁移到 v6 结构同时输出非阻塞迁移提醒。未来协议结构变化时会继续递增版本号，不会原地改变旧版本字段的语义。

## 顶层结构

```json
{
  "schemaVersion": 6,
  "exportedAt": "2026-12-09T08:00:00.000Z",
  "enabled": true,
  "groups": []
}
```

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `schemaVersion` | 是 | 当前导出为数字 `6`；导入兼容 `2`、`3`、`4`、`5` |
| `exportedAt` | 是 | ISO 8601 日期时间 |
| `enabled` | 是 | 全局规则开关 |
| `groups` | 是 | 按展示和匹配顺序排列的规则分组 |

导入配置会整体替换插件中的现有分组和全局开关。配置文件不应包含密码、令牌或其他不希望随文件共享的敏感值。

## 分组

```json
{
  "id": "group-api-mocks",
  "name": "API Mock",
  "enabled": true,
  "updatedAt": "2026-12-08T08:00:00.000Z",
  "rules": []
}
```

分组 `id` 必须非空且在整个文件中唯一。`updatedAt` 使用 ISO 8601 日期时间。分组关闭后，其内部规则全部不生效。

## 规则公共元信息

所有规则仅共享以下公共元信息，再按 `channel` 进入完全独立的配置分支：

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `id` | 是 | 非空字符串（最长 256 字符）；在全部分组的全部规则中唯一 |
| `name` | 是 | 展示名称（保存/导入时会清理首尾空白） |
| `enabled` | 是 | 规则开关（布尔值） |
| `channel` | 是 | `"dnr"` 或 `"page-patch"` |

规则最终生效需要全局开关、所属分组开关和规则开关同时为 `true`。

---

## 分支一：网络层规则（`channel: "dnr"`）

v5 的 DNR 规则**禁止**携带旧版混合字段（`matchType`、`pattern`、`methods`、`actions`、`bodyMatch`、`scope`），所有匹配与动作配置均位于 `dnr` 内：

```json
{
  "id": "rule-modify-headers",
  "name": "改写请求与响应头",
  "enabled": true,
  "channel": "dnr",
  "dnr": {
    "id": 1000,
    "priority": 1,
    "action": {
      "type": "modifyHeaders",
      "responseHeaders": [
        { "header": "Access-Control-Allow-Origin", "operation": "set", "value": "*" }
      ]
    },
    "condition": {
      "urlFilter": "https://api.example.com/",
      "requestMethods": ["get"]
    }
  }
}
```

### `dnr` 顶层字段

| 字段 | 必填 | 类型与约束 |
| --- | --- | --- |
| `id` | 是 | 整数，`1..2147483647`。同一目标规则集（`dynamic` 或 `session`）内不得重复；新建规则默认从 `1000` 起全局递增分配（跨集同号会给出非阻塞警告，避免增删 `tabIds` 时冲突） |
| `priority` | 否 | 整数，`1..2147483647`，省略时 Chrome 默认为 `1`（数值越大优先级越高） |
| `action` | 是 | Chrome DNR 原生动作对象（见下表） |
| `condition` | 是 | Chrome DNR 原生条件对象（见下表） |

> 扩展最低版本要求为 Chrome 123（`minimum_chrome_version: "123"`）。高版本字段（如 `responseHeaders` 需 Chrome 128+、`topDomains` 需 Chrome 145+）不会在同步时被静默丢弃；若当前浏览器不支持，提交阶段会降级为逐条注册，仅隔离报错规则并在界面标注。

### `dnr.action`（6 种原生 camelCase 动作）

一条 DNR 规则只包含 **1 个** `action`，且不得携带不属于当前 `type` 的多余字段：

| `action.type` | 必填 / 可选字段 | 语义与关键约束 |
| --- | --- | --- |
| `"block"` | 无 | 阻断请求 |
| `"redirect"` | `redirect`（必填） | 重定向；`redirect` 必须在 `url` / `extensionPath` / `regexSubstitution` / `transform` 中**精确四选一** |
| `"allow"` | 无 | 放行请求（高优先级覆盖低优先级拦截/重定向） |
| `"upgradeScheme"` | 无 | 将 `http` / `ftp` 升级为 `https` |
| `"modifyHeaders"` | `requestHeaders`、`responseHeaders`（至少填一个且非空） | 改写请求头与/或响应头 |
| `"allowAllRequests"` | 无 | 放行匹配文档子树内的全部请求；**必须**在 `condition.resourceTypes` 中指定非空子集且仅允许 `"main_frame"` / `"sub_frame"`，**禁止** `excludedResourceTypes` |

#### `action.redirect`（四选一）

- `url`：绝对 URL 字符串，仅允许 `http:`、`https:`、`chrome-extension:` 协议。
- `extensionPath`：扩展包内路径，必须以 `/` 开头且不含空白或控制字符。（默认编辑器 UI 已隐藏以防误用，协议与导入导出完整保留。）
- `regexSubstitution`：非空字符串，支持 `\1` 等捕获组引用；**必须**配合 `condition.regexFilter` 使用，且反向引用编号不能超出捕获组数量。
- `transform`（`URLTransform` 对象，至少包含 1 个已定义子字段）：
  - `scheme`：`"http" | "https" | "chrome-extension" | "ftp"`
  - `host`：非空 ASCII / punycode / IP 主机名
  - `port`：`""`（清空端口）或 `1–65535` 纯数字字符串
  - `path`：字符串；`""` 表示清空路径
  - `username` / `password`：字符串；`""` 表示清空（默认编辑器 UI 已隐藏，协议与导入导出完整保留）
  - `fragment`：`""`（清空）或以 `#` 开头的字符串
  - `query`：`""`（清空）或以 `?` 开头的字符串；**与 `queryTransform` 互斥**
  - `queryTransform`：至少包含 `removeParams` 或 `addOrReplaceParams` 之一（非空）：
    - `removeParams`：`string[]`（参数名不可为空）
    - `addOrReplaceParams`：`{ key: string, value: string, replaceOnly?: boolean }[]`（`key` 不可为空）

#### `action.requestHeaders` / `action.responseHeaders`

每项为 `{ header, operation, value? }`：

- `header`：非空 HTTP token 名称
- `operation`：`"set" | "append" | "remove"`
- `value`：
  - `set` / `append`：**必须**提供字符串 `value`（允许 `""`；不得含换行、空字符或非 Latin-1 字符）
  - `remove`：**禁止**携带 `value`
- **请求头 `append` 白名单**：Chrome 仅允许对 21 个天然多值请求头执行 `append`（`accept`、`accept-encoding`、`accept-language`、`access-control-request-headers`、`cache-control`、`connection`、`content-language`、`cookie`、`forwarded`、`if-match`、`if-none-match`、`keep-alive`、`range`、`te`、`trailer`、`transfer-encoding`、`upgrade`、`user-agent`、`via`、`want-digest`、`x-forwarded-for`），其余请求头请使用 `set`。响应头无此白名单限制。

> **动态变量说明**：v5 起 DNR 规则**不再**解析 `{{uuid}}` 等动态变量占位符，所有取值按字面量提交给浏览器。需要逐请求动态取值时请使用页面补丁通道。

### `dnr.condition`（全部 20 个原生字段）

#### URL 匹配

| 字段 | 约束与说明 |
| --- | --- |
| `urlFilter` | 非空 ASCII 字符串，支持 `*`、`^`、`||`、`|` 语法；**禁止**以 `||*` 开头；**与 `regexFilter` 互斥** |
| `regexFilter` | 非空 ASCII 正则（RE2 引擎）；**与 `urlFilter` 互斥**；前瞻/后瞻断言会产生非阻塞警告并交由浏览器 `isRegexSupported` / 注册期隔离 |
| `isUrlFilterCaseSensitive` | 布尔值；Chrome 118+ 缺省为 `false`（不区分大小写） |

#### 域名匹配（均须为 ASCII / punycode，含子域名；`excluded*` 优先）

| 正向字段（禁止 `[]`） | 排除字段 | 说明 |
| --- | --- | --- |
| `initiatorDomains` | `excludedInitiatorDomains` | 请求发起方域名（Chrome 101+） |
| `requestDomains` | `excludedRequestDomains` | 请求目标域名（Chrome 101+） |
| `topDomains` | `excludedTopDomains` | 顶层框架域名（Chrome 145+） |
| `domains` | `excludedDomains` | Chrome 101 **已废弃**；v5 导入时若未与 `{initiatorDomains, excludedInitiatorDomains}` 混用会自动迁移并输出提醒，混用时直接报错 |

- `domainType`：`"firstParty" | "thirdParty"`

域名项不得包含首尾 `.`、连续 `..`、协议、端口、路径或通配符；保存/导入时会自动 trim 并转小写。

#### 资源类型与请求方法（正向与 `excluded*` 互斥）

- `resourceTypes` / `excludedResourceTypes`：15 种原生枚举值：
  `main_frame`、`sub_frame`、`stylesheet`、`script`、`image`、`font`、`object`、`xmlhttprequest`、`ping`、`csp_report`、`media`、`websocket`、`webtransport`、`webbundle`、`other`。
  - **关键语义**：两者**都省略**时，Chrome 默认匹配除 `main_frame` 外的 14 种类型；若需匹配**全部 15 种（含主文档 `main_frame`）**，请显式写 `"excludedResourceTypes": []`（系统会严格保留该空数组）。
- `requestMethods` / `excludedRequestMethods`：9 种**小写**原生枚举值：
  `connect`、`delete`、`get`、`head`、`options`、`patch`、`post`、`put`、`other`。
  - **关键语义**：指定 `requestMethods` 后，Chrome **仅匹配 HTTP / HTTPS 请求**（排除非 HTTP(S)）；而指定 `excludedRequestMethods` **不会**排除非 HTTP(S) 请求。

#### 标签页范围（触发 `session` 规则）

- `tabIds`（禁止 `[]`）/ `excludedTabIds`：`number[]`，每项为 `>= -1` 的安全整数；`-1` 表示非标签页请求（如 Service Worker / 后台请求，对应 `chrome.tabs.TAB_ID_NONE`）。
- 只要规则配置了 `tabIds` 或非空 `excludedTabIds`，同步器会自动将其注册到 **`session` 规则集**（`updateSessionRules`）；否则注册到可跨浏览器重启保留的 **`dynamic` 规则集**（`updateDynamicRules`）。

#### 响应头匹配（Chrome 128+，`onHeadersReceived` 阶段评估）

- `responseHeaders`（禁止 `[]`）/ `excludedResponseHeaders`：`HeaderInfo[]`（`excludedResponseHeaders` 优先），每项为：
  - `header`：非空 HTTP token 名称（保存/导入时自动转小写）
  - `values`：可选 `string[]`，**禁止 `[]`**，但允许 `[""]`（精确匹配空值响应头）
  - `excludedValues`：可选 `string[]`；仅填 `excludedValues` 而省略 `values` 时，仍要求目标响应头**存在**且不匹配任一排除模式
- 通配符语法：`*` 匹配任意字符序列，`?` 匹配 **0 或 1 个**任意字符，`\*` 与 `\?` 表示字面量转义。
- 若规则配置了响应头条件且动作包含 `requestHeaders`，校验器会给出非阻塞警告（响应头阶段请求头已发送）。

### 关键空值语义速查

| 写法 | 是否合法 | 含义与归一化行为 |
| --- | --- | --- |
| 省略 `resourceTypes` 与 `excludedResourceTypes` | 合法 | 匹配除 `main_frame` 外的 14 种资源类型 |
| `"excludedResourceTypes": []` | 合法 | 匹配**全部 15 种资源类型（含 `main_frame`）**，**严格保留** |
| `"resourceTypes": []` / `"requestMethods": []` / `"tabIds": []` / `"responseHeaders": []` / 正向域名 `[]` | **非法** | 正向过滤数组不可为空 |
| 其他 `excluded*`: `[]`（域名 / 方法 / 标签页 / 响应头） | 合法 | 等价于不排除，保存/导入归一化时省略 |
| `transform` 中 `port` / `path` / `query` / `fragment` / `username` / `password` 为 `""` | 合法 | **清空**对应 URL 段，**严格保留**（不可改为省略） |
| `HeaderInfo.values: [""]` | 合法 | 匹配值为空的响应头，**严格保留** |
| `HeaderInfo.values: []` | **非法** | 必须至少包含一个值模式，或省略 `values` 表示仅检查头存在 |
| `modifyHeaders` 中 `remove` 携带 `value` | **非法** | `remove` 禁止传 `value` |
| `urlFilter: ""` 或 `regexFilter: ""` | **非法** | 匹配全部 URL 时应省略字段本身，而非传空串 |

---

## 分支二：页面补丁规则（`channel: "page-patch"`）

v6 的页面补丁规则**禁止**携带旧版平铺字段（`matchType`、`pattern`、`methods`、`actions`、`bodyMatch`、`scope`），所有配置位于 `pagePatch` 内，并按 `target` 拆分为两个严格判别分支（禁止跨变体多余字段）：

### 请求补丁（`pagePatch.target: "request"`）

```json
{
  "id": "rule-user-profile",
  "name": "用户资料",
  "enabled": true,
  "channel": "page-patch",
  "pagePatch": {
    "target": "request",
    "condition": {
      "matchType": "equals",
      "pattern": "https://api.example.com/v1/profile",
      "methods": ["GET"]
    },
    "actions": [
      {
        "type": "mock-response",
        "delivery": "buffered",
        "mode": "static",
        "statusCode": 200,
        "bodyType": "json",
        "body": "{\"name\":\"Alice\"}"
      }
    ]
  }
}
```

| 字段 | 必填 | 可选值或含义 |
| --- | --- | --- |
| `condition.matchType` | 是 | `contains`、`equals`、`wildcard`、`regex`（「全部 URL」序列化为 `wildcard` + `*`） |
| `condition.pattern` | 是 | 与 `matchType` 对应的 URL 匹配内容；`regex` 使用 JavaScript 正则语法 |
| `condition.methods` | 否 | 大写 HTTP 方法非空数组（`GET`、`POST`、`PUT`、`PATCH`、`DELETE`、`HEAD`、`OPTIONS`）；**省略**表示匹配全部方法，禁止传 `[]` |
| `condition.bodyMatch` | 否 | 按请求体进一步过滤（`contains` / `regex` / `graphql-operation`） |
| `condition.scope` | 否 | 按标签页 / 窗口 / 标签组限制生效范围 |
| `actions` | 是 | 至少一个请求级页面补丁动作（`mock-response` / `delay` / `modify-request`），同类动作不可重复 |

### 文档注入（`pagePatch.target: "document"`）

```json
{
  "id": "rule-insert-style",
  "name": "注入调试样式",
  "enabled": true,
  "channel": "page-patch",
  "pagePatch": {
    "target": "document",
    "condition": {
      "matchType": "wildcard",
      "pattern": "https://app.example.com/*"
    },
    "action": {
      "type": "insert-script",
      "codeType": "css",
      "timing": "document_end",
      "code": "body { outline: 2px solid red; }"
    }
  }
}
```

文档注入按顶层文档 URL 匹配，仅支持 `condition.matchType`、`condition.pattern` 与可选 `condition.scope`，**不包含** `methods` 与 `bodyMatch`；动作字段为单个 `action`（`type: "insert-script"`，`codeType` 为 `js` / `css`，`timing` 为 `document_start` / `document_end`，`code` 非空）。

### Mock 响应（`type: "mock-response"`，严格五态判别）

所有变体均支持可选 `responseHeaders`（`Record<string, string>`）；v6 **已移除** `MockResponseAction.delayMs`，延迟统一通过同规则的 `delay` 动作表达。

| 变体 | 必填字段 | 可选字段 |
| --- | --- | --- |
| 静态一次性 | `delivery: "buffered"`、`mode: "static"`、`statusCode`、`bodyType`、`body` | `statusText`、`responseHeaders` |
| 动态短路 | `delivery: "buffered"`、`mode: "dynamic"`、`statusCode`、`functionCode` | `passthrough: false`、`statusText`、`responseHeaders` |
| 动态基于真实响应 | `delivery: "buffered"`、`mode: "dynamic"`、`passthrough: true`、`functionCode` | `responseHeaders` |
| SSE 自动发送（固定 HTTP 200） | `delivery: "sse"`、`sseSendMode: "auto"`、`sseEvents`（非空）、`sseEndBehavior`（`close` / `keep-open` / `loop`） | `responseHeaders` |
| SSE 手动单步（固定 HTTP 200） | `delivery: "sse"`、`sseSendMode: "manual"`、`sseEvents`（非空）、`sseEndBehavior`（`close` / `keep-open`） | `responseHeaders` |

手动单步示例：

```json
{
  "type": "mock-response",
  "delivery": "sse",
  "sseSendMode": "manual",
  "sseEndBehavior": "close",
  "sseEvents": [
    { "event": "message", "data": "{\"step\":1}" },
    { "event": "message", "data": "{\"step\":2}" }
  ]
}
```

静态响应的 `bodyType` 可为 `json`、`text`、`html`、`xml`、`javascript` 或 `css`。`statusText` 为可选 ByteString（不含 CR / LF / NUL），在编辑器的「高级配置」中展示。

### 延迟与限速（`type: "delay"`）

- 预设档位：`{ "type": "delay", "throttlePreset": "fast-3g" | "slow-3g" }`（**禁止**携带 `latencyMs` / `downloadKbps` / `uploadKbps`）。
- 自定义档位：`{ "type": "delay", "throttlePreset": "custom", "latencyMs": number, "downloadKbps": number, "uploadKbps": number }`（非负有限数；带宽内部单位为 kbps，UI 按 `kB/s` 编辑并按 `1 kB/s = 8 kbps` 换算，`0` 表示不限制）。

### 请求改写（`type: "modify-request"`）

`headers` 与 `body` 至少配置一项：

- `headers`：可选**非空**数组，与 DNR 共用判别联合——`operation` 为 `remove` 时**禁止**携带 `value`；`set` / `append` 时**必须**提供字符串 `value`。
- `body`：可选判别对象：
  - 静态：`{ "sourceMode": "static", "mode": "replace" | "merge-json", "content": string }`
  - 动态：`{ "sourceMode": "dynamic", "functionCode": string }`

`modify-request` 包含 `body` 时不能用于包含 `GET` 或 `HEAD` 的规则（省略 `condition.methods` 表示全部方法，除非规则为「全部 URL」）；仅配置 `headers` 时允许搭配任意方法。

### 请求体条件（仅 `page-patch`）

```json
{
  "bodyMatch": {
    "type": "graphql-operation",
    "value": "GetOrders"
  }
}
```

`type` 可为 `contains`（子串）、`regex`（JavaScript 正则）或 `graphql-operation`（JSON 请求体的 `operationName` 精确相等）。

### 作用域（仅 `page-patch`）

缺省 `scope` 表示全部标签页。显式写法如下：

```json
{
  "scope": {
    "type": "tab",
    "targets": [{ "id": 123, "label": "本地调试页" }]
  }
}
```

`type` 可为 `all-tabs`、`tab`、`window` 或 `tab-group`。`all-tabs` 的 `targets` 必须为空；其余类型至少包含一个目标。目标 ID 属于浏览器会话，配置导入到其他浏览器或重启后可能失效，因此跨环境共享的配置通常应省略 `scope`。DNR 规则不使用 `scope`，请直接使用 `dnr.condition.tabIds` / `excludedTabIds`。

### 动态变量（仅 `page-patch`）

页面补丁的静态 Mock 响应体、Mock 响应头值（含基于真实响应）、请求改写的请求头值与静态请求体内容支持在**每次请求时实时求值**以下占位符：

- `{{uuid}}`
- `{{timestamp}}`、`{{timestampMs}}`、`{{isoTime}}`
- `{{randomInt(min,max)}}`、`{{randomFloat}}`
- `{{randomString(length)}}`

---

## v2 / v3 / v4 / v5 自动迁移与提醒码

导入 v2–v5 配置或扩展从旧版存储升级时，迁移器会自动执行以下转换并在导入确认时汇总非阻塞提醒：

- **多动作 DNR 规则拆分**（`dnrMultiActionSplit`）：按动作顺序确定性拆分为多条 1:1 `DnrRule`（首条沿用原 `id`，其余使用 `${id}__${action.type}` 并在超过 256 字符时安全截断去重），自动分配唯一 `dnr.id`（`>= 1000`）。
- **旧动作映射**：`inject-params` → `redirect.transform.queryTransform.addOrReplaceParams`；`modify-headers` → `modifyHeaders`（`requestHeaders` / `responseHeaders`，`remove` 自动去掉 `value`）；`redirect` 在正则匹配时映射为 `regexSubstitution`，否则映射为 `url`。
- **旧匹配方式映射**：`contains` / `wildcard` → `urlFilter`（`wildcard` 提醒 `dnrWildcardSubstringSemantics` 说明其子串语义）；`equals` → `|...|` 锚定 `urlFilter`；`regex` → `regexFilter`；`methods` 转为小写 `requestMethods`。
- **旧 `scope` 处理**：DNR `tab` 作用域迁移为 `condition.tabIds`；`window` / `tab-group` 作用域因 Chrome DNR 原生不支持，按 **fail-closed 自动停用**（`enabled: false`）并提醒 `dnrScopeWindowOrGroupDisabled`。
- **异常 `bodyMatch` 剥离**（`dnrBodyMatchStripped`）：旧 DNR 规则若误带 `bodyMatch` 会自动剥离。
- **DNR 动态变量停止求值**（`dnrDynamicVariablesRemoved`）：旧 DNR 字符串字段若含 `{{...}}`，按字面量保留并提醒。
- **DNR 模式风险提示**：若旧模式以 `||*` 开头或含非 ASCII 字符，分别提醒 `dnrUrlFilterInvalidPrefix` / `dnrPatternNonAscii`。
- **已废弃域名字段自动迁移**（`dnrDeprecatedDomainsMigrated`）：v5 配置中使用 `domains` / `excludedDomains`（且未混用 `initiatorDomains` / `excludedInitiatorDomains`）时自动迁移。
- **页面补丁 `modify-request-body`**：自动迁移为仅含 `body` 的 `modify-request`。
- **页面补丁 v6 结构升级（v2–v5）**：平铺 `PagePatchRule` 自动收拢到 `pagePatch` 下；包含 `insert-script` 的规则转为 `target: "document"`（剥离 `methods` / `bodyMatch`，若原 `methods` 排除了 `GET` 则按 fail-closed 停用），其余转为 `target: "request"`（空 `methods` 省略，各动作剥离跨变体冗余字段）。
- **页面补丁 `mock-response.delayMs` 合并**（`pagePatchMockDelayMigrated`）：旧版 Mock 上的正数 `delayMs` 会转换为同规则的 `custom` `delay` 动作，或与已有 `delay` 动作的有效延迟累加合并。
