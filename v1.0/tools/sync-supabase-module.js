/* =====================================================================
 * tools/sync-supabase-module.js — 把集中模块内联同步进四页 HTML（幂等）
 * ---------------------------------------------------------------------
 * · 真源：single-source/supabase-adapter.js
 * · 四页 HTML 各自内联一份（资料站静态发布零外链，避免 CDN 对独立 .js 的 MIME 问题）
 * · Node 端 server/supabase-bridge.js 直接 require 同一份真源
 *   → 前端四页 / 独立模块 / Node 服务端 三端逻辑物理同源，杜绝分叉。
 * · 幂等：先删旧标记块再插，重复运行不会产生多份。
 * · 每次注入后用 vm.Script 全量编译校验四页所有内联脚本。
 * 用法：node tools/sync-supabase-module.js
 * ===================================================================== */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const SS = path.join(ROOT, 'single-source');
const SRC = path.join(SS, 'supabase-adapter.js');
const PAGES = ['index.html', 'design.html', 'generator.html', 'reader.html'];
const START = '<!-- TOWER-SUPABASE-ADAPTER:START -->';
const END = '<!-- TOWER-SUPABASE-ADAPTER:END -->';
const ANCHOR = '<script src="./flow.js"></script>';

function escRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

const code = fs.readFileSync(SRC, 'utf8');
new vm.Script(code, { filename: SRC });            /* 真源先自校验 */
const safe = code.replace(/<\/script/gi, '<\\/script');   /* 防止提前闭合 HTML 脚本 */
const block = START + '\n<script>\n' + safe + '\n</script>\n' + END + '\n';
const OLD = new RegExp('\\s*' + escRe(START) + '[\\s\\S]*?' + escRe(END) + '\\s*', 'g');

let failed = 0;
PAGES.forEach(function (f) {
  const p = path.join(SS, f);
  let s = fs.readFileSync(p, 'utf8');

  /* 幂等清理 */
  s = s.replace(OLD, '\n');

  if (s.indexOf(ANCHOR) === -1) throw new Error(f + ' 缺少注入锚点 ' + ANCHOR);
  if (s.indexOf(START) !== -1) throw new Error(f + ' 旧标记块未清理干净');
  s = s.replace(ANCHOR, block + ANCHOR);
  fs.writeFileSync(p, s, 'utf8');

  /* 全量内联脚本编译校验 */
  const re = /<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi;
  let m, i = 0, bad = 0;
  while ((m = re.exec(s))) {
    i++;
    if (/\bsrc\s*=/.test(m[0].slice(0, m[0].indexOf('>')))) continue;
    try { new vm.Script(m[1], { filename: f + '#script' + i }); }
    catch (e) { bad++; failed++; console.log('[FAIL] ' + f + ' script#' + i + ': ' + e.message); }
  }
  const hasModule = s.indexOf('TOWER-SUPABASE-ADAPTER:START') !== -1 && s.indexOf('window.TowerSupabase') === -1
    ? (s.indexOf('TowerSupabase = factory') !== -1 ? 'yes' : 'no') : 'yes';
  console.log('[OK] ' + f + ' · 内联脚本 ' + i + ' 个 · 编译失败 ' + bad + ' · 模块就位 ' + hasModule);
});

if (failed) { console.error('[ERROR] 存在编译失败，请检查'); process.exit(1); }
console.log('[DONE] 四页已同步 single-source/supabase-adapter.js (' + code.length + ' 字节)');
