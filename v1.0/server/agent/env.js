/* =====================================================================
 * server/agent/env.js — 零依赖配置读取（能力层专用）
 * ---------------------------------------------------------------------
 * · 与 server/supabase-bridge.js 同一套 .env 解析规则，不引入 dotenv。
 * · 模型 / 图片解析的真实凭证只从本地 .env 或进程环境注入内存，
 *   绝不写入源码、绝不回显到 /api/agent/capabilities 响应、绝不下发浏览器。
 * ===================================================================== */
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');

function loadDotEnv() {
  const f = path.join(ROOT, '.env');
  const out = {};
  if (!fs.existsSync(f)) return out;
  fs.readFileSync(f, 'utf8').split(/\r?\n/).forEach(function (line) {
    if (/^\s*#/.test(line) || !line.trim()) return;
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m) return;
    let v = m[2].trim();
    if ((v[0] === '"' && v.slice(-1) === '"') || (v[0] === "'" && v.slice(-1) === "'")) v = v.slice(1, -1);
    out[m[1]] = v;
  });
  return out;
}

/* 进程环境优先于 .env */
const ENV = Object.assign({}, loadDotEnv(), process.env);

function str(k, dflt) { const v = ENV[k]; return (v == null || v === '') ? (dflt || '') : String(v); }
function int(k, dflt) { const n = Number.parseInt(str(k, ''), 10); return Number.isFinite(n) && n > 0 ? n : dflt; }

module.exports = { ROOT, ENV, loadDotEnv, str, int };
