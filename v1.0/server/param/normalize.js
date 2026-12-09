/* server/param/normalize.js
 * NODE 规范化层 · 把脏 key 映射到标准字段（0 token）
 * ---------------------------------------------------------------------
 * 输入：field_registry_v1.json（真实 LLM 样本归纳出的句子碎片）
 * 输出：每条 key 的裁定 —— active / candidate / pending / rejected + 理由
 *
 * 做的事
 *   1) cleanKey      去编号、去换行、去噪声标点，保留 × 与量纲符号
 *   2) matchAliases  逐字段别名最长命中
 *   3) 量纲校验      可换算则换算；换算不了先按原单位查硬区间
 *   4) 打分          NODE 阶段：0.75 关键词 + 0.25 量纲；融合阶段见 §6.6
 *   5) 裁定          τ_active 0.62 / τ_candidate 0.35，区间外直接拒
 *   6) 解释          每条 pending 都要能说清"为什么不收"，且给最接近的候选
 *
 * 不做的事（明确边界）
 *   · 不发明字段：字段集只来自 field-library.js
 *   · 不做常识补值：值只来自原文，缺就是缺
 *   · 不吞冲突：同一字段多值 → 并列留证，交人裁决
 * --------------------------------------------------------------------- */
'use strict';

const { FIELDS, byId, stats: libStats } = require('./field-library');

const TAU_ACTIVE = 0.62;
const TAU_CANDIDATE = 0.35;

/* ---------------- 1. 单位（唯一真源：data/reference/units.json） ---------------- */
const UNITS = require('../data/reference/units.json');
const UNIT_ALIAS = UNITS.aliases || {};
/* 换算到基准单位：length→mm，mass→kg，force→N，stress→MPa，time→s */
const UNIT_FACTOR = {};
for (const [t, table] of Object.entries(UNITS.conversions || {})) {
  for (const [u, k] of Object.entries(table)) UNIT_FACTOR[u] = { t, k };
}

function normUnit(u) {
  const raw = String(u == null ? '' : u).trim().toLowerCase().replace(/\s+/g, '');
  if (!raw) return '';
  if (UNIT_ALIAS[raw]) return UNIT_ALIAS[raw];
  return raw.replace(/²/g, '2').replace(/³/g, '3');
}

function convert(v, from, to) {
  const a = UNIT_FACTOR[normUnit(from)];
  const b = UNIT_FACTOR[normUnit(to)];
  if (!a || !b) return null;
  if (a.t !== b.t) return null;
  return (v * a.k) / b.k;
}

function sameUnit(a, b) {
  return normUnit(a) === normUnit(b);
}

/* 观测单位能否落到字段的任一可接受单位：可同型换算即算"对得上" */
function unitCompatible(observed, field) {
  const o = normUnit(observed);
  if (!o || !field.units.length) return null;
  for (const u of field.units) {
    if (normUnit(u) === o) return 1;
    if (convert(1, o, u) != null) return 1;
  }
  return 0;
}

/* ---------------- 2. 清洗 ---------------- */
function cleanKey(raw) {
  let s = String(raw == null ? '' : raw);
  s = s.replace(/[\r\n\t]+/g, '');
  s = s.replace(/^[\s（(]*(?:\d{1,2})[）)]/, '');      // （1） 开头
  s = s.replace(/[\s（(]+\d{1,2}[）)]/g, '');            // 句中 （1）
  s = s.replace(/^\d{1,2}[.、)）]/, '');                 // 1. 1、1)
  s = s.replace(/^[0-9]+[）)]/, '');                     // 0）
  s = s.replace(/[：:；;，,。、"'"'']/g, '');
  s = s.replace(/\s+/g, '');
  return s;
}

function matchAliases(clean) {
  const hit = [];
  for (const f of FIELDS) {
    let best = 0, hitCount = 0, at = -1;
    for (const a of f.aliases) {
      const al = String(a).toLowerCase();
      if (!al) continue;
      const idx = clean.toLowerCase().indexOf(al);
      if (idx >= 0) {
        hitCount += 1;
        if (al.length > best) { best = al.length; at = idx; }
      }
    }
    if (best > 0) hit.push({ field: f, aliasLen: best, hitCount, at });
  }
  return hit;
}

