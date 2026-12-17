import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  MCP_BRIDGE_DEFAULT_HOST,
  MCP_BRIDGE_DEFAULT_PORT,
  MCP_HTTP_ENDPOINT_PATH,
} from '@req-freedom/shared';
import { AutoBridgeClient, probeLocalBroker } from './bridge-client';
import {
  loadOrCreateBridgeConfig,
  parseValidBridgePort,
  saveBridgeConfig,
} from './bridge-config';
import { startStreamableHttpMcpServer } from './http-transport';
import {
  MCP_SERVER_VERSION,
  createReqFreedomMcpServer,
} from './mcp-tools';

/** Streamable HTTP 模式默认端口（避开默认 WS Bridge 端口 4319）。 */
const DEFAULT_HTTP_MCP_PORT = 4320;

/** 解析后的命令行参数结构。 */
interface ParsedCliArgs {
  /** 可选子命令（`pair` / `token` / `status`）。 */
  command?: string;
  /** 子命令位置参数。 */
  positionals: string[];
  /** 是否以 Streamable HTTP 模式运行。 */
  httpMode: boolean;
  /** 可选 HTTP 模式监听端口。 */
  httpPort?: number;
  /** 可选 WS Bridge 端口覆盖。 */
  bridgePort?: number;
  /** 可选 Token 覆盖。 */
  token?: string;
  /** 可选配置文件路径覆盖。 */
  configPath?: string;
  /** 是否要求 HTTP 端点校验 Bearer Token。 */
  httpAuth: boolean;
  /** 是否打印帮助信息。 */
  help: boolean;
  /** 是否打印版本号。 */
  version: boolean;
}

/**
 * 解析命令行参数（不依赖额外 CLI 框架，保持单文件 bundle 极简）。
 * @param argv 去掉 `node` 与脚本路径后的参数数组
 * @returns 解析后的参数对象
 */
function parseCliArgs(argv: readonly string[]): ParsedCliArgs {
  /** 解析结果累加器。 */
  const parsed: ParsedCliArgs = {
    positionals: [],
    httpMode: false,
    httpAuth: false,
    help: false,
    version: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    /** 当前参数。 */
    const arg = argv[index];
    if (!arg) {
      continue;
    }
    if (arg === '--help' || arg === '-h') {
      parsed.help = true;
    } else if (arg === '--version' || arg === '-v') {
      parsed.version = true;
    } else if (arg === '--http') {
      parsed.httpMode = true;
    } else if (arg === '--http-auth') {
      parsed.httpAuth = true;
    } else if (arg === '--http-port' && argv[index + 1]) {
      parsed.httpPort = parseValidBridgePort(argv[index + 1]) ?? undefined;
      index += 1;
    } else if (arg === '--port' && argv[index + 1]) {
      parsed.bridgePort = parseValidBridgePort(argv[index + 1]) ?? undefined;
      index += 1;
    } else if (arg === '--token' && argv[index + 1]) {
      parsed.token = argv[index + 1];
      index += 1;
    } else if (arg === '--config' && argv[index + 1]) {
      parsed.configPath = argv[index + 1];
      index += 1;
    } else if (!arg.startsWith('-')) {
      if (!parsed.command) {
        parsed.command = arg;
      } else {
        parsed.positionals.push(arg);
      }
    }
  }

  return parsed;
}

/**
 * 输出 CLI 帮助信息到 stderr。
 */
function printHelp(): void {
  process.stderr.write(
    [
      `ReqFreedom MCP Server v${MCP_SERVER_VERSION}`,
      '',
      'Usage:',
      '  req-freedom-mcp                         Start stdio MCP server (auto Leader/Proxy broker)',
      '  req-freedom-mcp --http [--http-port N]  Start local Streamable HTTP MCP server',
      '  req-freedom-mcp pair <token> [--port N] Save pairing token to ~/.req-freedom/bridge.json',
      '  req-freedom-mcp token                   Print (or initialize) local pairing token',
      '  req-freedom-mcp status                  Check local broker & Chrome extension connection',
      '',
      'Options:',
      `  --port <port>       Override local WS bridge port (default: ${MCP_BRIDGE_DEFAULT_PORT})`,
      '  --token <token>     Override pairing token for this session',
      '  --config <path>     Override bridge config file path',
      `  --http-port <port>  Port for Streamable HTTP MCP mode (default: ${DEFAULT_HTTP_MCP_PORT})`,
      '  --http-auth         Require Authorization: Bearer <token> on Streamable HTTP endpoint',
      '  -v, --version       Print version',
      '  -h, --help          Show help',
      '',
    ].join('\n'),
  );
}

/**
 * CLI 主入口。
 * @returns 异步执行完成的 Promise
 */
