/* check-phase1-reader.cjs — Phase 1 reader 纵向切片验收
 * 前置：v1.0/web-v05 已 build + preview(4173)
 * 运行：node tools/check-phase1-reader.cjs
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

(async () => {
  const browser = await puppeteer.launch({
    executablePath: exe, headless: 'new',
    args: ['--no-sandbox', '--disable-gpu', '--no-proxy-server', '--proxy-bypass-list=*', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + String(e).slice(0, 240)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 240)); });

  await page.goto(BASE + '/reader', { waitUntil: 'domcontentloaded', timeout: 30000 }).catch((e) => errors.push('goto: ' + e.message));
  await new Promise((r) => setTimeout(r, 1200));

  const count = await page.evaluate(() => document.querySelectorAll('.v1-reader-pages button').length);
  check('页数动态：12 页', count === 12, count);

  const first = await page.evaluate(() => ({
    status: document.querySelector('.v1-statusbar')?.innerText || '',
    img: (() => { const i = document.querySelector('.v1-reader-page img'); return i ? { w: i.naturalWidth, h: i.naturalHeight, src: i.currentSrc || i.src } : null; })(),
    links: [...document.querySelectorAll('.v1-file-link')].map((a) => a.getAttribute('href')),
  }));
  check('默认第 1 页', /第 1 页 \/ 共 12 页/.test(first.status), first.status);
  check('主图已加载', !!first.img && first.img.w > 0 && first.img.h > 0, JSON.stringify(first.img));
  check('原件 PDF/DOCX 链接', first.links.includes('/original.pdf') && first.links.includes('/original.docx'), first.links.join(','));

  await page.evaluate(() => {
    const btn = [...document.querySelectorAll('.v1-toolbar .v1-btn')].find((b) => b.textContent.trim() === '下一页');
    btn?.click();
  });
  await new Promise((r) => setTimeout(r, 250));
  let status = await page.evaluate(() => document.querySelector('.v1-statusbar')?.innerText || '');
  check('下一页 → 第 2 页', /第 2 页 \/ 共 12 页/.test(status), status);

  await page.evaluate(() => document.querySelectorAll('.v1-reader-pages button')[5]?.click());
  await new Promise((r) => setTimeout(r, 350));
  status = await page.evaluate(() => document.querySelector('.v1-statusbar')?.innerText || '');
  check('点第 6 页 → 第 6 页', /第 6 页 \/ 共 12 页/.test(status), status);

  await page.evaluate(() => {
    const btn = [...document.querySelectorAll('.v1-toolbar .v1-btn')].find((b) => b.textContent.trim() === '＋');
    btn?.click();
  });
  await new Promise((r) => setTimeout(r, 200));
  const zoom = await page.evaluate(() => document.querySelector('.v1-zoom')?.textContent || '');
  check('放大到 110%', zoom.trim() === '110%', zoom);

  const outDir = path.join(ROOT, '.tmp/verify');
  fs.mkdirSync(outDir, { recursive: true });
  const shot = path.join(outDir, 'phase1-reader-1440.png');
  await page.screenshot({ path: shot, fullPage: false });
  check('截图已生成', fs.existsSync(shot), shot);
  check('0 console / page error', errors.length === 0, errors.join(' | '));

  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FATAL', e && e.stack || e); process.exit(1); });
