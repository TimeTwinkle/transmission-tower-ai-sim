/* grade.js — 结论分级（F3 · §16.3 定稿口径）
 * ---------------------------------------------------------------------
 * 定位：六判据 / 比对结论每条都要带"强度"——它是怎么来的。
 * §16.3 口径：实算 / 引用 / 假定 / 缺
 *   实算   computed   值来自内核实算 ∧ 阈值来自 reference 标准值（最高强度）
 *   引用   referenced 值来自实算 ∧ 阈值来自材料参考值（次高 · 未实测）
 *   假定   assumed    阈值是建模假定（μ=1.0 铰接 / γm 等 · 待标定）
 *   缺     missing    输入缺（截面没给 I / 材料没给 E）→ 单列不计通过
 *
 * 红线（§16.3）：多工况取最不利（exceeded > undecidable > satisfied），不平均。
 * 零 IO/网络/DOM。纯函数，可单测。
 * =================================================================== */
'use strict';

const VERSION = '2026-11-30.1';

/* 强度等级（越大越强） */
const GRADE_RANK = { missing: 0, assumed: 1, referenced: 2, computed: 3 };
const GRADE_LABEL = {
  computed: '实算', referenced: '引用', assumed: '假定', missing: '缺',
};

/* source_kind（terms/判据定义里带的）→ 默认强度 */
const SOURCE_TO_GRADE = {
  SPEC_MANDATORY: 'computed',         // 赛题硬约束 + 实算
  STANDARD: 'computed',               // 规范方法 + 输入驱动数值（实算）
  MATERIAL_REFERENCE: 'referenced',   // 材料参考值（未实测）
  MODELLING_ASSUMPTION: 'assumed',    // 建模假定
  EXPERIMENT_CALIBRATED: 'computed',   // 试验标定（若有）
};

/**
 * 给一条判据结论定强度。
 * @param {Object} criterion { id, pass, ratio, source_kind?, inputs_trace? }
 * @param {Object} [ctx] { input_missing?: boolean }  输入是否缺（截面/材料未给）
 * @returns {{id, verdict, grade, grade_label, basis}}
 *   verdict ∈ pass/fail（三态缺输入时为 undecidable）
 */
function gradeConclusion(criterion, ctx) {
  ctx = ctx || {};
  const c = criterion || {};
  let grade;
  let basis;
  if (ctx.input_missing || c.ratio == null) {
    grade = 'missing';
    basis = '输入缺（截面/材料未给或实算未产生该判据值）';
  } else {
    grade = SOURCE_TO_GRADE[c.source_kind] || 'assumed';
    basis = 'source_kind=' + (c.source_kind || '未知（默认假定）');
  }
  const verdict = ctx.input_missing || c.ratio == null ? 'undecidable' : (c.pass ? 'satisfied' : 'exceeded');
  return {
    id: c.id, verdict, grade, grade_label: GRADE_LABEL[grade], basis,
    ratio: c.ratio != null ? c.ratio : null,
  };
}

/**
 * 一组判据结论 → 逐条分级 + 多工况最不利汇总。
 * @param {Array} criteria [ {id, pass, ratio, source_kind} ]
 * @param {Object} [opts] { input_missing?: string[] } 哪些 id 输入缺
 * @returns {{rows: Array, overall_grade, overall_label, note}}
 *   overall_grade = 所有行里"最弱"的强度（短板原则：缺 > 假定 > 引用 > 实算）
 */
function gradeSet(criteria, opts) {
  opts = opts || {};
  const missing = new Set((opts.input_missing || []).map(String));
  const rows = (Array.isArray(criteria) ? criteria : []).map(c =>
    gradeConclusion(c, { input_missing: missing.has(String(c.id)) }));
  if (!rows.length) return { rows, overall_grade: 'missing', overall_label: GRADE_LABEL.missing, note: '无判据结论。' };
  // 最弱强度（短板）
  let overall = rows[0].grade;
  rows.forEach(r => { if (GRADE_RANK[r.grade] < GRADE_RANK[overall]) overall = r.grade; });
  return {
    rows, overall_grade: overall, overall_label: GRADE_LABEL[overall],
    note: '结论强度取短板：' + GRADE_LABEL[overall] + '（缺>假定>引用>实算）。',
  };
}

module.exports = { VERSION, GRADE_RANK, GRADE_LABEL, SOURCE_TO_GRADE, gradeConclusion, gradeSet };
