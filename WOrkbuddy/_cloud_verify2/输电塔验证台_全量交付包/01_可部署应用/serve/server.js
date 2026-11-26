// serve/server.js — Node 薄层（可选第二壳）
// 职责单一：POST /solve → 子进程调用 python core/solve.py → 回传同一内核结果。
// 禁止在此文件重实现任何力学计算（需求书 §3.6 / §9.3）。零外部依赖，仅用 node: 内置模块。
'use strict';

const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const { execFile } = require('node:child_process');

const PORT = process.env.PORT || 3123;
const ROOT = path.resolve(__dirname, '..');
const SOLVER = path.join(ROOT, 'core', 'solve.py');
const PY = process.env.PYTHON || 'python';

function solveWithCore(params, cb) {
  const tmp = path.join(os.tmpdir(), `tower_in_${process.pid}_${Date.now()}.json`);
  const out = path.join(os.tmpdir(), `tower_out_${process.pid}_${Date.now()}.json`);
  fs.writeFileSync(tmp, JSON.stringify(params), 'utf8');
  execFile(PY, [SOLVER, '--input', tmp, '--out', out], { cwd: ROOT }, (err) => {
    let result;
    try { result = JSON.parse(fs.readFileSync(out, 'utf8')); }
    catch (e) { result = { error: '内核执行失败', detail: String(e), stderr: err && err.message }; }
    try { fs.unlinkSync(tmp); } catch {}
    try { fs.unlinkSync(out); } catch {}
    cb(result);
  });
}

const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  if (req.method === 'GET' && req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, shell: 'node-thin', core: 'python' }));
  }
  if (req.method === 'POST' && req.url === '/solve') {
    let body = '';
    req.on('data', c => body += c);
    req.on('end', () => {
      let params;
      try { params = JSON.parse(body); }
      catch (e) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'JSON 解析失败', detail: String(e) }));
      }
      solveWithCore(params, result => {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(result));
      });
    });
    return;
  }
  res.writeHead(404);
  res.end('not found');
});

if (require.main === module) {
  server.listen(PORT, '127.0.0.1', () => console.log(`tower solve API: http://127.0.0.1:${PORT}`));
}

module.exports = { server, solveWithCore };
