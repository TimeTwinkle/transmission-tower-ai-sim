/* check-entry-v4.cjs — 入口页蓝图 v4 回归（契约 = .trae/documents/入口页设计原理与蓝图_v4_20261208.md §7/§8）
 * 两层断言：源码层 S1-S3（快跑）+ 浏览器层 A1-A19（需 build + 服务）
 * 运行：node tools/check-entry-v4.cjs [base]   base 默认 http://127.0.0.1:8910
 * 施工前运行预期：红（entry-copy.ts 未建）；施工完成预期：全绿
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'web-v05', 'src');
let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass += 1; console.log('PASS', name); }
  else { fail += 1; console.log('FAIL', name, detail == null ? '' : detail); }
}

/* ---------- 源码层 S1-S3 ---------- */
const COPY_FILE = path.join(SRC, 'phase1', 'entry-copy.ts');
// §7 文案常量表（回归与文档单一对照源；文档改文案 = 这里同改）
const EXPECTED_COPY = {
  eyebrow: 'AI 辅助输电塔结构设计与仿真',
  h1: '从一份竞赛要求，到一座可验算的塔',
  sub: '任务获取 → 信息解读 → 信息处理 → 信息展示，一站式',
  caps: ['计算书理解', '六判据实算', '云端一键使用'],
  cardDemo: { tag: '演示体系', title: '内置河海竞赛案例', lines: ['零输入 · 章节式只读', '全链路预置结果'], cta: '看演示' },
  cardCheck: { tag: '复核校验', title: '已有计算书成品', lines: ['把成品计算书导入（PDF / Word / 图片）', '按六判据实算复核：过 / 未过 / 不可判定'], cta: '导入计算书' },
  cardDesign: { tag: '重新设计', title: '只有约束文件', lines: ['导入约束文件，系统解读规则', '设计塔体并实算，最终出一份计算书'], cta: '上传约束文件' },
  refTitles: ['判据库', '参数工况', '赛题原件'],
  foot: '标注「建模假定」的判据阈值待标定；本页不承诺分数与评审结论',
  statusNode: 'Node 内核',
  statusSupa: 'Supabase',
};
const copyExists = fs.existsSync(COPY_FILE);
const copySrc = copyExists ? fs.readFileSync(COPY_FILE, 'utf8') : '';
const flatVals = JSON.stringify(EXPECTED_COPY).replace(/"/g, '').replace(/\\n/g, '');
let s1 = 0, s1n = 0;
for (const v of flatVals.match(/[\u4e00-\u9fa5A-Za-z0-9（）·、→ ！？\/]+/g) || []) {
  const t = v.trim();
  if (t.length >= 4) { s1n += 1; if (copySrc.includes(t)) s1 += 1; }
}
check('S1 entry-copy.ts 存在且含 §7 全部文案', s1n > 0 && s1 === s1n, copyExists ? `命中 ${s1}/${s1n}` : '文件未建');

const entryFiles = ['App.tsx', 'phase1/EntryHero.tsx', 'phase1/EntryCards.tsx', 'phase1/EntryReference.tsx', 'phase0/Shell.tsx']
  .map((f) => path.join(SRC, f))
  .filter((f) => fs.existsSync(f));
const entryText = entryFiles.map((f) => fs.readFileSync(f, 'utf8')).join('\n');
check('S2 入口相关文件零「CAD/DXF」', !/CAD|DXF/i.test(entryText), entryText.match(/CAD|DXF/gi));
// S3：entry-copy.ts 常量值无写死数字（mm/节点/杆件/页数）
const copyOnly = copySrc;
check('S3 entry-copy.ts 无写死数字（mm/节点/杆/页）', copyOnly === '' || !/\d+\s*(mm|节点|杆件?|页)/.test(copyOnly));

/* ---------- 浏览器层 A1-A19 ---------- */
const BASE = process.argv[2] || 'http://127.0.0.1:8910';
const edgeCandidates = [
  process.env.EDGE_PATH,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
].filter(Boolean);
const exe = edgeCandidates.find((p) => fs.existsSync(p));
if (!exe) { console.log('SKIP 浏览器层（无 Edge/Chrome）'); process.exit(fail ? 1 : 0); }

const puppeteer = require(path.join(ROOT, 'web-v05/node_modules/puppeteer-core'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({
    executablePath: exe, headless: 'new',
    args: ['--no-sandbox', '--disable-gpu', '--no-proxy-server', '--proxy-bypass-list=*', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + String(e).slice(0, 240)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 240)); });

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await sleep(2500);
  const p = await page.evaluate(() => {
    const body = document.body.innerText;
    const btns = [...document.querySelectorAll('button, a')].map((b) => b.textContent.trim());
    const cards = [...document.querySelectorAll('[class*="entry"] , .v1-entry-cards a, [class*="card"]')]
      .filter((el) => el.textContent.includes('演示体系') || el.textContent.includes('复核校验') || el.textContent.includes('重新设计'));
    return {
      body, btns,
      cardTitles: ['演示体系', '复核校验', '重新设计'].filter((t) => body.includes(t)),
      cads: (body.match(/CAD|DXF/gi) || []).length,
      verBadge: /(^|\n)\s*1\.0\s*($|\n)/.test(body) && body.includes('1.0'),
      statusNode: body.includes('Node'),
      statusSupa: body.includes('Supabase'),
      eyebrow: body.includes('AI 辅助输电塔结构设计与仿真'),
      h1: body.includes('从一份竞赛要求，到一座可验算的塔'),
      sub: body.includes('任务获取 → 信息解读 → 信息处理 → 信息展示，一站式'),
      caps: ['计算书理解', '六判据实算', '云端一键使用'].filter((c) => body.includes(c)).length,
      ctas: ['看演示', '导入计算书', '上传约束文件'].filter((c) => btns.some((b) => b.includes(c))),
      refs: ['判据库', '参数工况', '赛题原件'].filter((c) => body.includes(c)),
      foot: body.includes('不承诺分数与评审结论'),
      reqFold: body.includes('要求解读'),
      fontRoot: getComputedStyle(document.querySelector('.v1-app') || document.body).fontSize,
      cardHeights: cards.map((el) => Math.round(el.getBoundingClientRect().height)).filter((h) => h > 100),
    };
  });

  check('A1 三卡标题「演示体系/复核校验/重新设计」', p.cardTitles.length === 3, p.cardTitles.join(','));
  check('A2 页面零「CAD/DXF」', p.cads === 0, p.cads);
  check('A3 顶栏无「1.0」版本徽章', !p.verBadge);
  check('A4 状态灯含「Node」「Supabase」', p.statusNode && p.statusSupa);
  check('A5 hero eyebrow 逐字', p.eyebrow);
  check('A6 H1 逐字', p.h1);
  check('A7 副文案逐字', p.sub);
  check('A8 能力点 3 项', p.caps === 3, p.caps);
  check('A9 三按钮「看演示/导入计算书/上传约束文件」', p.ctas.length === 3, p.ctas.join(','));
  check('A10 参考资料区三列「判据库/参数工况/赛题原件」', p.refs.length === 3, p.refs.join(','));
  check('A11 页脚声明', p.foot);
  check('A12 入口页无「要求解读」折叠区', !p.reqFold);
  check('A13 卡区无写死数字', !/\d+\s*(mm|节点|杆件?|页)\b/.test(p.body));
  check('A18 base 字号 ≥16px', parseFloat(p.fontRoot) >= 16, p.fontRoot);
  check('A19 卡片高 ≥380px', p.cardHeights.length > 0 && Math.min(...p.cardHeights) >= 380, p.cardHeights.join(','));

  // A15-A17 路由行为
  const clickCta = async (text, waitMs) => {
    await page.evaluate((t) => {
      const el = [...document.querySelectorAll('button, a')].find((b) => b.textContent.trim().includes(t));
      el && el.click();
    }, text);
    await sleep(waitMs);
  };
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 30000 }); await sleep(1200);
  await clickCta('看演示', 1500);
  check('A15 点「看演示」→ /demo', /\/demo$/.test(page.url()), page.url());
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 30000 }); await sleep(1200);
  await clickCta('导入计算书', 1500);
  check('A16 点「导入计算书」→ /workbench', /\/workbench(\?|$)|\/design(\?|$)/.test(page.url()), page.url());
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 30000 }); await sleep(1200);
  await clickCta('上传约束文件', 1500);
  check('A17 点「上传约束文件」→ /workbench', /\/workbench(\?|$)|\/design(\?|$)/.test(page.url()), page.url());

  check('A14 0 console / page error', errors.length === 0, errors.join(' | '));

  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FATAL', e && e.stack || e); process.exit(1); });
