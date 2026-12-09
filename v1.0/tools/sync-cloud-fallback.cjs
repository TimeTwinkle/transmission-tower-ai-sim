/* 把 shared/extract-vision-prompt.js 的 EXTRACT_SCHEMA 重新灌进云端 tower-extract/index.ts
 * 的内联 fallback（EVP.EXTRACT_SCHEMA 缺失时的兜底），保证双端物理同源不漂移。
 * 用法：node tools/sync-cloud-fallback.cjs
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const EVP = require(path.join(ROOT, 'shared', 'extract-vision-prompt.js'));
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
