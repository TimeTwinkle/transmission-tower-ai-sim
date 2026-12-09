/* P2 验收：真实 PDF → 图纸像素测量 → 毫米实测 → 采用 → 内核参数变化。 */
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';

const FILE = process.argv[2];
const OUT = '.tmp/verify';
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const result = { file: FILE, steps: [], consoleErrors: [] };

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
  await page.evaluate(() => {
    Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').includes('开始工作'))?.click();
  });
  await page.waitForFunction(() => document.body.innerText.includes('设计工作台'), { timeout: 15000 });
  await page.waitForFunction(() => /\d+\s*节点/.test(document.body.innerText), { timeout: 30000 });

  const input = await page.$('input[type=file]');
  await input.uploadFile(FILE);

  /* 等抽取完成（对照表按钮出现） */
  await page.waitForFunction(() => document.body.innerText.includes('解读结果对照'), { timeout: 150000 });
  await page.evaluate(() => {
    Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').includes('先不采用'))?.click();
  });
  await sleep(500);

  /* 图纸测量 */
  await page.evaluate(() => {
    Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').includes('图纸像素测量'))?.click();
  });
  await page.waitForFunction(() => document.body.innerText.includes('图纸像素测量') && document.body.innerText.includes('锚定'), { timeout: 60000 });
  await sleep(500);

  const measured = await page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll('tbody tr'));
    const pick = (name) => {
      const r = rows.find((x) => (x.textContent || '').trim().startsWith(name));
      if (!r) return null;
      const tds = Array.from(r.querySelectorAll('td')).map((t) => (t.textContent || '').trim());
      return { px: Number(tds[1]), mm: Number(tds[2]) };
    };
    return {
      height: pick('塔高'), base: pick('底宽'), top: pick('顶宽'),
      armSpan: pick('横担总长'), armZ: pick('横担离地'),
      suggestion: (document.body.innerText.match(/收分比：([\d.]+)\s*→\s*([\d.]+)/) || []).slice(1),
      overhang: (document.body.innerText.match(/横担悬挑：(\d+)\s*→\s*(\d+)\s*mm/) || []).slice(1),
      page: (document.body.innerText.match(/第\s*(\d+)\s*页/) || [])[1],
    };
  });
  result.steps.push({ step: '图纸测量', ...measured });
  await page.screenshot({ path: `${OUT}/p2-drawing.png` });

  const okMeasure =
    measured.height && Math.abs(measured.height.mm - 600) <= 4 &&
    measured.top && Math.abs(measured.top.mm - 50) <= 8 &&
    measured.armSpan && Math.abs(measured.armSpan.mm - 500) <= 14 &&
    measured.armZ && Math.abs(measured.armZ.mm - 400) <= 14;

  /* 采用 */
  await page.evaluate(() => {
    Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').includes('采用图纸实测'))?.click();
  });
  await page.waitForFunction(() => !document.body.innerText.includes('建议内核参数'), { timeout: 30000 });
  await sleep(2500);
  const after = await page.evaluate(() => {
    const vals = Array.from(document.querySelectorAll('input[type=number]')).map((i) => i.value);
    return { taper: vals[0], overhang: vals[1], nodes: document.body.innerText.match(/(\d+)\s*节点/)?.[1] || null, disp: document.body.innerText.match(/最大位移\s*([\d.]+)/)?.[1] || null };
  });
  result.steps.push({ step: '采用图纸实测', ...after });
  await page.screenshot({ path: `${OUT}/p2-adopted.png` });

  result.ok = okMeasure &&
    Number(after.taper) > 0.10 && Number(after.taper) < 0.15 &&
    Math.abs(Number(after.overhang) - 200) <= 20 &&
    result.consoleErrors.length === 0;
} catch (e) {
  result.error = String((e && e.message) || e);
} finally {
  await browser.close();
}
console.log(JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 1);
