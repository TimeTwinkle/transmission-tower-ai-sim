/* =====================================================================
 * server/agent/default-llm.js — 默认 LLM「斜撑」：非对称解包托管模型配置
 * ---------------------------------------------------------------------
 * 背景（H 型 + 密钥斜撑 架构的「斜撑·下行」半边）：
 *   · 你（维护方）把默认 LLM 配置（base_url / model / api_key）用**非对称**方式
 *     加密成密文 default.llm.enc，连同**公开钥 public.key** 一起放进仓库。
 *   · 仓库里没有可还原明文的钥匙：private.pem 只在部署/本机环境，绝不入库。
 *   · Node 启动时用 private.pem 解包，得到「默认 LLM」作为兜底模型——
 *     用户没配自己的 LLM 时也能跑（任务必达），配了就优先用用户的。
 *
 * 红线（安全边界）：
 *   · public.key / default.llm.enc 可入库；private.pem 与任何含真 key 的文件不入库。
 *   · 真 key 只活在 Node 进程内存，不回显 /api/agent/capabilities、不下发浏览器、不写日志。
 *   · 没配 private.pem / 没启用 TOWER_DEFAULT_LLM 时，默认通道整体不参与，
 *     显式返回 DEFAULT_LLM_DISABLED，绝不伪造默认模型输出。
 *
 * 加密形态（与 tools/encrypt-default-llm.js 配套，零外部依赖）：
 *   · 算法：RSA-2048 + PKCS1 v1.5（Node crypto 原生，无需 openssl 二进制）
 *   · public.key  = PEM 公钥（RSA）
 *   · private.pem = PEM 私钥（RSA）—— 仅部署/本机持有
 *   · default.llm.enc = base64( RSA 公钥加密的 AES-256-GCM 会话密钥 )
 *                        + base64( iv ) + base64( gcm 密文+tag )
 *     即：外层 RSA 包「会话密钥」，内层 AES-GCM 包「配置 JSON」。
 * ===================================================================== */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { ROOT, str } = require('./env.js');

const VERSION = '2026-12-03.1';
const DEFAULT_DIR = path.join(ROOT, 'server', 'default-llm');
const ENC_NAME = 'default.llm.enc';      /* 密文：可入库 */
const PUB_NAME = 'public.key';           /* 公开钥：可入库 */
const PRIV_NAME = 'private.pem';         /* 私钥：绝不入库 */

/* 资产路径解析：.env 的 TOWER_DEFAULT_LLM_DIR 可覆盖目录，否则默认 server/default-llm/ */
function assetDir() {
  return str('TOWER_DEFAULT_LLM_DIR', '').trim() || DEFAULT_DIR;
}

function enabled() {
  return str('TOWER_DEFAULT_LLM', '0').trim() === '1';
}

/* 模式：static（默认，本地非对称密文解包）| dynamic（在线检测 Supabase，动态下发 VK）。
 * dynamic 模式下「密钥」不落仓库/本地文件，只要用户能访问到 Supabase 且检测通过，
 * 就按会话取到加密态的中转 key（default-llm），取不到则静默退场走规则基线。 */
function mode() {
  return str('TOWER_DEFAULT_LLM_MODE', 'static').trim().toLowerCase() === 'dynamic' ? 'dynamic' : 'static';
}

/* dynamic 模式的网关端点：优先 env SUPABASE_FUNCTIONS_URL + /llm-gateway，否则由 SUPABASE_URL 拼。 */
function gatewayBase() {
  const fu = str('SUPABASE_FUNCTIONS_URL', '').replace(/\/+$/, '');
  if (fu) return fu + '/llm-gateway';
  const u = str('SUPABASE_URL', '').replace(/\/+$/, '');
  return u ? u + '/functions/v1/llm-gateway' : '';
}

/* dynamic 模式检测：GET llm-gateway 的 GET 健康端点（无需 VK）判断「能否访问到 Supabase」。
 * 通过后 VK 由调用方（model-provider）在发请求时从网关侧带——这里只回「网关可达 + 默认模型名」，
 * 不把真 K / VK 写进任何文件。 */
async function detectGateway() {
  const base = gatewayBase();
  if (!base) return { ok: false, code: 'GATEWAY_ENDPOINT_MISSING' };
  try {
    const r = await fetch(base, { method: 'GET', signal: AbortSignal.timeout(8000) });
    const t = await r.text();
    if (r.ok) {
      let note = null;
      try { note = JSON.parse(t) && JSON.parse(t).note; } catch { /* 忽略 */ }
      return { ok: true, base: base.replace(/\/+$/, ''), model: str('TOWER_DEFAULT_LLM_MODEL', 'default-llm'), note };
    }
    return { ok: false, code: 'GATEWAY_' + r.status, status: r.status };
  } catch (e) {
    return { ok: false, code: 'GATEWAY_UNREACHABLE', error: String(e && e.message || e) };
  }
}

