/* composite.js — 复核校验线（复合校验 · §19.14 G4 全链路）
 * ---------------------------------------------------------------------
 * 定位：上传约束文件/CAD → 原文主张(claims) → 独立复算(内核 × 各工况) → 比对报告。
 *       这是"复核计算"（R1 线）的后端核心：拿"文件里说的"去对"内核算出的"。
 *
 * 两类主张，两种比法（口径 §16.3 三态）：
 *   数值一致性  claimed value（无算子）  vs 复算值   → confirmed / corrected / undecidable
 *                容差 2%（与 constraint.verifyClaims 同口径）
 *   约束判定    claimed op+value（≤/≥/=/区间）vs 复算值 → satisfied / exceeded / undecidable
 *                复用 param/constraints.js 的 makeConstraint + judge
 *
 * 红线：
 *   · 复算值一律来自内核实算，不来自 LLM/文件（文件值只是"主张"）
 *   · 不认识的字段 → undecidable（unmapped），不猜
 *   · 缺 material/structure → 不猜不补（由调用方 400，不在本模块硬塞默认值）
 *
 * 零 IO/网络/DOM。纯函数，可单测；Supabase 侧同源逻辑可拷进 tower-solve 子路由。
 * =================================================================== */
'use strict';

const constraints = require('../param/constraints.js');
const loadcases = require('../core/loadcases.js');
const VERSION = '2026-11-30.1';

/* 主张字段 → 复算值键（别名归一；对不上 → unmapped → undecidable） */
const COMPUTED_KEY = {
  'deflection_mm': 'deflection_mm', 'max_disp_mm': 'deflection_mm', 'deflection': 'deflection_mm', 'disp': 'deflection_mm',
  'member_stress_MPa': 'member_stress_MPa', 'stress_MPa': 'member_stress_MPa', 'stress': 'member_stress_MPa',
  'max_axial_N': 'member_stress_MPa', // 轴力主张按应力对照（单位不同 → 调用方应先归一）
  'top_sway_mm': 'top_sway_mm', 'sway': 'top_sway_mm',
  'min_foot_FZ_N': 'min_foot_FZ_N', 'reaction': 'min_foot_FZ_N',
  'pullout_capacity_N': 'pullout_capacity_N',
  'node_count': 'node_count', 'bar_count': 'bar_count',
  'total_mass_g': 'total_mass_g', 'mass_g': 'total_mass_g',
};
const CRIT_ID = ['C-1', 'C-2', 'C-3', 'C-4', 'C-5', 'C-6'];
const TOL = 0.02; // 数值一致性容差 2%

function keyOf(claim) {
  const k = String((claim && (claim.field_id || claim.key || claim.id)) || '').trim();
  return k;
}
function isCrit(k) { return CRIT_ID.includes(k); }
function mapComputedKey(k) {
  const lk = String(k || '').toLowerCase();
  if (COMPUTED_KEY[k]) return COMPUTED_KEY[k];
  if (COMPUTED_KEY[lk]) return COMPUTED_KEY[lk];
  return null;
}

/**
 * 复核主流程。
 * @param {Object} o
 * @param {Array}  [o.claims]   原文主张 [{key/field_id, value, op?, unit?, quote?}]
 * @param {Object} [o.computed] 复算值表（由调用方跑内核后聚合）：
 *   { responses:{deflection_mm,member_stress_MPa,top_sway_mm,...}, criteria:[{id,pass,ratio}],
 *     model_meta?:{nodes,bars} }
 * @returns {{ok, rows, summary, note}}
 *   rows 每项 { key, type:'consistency'|'constraint', claimed, op?, computed, state, delta?, note }
 *   summary { total, confirmed, corrected, undecidable, satisfied, exceeded, worst }
 */
