/* browser-check.cjs — 本机 Edge + CDP 浏览器检查（TRAE 内置桥接的兜底）
 * 依赖 web-v05/node_modules/puppeteer-core（已存在）；不启动 TRAE 内置浏览器。
 * 用法：node tools/browser-check.cjs [url]
 */
'use strict';
const fs = require('fs');
const path = require('path');
const puppeteer = require('../web-v05/node_modules/puppeteer-core');

const edgeCandidates = [
  process.env.EDGE_PATH,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
].filter(Boolean);
const exe = edgeCandidates.find((p) => fs.existsSync(p));
if (!exe) {
  console.error('找不到 Edge/Chrome 可执行文件');
  process.exit(2);
}

const url = process.argv[2] || 'http://127.0.0.1:8900/design.html';
const outDir = path.join(__dirname, '..', '.tmp', 'browser');
fs.mkdirSync(outDir, { recursive: true });

(async () => {
  const browser = await puppeteer.launch({
    executablePath: exe,
    headless: 'new',
    args: [
      '--no-sandbox', '--disable-gpu', '--no-proxy-server', '--proxy-bypass-list=*',
      '--window-size=1440,900', '--disable-dev-shm-usage',
    ],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + String(e).slice(0, 300)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 300)); });

  let navOk = false;
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    navOk = true;
  } catch (e) {
    errors.push('goto: ' + e.message);
  }
  await new Promise((r) => setTimeout(r, 1500));

  const info = await page.evaluate(() => ({
    title: document.title,
    h1: document.querySelector('h1')?.innerText || '',
    url: location.href,
    buttons: [...document.querySelectorAll('#drawMeasureBtn,#cardsPrefillBtn,#cardsOneclickBtn,#solveBtn')]
      .map((x) => ({ id: x.id, text: x.textContent.trim().slice(0, 30) })),
    towerDrawing: typeof window.TowerDrawing,
    towerEditor: typeof window.TowerEditor,
    canvases: document.querySelectorAll('canvas').length,
    bodySize: { w: document.body.scrollWidth, h: document.body.scrollHeight },
  }));

  const shot = path.join(outDir, 'design-1440.png');
  await page.screenshot({ path: shot, fullPage: false });
  console.log(JSON.stringify({ navOk, info, errors, screenshot: shot }, null, 2));
  await browser.close();
  process.exit(navOk && errors.length === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e && e.stack || e); process.exit(1); });
