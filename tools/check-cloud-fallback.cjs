/* 校验云端 tower-extract 与 shared/extract-vision-prompt.js 双端同源：
 *   ① 物理副本 extract-vision-prompt.js 与 shared 字节级一致
 *   ② index.ts 内联 fallback 的 EXTRACT_SCHEMA 与 shared 逐字一致
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..');
const SHARED = path.join(ROOT, 'shared', 'extract-vision-prompt.js');
const COPY = path.join(ROOT, 'supabase', 'functions', 'tower-extract', 'extract-vision-prompt.js');
const EVP = require(SHARED);

const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
if (!fs.existsSync(COPY)) { console.error('FAIL: 云端缺少 extract-vision-prompt.js 物理副本'); process.exit(1); }
if (sha(SHARED) !== sha(COPY)) {
  console.error('FAIL: 物理副本与 shared 不一致（' + fs.statSync(COPY).size + 'B vs ' + fs.statSync(SHARED).size + 'B）→ 跑 node tools/sync-cloud-fallback.cjs');
  process.exit(1);
}
console.log('PASS: 提示词物理副本 === shared (' + fs.statSync(COPY).size + 'B)');

const s = fs.readFileSync(path.join(ROOT, 'supabase', 'functions', 'tower-extract', 'index.ts'), 'utf8');
const BT = String.fromCharCode(96); // backtick（避免脚本内转义问题）
const anchor = 'EVP ? EVP.EXTRACT_SCHEMA : ';
const a = s.indexOf(anchor);
if (a < 0) { console.error('FAIL: anchor not found'); process.exit(1); }
const open = s.indexOf(BT, a);
const close = s.indexOf(BT + ';', open);
const fb = s.slice(open + 1, close);
if (fb === EVP.EXTRACT_SCHEMA) {
  console.log('PASS: fallback === shared EXTRACT_SCHEMA (' + fb.length + ' chars)');
} else {
  let k = 0;
  while (k < Math.min(fb.length, EVP.EXTRACT_SCHEMA.length) && fb[k] === EVP.EXTRACT_SCHEMA[k]) k++;
  console.log('FAIL: lens', fb.length, EVP.EXTRACT_SCHEMA.length, 'diff at', k);
  console.log('fb: ' + JSON.stringify(fb.slice(Math.max(0, k - 30), k + 40)));
  console.log('sc: ' + JSON.stringify(EVP.EXTRACT_SCHEMA.slice(Math.max(0, k - 30), k + 40)));
  process.exit(1);
}
