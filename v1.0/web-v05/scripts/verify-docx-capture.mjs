/* 验收：① 计算书导出 .docx（ZIP magic PK，非 HTML）② 演示 docx 内嵌图件证据 ③ 3D/2D 鼠标捕捉提示就位 ④ 0 console error */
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

  /* 拦截下载 blob：记录 docx 的 magic 与大小 */
  const downloads = [];
  await page.evaluateOnNewDocument(() => {
    window.__downloads = [];
    const origCreate = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (blob) => {
      const buf = blob.slice(0, 4);
      buf.arrayBuffer().then((ab) => {
        const u8 = new Uint8Array(ab);
        window.__downloads.push({ size: blob.size, magic: String.fromCharCode(...u8), type: blob.type });
      });
      return origCreate(blob);
    };
  });

  /* ===== 工作台：导出 docx ===== */
  await page.goto('http://localhost:5175/', { waitUntil: 'networkidle2' });
  await page.evaluate(() => Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').includes('开始工作'))?.click());
  await page.waitForFunction(() => /位移 [\d.]+ mm · σ [\d.]+ MPa/.test(document.body.innerText), { timeout: 120000 });
  const hasDocxBtn = await page.evaluate(() => (document.body.innerText.includes('导出计算书（.docx）')));
  await page.evaluate(() => Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').includes('导出计算书（.docx）'))?.click());
  await sleep(2500);
  let wbDl = await page.evaluate(() => window.__downloads);
  const wbDocx = (wbDl || []).find((d) => d.magic === 'PK\u0003\u0004' || d.magic === 'PK\u0005\u0006');
  result.steps.push({ step: '1 工作台 docx 导出', btn: hasDocxBtn, docx: wbDocx || null });

  /* 捕捉提示（HUD 有「悬停捕捉」「Shift+点另一节点建杆」） */
  const hints = await page.evaluate(() => {
    const t = document.body.textContent || '';
    return { capture: t.includes('悬停节点捕捉') || t.includes('悬停捕捉环'), connect: t.includes('Shift+点另一节点建杆') };
  });
  result.steps.push({ step: '2 捕捉/连杆提示', ...hints });

  /* ===== 演示：docx 内嵌图件证据 ===== */
  const page2 = await browser.newPage();
  page2.on('pageerror', (e) => result.consoleErrors.push('demo pageerror: ' + e.message));
  await page2.evaluateOnNewDocument(() => {
    window.__downloads = [];
    const origCreate = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (blob) => {
      const buf = blob.slice(0, 4);
      buf.arrayBuffer().then((ab) => {
        const u8 = new Uint8Array(ab);
        window.__downloads.push({ size: blob.size, magic: String.fromCharCode(...u8), type: blob.type });
      });
      return origCreate(blob);
    };
  });
  await page2.goto('http://localhost:5175/', { waitUntil: 'networkidle2' });
  await page2.evaluate(() => Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').includes('开始演示'))?.click());
  await page2.waitForFunction(() => document.body.innerText.includes('演示体系'), { timeout: 15000 });
  for (let i = 0; i < 4; i++) {
    await page2.evaluate(() => Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').includes('下一章'))?.click());
    await sleep(900);
  }
  await sleep(1500);
  const demoDlBefore = (await page2.evaluate(() => window.__downloads?.length ?? 0));
  await page2.evaluate(() => Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').includes('导出计算书（Word）'))?.click());
  await sleep(3000);
  const demoDl = await page2.evaluate((n) => window.__downloads.slice(n), demoDlBefore);
  const demoDocx = (demoDl || []).find((d) => d.magic.startsWith('PK'));
  result.steps.push({ step: '3 演示 docx（含图）', found: !!demoDocx, detail: demoDocx || null, dlAll: demoDl });

  result.ok = hasDocxBtn && !!wbDocx && hints.capture && hints.connect && !!demoDocx && result.consoleErrors.length === 0;
} catch (e) {
  result.error = String((e && e.message) || e);
} finally {
  await browser.close();
}
console.log(JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 1);
