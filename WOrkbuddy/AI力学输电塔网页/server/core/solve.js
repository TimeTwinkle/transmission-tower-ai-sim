/* solve.js — 计算编排纯函数：输入 JSON → 输出 JSON。
 * 所有响应量、判据、对照、误差都在这里算，前端只接收结果。
 * 零 IO/网络/DOM。
 */
'use strict';
const schema = require('./schema');
const geo = require('./geometry');
const stiff = require('./stiffness');
const crit = require('./criteria');
const cmp = require('./compare');

function round(x, n = 4) { const p = 10 ** n; return Math.round(x * p) / p; }

/** 单工况求解：纯函数 */
function solve(params) {
  const errs = schema.validateInput(params);
  if (errs.length) return { error: '输入校验失败', details: errs };

  const st = params.structure;
  const mat = { ...schema.MATERIAL_REFERENCE, ...(params.material || {}) };
  const solver = params.solver;
  const criteriaCfg = params.criteria_config || {};

  // 建模：预设塔 or 通用杆系
  const model = st.preset === 'transmission_tower'
    ? geo.buildTowerModel(st.design_variables, mat)
    : geo.buildGenericModel(st);

  // 双维度求解（始终都算，差异即模型形式误差）
  const respA = stiff.solveTruss(model, params, mat);
  const respB = stiff.solveFrame(model, params, mat);

  const primary = (solver === 'formula' || solver === 'midas') ? respB : respA;

  const criteria = crit.evaluateCriteria(model, primary, params, mat, criteriaCfg);
  const comp = cmp.compareDimensions(respA, respB);
  const eb = cmp.errorBudget(comp.max_rel_error, mat.value_kind);

  const screws = parseInt((st.design_variables || {}).screw_count || criteriaCfg.screw_count || 0, 10);
  const pullCap = screws * (criteriaCfg.screw_pullout_N ?? schema.ASSUMPTIONS.screw_pullout_N);
  const uplift = Math.max(0, -primary.min_foot_FZ_N);
  const reactions = primary.reactions;
  const foot0 = model.feet[0];

  const responses = {
    deflection_mm: primary.max_hang_deflection_mm,
    member_stress_MPa: primary.max_abs_stress_MPa,
    support_reaction_N: reactions[foot0],
    lift_off_margin: round(pullCap - uplift),
    top_sway_mm: primary.top_sway_mm,
    min_foot_FZ_N: primary.min_foot_FZ_N,
    pullout_capacity_N: pullCap,
    uplift_N: round(uplift),
  };

  return {
    schema_version: schema.SCHEMA_VERSION,
    case_id: params.case_id,
    load_case: params.load_case,
    solver,
    source: params.source || 'declared',
    responses,
    criteria,
    error_budget: eb.error_budget,
    max_error: eb.max_error,
    meta: {
      solver, source: params.source || 'declared',
      dataset_version: schema.DATASET_VERSION,
      baseline_notice: params.source === 'builtin_baseline'
        ? '本基线未经实物压载与材料试验，仅供流程预览，不作为验算依据或复现证据'
        : '用户声明参数驱动',
      verified_by: params.verified_by || '',
      model: model.metrics,
      assumptions: '全部建模假定见 /api/schema 的 assumptions，均待标定',
      failure_sequence: crit.failureSequence(criteria),
      dimension_compare: comp.rows,
      threshold_overridden: Object.keys(criteriaCfg).length > 0,
    },
    _debug: {
      reactions, member_forces: primary.member_forces,
      resp_a: stripU(respA), resp_b: stripU(respB),
      nodes: model.nodes, bars: model.bars,
      hangs: model.hangs, feet: model.feet,
    },
  };
}

function stripU(r) {
  const out = { ...r }; delete out.u; return out;
}

/** 三级工况（或自定义集合）批量求解 */
function solveAll(params) {
  const cases = params.load_cases || Object.keys(schema.LOAD_CASES);
  const result = {};
  for (const lc of cases) {
    const p = { ...params, load_case: lc, case_id: `${params.case_id}__${lc}` };
    result[lc] = solve(p);
  }
  return result;
}

module.exports = { solve, solveAll };
