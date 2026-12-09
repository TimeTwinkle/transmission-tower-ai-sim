/* compare.js — 复核线比对报告（G4 · §19.14 P1）
 * ---------------------------------------------------------------------
 * 定位：复核校验线（上传计算书 → 独立复算 → 比对）的产物。
 *       把"原文主张"（LLM 从计算书提取的约束值）与"内核实算结果"逐条比对，
 *       输出 满足/超限/不可判定 三态 + 越界量 + 最不利项。
 *
 * 三态口径复用 param/constraints.js（§16.3 定稿 · exceeded > undecidable > satisfied）：
 *   满足   satisfied    设计值落在约束区间
 *   超限   exceeded     越界（记越界量 + 越界比例）
 *   不可判定 undecidable 缺输入 / 缺算子 / 量纲不可比（单列 · 不计通过）
 *
 * 红线：比对的是"设计值是否落在约束区间"，不是"主张值 == 实算值"。
 *       主张值（claimed）来自原文 · 实算值（computed）来自内核 · 两者都进报告供人工核对。
 * 零 IO/网络/DOM。纯函数，可单测。
 * =================================================================== */
'use strict';

const constraints = require('../param/constraints.js');
const VERSION = '2026-11-30.1';

/* 最不利排序：exceeded > undecidable > satisfied */
const RANK = { satisfied: 1, undecidable: 2, exceeded: 3 };

/**
 * 比对报告：原文主张 vs 内核实算，逐条三态。
 * @param {Array} claims 原文主张 [{ key, op?, value, unit?, quote? }]
 *                       （来自 LLM 提取 · op 缺则 null → 不可判定）
 * @param {Object} computed 内核实算值 { key: value|{value,unit} }
 * @returns {{ok, rows: [{key, claimed, op, computed, state, exceed_amount?, exceed_ratio?, reason?, quote?}],
 *            summary: {total, satisfied, exceeded, undecidable, worst}, note}}
 */
function compareReport(claims, computed) {
  const cs = Array.isArray(claims) ? claims : [];
  const out = { ok: true, rows: [], summary: { total: cs.length, satisfied: 0, exceeded: 0, undecidable: 0, worst: null }, note: '' };
  if (!cs.length) { out.note = '无原文主张可比对（claims 为空）。'; return out; }

  const computedObj = computed || {};
  cs.forEach(raw => {
    let c;
    try { c = constraints.makeConstraint(raw); }
    catch (e) {
      out.rows.push({ key: String(raw && raw.key || '?'), claimed: raw && raw.value, op: null,
        computed: computedObj[raw && raw.key] != null ? computedObj[raw.key] : null,
        state: 'undecidable', reason: 'constraint_invalid', quote: raw && raw.quote, note: e.message });
      out.summary.undecidable++;
      markWorst(out, 'undecidable', String(raw && raw.key || '?'));
      return;
    }
    const j = constraints.judge(c, computedObj[c.key]);
    const claimedVal = c.op === '[a,b]' ? c.value : c.value;
    const row = {
      key: c.key, claimed: claimedVal, op: c.op, unit: c.unit,
      computed: j.actual != null ? j.actual : (computedObj[c.key] != null ? computedObj[c.key] : null),
      state: j.state,
      quote: c.quote || null,
    };
    // 超限 → 记越界量 + 越界比例（对最近界）
    if (j.state === 'exceeded' && j.interval) {
      const [lo, hi] = j.interval;
      let bound = null, over = 0;
      if (j.actual != null) {
        if (lo != null && j.actual < lo) { bound = lo; over = lo - j.actual; }
        else if (hi != null && j.actual > hi) { bound = hi; over = j.actual - hi; }
      }
      if (bound != null) {
        row.exceed_bound = bound;
        row.exceed_amount = over;
        row.exceed_ratio = bound !== 0 ? over / Math.abs(bound) : null;
      }
    }
    if (j.state === 'undecidable') row.reason = j.reason || 'undecidable';
    out.rows.push(row);
    out.summary[j.state === 'exceeded' ? 'exceeded' : j.state === 'undecidable' ? 'undecidable' : 'satisfied']++;
    markWorst(out, j.state, c.key);
  });

  out.note = out.summary.exceeded
    ? '存在超限项 ' + out.summary.exceeded + ' 条（最不利 ' + (out.summary.worst ? out.summary.worst.key : '—') + '）。'
    : (out.summary.undecidable ? '无超限，但 ' + out.summary.undecidable + ' 项不可判定（需补输入/算子）。'
      : '全部满足。');
  return out;
}

/* 记录最不利项（exceeded > undecidable > satisfied） */
function markWorst(out, state, key) {
  const cur = out.summary.worst;
  if (!cur || (RANK[state] || 0) > (RANK[cur.state] || 0)) out.summary.worst = { key: key || null, state };
}

module.exports = { VERSION, compareReport, RANK };
