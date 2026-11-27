/* 生成器网格（同一张网）三工况重算与落盘。
 * 用法：node server/tools/build-genmesh-results.js
 * 输出：
 *   server/data/model/generated_mesh.json      —— 交给内核的节点/杆件/截面/支座/挂点
 *   server/data/result/gen_result_level{1,2,3}.json —— 三工况 responses + 六判据 + 控制杆
 * 旧 18/56 模板结果保持不动，仅作对照。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT_MODEL = path.join(ROOT, 'server', 'data', 'model', 'generated_mesh.json');
const OUT_RESULT = (n) => path.join(ROOT, 'server', 'data', 'result', `gen_result_level${n}.json`);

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
  const plan = planTower({});
  const solver = plan.solver;
  if (!solver || solver.preset !== 'generic') throw new Error('生成器未输出 generic 求解模型');

  const modelDoc = {
    version: plan.version,
    generated_at_utc: new Date().toISOString(),
    generator: {
      layers: plan.params.layers, bay: plan.params.bay, arm: plan.params.arm,
      height: plan.params.height, base: plan.params.base, top: plan.params.top,
      section: plan.params.section, screw: plan.params.screw,
      levels: plan.params.levels, layer_height_mm: plan.params.layer_height_mm,
    },
    counts: plan.counts,
    checks: plan.checks,
    load_nodes: solver.load_nodes,
    fixed_nodes: solver.fixed_nodes,
    solver,
    note: '设计台生成器输出；求解内核直接消费本表。旧 18/56 模板不参与本文件。',
  };
  fs.mkdirSync(path.dirname(OUT_MODEL), { recursive: true });
  fs.writeFileSync(OUT_MODEL, JSON.stringify(modelDoc, null, 2) + '\n', 'utf8');

  const engineSha = crypto.createHash('sha256')
    .update(fs.readFileSync(path.join(ROOT, 'server', 'kernel', 'engine.js')))
    .digest('hex');

  const results = [];
  for (const c of CASES) {
    const params = {
      schema_version: '1.0', case_id: 'GEN-' + c.id, solver: 'formula',
      load_case: c.id, material: {},
      structure: solver,
      criteria_config: { gamma_m: 1.5, euler_mu: 1 },
    };
    const r = Engine.solve(params);
    if (r.error) throw new Error(c.id + ': ' + JSON.stringify(r.error));
    const c3 = r.criteria.find((x) => x.id === 'C-3');
    const focusId = c3.inputs_trace.id;
    const mem = (r._debug.member_forces || []).find((m) => m.id === focusId);
    const doc = {
      level: c.n,
      load_case: c.id,
      label: c.label,
      mesh_kind: 'generated',
      model: {
        n_nodes: Object.keys(r._debug.nodes || {}).length || plan.counts.nodes,
        n_bars: plan.counts.bars,
        sections: Array.from(new Set(solver.bars.map((b) => b.section))),
        levels: plan.params.levels,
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
    fs.writeFileSync(OUT_RESULT(c.n), JSON.stringify(doc, null, 2) + '\n', 'utf8');
    results.push({ level: c.n, case: c.id, u: doc.responses.deflection_mm, c3: c3.ratio, control: focusId });
  }

  console.log(JSON.stringify({ model: OUT_MODEL, counts: plan.counts, engine_sha256: engineSha, results }, null, 1));
}

main();
