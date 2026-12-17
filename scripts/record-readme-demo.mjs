/* global document, window, requestAnimationFrame, HTMLElement */
/**
 * 零依赖自动化录制 ReqFreedom 浏览器插件的英文功能演示视频（MP4 母带）与动图（GIF）。
 *
 * 工作流：
 * 1. 复用扩展构建产物（apps/extension/.output/chrome-mv3）、.store-assets/seed.js 与 chrome-shim.js 组装临时静态演示站点；
 * 2. 拉起本地临时静态服务器与无头 Chrome，通过 Node 22 原生 WebSocket 直连 CDP 驱动英文界面交互分镜；
 * 3. 通过 CDP Page.startScreencast 录制无损 PNG 帧序列并按内容哈希去重、按固定帧率重采样；
 * 4. 输出高清 H.264 MP4 母带（优先 ffmpeg，macOS 自动回退 AVFoundation Swift 编码器）与轻量 GIF（优先 ffmpeg，回退 ImageMagick）。
 *
 * 用法：
 *   mise exec -- pnpm run demo:record
 *   mise exec -- node scripts/record-readme-demo.mjs --build --no-captions
 *   mise exec -- node scripts/record-readme-demo.mjs --keep-frames --gif-width=960
 */

import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  createReadStream,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

/** 当前脚本所在目录。 */
const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
/** 仓库根目录。 */
const REPO_ROOT = resolve(SCRIPT_DIR, '..');
/** 浏览器扩展构建产物目录。 */
const EXTENSION_BUILD_DIR = resolve(REPO_ROOT, 'apps/extension/.output/chrome-mv3');
/** 默认演示录制输出目录（位于 .gitignore 忽略的 .output 路径下）。 */
const DEFAULT_OUT_DIR = resolve(REPO_ROOT, 'apps/extension/.output/readme-demo');
/** store-assets 提供的 chrome.* 运行时垫片路径。 */
const CHROME_SHIM_PATH = resolve(REPO_ROOT, '.agents/skills/store-assets/assets/chrome-shim.js');
/** 演示页面复用的种子数据脚本路径。 */
const SEED_SCRIPT_PATH = resolve(REPO_ROOT, '.store-assets/seed.js');
/** macOS 原生 MP4 Swift 编码器脚本路径。 */
const SWIFT_MP4_ENCODER_PATH = resolve(SCRIPT_DIR, 'readme-demo/encode-mp4.swift');
/** 本机 Chrome 可执行文件路径（支持通过 CHROME_BIN 覆盖）。 */
const CHROME_BIN =
  process.env.CHROME_BIN ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

/** 录制视口宽度（px）。 */
const VIEWPORT_WIDTH = 1280;
/** 录制视口高度（px）。 */
const VIEWPORT_HEIGHT = 800;
/** 默认 MP4 母带帧率。 */
const DEFAULT_MP4_FPS = 24;
/** 默认 GIF 输出帧率。 */
const DEFAULT_GIF_FPS = 10;
/** 默认 GIF 缩放宽度（px）。 */
const DEFAULT_GIF_WIDTH = 840;
/** GIF 调色板最大颜色数（平衡紫罗兰渐变界面清晰度与文件体积）。 */
const GIF_MAX_COLORS = 112;
/** 演示页面固定使用的英文语言代码。 */
const DEMO_LOCALE = 'en';
/** 等待无头 Chrome 输出调试端口的最长时长（毫秒）。 */
const CHROME_BOOT_TIMEOUT_MS = 20000;
/** 等待目标交互元素出现的最长时长（毫秒）。 */
const ELEMENT_WAIT_TIMEOUT_MS = 12000;
/** 虚拟鼠标叠加层 DOM ID。 */
const DEMO_CURSOR_ID = 'req-freedom-demo-cursor';
/** 虚拟鼠标点击波纹 DOM ID。 */
const DEMO_RIPPLE_ID = 'req-freedom-demo-ripple';
/** 底部场景说明胶囊 DOM ID。 */
const DEMO_CAPTION_ID = 'req-freedom-demo-caption';

/** 输出文件名常量集合。 */
const OUTPUT_FILENAMES = {
  /** 高清 MP4 母带文件名。 */
  mp4: 'req-freedom-demo.mp4',
  /** 轻量 GIF 文件名。 */
  gif: 'req-freedom-demo.gif',
};

/** 演示分镜中引用的种子规则行 ID（与 .store-assets/seed.js 保持一致）。 */
const DEMO_RULE_IDS = {
  /** 待一键开启的 DNR 拦截规则 ID。 */
  blockAnalytics: 'rule-block-analytics',
  /** 待展示匹配测试与分栏 JSON 预览的 DNR Header 改写规则 ID。 */
  corsHeaders: 'rule-cors',
  /** 待展示 JSON Mock 响应与日志跳转高亮的页面补丁规则 ID。 */
  mockOrders: 'rule-mock-orders',
};

/** 英文界面交互定位使用的文案常量（与 apps/extension/locales/en.json 保持一致）。 */
const UI_LABELS = {
  /** 规则行编辑按钮标题。 */
  editRuleTitle: 'Edit',
  /** DNR 匹配测试触发按钮 aria-label。 */
  testMatchTrigger: 'Test match',
  /** DNR 匹配测试执行按钮文本。 */
  runMatchTest: 'Test',
  /** DNR 规则预览右侧分栏按钮文本。 */
  dockRight: 'Dock right',
  /** 编辑器取消按钮文本。 */
  cancel: 'Cancel',
  /** 统计卡片进入请求日志按钮 aria-label。 */
  viewLog: 'View log',
  /** 命中日志中待点击跳转的规则名。 */
  mockOrdersRuleName: 'Mock empty order list',
  /** 顶栏「更多」菜单触发按钮标题。 */
  moreMenuTitle: 'More',
  /** 顶栏「更多」菜单中的主题二级入口文本。 */
  themeMenuItem: 'Theme',
  /** 主题二级菜单中的暗色选项文本。 */
  darkThemeOption: 'Dark',
};

/** 静态文件扩展名对应的 Content-Type 映射。 */
const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

/** 英文底部场景说明文案表。 */
const SCENE_CAPTIONS = {
  dashboard: 'Dual-Channel Rule Manager · Network (DNR) & Page Patch',
  dnrEditor: 'Native Chrome DNR · Live Match Tester & 1:1 Rule JSON',
  pagePatchEditor: 'Page Patch Channel · JSON Mock, Throttle & Script Injection',
  requestLog: 'Request Hit Log · Track Outcomes & Jump Straight to Rules',
  darkMode: 'Built-in Dark Mode · Instant Search & 10 Languages',
};

/**
 * 解析命令行参数。
 * @param {string[]} argv 命令行参数数组（不含 node 与脚本路径）。
 * @returns {{
 *   outDir: string;
 *   forceBuild: boolean;
 *   showCaptions: boolean;
 *   mp4Fps: number;
 *   gifFps: number;
 *   gifWidth: number;
 *   keepFrames: boolean;
 * }} 解析后的运行选项。
 */
