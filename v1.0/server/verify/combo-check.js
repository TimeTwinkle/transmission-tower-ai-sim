/* server/verify/combo-check.js — ULS/SLS 荷载组合模块验证。
 *
 * 硬门：
 *   G1 叠加原理：线弹性下 R(γ_G·G+γ_Q·Q) = γ_G·R(G) + γ_Q·R(Q)（过产品内核，容差=输出舍入量子）；
 *   G2 分项系数出处：每个组合必须引用规范条款（EN/GB/§），证据等级 STANDARD；
 *   G3 证据链完整性：每条响应的输入/系数/求解器证据字段必须落在证据枚举内且非空；
 *   G4 自重简化可接受性：等效挂点自重 ≤5% 可变荷载（超限则必须精确建模自重，不得近似）；
 *   G5 组合式方向性：ULS 系数 ≥1.0（承载放大），SLS 特征组合系数 = 1.0。
 * 结果写 server/verify/results/combo-latest.json；硬门不过退出码 1。
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { runCombinations, COMBO_DEFS, EVIDENCE_ENUM } = require('../design/combo');

let _kernel = null;
function loadKernel() {
  if (_kernel) return _kernel;
  const prev = global.window;
  const sandbox = {};
  global.window = sandbox;
  try { require('../kernel/engine.js'); }
  finally { if (prev === undefined) delete global.window; else global.window = prev; }
  if (!sandbox.Engine || typeof sandbox.Engine.simulateCanvas !== 'function') throw new Error('内核加载失败');
  _kernel = sandbox.Engine;
  return _kernel;
}
const hashOf = (x) => crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex').slice(0, 16);
const rel = (a, b) => Math.abs(b) < 1e-9 ? Math.abs(a - b) : Math.abs((a - b) / b);

function main() {
  const kernel = loadKernel();
  const result = runCombinations(kernel, {});
  const gates = [];
  const details = [];

  /* G1 叠加原理（场级：逐杆轴力 + 逐节点位移；max 不满足叠加，不能用最大值核对） */
  {
    let worst = 0;
    const gG = result.raw_runs['unit-G'], gQ = result.raw_runs['unit-Q'];
    for (const row of result.combos) {
      const def = COMBO_DEFS.find(c => c.id === row.combo_id);
      const comboRun = result.raw_runs[row.combo_id];
      const gam = def.gamma;
      const quantumSum = (1 + gam.G + gam.Q) * 1e-4; // 各输出 round 至 4 位小数，±0.5 量子 × (1+γ_G+γ_Q)
      const barG = new Map(gG.bars.map(b => [b.id, b.N_N]));
      const barQ = new Map(gQ.bars.map(b => [b.id, b.N_N]));
      let worstRow = 0, errN = 0, errU = 0;
      for (const b of comboRun.bars) {
        const pred = gam.G * barG.get(b.id) + gam.Q * barQ.get(b.id);
        errN = Math.max(errN, Math.abs(b.N_N - pred));
      }
      const ndG = new Map(gG.nodes.map(n => [n.id, n]));
      const ndQ = new Map(gQ.nodes.map(n => [n.id, n]));
      for (const nd of comboRun.nodes) {
        const g0 = ndG.get(nd.id), q0 = ndQ.get(nd.id);
        for (const comp of ['ux', 'uy', 'uz']) {
          const pred = gam.G * (g0[comp] || 0) + gam.Q * (q0[comp] || 0);
          errU = Math.max(errU, Math.abs((nd[comp] || 0) - pred));
        }
      }
      worstRow = Math.max(errN, errU) / quantumSum;
      worst = Math.max(worst, worstRow);
      details.push({ combo: row.combo_id, max_abs_err_axial_N: errN, max_abs_err_disp_mm: errU,
        quantum_sum: quantumSum, scaled_worst: worstRow });
    }
    gates.push({ id: 'G1_superposition', name: '叠加原理（场级）：N/γ组合 = γ_G·N_G + γ_Q·N_Q，u 同理（≤输出舍入量子）', tol: 1, actual: worst,
      pass: worst <= 1, rationale: '线弹性内核下组合算术在场级必须精确；偏差只允许来自输出舍入（max 不满足叠加，必须场级核对）',
      evidence_level: 'CLOSED_FORM' });
  }

  /* G2 系数出处 */
  {
    const bad = COMBO_DEFS.filter(c =>
      c.factor_evidence !== 'STANDARD' || !c.factor_source || !/(EN|GB|§|ISO)/.test(c.factor_source));
    gates.push({ id: 'G2_factor_provenance', name: '分项系数全部引用规范条款（证据等级 STANDARD）', tol: 0, actual: bad.length,
      pass: bad.length === 0, rationale: '组合系数为规范值，必须可溯源到条款；禁止无出处系数',
      evidence_level: 'STANDARD' });
  }

  /* G3 证据链完整性 */
  {
    let missing = 0;
    for (const row of result.combos) {
      const ec = row.evidence_chain;
      const leaves = [ec.factors.evidence, ec.load_Q.evidence, ec.load_G.evidence,
        ec.material.evidence, ec.solver_chain.evidence, ec.checks.evidence];
      for (const lv of leaves) if (!EVIDENCE_ENUM.includes(lv)) missing++;
      if (!ec.factors.source || !ec.load_G.note || !ec.material.note) missing++;
      for (const v of Object.values(row.responses)) if (!Number.isFinite(v)) missing++;
    }
    gates.push({ id: 'G3_evidence_chain_complete', name: '每条响应的证据链字段完整且取值合法（枚举内、非空、数值有限）', tol: 0, actual: missing,
      pass: missing === 0, rationale: '全链路可追溯要求：任何数值必须能回答"从哪来、被什么验证、哪些是假定"',
      evidence_level: 'CLOSED_FORM' });
  }

  /* G4 自重简化可接受性 */
  {
    const pct = result.self_weight_over_Q_pct;
    gates.push({ id: 'G4_selfweight_approx_ok', name: '自重等效挂点简化仅在自重 ≤5% 可变荷载时允许', tol: 5, actual: pct,
      pass: pct <= 5, rationale: '内核荷载向量无构件自重；等效挂点是近似，仅当量级可忽略时可接受，否则必须精确建模',
      evidence_level: 'APPROX' });
  }

  /* G5 组合式方向性 */
  {
    const bad = COMBO_DEFS.filter(c => {
      if (c.limit_state === 'ULS') return c.gamma.G < 1.0 || c.gamma.Q < 1.0;
      return c.gamma.G !== 1.0 || c.gamma.Q !== 1.0;
    });
    gates.push({ id: 'G5_combo_direction', name: 'ULS 系数 ≥1.0（承载放大），SLS 特征组合系数 = 1.0', tol: 0, actual: bad.length,
      pass: bad.length === 0, rationale: '组合式方向性自检：ULS 必须放大荷载效应，SLS 特征组合为标准值',
      evidence_level: 'STANDARD' });
  }

  const allPass = gates.every(g => g.pass);
  const report = {
    suite: 'load_combination',
    generated_at: new Date().toISOString(),
    node: process.version,
    result, superposition_details: details, gates, all_pass: allPass,
    input_hash: hashOf(result.combos.map(r => ({ id: r.combo_id, kg: r.applied_kg }))),
  };
  const dir = path.join(__dirname, 'results');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'combo-latest.json'), JSON.stringify(report, null, 2));

  for (const g of gates) console.log((g.pass ? 'PASS ' : 'FAIL ') + `${g.id}  ${g.name}  actual=${Number(g.actual).toExponential(3)} tol=${g.tol}`);
  for (const row of result.combos) {
    const r = row.responses;
    console.log(`${row.combo_id} [${row.limit_state}] ${row.expr} → δ=${r.deflection_mm}mm σ=${r.max_stress_MPa}MPa 上拔=${r.lift_off_margin_N}N余量 | G占比 ${result.self_weight_over_Q_pct.toFixed(2)}%`);
  }
  console.log('报告:', 'server/verify/results/combo-latest.json');
  process.exit(allPass ? 0 : 1);
}

main();
