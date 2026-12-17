/* tools/audit-consolidation.cjs — 集中度体检（2026-12-10）
 *
 * 目的：把"代码又散开了"变成一条可复跑的命令，而不是靠人记。
 * 检查项：
 *   ① 唯一主树：项目根只允许出现白名单目录，其他装着代码的目录一律报错
 *   ② 内核同源：supabase/functions/tower-solve/core.mjs 必须由 server/kernel/engine.js 生成（头部 sha 一致）
 *   ③ 双端同源：shared/*.js 与 supabase 内物理副本逐字节一致
 *   ④ 无幽灵引用：运行代码不得引用已归档的副本目录（v1.0 / release / site-v2 / back-up / review / pages）
 *   ⑤ 重复度：同名同内容的多份副本统计（只报告，不阻断）
 *
 * 用法：node tools/audit-consolidation.cjs
 * 退出码：0 全通过；1 有阻断项
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const sha16 = (p) => sha(p).slice(0, 16);

const ALLOWED_TOP = new Set([
  'server', 'shared', 'supabase', 'tools', 'web-v05', 'tower_versions', 'vv-report',
  '_archive', 'node_modules', '.git', '.tmp', '.trae', '.workbuddy', '.claude', '.github',
]);
const CODE_EXT = new Set(['.js', '.cjs', '.mjs', '.ts', '.tsx', '.jsx', '.html', '.py', '.ps1']);
/* 已归档的副本目录（根级）。注意：pages/ 不作为死目录——single-source/pages 与
 * web-v05/src/pages 都是现行合法子目录，根级 pages/ 的重复由 [5] 重复度统计兜底。 */
const DEAD_DIRS = ['v1.0', 'release', 'site-v2', 'back-up', 'review'];

let blocked = 0;
const ok = (m) => console.log('PASS ' + m);
const bad = (m) => { blocked++; console.log('FAIL ' + m); };
const info = (m) => console.log('     ' + m);

/* ① 唯一主树 */
console.log('\n[1] 唯一主树');
for (const e of fs.readdirSync(ROOT, { withFileTypes: true })) {
  if (!e.isDirectory()) continue;
  if (ALLOWED_TOP.has(e.name)) continue;
  // 允许非代码目录（例如素材），但出现源码就报错
  let hasCode = false;
  (function walk(d) {
    let list = [];
    try { list = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const x of list) {
      if (hasCode) return;
      const p = path.join(d, x.name);
      if (x.isDirectory()) { if (x.name !== 'node_modules') walk(p); }
      else if (CODE_EXT.has(path.extname(x.name))) hasCode = true;
    }
  })(path.join(ROOT, e.name));
  if (hasCode) bad('根目录出现第 8 个代码目录：' + e.name + '（应并入主树或移入 _archive/）');
  else info('非代码目录，忽略：' + e.name);
}
if (!blocked) ok('根目录只有白名单目录');

/* ② 内核同源 */
console.log('\n[2] 内核同源（engine.js → core.mjs）');
const ENGINE = path.join(ROOT, 'server', 'kernel', 'engine.js');
const CORE = path.join(ROOT, 'supabase', 'functions', 'tower-solve', 'core.mjs');
const coreHead = fs.readFileSync(CORE, 'utf8').slice(0, 400);
const m = coreHead.match(/sha256:([0-9a-f]{16})/);
const engineSha = sha16(ENGINE);
if (!m) bad('core.mjs 头部没有源 sha 标记');
else if (m[1] !== engineSha) bad('core.mjs 落后于 engine.js（' + m[1] + ' ≠ ' + engineSha + '）→ node tools/build-supabase-core.js');
else ok('core.mjs 由当前 engine.js 生成（' + engineSha + '）');

/* ③ 双端同源 */
console.log('\n[3] 双端同源（shared ↔ supabase）');
const PAIRS = [
  ['shared/apply-patch.js', 'supabase/functions/tower-commit/apply-patch.js'],
  ['shared/gltf-export.js', 'supabase/functions/tower-commit/gltf-export.js'],
  ['shared/extract-vision-prompt.js', 'supabase/functions/tower-extract/extract-vision-prompt.js'],
];
for (const [a, b] of PAIRS) {
  const pa = path.join(ROOT, a), pb = path.join(ROOT, b);
  if (!fs.existsSync(pa) || !fs.existsSync(pb)) { bad('缺文件：' + (!fs.existsSync(pa) ? a : b)); continue; }
  if (sha(pa) !== sha(pb)) bad(a + ' 与云端副本不一致 → node tools/sync-cloud-fallback.cjs');
  else ok(path.basename(a) + ' 双端逐字一致');
}