function parseCliArgs(argv) {
  /** 解析后的默认选项对象。 */
  const options = {
    outDir: DEFAULT_OUT_DIR,
    forceBuild: false,
    showCaptions: true,
    mp4Fps: DEFAULT_MP4_FPS,
    gifFps: DEFAULT_GIF_FPS,
    gifWidth: DEFAULT_GIF_WIDTH,
    keepFrames: false,
  };

  for (const arg of argv) {
    if (arg === '--build') {
      options.forceBuild = true;
    } else if (arg === '--no-captions') {
      options.showCaptions = false;
    } else if (arg === '--keep-frames') {
      options.keepFrames = true;
    } else if (arg.startsWith('--out-dir=')) {
      options.outDir = resolve(REPO_ROOT, arg.slice('--out-dir='.length));
    } else if (arg.startsWith('--fps=')) {
      /** 解析得到的 MP4 帧率数值。 */
      const parsedFps = Number(arg.slice('--fps='.length));
      if (Number.isFinite(parsedFps) && parsedFps > 0) {
        options.mp4Fps = Math.round(parsedFps);
      }
    } else if (arg.startsWith('--gif-fps=')) {
      /** 解析得到的 GIF 帧率数值。 */
      const parsedGifFps = Number(arg.slice('--gif-fps='.length));
      if (Number.isFinite(parsedGifFps) && parsedGifFps > 0) {
        options.gifFps = Math.round(parsedGifFps);
      }
    } else if (arg.startsWith('--gif-width=')) {
      /** 解析得到的 GIF 宽度像素值。 */
      const parsedGifWidth = Number(arg.slice('--gif-width='.length));
      if (Number.isFinite(parsedGifWidth) && parsedGifWidth > 0) {
        options.gifWidth = Math.round(parsedGifWidth);
      }
    }
  }

  return options;
}

/**
 * 等待指定毫秒数。
 * @param {number} durationMs 等待时长（毫秒）。
 * @returns {Promise<void>} 计时完成后兑现的 Promise。
 */
function sleep(durationMs) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, durationMs));
}

/**
 * 检测指定外部命令是否可用。
 * @param {string} command 可执行文件名或绝对路径。
 * @param {string[]} args 检测用参数。
 * @returns {boolean} 命令存在且退出码为 0 时返回 true。
 */
