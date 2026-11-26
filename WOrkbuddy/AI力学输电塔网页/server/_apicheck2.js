/* _apicheck2.js — 新版 API 冒烟测试。 */
'use strict';
const { spawn } = require('node:child_process');
const PORT = 3399;
const srv = spawn('node', ['server/index.js'], { cwd: process.cwd(), env: { ...process.env, PORT: String(PORT) }, stdio: 'pipe' });
const base = 'http://127.0.0.1:' + PORT;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = [];
function ok(c, m) { console.log((c ? '  PASS ' : '  FAIL ') + m); if (!c) fails.push(m); }
(async () => {
  await sleep(900);
  try {
    let r = await fetch(base + '/api/health'); let d = await r.json();
    ok(d.ok && d.service === 'node-compute', 'health 服务状态');
    r = await fetch(base + '/api/product'); d = await r.json();
    ok(d.name.indexOf('输电塔') >= 0 && d.terms && d.criteria_labels, 'product 定位/术语/判据口径');
    ok(!/通用杆系平台|万能/.test(JSON.stringify(d)), 'product 无万能平台措辞');

    r = await fetch(base + '/api/schema'); d = await r.json();
    ok(d.criteria_defs.every(c => c.mechanism !== undefined), 'schema 判据带机制说明');
    ok(d.criteria_defs.some(c => c.name.indexOf('稳定') >= 0), '判据用专业名（压杆整体稳定）');

    r = await fetch(base + '/api/intake/analyze', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'design_book', text: '钢筋混凝土简支梁 C30 HRB300 跨度6m 均布20kN/m', declared: {} }) });
    d = await r.json();
    ok(d.intake.verdict === 'rejected', 'intake 混凝土梁 → 拒绝');

    r = await fetch(base + '/api/intake/analyze', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'design_book', text: '格构式输电塔，柱身四棱台横担四棱锥，塔身高度600mm，竹杆930×3×3.0，弹性模量6GPa，密度0.8g/cm3', declared: {} }) });
    d = await r.json();
    ok(d.intake.verdict === 'accepted', 'intake 输电塔 → 通过');

    r = await fetch(base + '/api/baseline'); const b = await r.json();
    r = await fetch(base + '/api/solve', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
    d = await r.json();
    ok(!d.error && d.responses && d.criteria, 'solve 求解成功');
    ok(d.criteria.every(c => c.mechanism), '判据带机制说明');
    ok(!/兜底|占位/.test(JSON.stringify(d.meta)), 'solve meta 无禁用措辞');

    r = await fetch(base + '/'); const html = await r.text();
    ok(html.indexOf('输电塔结构辅助设计验证台') >= 0, '首页标题正确');
    ok(!/<script[^>]+src="http/.test(html), '无外部脚本');
    ok(html.indexOf('VIZLEVEL:L3') >= 0, '层级令牌在首行');
  } catch (e) { ok(false, '异常: ' + e.message); }
  finally { srv.kill('SIGTERM'); }
  console.log('\n结论:', fails.length ? fails.length + ' 项失败' : '全部通过');
  process.exit(fails.length ? 1 : 0);
})();
