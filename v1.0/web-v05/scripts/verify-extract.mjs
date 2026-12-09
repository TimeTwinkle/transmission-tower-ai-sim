/* P0 验收：上传真实计算书 → 前端解析 → 云端抽取 → 对照表 → 采用并求解 → 画布更新。
 * 用法：node scripts/verify-extract.mjs <docx|pdf> */
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';

const FILE = process.argv[2];
if (!FILE) {
  console.error('用法: node scripts/verify-extract.mjs <文件路径>');
  process.exit(2);
}
const OUT = '.tmp/verify';
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

  /* 抓取发往内核的请求体，证明「采用」后的参数真的进了求解 */
  const sent = [];
  page.on('request', (r) => {
    const u = r.url();
    if (!u.includes('tower-solve/')) return;
    try {
      const b = JSON.parse(r.postData() || '{}');
      sent.push({
        path: u.split('/').pop(),
        vars: b.structure?.design_variables,
        material: b.material,
        loads: b.custom_loads ? { l: b.custom_loads.kg_left, r: b.custom_loads.kg_right } : null,
      });
    } catch { /* ignore */ }
  });

  await page.goto('http://localhost:5175/', { waitUntil: 'networkidle2' });
  await page.evaluate(() => {
    Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').includes('开始工作'))?.click();
  });
  await page.waitForFunction(() => document.body.innerText.includes('设计工作台'), { timeout: 15000 });
  await page.waitForFunction(() => /\d+\s*节点/.test(document.body.innerText), { timeout: 30000 });

  const input = await page.$('input[type=file]');
  result.steps.push({ step: '找到上传入口', found: !!input });
  await input.uploadFile(FILE);

  /* 解析 + 云端抽取（LLM 可能需要 10-40s） */
  await page.waitForFunction(() => document.body.innerText.includes('解读结果对照'), { timeout: 120000 });
  await sleep(400);
  const review = await page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll('tbody tr'));
    const adopted = rows.filter((r) => (r.textContent || '').includes('采用')).length;
    const missing = rows.filter((r) => (r.textContent || '').includes('未读出')).length;
    const rowsText = rows.slice(0, 12).map((r) => (r.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 110));
    return { rows: rows.length, adopted, missing, rowsText };
  });
  result.steps.push({ step: '对照表', ...review });
  await page.screenshot({ path: `${OUT}/p0-review.png` });

  const adoptedBefore = await page.evaluate(() => document.body.innerText.match(/(\d+)\s*节点/)?.[1] || '0');

  await page.evaluate(() => {
    Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').includes('采用并求解'))?.click();
  });
  /* 等对话框关闭 + 画布重算 */
  await page.waitForFunction(() => !document.body.innerText.includes('解读结果对照'), { timeout: 30000 });
  await sleep(2500);
  const after = await page.evaluate(() => ({
    nodes: document.body.innerText.match(/(\d+)\s*节点/)?.[1] || '0',
    disp: document.body.innerText.match(/最大位移\s*([\d.]+)/)?.[1] || null,
    stress: document.body.innerText.match(/最大应力\s*([\d.]+)/)?.[1] || null,
    boundary: document.body.innerText.includes('未标定'),
  }));
  result.steps.push({ step: '采用并求解', before_nodes: adoptedBefore, ...after });
  result.steps.push({ step: '内核实收参数（证明数据流）', last_request: sent[sent.length - 1] || null, total_requests: sent.length });
  await page.screenshot({ path: `${OUT}/p0-adopted.png` });

  /* 回归：老浏览器缺 ES2025 Map/WeakMap.getOrInsertComputed，pdfjs v6 裸用会炸（__privateGet 报错）。
   * polyfills.ts 兜底后此处必须 0 条；出现即代表 polyfill 被误删或被 import 顺序顶掉。 */
  result.steps.push({
    step: 'polyfill 回归',
    apiErrors: result.consoleErrors.filter((e) => /getOrInsertComputed|__privateGet/.test(e)),
  });

  result.ok = !!input && review.adopted > 0 && Number(after.nodes) > 0 && !!after.disp && result.consoleErrors.length === 0;
} catch (e) {
  result.error = String((e && e.message) || e);
} finally {
  await browser.close();
}
console.log(JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 1);