function isCommandAvailable(command, args = ['-version']) {
  try {
    execFileSync(command, args, { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/**
 * 检测系统 PATH 中是否存在支持 libx264 与 gif 的完整版 ffmpeg。
 * @returns {boolean} 完整版 ffmpeg 可用时返回 true。
 */
function hasFullFfmpeg() {
  try {
    /** ffmpeg 支持的编码器列表输出。 */
    const encodersOutput = execFileSync('ffmpeg', ['-encoders'], {
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return encodersOutput.includes('libx264') && encodersOutput.includes('gif');
  } catch {
    return false;
  }
}

/**
 * 格式化文件体积为人类可读字符串。
 * @param {number} bytes 文件字节数。
 * @returns {string} 格式化后的体积文本（KB 或 MB）。
 */
function formatFileSize(bytes) {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${(bytes / 1024).toFixed(1)} KB`;
}

/**
 * 组装可供普通浏览器访问的扩展演示站点目录。
 * @param {string} siteDir 目标临时站点目录路径。
 * @param {boolean} forceBuild 是否强制重新构建浏览器扩展。
 */
function prepareDemoSite(siteDir, forceBuild) {
  /** 扩展清单文件路径，用于判断是否已有构建产物。 */
  const manifestPath = join(EXTENSION_BUILD_DIR, 'manifest.json');
  if (forceBuild || !existsSync(manifestPath)) {
    console.log('==> Building extension...');
    /** 当前环境是否可用 mise，用于对齐仓库锁定的 Node/pnpm 版本。 */
    const useMise = isCommandAvailable('mise', ['--version']);
    if (useMise) {
      execFileSync('mise', ['exec', '--', 'pnpm', '--filter', '@req-freedom/extension', 'build'], {
        cwd: REPO_ROOT,
        stdio: 'inherit',
      });
    } else {
      execFileSync('pnpm', ['--filter', '@req-freedom/extension', 'build'], {
        cwd: REPO_ROOT,
        stdio: 'inherit',
      });
    }
  }

  // 关键步骤：清空并重建临时演示站点，拷入构建产物、seed.js 与 chrome-shim.js。
  rmSync(siteDir, { recursive: true, force: true });
  mkdirSync(siteDir, { recursive: true });
  execFileSync('cp', ['-R', `${EXTENSION_BUILD_DIR}/.`, siteDir]);
  copyFileSync(CHROME_SHIM_PATH, join(siteDir, 'chrome-shim.js'));
  copyFileSync(SEED_SCRIPT_PATH, join(siteDir, 'seed.js'));

  /** 需在入口模块脚本前注入的种子与垫片脚本标签（顺序不可调换）。 */
  const injectionSnippet =
    '<script src="/seed.js"></script>\n    <script src="/chrome-shim.js"></script>\n    ';

  for (const pageName of ['options.html', 'popup.html']) {
    /** 待注入垫片的页面 HTML 绝对路径。 */
    const htmlPath = join(siteDir, pageName);
    if (!existsSync(htmlPath)) {
      continue;
    }
    /** 原始页面 HTML 文本。 */
    const originalHtml = readFileSync(htmlPath, 'utf-8');
    /** 注入垫片后的页面 HTML 文本。 */
    const patchedHtml = originalHtml.includes('chrome-shim.js')
      ? originalHtml
      : originalHtml.replace(/<script/, `${injectionSnippet}<script`);
    writeFileSync(htmlPath, patchedHtml, 'utf-8');
  }
}

/**
 * 启动托管演示站点的临时 HTTP 静态服务器。
 * @param {string} siteRoot 站点根目录。
 * @returns {Promise<{ server: import('node:http').Server; port: number }>} 服务器实例与分配端口。
 */
function startStaticServer(siteRoot) {
  /** 临时静态文件服务器实例。 */
  const server = createServer((req, res) => {
    /** 去掉查询串并解码后的请求路径。 */
    const requestPath = decodeURIComponent(new URL(req.url ?? '/', 'http://127.0.0.1').pathname);
    /** 规范化后的磁盘文件路径，避免目录穿越。 */
    const filePath = join(siteRoot, normalize(requestPath).replace(/^(\.\.[/\\])+/, ''));
    if (!existsSync(filePath) || filePath.endsWith('/')) {
      res.writeHead(404).end('not found');
      return;
    }
    res.writeHead(200, {
      'Content-Type': CONTENT_TYPES[extname(filePath)] ?? 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    createReadStream(filePath).pipe(res);
  });

  return new Promise((resolvePromise, rejectPromise) => {
    server.on('error', rejectPromise);
    server.listen(0, '127.0.0.1', () => {
      /** 系统实际分配的监听地址信息。 */
      const address = server.address();
      if (!address || typeof address === 'string') {
        rejectPromise(new Error('无法获取静态服务器端口'));
        return;
      }
      resolvePromise({ server, port: address.port });
    });
  });
}

/**
 * 拉起无头本机 Chrome，并等待其输出临时远程调试端口。
 * @returns {Promise<{ child: import('node:child_process').ChildProcess; port: number; profileDir: string }>} Chrome 进程信息。
 */
async function startHeadlessChrome() {
  if (!existsSync(CHROME_BIN)) {
    throw new Error(`未找到 Chrome 可执行文件：${CHROME_BIN}（可通过 CHROME_BIN 指定）`);
  }

  /** Chrome 的一次性临时用户数据目录。 */
  const profileDir = mkdtempSync(join(tmpdir(), 'req-freedom-demo-chrome-'));
  /** 启动的无头 Chrome 子进程。 */
  const child = spawn(
    CHROME_BIN,
    [
      '--headless=new',
      '--disable-gpu',
      '--hide-scrollbars',
      '--force-device-scale-factor=1',
      '--no-first-run',
      '--no-default-browser-check',
      '--remote-debugging-port=0',
      `--user-data-dir=${profileDir}`,
      'about:blank',
    ],
    { stdio: 'ignore' },
  );

  /** DevToolsActivePort 文件路径，第一行为 Chrome 实际监听端口。 */
  const portFile = join(profileDir, 'DevToolsActivePort');
  /** 启动等待起始时间戳。 */
  const startedAt = Date.now();
  while (Date.now() - startedAt < CHROME_BOOT_TIMEOUT_MS) {
    if (existsSync(portFile)) {
      /** 解析得到的远程调试端口。 */
      const port = Number(readFileSync(portFile, 'utf-8').split('\n')[0]);
      if (Number.isFinite(port) && port > 0) {
        return { child, port, profileDir };
      }
    }
    await sleep(120);
  }

  child.kill('SIGKILL');
  rmSync(profileDir, { recursive: true, force: true });
  throw new Error(`Chrome 未能在 ${CHROME_BOOT_TIMEOUT_MS}ms 内就绪（CHROME_BIN=${CHROME_BIN}）`);
}

/**
 * 基于 Node 22 原生 WebSocket 的零依赖 CDP 会话客户端，支持命令请求与事件订阅。
 */
class CdpSession {
  /**
   * 构造 CDP 会话并建立 WebSocket 连接。
   * @param {string} webSocketUrl 目标页面的 CDP WebSocket 调试地址。
   */
  constructor(webSocketUrl) {
    /** 底层原生 WebSocket 连接实例。 */
    this.socket = new WebSocket(webSocketUrl);
    /** 递增的 JSON-RPC 请求编号。 */
    this.nextId = 1;
    /** 尚未收到应答的请求 Promise 回调映射。 */
    this.pending = new Map();
    /** 按 CDP 事件名索引的监听器集合。 */
    this.listeners = new Map();

    this.socket.addEventListener('message', (event) => {
      /** 解析后的 CDP JSON 负载。 */
      const payload = JSON.parse(String(event.data));
      if (payload.id && this.pending.has(payload.id)) {
        /** 该请求对应的 Promise resolve/reject 句柄。 */
        const settle = this.pending.get(payload.id);
        this.pending.delete(payload.id);
        if (payload.error) {
          settle.reject(new Error(payload.error.message));
        } else {
          settle.resolve(payload.result);
        }
        return;
      }

      if (payload.method && this.listeners.has(payload.method)) {
        /** 当前事件名对应的全部监听器副本。 */
        const handlers = Array.from(this.listeners.get(payload.method));
        for (const handler of handlers) {
          handler(payload.params ?? {});
        }
      }
    });
  }

  /**
   * 等待 WebSocket 握手完成。
   * @returns {Promise<void>} 连接打开后兑现。
   */
  ready() {
    if (this.socket.readyState === WebSocket.OPEN) {
      return Promise.resolve();
    }
    return new Promise((resolvePromise, rejectPromise) => {
      this.socket.addEventListener('open', () => resolvePromise(), { once: true });
      this.socket.addEventListener('error', (error) => rejectPromise(error), { once: true });
    });
  }

  /**
   * 发送一条 CDP JSON-RPC 命令并等待应答。
   * @param {string} method CDP 域与命令名。
   * @param {Record<string, unknown>} params 命令参数对象。
   * @returns {Promise<any>} 命令返回结果。
   */
  send(method, params = {}) {
    /** 本次请求的唯一自增编号。 */
    const id = this.nextId;
    this.nextId += 1;
    return new Promise((resolvePromise, rejectPromise) => {
      this.pending.set(id, { resolve: resolvePromise, reject: rejectPromise });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  /**
   * 订阅指定名称的 CDP 事件。
   * @param {string} eventName CDP 事件名。
   * @param {(params: any) => void} handler 事件处理函数。
   */
  on(eventName, handler) {
    /** 该事件名当前的监听器集合。 */
    let handlerSet = this.listeners.get(eventName);
    if (!handlerSet) {
      handlerSet = new Set();
      this.listeners.set(eventName, handlerSet);
    }
    handlerSet.add(handler);
  }

  /**
   * 取消订阅指定名称的 CDP 事件。
   * @param {string} eventName CDP 事件名。
   * @param {(params: any) => void} handler 此前注册的事件处理函数。
   */
  off(eventName, handler) {
    /** 该事件名对应的监听器集合。 */
    const handlerSet = this.listeners.get(eventName);
    if (handlerSet) {
      handlerSet.delete(handler);
    }
  }

  /**
   * 关闭底层 WebSocket 连接。
   */
  close() {
    if (
      this.socket.readyState === WebSocket.OPEN ||
      this.socket.readyState === WebSocket.CONNECTING
    ) {
      this.socket.close();
    }
  }
}

/**
 * 在页面上下文中执行函数并返回可序列化的返回值。
 * @param {CdpSession} session CDP 会话实例。
 * @param {(...args: any[]) => any} fn 要在页面上下文执行的函数。
 * @param {...any} args 传递给函数的 JSON 可序列化参数。
 * @returns {Promise<any>} 页面函数的执行结果。
 */
async function evaluate(session, fn, ...args) {
  /** 序列化后的参数列表表达式。 */
  const serializedArgs = args.map((arg) => JSON.stringify(arg)).join(', ');
  /** 组装后的立即执行表达式。 */
  const expression = `(${fn.toString()})(${serializedArgs})`;
  /** CDP Runtime.evaluate 执行结果。 */
  const response = await session.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  if (response?.exceptionDetails) {
    /** 页面脚本异常描述信息。 */
    const message =
      response.exceptionDetails.exception?.description ??
      response.exceptionDetails.text ??
      'Runtime.evaluate failed';
    throw new Error(message);
  }
  return response?.result?.value;
}

/**
 * 轮询等待页面中某个断言函数返回真值。
 * @param {CdpSession} session CDP 会话实例。
 * @param {(...args: any[]) => any} predicateFn 页面上下文求值函数。
 * @param {any[]} args 传给断言函数的参数数组。
 * @param {string} description 超时提示描述。
 * @param {number} timeoutMs 最大等待时长（毫秒）。
 * @returns {Promise<any>} 断言首次返回真值时的值。
 */
async function waitForPageResult(
  session,
  predicateFn,
  args,
  description,
  timeoutMs = ELEMENT_WAIT_TIMEOUT_MS,
) {
  /** 等待截止时间戳。 */
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    /** 本轮求值结果。 */
    const result = await evaluate(session, predicateFn, ...args);
    if (result) {
      return result;
    }
    await sleep(60);
  }
  throw new Error(`等待超时：${description}`);
}

/**
 * 依据 CSS 选择器等待可见元素并获取其视口边界框。
 * @param {CdpSession} session CDP 会话实例。
 * @param {string} selector 目标 CSS 选择器。
 * @param {number} timeoutMs 最大等待时长（毫秒）。
 * @returns {Promise<{ x: number; y: number; width: number; height: number }>} 元素的视口矩形。
 */
async function waitForSelectorBox(session, selector, timeoutMs = ELEMENT_WAIT_TIMEOUT_MS) {
  return waitForPageResult(
    session,
    (cssSelector) => {
      /** 命中的目标元素。 */
      const element = document.querySelector(cssSelector);
      if (!(element instanceof HTMLElement)) {
        return null;
      }
      /** 元素当前视口边界框。 */
      const rect = element.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        return null;
      }
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    },
    [selector],
    `selector "${selector}"`,
    timeoutMs,
  );
}

/**
 * 按可见按钮文本、aria-label 或 title 在可选容器内查找首个可见按钮并返回其视口矩形。
 * @param {CdpSession} session CDP 会话实例。
 * @param {{
 *   text?: string;
 *   exact?: boolean;
 *   scopeSelector?: string;
 *   roleSelector?: string;
 * }} query 查找条件对象。
 * @param {number} timeoutMs 最大等待时长（毫秒）。
 * @returns {Promise<{ x: number; y: number; width: number; height: number }>} 命中按钮的视口矩形。
 */
async function waitForInteractiveBox(session, query, timeoutMs = ELEMENT_WAIT_TIMEOUT_MS) {
  return waitForPageResult(
    session,
    ({ text, exact, scopeSelector, roleSelector }) => {
      /** 查找作用域根容器。 */
      const root = scopeSelector ? document.querySelector(scopeSelector) : document;
      if (!root) {
        return null;
      }
      /** 候选交互控件集合。 */
      const candidates = Array.from(
        root.querySelectorAll(
          roleSelector ?? 'button, [role="menuitem"], [role="menuitemradio"], [role="switch"]',
        ),
      );
      /** 归一化后的期望匹配文本。 */
      const expected = (text ?? '').trim();

      for (const candidate of candidates) {
        if (!(candidate instanceof HTMLElement)) {
          continue;
        }
        /** 候选元素的视口边界框。 */
        const rect = candidate.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) {
          continue;
        }
        if (!expected) {
          return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
        }
        /** 候选元素的文本、aria-label 与 title 列表。 */
        const labels = [
          candidate.innerText?.trim() ?? '',
          candidate.textContent?.trim() ?? '',
          candidate.getAttribute('aria-label')?.trim() ?? '',
          candidate.getAttribute('title')?.trim() ?? '',
        ];
        /** 当前候选是否命中目标文案。 */
        const matched = exact
          ? labels.some((label) => label === expected)
          : labels.some((label) => label.includes(expected));
        if (matched) {
          return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
        }
      }
      return null;
    },
    [query],
    `interactive element (${JSON.stringify(query)})`,
    timeoutMs,
  );
}

/**
 * 在页面中注入虚拟鼠标指针、紫罗兰点击波纹与可选的底部场景说明胶囊。
 * @param {CdpSession} session CDP 会话实例。
 * @param {boolean} showCaptions 是否展示底部场景说明。
 * @returns {Promise<void>} 注入完成后兑现。
 */
async function injectDemoOverlay(session, showCaptions) {
  await evaluate(
    session,
    ({ cursorId, rippleId, captionId, captionsEnabled }) => {
      /** 演示叠加层样式节点。 */
      const styleElement = document.createElement('style');
      styleElement.textContent = `
        #${cursorId} {
          position: fixed;
          top: 0;
          left: 0;
          width: 28px;
          height: 28px;
          pointer-events: none;
          z-index: 2147483647;
          transform: translate3d(-100px, -100px, 0);
          filter: drop-shadow(0 3px 6px rgba(24, 16, 48, 0.3));
          transition: opacity 180ms ease;
        }
        #${rippleId} {
          position: fixed;
          top: 0;
          left: 0;
          width: 36px;
          height: 36px;
          margin-left: -18px;
          margin-top: -18px;
          border-radius: 999px;
          border: 2.5px solid #7c4dff;
          background: rgba(124, 77, 255, 0.2);
          pointer-events: none;
          z-index: 2147483646;
          opacity: 0;
          transform: translate3d(-100px, -100px, 0) scale(0.4);
        }
        #${rippleId}.is-pulsing {
          animation: req-freedom-demo-ripple 420ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
        }
        @keyframes req-freedom-demo-ripple {
          0% { opacity: 0.95; transform: translate3d(var(--rx), var(--ry), 0) scale(0.35); }
          100% { opacity: 0; transform: translate3d(var(--rx), var(--ry), 0) scale(1.7); }
        }
        #${captionId} {
          position: fixed;
          left: 50%;
          bottom: 20px;
          transform: translateX(-50%) translateY(8px);
          padding: 8px 18px;
          border-radius: 999px;
          background: rgba(255, 255, 255, 0.94);
          color: #1e1b2e;
          border: 1.5px solid rgba(124, 77, 255, 0.34);
          box-shadow: 0 10px 28px rgba(43, 26, 92, 0.16);
          backdrop-filter: blur(10px);
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
          font-size: 13.5px;
          font-weight: 600;
          letter-spacing: 0.01em;
          white-space: nowrap;
          pointer-events: none;
          z-index: 2147483645;
          opacity: 0;
          transition: opacity 220ms ease, transform 220ms ease, background-color 220ms ease, color 220ms ease, border-color 220ms ease;
        }
        #${captionId}.is-visible {
          opacity: 1;
          transform: translateX(-50%) translateY(0);
        }
        html.dark #${captionId} {
          background: rgba(24, 21, 38, 0.92);
          color: #f3f0ff;
          border-color: rgba(167, 139, 250, 0.45);
          box-shadow: 0 10px 30px rgba(0, 0, 0, 0.5);
        }
      `;
      document.head.appendChild(styleElement);

      /** 虚拟鼠标指针容器节点。 */
      const cursorElement = document.createElement('div');
      cursorElement.id = cursorId;
      cursorElement.innerHTML =
        '<svg width="28" height="28" viewBox="0 0 28 28" fill="none" xmlns="http://www.w3.org/2000/svg">' +
        '<path d="M5.5 3.5L22.5 14.2L14.8 15.9L11.2 23.2L5.5 3.5Z" fill="#1e1b2e" stroke="#ffffff" stroke-width="2" stroke-linejoin="round"/>' +
        '</svg>';
      document.body.appendChild(cursorElement);

      /** 鼠标点击波纹容器节点。 */
      const rippleElement = document.createElement('div');
      rippleElement.id = rippleId;
      document.body.appendChild(rippleElement);

      if (captionsEnabled) {
        /** 底部场景说明胶囊节点。 */
        const captionElement = document.createElement('div');
        captionElement.id = captionId;
        document.body.appendChild(captionElement);
      }
    },
    {
      cursorId: DEMO_CURSOR_ID,
      rippleId: DEMO_RIPPLE_ID,
      captionId: DEMO_CAPTION_ID,
      captionsEnabled: showCaptions,
    },
  );
}

/**
 * 更新底部场景说明文案。
 * @param {CdpSession} session CDP 会话实例。
 * @param {string} text 说明文本；为空字符串时隐藏。
 * @returns {Promise<void>} 更新完成后兑现。
 */
async function setCaption(session, text) {
  await evaluate(
    session,
    ({ captionId, captionText }) => {
      /** 底部说明胶囊元素。 */
      const element = document.getElementById(captionId);
      if (!element) {
        return;
      }
      if (!captionText) {
        element.classList.remove('is-visible');
        return;
      }
      element.textContent = captionText;
      element.classList.add('is-visible');
    },
    { captionId: DEMO_CAPTION_ID, captionText: text },
  );
}

/**
 * 控制虚拟鼠标与真实 CDP 鼠标平滑移动到目标坐标。
 * @param {CdpSession} session CDP 会话实例。
 * @param {{ x: number; y: number }} cursorState 当前虚拟鼠标坐标状态对象。
 * @param {number} targetX 目标 X 坐标（px）。
 * @param {number} targetY 目标 Y 坐标（px）。
 * @param {number} durationMs 移动动画时长（毫秒）。
 * @returns {Promise<void>} 移动完成后兑现。
 */
async function moveCursor(session, cursorState, targetX, targetY, durationMs = 400) {
  /** 起始 X 坐标。 */
  const startX = cursorState.x;
  /** 起始 Y 坐标。 */
  const startY = cursorState.y;
  /** 插值步数（按约 36Hz 步进，兼顾丝滑度与 24fps/10fps 录制节奏）。 */
  const steps = Math.max(7, Math.round(durationMs / 28));
  /** 单步目标间隔时长（毫秒）。 */
  const stepDelayMs = durationMs / steps;
  /** 动画起始时间戳，用于按真实耗时补偿 CDP 往返开销。 */
  const startedAt = performance.now();

  for (let stepIndex = 1; stepIndex <= steps; stepIndex += 1) {
    /** 归一化进度（0 到 1）。 */
    const progress = stepIndex / steps;
    /** 三次缓入缓出插值系数。 */
    const eased =
      progress < 0.5 ? 4 * progress * progress * progress : 1 - Math.pow(-2 * progress + 2, 3) / 2;
    /** 当前帧 X 坐标。 */
    const currentX = startX + (targetX - startX) * eased;
    /** 当前帧 Y 坐标。 */
    const currentY = startY + (targetY - startY) * eased;

    cursorState.x = currentX;
    cursorState.y = currentY;
    await session.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: currentX,
      y: currentY,
      pointerType: 'mouse',
    });
    await evaluate(
      session,
      ({ cursorId, x, y }) => {
        /** 虚拟指针 DOM 节点。 */
        const cursor = document.getElementById(cursorId);
        if (cursor) {
          cursor.style.transform = `translate3d(${x - 5}px, ${y - 3}px, 0)`;
        }
      },
      { cursorId: DEMO_CURSOR_ID, x: currentX, y: currentY },
    );
    /** 剩余需要补足的等待时长（毫秒），避免累计漂移拉长总时长。 */
    const remainingMs = startedAt + stepIndex * stepDelayMs - performance.now();
    if (remainingMs > 2) {
      await sleep(remainingMs);
    }
  }
}

/**
 * 在当前坐标触发点击波纹动画并通过 CDP 派发真实鼠标点击事件。
 * @param {CdpSession} session CDP 会话实例。
 * @param {{ x: number; y: number }} cursorState 当前虚拟鼠标坐标状态对象。
 * @returns {Promise<void>} 点击完成后兑现。
 */
async function clickWithRipple(session, cursorState) {
  await evaluate(
    session,
    ({ rippleId, x, y }) => {
      /** 波纹 DOM 节点。 */
      const ripple = document.getElementById(rippleId);
      if (!ripple) {
        return;
      }
      ripple.style.setProperty('--rx', `${x}px`);
      ripple.style.setProperty('--ry', `${y}px`);
      ripple.classList.remove('is-pulsing');
      // 强制回流以重新触发动画。
      void ripple.offsetWidth;
      ripple.classList.add('is-pulsing');
    },
    { rippleId: DEMO_RIPPLE_ID, x: cursorState.x, y: cursorState.y },
  );

  await session.send('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x: cursorState.x,
    y: cursorState.y,
    button: 'left',
    buttons: 1,
    clickCount: 1,
    pointerType: 'mouse',
  });
  await sleep(36);
  await session.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: cursorState.x,
    y: cursorState.y,
    button: 'left',
    buttons: 0,
    clickCount: 1,
    pointerType: 'mouse',
  });
}

/**
 * 将鼠标平滑移动到给定矩形中心并执行真实点击。
 * @param {CdpSession} session CDP 会话实例。
 * @param {{ x: number; y: number }} cursorState 虚拟鼠标坐标状态对象。
 * @param {{ x: number; y: number; width: number; height: number }} box 目标元素视口矩形。
 * @param {number} moveMs 移动动画时长（毫秒）。
 * @returns {Promise<void>} 点击完成后兑现。
 */
async function moveAndClickBox(session, cursorState, box, moveMs = 400) {
  /** 目标元素中心 X 坐标。 */
  const centerX = box.x + box.width / 2;
  /** 目标元素中心 Y 坐标。 */
  const centerY = box.y + box.height / 2;
  await moveCursor(session, cursorState, centerX, centerY, moveMs);
  await sleep(90);
  await clickWithRipple(session, cursorState);
}

/**
 * 平滑滚动页面窗口或指定可滚动容器到目标纵向位置。
 * @param {CdpSession} session CDP 会话实例。
 * @param {string | null} containerSelector 容器 CSS 选择器；为 null 时滚动 document.scrollingElement。
 * @param {number} targetTopPx 目标 scrollTop 像素值（传负数时表示滚到底部）。
 * @param {number} durationMs 滚动动画时长（毫秒）。
 * @returns {Promise<void>} 滚动动画结束后兑现。
 */
async function smoothScrollTo(session, containerSelector, targetTopPx, durationMs = 620) {
  await evaluate(
    session,
    ({ selector, targetTop, duration }) => {
      return new Promise((resolvePromise) => {
        /** 实际执行滚动的 DOM 容器。 */
        const container = selector
          ? document.querySelector(selector)
          : (document.scrollingElement ?? document.documentElement);
        if (!container) {
          resolvePromise();
          return;
        }
        /** 动画起始滚动位置。 */
        const startTop = container.scrollTop;
        /** 容器允许的最大滚动偏移。 */
        const maxTop = Math.max(0, container.scrollHeight - container.clientHeight);
        /** 夹取到合法区间后的目标滚动偏移。 */
        const clampedTarget =
          targetTop < 0 ? maxTop : Math.min(maxTop, Math.max(0, targetTop));
        /** 动画起始时间戳。 */
        const startTime = performance.now();

        /**
         * 逐帧推进三次缓动滚动。
         * @param {number} now 当前 rAF 时间戳。
         */
        function tick(now) {
          /** 归一化进度。 */
          const progress = Math.min(1, (now - startTime) / duration);
          /** 三次缓动比例。 */
          const eased =
            progress < 0.5
              ? 4 * progress * progress * progress
              : 1 - Math.pow(-2 * progress + 2, 3) / 2;
          container.scrollTop = startTop + (clampedTarget - startTop) * eased;
          if (progress < 1) {
            requestAnimationFrame(tick);
          } else {
            resolvePromise();
          }
        }

        requestAnimationFrame(tick);
      });
    },
    { selector: containerSelector, targetTop: targetTopPx, duration: durationMs },
  );
}

/**
 * 创建基于 CDP Screencast 的无损 PNG 帧录制器。
 * @param {CdpSession} session CDP 会话实例。
 * @param {string} rawFramesDir 存放原始唯一 PNG 帧的目录。
 * @returns {{
 *   start: () => Promise<void>;
 *   snapshot: () => Promise<void>;
 *   stop: () => Promise<{ frames: Array<{ timeMs: number; filePath: string; hash: string }>; totalDurationMs: number }>;
 * }} 录制控制器。
 */
function createScreencastRecorder(session, rawFramesDir) {
  mkdirSync(rawFramesDir, { recursive: true });

  /** 已记录的时间戳帧列表。 */
  const recordedFrames = [];
  /** 按内容 SHA-1 去重后的文件路径缓存。 */
  const filePathByHash = new Map();
  /** 唯一 PNG 文件自增编号。 */
  let uniqueFileCounter = 0;
  /** 录制起始时间戳（毫秒）。 */
  let startTimeMs = 0;
  /** 当前是否处于录制状态。 */
  let isRecording = false;

  /**
   * 将一帧 base64 PNG 数据写入缓存并追加到时间线。
   * @param {string} base64Data PNG 的 base64 编码字符串。
   * @param {number} timeMs 相对录制起点的毫秒时间戳。
   */
  function appendFrame(base64Data, timeMs) {
    /** 解码后的 PNG 二进制数据。 */
    const buffer = Buffer.from(base64Data, 'base64');
    /** 该帧内容摘要，用于复用完全相同的静态帧文件。 */
    const hash = createHash('sha1').update(buffer).digest('hex');
    /** 该帧对应的磁盘 PNG 路径。 */
    let filePath = filePathByHash.get(hash);
    if (!filePath) {
      uniqueFileCounter += 1;
      filePath = join(rawFramesDir, `raw-${String(uniqueFileCounter).padStart(5, '0')}.png`);
      writeFileSync(filePath, buffer);
      filePathByHash.set(hash, filePath);
    }
    recordedFrames.push({ timeMs, filePath, hash });
  }

  /**
   * 处理 Chromium 推送的 screencast 帧事件。
   * @param {{ data: string; sessionId: number }} event CDP 帧事件负载。
   */
  const handleScreencastFrame = (event) => {
    // 关键步骤：立即确认帧，保证合成器持续以高帧率推送后续交互动画帧。
    void session.send('Page.screencastFrameAck', { sessionId: event.sessionId }).catch(() => {});
    if (!isRecording) {
      return;
    }
    appendFrame(event.data, Math.max(0, performance.now() - startTimeMs));
  };

  session.on('Page.screencastFrame', handleScreencastFrame);

  return {
    /** 启动录制并抓取第 0ms 基准帧。 */
    async start() {
      startTimeMs = performance.now();
      isRecording = true;
      /** 起始时刻的无损截图，确保时间线从 0ms 起就有稳定画面。 */
      const initialShot = await session.send('Page.captureScreenshot', { format: 'png' });
      appendFrame(initialShot.data, 0);
      await session.send('Page.startScreencast', {
        format: 'png',
        everyNthFrame: 1,
        maxWidth: VIEWPORT_WIDTH,
        maxHeight: VIEWPORT_HEIGHT,
      });
    },

    /** 主动补拍一帧（用于静止停留或关键转场后的画面对齐）。 */
    async snapshot() {
      if (!isRecording) {
        return;
      }
      /** 主动抓取的当前视口无损截图。 */
      const shot = await session.send('Page.captureScreenshot', { format: 'png' });
      appendFrame(shot.data, Math.max(0, performance.now() - startTimeMs));
    },

    /** 停止录制并返回按时间排序的帧序列与总时长。 */
    async stop() {
      /** 结束时刻的无损截图。 */
      const finalShot = await session.send('Page.captureScreenshot', { format: 'png' });
      /** 总录制时长（毫秒）。 */
      const totalDurationMs = Math.max(100, performance.now() - startTimeMs);
      appendFrame(finalShot.data, totalDurationMs);
      isRecording = false;
      await session.send('Page.stopScreencast');
      session.off('Page.screencastFrame', handleScreencastFrame);
      recordedFrames.sort((left, right) => left.timeMs - right.timeMs);
      return { frames: recordedFrames, totalDurationMs };
    },
  };
}

/**
 * 按固定帧率对变帧率录制序列进行重采样。
 * @param {Array<{ timeMs: number; filePath: string; hash: string }>} recordedFrames 原始时间戳帧序列。
 * @param {number} totalDurationMs 总录制时长（毫秒）。
 * @param {number} fps 目标帧率。
 * @returns {Array<{ filePath: string; hash: string }>} 等间隔采样后的帧列表。
 */
function sampleTimeline(recordedFrames, totalDurationMs, fps) {
  /** 采样后总帧数。 */
  const totalFrames = Math.max(1, Math.round((totalDurationMs / 1000) * fps));
  /** 采样输出列表。 */
  const sampled = [];
  /** 当前扫描到的原始帧游标。 */
  let cursor = 0;

  for (let frameIndex = 0; frameIndex < totalFrames; frameIndex += 1) {
    /** 当前采样时刻（毫秒）。 */
    const sampleTimeMs = (frameIndex / fps) * 1000;
    while (
      cursor + 1 < recordedFrames.length &&
      recordedFrames[cursor + 1].timeMs <= sampleTimeMs
    ) {
      cursor += 1;
    }
    sampled.push({
      filePath: recordedFrames[cursor].filePath,
      hash: recordedFrames[cursor].hash,
    });
  }

  return sampled;
}

/**
 * 把采样后的固定帧率序列编码为高清 H.264 MP4 母带视频。
 * @param {Array<{ filePath: string; hash: string }>} sampledFrames 固定帧率采样帧列表。
 * @param {number} fps 视频帧率。
 * @param {string} workDir 中间工作目录。
 * @param {string} outputMp4Path 输出 MP4 路径。
 */
function encodeMp4(sampledFrames, fps, workDir, outputMp4Path) {
  /** 供编码器按序读取的硬链接帧目录。 */
  const mp4FramesDir = join(workDir, 'mp4-frames');
  rmSync(mp4FramesDir, { recursive: true, force: true });
  mkdirSync(mp4FramesDir, { recursive: true });

  // 关键步骤：使用硬链接映射有序帧名，避免重复拷贝数百张 PNG。
  sampledFrames.forEach((frame, index) => {
    /** 有序帧文件名。 */
    const linkedPath = join(mp4FramesDir, `frame-${String(index + 1).padStart(5, '0')}.png`);
    linkSync(frame.filePath, linkedPath);
  });

  if (hasFullFfmpeg()) {
    console.log('==> Encoding MP4 with ffmpeg (libx264)...');
    execFileSync(
      'ffmpeg',
      [
        '-y',
        '-framerate',
        String(fps),
        '-i',
        join(mp4FramesDir, 'frame-%05d.png'),
        '-c:v',
        'libx264',
        '-crf',
        '18',
        '-preset',
        'slow',
        '-pix_fmt',
        'yuv420p',
        '-movflags',
        '+faststart',
        outputMp4Path,
      ],
      { stdio: 'inherit' },
    );
    return;
  }

  if (process.platform === 'darwin' && isCommandAvailable('swift', ['--version'])) {
    console.log('==> Encoding MP4 with macOS AVFoundation (H.264)...');
    execFileSync('swift', [SWIFT_MP4_ENCODER_PATH, mp4FramesDir, String(fps), outputMp4Path], {
      stdio: 'inherit',
    });
    return;
  }

  throw new Error('未找到可用的 MP4 编码器（请安装 ffmpeg 或在 macOS 上使用内置 Swift）。');
}

/**
 * 把采样后的帧序列编码为轻量优化 GIF（优先 ffmpeg 两步调色板，回退 ImageMagick 变延迟合并）。
 * @param {Array<{ filePath: string; hash: string }>} sampledFrames GIF 帧率采样列表。
 * @param {number} gifFps GIF 帧率。
 * @param {number} gifWidth GIF 目标宽度（px）。
 * @param {string} workDir 中间工作目录。
 * @param {string} outputGifPath 输出 GIF 路径。
 */
function encodeGif(sampledFrames, gifFps, gifWidth, workDir, outputGifPath) {
  if (hasFullFfmpeg()) {
    /** 供 ffmpeg 读取的有序 GIF 帧目录。 */
    const gifFramesDir = join(workDir, 'gif-frames');
    rmSync(gifFramesDir, { recursive: true, force: true });
    mkdirSync(gifFramesDir, { recursive: true });
    sampledFrames.forEach((frame, index) => {
      linkSync(
        frame.filePath,
        join(gifFramesDir, `frame-${String(index + 1).padStart(5, '0')}.png`),
      );
    });

    /** 调色板文件路径。 */
    const palettePath = join(workDir, 'palette.png');
    console.log('==> Encoding GIF with ffmpeg (2-pass palette)...');
    execFileSync(
      'ffmpeg',
      [
        '-y',
        '-framerate',
        String(gifFps),
        '-i',
        join(gifFramesDir, 'frame-%05d.png'),
        '-vf',
        `scale=${gifWidth}:-1:flags=lanczos,palettegen=max_colors=${GIF_MAX_COLORS}:stats_mode=diff`,
        palettePath,
      ],
      { stdio: 'inherit' },
    );
    execFileSync(
      'ffmpeg',
      [
        '-y',
        '-framerate',
        String(gifFps),
        '-i',
        join(gifFramesDir, 'frame-%05d.png'),
        '-i',
        palettePath,
        '-lavfi',
        `scale=${gifWidth}:-1:flags=lanczos[x];[x][1:v]paletteuse=dither=floyd_steinberg:diff_mode=rectangle`,
        outputGifPath,
      ],
      { stdio: 'inherit' },
    );
    return;
  }

  if (isCommandAvailable('magick', ['-version'])) {
    // 关键步骤：合并连续完全相同的静态帧为单帧 + 对应 centiseconds 延迟，大幅提速并减小 GIF 体积。
    /** 合并连续重复帧后的变延迟帧列表。 */
    const runs = [];
    for (const frame of sampledFrames) {
      /** 上一个合并段。 */
      const previousRun = runs[runs.length - 1];
      if (previousRun && previousRun.hash === frame.hash) {
        previousRun.count += 1;
      } else {
        runs.push({ filePath: frame.filePath, hash: frame.hash, count: 1 });
      }
    }

    /** ImageMagick 命令行参数数组。 */
    const magickArgs = [];
    for (const run of runs) {
      /** 当前帧停留时长（单位：1/100 秒）。 */
      const delayCentiseconds = Math.max(4, Math.round((run.count / gifFps) * 100));
      magickArgs.push('-delay', String(delayCentiseconds), run.filePath);
    }
    magickArgs.push(
      '-resize',
      `${gifWidth}x`,
      '-dither',
      'None',
      '-colors',
      String(GIF_MAX_COLORS),
      '-fuzz',
      '1.5%',
      '-layers',
      'OptimizeTransparency',
      '-layers',
      'Optimize',
      '-loop',
      '0',
      outputGifPath,
    );

    console.log(
      `==> Encoding GIF with ImageMagick (${runs.length} deduplicated frames, width ${gifWidth}px)...`,
    );
    execFileSync('magick', magickArgs, { stdio: 'inherit' });
    return;
  }

  throw new Error('未找到可用的 GIF 编码器（请安装 ffmpeg 或 ImageMagick）。');
}

/**
 * 获取当前打开的规则编辑对话框内部滚动容器选择器。
 * @returns {string} 规则编辑弹窗滚动区域的 CSS 选择器。
 */
function getEditorScrollSelector() {
  return '[role="dialog"] .overflow-y-auto';
}

/**
 * 执行 ReqFreedom 英文演示完整分镜剧本。
 * @param {CdpSession} session CDP 会话实例。
 * @param {{ snapshot: () => Promise<void> }} recorder 录制控制器。
 * @returns {Promise<void>} 剧本执行完毕后兑现。
 */
async function runDemoChoreography(session, recorder) {
  /** 虚拟鼠标实时坐标（初始停在右上空白附近，避免遮挡统计卡标题）。 */
  const cursorState = { x: 960, y: 210 };

  // ── Scene 1：规则工作台总览与一键启停（统计卡 + 双通道规则组 + 实时计数）──
  await setCaption(session, SCENE_CAPTIONS.dashboard);
  await moveCursor(session, cursorState, 760, 260, 320);
  await sleep(900);

  /** 待开启的 DNR 拦截规则开关视口矩形。 */
  const blockSwitchBox = await waitForSelectorBox(
    session,
    `#rule-${DEMO_RULE_IDS.blockAnalytics} [role="switch"]`,
  );
  await moveAndClickBox(session, cursorState, blockSwitchBox, 420);
  await recorder.snapshot();
  await sleep(750);

  // ── Scene 2：原生 DNR 编辑器 · 实时 Match Tester 与宽屏分栏 JSON 预览 ──
  await setCaption(session, SCENE_CAPTIONS.dnrEditor);
  /** 「Allow CORS on staging API」规则行的编辑按钮矩形。 */
  const corsEditBox = await waitForInteractiveBox(session, {
    text: UI_LABELS.editRuleTitle,
    exact: true,
    scopeSelector: `#rule-${DEMO_RULE_IDS.corsHeaders}`,
  });
  await moveAndClickBox(session, cursorState, corsEditBox, 440);
  await waitForSelectorBox(session, '[role="dialog"]');
  await sleep(360);

  /** DNR URL 匹配测试气泡触发按钮矩形。 */
  const testerTriggerBox = await waitForInteractiveBox(session, {
    text: UI_LABELS.testMatchTrigger,
    exact: true,
    scopeSelector: '[role="dialog"]',
  });
  await moveAndClickBox(session, cursorState, testerTriggerBox, 380);
  await sleep(240);

  /** 匹配测试气泡内的 Test 执行按钮矩形。 */
  const runTestBox = await waitForInteractiveBox(session, {
    text: UI_LABELS.runMatchTest,
    exact: true,
    scopeSelector: '[role="dialog"]',
  });
  await moveAndClickBox(session, cursorState, runTestBox, 320);
  await recorder.snapshot();
  await sleep(900);

  // 点击对话框标题栏安全空白处收起匹配测试气泡，再平滑滚向动作区与底部 Rule preview。
  await moveCursor(session, cursorState, 460, 108, 280);
  await clickWithRipple(session, cursorState);
  await sleep(220);

  /** 规则编辑器内部滚动容器选择器。 */
  const editorScrollSelector = getEditorScrollSelector();
  await smoothScrollTo(session, editorScrollSelector, -1, 680);
  await sleep(360);

  /** 底部 Rule preview 行的「Dock right」分栏按钮矩形。 */
  const dockRightBox = await waitForInteractiveBox(session, {
    text: UI_LABELS.dockRight,
    exact: true,
    scopeSelector: '[role="dialog"]',
  });
  await moveAndClickBox(session, cursorState, dockRightBox, 380);
  await sleep(260);
  // 关键步骤：切到宽屏分栏后滚回表单上半区，使左侧 Condition + Action 与右侧 1:1 DNR JSON 完整同框。
  await smoothScrollTo(session, editorScrollSelector, 165, 560);
  await recorder.snapshot();
  await sleep(1250);

  /** 编辑器底栏 Cancel 按钮矩形。 */
  const dnrCancelBox = await waitForInteractiveBox(session, {
    text: UI_LABELS.cancel,
    exact: true,
    scopeSelector: '[data-rule-editor-footer]',
  });
  await moveAndClickBox(session, cursorState, dnrCancelBox, 340);
  await sleep(280);

  // ── Scene 3：页面补丁编辑器 · JSON 静态 Mock 与响应头/响应体配置 ──
  await setCaption(session, SCENE_CAPTIONS.pagePatchEditor);
  /** 「Mock empty order list」规则行的编辑按钮矩形。 */
  const mockEditBox = await waitForInteractiveBox(session, {
    text: UI_LABELS.editRuleTitle,
    exact: true,
    scopeSelector: `#rule-${DEMO_RULE_IDS.mockOrders}`,
  });
  await moveAndClickBox(session, cursorState, mockEditBox, 380);
  await waitForSelectorBox(session, '[role="dialog"]');
  await sleep(360);

  // 关键步骤：滚至 Mock 编辑器底部，完整露出 Response headers 与带语法高亮的 JSON 响应体编辑器。
  await smoothScrollTo(session, editorScrollSelector, -1, 620);
  await recorder.snapshot();
  await sleep(1250);

  /** 页面补丁编辑器底栏 Cancel 按钮矩形。 */
  const mockCancelBox = await waitForInteractiveBox(session, {
    text: UI_LABELS.cancel,
    exact: true,
    scopeSelector: '[data-rule-editor-footer]',
  });
  await moveAndClickBox(session, cursorState, mockCancelBox, 320);
  await sleep(240);

  // ── Scene 4：请求命中日志 · Applied / Not applied 状态与跳回规则高亮 ──
  await setCaption(session, SCENE_CAPTIONS.requestLog);
  /** 右上统计卡的「View log」入口矩形。 */
  const viewLogBox = await waitForInteractiveBox(session, {
    text: UI_LABELS.viewLog,
    exact: true,
  });
  await moveAndClickBox(session, cursorState, viewLogBox, 380);
  await waitForSelectorBox(session, '[id^="request-log-date-"]');
  await recorder.snapshot();
  await sleep(1100);

  /** 命中日志中「Mock empty order list」规则跳转按钮矩形。 */
  const jumpRuleBox = await waitForInteractiveBox(session, {
    text: UI_LABELS.mockOrdersRuleName,
    exact: true,
    scopeSelector: 'ul',
  });
  await moveAndClickBox(session, cursorState, jumpRuleBox, 380);
  await waitForSelectorBox(session, `#rule-${DEMO_RULE_IDS.mockOrders}`);
  await recorder.snapshot();
  await sleep(1050);

  // ── Scene 5：回顶部并通过顶栏 More → Theme → Dark 切换暗色主题收尾 ──
  await smoothScrollTo(session, null, 0, 480);
  await setCaption(session, SCENE_CAPTIONS.darkMode);
  await sleep(180);

  /** 顶栏「More」菜单触发按钮矩形。 */
  const moreMenuBox = await waitForInteractiveBox(session, {
    text: UI_LABELS.moreMenuTitle,
    exact: true,
    scopeSelector: 'header',
  });
  await moveAndClickBox(session, cursorState, moreMenuBox, 380);
  await sleep(240);

  /** 「More」菜单内的「Theme」二级菜单入口矩形。 */
  const themeItemBox = await waitForInteractiveBox(session, {
    text: UI_LABELS.themeMenuItem,
    exact: false,
    roleSelector: '[role="menuitem"]',
  });
  await moveAndClickBox(session, cursorState, themeItemBox, 320);
  await sleep(260);

  /** 主题二级菜单中的「Dark」选项矩形。 */
  const darkOptionBox = await waitForInteractiveBox(session, {
    text: UI_LABELS.darkThemeOption,
    exact: true,
    roleSelector: '[role="menuitemradio"]',
  });
  await moveAndClickBox(session, cursorState, darkOptionBox, 320);
  await recorder.snapshot();
  // 把鼠标移向画布中部偏右，展示完整干净的暗色主题工作台收尾。
  await moveCursor(session, cursorState, 920, 290, 360);
  await recorder.snapshot();
  await sleep(1450);
}

