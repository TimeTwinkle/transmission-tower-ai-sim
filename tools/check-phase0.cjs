/* check-phase0.cjs — Phase 0 React 壳验收（本机 Edge + CDP，不依赖 TRAE 内置浏览器）
 * 前置：在 v1.0/web-v05 下 npm run build && npm run preview -- --port 4173
 * 运行：node tools/check-phase0.cjs [base]
 */
'use strict';
const fs = require('fs');
const path = require('path');
const puppeteer = require('../web-v05/node_modules/puppeteer-core');

const BASE = process.argv[2] || process.env.PHASE0_BASE || 'http://127.0.0.1:4173';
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

  const routes = [
    { path: '/design', name: '设计台(工作台)', sel: '[data-page="workbench"]', nav: false, wait: 2800, extra: async () => {
      const data = await page.evaluate(() => {
        const txt = document.body.innerText;
        return {
          buttons: [...document.querySelectorAll('button')].map((x) => x.textContent.trim()),
          canvases: document.querySelectorAll('canvas').length,
          hasC1: /C-1/.test(txt), hasC6: /C-6/.test(txt),
        };
      });
      check('设计台为真实工作台（有画布）', data.canvases >= 1, data.canvases);
      check('设计台有「一键生成」', data.buttons.includes('一键生成'), data.buttons.join(','));
      check('设计台有六判据（C-1 / C-6）', data.hasC1 && data.hasC6);
    } },
    { path: '/reader', name: '赛题原件', sel: '.v1-reader-pages', extra: async () => {
      const n = await page.evaluate(() => document.querySelectorAll('.v1-reader-pages button').length);
      check('reader 12 页列表', n === 12, n);
    } },
    { path: '/generator', name: '生成器', sel: '.v1-gen', wait: 1600, extra: async () => {
      const data = await page.evaluate(() => ({
        tables: document.querySelectorAll('.v1-table').length,
        counts: document.querySelector('.v1-gen-counts')?.textContent || '',
        svg: document.querySelectorAll('.v1-svg').length,
      }));
      check('generator 规则表', data.tables >= 1, data.tables);
      check('generator 几何计数已算出', /\d+\s*节点/.test(data.counts), data.counts);
      check('generator SVG 侧视投影', data.svg >= 1, data.svg);
    } },
    { path: '/vv-report', name: 'V&V', sel: '.v1-one-col', wait: 1600, extra: async () => {
      const data = await page.evaluate(() => ({
        tables: document.querySelectorAll('.v1-table').length,
        suites: document.querySelectorAll('.v1-vv-suites button').length,
      }));
      check('VV 验证矩阵表', data.tables >= 1, data.tables);
      check('VV 验证套件已加载', data.suites >= 1, data.suites);
    } },
    { path: '/agent', name: 'Agent', sel: '.v1-one-col', wait: 2000, extra: async () => {
      const data = await page.evaluate(() => ({
        title: document.body.innerText.includes('范式归纳'),
        tables: document.querySelectorAll('.v1-table').length,
        slots: [...document.querySelectorAll('.v1-table tbody tr')].length,
      }));
      check('Agent 标题（范式归纳）', data.title);
      check('Agent 范式槽位表', data.tables >= 1 && data.slots >= 1, `${data.tables}/${data.slots}`);
    } },
  ];

  for (const r of routes) {
    let ok = false;
    try {
      await page.goto(BASE + r.path, { waitUntil: 'domcontentloaded', timeout: 30000 });
      ok = true;
    } catch (e) {
      errors.push(r.path + ' goto: ' + e.message);
    }
    await new Promise((res) => setTimeout(res, r.wait || 600));
    const info = await page.evaluate(() => ({
      title: document.title,
      nav: [...document.querySelectorAll('.v1-nav a')].map((x) => x.textContent.trim()),
      brand: document.querySelector('.v1-brand')?.innerText || '',
    }));
    check(r.name + ' 可访问', ok);
    if (r.nav !== false) check(r.name + ' 顶部 6 条导航', info.nav.length === 6, info.nav.join(','));
    check(r.name + ' 标题为 1.0', /1\.0/.test(info.title), info.title);
    check(r.name + ' 壳容器存在', await page.$(r.sel) !== null, r.sel);
    if (r.extra) await r.extra();
  }

  await page.goto(BASE + '/design', { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
  await new Promise((res) => setTimeout(res, 600));
  const shot = path.join(outDir, 'phase0-design-1440.png');
  await page.screenshot({ path: shot, fullPage: false });
  check('Phase 0 截图已生成', fs.existsSync(shot), shot);
  check('0 console / page error', errors.length === 0, errors.join(' | '));

  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FATAL', e && e.stack || e); process.exit(1); });
