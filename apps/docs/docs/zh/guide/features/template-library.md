# 常用规则模板库

将本地联调中最常见的几类需求沉淀为开箱即用的原生预设，省去从零组装动作字段。

## 打开方式

在任意分组卡片点击 **「添加规则 → 从模板库…」**（尚无分组时可在空状态「新建规则」下拉中找到）。

选择模板后**不会**直接写入存储，而是打开规则编辑器并预填好原生 DNR 动作，你只需把占位匹配模式改成自己的目标地址即可保存。

## 内置模板

| 模板 | 分类 | 通道 | 作用 |
| --- | --- | --- | --- |
| **解除 CORS 跨域限制** | CORS | DNR | 为响应头补齐 `Access-Control-Allow-Origin: *`、`Access-Control-Allow-Methods` 与 `Access-Control-Allow-Headers: *` |
| **禁用缓存** | 缓存控制 | DNR | 为请求头与响应头补上不缓存的 `Cache-Control` / `Pragma` |
| **强制 HTTPS** | 协议与重定向 | DNR | 使用原生 `upgradeScheme` 与 `excludedResourceTypes: []`，把全部 `http://` 请求（含主文档 `main_frame`）升级为 `https://` |
| **移动端 UA · iPhone** | User-Agent | DNR | 将 `User-Agent` 改写为 iOS Safari |
| **移动端 UA · Android** | User-Agent | DNR | 将 `User-Agent` 改写为 Android Chrome |

## 说明

- 所有内置模板均实例化为原生 DNR 规则（`modifyHeaders` 或 `upgradeScheme`），并自动分配全局唯一的 `dnr.id`。
- **解除 CORS 跨域限制**使用通配 `*`（Chrome DNR 无法回显请求 `Origin`），且刻意省略 `Access-Control-Allow-Credentials` 以避免浏览器拒绝带凭据的通配跨域响应。
- 面向具体接口的模板默认填入示例占位域名，保存前务必替换为自己的目标地址。
