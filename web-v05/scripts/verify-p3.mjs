/* P3 验收：判据全表 / 应力·位移着色 / 计算书导出。 */
import puppeteer from 'puppeteer-core';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const OUT = '.tmp/verify';
const DL = path.join(os.tmpdir(), 'tower-v05-dl');
mkdirSync(OUT, { recursive: true });
mkdirSync(DL, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const result = { steps: [], consoleErrors: [] };

const browser = await puppeteer.launch({
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  headless: 'new',
  args: ['--no-sandbox', '--window-size=1440,900'],
  defaultViewport: { width: 1440, height: 900 },
});

try {
  const page = await browser.newPage();
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    if (/favicon|404 \(Not Found\)/.test(m.text())) return;
    result.consoleErrors.push(m.text());
  });
  page.on('pageerror', (e) => result.consoleErrors.push('pageerror: ' + e.message));
  const cdp = await page.createCDPSession();
  await cdp.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: DL });

  await page.goto('http://localhost:5175/', { waitUntil: 'networkidle2' });
  await page.evaluate(() => {
    Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').includes('开始工作'))?.click();
  });
  await page.waitForFunction(() => document.body.innerText.includes('设计工作台'), { timeout: 15000 });
  await page.waitForFunction(() => /\d+\s*节点/.test(document.body.innerText), { timeout: 30000 });
  /* 等判据表真正渲染（solve 比 simulate 慢） */
  await page.waitForFunction(() => document.body.innerText.includes('柱脚锚固抗拔'), { timeout: 30000 });
  await sleep(400);

  const criteria = await page.evaluate(() => {
    const ids = ['C-1', 'C-2', 'C-3', 'C-4', 'C-5', 'C-6'];
    return ids.map((id) => ({ id, present: document.body.innerText.includes(id) }));
  });
  result.steps.push({ step: '判据全表', criteria });

  const warm = async () => page.evaluate(() => {
    const cv = document.querySelector('canvas');
    const ctx = cv.getContext('2d');
    const { width, height } = cv;
    const d = ctx.getImageData(0, 0, width, height).data;
    let red = 0, blue = 0;
    for (let i = 0; i < d.length; i += 8) {
      const r = d[i], g = d[i + 1], b = d[i + 2];
      if (r > 170 && g < 130 && b < 120) red += 1;
      if (b > 170 && r < 120) blue += 1;
    }
    return { red, blue };
  });

  /* 应力着色 */
  await page.evaluate(() => {
    Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').trim() === '应力')?.click();
  });
  await sleep(600);
  const stress = await warm();
  await page.screenshot({ path: `${OUT}/p3-stress.png` });

  /* 位移着色 */
  await page.evaluate(() => {
    Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').trim() === '位移')?.click();
  });
  await sleep(600);
  const disp = await warm();
  await page.screenshot({ path: `${OUT}/p3-disp.png` });
  result.steps.push({ step: '云图着色', stress, disp });

  /* 导出计算书 */
  await page.evaluate(() => {
    Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').includes('导出计算书'))?.click();
  });
  let file = null;
  for (let i = 0; i < 30 && !file; i += 1) {
    await sleep(300);
    const f = readdirSync(DL).filter((n) => n.endsWith('.html'));
    if (f.length) file = f[0];
  }
  let report = null;
  if (file) {
    const html = readFileSync(path.join(DL, file), 'utf8');
    report = {
      size: html.length,
      hasTitle: html.includes('输电塔设计计算书'),
      hasCriteria: html.includes('C-3'),
      hasEvidence: html.includes('抽取证据'),
      hasBoundary: html.includes('不构成验算结论'),
    };
  }
  result.steps.push({ step: '计算书导出', file, report });

  const critOk = criteria.every((c) => c.present);
  result.ok = critOk && stress.red > 200 && disp.blue > 200 && !!report && report.hasTitle && report.hasCriteria && result.consoleErrors.length === 0;
} catch (e) {
  result.error = String((e && e.message) || e);
} finally {
  await browser.close();
}
console.log(JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 1);
