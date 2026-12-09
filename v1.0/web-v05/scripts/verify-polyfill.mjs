/* polyfill 验收：模拟「没有 ES2025 Map/WeakMap.getOrInsertComputed 的老浏览器」，
 * 验证 src/polyfills.ts 能兜住 pdfjs-dist v6 的裸用，PDF 上传解析不再抛
 * `__privateGet(...).getOrInsertComputed is not a function`。
 * 用法：node scripts/verify-polyfill.mjs <pdf路径> */
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';

const FILE = process.argv[2];
if (!FILE) {
  console.error('用法: node scripts/verify-polyfill.mjs <pdf路径>');
  process.exit(2);
}
const OUT = '.tmp/verify';
mkdirSync(OUT, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  headless: 'new',
  args: ['--no-sandbox', '--window-size=1440,900'],
  defaultViewport: { width: 1440, height: 900 },
});

const result = { file: FILE, steps: [], consoleErrors: [] };
try {
  const page = await browser.newPage();
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    if (/favicon|404 \(Not Found\)/.test(m.text())) return;
    result.consoleErrors.push(m.text());
  });
  page.on('pageerror', (e) => result.consoleErrors.push('pageerror: ' + e.message));

  /* 关键：模拟老浏览器——原生 ES2025 API 不存在，逼应用走 polyfill */
  await page.evaluateOnNewDocument(() => {
    delete Map.prototype.getOrInsertComputed;
    delete WeakMap.prototype.getOrInsertComputed;
  });

  await page.goto('http://localhost:5175/', { waitUntil: 'networkidle2' });
  await page.evaluate(() => {
    Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').includes('开始工作'))?.click();
  });
  await page.waitForFunction(() => document.body.innerText.includes('设计工作台'), { timeout: 15000 });

  const patched = await page.evaluate(() => ({
    map: typeof Map.prototype.getOrInsertComputed === 'function',
    weakMap: typeof WeakMap.prototype.getOrInsertComputed === 'function',
  }));
  result.steps.push({ step: '模拟老浏览器 + polyfill 生效', nativeRemoved: true, ...patched });

  const input = await page.$('input[type=file]');
  await input.uploadFile(FILE);

  /* 解析阶段（pdfjs 栅格化就在此）成功标志：文件名 + 解析 note 出现（parsed 已 set）；
   * 失败标志：API 崩溃 / 报错横幅。不依赖云端 LLM（抽取可能慢），只看解析这一步。
   * 用 textContent：左侧抽屉在窄断点下 display:none，innerText 收不到隐藏区文本。 */
  const outcome = await page.waitForFunction(
    () => {
      const t = document.body.textContent || '';
      if (/is not a function|getOrInsertComputed/.test(t)) return 'api-crash';
      if (/(抽取失败|解析失败)/.test(t)) return 'error:' + t.slice(0, 300);
      /* parsed 已 set：文件名进阶段条 + 解析 note（「N 页 · 文字层」或「正文 N 字」） */
      if (/(original|\.pdf|\.docx)/i.test(t) && /(页 · 文字层 \d+ 字|正文 \d+ 字)/.test(t)) return 'parsed';
      return false;
    },
    { timeout: 90000, polling: 2000 }
  );
  const outcomeVal = await outcome.jsonValue();
  result.steps.push({ step: 'PDF 上传解析', outcome: String(outcomeVal).slice(0, 120) });
  await page.screenshot({ path: `${OUT}/polyfill-after-upload.png` });

  const apiErrors = [...result.consoleErrors].filter((e) => /getOrInsertComputed|__privateGet/.test(e));
  result.ok = patched.map && patched.weakMap && outcomeVal === 'parsed' && apiErrors.length === 0;
  result.apiErrors = apiErrors;
} catch (e) {
  result.error = String((e && e.message) || e);
} finally {
  await browser.close();
}
console.log(JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 1);
