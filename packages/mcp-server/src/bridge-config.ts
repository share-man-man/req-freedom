import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import {
  MCP_BRIDGE_DEFAULT_HOST,
  MCP_BRIDGE_DEFAULT_PORT,
  MCP_BRIDGE_MAX_PORT,
  MCP_BRIDGE_MIN_PORT,
} from '@req-freedom/shared';

/** 持久化在 `~/.req-freedom/bridge.json` 中的本机桥接凭据与端口配置。 */
export interface LocalBridgeConfig {
  /** 本机回环监听端口。 */
  port: number;
  /** 扩展与本地 MCP 进程共享的高熵配对 Token。 */
  token: string;
}

/** `loadOrCreateBridgeConfig` 的可选覆盖参数。 */
export interface LoadBridgeConfigOptions {
  /** 自定义配置文件路径（缺省为 `~/.req-freedom/bridge.json`）。 */
  configPath?: string;
  /** 命令行或环境变量显式指定的端口。 */
  portOverride?: number;
  /** 命令行或环境变量显式指定的 Token。 */
  tokenOverride?: string;
}

/**
 * 解析本机桥接配置文件路径。
 * @param customPath 可选的自定义路径
 * @returns 绝对配置文件路径
 */
function resolveBridgeConfigPath(customPath?: string): string {
  /** 优先使用的路径覆盖（参数 > 环境变量 > 默认家目录路径）。 */
  const explicitPath = customPath ?? process.env.REQ_FREEDOM_BRIDGE_CONFIG;
  if (explicitPath && explicitPath.trim()) {
    return path.resolve(explicitPath.trim());
  }
  return path.join(os.homedir(), '.req-freedom', 'bridge.json');
}

/**
 * 生成 32 字节（64 位十六进制）高熵配对 Token。
 * @returns 随机十六进制 Token
 */
function generateBridgeToken(): string {
  return randomBytes(32).toString('hex');
}

/**
 * 校验端口号是否处于允许的本地非特权端口区间。
 * @param value 待校验的端口值
 * @returns 合法端口返回数值，否则返回 `null`
 */
export function parseValidBridgePort(value: unknown): number | null {
  /** 转换为数字后的候选端口。 */
  const numeric = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (
    typeof numeric !== 'number' ||
    !Number.isInteger(numeric) ||
    numeric < MCP_BRIDGE_MIN_PORT ||
    numeric > MCP_BRIDGE_MAX_PORT
  ) {
    return null;
  }
  return numeric;
}

/**
 * 以 `0600` 权限将本机桥接配置原子化写入磁盘，防止同机其他系统用户读取配对 Token。
 * @param config 待保存的端口与 Token 配置
 * @param configPath 可选的配置文件路径
 * @returns 实际写入的绝对路径
 */
export async function saveBridgeConfig(
  config: LocalBridgeConfig,
  configPath?: string,
): Promise<string> {
  /** 目标配置文件绝对路径。 */
  const resolvedPath = resolveBridgeConfigPath(configPath);
  /** 配置文件所在目录。 */
  const directory = path.dirname(resolvedPath);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  /** 格式化后的 JSON 文本。 */
  const payload = `${JSON.stringify({ port: config.port, token: config.token }, null, 2)}\n`;
  await writeFile(resolvedPath, payload, { encoding: 'utf8', mode: 0o600 });
  try {
    // 关键步骤：确保已存在文件也收敛到仅当前用户可读写权限（Windows 下忽略不支持的 chmod）。
    await chmod(resolvedPath, 0o600);
  } catch {
    // 非 POSIX 文件系统忽略 chmod 失败
  }
  return resolvedPath;
}

/**
 * 读取本机桥接配置；若文件尚不存在或内容损坏则自动初始化并落盘。
 * @param options 可选路径、端口与 Token 覆盖参数
 * @returns 生效的端口、Token、配置文件路径及监听主机
 */
export async function loadOrCreateBridgeConfig(
  options: LoadBridgeConfigOptions = {},
): Promise<LocalBridgeConfig & { configPath: string; host: string; created: boolean }> {
  /** 目标配置文件绝对路径。 */
  const configPath = resolveBridgeConfigPath(options.configPath);
  /** 从环境变量读取的端口覆盖值。 */
  const envPort = parseValidBridgePort(process.env.REQ_FREEDOM_BRIDGE_PORT);
  /** 从环境变量读取的 Token 覆盖值。 */
  const envToken = process.env.REQ_FREEDOM_BRIDGE_TOKEN?.trim();

  /** 磁盘上已保存的配置（读取或解析失败时为 `null`）。 */
  let stored: Partial<LocalBridgeConfig> | null = null;
  try {
    /** 配置文件原始文本。 */
    const raw = await readFile(configPath, 'utf8');
    /** 解析后的 JSON 对象。 */
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      stored = parsed as Partial<LocalBridgeConfig>;
    }
  } catch {
    stored = null;
  }

  /** 磁盘中合法的端口号。 */
  const storedPort = parseValidBridgePort(stored?.port);
  /** 磁盘中合法的非空 Token。 */
  const storedToken =
    typeof stored?.token === 'string' && stored.token.trim().length >= 16
      ? stored.token.trim()
      : null;

  /** 是否需要落盘新初始化的配置文件。 */
  const needsPersist = storedPort === null || storedToken === null;
  /** 持久化配置基准值。 */
  const persistedConfig: LocalBridgeConfig = {
    port: storedPort ?? MCP_BRIDGE_DEFAULT_PORT,
    token: storedToken ?? generateBridgeToken(),
  };

  if (needsPersist && !options.tokenOverride && !envToken) {
    await saveBridgeConfig(persistedConfig, configPath);
  }

  /** 最终生效端口号（显式参数 > 环境变量 > 磁盘配置 > 默认值）。 */
  const finalPort =
    parseValidBridgePort(options.portOverride) ?? envPort ?? persistedConfig.port;
  /** 最终生效配对 Token（显式参数 > 环境变量 > 磁盘配置）。 */
  const finalToken = options.tokenOverride?.trim() || envToken || persistedConfig.token;

  return {
    host: MCP_BRIDGE_DEFAULT_HOST,
    port: finalPort,
    token: finalToken,
    configPath,
    created: needsPersist,
  };
}