/* ---------------- 3. 打分 ---------------- */
function scoreCandidate(clean, row, hit) {
  const f = hit.field;
  const len = Math.max(1, clean.length);
  let kw = 0.6 + 0.4 * (hit.aliasLen / len) + Math.min(0.1, 0.05 * (hit.hitCount - 1));
  kw = Math.min(1, kw);
  const unitOk = unitCompatible(row.unit, f);
  const dimMatch = f.dim === row.dim ? 0.05 : 0;
  const s = (unitOk == null ? kw : 0.75 * kw + 0.25 * unitOk) + dimMatch;
  return { kw: Number(kw.toFixed(3)), unitOk, dimMatch, score: Number(Math.min(1, s).toFixed(3)) };
}

/* ---------------- 4. 数值与硬区间 ---------------- */
function inRange(v, range) {
  if (!range || v == null || !Number.isFinite(v)) return null;
  return v >= range[0] && v <= range[1];
}

function resolveValue(row, field) {
  const raw = row.samples && row.samples.length ? String(row.samples[0]) : '';
  const flags = [];
  /* 文书字段（无标准量纲）：只留原文，不造数值 */
  if (!field.unit) return { value: null, text: raw, unit_in: row.unit || '', unit_out: '', flags };
  const num = Number(String(raw).replace(/[^\d.eE+-]/g, ''));
  if (!raw || !Number.isFinite(num)) {
    return { value: null, text: raw, unit_in: row.unit || '', unit_out: field.unit, flags };
  }
  let value = num, unitOut = field.unit;
  if (row.unit && !sameUnit(row.unit, field.unit)) {
    const conv = convert(num, row.unit, field.unit);
    if (conv == null) {
      flags.push('unit_type_mismatch');
    } else if (inRange(conv, field.hard_range) === false && inRange(num, field.hard_range) === true) {
      flags.push('unit_suspect');           // 量纲标签可疑：按原值保留，标记待人工确认
      value = num; unitOut = row.unit;
    } else {
      value = Number(conv.toFixed(6));
    }
  }
  const ok = inRange(value, field.hard_range);
  return { value, text: raw, unit_in: row.unit || '', unit_out: unitOut, range_ok: ok, flags };
}

/* 一条脏 key 里出现了两个以上量词 → 数值很可能不属于主字段，一律不给值 */
const QTY_CUES = ['重量', '质量', '直径', '厚度', '高度', '长度', '宽度', '间距', '数量', '时间'];
function multiQuantity(clean) {
  const seen = new Set();
  for (const c of QTY_CUES) if (clean.indexOf(c) >= 0) seen.add(c);
  return seen.size >= 2;
}

/* ---------------- 5. 单条裁定 ---------------- */
function normalizeKey(row) {
  const clean = cleanKey(row.key);
  const base = {
    dim: row.dim, key: row.key, cleaned: clean, unit: row.unit || '',
    samples: row.samples || []
  };
  if (clean.length < 2) {
    return Object.assign(base, { status: 'pending', reason: 'fragment', score: 0, suggest: [] });
  }
  const hits = matchAliases(clean).map((h) => Object.assign({}, h, scoreCandidate(clean, row, h)))
    .sort((a, b) => (b.score - a.score) || (b.aliasLen - a.aliasLen) || (a.at - b.at));

  if (!hits.length) {
    return Object.assign(base, { status: 'pending', reason: 'no_alias', score: 0, suggest: nearMiss(clean) });
  }

  const top = hits[0];
  const alts = hits.slice(1, 4).map((h) => ({
    field_id: h.field.id, field_name: h.field.name_cn, score: h.score
  }));

  let status = 'pending';
  if (top.score >= TAU_ACTIVE) status = 'active';
  else if (top.score >= TAU_CANDIDATE) status = 'candidate';

  const val = resolveValue(row, top.field);
  if (multiQuantity(clean)) {
    val.flags.push('multi_quantity');
    /* 量纲对得上，说明这个数值确实属于主字段；量纲对不上才必须空着 */
    if (top.unitOk !== 1) val.value = null;
    if (status === 'active') status = 'candidate';
  }
  if (status !== 'pending' && val.range_ok === false) status = 'rejected';

  const out = Object.assign(base, {
    status,
    field_id: top.field.id,
    field_name: top.field.name_cn,
    score: top.score,
    kw: top.kw,
    unit_ok: top.unitOk,
    value: val.value,
    text: val.text || '',
    unit_in: val.unit_in,
    unit_out: val.unit_out,
    range_ok: val.range_ok == null ? null : val.range_ok,
    flags: val.flags,
    evidence: top.field.evidence,
    alts
  });
  if (status === 'rejected') out.reason = 'out_of_range';
  else if (status === 'pending') out.reason = 'low_score';
  else if (val.flags.indexOf('multi_quantity') >= 0) out.reason = 'multi_quantity';
  else out.reason = '';
  return out;
}

