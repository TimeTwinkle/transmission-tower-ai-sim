/* check-phase2-entry.cjs — Phase 2 入口二选一 + 演示 / 真实使用分线验收
 * 前置：在 v1.0/web-v05 下 npm run build && npm run preview -- --port 4173
 * 运行：node tools/check-phase2-entry.cjs [base]
 */
'use strict';
const fs = require('fs');
const path = require('path');
const puppeteer = require('../web-v05/node_modules/puppeteer-core');

const BASE = process.argv[2] || process.env.PHASE2_BASE || 'http://127.0.0.1:4173';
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

  // ---------- 入口 ----------
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await sleep(500);
  const entry = await page.evaluate(() => {
    const cards = [...document.querySelectorAll('.v1-entry-cards a')];
    return {
      hasEntry: !!document.querySelector('.v1-entry'),
      cards: cards.length,
      hrefs: cards.map((a) => a.getAttribute('href')),
      nav: [...document.querySelectorAll('.v1-nav a')].map((x) => x.textContent.trim()),
      fontRoot: getComputedStyle(document.querySelector('.v1-app')).fontSize,
      h1: document.querySelector('.v1-entry-head h1')?.textContent || '',
      cardHeights: cards.map((a) => Math.round(a.getBoundingClientRect().height)),
      viewport: window.innerHeight,
    };
  });
  check('入口页容器存在', entry.hasEntry);
  check('入口两张业务线大卡', entry.cards === 2, entry.cards);
  check('卡片分别指向 /demo 与 /workbench', entry.hrefs.some((h) => /\/demo$/.test(h)) && entry.hrefs.some((h) => /\/workbench$/.test(h)), entry.hrefs.join(','));
  check('入口顶部 6 条导航', entry.nav.length === 6, entry.nav.join(','));
  check('入口 base 字号 ≥ 16px', parseFloat(entry.fontRoot) >= 16, entry.fontRoot);
  check('入口大卡接近满屏高度', Math.min(...entry.cardHeights) >= entry.viewport * 0.5, entry.cardHeights.join(','));

  const entryShot = path.join(outDir, 'phase2-entry-1440.png');
  await page.screenshot({ path: entryShot, fullPage: false });
  check('入口截图已生成', fs.existsSync(entryShot), entryShot);

  // 要求解读：展开折叠区并检查服务端解读已渲染
  const reqSummary = await page.evaluate(() => {
    const d = document.querySelector('.v1-entry-req');
    if (!d) return '';
    d.open = true;
    return d.querySelector('summary')?.textContent || '';
  });
  await sleep(1500);
  const req = await page.evaluate(() => {
    const t = document.body.innerText;
    return {
      has: !!document.querySelector('.v1-req'),
      hard: /硬约束/.test(t),
      redline: /量化红线/.test(t),
      title: document.querySelector('.v1-req-title')?.textContent || '',
      err: document.querySelector('.v1-req .v1-error')?.textContent || '',
    };
  });
  check('入口含「要求解读」折叠区', /要求解读/.test(reqSummary), reqSummary);
  check('要求解读渲染服务端解读（硬约束 + 判据）', req.has && req.hard && req.redline, req.title + ' ' + req.err);

  const reqShot = path.join(outDir, 'phase2-entry-requirement-1440.png');
  await page.screenshot({ path: reqShot, fullPage: false });
  check('要求解读截图已生成', fs.existsSync(reqShot), reqShot);

  // 点演示卡 → /demo
  await page.click('.v1-entry-demo');
  await page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => {});
  await sleep(3500);
  const demoUrl = page.url();
  const demo = await page.evaluate(() => {
    const txt = document.body.innerText;
    return {
      title: txt.includes('演示体系'),
      ready: txt.includes('数据已就绪'),
      chapterBtns: ['赛题', '解读', '三维塔', '六判据', '计算书'].filter((t) => [...document.querySelectorAll('button')].some((b) => b.textContent.includes(t))).length,
      hasTower: txt.includes('塔高') && txt.includes('600'),
      nextBtn: [...document.querySelectorAll('button')].some((b) => b.textContent.trim() === '下一章'),
      back: [...document.querySelectorAll('button')].some((b) => b.textContent.includes('返回')),
    };
  });
  check('点演示卡跳到 /demo', /\/demo$/.test(demoUrl), demoUrl);
  check('演示页标题与零输入徽标', demo.title);
  check('演示数据已就绪（内核返回）', demo.ready);
  check('演示 5 章导航齐全', demo.chapterBtns === 5, demo.chapterBtns);
  check('演示第 1 章赛题数据（塔高 600）', demo.hasTower);
  check('演示有「下一章」与「返回」', demo.nextBtn && demo.back);

  const demoShot = path.join(outDir, 'phase2-demo-1440.png');
  await page.screenshot({ path: demoShot, fullPage: false });
  check('演示截图已生成', fs.existsSync(demoShot), demoShot);

  // 下一章 → 下一章 → 第 3 章三维塔，检查 canvas
  await page.evaluate(() => { [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '下一章')?.click(); });
  await sleep(300);
  await page.evaluate(() => { [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '下一章')?.click(); });
  await sleep(800);
  const tower = await page.evaluate(() => ({
    canvases: document.querySelectorAll('canvas').length,
    axis: [...document.querySelectorAll('button')].some((b) => b.textContent.trim() === '轴测'),
  }));
  check('演示第 3 章渲染三维/二维画布', tower.canvases >= 1, tower.canvases);
  check('演示第 3 章有视图切换（轴测）', tower.axis);

  // ---------- 真实使用 ----------
  await page.goto(BASE + '/workbench', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await sleep(2500);
  const wb = await page.evaluate(() => {
    const txt = document.body.innerText;
    return {
      title: txt.includes('设计工作台'),
      ver: txt.includes('1.0') && !txt.includes('V0.5'),
      hasFile: !!document.querySelector('input[type="file"]'),
      nextUpload: [...document.querySelectorAll('button')].some((b) => b.textContent.includes('上传计算书')),
      back: [...document.querySelectorAll('button')].some((b) => b.textContent.includes('返回')),
    };
  });
  check('真实使用页标题（设计工作台）', wb.title);
  check('真实使用页版本为 1.0', wb.ver);
  check('真实使用页有文件上传入口', wb.hasFile);
  check('真实使用页「下一步 · 上传计算书」', wb.nextUpload);
  check('真实使用页有「返回」', wb.back);

  const wbShot = path.join(outDir, 'phase2-workbench-1440.png');
  await page.screenshot({ path: wbShot, fullPage: false });
  check('真实使用截图已生成', fs.existsSync(wbShot), wbShot);

  // /workbench 返回 → 入口
  await page.evaluate(() => { [...document.querySelectorAll('button')].find((b) => b.textContent.includes('返回'))?.click(); });
  await page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => {});
  await sleep(400);
  const backOk = await page.evaluate(() => !!document.querySelector('.v1-entry'));
  check('真实使用「返回」回到入口', backOk, page.url());

  check('0 console / page error', errors.length === 0, errors.join(' | '));

  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FATAL', e && e.stack || e); process.exit(1); });
