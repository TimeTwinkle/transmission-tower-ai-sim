/* server/design/combo.js — ULS/SLS 荷载组合 + 全链路证据等级标注。
 *
 * 每个组合结果逐行携带证据链：荷载来源（DECLARED）、分项系数出处（STANDARD，规范条款）、
 * 材料参数（UNCALIBRATED）、自重简化（APPROX，量化误差）、求解器验证链
 * （CLOSED_FORM / SECOND_SOLVER_INDEP_CODE / THIRD_PARTY_SOLVER，见 server/verify/results/）。
 * 已知建模局限（如实标注，不隐匿）：内核荷载向量仅含两挂点 kg，构件自重不入荷载向量；
 * 本模块将自重按质量等效 50/50 分配至两挂点，仅当自重 ≤5% 可变荷载时该简化被允许（combo-check G4）。
 */
'use strict';
const { G_MS2, MATERIAL_REFERENCE, LOAD_CASES, ASSUMPTIONS, SECTIONS } = require('../core/schema');

const EVIDENCE_ENUM = ['STANDARD', 'DECLARED', 'UNCALIBRATED', 'APPROX', 'CLOSED_FORM',
  'SECOND_SOLVER_INDEP_CODE', 'THIRD_PARTY_SOLVER'];

const COMBO_DEFS = [
  {
    id: 'ULS-STR', limit_state: 'ULS', label: '承载能力极限状态（持久/短暂设计状况）',
    expr: '1.35·G_k + 1.5·Q_k', gamma: { G: 1.35, Q: 1.5 },
    factor_source: 'EN 1990:2002 §6.4.3.2 组合式(6.10)、表 A1.2(B)（1.35/1.5）；GB 50068-2018 §8.2.4 同型（1.3/1.5）',
    factor_evidence: 'STANDARD',
  },
  {
    id: 'SLS-CHR', limit_state: 'SLS', label: '正常使用极限状态（特征组合）',
    expr: '1.0·G_k + 1.0·Q_k', gamma: { G: 1.0, Q: 1.0 },
    factor_source: 'EN 1990:2002 §6.5.3.2 特征组合；GB 50068-2018 §8.3 同型',
    factor_evidence: 'STANDARD',
  },
];

