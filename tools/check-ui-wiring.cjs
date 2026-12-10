/* check-ui-wiring.cjs — 前端接线静态回归（防「代码在、页面没接」）
 * 覆盖：设计台 P3 捕捉 / P4 卡片按钮与端点 / 图纸测量入口 / 外部脚本引入。
 * 运行：node tools/check-ui-wiring.cjs
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
let pass = 0;
let fail = 0;
function check(name, cond, detail) {
  if (cond) { pass += 1; console.log('PASS', name); }
  else { fail += 1; console.log('FAIL', name, detail == null ? '' : detail); }
}

const html = read('single-source/design.html');
const editor = read('single-source/tower-editor.js');

check('引入 drawing.js', /src="\.\/drawing\.js"/.test(html));
check('图件卡片：图纸测量按钮', /id="drawMeasureBtn"/.test(html) && /id="drawFile"/.test(html));
check('图件卡片：智能预填按钮', /id="cardsPrefillBtn"/.test(html));
check('图件卡片：一键生成按钮', /id="cardsOneclickBtn"/.test(html));
check('预填调用 /api/cards/build', /\/api\/cards\/build/.test(html));
check('一键生成调用 /api/cards/oneclick', /\/api\/cards\/oneclick/.test(html));
check('一键生成会加载结构到画布', /function loadModel\(/.test(html) && /loadExternal\(m\.nodes/.test(html));
check('导入后保存 mapper 结果（供卡片使用）', /window\.__LAST_MAPPED__\s*=\s*mp/.test(html));
check('导入后优先加载精确结构', /loadMappedStructure/.test(html));

check('3D：命中球', /baseHit/.test(editor));
check('3D：悬停捕捉环', /hoverRing/.test(editor) && /updateHover/.test(editor));
check('3D：Shift 两点连杆', /shift_connect/.test(editor) && /ev\.shiftKey/.test(editor));
check('3D：拖拽用可见节点而非命中球', /meshByNodeId\(mesh\.metadata\.id\)\s*\|\|\s*mesh/.test(editor));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
