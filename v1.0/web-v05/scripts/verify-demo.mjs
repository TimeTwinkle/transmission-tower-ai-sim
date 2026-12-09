/* 演示体系验收：5 章推进 + 画布渲染 + 全屏 + 六判据 + 计算书按钮。 */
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
    if (/favicon|404 \(Not Found\)|blob:mock/.test(m.text())) return;
    result.consoleErrors.push(m.text());
  });
  page.on('pageerror', (e) => result.consoleErrors.push('pageerror: ' + e.message));

  await page.goto('http://localhost:5175/', { waitUntil: 'networkidle2' });
  await page.evaluate(() => {
    Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').includes('开始演示'))?.click();
  });
  await page.waitForFunction(() => document.body.innerText.includes('演示体系'), { timeout: 15000 });

  const ch1 = await page.evaluate(() => {
    const t = document.body.innerText;
    return { hasTitle: t.includes('河海大学第十九届'), height: t.includes('600'), base: t.includes('200'), arm: t.includes('500'), cases: t.includes('L2') };
  });
  result.steps.push({ step: '01 赛题', ...ch1 });
  await page.screenshot({ path: `${OUT}/demo-01.png` });

  await page.evaluate(() => Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').includes('下一章'))?.click());
  await sleep(400);
  const ch2 = await page.evaluate(() => ({
    rows: document.querySelectorAll('tbody tr').length,
    hasEvidence: document.body.innerText.includes('原文证据'),
  }));
  result.steps.push({ step: '02 解读', ...ch2 });
  await page.screenshot({ path: `${OUT}/demo-02.png` });

  await page.evaluate(() => Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').includes('下一章'))?.click());
  await sleep(1500);
  const ch3 = await page.evaluate(() => {
    const cv = document.querySelector('canvas');
    if (!cv) return { canvas: false };
    const ctx = cv.getContext('2d');
    const d = ctx.getImageData(0, 0, cv.width, cv.height).data;
    let nonBg = 0;
    for (let i = 0; i < d.length; i += 16) {
      if (Math.abs(d[i] - 11) > 8 || Math.abs(d[i + 1] - 18) > 8 || Math.abs(d[i + 2] - 32) > 8) nonBg += 1;
    }
    return { canvas: true, w: cv.width, h: cv.height, nonBg, text: document.body.innerText.includes('18 节点') };
  });
  result.steps.push({ step: '03 三维塔', ...ch3 });
  await page.screenshot({ path: `${OUT}/demo-03.png` });

  /* 全屏 */
  await page.evaluate(() => Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').trim() === '全屏')?.click());
  await sleep(600);
  const fs = await page.evaluate(() => ({
    exitVisible: !!Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').includes('退出全屏')),
    canvases: document.querySelectorAll('canvas').length,
    canvasSize: (() => { const c = document.querySelector('canvas'); return c ? `${c.clientWidth}x${c.clientHeight}` : null; })(),
  }));
  result.steps.push({ step: '03b 全屏', ...fs });
  await page.screenshot({ path: `${OUT}/demo-03-full.png` });
  await page.keyboard.press('Escape');
  await sleep(300);

  await page.evaluate(() => Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').includes('下一章'))?.click());
  await sleep(600);
  const ch4 = await page.evaluate(() => {
    const t = document.body.innerText;
    return { c1: t.includes('C-1'), c6: t.includes('C-6'), undecidable: t.includes('不可判定') };
  });
  result.steps.push({ step: '04 六判据', ...ch4 });
  await page.screenshot({ path: `${OUT}/demo-04.png` });

  await page.evaluate(() => Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').includes('下一章'))?.click());
  await sleep(400);
  const ch5 = await page.evaluate(() => ({
    exportBtn: !!Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').includes('导出计算书')),
  }));
  result.steps.push({ step: '05 计算书', ...ch5 });
  await page.screenshot({ path: `${OUT}/demo-05.png` });

  /* 05b 计算书正文：拦截下载 Blob，断言八段结构（〇任务要求 ~ 边界声明）全在 */
  const reportText = await page.evaluate(async () => {
    const captured = [];
    const orig = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (b) => { captured.push(b); return 'blob:mock'; };
    Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').includes('导出计算书'))?.click();
    URL.createObjectURL = orig;
    if (!captured[0]) return '';
    return captured[0].text();
  });
  const has = (s) => reportText.includes(s);
  const report = {
    bytes: reportText.length,
    sections: ['〇、任务要求', '一、设计参数', '二、荷载组合', '三、抽取证据', '四、结构模型', '五、求解结果', '六、判据逐条验算', '七、材料用量核对', '边界：判据阈值'].map(has),
    allSections: ['〇、任务要求', '一、设计参数', '二、荷载组合', '三、抽取证据', '四、结构模型', '五、求解结果', '六、判据逐条验算', '七、材料用量核对', '边界：判据阈值'].every(has),
    loadRows: has('L1 一级') && has('L2 二级') && has('L3 三级'),
    critKv: has('计算值') && has('限值') && has('比值'),
    critSix: has('C-1') && has('C-6'),
    top10: has('内力最大 Top 10'),
    nodeDisp: has('节点位移'),
    groupAgg: has('杆件分组汇总'),
    matUsage: has('材料用量核对') && has('2x2'),
  };
  result.steps.push({ step: '05b 计算书正文', ...report });
  if (report.bytes) {
    const { writeFileSync, realpathSync } = await import('node:fs');
    writeFileSync(`${OUT}/demo-report.html`, reportText);
    const abs = `file:///${realpathSync(`${OUT}/demo-report.html`).replace(/\\/g, '/')}`;
    await page.goto(abs, { waitUntil: 'load' });
    await page.screenshot({ path: `${OUT}/demo-report.png`, fullPage: true });
    result.steps.push({ step: '05c 计算书截图', shot: 'demo-report.png' });
  }

  result.ok = ch1.hasTitle && ch1.height && ch1.base && ch1.arm && ch1.cases && ch2.rows >= 6 && ch3.canvas && ch3.nonBg > 500 &&
    fs.exitVisible && fs.canvases === 1 && Number(String(fs.canvasSize).split('x')[0]) >= 1200 &&
    ch4.c1 && ch4.c6 && ch5.exportBtn && report.allSections && report.loadRows && report.critKv && report.critSix &&
    report.top10 && report.nodeDisp && report.groupAgg && report.matUsage && result.consoleErrors.length === 0;
} catch (e) {
  result.error = String((e && e.message) || e);
} finally {
  await browser.close();
}
console.log(JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 1);
