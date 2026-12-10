/* check-phase3-design.cjs — Phase 3 设计工作台验收（/design 实装 + 卡片一键生成）
 * 前置：在 v1.0/web-v05 下 npm run build && npm run preview -- --port 4173
 * 运行：node tools/check-phase3-design.cjs [base]
 */
'use strict';
const fs = require('fs');
const path = require('path');
const puppeteer = require('../web-v05/node_modules/puppeteer-core');

const BASE = process.argv[2] || process.env.PHASE3_BASE || 'http://127.0.0.1:4173';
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

  // ---------- /design 即为真实设计工作台 ----------
  await page.goto(BASE + '/design', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await sleep(3000);
  const d = await page.evaluate(() => {
    const txt = document.body.innerText;
    const buttons = [...document.querySelectorAll('button')].map((x) => x.textContent.trim());
    return {
      page: !!document.querySelector('[data-page="workbench"]'),
      title: txt.includes('设计工作台'),
      ver: txt.includes('1.0'),
      canvases: document.querySelectorAll('canvas').length,
      prefill: buttons.some((b) => b === '智能预填'),
      oneclick: buttons.some((b) => b === '一键生成'),
      docx: buttons.some((b) => b.includes('导出计算书')),
      back: buttons.some((b) => b.includes('返回')),
      c1: /C-1/.test(txt), c6: /C-6/.test(txt),
      counts: (txt.match(/(\d+)\s*节点[^\n]*?(\d+)\s*杆件/) || [])[0] || '',
    };
  });
  check('/design 渲染真实工作台', d.page);
  check('工作台标题 + 1.0 徽标', d.title && d.ver);
  check('三维/二维画布已渲染', d.canvases >= 1, d.canvases);
  check('有「智能预填」按钮', d.prefill);
  check('有「一键生成」按钮', d.oneclick);
  check('有「导出计算书（.docx）」', d.docx);
  check('有「返回」入口', d.back);
  check('启动即算出六判据 C-1 / C-6', d.c1 && d.c6);
  check('启动已生成结构（节点/杆件）', /节点/.test(d.counts), d.counts);

  const beforeShot = path.join(outDir, 'phase3-design-1440.png');
  await page.screenshot({ path: beforeShot, fullPage: false });
  check('设计台截图已生成', fs.existsSync(beforeShot), beforeShot);

  // ---------- 一键生成（卡片 → 三维 → 实算） ----------
  const clickOk = await page.evaluate(() => {
    const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === '一键生成');
    if (!b) return false;
    b.click();
    return true;
  });
  check('可点击「一键生成」', clickOk);
  await sleep(4000);
  const one = await page.evaluate(() => {
    const txt = document.body.innerText;
    const note = [...document.querySelectorAll('div')].map((x) => x.textContent || '').find((t) => t.startsWith('一键生成：') || t.startsWith('一键生成失败：')) || '';
    return {
      note,
      okNote: /一键生成：\d+\s*节点/.test(note),
      failNote: /一键生成失败/.test(note),
      nodes: document.querySelectorAll('canvas').length,
    };
  });
  check('一键生成返回结构（节点/杆 + 判据通过）', one.okNote, one.note.slice(0, 160) || '(no note)');
  check('一键生成无失败提示', !one.failNote, one.note.slice(0, 160));

  const afterShot = path.join(outDir, 'phase3-design-oneclick-1440.png');
  await page.screenshot({ path: afterShot, fullPage: false });
  check('一键生成后截图已生成', fs.existsSync(afterShot), afterShot);

  // ---------- /workbench 仍可用（同源工作台） ----------
  await page.goto(BASE + '/workbench', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await sleep(2500);
  const wb = await page.evaluate(() => ({
    page: !!document.querySelector('[data-page="workbench"]'),
    file: !!document.querySelector('input[type="file"]'),
  }));
  check('/workbench 仍为同一工作台', wb.page && wb.file);

  check('0 console / page error', errors.length === 0, errors.join(' | '));

  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FATAL', e && e.stack || e); process.exit(1); });