async function main(): Promise<void> {
  /** 解析后的命令行参数。 */
  const args = parseCliArgs(process.argv.slice(2));

  if (args.help) {
    printHelp();
    return;
  }
  if (args.version) {
    process.stdout.write(`${MCP_SERVER_VERSION}\n`);
    return;
  }

  if (args.command === 'pair') {
    /** 用户传入的配对 Token。 */
    const nextToken = args.positionals[0]?.trim();
    if (!nextToken || nextToken.length < 16) {
      process.stderr.write('Error: pairing token must be at least 16 characters.\n');
      process.exitCode = 1;
      return;
    }
    /** 现有本机配置（用于保留端口号）。 */
    const existing = await loadOrCreateBridgeConfig({ configPath: args.configPath });
    /** 写入后的最终端口。 */
    const port = args.bridgePort ?? existing.port;
    /** 实际保存的配置文件路径。 */
    const savedPath = await saveBridgeConfig({ port, token: nextToken }, args.configPath);
    process.stdout.write(
      `Saved ReqFreedom MCP pairing token to ${savedPath} (port: ${port}, mode: 0600).\n`,
    );
    return;
  }

  if (args.command === 'token') {
    /** 读取或新生成的本机配置。 */
    const config = await loadOrCreateBridgeConfig({
      configPath: args.configPath,
      portOverride: args.bridgePort,
      tokenOverride: args.token,
    });
    process.stdout.write(`${config.token}\n`);
    return;
  }

  if (args.command === 'status') {
    /** 读取本机桥接配置。 */
    const config = await loadOrCreateBridgeConfig({
      configPath: args.configPath,
      portOverride: args.bridgePort,
      tokenOverride: args.token,
    });
    /** 探测当前端口是否已有运行中的 Broker。 */
    const health = await probeLocalBroker(config.host, config.port, config.token);
    process.stdout.write(
      `${JSON.stringify(
        {
          configPath: config.configPath,
          host: config.host,
          port: config.port,
          brokerRunning: health !== null,
          bridgeConnected: health?.bridgeConnected ?? false,
          extension: health?.extension ?? null,
        },
        null,
        2,
      )}\n`,
    );
    return;
  }

  /** 启动期加载的本机桥接配置（首次运行自动初始化 ~/.req-freedom/bridge.json）。 */
  const config = await loadOrCreateBridgeConfig({
    configPath: args.configPath,
    portOverride: args.bridgePort,
    tokenOverride: args.token,
  });

  /** 多 AI 客户端自适应 Leader/Proxy 桥接客户端。 */
  const bridge = new AutoBridgeClient({
    host: config.host,
    port: config.port,
    getToken: () => config.token,
    configPath: config.configPath,
    serverVersion: MCP_SERVER_VERSION,
  });
  await bridge.start();

  if (args.httpMode) {
    /** Streamable HTTP 模式监听端口。 */
    const httpPort = args.httpPort ?? DEFAULT_HTTP_MCP_PORT;
    /** 启动后的 HTTP MCP 服务句柄。 */
    const httpServer = await startStreamableHttpMcpServer({
      port: httpPort,
      bridge,
      ...(args.httpAuth ? { getToken: () => config.token } : {}),
    });
    process.stderr.write(
      `ReqFreedom MCP (Streamable HTTP) listening on http://${MCP_BRIDGE_DEFAULT_HOST}:${httpServer.port}${MCP_HTTP_ENDPOINT_PATH} (bridge ${bridge.getRole()} on port ${bridge.getPort()})\n`,
    );
    /** 优雅停机处理器。 */
    const shutdown = async (): Promise<void> => {
      await httpServer.close().catch(() => undefined);
      await bridge.close().catch(() => undefined);
      process.exit(0);
    };
    process.once('SIGINT', () => void shutdown());
    process.once('SIGTERM', () => void shutdown());
    return;
  }

  /** 标准 stdio MCP Server 与传输层。 */
  const mcpServer = createReqFreedomMcpServer(bridge);
  /** stdio 传输实例。 */
  const transport = new StdioServerTransport();
  await mcpServer.connect(transport);

  /** 优雅停机处理器（释放本地监听端口，便于其它 Proxy 客户端接管）。 */
  const shutdown = async (): Promise<void> => {
    await mcpServer.close().catch(() => undefined);
    await bridge.close().catch(() => undefined);
    process.exit(0);
  };
  process.once('SIGINT', () => void shutdown());
  process.once('SIGTERM', () => void shutdown());
  process.stdin.once('end', () => void shutdown());
}

void main().catch((error) => {
  process.stderr.write(
    `ReqFreedom MCP Server fatal error: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exit(1);
});
