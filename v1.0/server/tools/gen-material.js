/* gen-material.js — 在赛题材料包络内做混合截面选型。
 *
 * 约束来自 original.docx 表1：竹杆 930×2×2.0 / 930×3×3.0 / 930×6×1.0 各 10 根；
 * 竹皮 1250×430×0.20 / 0.35 各 1 张；只能使用组委会发放材料（箱形/圆管不算）。
 *
 * 做法：v3 拓扑，先全 2x2 求解三工况；把 C-3 超限的压杆逐根升级 3x3（受拉杆不参与 C-3），
 * 直到三工况 R≤1；其余受拉杆给 6x1，剩下给 2x2；再按 930mm 排料根数收紧到每类 ≤10 根。
 * 输出：模型、三工况结果、冻结快照、gen_material.json。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT_MODEL = path.join(ROOT, 'server', 'data', 'model', 'generated_mesh_v3_mat.json');
const OUT_RESULT = (n) => path.join(ROOT, 'server', 'data', 'result', `gen4_result_level${n}.json`);
const OUT_FROZEN = path.join(ROOT, 'server', 'data', 'param', 'criteria_frozen_genmesh_v3_mat.json');
const OUT_JSON = path.join(ROOT, 'server', 'data', 'result', 'gen_material.json');

const CASES = [
  { n: 1, id: 'level1_4kg_sym', label: '一级 4kg 对称' },
  { n: 2, id: 'level2_6kg_asym', label: '二级 6kg 不对称' },
  { n: 3, id: 'level3_12kg_sym', label: '三级 12kg 对称' },
];
const SECTION_A = { '2x2': 4, '3x3': 9, '6x1': 6 };
const TARGET = 0.995; // 升级目标：留 0.5% 裕度

function loadEngine() {
  const prev = global.window;
  const sandbox = {};
  global.window = sandbox;
  require(path.join(ROOT, 'server', 'kernel', 'engine.js'));
  global.window = prev;
  return sandbox.Engine;
}

function main() {
  const Engine = loadEngine();
  const { planTower } = require(path.join(ROOT, 'server', 'design', 'towerGen.js'));
  const engineSha = crypto.createHash('sha256')
    .update(fs.readFileSync(path.join(ROOT, 'server', 'kernel', 'engine.js'))).digest('hex');

  const build = (map) => planTower({ topology: 'v3', section: '2x2', section_map: map, screw: 6 });
  const lenOf = (plan) => {
    const nm = {};
    plan.model.nodes.forEach((n) => { nm[n.id] = n; });
    const out = {};
    plan.model.bars.forEach((b) => {
      const a = nm[b.a], c = nm[b.b];
      out[b.id] = Math.hypot(c.x - a.x, c.y - a.y, c.z - a.z);
    });
    return out;
  };
  const solveCase = (plan, load) => Engine.solve({
    schema_version: '1.0', solver: 'formula', case_id: 'MAT-v3-' + load, load_case: load,
    material: {}, structure: plan.solver, criteria_config: { gamma_m: 1.5, euler_mu: 1 },
  });

  /* 一次分析：三工况、逐杆 C-3（只算压杆）、受拉/受压状态、六判据 */
  function analyze(plan) {
    const bars = {};
    plan.solver.bars.forEach((b) => { bars[b.id] = b; });
    const lens = lenOf(plan);
    const worst = {};
    const compAny = new Set();
    const tensionAll = new Set();
    const results = {};
    let allPass = true;
    for (const c of CASES) {
      const r = solveCase(plan, c.id);
      if (r.error) throw new Error(c.id + ': ' + JSON.stringify(r.error));
      results[c.id] = r;
      if (!r.criteria.every((x) => x.pass)) allPass = false;
      for (const m of r._debug.member_forces || []) {
        const N = Number(m.N_N || 0);
        const b = bars[m.id];
        const sid = String(b.section);
        const A = SECTION_A[sid] || 4;
        const Imin = sid === '3x3' ? 6.75 : sid === '2x2' ? 1.333333 : sid === '6x1' ? 0.5 : 1.333333;
        const rad = Math.sqrt(Imin / A);
        const lam = lens[m.id] / rad;
        const scr = Math.PI * Math.PI * 6000 / (lam * lam);
        const ratio = N > 0 ? (Math.abs(N) / A) / scr : 0;
        worst[m.id] = Math.max(worst[m.id] || 0, ratio);
        if (N > 0) compAny.add(m.id);
      }
    }
    for (const id of Object.keys(bars)) if (!compAny.has(id)) tensionAll.add(id);
    return { worst, compAny, tensionAll, results, allPass, lens };
  }

  let map = {};
  let plan = build(map);
  let a = analyze(plan);
  const upgrades = [];
  let guard = 0;

  /* 1) 逐根升级 C-3 控制压杆到 3x3 */
  while (guard++ < 200) {
    const over = [...a.compAny].filter((id) => a.worst[id] > TARGET).sort((x, y) => a.worst[y] - a.worst[x]);
    if (!over.length) break;
    const id = over.find((x) => map[x] !== '3x3');
    if (!id) throw new Error('仍有压杆超限但已无可升级杆：' + over.slice(0, 5).join(','));
    map[id] = '3x3';
    upgrades.push(id);
    plan = build(map);
    a = analyze(plan);
  }
  if (!a.allPass) throw new Error('C-3 修复后仍有判据未过');

  /* 2) 全程受拉杆给 6x1（C-3 不参与；A 比 2x2 大，C-2 更安全） */
  for (const id of a.tensionAll) if (map[id] !== '3x3') map[id] = '6x1';
  plan = build(map);
  a = analyze(plan);

  /* 3) 排料根数收紧：2x2 / 6x1 超 10 根时，把该类的低利用率杆件挪到 3x3 */
  function tighten(sec) {
    let guard2 = 0;
    for (;;) {
      if (guard2++ > 120) throw new Error(sec + ' 排料收紧失败');
      const row = plan.material.rows.find((r) => r.section === sec);
      if (!row || !row.over_roots) return;
      const cand = plan.model.bars
        .filter((b) => String(b.section_id) === sec && map[b.id] !== '3x3')
        .sort((x, y) => (a.worst[x.id] || 0) - (a.worst[y.id] || 0));
      if (!cand.length) throw new Error(sec + ' 无法再挪杆');
      const pick = cand[0];
      map[pick.id] = '3x3';
      plan = build(map);
      a = analyze(plan);
    }
  }
  tighten('2x2');
  tighten('6x1');

  /* 4) 收紧后可能引入新的 C-3 超限；再修一轮 */
  guard = 0;
  while (guard++ < 200) {
    const over = [...a.compAny].filter((id) => a.worst[id] > TARGET && map[id] !== '3x3');
    if (!over.length) break;
    over.sort((x, y) => a.worst[y] - a.worst[x]);
    map[over[0]] = '3x3';
    plan = build(map);
    a = analyze(plan);
  }
  if (!a.allPass) throw new Error('最终仍有判据未过');
  if (!plan.material.pass) {
    throw new Error('材料用量仍超限：' + JSON.stringify(plan.material.rows.filter((r) => !r.pass)));
  }

  const summary = {
    version: 'v3-mat-frozen',
    generated_at_utc: new Date().toISOString(),
    kernel_sha256: engineSha,
    topology: 'v3',
    counts: plan.counts,
    section_map: map,
    section_counts: plan.material.rows.map((r) => ({ section: r.section, count: r.count, length_mm: r.total_length_mm, roots: r.roots_needed, limit: r.roots_limit, mass_g: r.mass_g, pass: r.pass })),
    material: plan.material,
    screw_count: 6,
    total_mass_with_screws_g: +(plan.material.total_mass_g + 6).toFixed(2),
    upgrades: upgrades.length,
    cases: Object.fromEntries(CASES.map((c) => [c.id, {
      deflection_mm: a.results[c.id].responses.deflection_mm,
      member_stress_MPa: a.results[c.id].responses.member_stress_MPa,
      criteria: Object.fromEntries(a.results[c.id].criteria.map((x) => [x.id, { ratio: x.ratio, pass: x.pass }])),
      all_pass: a.results[c.id].criteria.every((x) => x.pass),
    }])),
    uniform_3x3_reference: {
      total_length_mm: 20805.9, roots_needed: 23, roots_limit: 10, mass_g: 149.8, over: true,
      note: '全塔统一 3x3 需要 23 根 930 原材，超赛题 10 根上限；本方案只把 3x3 用在 C-3 控制压杆上。',
    },
  };

  /* 落盘：模型、三工况、冻结快照 */
  const modelDoc = {
    version: 'gen-v1.4-v3-mat',
    generated_at_utc: new Date().toISOString(),
    generator: { topology: 'v3', layers: 9, bay: 1, arm: 100, height: 600, base: 200, top: 50, levels: 9, layer_height_mm: 66.6667, screw: 6, mixed: true },
    counts: plan.counts,
    checks: plan.checks,
    body_review: plan.body_review,
    material: plan.material,
    section_map: map,
    load_nodes: plan.solver.load_nodes,
    fixed_nodes: plan.solver.fixed_nodes,
    solver: plan.solver,
    note: '赛题材料包络内的混合截面方案：3x3 只用于 C-3 控制压杆，6x1 用于全程受拉杆，其余 2x2。',
  };
  fs.writeFileSync(OUT_MODEL, JSON.stringify(modelDoc, null, 2) + '\n', 'utf8');

  const frozenRows = [];
  for (const c of CASES) {
    const r = a.results[c.id];
    const c3 = r.criteria.find((x) => x.id === 'C-3');
    const focusId = c3.inputs_trace.id;
    const mem = (r._debug.member_forces || []).find((m) => m.id === focusId);
    const doc = {
      level: c.n, load_case: c.id, label: c.label, mesh_kind: 'generated', topology: 'v3',
      model: { n_nodes: plan.counts.nodes, n_bars: plan.counts.bars, sections: plan.material.used_sections, levels: 9, topology: 'v3', load_nodes: plan.solver.load_nodes },
      responses: {
        deflection_mm: r.responses.deflection_mm, member_stress_MPa: r.responses.member_stress_MPa,
        top_sway_mm: r.responses.top_sway_mm, min_foot_FZ_N: r.responses.min_foot_FZ_N, uplift_N: r.responses.uplift_N,
      },
      criteria: r.criteria.map((x) => ({ id: x.id, name: x.name, pass: x.pass, ratio: x.ratio, ratio_raw: x.ratio_raw, formula: x.formula, threshold: x.threshold, source_kind: x.source_kind, inputs_trace: x.inputs_trace })),
      all_pass: r.criteria.every((x) => x.pass),
      focus: {
        id: focusId, group: (plan.solver.bars.find((b) => b.id === focusId) || {}).group || null,
        section: (plan.solver.bars.find((b) => b.id === focusId) || {}).section || null,
        N_N: mem ? mem.N_N : null, L_mm: mem ? mem.L_mm : null,
        lambda: c3.inputs_trace.lambda, sigma_cr_MPa: c3.inputs_trace.sigma_cr_MPa, sigma_MPa: c3.inputs_trace.stress_MPa,
        A_mm2: c3.inputs_trace.A, I_min_mm4: c3.inputs_trace.I_min, ratio: c3.ratio,
      },
      material: plan.material,
      kernel_sha256: engineSha,
      generated_at_utc: new Date().toISOString(),
    };
    fs.writeFileSync(OUT_RESULT(c.n), JSON.stringify(doc, null, 2) + '\n', 'utf8');
    frozenRows.push({ n: c.n, id: c.id, deflection_mm: doc.responses.deflection_mm, member_stress_MPa: doc.responses.member_stress_MPa, criteria: Object.fromEntries(r.criteria.map((x) => [x.id, x.ratio])) });
  }

  const frozen = {
    frozen_at_utc: new Date().toISOString(),
    version: 'v3-mat-frozen-genmesh',
    note: '在赛题表1材料包络内的混合截面方案：拓扑 v3（44/173），3x3 只用于 C-3 控制压杆，6x1 用于全程受拉杆，其余 2x2。六判据三工况全通过，每类竹杆排料 ≤10 根。',
    change_reason: '全塔统一 3x3 虽通过六判据，但总长 20805.9 mm，需 23 根 930 原材，超赛题每类 10 根上限；统一 2x2 又 C-3 超限（2.786）。按"只在控制压杆上花 3x3"混合分配后，3x3 用量约 5 m、2x2/6x1 各在 10 根内，三工况全通过。',
    mesh: {
      kind: 'generated', source: 'server/design/towerGen.js planTower({topology:"v3",section:"2x2",section_map})',
      generator: { topology: 'v3', layers: 9, bay: 1, arm: 100, height: 600, base: 200, top: 50, levels: 9, layer_height_mm: 66.6667, section: 'mixed', screw_count: 6 },
      nodes: plan.counts.nodes, bars: plan.counts.bars, sections: plan.material.used_sections,
      supports: '底层四角 4 个节点固定',
      load_nodes: { right: plan.solver.load_nodes[0].id, left: plan.solver.load_nodes[1].id },
      model_file: 'server/data/model/generated_mesh_v3_mat.json',
    },
    material_limits_source: 'original.docx 表1 竹材规格及用量上限',
    material_usage: plan.material,
    section_policy: {
      '3x3': '只用在三工况中 C-3 超限或余量不足的压杆',
      '6x1': '只用在三工况全程受拉的杆件（C-3 不参与，A=6 比 2x2 强）',
      '2x2': '其余杆件',
      forbidden: '箱形 5×5/6×6/10×10、圆管 10×1 不在赛题发放表内，不能作为可行方案',
    },
    material_ref: { E_GPa: 6, tensile_MPa: 60, compressive_MPa: 30, density_g_cm3: 0.8, source_kind: 'original.docx 表2' },
    design_factors: { gamma_m: 1.5, euler_mu: 1, fs_overturn_req: 1.5, deflection_ratio_den: 250 },
    results: Object.fromEntries(frozenRows.map((row) => [row.id, {
      max_deflection_mm: row.deflection_mm, max_member_stress_MPa: row.member_stress_MPa,
      ...row.criteria, file: `server/data/result/gen4_result_level${row.n}.json`,
    }])),
    uniform_3x3: { total_length_mm: 20805.9, roots_needed: 23, roots_limit: 10, mass_g: 149.8, over: true },
    uniform_2x2: { total_length_mm: 20805.9, roots_needed: 23, roots_limit: 10, mass_g: 66.6, c3_level2: 2.786, over: true, fail: 'C-3 压杆失稳' },
  };
  fs.writeFileSync(OUT_FROZEN, JSON.stringify(frozen, null, 2) + '\n', 'utf8');
  fs.writeFileSync(OUT_JSON, JSON.stringify({ ...summary, frozen_file: 'server/data/param/criteria_frozen_genmesh_v3_mat.json', model_file: 'server/data/model/generated_mesh_v3_mat.json' }, null, 2) + '\n', 'utf8');

  console.log('混合方案：3x3', summary.section_counts.find((x) => x.section === '3x3'),
    '| 6x1', summary.section_counts.find((x) => x.section === '6x1'),
    '| 2x2', summary.section_counts.find((x) => x.section === '2x2'));
  console.log('总质量（含 6 颗螺丝）', summary.total_mass_with_screws_g, 'g；材料核对 pass =', plan.material.pass);
  for (const c of CASES) {
    const x = summary.cases[c.id];
    console.log(c.id, 'u=', x.deflection_mm, 'C-2=', x.criteria['C-2'].ratio, 'C-3=', x.criteria['C-3'].ratio, 'C-5=', x.criteria['C-5'].ratio, 'pass=', x.all_pass);
  }
  console.log('写出：' + OUT_JSON);
}

main();
