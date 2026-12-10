/* 把 shared/extract-vision-prompt.js 物理同步到云端 tower-extract/：
 *   ① 整文件字节级复制（云端 index.ts 是 `import './extract-vision-prompt.js'`，
 *      真正生效的是这份物理副本；只同步内联 fallback 会留下"云端跑旧提示词"的暗坑）
 *   ② 再把 EXTRACT_SCHEMA 灌进 index.ts 的内联 fallback（EVP 缺失时兜底）
 * 用法：node tools/sync-cloud-fallback.cjs
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..');
const SHARED = path.join(ROOT, 'shared', 'extract-vision-prompt.js');
const CLOUD_COPY = path.join(ROOT, 'supabase', 'functions', 'tower-extract', 'extract-vision-prompt.js');
const EVP = require(SHARED);

/* ① 整文件物理同步 */
fs.copyFileSync(SHARED, CLOUD_COPY);
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const fileOk = sha(SHARED) === sha(CLOUD_COPY);
console.log((fileOk ? 'PASS' : 'FAIL') + ': 提示词文件物理同源 (' + fs.statSync(SHARED).size + 'B)');
if (!fileOk) process.exit(1);

const f = path.join(ROOT, 'supabase', 'functions', 'tower-extract', 'index.ts');
const s = fs.readFileSync(f, 'utf8');
const BT = String.fromCharCode(96);
const anchor = 'EVP ? EVP.EXTRACT_SCHEMA : ';
const a = s.indexOf(anchor);
if (a < 0) { console.error('FAIL: anchor not found'); process.exit(1); }
const open = s.indexOf(BT, a + anchor.length);
const close = s.indexOf(BT + ';', open);
if (open < 0 || close < 0) { console.error('FAIL: fallback template bounds not found'); process.exit(1); }
const newS = s.slice(0, open + 1) + EVP.EXTRACT_SCHEMA + s.slice(close);
fs.writeFileSync(f, newS);
/* 回读验证 */
const s2 = fs.readFileSync(f, 'utf8');
const a2 = s2.indexOf(anchor);
const open2 = s2.indexOf(BT, a2 + anchor.length);
const close2 = s2.indexOf(BT + ';', open2);
console.log((s2.slice(open2 + 1, close2) === EVP.EXTRACT_SCHEMA)
  ? 'PASS: fallback 已同步 (' + EVP.EXTRACT_SCHEMA.length + ' chars)'
  : 'FAIL: fallback 同步后校验不一致');
