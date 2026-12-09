/* =====================================================================
 * apply_consolidation_20261129.js — 整合改造补丁（一次性、可复现、可回滚）
 *  1) 移除 design.html 残留的旧「来源三选一」全屏遮罩（DOM + CSS + 旧绑定）
 *     来源统一由 ① 要求解读页「两级二选一」决定，不再弹任何全屏界面。
 *  2) 清理运行时落盘的「⚠ 云端未连通」硬编码角标（探测误报残留）。
 *  3) 修正 flow-bridge.js：autoEnterDesign / stage1 CTA 不再依赖已移除的遮罩。
 * 备份：back-up/整合改造前_20261129_0050/
 * 用法：node tools/apply_consolidation_20261129.js
 * ===================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SS = path.join(ROOT, 'single-source');
const DESIGN = path.join(SS, 'design.html');
const BRIDGE = path.join(SS, 'flow-bridge.js');

function load(p) { return fs.readFileSync(p, 'utf8'); }
function save(p, s) { fs.writeFileSync(p, s, 'utf8'); }
function assert(cond, msg) { if (!cond) { throw new Error('[PATCH-FAIL] ' + msg); } }

/* 按「内容特征」定位行号，避免 CRLF / 硬编码行号带来的脆弱匹配 */
function findLine(lines, needle, from) {
  for (let i = (from || 0); i < lines.length; i++) if (lines[i].indexOf(needle) !== -1) return i;
  return -1;
}
function findLineExact(lines, needle, from) {
  for (let i = (from || 0); i < lines.length; i++) if (lines[i] === needle) return i;
  return -1;
}
function removeRange(lines, startNeedle, endNeedle) {
  const a = findLine(lines, startNeedle);
  assert(a >= 0, '未找到起始锚点: ' + startNeedle);
  const b = findLine(lines, endNeedle, a + 1);
  assert(b > a, '未找到结束锚点: ' + endNeedle);
  lines.splice(a, b - a + 1);
}
function replaceRange(lines, startNeedle, endNeedle, block, exactEnd) {
  const a = findLine(lines, startNeedle);
  assert(a >= 0, '未找到起始锚点: ' + startNeedle);
  const b = exactEnd ? findLineExact(lines, endNeedle, a + 1) : findLine(lines, endNeedle, a + 1);
  assert(b > a, '未找到结束锚点: ' + endNeedle);
  lines.splice(a, b - a + 1, ...block.split('\n'));
}

/* ---------------- 1. design.html ---------------- */
const nl = load(DESIGN).indexOf('\r\n') !== -1 ? '\r\n' : '\n';
let L = load(DESIGN).split(/\r?\n/);
const before = L.length;

// 1a. 删除旧遮罩 CSS（含注释行 → .sc-foot .hint 结束）
removeRange(L, '/* ===== 流程驱动首屏空态', '.sc-foot .hint{');

// 1b. 删除旧遮罩 DOM（从 sourceOverlay 到 topbar 之前）
{
  const a = findLine(L, '<div id="sourceOverlay"');
  assert(a >= 0, '未找到 #sourceOverlay DOM');
  const b = findLine(L, '<div class="topbar"', a + 1);
  assert(b > a, '未找到 topbar 结束锚点');
  L.splice(a, b - a);
}

// 1c. 替换「首屏 overlay」IIFE 绑定块 → 无界面来源应用
const BLOCK_A = [
  "  // 旧「来源三选一」全屏遮罩已移除：来源统一在 ① 要求解读页两级二选一决定。",
  "  // 保留「来源 → 内置示例预填 → 进入三栏流程」的核心逻辑，改为无界面直接执行。",
  "  function applyBuiltinPrefill(){",
  "    $('cMaterial').value='bamboo';$('cE').value=6;$('cRho').value=0.8;",
  "    $('cTensile').value=60;$('cCompressive').value=30;",
  "    $('cShape').value='rect';$('cSecB').value=3;$('cSecH').value=3;$('cSecD').value='';$('cSecW').value='';$('cSecT').value='';",
  "    syncSecRows();",
  "    $('cH').value=600;$('cBase').value=200;$('cTop').value=50;$('cArm').value=200;$('cLayers').value=9;",
  "    $('cTol').value=20;$('cScrew').value=6;",
  "    $('cfgMatNote').textContent='示例预填：E=6 GPa / ρ=0.8 g/cm³ / ft=60 / fc=30（内置算例参考值，非你的材料）';",
  "    $('cfgSecNote').textContent='示例预填：实心 3×3mm（A/I/r 求解时按几何公式实算）';",
  "    $('cfgGeoNote').textContent='示例预填几何：塔高 600 / 底 200×200 / 顶 50×50 / 单侧悬挑 100（v3 冻结网格 44 节点 / 173 杆）';",
  "  }",
  "  function applySource(src){",
  "    source=src;",
  "    if(src==='builtin'){",
  "      try{",
  "        fetch('/api/template/tower').then(x=>x.json()).then(d=>{if(d&&d.ok)builtinGeom=d;}).catch(()=>{});",
  "      }catch(e){}",
  "      applyBuiltinPrefill();",
  "    }",
  "    enterFlow();",
  "  }",
  "  // 暴露给流程桥：解读页选完路径后自动带入来源，不再弹任何全屏界面",
  "  window.__towerApplySource=applySource;",
  "  // 「更换来源」统一回到 ① 要求解读页，重新做两级二选一",
  "  $('srcBannerReset').addEventListener('click',()=>{location.href='./index.html';});",
  "  changeSrcBtn.addEventListener('click',()=>$('srcBannerReset').click());"
].join('\n');
replaceRange(L, '  // 首屏 overlay', "  changeSrcBtn.addEventListener('click',()=>$('srcBannerReset').click());", BLOCK_A);