/** 运行全部组合。kernel = sandbox.Engine（simulateCanvas）。opts: { level: 'level2_6kg_asym', design_variables, material } */
function runCombinations(kernel, opts = {}) {
  const level = opts.level || 'level2_6kg_asym';
  const Q = LOAD_CASES[level];
  if (!Q) throw new Error('未知荷载工况: ' + level);
  const material = opts.material || {
    E_GPa: MATERIAL_REFERENCE.E_GPa, density_g_cm3: MATERIAL_REFERENCE.density_g_cm3,
    tensile_MPa: MATERIAL_REFERENCE.tensile_MPa, compressive_MPa: MATERIAL_REFERENCE.compressive_MPa,
  };
  const structure = opts.structure || {
    preset: 'transmission_tower', design_variables: opts.design_variables || {
      taper_ratio: 0.15, arm_overhang_mm: 200, arm_height_mm: 85, section_id: '3x3', screw_count: 4 } };
  const run = (kgLeft, kgRight, caseId) => kernel.simulateCanvas({
    schema_version: '1.0', solver: 'formula', case_id: caseId, load_case: 'custom',
    custom_loads: { kg_left: kgLeft, kg_right: kgRight }, source: 'combination',
    material, structure,
  });

  // —— G_k：构件自重质量等效至两挂点（50/50）。质量按内核 buildTowerModel 同式自算
  //   （ΣL·A/1000·density + 螺钉×1g），因 simulateCanvas 输出不含 mass metric ——
  const probe = run(Q.kg_left, Q.kg_right, 'combo-probe');
  if (!probe.ok) throw new Error('组合基准求解失败: ' + probe.error);
  const sectionA = SECTIONS[(structure.design_variables || {}).section_id || '3x3'].A_mm2;
  const totalLen = probe.bars.reduce((s, b) => s + b.L_mm, 0);
  const screws = (structure.design_variables || {}).screw_count || 0;
  const mass_g = totalLen * sectionA / 1e3 * material.density_g_cm3 + screws * 1;
  const gEqTotalKg = (mass_g || 0) / 1000;
  const gEqPerHang = gEqTotalKg / 2;

  const rows = [];
  const units = {
    G: { kg_left: gEqPerHang, kg_right: gEqPerHang },
    Q: { kg_left: Q.kg_left, kg_right: Q.kg_right },
  };
  const unitRuns = {
    G: run(units.G.kg_left, units.G.kg_right, 'combo-unit-G'),
    Q: run(units.Q.kg_left, units.Q.kg_right, 'combo-unit-Q'),
  };
  // 原始场数据（逐杆轴力/逐节点位移）：叠加原理验证在场级进行（max 不满足叠加）
  const raw_runs = {};
  const capture = (key, rr) => { if (rr.ok) raw_runs[key] = { nodes: rr.nodes, bars: rr.bars, reactions: rr.reactions }; };
  capture('unit-G', unitRuns.G); capture('unit-Q', unitRuns.Q);

  for (const c of COMBO_DEFS) {
    const kgLeft = c.gamma.G * units.G.kg_left + c.gamma.Q * units.Q.kg_left;
    const kgRight = c.gamma.G * units.G.kg_right + c.gamma.Q * units.Q.kg_right;
    const r = run(kgLeft, kgRight, 'combo-' + c.id);
    if (!r.ok) throw new Error(`组合 ${c.id} 求解失败: ` + r.error);
    capture(c.id, r);
    const footFZ = Object.values(r.reactions).map(x => x.FZ);
    const minFootFZ = Math.min(...footFZ);
    const uplift_N = Math.max(0, -minFootFZ);
    const screws = (structure.design_variables || {}).screw_count || 0;
    const pullCap_N = screws * ASSUMPTIONS.screw_pullout_N;
    rows.push({
      combo_id: c.id, limit_state: c.limit_state, label: c.label, expr: c.expr,
      applied_kg: { kg_left: kgLeft, kg_right: kgRight },
      responses: {
        deflection_mm: r.max_disp_mm,
        max_stress_MPa: r.max_stress_MPa,
        min_foot_reaction_N: minFootFZ,
        uplift_N,
        lift_off_margin_N: pullCap_N - uplift_N,
      },
      evidence_chain: {
        factors: { gamma_G: c.gamma.G, gamma_Q: c.gamma.Q, source: c.factor_source, evidence: c.factor_evidence },
        load_Q: { level, kg_left: Q.kg_left, kg_right: Q.kg_right, label: Q.label, evidence: 'DECLARED' },
        load_G: {
          mass_g, kg_equivalent_per_hang: gEqPerHang,
          evidence: 'APPROX',
          note: '内核荷载向量仅含挂点 kg，构件自重未入荷载向量；按质量等效 50/50 分配至两挂点。'
            + `自重 ${(gEqTotalKg * G_MS2).toFixed(2)}N 占组合荷载 ${(100 * gEqTotalKg * G_MS2 / (c.gamma.Q * (units.Q.kg_left + units.Q.kg_right) * G_MS2)).toFixed(1)}%（combo-check G4 ≤5% 门槛）`,
        },
        material: {
          E_GPa: material.E_GPa, tensile_MPa: material.tensile_MPa, compressive_MPa: material.compressive_MPa,
          evidence: 'UNCALIBRATED',
          note: '材料参考值（word_19/参考文档），未经实物试验标定，不得直接作设计值',
        },
        solver_chain: {
          solver: 'space_frame 6DOF Euler-Bernoulli（kernel/engine.js）',
          code_verification: 'CLOSED_FORM：benchmarks 12/12（benchmarks-latest.json）',
          cross_verification: 'THIRD_PARTY_SOLVER：PyNiteFEA 6/6（third-party-latest.json）；SECOND_SOLVER_INDEP_CODE：整塔 4/4（tower-crosscheck-latest.json）',
          evidence: 'THIRD_PARTY_SOLVER',
        },
        checks: {
          strength_threshold: `抗拉 ${material.tensile_MPa}MPa / 抗压 ${material.compressive_MPa}MPa`,
          lift_off_threshold: `单颗抗拔 ${ASSUMPTIONS.screw_pullout_N}N × ${screws} 颗（建模假定，待抽样标定）`,
          evidence: 'UNCALIBRATED',
        },
      },
      unit_responses: {
        G: unitRuns.G.ok ? { deflection_mm: unitRuns.G.max_disp_mm, max_stress_MPa: unitRuns.G.max_stress_MPa } : null,
        Q: unitRuns.Q.ok ? { deflection_mm: unitRuns.Q.max_disp_mm, max_stress_MPa: unitRuns.Q.max_stress_MPa } : null,
      },
    });
  }

  return {
    level, mass_g, g_equivalent_total_kg: gEqTotalKg, g_equivalent_per_hang_kg: gEqPerHang,
    self_weight_over_Q_pct: 100 * gEqTotalKg * G_MS2 / ((units.Q.kg_left + units.Q.kg_right) * G_MS2),
    combos: rows, combo_defs: COMBO_DEFS, evidence_enum: EVIDENCE_ENUM, raw_runs,
    policy: '所有系数/参数逐条标注证据等级；未标定项不得作为设计依据；区间/分带呈现，禁止二值判定',
  };
}

module.exports = { runCombinations, COMBO_DEFS, EVIDENCE_ENUM };
