/* 独立无头浏览器验收：不依赖 IDE 预览桥。
 * 覆盖：2D 画布真实绘制像素 → 点选节点 → 拖动改坐标 → 撤销回滚 → 切换 3D(WebGL)。
 * 用法：node scripts/verify-canvas.mjs [url] */
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';

const URL = process.argv[2] || 'http://localhost:5175/';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const OUT = '.tmp/verify';
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const result = { steps: [], consoleErrors: [] };

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'new',
  args: ['--no-sandbox', '--disable-gpu-sandbox', '--window-size=1440,900'],
  defaultViewport: { width: 1440, height: 900 },
});

try {
  const page = await browser.newPage();
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (/favicon|404 \(Not Found\)/.test(t)) return; // 仅 favicon 缺失，非页面错误
    result.consoleErrors.push(t);
  });
  page.on('pageerror', (e) => result.consoleErrors.push('pageerror: ' + e.message));

  await page.goto(URL, { waitUntil: 'networkidle2', timeout: 30000 });
  await page.screenshot({ path: `${OUT}/01-home.png` });

  /* 进入工作台 */
  await page.evaluate(() => {
    const btns = Array.from(document.querySelectorAll('button'));
    const b = btns.find((x) => (x.textContent || '').includes('开始工作'));
    if (b) b.click();
  });
  await page.waitForFunction(() => document.body.innerText.includes('设计工作台'), { timeout: 15000 });

  /* 等云端内核返回结构 */
  await page.waitForFunction(
    () => /\d+\s*节点/.test(document.body.innerText) && !document.body.innerText.includes('0 节点'),
    { timeout: 30000 }
  );
  await sleep(600);
  await page.screenshot({ path: `${OUT}/02-workbench-2d.png` });
  result.__dispBefore = await page.evaluate(() => document.body.innerText.match(/最大位移\s*([\d.]+)/)?.[1] || null);

  /* 画布像素统计 + 找一个节点亮点的屏幕坐标 */
  const canvasInfo = await page.evaluate(() => {
    const cv = document.querySelector('canvas');
    if (!cv) return { ok: false, reason: 'no canvas' };
    const ctx = cv.getContext('2d');
    if (!ctx) return { ok: false, reason: 'no 2d ctx' };
    const { width, height } = cv;
    const img = ctx.getImageData(0, 0, width, height).data;
    let nonBg = 0;
    let nodePix = null;
    const rect = cv.getBoundingClientRect();
    for (let y = 0; y < height; y += 2) {
      for (let x = 0; x < width; x += 2) {
        const i = (y * width + x) * 4;
        const r = img[i], g = img[i + 1], b = img[i + 2];
        if (Math.abs(r - 11) > 6 || Math.abs(g - 18) > 6 || Math.abs(b - 32) > 6) nonBg += 1;
        if (!nodePix && Math.abs(r - 203) < 10 && Math.abs(g - 213) < 10 && Math.abs(b - 225) < 10) {
          nodePix = { x: rect.left + x / (width / rect.width), y: rect.top + y / (height / rect.height) };
        }
      }
    }
    return { ok: true, w: width, h: height, cssW: Math.round(rect.width), cssH: Math.round(rect.height), nonBg, nodePix };
  });
  result.steps.push({ step: '2D 画布像素', ...canvasInfo });

  const toolbarText = () => page.evaluate(() => {
    const el = Array.from(document.querySelectorAll('span')).find((s) => /^(未选中|节点 |杆件 )/.test((s.textContent || '').trim()));
    return el ? el.textContent.trim() : null;
  });
  const coordText = () => page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll('div'));
    const row = rows.find((d) => d.textContent && d.textContent.startsWith('坐标') && d.textContent.length < 40);
    return row ? row.textContent.trim() : null;
  });

  let selected = null;
  let dragged = null;
  let undone = null;

  if (canvasInfo.ok && canvasInfo.nodePix) {
    const { x, y } = canvasInfo.nodePix;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.up();
    await sleep(250);
    selected = await toolbarText();
    await page.screenshot({ path: `${OUT}/03-selected.png` });

    const before = await coordText();
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let i = 1; i <= 6; i += 1) await page.mouse.move(x + i * 7, y + i * 4);
    await page.mouse.up();
    await sleep(300);
    const after = await coordText();
    dragged = { before, after, changed: !!before && !!after && before !== after };
    await page.screenshot({ path: `${OUT}/04-dragged.png` });

    /* P1：手改后自动走结构通道实算，位移应变化且「未提交」标记消失 */
    await sleep(2600);
    const dispBefore = result.__dispBefore ?? null;
    const editSolved = await page.evaluate(() => ({
      disp: document.body.innerText.match(/最大位移\s*([\d.]+)/)?.[1] || null,
      dirty: document.body.innerText.includes('未提交求解'),
    }));
    result.steps.push({ step: '手改即实算(P1)', disp_before: dispBefore, disp_after: editSolved.disp, still_dirty: editSolved.dirty });

    /* 撤销 */
    await page.evaluate(() => {
      const b = Array.from(document.querySelectorAll('button')).find((x) => (x.textContent || '').trim() === '撤销');
      if (b) b.click();
    });
    await sleep(300);
    undone = { coord: await coordText(), restored: null };
    undone.restored = undone.coord === before;
    result.steps.push({ step: '点选节点', selected });
    result.steps.push({ step: '拖动改坐标', ...dragged });
    result.steps.push({ step: '撤销回滚', ...undone });
  } else {
    result.steps.push({ step: '点选节点', error: '未找到可点击节点像素' });
  }

  /* 切换 3D */
  await page.evaluate(() => {
    const b = Array.from(document.querySelectorAll('button')).find((x) => (x.textContent || '').trim() === '3D');
    if (b) b.click();
  });
  await sleep(1200);
  const gl = await page.evaluate(() => {
    const list = Array.from(document.querySelectorAll('canvas'));
    const c = list.find((x) => x.getContext('webgl2') || x.getContext('webgl'));
    return { canvases: list.length, webgl: !!c, size: c ? `${c.clientWidth}x${c.clientHeight}` : null };
  });
  result.steps.push({ step: '3D WebGL', ...gl });
  await page.screenshot({ path: `${OUT}/05-3d.png` });

  const p1 = result.steps.find((s) => String(s.step).startsWith('手改即实算'));
  result.ok = result.consoleErrors.length === 0 &&
    canvasInfo.ok && canvasInfo.nonBg > 5000 &&
    !!selected && selected.startsWith('节点') &&
    !!dragged && dragged.changed === true &&
    !!undone && undone.restored === true && gl.webgl &&
    !!p1 && p1.still_dirty === false && !!p1.disp_after;
} catch (e) {
  result.error = String(e && e.message || e);
} finally {
  await browser.close();
}

console.log(JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 1);