// 1d. 替换「?source= 直达 or 默认弹出 overlay」块 → 无遮罩首屏
const BLOCK_B = [
  "  // 首屏：不再弹全屏遮罩。",
  "  // ① URL ?source= 直达 → 应用来源并进入三栏；",
  "  // ② 无参数 → 保持空态门控，由 flow-bridge 读流程状态调用 window.__towerApplySource()；",
  "  // ③ 未走流程直接打开 → flow.js 门控引导回解读页（禁止跳过）。",
  "  const qs=new URLSearchParams(location.search);",
  "  const q=qs.get('source');",
  "  if(q==='import'||q==='builtin'||q==='blank'){",
  "    setTimeout(function(){applySource(q);},60);",
  "  }else{",
  "    setBanner();setSolveGate(false);",
  "  }"
].join('\n');
replaceRange(L, "  // 首屏：URL ?source= 直达 or 默认弹出 overlay", '  setBanner();setSolveGate(false);', BLOCK_B);

let design = L.join(nl);

// 1e. 清理硬编码的「⚠ 云端未连通」角标（运行时探测状态被落盘，属误报残留）
{
  const re = /<span id="sbProbeWarn"[^>]*>[^<]*<\/span>/g;
  const m = design.match(re);
  assert(m && m.length === 1, '未找到唯一 sbProbeWarn 硬编码角标（找到 ' + (m ? m.length : 0) + ' 处）');
  design = design.replace(re, '');
}
// 1f. 清理「第一步 · 选择计算书来源」相关注释（DOM 已删，注释无意义）
design = design.replace(/<!-- ===== 流程首屏：先选择计算书来源[^\n]*-->\n?/g, '');

save(DESIGN, design);
console.log('[OK] design.html: ' + before + ' → ' + L.length + ' 行；遮罩 DOM/CSS/绑定已移除');

/* ---------------- 2. flow-bridge.js ---------------- */
const nl2 = load(BRIDGE).indexOf('\r\n') !== -1 ? '\r\n' : '\n';
let B = load(BRIDGE).split(/\r?\n/);

const BLOCK_C = [
  "  /* ---------- 4b. 设计台来源：统一由解读页两级二选一决定，旧全屏遮罩已移除 ----------",
  "   * 已选路径 → 直接调用 design.html 暴露的 __towerApplySource() 进入三栏；",
  "   * 未选路径（跳过解读）→ 回第一步由 flow.js 门控引导，不再弹任何界面。 */",
  "  function autoEnterDesign(){",
  "    if(PAGE!==2)return;",
  "    if(/[?&]source=/.test(location.search))return;",
  "    var s=F.state();",
  "    if(!s.path){location.href=F.STAGES[0].url;return;}",
  "    var map={demo:'builtin',zero:'blank',composite:'import'};",
  "    var src=map[s.path];if(!src)return;",
  "    setTimeout(function(){",
  "      if(typeof window.__towerApplySource==='function')window.__towerApplySource(src);",
  "    },140);",
  "  }"
].join('\n');
replaceRange(B, '  /* ---------- 4b. 设计台来源遮罩', '  }', BLOCK_C, true);

// stage1 CTA：去掉对已移除 overlay 的 fallback，统一回解读页
{
  const i = findLine(B, "if(stageN==='1'){var r=$('srcBannerReset')");
  assert(i >= 0, '未找到 stage1 CTA 行');
  B[i] = B[i].replace(
    /if\(stageN==='1'\)\{var r=\$\('srcBannerReset'\);if\(r\)r\.click\(\);else\{var o=\$\('sourceOverlay'\);if\(o\)o\.classList\.add\('show'\);\}\}/,
    "if(stageN==='1'){location.href=F.STAGES[0].url;}"
  );
  assert(B[i].indexOf("location.href=F.STAGES[0].url") !== -1, 'stage1 CTA 替换未生效');
}
save(BRIDGE, B.join(nl2));
console.log('[OK] flow-bridge.js: autoEnterDesign / stage1 CTA 已改为无遮罩');

/* ---------------- 3. 静态校验 ---------------- */
const chk = load(DESIGN);
['sourceOverlay', 'scConfirm', 'scDetail', 'source-overlay', 'sc-choice', 'scImport', 'scConfirm.click'].forEach(function (k) {
  assert(chk.indexOf(k) === -1, 'design.html 仍残留旧遮罩标识: ' + k);
});
assert(chk.indexOf('__towerApplySource') !== -1, 'design.html 未暴露 __towerApplySource');
const chk2 = load(BRIDGE);
assert(chk2.indexOf("getElementById('sourceOverlay')") === -1, 'flow-bridge.js 仍引用 sourceOverlay');
console.log('[OK] 静态校验通过：旧遮罩标识零残留');
