/* =====================================================================
 * tools/sync-workbench-module.js — 工程师工作台外壳同步进四页（幂等）
 * ---------------------------------------------------------------------
 * · 真源：single-source/workbench.css（外链样式）
 *          single-source/workbench.js（内联脚本，资料站静态发布零外链）
 * · 位置：CSS 在 </head> 前；JS 在 </body> 前，晚于 flow-bridge / agent 模块，
 *   保证「先保留业务 DOM，再套工作台外壳」，不删任何节点、不改任何逻辑。
 * · 幂等：先删旧 link 与旧标记块再插，重复运行不产生多份。
 * · 每次注入后用 vm.Script 编译校验四页所有内联脚本，避免语法损坏。
 * 用法：node tools/sync-workbench-module.js
 * ===================================================================== */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const SS = path.join(ROOT, 'single-source');
const PAGES = ['index.html', 'design.html', 'generator.html', 'reader.html'];
const CSS_TAG = '<link rel="stylesheet" href="./workbench.css">';
const START = '<!-- TOWER-WORKBENCH:START -->';
const END = '<!-- TOWER-WORKBENCH:END -->';

const cssPath = path.join(SS, 'workbench.css');
const jsPath = path.join(SS, 'workbench.js');
if (!fs.existsSync(cssPath) || !fs.existsSync(jsPath)) {
  console.error('[FAIL] 缺少真源 workbench.css / workbench.js');
  process.exit(1);
}
const jsSrc = fs.readFileSync(jsPath, 'utf8');
if (/<\/script/i.test(jsSrc)) {
  console.error('[FAIL] workbench.js 含 </script 字面量，不能安全内联');
  process.exit(1);
}
const block = START + '\n<script>\n' + jsSrc.trim() + '\n</script>\n' + END;

let ok = 0;
PAGES.forEach(function (name) {
  const f = path.join(SS, name);
  let s = fs.readFileSync(f, 'utf8');
  const before = s.length;

  /* 幂等清理 */
  s = s.replace(/\s*<link[^>]*href=["']\.\/workbench\.css["'][^>]*>/gi, '');
  s = s.replace(/<!-- TOWER-WORKBENCH:START -->[\s\S]*?<!-- TOWER-WORKBENCH:END -->\n*/g, '');
  /* tour.js 外链：四页共用引导层（v3 §4.6），幂等去重 */
  s = s.replace(/\s*<script\s+src=["']\.\/tour\.js["']><\/script>/gi, '');

  if (!s.includes('</head>') || !s.includes('</body>')) {
    console.error('[FAIL] ' + name + ' 缺少 </head> 或 </body>');
    process.exit(1);
  }
  /* 必须用函数式 replacement：JS 源码里含 $$(...)，若作为替换字符串传入，
     String.replace 会把 $$ 解释为「字面 $」，内联代码里的辅助函数会被静默改写。 */
  s = s.replace('</head>', function () { return '  ' + CSS_TAG + '\n</head>'; });
  s = s.replace('</body>', function () { return block + '\n<script src="./tour.js"></script>\n</body>'; });

  /* 全量内联脚本语法校验 */
  const scripts = [];
  const re = /<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(s)) !== null) {
    if (/\bsrc\s*=/.test(m[0].slice(0, m[0].indexOf('>')))) continue;
    scripts.push(m[1]);
  }
  try {
    scripts.forEach(function (code, i) { new vm.Script(code, { filename: name + '#script' + i }); });
  } catch (e) {
    console.error('[FAIL] ' + name + ' 内联脚本语法校验失败：' + e.message);
    process.exit(1);
  }

  fs.writeFileSync(f, s, 'utf8');
  console.log('[OK] ' + name + '  ' + before + ' -> ' + s.length + ' bytes, ' +
    scripts.length + ' inline scripts compiled, ' +
    (s.split(START).length - 1) + ' workbench block(s)');
  ok++;
});

console.log('[DONE] ' + ok + '/' + PAGES.length + ' 页已套上统一工程师工作台外壳（幂等）');
