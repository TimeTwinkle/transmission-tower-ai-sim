/* 校验云端 index.ts 的 fallback 与 shared/extract-vision-prompt.js 的 EXTRACT_SCHEMA 逐字一致 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const EVP = require(path.join(ROOT, 'shared', 'extract-vision-prompt.js'));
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
