/* check-phase1-generator-vv.cjs — Phase 1 生成器 / V&V 验收（本机 Edge + CDP）
 * 前置：在 v1.0/web-v05 下 npm run build && npm run preview -- --port 4173
 * 运行：node tools/check-phase1-generator-vv.cjs [base]
 */
'use strict';
const fs = require('fs');
const path = require('path');
const puppeteer = require('../web-v05/node_modules/puppeteer-core');

const BASE = process.argv[2] || process.env.PHASE1_BASE || 'http://127.0.0.1:4173';
const ROOT = path.join(__dirname, '..');
const edgeCandidates = [
  process.env.EDGE_PATH,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
].filter(Boolean);
const exe = edgeCandidates.find((p) => fs.existsSync(p));

let pass = 0;
let fail = 0;
function check(name, cond, detail) {
  if (cond) { pass += 1; console.log('PASS', name); }
  else { fail += 1; console.log('FAIL', name, detail == null ? '' : detail); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  check('找到 Edge/Chrome', !!exe, exe);
  if (!exe) process.exit(1);
  const outDir = path.join(ROOT, '.tmp/verify');
  fs.mkdirSync(outDir, { recursive: true });

  const browser = await puppeteer.launch({
    executablePath: exe,
    headless: 'new',
    args: ['--no-sandbox', '--disable-gpu', '--no-proxy-server', '--proxy-bypass-list=*', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + String(e).slice(0, 240)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 240)); });

  // ---------- 生成器 ----------
  await page.goto(BASE + '/generator', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await sleep(2000);
  const gen = await page.evaluate(() => ({
    counts: document.querySelector('.v1-gen-counts')?.textContent || '',
    svgLines: document.querySelectorAll('.v1-svg line').length,
    steps: document.querySelectorAll('.v1-gen-steps li').length,
    tables: document.querySelectorAll('.v1-table').length,
    panels: [...document.querySelectorAll('.v1-panel-hd')].map((x) => x.textContent.trim()),
    firstMatRow: [...document.querySelectorAll('.v1-table tr')].map((tr) => tr.textContent.replace(/\s+/g, ' ').trim()).find((t) => /2x2|bark/.test(t)) || '',
  }));
  check('生成器默认计数 20 节点 / 71 杆', /20\s*节点/.test(gen.counts) && /71\s*杆/.test(gen.counts), gen.counts);
  check('生成器侧视 SVG 有杆件线', gen.svgLines >= 71, gen.svgLines);
  check('生成器 6 个生成步骤', gen.steps === 6, gen.steps);
  check('生成器两张明细表', gen.tables >= 2, gen.tables);
  check('生成器几何校验 7/7 通过', gen.panels.some((p) => /7\/7/.test(p)), gen.panels.join(' | '));
  check('生成器材料表含 2x2 用量', /2x2/.test(gen.firstMatRow), gen.firstMatRow);

  // 改参重算：把「层数」从 3 改成 4 → 24 节点 / 88 杆
  const changed = await page.evaluate(() => {
    const label = [...document.querySelectorAll('.v1-form label')].find((l) => /层数/.test(l.textContent));
    const input = label && label.querySelector('input');
    if (!input) return false;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(input, '4');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  });
  check('生成器可改「层数」输入', changed);
  await sleep(2000);
  const gen2 = await page.evaluate(() => document.querySelector('.v1-gen-counts')?.textContent || '');
  check('改 4 层后重算 24 节点 / 88 杆', /24\s*节点/.test(gen2) && /88\s*杆/.test(gen2), gen2);

  const genShot = path.join(outDir, 'phase1-generator-1440.png');
  await page.screenshot({ path: genShot, fullPage: false });
  check('生成器截图已生成', fs.existsSync(genShot), genShot);

  // ---------- V&V ----------
  await page.goto(BASE + '/vv-report', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await sleep(2000);
  const vv = await page.evaluate(() => ({
    suites: document.querySelectorAll('.v1-vv-suites button').length,
    gates: document.querySelectorAll('.v1-table tbody tr').length,
    stats: document.querySelectorAll('.v1-stat').length,
    firstSuite: document.querySelector('.v1-vv-suites button')?.textContent.trim() || '',
    head: document.querySelector('.v1-vv-title')?.textContent || '',
    badge: document.querySelector('.v1-vv-head .v1-badge')?.textContent.trim() || '',
  }));
  check('V&V 标题存在', /V&V/.test(vv.head), vv.head);
  check('V&V 套件列表 >= 1', vv.suites >= 1, vv.suites);
  check('V&V 检查项表有行', vv.gates >= 1, vv.gates);
  check('V&V 4 个统计卡', vv.stats === 4, vv.stats);
  check('V&V 结论徽标渲染', vv.badge.length > 0, vv.badge);

  // 细节节：关键结论 / 专题 / 未确认清单 / 复现指南 / 实测-容许列
  const vvDetail = await page.evaluate(() => {
    const t = document.body.innerText;
    return {
      keyConclusion: /关键结论/.test(t),
      topic: /稳定性/.test(t) && /不确定性/.test(t),
      unconfirmed: /未确认清单/.test(t),
      repro: /复现指南/.test(t),
      col: /实测 \/ 容许/.test(t),
    };
  });
  check('V&V 关键结论（按套件）', vvDetail.keyConclusion);
  check('V&V 专题（稳定性 / 不确定性 / 组合）', vvDetail.topic);
  check('V&V 未确认清单与限制', vvDetail.unconfirmed);
  check('V&V 复现指南', vvDetail.repro);
  check('V&V 检查项含「实测 / 容许」列', vvDetail.col);

  // 切换到第二个套件（若存在）
  if (vv.suites > 1) {
    await page.evaluate(() => {
      const btns = document.querySelectorAll('.v1-vv-suites button');
      btns[1].click();
    });
    await sleep(300);
    const switched = await page.evaluate(() => document.querySelector('.v1-vv-suites button.on')?.textContent.trim() || '');
    check('V&V 可切换验证套件', switched.length > 0, switched);
  }

  const vvShot = path.join(outDir, 'phase1-vv-1440.png');
  await page.screenshot({ path: vvShot, fullPage: false });
  check('V&V 截图已生成', fs.existsSync(vvShot), vvShot);

  check('0 console / page error', errors.length === 0, errors.join(' | '));

  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FATAL', e && e.stack || e); process.exit(1); });
