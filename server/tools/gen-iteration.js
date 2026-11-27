/* gen-iteration.js — 拓扑 × 截面 × 三工况选型矩阵。
 * 用法：node server/tools/gen-iteration.js
 * 输出：server/data/result/gen_iteration.json
 *
 * 每个组合都真实调用内核（与 /api/solve 同一份 engine.js）：
 *   拓扑 v1/v2/v3 × 截面 2x2→box_10x10x1 × 工况 L1/L2/L3
 * 记录节点/杆件数、位移、最大应力、六条判据的比值与通过标志，
 * 并给出“首个全通过组合（最小可行方案）”和“2x2 是否成立”的结论。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(ROOT, 'server', 'data', 'result', 'gen_iteration.json');
const FROZEN = path.join(ROOT, 'server', 'data', 'param', 'criteria_frozen_genmesh.json');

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
// 从弱到强，2x2 是原设计，后面按 I_min 递增
const SECTIONS = ['2x2', '3x3', '6x1', 'bark_double', 'box_5x5x0.4', 'box_6x6x0.5', 'tube_10x1', 'box_10x10x1'];
const TOPOS = ['v1', 'v2', 'v3'];

function main() {
  const Engine = loadEngine();
  const { planTower } = require(path.join(ROOT, 'server', 'design', 'towerGen.js'));
  const frozen = JSON.parse(fs.readFileSync(FROZEN, 'utf8'));
  const df = frozen.design_factors || {};
  const critCfg = { gamma_m: df.gamma_m ?? 1.5, euler_mu: df.euler_mu ?? 1.0 };
  const engineSha = crypto.createHash('sha256')
    .update(fs.readFileSync(path.join(ROOT, 'server', 'kernel', 'engine.js')))
    .digest('hex');

  const matrix = [];
  for (const topology of TOPOS) {
    for (const section of SECTIONS) {
      const plan = planTower({ topology, section });
      const row = {
        topology, topology_label: plan.topology.label, section,
        counts: { nodes: plan.counts.nodes, bars: plan.counts.bars },
        cases: {}, all_pass: true, failures: [],
      };
      for (const c of CASES) {
        const r = Engine.solve({
          schema_version: '1.0', solver: 'formula',
          case_id: `ITER-${topology}-${section}-${c.id}`,
          load_case: c.id, material: {},
          structure: plan.solver,
          criteria_config: critCfg,
        });
        if (r.error) throw new Error(`${topology}/${section}/${c.id}: ${JSON.stringify(r.error)}`);
        const crit = {};
        for (const x of r.criteria || []) {
          crit[x.id] = { ratio: x.ratio, pass: x.pass };
          if (!x.pass) { row.all_pass = false; row.failures.push(`${c.id}:${x.id}=${Number(x.ratio).toFixed(3)}`); }
        }
        row.cases[c.id] = {
          deflection_mm: r.responses.deflection_mm,
          member_stress_MPa: r.responses.member_stress_MPa,
          top_sway_mm: r.responses.top_sway_mm,
          criteria: crit,
        };
      }
      matrix.push(row);
    }
  }

  const firstPass = matrix.find((r) => r.all_pass) || null;
  const sec2x2 = matrix.filter((r) => r.section === '2x2');
  const verdict2x2 = sec2x2.every((r) => !r.all_pass)
    ? '在 9 层 / 600 高 / 200 底宽的包络下，竹皮 2x2 在任何拓扑版本都通不过六判据'
    : '2x2 存在全通过组合';
  const how2x2 = sec2x2.map((r) => ({
    topology: r.topology, pass: r.all_pass,
    fail: r.failures.slice(0, 4),
  }));

  const doc = {
    version: 'gen-iteration-v1',
    generated_at_utc: new Date().toISOString(),
    kernel_sha256: engineSha,
    envelope: { layers: 9, bay: 1, height: 600, base: 200, top: 50, arm: 100, screw: 6, topology_default: 'v3' },
    criteria_config: critCfg,
    order: { sections: SECTIONS, topologies: TOPOS, note: '截面按 I_min 由弱到强；拓扑 v1→v3 逐级补构造' },
    conclusion: {
      first_all_pass: firstPass ? { topology: firstPass.topology, section: firstPass.section, counts: firstPass.counts } : null,
      two_by_two: { verdict: verdict2x2, detail: how2x2 },
      note: firstPass
        ? `2×2 原设计不成立；最小可行方案 = 拓扑 ${firstPass.topology} + 截面 ${firstPass.section}（${firstPass.counts.nodes} 节点 / ${firstPass.counts.bars} 杆），六判据三工况全通过。`
        : '现有截面库里没有组合能全通过，需要更大截面或改变包络。',
    },
    matrix,
  };
  fs.writeFileSync(OUT, JSON.stringify(doc, null, 2) + '\n', 'utf8');

  console.log('拓扑  截面            节点/杆件   L1 u      L2 u      L3 u      C-3(L2)  全通过');
  for (const r of matrix) {
    const l2 = r.cases.level2_6kg_asym;
    console.log(
      r.topology.padEnd(5),
      r.section.padEnd(14),
      String(r.counts.nodes + '/' + r.counts.bars).padEnd(9),
      String(l2 ? l2.deflection_mm.toFixed(2) : '-').padStart(8),
      String(r.cases.level2_6kg_asym ? r.cases.level2_6kg_asym.criteria['C-3'].ratio.toFixed(3) : '-').padStart(9),
      String(r.cases.level3_12kg_sym ? r.cases.level3_12kg_sym.deflection_mm.toFixed(2) : '-').padStart(9),
      String(r.cases.level2_6kg_asym ? r.cases.level2_6kg_asym.criteria['C-3'].ratio.toFixed(3) : '-').padStart(9),
      r.all_pass ? 'PASS' : 'fail',
    );
  }
  console.log('\n' + doc.conclusion.note);
  console.log('写出：' + OUT);
}

main();
