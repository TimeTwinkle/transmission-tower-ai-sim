/* tools/derive-case-params.js
 * 从真实证据推导内置案例参数 —— 不人工填写任何数值。
 * 输入：server/data/param/field_registry_v1.json（真实 LLM 解读归纳）
 * 输出：server/data/cases/hehai-2026-tower/derived_params.json
 * 用法：node tools/derive-case-params.js
 *
 * 边界：推导不出来就是推导不出来，写成 null 并进 missing，绝不补默认值。
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { runRegistry } = require('../server/param/normalize');

const ROOT = path.resolve(__dirname, '..');
const REG = path.join(ROOT, 'server', 'data', 'param', 'field_registry_v1.json');
const OUT_DIR = path.join(ROOT, 'server', 'data', 'cases', 'hehai-2026-tower');
const OUT = path.join(OUT_DIR, 'derived_params.json');

const registry = JSON.parse(fs.readFileSync(REG, 'utf-8'));
const report = runRegistry(registry);

const params = [];
const seen = new Set();
for (const r of report.rows) {
  if (!r.field_id) continue;
  if (r.status !== 'active' && r.status !== 'candidate') continue;
  if (seen.has(r.field_id)) continue;
  seen.add(r.field_id);
  params.push({
    field_id: r.field_id,
    name_cn: r.field_name,
    dim: r.dim,
    status: r.status,
    value: r.value == null ? null : r.value,
    text: r.text && !/^[\d.\s]+$/.test(r.text) ? r.text : '',
    unit: r.unit_out || '',
    quote: r.key.replace(/\n/g, ' '),
    source: 'llm_requirement_sample.json',
    score: r.score,
    flags: r.flags || [],
    evidence: r.evidence || []
  });
}

const derivedIds = new Set(params.map((p) => p.field_id));
const missing = [];
for (const r of report.rows) {
  if (r.status === 'pending' || r.status === 'rejected') missing.push({ key: r.key, reason: r.reason });
}

const out = {
  schema: 'case_derived_params',
  version: '1.0',
  case_id: 'hehai-2026-tower',
  generated_at: new Date().toISOString(),
  provenance: {
    derived_from: 'server/data/evidence/llm_requirement_sample.json',
    registry: 'server/data/param/field_registry_v1.json',
    normalizer: 'server/param/normalize.js',
    note: '全部数值由 NODE 规范化层从真实解读样本推导，未人工填写；未推导出的项保持缺失。'
  },
  counts: {
    params: params.length,
    active: params.filter((p) => p.status === 'active').length,
    candidate: params.filter((p) => p.status === 'candidate').length,
    with_value: params.filter((p) => p.value != null).length,
    missing: missing.length
  },
  params,
  missing
};

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(out, null, 2), 'utf-8');

console.log('[derive-case] 推导参数', params.length, '项（active', out.counts.active, '/ candidate', out.counts.candidate,
  '/ 有值', out.counts.with_value, '）· 未推导', missing.length);
for (const p of params) {
  console.log('  ', p.field_id, '=', p.value == null ? (p.text ? '"' + p.text + '"' : '—') : p.value, p.unit, '←', p.quote.slice(0, 28));
}
console.log('[derive-case] 已写入', path.relative(ROOT, OUT));
