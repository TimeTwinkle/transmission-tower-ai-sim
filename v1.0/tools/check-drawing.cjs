/* check-drawing.cjs — 图纸像素测量回归（Node 纯函数，不依赖浏览器）
 * 合成一张「黄色梯形塔身 + 绿色横担」的正投影图，验证：
 *   连通域识别、收分判据、分轴锚定、悬挑顶面边缘口径、设计台 cArm 换算、透视图排除。
 * 运行：node tools/check-drawing.cjs
 */
'use strict';
const fs = require('fs');
const path = require('path');
const D = require('../single-source/drawing.js');

let pass = 0;
let fail = 0;
function check(name, cond, detail) {
  if (cond) { pass += 1; console.log('PASS', name); }
  else { fail += 1; console.log('FAIL', name, detail == null ? '' : detail); }
}

function makeImage(W, H, paint) {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i += 1) { data[i * 4] = 255; data[i * 4 + 1] = 255; data[i * 4 + 2] = 255; data[i * 4 + 3] = 255; }
  const set = (x, y, r, g, b) => {
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    const i = (y * W + x) * 4;
    data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255;
  };
  paint(set);
  return { width: W, height: H, data };
}

/* 正投影侧视：下宽上窄，绿横担在上部 */
const W = 520, H = 720, cx = 260;
const topY = 60, botY = 660;
const topHalf = 25, botHalf = 100;
const sideView = makeImage(W, H, (set) => {
  for (let y = topY; y <= botY; y += 1) {
    const t = (y - topY) / (botY - topY);
    const half = topHalf + (botHalf - topHalf) * t;
    for (let x = Math.round(cx - half); x <= Math.round(cx + half); x += 1) set(x, y, 255, 220, 0);
  }
  for (let y = 250; y <= 260; y += 1) {
    for (let x = cx - 250; x <= cx - 60; x += 1) set(x, y, 60, 180, 90);
    for (let x = cx + 60; x <= cx + 250; x += 1) set(x, y, 60, 180, 90);
  }
});

const m = D.analyzePage(sideView, 1, 600, 200);
check('正投影图可识别', !!m);
if (m) {
  check('毫米塔高 600', Math.abs(m.mm.height - 600) <= 1, m.mm.height);
  check('毫米底宽 ≈200', Math.abs(m.mm.base - 200) <= 8, m.mm.base);
  check('毫米顶宽 ≈50', Math.abs(m.mm.top - 50) <= 8, m.mm.top);
  check('毫米挂点距 ≈500', Math.abs(m.mm.armSpan - 500) <= 10, m.mm.armSpan);
  check('毫米横担离地 ≈400', Math.abs(m.mm.armZ - 400) <= 10, m.mm.armZ);
  check('收分比 ≈0.12–0.13', m.ratios.taper > 0.115 && m.ratios.taper < 0.135, m.ratios.taper);
  check('绿色横担框存在', !!(m.boxes && m.boxes.green));
  check('绿色横担框宽度 ≈ 500', Math.abs((m.boxes.green.x1 - m.boxes.green.x0 + 1) - 500) <= 10,
    m.boxes.green && (m.boxes.green.x1 - m.boxes.green.x0 + 1));
  check('分轴锚定已给出', !!(m.scaleXY && m.scaleXY.ky > 0), JSON.stringify(m.scaleXY));

  const s = D.suggest(m, { taper_ratio: 0.125, arm_overhang_mm: 225 });
  check('建议可生成', !!s);
  if (s) {
    check('悬挑按顶面边缘口径 ≈225', Math.abs(s.arm_overhang_mm - 225) <= 1, s.arm_overhang_mm);
    check('与标注 5% 内采用标注 0.125', s.taper_ratio === 0.125, s.taper_ratio);
    check('设计台 cArm = 挂点距 − 顶宽 ≈450', Math.abs(s.ui_carm_mm - 450) <= 10, s.ui_carm_mm);
    check('层数 = H/(H−armZ) ≈3', s.levels === 3, s.levels);
    check('建议说明含实测值', /图纸实测/.test(s.note), s.note);
  }
}

/* 透视/矩形：无收分 → 排除 */
const rect = makeImage(W, H, (set) => {
  for (let y = topY; y <= botY; y += 1) for (let x = cx - 100; x <= cx + 100; x += 1) set(x, y, 255, 220, 0);
});
check('无收分矩形被排除（透视/示意）', D.analyzePage(rect, 1, 600, 200) === null);

/* 无黄色 → 排除 */
const blank = makeImage(W, H, () => {});
check('无彩色结构图返回 null', D.analyzePage(blank, 1, 600, 200) === null);

/* 无锚定：只给比例，不给毫米 */
const noAnchor = D.analyzePage(sideView, 2, null, null);
check('无锚定时 mm=null', !!noAnchor && noAnchor.mm === null);
check('无锚定时 suggest=null', D.suggest(noAnchor, {}) === null);

/* 真实赛题第 6 页（若 web-v05 的 canvas 依赖可用，否则跳过；不把依赖缺失算失败） */
(async () => {
  const ROOT = path.join(__dirname, '..');
  try {
    const { createCanvas, loadImage } = require(path.join(ROOT, 'web-v05/node_modules/@napi-rs/canvas'));
    const p = path.join(ROOT, 'single-source/pages/page-06.png');
    if (fs.existsSync(p)) {
      const img = await loadImage(p);
      const cv = createCanvas(img.width, img.height);
      const ctx = cv.getContext('2d');
      ctx.drawImage(img, 0, 0);
      const data = ctx.getImageData(0, 0, img.width, img.height);
      const rm = D.analyzePage(data, 1, 600, 200);
      check('真实赛题第 6 页可识别', !!rm);
      if (rm) {
        check('真实图 塔高 600', Math.abs(rm.mm.height - 600) <= 5, rm.mm.height);
        check('真实图 底宽 ≈200', Math.abs(rm.mm.base - 200) <= 8, rm.mm.base);
        check('真实图 横担离地 ≈400', Math.abs(rm.mm.armZ - 400) <= 10, rm.mm.armZ);
        check('真实图 横纵向比例差 >5%（赛题图非等比）', rm.scaleXY && rm.scaleXY.mismatch > 0.05, JSON.stringify(rm.scaleXY));
        const rs = D.suggest(rm, { taper_ratio: 0.125, arm_overhang_mm: 225 });
        check('真实图 采用标注悬挑 225 / cArm 450', rs && rs.arm_overhang_mm === 225 && rs.ui_carm_mm === 450,
          rs && JSON.stringify({ overhang: rs.arm_overhang_mm, cArm: rs.ui_carm_mm }));
      }
    }
  } catch (e) {
    console.log('SKIP 真实赛题第 6 页：web-v05 @napi-rs/canvas 不可用（' + (e && e.message) + '）');
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
