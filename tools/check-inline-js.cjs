/* 提取指定 HTML 里所有 <script>（非 src）内联脚本，逐个 node --check 等价语法校验 */
'use strict';
const fs = require('fs');
const { spawnSync } = require('child_process');
const file = process.argv[2];
if (!file) { console.error('usage: node check-inline-js.cjs <html>'); process.exit(1); }
const html = fs.readFileSync(file, 'utf8');
const re = /<script\b(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g;
let m, i = 0, fail = 0;
while ((m = re.exec(html)) !== null) {
  i++;
  const code = m[1];
  if (!code.trim()) continue;
  const tmp = require('os').tmpdir() + '/inline-js-' + process.pid + '-' + i + '.js';
  fs.writeFileSync(tmp, code);
  const r = spawnSync(process.execPath, ['--check', tmp], { encoding: 'utf8' });
  if (r.status !== 0) {
    fail++;
    console.error('=== block #' + i + ' (offset ' + m.index + ') SYNTAX FAIL ===');
    console.error(r.stderr);
  }
}
console.log(i + ' inline blocks checked, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
