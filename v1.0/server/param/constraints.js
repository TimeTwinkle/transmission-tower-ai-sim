/* server/param/constraints.js
 * 约束对象与三态判定（v3 §6.10 定稿口径 · 全 A）
 *
 * 约束对象：{ key, op, value, unit, tol?, expr?, quote, evidence, source }
 *   op ∈ = / ≤ / < / ≥ / > / ± / [a,b] / null（关系未知）
 *   关系未知（null）→ 一律判「不可判定」，必须人工确认，绝不默认等号。
 * 判定三态：satisfied 满足 / exceeded 超限 / undecidable 不可判定
 * 多工况汇总：逐工况判定后取最不利（exceeded > undecidable > satisfied）。
 */
'use strict';

const OPS = ['=', '≤', '<', '≥', '>', '±', '[a,b]', null];
const RANK = { satisfied: 1, undecidable: 2, exceeded: 3 };

function toNumber(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/* 约束对象构造 + 校验；不合格直接抛错，不进判定层 */
function makeConstraint(input) {
  const raw = input || {};
  const it = Array.isArray(raw.value) ? raw.value : null;
  const c = {
    key: String(raw.key || ''),
    op: raw.op === undefined ? null : raw.op,
    value: it ? it.map(toNumber) : toNumber(raw.value),
    unit: raw.unit || null,
    tol: toNumber(raw.tol),
    quote: raw.quote || null,
    evidence: raw.evidence || null,
    source: raw.source || null,
  };
  if (raw.expr) c.expr = String(raw.expr);
  if (!c.key) throw new Error('约束缺 key');
  if (!OPS.includes(c.op)) throw new Error('约束 ' + c.key + ' 算子非法：' + String(c.op));
  if (c.op === '[a,b]') {
    if (!it || it.length !== 2 || it.some((x) => x == null)) throw new Error('约束 ' + c.key + ' 的 [a,b] 需要两个数值');
  } else if (c.op !== null && c.value == null && !c.expr) {
    throw new Error('约束 ' + c.key + ' 缺 value（或 expr）');
  }
  if (c.op === '±' && c.tol == null) throw new Error('约束 ' + c.key + ' 的 ± 缺 tol');
  return c;
}

/* 把约束折算成可比区间（约束自身单位）；无法折算返回 null */
function intervalOf(c) {
  if (c.op == null) return null;
  if (c.expr && c.value == null) return null;
  const v = c.value;
  switch (c.op) {
    case '=': return c.tol == null ? { lo: v, hi: v } : { lo: v - c.tol, hi: v + c.tol };
    case '≤': return { lo: -Infinity, hi: v };
    case '<': return { lo: -Infinity, hi: v, hiOpen: true };
    case '≥': return { lo: v, hi: Infinity };
    case '>': return { lo: v, loOpen: true, hi: Infinity };
    case '±': return c.tol == null ? null : { lo: v - c.tol, hi: v + c.tol };
    case '[a,b]': return { lo: Math.min(v[0], v[1]), hi: Math.max(v[0], v[1]) };
    default: return null;
  }
}

/* 单位换算统一走 normalize.js（其单位表来自 reference/units.json），懒加载避免循环依赖 */
function convertUnit(val, from, to) {
  if (!from || !to || from === to) return val;
  const { convert, normUnit } = require('./normalize.js');
  if (normUnit(from) === normUnit(to)) return val;
  return convert(val, from, to);
}

/**
 * 单条约束 × 单个设计值 → 三态。
 * design 可为数值，或 { value, unit }。
 */
function judge(c, design) {
  const base = { key: c.key, op: c.op, unit: c.unit, quote: c.quote };
  if (c.op == null) return Object.assign(base, { state: 'undecidable', reason: 'op_missing', need_confirm: true });
  const iv = intervalOf(c);
  if (!iv) return Object.assign(base, { state: 'undecidable', reason: c.expr && c.value == null ? 'expr_unresolved' : 'op_incomplete' });
  const dv = design != null && typeof design === 'object' ? design : { value: design, unit: c.unit };
  const actual = toNumber(dv.value);
  if (actual == null) return Object.assign(base, { state: 'undecidable', reason: 'value_missing', limit: c.value });
  const x = convertUnit(actual, dv.unit, c.unit);
  if (x == null) return Object.assign(base, { state: 'undecidable', reason: 'unit_mismatch', limit: c.value, actual });
  const loOk = iv.loOpen ? x > iv.lo : x >= iv.lo;
  const hiOk = iv.hiOpen ? x < iv.hi : x <= iv.hi;
  return Object.assign(base, {
    state: loOk && hiOk ? 'satisfied' : 'exceeded',
    limit: Array.isArray(c.value) ? c.value : c.value,
    actual: x,
    interval: [iv.lo === -Infinity ? null : iv.lo, iv.hi === Infinity ? null : iv.hi],
  });
}

/* 一组约束 × 一组设计值 → 逐条三态 */
function judgeSet(constraints, values) {
  const out = [];
  for (const c of constraints) out.push(judge(c, values ? values[c.key] : null));
  return out;
}

/**
 * 多工况汇总：逐工况判定，取最不利。
 * byCase = { L1: {key: value}, L2: {...} }
 */
function judgeAcrossCases(constraints, byCase) {
  const cases = Object.keys(byCase || {});
  return constraints.map((c) => {
    const per = cases.map((lc) => ({ case: lc, ...judge(c, byCase[lc] ? byCase[lc][c.key] : null) }));
    let worst = per[0];
    for (const p of per) if ((RANK[p.state] || 0) > (RANK[worst.state] || 0)) worst = p;
    return { key: c.key, state: worst.state, worst_case: worst.case, per_case: per };
  });
}

/* 归一组行 → 约束对象数组（算子未知一律 null，交给人工确认） */
function fromNormalizedRows(rows) {
  return (rows || [])
    .filter((r) => r && r.field_id && r.status === 'active')
    .map((r) => makeConstraint({
      key: r.field_id,
      op: null,
      value: r.value,
      unit: r.unit_out || null,
      quote: r.key,
      evidence: 'DECLARED',
      source: 'normalize:' + (r.dim || 'unknown'),
    }));
}

module.exports = { OPS, makeConstraint, intervalOf, judge, judgeSet, judgeAcrossCases, fromNormalizedRows };