/* 未命中时给出"最接近的候选"，保证 pending 可解释 */
function nearMiss(clean) {
  const scored = [];
  for (const f of FIELDS) {
    let best = 0;
    for (const a of f.aliases) {
      const al = String(a).toLowerCase();
      if (al.length < 2) continue;
      // 字符二元组重合度，仅用于"最接近"提示，不参与裁定
      let overlap = 0;
      for (let i = 0; i < al.length - 1; i++) if (clean.includes(al.slice(i, i + 2))) overlap += 1;
      best = Math.max(best, overlap / Math.max(1, al.length - 1));
    }
    if (best > 0.3) scored.push({ field_id: f.id, field_name: f.name_cn, sim: Number(best.toFixed(2)) });
  }
  return scored.sort((a, b) => b.sim - a.sim).slice(0, 3);
}

/* ---------------- 6. 整表跑一遍 ---------------- */
function runRegistry(registry) {
  const rows = [];
  for (const dim of Object.keys(registry.dims || {})) {
    for (const r of registry.dims[dim]) rows.push(normalizeKey(Object.assign({ dim }, r)));
  }

  const byField = {};
  for (const r of rows) {
    if (!r.field_id || (r.status !== 'active' && r.status !== 'candidate')) continue;
    const g = byField[r.field_id] || (byField[r.field_id] = { field_id: r.field_id, field_name: r.field_name, values: [], rows: 0 });
    g.rows += 1;
    g.values.push({ value: r.value, unit: r.unit_out, quote: r.key, dim: r.dim });
  }

  const conflicts = [];
  for (const id of Object.keys(byField)) {
    const g = byField[id];
    const uniq = new Set(g.values.filter((v) => v.value != null).map((v) => v.value + '|' + v.unit));
    if (uniq.size > 1) conflicts.push({ field_id: id, field_name: g.field_name, values: g.values });
  }

  /* 复合尺寸对：形如"300mm×"的碎片，去找同维度里最近的尺寸描述行 */
  const SIZE_CUE = /尺寸|底板|截面|规格/;
  const composites = [];
  const consumed = new Set();
  for (let i = 0; i < rows.length; i++) {
    const a = rows[i];
    if (!/×$/.test(String(a.key).trim()) || consumed.has(a)) continue;
    const cands = [rows[i - 1], rows[i + 1]].filter((r) => r && r !== a && r.dim === a.dim && !consumed.has(r));
    const mate = cands.find((c) => SIZE_CUE.test(String(c.key)));
    if (!mate) continue;
    consumed.add(a); consumed.add(mate);
    composites.push({ a: a.key, b: mate.key, hint: '疑似复合尺寸对（宽×高），需合并为一个尺寸' });
  }

  const count = (s) => rows.filter((r) => r.status === s).length;
  const totals = {
    rows: rows.length,
    active: count('active'),
    candidate: count('candidate'),
    pending: count('pending'),
    rejected: count('rejected'),
    coverage: Number(((count('active') + count('candidate')) / Math.max(1, rows.length)).toFixed(3)),
    active_coverage: Number((count('active') / Math.max(1, rows.length)).toFixed(3))
  };

  return {
    schema: 'field_normalize_report',
    version: '1.0',
    generated_at: new Date().toISOString(),
    source: 'server/data/param/field_registry_v1.json',
    library: libStats(),
    thresholds: { active: TAU_ACTIVE, candidate: TAU_CANDIDATE },
    totals,
    rows,
    by_field: byField,
    /* 抽取产物统一为约束对象数组：算子未知（op=null）→ 判定层必判「不可判定」，等人工确认 */
    constraints: require('./constraints.js').fromNormalizedRows(rows),
    conflicts,
    composites,
    pending: rows.filter((r) => r.status === 'pending' || r.status === 'rejected')
      .map((r) => ({ key: r.key, status: r.status, reason: r.reason, suggest: r.suggest || null, alts: r.alts || null }))
  };
}

module.exports = {
  TAU_ACTIVE, TAU_CANDIDATE,
  cleanKey, normUnit, convert, unitCompatible, matchAliases, scoreCandidate,
  normalizeKey, runRegistry
};
