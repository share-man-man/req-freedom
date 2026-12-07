import { defineContentScript } from 'wxt/utils/define-content-script';
import { createInterceptorBridgePort } from '@/runtime/interceptor/bridge-port';
import { installEventSourcePatch } from '@/runtime/interceptor/event-source-patch';
import { installFetchPatch } from '@/runtime/interceptor/fetch-patch';
import { createInsertScriptRunner } from '@/runtime/interceptor/insert-script';
import { createManualSseSessionManager } from '@/runtime/interceptor/sse-sessions';
import { installXhrPatch } from '@/runtime/interceptor/xhr-patch';

/**
 * 拦截内容脚本（MAIN world）装配入口。
 *
 * 在页面自身的 JS 环境中装配私有端口通信、手动 SSE 会话状态机、脚本注入，以及
 * fetch / EventSource / XMLHttpRequest 补丁，实现 DNR 无法覆盖的页面补丁能力。
 */
export default defineContentScript({
  matches: ['<all_urls>'],
  runAt: 'document_start',
  world: 'MAIN',
  main() {
    /** 与 ISOLATED world bridge 通信的私有端口与规则状态容器。 */
    const bridge = createInterceptorBridgePort();
    /** 当前文档内的手动 SSE 调试会话状态机。 */
    const sseSessions = createManualSseSessionManager({
      getState: bridge.getState,
      onSessionReport: bridge.reportSseSession,
    });
    /** 规则更新后的脚本 / 样式注入执行器。 */
    const applyInsertScripts = createInsertScriptRunner({
      getState: bridge.getState,
      reportRuleHits: bridge.reportRuleHits,
    });

    // 关键步骤：建立私有 MessageChannel 握手并监听规则与手动 SSE 命令
    bridge.start({
      onRulesUpdated: () => {
        sseSessions.closeInvalidSessions();
        applyInsertScripts();
      },
      onSseSendNext: sseSessions.handleSendNext,
    });

    // 文档失效时释放所有暂停中的流控制器；最终状态尽力通过尚存的私有端口上报。
    window.addEventListener('pagehide', sseSessions.closeAllSessions, { once: true });

    // 关键步骤：安装页面内网络拦截补丁
    installFetchPatch({ bridge, sseSessions });
    installEventSourcePatch({ bridge, sseSessions });
    installXhrPatch({ bridge });
  },
});
