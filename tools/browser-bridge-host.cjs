/* browser-bridge-host.cjs — 保持 TRAE 原生浏览器桥接进程存活
 *
 * 背景：TRAE 的 browser-bridge.exe 在 stdin 关闭时会立即退出：
 *   "Server listening on TCP 127.0.0.1:19234" → "stdin closed, exiting"
 * 本脚本用 Node 的 spawn 保持 stdin 管道打开，桥接就能持续监听 19234。
 *
 * 用法：node tools/browser-bridge-host.cjs
 * 停止：Ctrl+C / 终止该 Node 进程（子进程会一起退出）
 */
'use strict';
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const candidates = [
  path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Trae CN', 'resources', 'app', 'modules', 'browser-bridge', 'browser-bridge.exe'),
  path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Trae CN', 'resources', 'app', 'modules', 'browser-bridge', 'browser-bridge'),
];
const exe = candidates.find((p) => p && fs.existsSync(p));
if (!exe) {
  console.error('找不到 TRAE browser-bridge.exe；请确认 Trae CN 安装路径。');
  process.exit(2);
}

const root = path.join(__dirname, '..');
const logDir = path.join(root, '.tmp');
fs.mkdirSync(logDir, { recursive: true });
const logPath = path.join(logDir, 'browser-bridge.log');
fs.writeFileSync(logPath, '', 'utf8');

function log(line) {
  const s = String(line).trimEnd();
  if (!s) return;
  fs.appendFileSync(logPath, s + '\n', 'utf8');
  console.log(s);
}

const child = spawn(exe, [], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
log(`[host] started bridge pid=${child.pid} exe=${exe}`);
child.stdout.on('data', (d) => log(d.toString()));
child.stderr.on('data', (d) => log(d.toString()));
child.on('exit', (code, signal) => {
  log(`[host] bridge exited code=${code} signal=${signal}`);
  process.exit(0);
});

/* 保持 stdin 打开；不写入任何内容 */
setInterval(() => { /* keep alive */ }, 1 << 30);

function shutdown() {
  try { child.stdin.end(); } catch (_) {}
  try { child.kill(); } catch (_) {}
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('exit', () => { try { child.kill(); } catch (_) {} });
