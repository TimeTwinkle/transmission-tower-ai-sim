/* _e2etest2.js — 新版 5 步验证台 CDP 端到端测试。零 npm 依赖。 */
'use strict';
const { spawn } = require('node:child_process');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://127.0.0.1:3201';
const CDP_PORT = 9336;
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function targets() { return (await fetch('http://127.0.0.1:' + CDP_PORT + '/json')).json(); }

(async () => {
  const srv = spawn(process.execPath, ['server/index.js'], {
    cwd: 'C:/Users/TimeTwinkle/.workbuddy/学习板块/AI力学输电塔网页',
    env: { ...process.env, PORT: '3201', HOST: '127.0.0.1' }, stdio: 'ignore',
  });
  for (let i = 0; i < 40; i++) { try { if ((await fetch(BASE + '/api/health')).ok) break; } catch (_) {} await sleep(150); }
  const chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-sandbox',
    '--remote-debugging-port=' + CDP_PORT,
    '--user-data-dir=C:/Users/TimeTwinkle/AppData/Local/Temp/cdp-tower-test2',
    '--window-size=1440,1000', 'about:blank',
  ], { stdio: 'ignore' });

  let ws, id = 0; const pending = new Map(), events = new Map();
  function send(method, params = {}) { return new Promise((res, rej) => { const n = ++id; pending.set(n, { res, rej }); ws.send(JSON.stringify({ id: n, method, params })); }); }
  function waitEvent(name, ms = 8000) { return new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('超时:' + name)), ms); events.set(name, () => { clearTimeout(t); res(); }); }); }
  function ev(expr) { return send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }).then(r => { if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; }); }
  const fail = [], ok = (c, m) => { console.log((c ? '  PASS ' : '  FAIL ') + m); if (!c) fail.push(m); };

  try {
    let target;
    for (let i = 0; i < 40; i++) { try { const ts = await targets(); target = ts.find(t => t.type === 'page'); if (target) break; } catch (_) {} await sleep(200); }
    if (!target) throw new Error('CDP 未就绪');
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); } else if (m.method && events.has(m.method)) { const f = events.get(m.method); events.delete(m.method); f(); } };
    await send('Page.enable'); await send('Runtime.enable');

    console.log('=== E2E-1 加载 ===');
    const nav = waitEvent('Page.loadEventFired');
    await send('Page.navigate', { url: BASE + '/' }); await nav; await sleep(500);
    const title = await ev('document.title');
    ok(/输电塔结构辅助设计验证台/.test(title), '标题=' + title);
    const chip = await ev("document.getElementById('engineChip').textContent");
    ok(/服务在线/.test(chip), '内核徽章=' + chip);
    ok(await ev("document.querySelectorAll('.source-card').length") === 4, '来源卡=4');
    ok(await ev("document.querySelector('#declGrid [data-key=section_id]').options.length") >= 5, '截面下拉来自 /api/schema');
    ok(await ev("document.getElementById('panel-1').classList.contains('hidden')") === false, '初始 Step1');

    console.log('=== E2E-2 拒绝态：混凝土计算书 ===');
    await ev("document.querySelector('[data-source=design_book]').click()");
    await sleep(150);
    ok(await ev("document.getElementById('panel-2').classList.contains('hidden')") === false, '进入 Step2');
    // 注入一份混凝土梁文本到文件状态并触发验收
    await ev("S.fileText='钢筋混凝土简支梁 C30，HRB300配筋，跨度6m，均布荷载20kN/m'; S.fileName='梁计算书.txt'; void 0;");
    await ev("document.getElementById('toVerify').click()");
    for (let i = 0; i < 30; i++) { if (await ev("document.getElementById('panel-3').classList.contains('hidden') === false")) break; await sleep(200); }
    const bannerCls = await ev("document.getElementById('verdictBanner').className");
    ok(/fail/.test(bannerCls), '混凝土梁 → 验收失败态');
    ok(await ev("document.getElementById('toConfig').classList.contains('hidden')"), '拒绝后「进入配置」按钮被锁死');
    ok(await ev("document.querySelectorAll('#rejectBox .reject-item').length") > 0, '显示拒绝理由清单');

    console.log('=== E2E-3 通过态：输电塔计算书 ===');
    await ev("S.fileText='格构式输电塔，柱身四棱台，横担四棱锥，塔身高度600mm，竹杆930×3×3.0，弹性模量6GPa，密度0.8g/cm3，顺纹抗拉60MPa，顺纹抗压30MPa，4颗螺钉'; S.fileName='塔计算书.txt'; void 0;");
    await ev("document.getElementById('toVerify').click()");
    for (let i = 0; i < 30; i++) { if (await ev("document.getElementById('verdictBanner').className.indexOf('pass')>=0")) break; await sleep(200); }
    const bannerCls2 = await ev("document.getElementById('verdictBanner').className");
    ok(/pass/.test(bannerCls2), '输电塔 → 验收通过态');
    ok(await ev("document.getElementById('toConfig').classList.contains('hidden')") === false, '通过后「进入配置」按钮解锁');

    console.log('=== E2E-4 配置→验算 ===');
    await ev("document.getElementById('toConfig').click()"); await sleep(150);
    ok(await ev("document.getElementById('panel-4').classList.contains('hidden')") === false, '进入 Step4 配置');
    await ev("document.querySelector('[data-case=level2_6kg_asym]').click()");
    await ev("document.getElementById('runSolve').click()");
    for (let i = 0; i < 40; i++) { if (await ev("document.getElementById('panel-5').classList.contains('hidden') === false")) break; await sleep(200); }
    ok(await ev("document.getElementById('panel-5').classList.contains('hidden') === false"), '验算完成进入 Step5');
    const defl = await ev("document.querySelector('#ledgerBody .kv-row .v').textContent");
    ok(Math.abs(Number(defl.replace(/[^\d.]/g,'')) - 0.53864) < 1e-3, '挠度=' + defl + '（服务端真算，二级不对称）');
    ok(await ev("document.querySelectorAll('.lamp').length") === 6, '判据灯=6');
    ok(await ev("document.querySelector('.lamp.fail') !== null"), '存在失败判据灯（C-3 失稳）');
    const lineN = await ev("document.querySelectorAll('#towerSvg line').length");
    ok(lineN >= 50, 'SVG 杆件线=' + lineN);
    ok(await ev("document.querySelectorAll('#towerSvg polygon').length") >= 2, 'SVG 挂点三角标记≥2');

    console.log('=== E2E-5 交互切换 ===');
    await ev("document.querySelector('[data-view=front]').click()"); await sleep(120);
    ok(await ev("document.querySelectorAll('#towerSvg line').length") >= 50, '正视视图切换后仍渲染杆件');
    await ev("document.querySelector('.lt[data-tab=compare]').click()"); await sleep(120);
    ok(await ev("document.querySelectorAll('#ledgerBody table tbody tr').length") === 4, '双维度对照=4 行');
    await ev("document.getElementById('aboutBtn').click()"); await sleep(120);
    ok(await ev("document.getElementById('aboutDrawer').classList.contains('hidden')") === false, '术语抽屉可打开');

    console.log('\n=== 结论 ===', fail.length ? fail.length + ' 项失败' : '全部通过');
    if (fail.length) process.exitCode = 1;
  } catch (e) { console.error('E2E 异常:', e.message); process.exitCode = 1; }
  finally { if (ws) ws.close(); chrome.kill('SIGTERM'); srv.kill('SIGTERM'); }
})();
