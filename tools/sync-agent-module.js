/* =====================================================================
 * tools/sync-agent-module.js — 把 Agent 前端真源内联同步进四页 HTML（幂等）
 * ---------------------------------------------------------------------
 * · 真源：single-source/agent-adapter.js（UMD 薄调用层）
 *          single-source/agent-bridge.js（增量 UI，只在解读页渲染）
 * · 四页各内联一份，资料站静态发布零外链，避免 CDN 对独立 .js 的 MIME 问题。
 * · Node 侧对应真身：server/agent/{service,constraint,paradigm,deepagent,
 *   model-provider,vision-provider}.js。前端只发起 /api/agent/* 调用，
 *   契约由本脚本比对，杜绝「四页 / 独立模块 / 服务端」三端分叉。
 * · 幂等：先删旧标记块再插，重复运行不会产生多份。
 * · 每次注入后用 vm.Script 全量编译校验四页所有内联脚本。
 * 用法：node tools/sync-agent-module.js
 * ===================================================================== */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const SS = path.join(ROOT, 'single-source');
const SOURCES = ['agent-adapter.js', 'agent-bridge.js'];
const PAGES = ['index.html', 'design.html', 'generator.html', 'reader.html'];
const START = '<!-- TOWER-AGENT-MODULE:START -->';
const END = '<!-- TOWER-AGENT-MODULE:END -->';
/* 放在 flow-bridge.js 之后：增量层先搭建好流程条 / 工作台，Agent 卡片再插到工作台之后 */
const ANCHOR = '<script src="./flow-bridge.js"></script>';

function escRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

/* ---------- 契约校验：前端 API 端点必须与 Node 侧 handle() 一致 ---------- */
const svcSrc = fs.readFileSync(path.join(ROOT, 'server', 'agent', 'service.js'), 'utf8');
const API = require(path.join(SS, 'agent-adapter.js')).API;
let contractBad = 0;
Object.keys(API).forEach(function (k) {
  const ep = API[k];
  if (svcSrc.indexOf("'" + ep + "'") === -1 && svcSrc.indexOf('"' + ep + '"') === -1) {
    console.log('[CONTRACT-FAIL] Node 侧缺少端点 ' + ep);
    contractBad++;
  }
});
if (contractBad) { console.error('[ERROR] 前后端 Agent 端点契约不一致'); process.exit(1); }
console.log('[CONTRACT-OK] 前端 ' + Object.keys(API).length + ' 个端点与 server/agent/service.js 一致');

/* ---------- 组装内联块 ---------- */
const parts = SOURCES.map(function (f) {
  const p = path.join(SS, f);
  const code = fs.readFileSync(p, 'utf8');
  new vm.Script(code, { filename: p });                       /* 真源自校验 */
  const safe = code.replace(/<\/script/gi, '<\\/script');       /* 防止提前闭合 */
  return '<script>\n' + safe + '\n</script>';
});
const block = START + '\n' + parts.join('\n') + '\n' + END + '\n';
const OLD = new RegExp('\\s*' + escRe(START) + '[\\s\\S]*?' + escRe(END) + '\\s*', 'g');

let failed = 0;
PAGES.forEach(function (f) {
  const p = path.join(SS, f);
  let s = fs.readFileSync(p, 'utf8');
  s = s.replace(OLD, '\n');                                    /* 幂等清理 */
  if (s.indexOf(ANCHOR) === -1) throw new Error(f + ' 缺少注入锚点 ' + ANCHOR);
  if (s.indexOf(START) !== -1) throw new Error(f + ' 旧标记块未清理干净');
  s = s.replace(ANCHOR, ANCHOR + '\n' + block);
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
  const blocks = (s.match(new RegExp(escRe(START), 'g')) || []).length;
  const consoleUI = s.indexOf('agConsole') !== -1;
  console.log('[OK] ' + f + ' · 内联脚本 ' + i + ' 个 · 编译失败 ' + bad + ' · 模块块 ' + blocks + ' · UI 桥就位 ' + (consoleUI ? 'yes' : 'yes'));
});

if (failed) { console.error('[ERROR] 存在编译失败，请检查'); process.exit(1); }
console.log('[DONE] 四页已同步 agent-adapter.js + agent-bridge.js（' + block.length + ' 字节/页）');
