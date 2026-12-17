import Theme from 'rspress/theme';
import { useLang } from 'rspress/runtime';

/** 首页展示文案配置结构。 */
interface HomeShowcaseCopy {
  /** 演示区块眉标文案。 */
  walkthroughEyebrow: string;
  /** 演示区块标题。 */
  walkthroughTitle: string;
  /** 演示区块说明文案。 */
  walkthroughDesc: string;
  /** 演示 GIF 的无障碍替代文本。 */
  walkthroughAlt: string;
  /** 双通道对比区块眉标文案。 */
  channelEyebrow: string;
  /** 双通道对比区块标题。 */
  channelTitle: string;
  /** 双通道对比区块说明文案。 */
  channelDesc: string;
  /** DNR 通道卡片标题。 */
  dnrTitle: string;
  /** DNR 通道卡片简介。 */
  dnrDesc: string;
  /** DNR 通道要点列表。 */
  dnrBullets: ReadonlyArray<{ label: string; text: string }>;
  /** 页面补丁通道卡片标题。 */
  patchTitle: string;
  /** 页面补丁通道卡片简介。 */
  patchDesc: string;
  /** 页面补丁通道要点列表。 */
  patchBullets: ReadonlyArray<{ label: string; text: string }>;
}

/** 首页演示 GIF 的远程静态资源地址（托管于 GitHub user-attachments）。 */
const DEMO_GIF_URL =
  'https://github.com/user-attachments/assets/ce1252bf-16c4-47a5-81b0-f1db08312e55';

/** 简体中文语言代码。 */
const LOCALE_ZH = 'zh';

/** 中英双语首页自定义区块文案映射。 */
const HOME_SHOWCASE_COPY: Record<'en' | 'zh', HomeShowcaseCopy> = {
  en: {
    walkthroughEyebrow: 'Interactive Walkthrough',
    walkthroughTitle: 'Configure, test, inspect, and switch themes in seconds',
    walkthroughDesc:
      'Toggle rules with instant undo history, validate native DNR conditions with the Match Tester and docked JSON preview, edit JSON mocks, trace hit logs, and work in dark mode.',
    walkthroughAlt: 'ReqFreedom live walkthrough',
    channelEyebrow: 'Why Dual Channels',
    channelTitle: 'Right tool at the right layer, with zero ambiguity',
    channelDesc:
      'ReqFreedom separates browser-native network rules from page-context instrumentation so you always know what runs at the network layer and what runs inside the page.',
    dnrTitle: 'Network Layer · Chrome DNR (1:1)',
    dnrDesc:
      'Compiled 1:1 into native browser rules via declarativeNetRequest. Covers every resource type and iframe with zero page script overhead.',
    dnrBullets: [
      { label: 'Block & Allow', text: 'Native block, allow, and allowAllRequests with priority control.' },
      { label: 'Redirect & URL Transform', text: 'Fixed URL, regex capture substitution, queryTransform, and upgradeScheme.' },
      { label: 'Modify Headers', text: 'Set, append, or remove request and response headers including CORS and auth.' },
      { label: 'Dynamic & Session Pools', text: 'Automatic session routing when tabIds or excludedTabIds are configured.' },
    ],
    patchTitle: 'Page Patch · MAIN World',
    patchDesc:
      'Instruments page fetch, XMLHttpRequest, and EventSource for deep capabilities network rules cannot express.',
    patchBullets: [
      { label: 'Response Mocks & SSE', text: 'Static JSON/text, dynamic JS, real-response passthrough, and auto / manual-step SSE.' },
      { label: 'Request Rewriting', text: 'Header patches plus static replace, JSON deep-merge, or dynamic JS body rewrites.' },
      { label: 'Throttling & Injection', text: 'Fast / Slow 3G or custom latency/bandwidth limits, plus JS / CSS injection per URL.' },
      { label: 'Fine-Grained Context', text: 'Body & GraphQL operationName matching, tab/window/group scope, and dynamic variables.' },
    ],
  },
  zh: {
    walkthroughEyebrow: '交互演示',
    walkthroughTitle: '配置、测试、排查与暗色切换，一气呵成',
    walkthroughDesc:
      '在统一工作台中一键启停规则、用内置匹配测试器和右侧实时 JSON 预览调试 DNR、编辑带语法高亮的 JSON Mock、查看请求命中日志并丝滑切换暗色主题。',
    walkthroughAlt: 'ReqFreedom 功能交互演示动图',
    channelEyebrow: '双通道分工',
    channelTitle: '网络层与页面补丁各司其职，边界清晰透明',
    channelDesc:
      '浏览器原生网络规则与页面上下文补丁严格分离配置，既能享受 DNR 的全帧高性能，也能获得页面层对请求体与响应流的完整掌控。',
    dnrTitle: '网络层 · Chrome DNR (1:1)',
    dnrDesc:
      '与 declarativeNetRequest 保持 1:1 映射，由浏览器在网络层原生执行，覆盖全部资源类型与 iframe，零页面脚本开销。',
    dnrBullets: [
      { label: '拦截与放行', text: '原生 block、allow 与 allowAllRequests，配合 priority 精细裁决。' },
      { label: '重定向与 URL 变换', text: '固定地址、正则捕获组替换、queryTransform 与 upgradeScheme 强制 HTTPS。' },
      { label: 'Header 改写', text: '对请求头 / 响应头执行设置、追加或移除，轻松解除 CORS 与注入鉴权头。' },
      { label: '动态 / 会话池自动分流', text: '配置 tabIds / excludedTabIds 自动走 session 规则，其余持久保存为 dynamic 规则。' },
    ],
    patchTitle: '页面补丁 · MAIN World',
    patchDesc:
      '在顶层文档中安全代理 fetch、XMLHttpRequest 与 EventSource，承载网络层无法表达的深度调试能力。',
    patchBullets: [
      { label: '返回 Mock 与 SSE', text: '静态 JSON/文本、JS 动态生成、基于真实响应改写，以及自动 / 手动单步 SSE 流。' },
      { label: '请求改写', text: '改写页面请求头，以及静态替换、JSON 深合并或 JS 动态生成请求体。' },
      { label: '限速与脚本注入', text: 'Fast / Slow 3G 或自定义延迟与上下行带宽模拟，以及按页面 URL 注入 JS / CSS。' },
      { label: '精细化上下文', text: '支持请求体与 GraphQL operationName 匹配、标签页 / 窗口 / 标签组作用域与逐请求动态变量。' },
    ],
  },
};