function runComposite(o, computed) {
  const claims = Array.isArray(o && o.claims) ? o.claims : [];
  const c = computed || {};
  const rows = [];
  const summary = { total: claims.length, confirmed: 0, corrected: 0, undecidable: 0, satisfied: 0, exceeded: 0, worst: null };

  claims.forEach(raw => {
    const k = keyOf(raw);
    const value = raw && raw.value;
    const op = raw && raw.op;
    const hasOpField = !!(raw && 'op' in raw); // 显式 op（含 null）→ 约束判定分支

    if (hasOpField && op == null) {
      /* 显式 op=null → 关系未知（§16.2/16.3：不得默认"="）→ 单列不可判定 */
      const ck0 = isCrit(k) ? null : mapComputedKey(k);
      const actual0 = isCrit(k) ? (((c.criteria || []).find(x => x.id === k) || {}).ratio)
        : (ck0 && c.responses && c.responses[ck0] != null ? c.responses[ck0] : null);
      rows.push({ key: k, type: 'constraint', claimed: value, op: null, computed: actual0,
        state: 'undecidable', note: '算子未知（op=null）· §16.3 不默认等号 · 需人工确认关系' });
      summary.undecidable++;
      return;
    }

    if (hasOpField) {
      /* 约束判定：claimed 的算子+阈值 vs 复算值 */
      let cObj;
      try { cObj = constraints.makeConstraint({ key: k, op, value, unit: raw.unit || null, quote: raw.quote || null }); }
      catch (e) {
        rows.push({ key: k, type: 'constraint', claimed: value, op, computed: null, state: 'undecidable', note: '主张算子/值非法：' + e.message });
        summary.undecidable++;
        return;
      }
      const ck = mapComputedKey(k);
      const actual = isCrit(k)
        ? ((c.criteria || []).find(x => x.id === k) || {}).ratio
        : (ck && c.responses && c.responses[ck] != null ? c.responses[ck] : null);
      const j = constraints.judge(cObj, actual != null ? actual : { value: null });
      const row = { key: k, type: 'constraint', claimed: cObj.value, op: op, unit: cObj.unit,
        computed: actual, state: j.state, reason: j.reason || null,
        interval: j.interval || null, quote: raw.quote || null };
      if (j.state === 'exceeded' && actual != null) {
        /* 越界量（§16.3：超限要记越界量与越界比例）：≤/< 取 actual-threshold，≥/> 取 threshold-actual */
        row.exceed_amount = (op === '≥' || op === '>') ? cObj.value - actual : actual - cObj.value;
        row.exceed_ratio = cObj.value !== 0 ? row.exceed_amount / Math.abs(cObj.value) : null;
      }
      rows.push(row);
      if (j.state === 'satisfied') summary.satisfied++;
      else if (j.state === 'exceeded') { summary.exceeded++; bumpWorst(summary, k, 'exceeded'); }
      else summary.undecidable++;
      return;
    }

    /* 数值一致性：claimed 值 vs 复算值（无算子 · 2% 容差） */
    let actual = null;
    if (isCrit(k)) actual = ((c.criteria || []).find(x => x.id === k) || {}).ratio;
    else { const ck = mapComputedKey(k); if (ck) actual = c.responses ? c.responses[ck] : null; }
    const claimed = value;
    if (actual == null || claimed == null || !Number.isFinite(Number(claimed))) {
      rows.push({ key: k, type: 'consistency', claimed: claimed, computed: actual,
        state: 'undecidable', note: actual == null ? '复算值缺失或字段未映射（unmapped → 不猜）' : '主张值缺失' });
      summary.undecidable++;
      return;
    }
    const cv = Number(claimed), xv = Number(actual);
    const same = Math.abs(cv - xv) <= Math.max(1e-6, Math.abs(xv) * TOL);
    rows.push({ key: k, type: 'consistency', claimed: cv, computed: xv, state: same ? 'confirmed' : 'corrected',
      delta: Math.abs(cv - xv), delta_ratio: xv !== 0 ? Math.abs(cv - xv) / Math.abs(xv) : null,
      quote: raw.quote || null });
    if (same) summary.confirmed++; else { summary.corrected++; bumpWorst(summary, k, 'corrected'); }
  });

  summary.note = summary.corrected
    ? '存在不一致项 ' + summary.corrected + ' 条（复算值为准 · claimed 已被内核纠正）'
    : (summary.undecidable ? '无一致/不一致可判（' + summary.undecidable + ' 项不可判定·缺映射或缺值）'
      : '全部主张与复算一致。');
  return { ok: true, rows, summary, note: summary.note };
}

function bumpWorst(summary, key, kind) {
  const rank = { confirmed: 0, satisfied: 0, undecidable: 1, corrected: 2, exceeded: 3 };
  const cur = summary.worst;
  if (!cur || (rank[kind] || 0) > (rank[cur.state] || 0)) summary.worst = { key, state: kind };
}

/* 聚合多次工况复算 → 复算值表（worst-case 口径：位移/应力取最大 · 判据取最不利） */
function aggregateCases(caseResults) {
  const out = { responses: {}, criteria: [] };
  const cases = caseResults || {};
  Object.keys(cases).forEach(lc => {
    const r = cases[lc] || {};
    const resp = r.responses || {};
    ['deflection_mm', 'member_stress_MPa', 'top_sway_mm', 'min_foot_FZ_N', 'pullout_capacity_N'].forEach(k => {
      const v = resp[k];
      if (v == null) return;
      if (out.responses[k] == null || Math.abs(v) > Math.abs(out.responses[k])) out.responses[k] = v;
    });
    if (lc === Object.keys(cases)[0]) {
      out.model_meta = (r.meta && r.meta.model) || null;
      /* 节点/杆数映射进 responses（主张可用 node_count/bar_count 直接对照） */
      if (out.model_meta) {
        if (out.model_meta.n_nodes != null) out.responses.node_count = out.model_meta.n_nodes;
        if (out.model_meta.n_bars != null) out.responses.bar_count = out.model_meta.n_bars;
      }
    }
  });
  const critById = {};
  /* 最不利优先（§16.3）：exceeded > undecidable > satisfied，与工况先后顺序无关 */
  const stateOf = (x) => (x.pass === false ? 'exceeded' : (x.pass == null || x.ratio == null) ? 'undecidable' : 'satisfied');
  const RANK = { exceeded: 0, undecidable: 1, satisfied: 2 };
  Object.keys(cases).forEach(lc => {
    ((cases[lc] || {}).criteria || []).forEach(x => {
      const cur = critById[x.id];
      if (!cur || RANK[stateOf(x)] < RANK[stateOf(cur)]) critById[x.id] = x;
    });
  });
  out.criteria = Object.keys(critById).map(id => critById[id]);
  return out;
}

module.exports = { VERSION, TOL, COMPUTED_KEY, runComposite, aggregateCases };