/**
 * 自动化演示录制主入口。
 */
async function main() {
  /** 解析后的命令行选项。 */
  const options = parseCliArgs(process.argv.slice(2));
  /** 临时静态演示站点目录。 */
  const siteDir = join(options.outDir, 'site');
  /** 原始无损 PNG 帧目录。 */
  const rawFramesDir = join(options.outDir, 'raw-frames');
  /** 输出高清 MP4 母带路径。 */
  const outputMp4Path = join(options.outDir, OUTPUT_FILENAMES.mp4);
  /** 输出轻量 GIF 路径。 */
  const outputGifPath = join(options.outDir, OUTPUT_FILENAMES.gif);

  mkdirSync(options.outDir, { recursive: true });
  prepareDemoSite(siteDir, options.forceBuild);

  /** 临时静态服务器实例与监听端口。 */
  const { server, port } = await startStaticServer(siteDir);
  /** 演示站点根地址。 */
  const baseUrl = `http://127.0.0.1:${port}`;
  /** 启动的无头 Chrome 句柄。 */
  let chrome = null;
  /** CDP 会话实例。 */
  let session = null;
  /** 新建标签页目标 ID。 */
  let targetId = null;

  try {
    console.log('==> Starting headless Chrome (zero-dependency CDP)...');
    chrome = await startHeadlessChrome();

    /** 新建标签页返回的目标信息。 */
    const target = await fetch(`http://127.0.0.1:${chrome.port}/json/new?about:blank`, {
      method: 'PUT',
    }).then((response) => response.json());
    targetId = target.id;

    session = new CdpSession(target.webSocketDebuggerUrl);
    await session.ready();
    await session.send('Page.enable');
    await session.send('Runtime.enable');
    // 关键步骤：通过 CDP 锁死 1280x800 视口与 1x DPR，确保 MP4 与 GIF 尺寸精确一致。
    await session.send('Emulation.setDeviceMetricsOverride', {
      width: VIEWPORT_WIDTH,
      height: VIEWPORT_HEIGHT,
      deviceScaleFactor: 1,
      mobile: false,
    });

    /** 英文演示页完整 URL（显式固定英文与初始浅色主题）。 */
    const demoUrl = `${baseUrl}/options.html?locale=${DEMO_LOCALE}&theme=light`;
    console.log(`==> Loading ReqFreedom options page (${DEMO_LOCALE})...`);
    await session.send('Page.navigate', { url: demoUrl });

    // 等待核心规则列表渲染完成且网页字体加载就绪后再开始录制。
    await waitForSelectorBox(session, `#rule-${DEMO_RULE_IDS.corsHeaders}`);
    await evaluate(session, () => document.fonts.ready.then(() => true));
    await sleep(450);

    await injectDemoOverlay(session, options.showCaptions);

    /** 无损 PNG 帧录制器。 */
    const recorder = createScreencastRecorder(session, rawFramesDir);

    console.log('==> Recording English walkthrough...');
    await recorder.start();
    await runDemoChoreography(session, recorder);
    /** 录制完成的原始帧序列与总时长。 */
    const { frames, totalDurationMs } = await recorder.stop();

    console.log(
      `==> Recorded ${(totalDurationMs / 1000).toFixed(2)}s (${frames.length} raw frames).`,
    );

    /** 供 MP4 母带编码的固定帧率采样序列。 */
    const mp4SampledFrames = sampleTimeline(frames, totalDurationMs, options.mp4Fps);
    encodeMp4(mp4SampledFrames, options.mp4Fps, options.outDir, outputMp4Path);

    /** 供轻量 GIF 编码的固定帧率采样序列。 */
    const gifSampledFrames = sampleTimeline(frames, totalDurationMs, options.gifFps);
    encodeGif(gifSampledFrames, options.gifFps, options.gifWidth, options.outDir, outputGifPath);

    if (!options.keepFrames) {
      rmSync(rawFramesDir, { recursive: true, force: true });
      rmSync(join(options.outDir, 'mp4-frames'), { recursive: true, force: true });
      rmSync(join(options.outDir, 'gif-frames'), { recursive: true, force: true });
      rmSync(siteDir, { recursive: true, force: true });
    }

    /** 生成的 MP4 母带文件体积（字节）。 */
    const mp4Size = statSync(outputMp4Path).size;
    /** 生成的 GIF 文件体积（字节）。 */
    const gifSize = statSync(outputGifPath).size;

    console.log('\n✓ Demo assets generated:');
    console.log(`  MP4: ${outputMp4Path} (${formatFileSize(mp4Size)})`);
    console.log(`  GIF: ${outputGifPath} (${formatFileSize(gifSize)})`);
  } finally {
    if (session) {
      session.close();
    }
    if (chrome && targetId) {
      await fetch(`http://127.0.0.1:${chrome.port}/json/close/${targetId}`).catch(() => {});
    }
    if (chrome) {
      chrome.child.kill('SIGKILL');
      rmSync(chrome.profileDir, { recursive: true, force: true });
    }
    server.close();
  }
}

await main();
