/* 上传链路端到端测试：真实 docx/txt 字节 → extract 路由 → analyze 验收门 */
'use strict';
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const PORT = 3407;
const BASE = `http://127.0.0.1:${PORT}`;
const srv = spawn('node', ['server/index.js'], {
  cwd: process.cwd(), env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1' }, stdio: 'pipe',
});
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = [];
function ok(c, m) { console.log((c ? '  PASS ' : '  FAIL ') + m); if (!c) fails.push(m); }
function b64(file) { return fs.readFileSync(file).toString('base64'); }
async function post(route, body) {
  const r = await fetch(BASE + route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: r.status, data: await r.json() };
}

(async () => {
  await sleep(900);
  try {
    console.log('=== T1 真实 DOCX 上传解压 ===');
    const docxPath = path.resolve('..', '参考材料_MACA', '勒勒车计算书.docx');
    ok(fs.existsSync(docxPath), '参考 docx 存在');
    let r = await post('/api/intake/extract', { filename: '勒勒车计算书.docx', base64: b64(docxPath) });
    ok(r.status === 200, 'docx extract 返回 200');
    ok(!r.data.error && r.data.format === 'docx', 'format=docx');
    ok(r.data.text && r.data.text.length > 500, `解出正文 ${r.data.text?.length || 0} 字`);
    ok(r.data.text.includes('计算书'), '正文含「计算书」章节');

    console.log('=== T2 DOCX 解出文本进入验收门（勒勒车应被拒） ===');
    r = await post('/api/intake/analyze', {
      kind: 'design_book', text: r.data.text, filename: '勒勒车计算书.docx', declared: {},
    });
    ok(r.data.intake.verdict === 'rejected', '勒勒车 docx → 正确拒绝（非输电塔）');
    ok(r.data.intake.checks.some(c => c.id === 'structure_type' && !c.pass), '拒绝理由含结构类型不符');

    console.log('=== T3 输电塔 TXT 上传→验收通过 ===');
    const towerText = '# 竹质输电塔结构计算书\n结构类型：格构式输电塔，柱身四棱台，横担四棱锥。\n塔身高度600mm，截面竹杆930×3×3.0，弹性模量6GPa，材料密度0.8g/cm3。';
    r = await post('/api/intake/extract', { filename: '塔.txt', base64: Buffer.from(towerText, 'utf8').toString('base64') });
    ok(r.status === 200 && r.data.text === towerText, 'txt extract 原样返回');
    r = await post('/api/intake/analyze', { kind: 'design_book', text: r.data.text, filename: '塔.txt', declared: {} });
    ok(r.data.intake.verdict === 'accepted', '输电塔 txt → 通过');

    console.log('=== T4 非法格式/空文件拒绝 ===');
    r = await post('/api/intake/extract', { filename: 'x.exe', base64: Buffer.from('MZ').toString('base64') });
    ok(r.status === 400 && /暂不支持/.test(r.data.error), 'exe 拒绝并给理由');
    r = await post('/api/intake/extract', { filename: 'empty.docx', base64: '' });
    ok(r.status === 400, '空内容拒绝');

    console.log('=== T5 前端资源已更新 ===');
    const html = await (await fetch(BASE + '/')).text();
    const js = await (await fetch(BASE + '/app.js')).text();
    ok(js.includes('/api/intake/extract'), 'app.js 调用 extract 路由');
    ok(!js.includes('.docx 请先另存为'), 'app.js 无拒绝 docx 的旧提示');
  } catch (e) {
    ok(false, '异常: ' + e.stack);
  } finally {
    srv.kill('SIGTERM');
  }
  console.log('\n结论:', fails.length ? fails.length + ' 项失败' : '全部通过');
  process.exit(fails.length ? 1 : 0);
})();
