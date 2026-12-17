import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/** 当前测试文件所在目录。 */
const currentDir = path.dirname(fileURLToPath(import.meta.url));
/** Monorepo 根目录。 */
const repoRoot = path.resolve(currentDir, '..', '..', '..');
/** 跨三端 Agent 插件目录。 */
const pluginDir = path.join(repoRoot, 'plugins', 'req-freedom');

/** Antigravity `plugin.json` 官方允许的顶层字段白名单。 */
const ALLOWED_AGY_PLUGIN_FIELDS = new Set([
  'name',
  'displayName',
  'version',
  'description',
  'logo',
  'suggestedPrompts',
  'author',
  'homepage',
  'repository',
  'disabled',
]);

/**
 * 读取并解析 JSON 文件。
 * @param filePath JSON 文件绝对路径
 * @returns 解析后的对象
 */
async function readJsonFile<T>(filePath: string): Promise<T> {
  return JSON.parse(await readFile(filePath, 'utf8')) as T;
}

describe('Cross-agent plugin bundle consistency', () => {
  it('keeps Antigravity, Claude Code, and Codex manifests aligned', async () => {
    /** Antigravity 清单。 */
    const agyManifest = await readJsonFile<Record<string, unknown>>(
      path.join(pluginDir, 'plugin.json'),
    );
    /** Claude Code 清单。 */
    const claudeManifest = await readJsonFile<Record<string, unknown>>(
      path.join(pluginDir, '.claude-plugin', 'plugin.json'),
    );
    /** Codex 清单。 */
    const codexManifest = await readJsonFile<Record<string, unknown>>(
      path.join(pluginDir, '.codex-plugin', 'plugin.json'),
    );

    // 1. Antigravity plugin.json 不得出现未知顶层字段
    for (const key of Object.keys(agyManifest)) {
      expect(ALLOWED_AGY_PLUGIN_FIELDS.has(key)).toBe(true);
    }

    // 2. 三份清单名称、版本、描述完全同步
    expect(agyManifest.name).toBe('req-freedom');
    expect(claudeManifest.name).toBe(agyManifest.name);
    expect(codexManifest.name).toBe(agyManifest.name);
    expect(claudeManifest.version).toBe(agyManifest.version);
    expect(codexManifest.version).toBe(agyManifest.version);
    expect(claudeManifest.description).toBe(agyManifest.description);
    expect(codexManifest.description).toBe(agyManifest.description);

    // 3. 必需静态资产存在
    expect(existsSync(path.join(pluginDir, 'assets', 'logo.svg'))).toBe(true);
    expect(existsSync(path.join(pluginDir, 'skills', 'req-freedom', 'SKILL.md'))).toBe(true);
  });

  it('provides valid MCP configs and valid repository marketplace indexes', async () => {
    /** Antigravity MCP 配置。 */
    const agyMcp = await readJsonFile<{ mcpServers: Record<string, { command: string }> }>(
      path.join(pluginDir, 'mcp_config.json'),
    );
    /** Claude Code & Codex 共享 MCP 配置。 */
    const sharedMcp = await readJsonFile<{ mcpServers: Record<string, { command: string }> }>(
      path.join(pluginDir, '.mcp.json'),
    );
    expect(agyMcp.mcpServers['req-freedom']?.command).toBe('node');
    expect(sharedMcp.mcpServers['req-freedom']?.command).toBe('node');

    /** Claude 仓库级市场索引。 */
    const claudeMarket = await readJsonFile<{ plugins: Array<{ name: string; source: string }> }>(
      path.join(repoRoot, '.claude-plugin', 'marketplace.json'),
    );
    /** Codex 仓库级市场索引。 */
    const codexMarket = await readJsonFile<{
      plugins: Array<{ name: string; source: { path: string } }>;
    }>(path.join(repoRoot, '.agents', 'plugins', 'marketplace.json'));

    /** Claude 市场中的 req-freedom 条目。 */
    const claudeEntry = claudeMarket.plugins.find((item) => item.name === 'req-freedom');
    /** Codex 市场中的 req-freedom 条目。 */
    const codexEntry = codexMarket.plugins.find((item) => item.name === 'req-freedom');
    expect(claudeEntry).toBeDefined();
    expect(codexEntry).toBeDefined();
    expect(existsSync(path.resolve(repoRoot, claudeEntry!.source))).toBe(true);
    expect(existsSync(path.resolve(repoRoot, codexEntry!.source.path))).toBe(true);
  });
});
