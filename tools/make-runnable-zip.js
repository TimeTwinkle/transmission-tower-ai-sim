/* tools/make-runnable-zip.js — 打包"评委解压即可运行"的一键包。
 *
 * 输出：dist/transmission-tower-runnable.zip
 * 内容：server/ + single-source/ + package.json + README.md
 *       评委解压后执行 `node server/index.js` 即可起服务。
 *       （2026-12-10 集中：静态前端从旧副本 site-v2/ 改为唯一发布的 single-source/）
 *
 * 用法：node tools/make-runnable-zip.js
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const { buildZip } = require(path.join(ROOT, 'server', 'export', 'zip.js'));

const INCLUDE_DIRS = ['server', 'single-source'];
const INCLUDE_FILES = ['package.json', 'README.md'];
const EXCLUDE_FILES = new Set(['node_modules', '.DS_Store', 'Thumbs.db']);
const EXCLUDE_EXT = new Set(['.git']);

function walk(dir, prefix, out) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const e of entries) {
    const full = path.join(dir, e.name);
    const rel = prefix ? path.join(prefix, e.name) : e.name;
    if (EXCLUDE_FILES.has(e.name)) continue;
    const ext = path.extname(e.name);
    if (EXCLUDE_EXT.has(ext)) continue;
    if (e.isDirectory()) {
      walk(full, rel, out);
    } else if (e.isFile()) {
      out.push({ name: rel.replace(/\\/g, '/'), data: fs.readFileSync(full) });
    }
  }
}

const entries = [];
for (const d of INCLUDE_DIRS) {
  const full = path.join(ROOT, d);
  if (fs.existsSync(full)) walk(full, d, entries);
}
for (const f of INCLUDE_FILES) {
  const full = path.join(ROOT, f);
  if (fs.existsSync(full)) entries.push({ name: f, data: fs.readFileSync(full) });
}

const distDir = path.join(ROOT, 'dist');
fs.mkdirSync(distDir, { recursive: true });
const outPath = path.join(distDir, 'transmission-tower-runnable.zip');
const zip = buildZip(entries, new Date());
fs.writeFileSync(outPath, zip);

const totalKB = (zip.length / 1024).toFixed(1);
console.log(`[OK] 一键可运行包已生成：${outPath}`);
console.log(`     条目数：${entries.length}，大小：${totalKB} KB`);
console.log('     评委解压后执行：node server/index.js（默认 http://127.0.0.1:8000）');
