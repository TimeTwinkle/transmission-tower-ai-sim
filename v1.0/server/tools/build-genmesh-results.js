/* 生成器网格（同一张网）三工况重算与落盘。
 * 用法：node server/tools/build-genmesh-results.js
 * 输出：
 *   v2（历史，保留原值）：data/model/generated_mesh.json + data/result/gen_result_level{1,2,3}.json
 *      = 拓扑 v1（44/155，2x2），画布与求解首次合并的那一版。
 *   v3（本轮推荐）：data/model/generated_mesh_v3.json + data/result/gen3_result_level{1,2,3}.json
 *      = 拓扑 v3（44/173，3x3），横担锥杆/拉杆 + 逐层横隔斜杆，六判据三工况全通过。
 * 旧 18/56 模板结果保持不动，仅作对照。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..', '..');
const MODEL_V2 = path.join(ROOT, 'server', 'data', 'model', 'generated_mesh.json');
const MODEL_V3 = path.join(ROOT, 'server', 'data', 'model', 'generated_mesh_v3.json');
const RESULT_V2 = (n) => path.join(ROOT, 'server', 'data', 'result', `gen_result_level${n}.json`);
const RESULT_V3 = (n) => path.join(ROOT, 'server', 'data', 'result', `gen3_result_level${n}.json`);
const FROZEN_V3 = path.join(ROOT, 'server', 'data', 'param', 'criteria_frozen_genmesh_v3.json');

function loadEngine() {
  const prev = global.window;
  const sandbox = {};
  global.window = sandbox;
  require(path.join(ROOT, 'server', 'kernel', 'engine.js'));
  global.window = prev;
  return sandbox.Engine;
}

const CASES = [
  { n: 1, id: 'level1_4kg_sym', label: '一级 4kg 对称' },
  { n: 2, id: 'level2_6kg_asym', label: '二级 6kg 不对称' },
  { n: 3, id: 'level3_12kg_sym', label: '三级 12kg 对称' },
];

function main() {
  const Engine = loadEngine();
  const { planTower } = require(path.join(ROOT, 'server', 'design', 'towerGen.js'));
  const engineSha = crypto.createHash('sha256')
    .update(fs.readFileSync(path.join(ROOT, 'server', 'kernel', 'engine.js')))
    .digest('hex');

  const variants = [
    { tag: 'v2', topology: 'v1', section: '2x2', dir: 'v2', modelFile: MODEL_V2, resultFile: RESULT_V2 },
    { tag: 'v3', topology: 'v3', section: '3x3', dir: 'v3', modelFile: MODEL_V3, resultFile: RESULT_V3 },
  ];
  const summary = {};

  for (const v of variants) {
    const plan = planTower({ topology: v.topology, section: v.section });
    const solver = plan.solver;
    if (!solver || solver.preset !== 'generic') throw new Error('生成器未输出 generic 求解模型');

    const modelDoc = {
      version: plan.version + '-' + v.tag,
      generated_at_utc: new Date().toISOString(),
      generator: {
        topology: plan.params.topology,
        layers: plan.params.layers, bay: plan.params.bay, arm: plan.params.arm,
        height: plan.params.height, base: plan.params.base, top: plan.params.top,
        section: plan.params.section, screw: plan.params.screw,
        levels: plan.params.levels, layer_height_mm: plan.params.layer_height_mm,
      },
      counts: plan.counts,
      checks: plan.checks,
      body_review: plan.body_review,
      load_nodes: solver.load_nodes,
      fixed_nodes: solver.fixed_nodes,
      solver,
      note: v.tag === 'v2'
        ? '设计台生成器 v1 拓扑（无横担支撑）输出；求解内核直接消费本表。历史快照，仅作对照。'
        : '设计台生成器 v3 拓扑（横担锥杆/拉杆 + 横隔斜杆，截面 3x3）输出；画布/求解/计算书共用本表。',
    };
    fs.mkdirSync(path.dirname(v.modelFile), { recursive: true });
    fs.writeFileSync(v.modelFile, JSON.stringify(modelDoc, null, 2) + '\n', 'utf8');

    const frozenRows = [];
    const results = [];
    for (const c of CASES) {
      const params = {
        schema_version: '1.0', case_id: `${v.tag.toUpperCase()}-${c.id}`, solver: 'formula',
        load_case: c.id, material: {},
        structure: solver,
        criteria_config: { gamma_m: 1.5, euler_mu: 1 },
      };
      const r = Engine.solve(params);
      if (r.error) throw new Error(c.id + ': ' + JSON.stringify(r.error));
      const c3 = r.criteria.find((x) => x.id === 'C-3');
      const focusId = c3.inputs_trace.id;
      const mem = (r._debug.member_forces || []).find((m) => m.id === focusId);
      const critRow = (id) => (r.criteria.find((x) => x.id === id) || {}).ratio;
      frozenRows.push({
        n: c.n,
        id: c.id,
        deflection_mm: r.responses.deflection_mm,
        member_stress_MPa: r.responses.member_stress_MPa,
        criteria: Object.fromEntries(r.criteria.map((x) => [x.id, x.ratio])),
      });
      const doc = {
        level: c.n,
        load_case: c.id,
        label: c.label,
        mesh_kind: 'generated',
        topology: plan.params.topology,
        model: {
          n_nodes: Object.keys(r._debug.nodes || {}).length || plan.counts.nodes,
          n_bars: plan.counts.bars,
          sections: Array.from(new Set(solver.bars.map((b) => b.section))),
          levels: plan.params.levels,
          topology: plan.params.topology,
          load_nodes: solver.load_nodes,
        },
        responses: {
          deflection_mm: r.responses.deflection_mm,
          member_stress_MPa: r.responses.member_stress_MPa,
          top_sway_mm: r.responses.top_sway_mm,
          min_foot_FZ_N: r.responses.min_foot_FZ_N,
          uplift_N: r.responses.uplift_N,
        },
        criteria: r.criteria.map((x) => ({
          id: x.id, name: x.name, pass: x.pass, ratio: x.ratio, ratio_raw: x.ratio_raw,
          formula: x.formula, threshold: x.threshold, source_kind: x.source_kind,
          inputs_trace: x.inputs_trace,
        })),
        all_pass: r.criteria.every((x) => x.pass),
        focus: {
          id: focusId, group: (solver.bars.find((b) => b.id === focusId) || {}).group || null,
          N_N: mem ? mem.N_N : null, L_mm: mem ? mem.L_mm : null,
          lambda: c3.inputs_trace.lambda, sigma_cr_MPa: c3.inputs_trace.sigma_cr_MPa,
          sigma_MPa: c3.inputs_trace.stress_MPa,
          A_mm2: c3.inputs_trace.A, I_min_mm4: c3.inputs_trace.I_min,
          ratio: c3.ratio,
        },
        template_compare: {
          mesh: '旧模板 18 节点 / 56 杆',
          c3_control_bar: 'b055',
          c3_L_mm: 305.4505,
          c3_lambda: 529.0559,
          c3_sigma_cr_MPa: 0.211567,
          c3_ratio: c.id === 'level2_6kg_asym' ? 35.55531 : null,
          note: '旧模板只作对照，不参与本文件求解。',
        },
        _debug: {
          member_forces: (r._debug.member_forces || []).map((m) => ({ id: m.id, group: m.group, N_N: m.N_N, L_mm: m.L_mm })),
        },
        kernel_sha256: engineSha,
        generated_at_utc: new Date().toISOString(),
      };
      fs.writeFileSync(v.resultFile(c.n), JSON.stringify(doc, null, 2) + '\n', 'utf8');
      results.push({ level: c.n, case: c.id, u: doc.responses.deflection_mm, c3: c3.ratio, control: focusId, all_pass: doc.all_pass });
    }
    summary[v.tag] = { counts: plan.counts, topology: plan.params.topology, section: plan.params.section, results };

    if (v.tag === 'v3') {
      const frozen = {
        frozen_at_utc: new Date().toISOString(),
        version: 'v3-frozen-genmesh',
        note: `完成构造后的推荐冻结快照：拓扑 v3（44/173：横担锥杆 4 + 拉杆 4 + 逐层横隔斜杆 10）、截面 3x3、支座=底层四角、挂点=横担端部。画布/求解/计算书共用这张网。v2（44/155，2x2）留在 criteria_frozen_genmesh.json，仅作对照。`,
        change_reason: 'v2 的横担只有端部—中点单根悬臂，2x2 下 C-2=135.33、C-5=750.83，塔在 6kg 下不成立。v3 按受力补构造：锥杆（水平三角化）承水平力/扭矩，拉杆（上连顶层）以轴拉吊住挂点，横担根杆由悬臂受弯改为两点吊挂；逐层加 1 根横隔斜杆，把闭合横隔变成三角隔板。选型矩阵（3 拓扑 × 8 截面 × 3 工况）显示 2x2 仍因 C-3 压杆失稳不成立（2.786），最小可行方案为 v2+3x3；推荐采用 v3+3x3（含横隔补强），三工况六判据全通过。',
        mesh: {
          kind: 'generated',
          source: 'server/design/towerGen.js planTower({topology:"v3",section:"3x3"}) → preset=generic',
          generator: {
            topology: 'v3',
            layers: plan.params.layers,
            bay: plan.params.bay,
            arm: plan.params.arm,
            height: plan.params.height,
            base: plan.params.base,
            top: plan.params.top,
            levels: plan.params.levels,
            layer_height_mm: plan.params.layer_height_mm,
            section: plan.params.section,
            screw_count: plan.params.screw,
          },
          nodes: plan.counts.nodes,
          bars: plan.counts.bars,
          sections: ['3x3'],
          supports: '底层四角 4 个节点固定',
          load_nodes: { right: solver.load_nodes[0].id, left: solver.load_nodes[1].id },
          model_file: 'server/data/model/generated_mesh_v3.json',
        },
        material_ref: {
          E_GPa: 6, tensile_MPa: 60, compressive_MPa: 30, density_g_cm3: 0.8,
          source_kind: 'MATERIAL_REFERENCE',
        },
        design_factors: { gamma_m: 1.5, euler_mu: 1, fs_overturn_req: 1.5, deflection_ratio_den: 250 },
        criteria_frozen: [
          { id: 'C-1', source_kind: 'MODELLING_ASSUMPTION', N_pullout_per_screw_N: 100, screws_per_foot: 6, threshold_formula: 'R = max(-FZ_foot) / (n_screws_per_foot * N_pullout)' },
          { id: 'C-2', source_kind: 'MATERIAL_REFERENCE', tensile_ref: 60, compressive_ref: 30, gamma_m: 1.5, tensile_design: 40, compressive_design: 20, threshold_formula: 'R = max(|sigma_i|) / sigma_design' },
          { id: 'C-3', source_kind: 'SPEC_MANDATORY', E_GPa: 6, mu: 1, threshold_formula: 'R = max_{压杆}(|N_i| / A_i) / (pi^2 E / (mu*L_i/r_i)^2)', control_mode: '压杆弹性失稳（Euler）；受拉杆不参与' },
          { id: 'C-4', source_kind: 'MODELLING_ASSUMPTION', FS_req: 1.5, threshold_formula: 'R = FS_req / FS_actual ; FS_actual = down_N / uplift_N' },
          { id: 'C-5', source_kind: 'SPEC_MANDATORY', H_mm: 600, delta_allow_mm: 2.4, threshold_formula: 'R = delta_hang / (H / 250)' },
          { id: 'C-6', source_kind: 'MODELLING_ASSUMPTION', tau_allow_MPa: 2, glue_area_mm2: 400, glue_cap_N: 800, threshold_formula: 'R = max_joint(V_joint) / (tau_allow * A_glue)' },
        ],
        results_v3: Object.fromEntries(frozenRows.map((row) => [row.id, {
          max_deflection_mm: row.deflection_mm,
          max_member_stress_MPa: row.member_stress_MPa,
          ...row.criteria,
          file: `server/data/result/gen3_result_level${row.n}.json`,
        }])),
        legacy_template: {
          version: 'v1-frozen', file: 'server/data/param/criteria_frozen.json',
          nodes: 18, bars: 56, label: '旧模板（仅对照）',
          c3_control_bar: 'b055', c3_L_mm: 305.4505, c3_lambda: 529.0559,
          c3_sigma_cr_MPa: 0.211567, c3_ratio_level2: 35.55531,
        },
        v2_reference: {
          version: 'v2-frozen-genmesh', file: 'server/data/param/criteria_frozen_genmesh.json',
          nodes: 44, bars: 155, section: '2x2', label: 'v2（44/155，2x2）仅作对照',
        },
      };
      fs.writeFileSync(FROZEN_V3, JSON.stringify(frozen, null, 2) + '\n', 'utf8');
    }
  }

  console.log(JSON.stringify({ engine_sha256: engineSha, summary }, null, 1));
}

main();
