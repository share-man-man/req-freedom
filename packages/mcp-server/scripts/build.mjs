import { chmod, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

/** 当前构建脚本所在目录。 */
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
/** `packages/mcp-server` 包根目录。 */
const packageDir = path.resolve(scriptDir, '..');
/** Monorepo 根目录。 */
const repoRoot = path.resolve(packageDir, '..', '..');
/** 单文件零依赖 MCP 产物输出路径（直接内置到跨三端插件目录）。 */
const outputFile = path.join(repoRoot, 'plugins', 'req-freedom', 'server', 'req-freedom-mcp.mjs');
/** MCP Server 入口源文件。 */
const entryFile = path.join(packageDir, 'src', 'index.ts');

// 确保输出目录存在
await mkdir(path.dirname(outputFile), { recursive: true });

// 关键步骤：打包为单文件自包含 ESM，并注入 createRequire 垫片以兼容 CJS 子依赖（如 ws/express）。
await build({
  entryPoints: [entryFile],
  outfile: outputFile,
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  minify: true,
  legalComments: 'none',
  banner: {
    js: [
      '#!/usr/bin/env node',
      "import { createRequire as __rfCreateRequire } from 'node:module';",
      'const require = __rfCreateRequire(import.meta.url);',
    ].join('\n'),
  },
});

// 赋予 Unix 可执行权限，便于插件或脚本直接执行
await chmod(outputFile, 0o755);
console.log(`Built ReqFreedom MCP single-file bundle: ${path.relative(repoRoot, outputFile)}`);
