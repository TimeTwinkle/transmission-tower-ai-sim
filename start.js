#!/usr/bin/env node
'use strict';
/* ================= 一键启动：Node 计算内核 + 四步流程前端 =================
 * 一个命令搞定，不需要分别启动前后端：
 *   node start.js          （PowerShell / Bash 通用）
 *   npm start              （等价）
 *
 * 服务本身同时提供静态页面与 /api/*，进程只有一个。
 * 浏览器自动打开流程第一步「要求解读」，四页按导航顺序串联：
 *   ① 要求解读 → ② 三维设计台 → ③ 生成器解剖 → ④ 原件逐页
 *
 * 可用环境变量覆盖：
 *   PORT            默认 8899
 *   PUBLIC_DIR      默认 single-source
 *   NO_BROWSER=1    只启动服务，不自动打开浏览器
 * ==================================================================== */
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');

const ROOT = __dirname;
/* --web：托管 1.0 React 构建包（web-v05/dist，单页应用 + SPA 回退），默认 8910；
 * 不带参数：沿用 single-source 多页静态（默认 8899）。 */
const WEB = process.argv.includes('--web');
const PORT = Number(process.env.PORT || (WEB ? 8910 : 8899));
const HOST = process.env.HOST || '127.0.0.1';
const BASE = `http://${HOST}:${PORT}`;

process.env.PORT = String(PORT);
if (WEB) {
  process.env.PUBLIC_DIR = process.env.PUBLIC_DIR || 'web-v05/dist';
  process.env.SPA_FALLBACK = process.env.SPA_FALLBACK || '1';
} else {
  process.env.PUBLIC_DIR = process.env.PUBLIC_DIR || 'single-source';
}

function openBrowser(url) {
  if (process.platform === 'win32') {
    spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
  } else if (process.platform === 'darwin') {
    spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
  } else {
    spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
  }
}

/* 预检：8899 上是否已有本项目的服务（校验 health 返回 tower-node-kernel，防误判其他程序） */
function probeExisting(ms) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (v) => { if (!settled) { settled = true; resolve(v); } };
    try {
      const req = http.get(`${BASE}/api/health`, (res) => {
        let body = '';
        res.on('data', (d) => { body += d; });
        res.on('end', () => done(body.includes('tower-node-kernel')));
        res.resume();
      });
      req.on('error', () => done(false));
      req.setTimeout(ms, () => { req.destroy(); done(false); });
    } catch (e) { done(false); }
  });
}

function waitReady(callback) {
  const deadline = Date.now() + 20000;
  function check() {
    const req = http.get(`${BASE}/api/health`, (res) => {
      res.resume();
      if (res.statusCode === 200) return callback();
      retry();
    });
    req.on('error', retry);
    req.setTimeout(1000, () => req.destroy());
  }
  function retry() {
    if (Date.now() > deadline) {
      console.error('[一键启动] 服务 20 秒内未就绪，请检查终端上方的错误信息。');
      return;
    }
    setTimeout(check, 250);
  }
  check();
}

function shutdown(child) {
  if (child && !child.killed) {
    child.kill(process.platform === 'win32' ? 'SIGTERM' : 'SIGINT');
  }
  process.exit(0);
}

async function main() {
  /* 已有本服务在跑：不重复启动，直接复用并打开界面 */
  if (await probeExisting(800)) {
    console.log(`[一键启动] 检测到 ${BASE} 已有本服务在运行，直接复用，不重复启动。`);
    console.log('[一键启动] 流程：① 要求解读（当前页） → ② 三维设计台 → ③ 生成器解剖 → ④ 原件逐页');
    if (process.env.NO_BROWSER !== '1') {
      openBrowser(BASE + '/');
      console.log('[一键启动] 已打开浏览器（流程第一步）。');
    }
    return;
  }

  console.log('[一键启动] 正在拉起 Node 计算内核（页面 + API 同一进程）…');
  const child = spawn(process.execPath, [path.join(ROOT, 'server', 'index.js')], {
    cwd: ROOT,
    env: process.env,
    stdio: 'inherit',
  });

  child.on('error', (e) => {
    console.error('[一键启动] 无法启动 Node 进程：' + e.message);
    process.exitCode = 1;
  });
  child.on('exit', (code, signal) => {
    if (code === 1 || signal) {
      console.error('[一键启动] 服务进程退出。若上方出现 EADDRINUSE，说明端口被其他程序占用：');
      console.error(`[一键启动]   改用其他端口：$env:PORT=9000; node start.js（PowerShell）`);
      process.exitCode = 1;
    }
  });

  process.on('SIGINT', () => shutdown(child));
  process.on('SIGTERM', () => shutdown(child));

  waitReady(() => {
    console.log(`[一键启动] 服务就绪 → ${BASE}`);
    console.log('[一键启动] 流程：① 要求解读（当前页） → ② 三维设计台 → ③ 生成器解剖 → ④ 原件逐页');
    if (process.env.NO_BROWSER !== '1') {
      openBrowser(BASE + '/');
      console.log('[一键启动] 已打开浏览器（流程第一步）。关闭本窗口即停止服务。');
    }
  });
}

main().catch((e) => {
  console.error('[一键启动] ' + (e && e.message ? e.message : String(e)));
  process.exitCode = 1;
});
