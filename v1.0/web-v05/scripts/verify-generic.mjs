/* 通用性验收：层数改 12 → 节点/杆件按层数增长并实算（不是写死 4 层）。 */
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';

const OUT = '.tmp/verify';
mkdirSync(OUT, { recursive: true });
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

  await page.goto('http://localhost:5175/', { waitUntil: 'networkidle2' });
  await page.evaluate(() => Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').includes('开始工作'))?.click());
  await page.waitForFunction(() => document.body.innerText.includes('设计工作台'), { timeout: 15000 });
  await page.waitForFunction(() => /\d+\s*节点/.test(document.body.innerText), { timeout: 30000 });
  await page.waitForFunction(() => document.body.innerText.includes('柱脚锚固抗拔'), { timeout: 30000 });

  const lv4 = await page.evaluate(() => {
    const m = document.body.innerText.match(/(\d+)\s*节点\s*·\s*(\d+)\s*杆件/);
    return { nodes: Number(m[1]), bars: Number(m[2]) };
  });
  result.steps.push({ step: '默认（4 层内核）', ...lv4 });

  /* 设置层数为 12（React 受控输入需要原生 setter） */
  const changed = await page.evaluate(() => {
    const el = Array.from(document.querySelectorAll('input[type=number]')).find((i) => (i.closest('label')?.textContent || '').includes('塔身层数'));
    if (!el) return false;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(el, '12');
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  });
  result.steps.push({ step: '设置层数 12', changed });

  await page.waitForFunction(() => !document.body.innerText.includes('未提交求解'), { timeout: 40000 });
  await sleep(800);
  const lv12 = await page.evaluate(() => {
    const m = document.body.innerText.match(/(\d+)\s*节点\s*·\s*(\d+)\s*杆件/);
    return {
      nodes: Number(m[1]), bars: Number(m[2]),
      disp: document.body.innerText.match(/最大位移\s*([\d.]+)/)?.[1] ?? null,
      err: document.body.innerText.includes('求解失败'),
    };
  });
  result.steps.push({ step: '12 层格构', ...lv12 });
  await page.screenshot({ path: `${OUT}/generic-12.png` });

  result.ok = changed && lv12.bars > lv4.bars * 2 && !!lv12.disp && !lv12.err && result.consoleErrors.length === 0;
} catch (e) {
  result.error = String((e && e.message) || e);
} finally {
  await browser.close();
}
console.log(JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 1);
