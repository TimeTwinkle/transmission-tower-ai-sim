/* 工作台四项验收：
 * 1 小字动态化（未上传/文件名 + 阶段 IO 实时值）
 * 2 内核双通道状态灯（本地 8899 已连 → 显示「本地内核已连接」）
 * 3 导出按钮在结果区（右栏「求解结论」卡内），顶栏无导出
 * 4 向导阶段条（上一步/下一步 + 门控）+ 左栏「阶段 N · 输入 → 输出」卡
 * 5 polyfill 回归：模拟老浏览器（删 ES2025 Map API）上传 PDF 不炸 */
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

  /* 模拟老浏览器：删掉 ES2025 Map/WeakMap.getOrInsertComputed，逼应用走 polyfills.ts */
  await page.evaluateOnNewDocument(() => {
    delete Map.prototype.getOrInsertComputed;
    delete WeakMap.prototype.getOrInsertComputed;
  });

  await page.goto('http://localhost:5175/', { waitUntil: 'networkidle2' });
  await page.evaluate(() => {
    Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').includes('开始工作'))?.click();
  });
  await page.waitForFunction(() => document.body.innerText.includes('设计工作台'), { timeout: 15000 });
  /* boot 完成 = 阶段 5 输出出现真实位移/应力（不能等占位「0 节点」） */
  await page.waitForFunction(() => /位移 [\d.]+ mm · σ [\d.]+ MPa/.test(document.body.innerText), { timeout: 60000 });
  await sleep(500);

  const t = () => page.evaluate(() => document.body.innerText.replace(/\n{2,}/g, '\n'));
  const full = await t();

  /* 1+4 小字动态 + 向导条 + 左栏卡 */
  const s1 = {
    prevBtn: full.includes('◀ 上一步'),
    nextBtn: /下一步 · /.test(full),
    stepDone: full.includes('✓'),
    stageCard: full.includes('阶段 5') && full.includes('输入 → 输出'),
    stage5Out: /位移 [\d.]+ mm · σ [\d.]+ MPa/.test(full),
    smallText: full.includes('待求解') === false,
  };
  result.steps.push({ step: '1/4 小字与向导条', ...s1 });

  /* 2 内核状态灯（本地 8899 在跑 → 应显式标注本地） */
  const s2 = {
    localLabel: full.includes('本地内核已连接'),
    probing: full.includes('正在检测内核通道'),
  };
  result.steps.push({ step: '2 内核双通道状态灯', ...s2 });

  /* 3 导出按钮位置：结果区内有，顶栏（header）内无 */
  const s3 = await page.evaluate(() => {
    const header = document.querySelector('header')?.textContent || '';
    const aside = document.querySelector('main > aside:last-of-type')?.textContent || '';
    return {
      headerHasExport: header.includes('导出模型') || header.includes('导出计算书'),
      resultHasExport: aside.includes('导出模型') && aside.includes('导出计算书'),
      viaNote: aside.includes('本次实算通道'),
    };
  });
  result.steps.push({ step: '3 导出位置', ...s3 });

  /* 画布工具条撤销/重做 */
  result.steps.push({ step: '3b 撤销/重做进工具条', inToolbar: full.includes('撤销') && full.includes('重做') });

  /* 上传 PDF（polyfill 回归 + 小字动态化：文件名/解析字数）。
   * 通过线 = 「本地解析完成」（文件名 + 解析 note 进阶段条）：解析路径是 pdfjs 本地栅格化，
   * 是 getOrInsertComputed 报错的实炸点；云端 LLM 抽取（对照表）速度另算，不作为阻塞项。 */
  const input = await page.$('input[type=file]');
  await input.uploadFile('d:\\AIToolboxConsole\\subprojects\\输电塔AI辅助设计与仿真建模\\single-source\\original.pdf');
  const apiErrBefore = [...result.consoleErrors].filter((e) => /getOrInsertComputed|__privateGet/.test(e)).length;
  const outcome = await page.waitForFunction(
    () => {
      const t2 = document.body.textContent || '';
      if (/is not a function|getOrInsertComputed/.test(t2)) return 'api-crash';
      /* 解析完成：阶段条小字出现真实文件名 + 解析统计（页·文字层 / 正文·内嵌图） */
      if (/(original\.pdf|\.docx)/.test(t2) && /(页 · 文字层 \d+ 字|正文 \d+ 字)/.test(t2)) return 'parsed';
      if (t2.includes('解读结果对照')) return 'review';
      if (t2.includes('抽取失败')) return 'extract-error:' + (t2.match(/抽取失败[^\n]{0,120}/) || [''])[0];
      return false;
    },
    { timeout: 120000, polling: 2000 }
  );
  const outcomeVal = await outcome.jsonValue();
  const after = await t();
  const s5 = {
    outcome: outcomeVal,
    filename: after.includes('original.pdf'),
    parseNote: /页 · 文字层 \d+ 字/.test(after) || /正文 \d+ 字/.test(after),
    apiErrors: [...result.consoleErrors].filter((e) => /getOrInsertComputed|__privateGet/.test(e)).length - apiErrBefore,
  };
  result.steps.push({ step: '5 老浏览器模拟 + PDF 上传（解析层）', ...s5 });
  await page.screenshot({ path: `${OUT}/workbench-new.png`, fullPage: false });

  result.ok = s1.prevBtn && s1.nextBtn && s1.stageCard && s1.stage5Out && s2.localLabel &&
    !s3.headerHasExport && s3.resultHasExport && s3.viaNote && (s5.outcome === 'parsed' || s5.outcome === 'review') &&
    s5.filename && s5.apiErrors === 0 && result.consoleErrors.length === 0;
} catch (e) {
  result.error = String((e && e.message) || e);
} finally {
  await browser.close();
}
console.log(JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 1);