function readPrivatePem(dir) {
  const p = path.join(dir, PRIV_NAME);
  if (!fs.existsSync(p)) return null;
  return fs.readFileSync(p, 'utf8');
}

/* 静态解包一次（带进程内缓存；密钥不进日志、不回显）。
 * 返回 { base_url, model, api_key, _source:'default-llm' } 或 null（未配/解包失败）。 */
let _cache = null;
function unpackedStatic() {
  if (_cache !== null) return _cache;
  let out = null;
  try {
    if (enabled() && mode() === 'static') {
      const dir = assetDir();
      const encPath = path.join(dir, ENC_NAME);
      const pubPath = path.join(dir, PUB_NAME);
      const priv = readPrivatePem(dir);
      const pub = fs.existsSync(pubPath) ? fs.readFileSync(pubPath, 'utf8') : null;
      if (priv && fs.existsSync(encPath) && pub) {
        const raw = fs.readFileSync(encPath);
        /* 文件按「base64(encKey) / base64(iv) / base64(cipher+tag)」三行存 */
        const lines = raw.toString('utf8').trim().split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        if (lines.length === 3) {
          const encKey = Buffer.from(lines[0], 'base64');
          const iv = Buffer.from(lines[1], 'base64');
          const blob = Buffer.from(lines[2], 'base64');
          /* 外层：RSA 私钥解出 AES 会话密钥 */
          const sessionKey = crypto.privateDecrypt({ key: priv, padding: crypto.constants.RSA_PKCS1_PADDING }, encKey);
          /* 内层：AES-256-GCM 解出配置 JSON */
          const d = crypto.createDecipheriv('aes-256-gcm', sessionKey, iv);
          d.setAuthTag(blob.slice(-16));
          const plain = Buffer.concat([d.update(blob.slice(0, -16)), d.final()]).toString('utf8');
          const cfg = JSON.parse(plain);
          if (cfg && typeof cfg.base_url === 'string' && typeof cfg.model === 'string' && typeof cfg.api_key === 'string') {
            out = { base_url: cfg.base_url.replace(/\/+$/, ''), model: cfg.model, api_key: cfg.api_key, _source: 'default-llm' };
          }
        }
      }
    }
  } catch (e) {
    out = null;
    if (process.env.TOWER_DEFAULT_LLM_DEBUG) console.error('[default-llm] 解包失败：' + e.message);
  }
  _cache = out;
  return out;
}

/* dynamic 模式：在线检测 + 动态下发。网关可达才返回配置；api_key 留空（发请求时由
 * model-provider 从环境变量 TOWER_DEFAULT_VK 或会话内取 VK 注入 Authorization），
 * 绝不把 VK 写进仓库/本地文件。 */
let _dynCache = null;
async function unpackedDynamic() {
  if (!enabled() || mode() !== 'dynamic') return null;
  if (_dynCache !== null) return _dynCache;
  let out = null;
  const probe = await detectGateway();
  if (probe.ok) {
    out = { base_url: probe.base, model: probe.model, api_key: '', _source: 'default-llm-gateway', dynamic: true };
  }
  _dynCache = out;
  return out;
}

/* 统一入口（model-provider 调用）：按模式取默认 LLM 配置。dynamic 走在线检测。 */
async function unpacked() {
  if (mode() === 'dynamic') return unpackedDynamic();
  return unpackedStatic();
}

function clearCache() { _cache = null; _dynCache = null; }

/** 对外能力描述：只回显「默认通道是否可用/来源」，绝不回显 api_key 真值。 */
function capabilities() {
  const up = _cache !== null ? _cache : unpackedStatic();
  return {
    ok: true,
    module: 'default-llm',
    version: VERSION,
    enabled: enabled(),
    mode: mode(),
    gateway: mode() === 'dynamic' ? { base: gatewayBase() || null, model: str('TOWER_DEFAULT_LLM_MODEL', 'default-llm') } : null,
    source: up ? 'default-llm（非对称解包托管默认配置）' : null,
    base_url: up ? up.base_url : (mode() === 'dynamic' ? (gatewayBase() || '<not configured>') : '<not available>'),
    model: up ? up.model : '<not available>',
    api_key_loaded: !!up,
    dir: assetDir(),
    note: mode() === 'dynamic'
      ? '动态下发：密钥不落仓库/本地文件，用户能访问到 Supabase 且网关检测通过时，按会话取加密态中转 key（default-llm）；取不到走规则基线。'
      : '默认 LLM 斜撑：仓库只含 public.key + default.llm.enc，private.pem 仅部署/本机持有；未启用或无解包时不参与，不伪造输出。',
  };
}

module.exports = {
  VERSION,
  unpacked, unpackedStatic, unpackedDynamic, detectGateway,
  clearCache, capabilities,
  enabled, mode, gatewayBase,
  /* 供 tools/encrypt-default-llm.js 复用同一套加密形态，保证解包端永远认得 */
  _internal: {
    DEFAULT_DIR, ENC_NAME, PUB_NAME, PRIV_NAME,
    assetDir, readPrivatePem,
  },
};
