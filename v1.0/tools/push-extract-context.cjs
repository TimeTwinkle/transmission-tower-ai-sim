/* tools/push-extract-context.cjs — 把 L1 赛题上下文推送到 Supabase system_config（tower_extract_context）
 * ---------------------------------------------------------------------
 * 用法：node tools/push-extract-context.cjs [caseId]
 *   · 用 server/param/extract-context.js 从 reference/*.json + cases/<caseId>/values.json
 *     + load_cases.json 组装 L1 上下文（截面目录/材料体系/赛题包络/预计算算例/设计基准/荷载工况）；
 *   · 写入云端 system_config.tower_extract_context（存在则 PATCH，缺则 POST），云端 tower-extract
 *     请求体没带 context 时自动回退读它（见 index.ts 的 ctxSource 逻辑）。
 * 换赛题 = 改 reference/* 与 cases/* 后重跑本脚本，L0 契约与两端代码零改动。
 * 凭证：.env 的 SUPABASE_URL + SUPABASE_SECRET_KEY（仅本机运行，密钥不上云以外的任何地方）。
 * 回读校验：config_value 与本次推送 JSON 逐字一致才报 OK，防止 409/静默 no-op 假成功。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const { buildExtractContext } = require(path.join(ROOT, 'server', 'param', 'extract-context.js'));

function loadDotEnv() {
  const f = path.join(ROOT, '.env');
  const out = {};
  if (!fs.existsSync(f)) return out;
  fs.readFileSync(f, 'utf8').split(/\r?\n/).forEach((line) => {
    if (/^\s*#/.test(line) || !line.trim()) return;
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m) return;
    let v = m[2].trim();
    if ((v[0] === '"' && v.slice(-1) === '"') || (v[0] === "'" && v.slice(-1) === "'")) v = v.slice(1, -1);
    out[m[1]] = v;
  });
  return out;
}

(async () => {
  const env = { ...loadDotEnv(), ...process.env };
  const base = (env.SUPABASE_URL || '').replace(/\/+$/, '');
  const key = env.SUPABASE_SECRET_KEY || '';
  if (!base || !key) { console.error('FAIL: .env 缺 SUPABASE_URL / SUPABASE_SECRET_KEY'); process.exit(1); }
  const caseId = process.argv[2] || '';
  const ctx = buildExtractContext(ROOT, caseId);
  if (!ctx) { console.error('FAIL: 未组装出任何 L1 上下文（reference/cases 全缺）'); process.exit(1); }
  const jsonValue = JSON.stringify(ctx);
  const h = { apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' };
  const url = base + '/rest/v1/system_config';

  const chk = await (await fetch(url + '?config_key=eq.tower_extract_context&select=config_value', { headers: h })).json();
  const exists = Array.isArray(chk) && chk.length > 0;
  let r;
  if (exists) {
    r = await fetch(url + '?config_key=eq.tower_extract_context', {
      method: 'PATCH', headers: { ...h, Prefer: 'return=min' },
      body: JSON.stringify({ config_value: jsonValue, config_type: 'json',
        description: 'L1 赛题抽取上下文（shared/extract-vision-prompt.js buildSystemPrompt 注入；换赛题后重推）' }),
    });
    if (!r.ok) { console.error('FAIL: PATCH HTTP ' + r.status + ' ' + (await r.text()).slice(0, 200)); process.exit(1); }
  } else {
    r = await fetch(url, {
      method: 'POST', headers: { ...h, Prefer: 'return=min' },
      body: JSON.stringify({ config_key: 'tower_extract_context', config_value: jsonValue, config_type: 'json',
        description: 'L1 赛题抽取上下文（shared/extract-vision-prompt.js buildSystemPrompt 注入；换赛题后重推）' }),
    });
    if (!r.ok) { console.error('FAIL: POST HTTP ' + r.status + ' ' + (await r.text()).slice(0, 200)); process.exit(1); }
  }
  /* 回读校验（防止静默 no-op 假成功） */
  const chk2 = await (await fetch(url + '?config_key=eq.tower_extract_context&select=config_value', { headers: h })).json();
  const row2 = Array.isArray(chk2) ? chk2[0] : null;
  if (!row2 || String(row2.config_value) !== jsonValue) {
    console.error('FAIL: 回读不一致（未真正写入）'); process.exit(1);
  }
  console.log('OK: tower_extract_context 已' + (exists ? '更新（PATCH）' : '创建（POST）') + '（' + jsonValue.length + ' bytes，回读逐字一致）');
  console.log('  case:', ctx.case_id || '-', '| material_system:', ctx.material_system || '-',
    '| sections:', (ctx.sections || []).length, '| precomputed:', (ctx.precomputed || []).length,
    '| design_suggestion:', ctx.design_suggestion ? Object.keys(ctx.design_suggestion).join(',') : '-',
    '| load_cases:', (ctx.load_cases || []).length);
})().catch((e) => { console.error('FAIL:', e.message); process.exit(1); });
