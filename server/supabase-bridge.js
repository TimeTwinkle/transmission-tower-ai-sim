/* =====================================================================
 * server/supabase-bridge.js — Node 侧 Supabase 接管（与前端集中模块同构）
 * ---------------------------------------------------------------------
 * · 直接 require('../shared/supabase-adapter.js')：同一份源码，
 *   toV2 / supaRoute / normalize* / probeHealth 与前端完全一致，杜绝三端分叉。
 *   （2026-12-16 移出工作空间：adapter 由 single-source/ 收编进 shared/，成为双端唯一真源）
 * · 服务端敏感密钥只从本地 .env（或环境变量）读取，仅存在于本进程内存，
 *   绝不下发浏览器、绝不写入仓库；/api/supabase/config 响应中也不回显。
 * · 提供 /api/supabase/* 代理端点，使「Node 范式」也能经服务端代跑云端函数，
 *   与前端「Supabase 范式」零密钥直调形成双端切换的服务端对应。
 * ===================================================================== */
'use strict';
const path = require('node:path');
const fs = require('node:fs');

const ROOT = path.resolve(__dirname, '..');
const A = require(path.join(ROOT, 'shared', 'supabase-adapter.js'));

/* 零依赖 .env 解析（项目不使用 dotenv） */
function loadDotEnv() {
  const f = path.join(ROOT, '.env');
  const out = {};
  if (!fs.existsSync(f)) return out;
  fs.readFileSync(f, 'utf8').split(/\r?\n/).forEach(function (line) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m || /^\s*#/.test(line)) return;
    let v = m[2].trim();
    if ((v[0] === '"' && v.slice(-1) === '"') || (v[0] === "'" && v.slice(-1) === "'")) v = v.slice(1, -1);
    out[m[1]] = v;
  });
  return out;
}

/* 环境变量优先于 .env；敏感密钥只在此处注入内存 */
const ENV = Object.assign({}, loadDotEnv(), process.env);
A.setSecretKey(ENV.SUPABASE_SECRET_KEY || ENV.SUPABASE_SERVICE_ROLE_KEY || '');
A.setAnonKey(ENV.SUPABASE_ANON_KEY || '');   /* legacy anon 从 .env 注入，不写死源码 */
if (ENV.SUPABASE_FUNCTIONS_URL) A.setFunctionsBase(ENV.SUPABASE_FUNCTIONS_URL);
if (ENV.SUPABASE_URL) A.config.url = ENV.SUPABASE_URL;

const SECRET_PRESENT = !!A.config.secretKey;

/* 公开配置：明确区分前端可用公开密钥与服务端敏感密钥 */
function publicConfig() {
  return {
    ok: true,
    project: A.config.project,
    ref: A.config.ref,
    region: A.config.region,
    url: A.config.url,
    functions_base: A.base(),
    module_version: A.VERSION,
    expect_version: A.config.expectVersion,
    keys: {
      publishable: A.config.publishableKey,
      legacy_anon: A.config.anonKey ? '<loaded from .env, not exposed>' : '<not configured>',
      secret: SECRET_PRESENT ? '<server-only: loaded from .env, never exposed>' : '<not configured>'
    },
    secret_loaded: SECRET_PRESENT,
    note: 'publishable / anon 为前端可用公开密钥（受网关/RLS 约束）；secret 仅服务端进程持有，不下发浏览器、不入库。',
    endpoints: [
      'GET  /api/supabase/config',
      'GET  /api/supabase/health',
      'GET  /api/supabase/probe',
      'POST /api/supabase/invoke   {fn, body, auth?}',
      'POST /api/supabase/solve    {payload, auth?}',
      'POST /api/supabase/route    {path, method?, payload?, auth?}'
    ]
  };
}

/* 统一处理器：返回 {code, body} 或 null（未命中） */
async function handle(method, p, body) {
  body = body || {};
  const m = String(method || 'GET').toUpperCase();

  if (p === '/api/supabase/config' && (m === 'GET' || m === 'HEAD')) {
    return { code: 200, body: publicConfig() };
  }

  if (p === '/api/supabase/health' && (m === 'GET' || m === 'HEAD')) {
    return A.sbGet('tower-solve/health', { auth: SECRET_PRESENT ? 'server' : null })
      .then(function (d) {
        return {
          code: 200,
          body: {
            ok: d.ok !== false, runtime: 'node→supabase', version: d.version,
            expect_version: A.config.expectVersion, zero_hardcode: d.zero_hardcode,
            core: d.core, project: A.config.ref, region: A.config.region,
            auth_mode: SECRET_PRESENT ? 'server-secret' : 'public-direct'
          }
        };
      })
      .catch(function (e) { return { code: 502, body: { ok: false, error: e.message } }; });
  }

  /* 8s + 重试探测（消除跨境抖动误报） */
  if (p === '/api/supabase/probe' && (m === 'GET' || m === 'HEAD')) {
    const r = await A.probeHealth();
    return { code: r.ok ? 200 : 502, body: Object.assign({ runtime: 'node→supabase' }, r) };
  }

  /* 通用函数直调（服务端可用 secret 鉴权） */
  if (p === '/api/supabase/invoke' && m === 'POST') {
    if (!body.fn) return { code: 400, body: { ok: false, error: '缺少 fn（Edge Function 名）' } };
    const auth = body.auth || (SECRET_PRESENT ? 'server' : null);
    return A.sbPost(String(body.fn), body.body || {}, { auth: auth })
      .then(function (d) { return { code: 200, body: d }; })
      .catch(function (e) { return { code: 502, body: { ok: false, error: e.message } }; });
  }

  /* 求解：走同一份 toV2 + 判据兼容层 */
  if (p === '/api/supabase/solve' && m === 'POST') {
    const auth = body.auth || (SECRET_PRESENT ? 'server' : null);
    return A.supaRoute('/api/solve', 'POST', body.payload || body, { auth: auth })
      .then(function (d) { return { code: 200, body: d }; })
      .catch(function (e) { return { code: 502, body: { ok: false, error: e.message } }; });
  }

  /* 路由转发：把任意 /api/* 契约映射为 Supabase Edge Functions */
  if (p === '/api/supabase/route' && m === 'POST') {
    const auth = body.auth || (SECRET_PRESENT ? 'server' : null);
    return A.supaRoute(body.path, String(body.method || 'POST').toUpperCase(), body.payload || {}, { auth: auth })
      .then(function (d) { return { code: 200, body: d }; })
      .catch(function (e) { return { code: 502, body: { ok: false, error: e.message } }; });
  }

  return null;
}

module.exports = {
  VERSION: A.VERSION,
  adapter: A,
  publicConfig: publicConfig,
  handle: handle,
  secretLoaded: SECRET_PRESENT
};
