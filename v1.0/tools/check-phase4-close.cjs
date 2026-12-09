/* check-phase4-close.cjs — 关闭 parity 剩余三类：版本化提交 / Agent / 导出与批量
 * 前置：v1.0 服务（8900 或 start.js --web）已托管 web-v05/dist
 * 运行：node tools/check-phase4-close.cjs [base]
 */
'use strict';
const fs = require('fs');
const path = require('path');
const puppeteer = require('../web-v05/node_modules/puppeteer-core');

const BASE = process.argv[2] || process.env.PHASE4_BASE || 'http://127.0.0.1:8900';
const ROOT = path.join(__dirname, '..');
const edgeCandidates = [
  process.env.EDGE_PATH,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
].filter(Boolean);
const exe = edgeCandidates.find((p) => fs.existsSync(p));

let pass = 0;
let fail = 0;
function check(name, cond, detail) {
  if (cond) { pass += 1; console.log('PASS', name); }
  else { fail += 1; console.log('FAIL', name, detail == null ? '' : detail); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  check('找到 Edge/Chrome', !!exe, exe);
  if (!exe) process.exit(1);
  const outDir = path.join(ROOT, '.tmp/verify');
  fs.mkdirSync(outDir, { recursive: true });

  const browser = await puppeteer.launch({
    executablePath: exe,
    headless: 'new',
    args: ['--no-sandbox', '--disable-gpu', '--no-proxy-server', '--proxy-bypass-list=*', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + String(e).slice(0, 240)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 240)); });

  const clickByText = (text) => page.evaluate((t) => {
    const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === t);
    if (!b) return false;
    b.click();
    return true;
  }, text);

  // ---------- 设计台：版本 / 导出 / 批量 / DXF ----------
  await page.goto(BASE + '/design', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await sleep(3200);
  const btns = await page.evaluate(() => [...document.querySelectorAll('button')].map((b) => b.textContent.trim()));
  for (const t of ['提交版本', '批量求解', '图件 SVG', '计算书 CSV', '离线证据包', '解析 DXF']) {
    check(`设计台有「${t}」`, btns.includes(t), btns.join(','));
  }

  // 提交版本
  check('可点击「提交版本」', await clickByText('提交版本'));
  await sleep(4500);
  const commitText = await page.evaluate(() => document.body.innerText);
  check('提交版本成功（已提交 v… 或给出拒绝原因）', /已提交 v\d+/.test(commitText) || /提交被拒/.test(commitText));
  check('提交后出现版本历史', /版本历史/.test(commitText));

  // 批量求解
  check('可点击「批量求解」', await clickByText('批量求解'));
  await sleep(4500);
  const batch = await page.evaluate(() => {
    const t = document.body.innerText;
    return { note: /批量求解完成/.test(t), rows: document.querySelectorAll('.v1-panel table, table').length };
  });
  check('批量求解完成（多工况）', batch.note);

  // GLB 下载：取最新版本试探 200 + model/gltf-binary
  const glb = await page.evaluate(async () => {
    try {
      const v = await fetch('/api/design/commit', { cache: 'no-store' }).then((r) => r.json());
      const seq = Number(v && v.local && v.local.seq) || 0;
      if (!seq) return { seq: 0, status: 0, type: '' };
      const r = await fetch('/api/design/commit/glb?version=' + seq);
      return { seq, status: r.status, type: r.headers.get('content-type') || '' };
    } catch (e) { return { seq: 0, status: 0, type: String(e) }; }
  });
  check('版本 GLB 可下载（/api/design/commit/glb）', glb.status === 200 && /gltf-binary/.test(glb.type), JSON.stringify(glb));

  const shot = path.join(outDir, 'phase4-design-tools-1440.png');
  await page.screenshot({ path: shot, fullPage: false });
  check('设计台工具区截图已生成', fs.existsSync(shot), shot);

  // ---------- Agent 页 ----------
  await page.goto(BASE + '/agent', { waitUntil: 'domcontentloaded', timeout: 30000 });
  let agent = { title: false, caps: false, tables: 0, slots: 0, nav: 0 };
  for (let i = 0; i < 12; i++) {
    await sleep(1000);
    agent = await page.evaluate(() => {
      const t = document.body.innerText;
      return {
        title: /范式归纳/.test(t),
        caps: /能力状态/.test(t),
        tables: document.querySelectorAll('.v1-table').length,
        slots: document.querySelectorAll('.v1-table tbody tr').length,
        nav: [...document.querySelectorAll('.v1-nav a')].length,
      };
    });
    if (agent.tables >= 2 && agent.slots >= 1) break;
  }
  check('Agent 页标题（范式归纳）', agent.title);
  check('Agent 能力状态 + 云端管线', agent.caps);
  check('Agent 范式槽位表已渲染', agent.tables >= 2 && agent.slots >= 1, `${agent.tables}/${agent.slots}`);
  check('Agent 页顶部 6 条导航', agent.nav === 6, agent.nav);

  const agentShot = path.join(outDir, 'phase4-agent-1440.png');
  await page.screenshot({ path: agentShot, fullPage: true });
  check('Agent 截图已生成', fs.existsSync(agentShot), agentShot);

  check('0 console / page error', errors.length === 0, errors.join(' | '));

  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FATAL', e && e.stack || e); process.exit(1); });
