/* _upload_e2e.js — 真实浏览器文件选择上传 docx 的 CDP 端到端测试。
 * 用 DOM.setFileInputFiles 走真实 <input type=file> → change → handleFile → /api/intake/extract。
 */
'use strict';
const { spawn } = require('node:child_process');
const path = require('node:path');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://127.0.0.1:3208';
const CDP_PORT = 9342;
const DOCX = path.resolve('..', '参考材料_MACA', '勒勒车计算书.docx');
const TXT = path.resolve('data', 'cases', 'tower_sample.txt');
const fs = require('node:fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function targets() { return (await fetch('http://127.0.0.1:' + CDP_PORT + '/json')).json(); }

// 造一份合规输电塔 txt 供 UI 测试
fs.writeFileSync(TXT, '# 竹质输电塔结构计算书\n结构类型：格构式输电塔，柱身四棱台，横担四棱锥。\n塔身高度600mm，截面竹杆930×3×3.0，弹性模量6GPa，材料密度0.8g/cm3。\n', 'utf8');

(async () => {
  const srv = spawn(process.execPath, ['server/index.js'], {
    cwd: process.cwd(), env: { ...process.env, PORT: '3208', HOST: '127.0.0.1' }, stdio: 'ignore',
  });
  for (let i = 0; i < 40; i++) { try { if ((await fetch(BASE + '/api/health')).ok) break; } catch (_) {} await sleep(150); }
  const chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--remote-debugging-port=' + CDP_PORT,
    '--user-data-dir=C:/Users/TimeTwinkle/AppData/Local/Temp/cdp-upload-test',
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
    await send('Page.enable'); await send('Runtime.enable'); await send('DOM.enable');
    const nav = waitEvent('Page.loadEventFired');
    await send('Page.navigate', { url: BASE + '/' }); await nav; await sleep(400);

    console.log('=== UI 上传 DOCX ===');
    await ev("document.querySelector('[data-source=design_book]').click()");
    await sleep(150);
    const { root } = await send('DOM.getDocument');
    const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#fileInput' });
    ok(!!nodeId, '找到 #fileInput');
    await send('DOM.setFileInputFiles', { nodeId, files: [DOCX] });
    // 等 handleFile 完成（base64 上传 + 服务端解压）
    for (let i = 0; i < 50; i++) {
      const txt = await ev("S.fileText ? S.fileText.length : 0");
      if (txt > 500) break;
      await sleep(200);
    }
    const len = await ev("S.fileText ? S.fileText.length : 0");
    ok(len > 500, `DOCX 经真实文件选择后解出正文 ${len} 字`);
    ok(await ev("document.querySelector('#fileList .file-badge')?.textContent.includes('已读取')"), '文件行显示「已读取」');
    ok(await ev("!document.getElementById('toast').classList.contains('hidden') && /读取失败/.test(document.getElementById('toast').textContent)") === false, '无读取失败提示');

    console.log('=== UI 上传 TXT（合法输电塔）→ 验收通过 ===');
    await ev("document.getElementById('fileInput').value=''; void 0;");
    const { nodeId: nodeId2 } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#fileInput' });
    await send('DOM.setFileInputFiles', { nodeId: nodeId2, files: [TXT] });
    for (let i = 0; i < 50; i++) { const t = await ev("S.fileName === 'tower_sample.txt'"); if (t) break; await sleep(150); }
    ok(await ev("S.fileName === 'tower_sample.txt'"), 'TXT 文件名进入状态');
    await ev("document.getElementById('toVerify').click()");
    for (let i = 0; i < 40; i++) { if (await ev("document.getElementById('panel-3').classList.contains('hidden') === false")) break; await sleep(200); }
    const cls = await ev("document.getElementById('verdictBanner').className");
    ok(/pass/.test(cls), 'UI 链路：上传→验收通过');
  } catch (e) {
    ok(false, '异常: ' + e.stack);
  } finally {
    if (ws) ws.close();
    chrome.kill('SIGTERM'); srv.kill('SIGTERM');
  }
  console.log('\n结论:', fail.length ? fail.length + ' 项失败' : '全部通过');
  process.exit(fail.length ? 1 : 0);
})();
