# 快速开始

## 安装与启动

需要 Node.js >= 22 和 pnpm 9，推荐使用 [mise](https://mise.jdx.dev/) 按仓库的 `mise.toml` 管理版本。

```bash
mise exec -- pnpm install
mise exec -- pnpm dev
```

开发模式会打开加载扩展的 Chrome，并启动 Request Lab 调试页面服务。

## 创建第一条规则

1. 点击扩展图标，进入「管理规则」。
2. 点击「新建规则」或分组内的「添加规则」，选择「空白规则」。
3. 填写名称，选择动作（如返回值 Mock），配置动作参数和匹配条件。
4. 保存并确认全局开关、所属分组及规则均已启用，然后在目标页面触发请求。

也可以从[模板库](./features/template-library.md)或 [cURL / HAR](./features/curl-har-import.md) 创建规则。

## 配置匹配条件

选择 URL 匹配方式，按需限制请求方法和高级条件。「全部URL」仅取消 URL 限制。

输入时自动校验：完全相等需完整 HTTP(S) URL，正则需语法合法。保存时清理名称和地址等字段的首尾空白，保留数据值与正文原样。

## 查看规则命中

扩展图标亮起小圆点表示当前标签页有规则生效，`OFF` 表示全局停用。打开扩展弹窗可查看命中的规则；点击管理页的「命中记录」可查看具体请求与执行结果。

规则未生效时，先检查开关和匹配条件，再查看告警提示或[请求日志](./features/request-log.md)。浏览器与 iframe 的限制见[已知限制](./architecture.md#已知限制)。

## 撤销与重做规则修改

使用管理页顶栏按钮，或以下快捷键：

- macOS：`⌘Z` 撤销，`⌘⇧Z` 重做。
- Windows / Linux：`Ctrl+Z` 撤销，`Ctrl+Shift+Z` 或 `Ctrl+Y` 重做。

编辑时撤销输入，保存后撤销规则配置；配置历史仅在当前浏览器会话中保留。

## 构建与文档

```bash
# 构建插件和文档站
mise exec -- pnpm build

# 启动文档站
mise exec -- pnpm dev:docs
```

插件产物位于 `apps/extension/.output/chrome-mv3/`。打开 `chrome://extensions`，启用开发者模式并「加载已解压的扩展程序」。
