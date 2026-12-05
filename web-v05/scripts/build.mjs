/* 构建包装器：把 TMP/TEMP 指向工作区 .tmp，绕开 Windows 下 esbuild
 * 删除 %TEMP% 临时可执行文件时的 Access is denied（已知竞态）。
 * Linux/CI 上 TMP 重定向无副作用。 */
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

const tmp = path.resolve('.tmp');
mkdirSync(tmp, { recursive: true });

const r = spawnSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build'], {
  stdio: 'inherit',
  env: { ...process.env, TMP: tmp, TEMP: tmp },
});
process.exit(r.status ?? 1);
