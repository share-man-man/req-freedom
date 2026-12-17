# 网络限速模拟

为命中的接口精准模拟弱网环境，验证 loading 态、竞态、流式响应与超时处理，无需把整个标签页拖慢。

## 实现方式

走**页面补丁通道**（`pagePatch.target: "request"`）：

- **`fetch`**：在发包前模拟网络延迟和上行传输；响应通过受控 `ReadableStream` 按下行带宽分段交付。
- **`XMLHttpRequest`**：在真实 `send` 前模拟网络延迟和上行带宽（浏览器原生 XHR 不允许扩展替换响应流，因此下行带宽限速仅对 `fetch` 精确生效）。

> 仅作用于**顶层文档**中页面脚本发起的 `fetch` / 异步 `XHR`，iframe 与同步 XHR 原样放行。详见[已知限制](../architecture.md#已知限制)。

## 动作字段（`type: "delay"`）

- **预设档位**：`{ "type": "delay", "throttlePreset": "fast-3g" | "slow-3g" }`（不携带手动数值字段）。
- **自定义档位**：`{ "type": "delay", "throttlePreset": "custom", "latencyMs": number, "downloadKbps": number, "uploadKbps": number }`。

| 预设 | 网络延迟 | 下行 | 上行 |
| --- | ---: | ---: | ---: |
| Fast 3G (`fast-3g`) | 150 ms | 200 kB/s | 93.75 kB/s |
| Slow 3G (`slow-3g`) | 400 ms | 50 kB/s | 50 kB/s |

> 界面与 Chrome Network 面板统一使用 **`kB/s`** 编辑，JSON 内部统一存为 **`kbps`**（`1 kB/s = 8 kbps`，`0` 表示不限制）。

## 与 Mock 叠加

`delay` 可与 `mock-response` 组合在同一条页面补丁规则中：对 `fetch`，Mock 响应会先等待 `latencyMs`，再按下行带宽分段交付。