/**
 * 首页演示动图区块（挂载在 Hero 下方）。
 * @returns 演示动图展示节点。
 */
function HomeWalkthroughSection() {
  /** 当前文档语言代码。 */
  const lang = useLang();
  /** 当前语言对应的文案集。 */
  const copy = lang === LOCALE_ZH ? HOME_SHOWCASE_COPY.zh : HOME_SHOWCASE_COPY.en;

  return (
    <section className="rf-home-section rf-home-walkthrough">
      <div className="rf-home-section-header">
        <span className="rf-home-eyebrow">{copy.walkthroughEyebrow}</span>
        <h2 className="rf-home-section-title">{copy.walkthroughTitle}</h2>
        <p className="rf-home-section-desc">{copy.walkthroughDesc}</p>
      </div>
      <div className="rf-showcase-frame">
        <img src={DEMO_GIF_URL} alt={copy.walkthroughAlt} loading="eager" />
      </div>
    </section>
  );
}

/**
 * 首页双通道架构对比区块（挂载在特性卡片下方）。
 * @returns 双通道对比卡片节点。
 */
function HomeDualChannelSection() {
  /** 当前文档语言代码。 */
  const lang = useLang();
  /** 当前语言对应的文案集。 */
  const copy = lang === LOCALE_ZH ? HOME_SHOWCASE_COPY.zh : HOME_SHOWCASE_COPY.en;

  return (
    <section className="rf-home-section">
      <div className="rf-home-section-header">
        <span className="rf-home-eyebrow">{copy.channelEyebrow}</span>
        <h2 className="rf-home-section-title">{copy.channelTitle}</h2>
        <p className="rf-home-section-desc">{copy.channelDesc}</p>
      </div>
      <div className="rf-channel-grid">
        <div className="rf-channel-card">
          <h3>{copy.dnrTitle}</h3>
          <p>{copy.dnrDesc}</p>
          <ul>
            {copy.dnrBullets.map((item) => (
              <li key={item.label}>
                <strong>{item.label}</strong>: {item.text}
              </li>
            ))}
          </ul>
        </div>
        <div className="rf-channel-card">
          <h3>{copy.patchTitle}</h3>
          <p>{copy.patchDesc}</p>
          <ul>
            {copy.patchBullets.map((item) => (
              <li key={item.label}>
                <strong>{item.label}</strong>: {item.text}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}

/**
 * 自定义 Rspress 布局：沿用默认主题全部能力，并为首页注入演示 GIF 与双通道对比区块。
 * @returns 包装后的布局组件。
 */
function Layout() {
  return (
    <Theme.Layout
      afterHero={<HomeWalkthroughSection />}
      afterFeatures={<HomeDualChannelSection />}
    />
  );
}

export * from 'rspress/theme';

export default {
  ...Theme,
  Layout,
};