/* ④ 幽灵引用 */
console.log('\n[4] 运行代码不得引用已归档副本');
const SCAN_DIRS = ['server', 'shared', 'tools', 'web-v05/src', 'supabase/functions'];
const SKIP_FILE = new Set(['audit-consolidation.cjs', 'apply_consolidation_20261129.js']);
/* 只认"真的会去读这个目录"的写法：path.join(...,'xxx') / require() / import / src= / href=
 * 注释里写"来自 site-v2/generator.html"属于历史出处说明，不算幽灵引用（记为 note）。 */
const HARD = DEAD_DIRS.map((d) => new RegExp(
  '(path\\.join\\([^)]*[\'"`]' + d.replace('-', '\\-') + '[\'"`]|require\\([^)]*[\'"`][^\'"`]*' + d.replace('-', '\\-') + '/|from\\s+[\'"`][^\'"`]*' + d.replace('-', '\\-') + '/|(src|href)=[\'"`][^\'"`]*' + d.replace('-', '\\-') + '/)'
));
let ghost = 0, notes = 0;
for (const dir of SCAN_DIRS) {
  const base = path.join(ROOT, dir);
  if (!fs.existsSync(base)) continue;
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (!['node_modules', 'dist'].includes(e.name)) walk(p); continue; }
      if (!CODE_EXT.has(path.extname(e.name)) || SKIP_FILE.has(e.name)) continue;
      let s = '';
      try { s = fs.readFileSync(p, 'utf8'); } catch { continue; }
      const lines = s.split('\n');
      let hitHard = false;
      lines.forEach((l) => {
        if (HARD.some((re) => re.test(l))) {
          hitHard = true;
          ghost++;
          console.log('     FAIL ' + path.relative(ROOT, p) + ' → ' + l.trim().slice(0, 120));
        }
      });
      if (!hitHard && DEAD_DIRS.some((dd) => new RegExp('(^|[\\s\'"(/])' + dd.replace('-', '\\-') + '/').test(s))) notes++;
    }
  })(base);
}
if (ghost) bad(ghost + ' 处真实路径引用已归档目录');
else ok('无幽灵路径引用' + (notes ? '（' + notes + ' 个文件只在注释里提到旧目录名，属出处说明）' : ''));

/* ⑥ 云端函数完整性（部署单元 = supabase/functions/<name>/ 整目录） */
console.log('\n[6] 云端函数完整性（supabase/functions/<name>/index.ts）');
const CLOUD_FUNCTIONS = [
  'tower-solve', 'tower-extract', 'tower-commit', 'tower-intake', 'tower-read',
  'tower-read-images', 'tower-induce', 'tower-match', 'tower-verify', 'tower-understand', 'llm-gateway',
];
let missingFn = 0;
for (const fn of CLOUD_FUNCTIONS) {
  const entry = path.join(ROOT, 'supabase', 'functions', fn, 'index.ts');
  if (!fs.existsSync(entry) || fs.statSync(entry).size < 50) { bad('缺云端函数入口：supabase/functions/' + fn + '/index.ts'); missingFn++; }
}
if (!missingFn) ok('云端函数入口齐全（' + CLOUD_FUNCTIONS.length + ' 个，含 tower-understand）');

/* ⑤ 重复度（只报告） */
console.log('\n[5] 重复实现统计（仅报告）');
const hashes = new Map();
(function walk(d, depth) {
  if (depth > 6) return;
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) {
      if (['node_modules', '.git', '.tmp', '_archive', 'dist', 'tower_versions'].includes(e.name)) continue;
      walk(p, depth + 1);
    } else if (CODE_EXT.has(path.extname(e.name))) {
      const h = sha(p);
      if (!hashes.has(h)) hashes.set(h, []);
      hashes.get(h).push(path.relative(ROOT, p));
    }
  }
})(ROOT, 0);
const dups = [...hashes.values()].filter((v) => v.length > 1).sort((a, b) => b.length - a.length);
console.log('     源文件 ' + [...hashes.values()].reduce((s, v) => s + v.length, 0) + ' 个，完全重复的组 ' + dups.length);
dups.slice(0, 8).forEach((v) => console.log('     ' + v.length + ' 份：' + v.join(' | ')));

console.log('\n' + (blocked ? '结果：' + blocked + ' 项阻断' : '结果：全部通过'));
process.exit(blocked ? 1 : 0);