/* server/verify/tower-crosscheck.js — 系统级双求解器交叉核对（V&V 第 1 层）。
 *
 * 同一座内置预设塔、同一荷载，分别走：
 *   A) 产品内核：6DOF Euler-Bernoulli 空间梁（刚接）
 *   B) 独立桁架求解器 server/verify/truss-solver.js：3DOF 铰接二力杆
 * 两者代码路径、单元假定完全独立。输出逐杆轴力/节点位移偏差分布与整体平衡，
 * 写 server/verify/results/tower-crosscheck-latest.json；硬判据不过则退出码 1。
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { SECTIONS, G_MS2, MATERIAL_REFERENCE } = require('../core/schema');
const { solveTruss3D } = require('./truss-solver');

function loadKernel() {
  const prev = global.window;
  const sandbox = {};
  global.window = sandbox;
  try { require('../kernel/engine.js'); }
  finally { if (prev === undefined) delete global.window; else global.window = prev; }
  if (!sandbox.Engine || typeof sandbox.Engine.simulateCanvas !== 'function') throw new Error('内核加载失败');
  return sandbox.Engine;
}

const E_MPA = MATERIAL_REFERENCE.E_GPa * 1000;
const SECTION_ID = '3x3';
const A_MM2 = SECTIONS[SECTION_ID].A_mm2;
const LOAD_CASE = 'level2_6kg_asym'; // 右 2kg + 左 4kg
const DESIGN_VARS = { taper_ratio: 0.15, arm_overhang_mm: 200, arm_height_mm: 85, section_id: SECTION_ID, screw_count: 4 };
// 以轴力为主的构件组：刚接/铰接假定差异应很小；ring 为环梁，铰接下不传递弯矩，单列不纳入 5% 硬门
const AXIAL_GROUPS = new Set(['column', 'brace', 'brace_x', 'arm_cone', 'arm_tie']);
const pct = (arr, p) => { if (!arr.length) return 0; const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const rel = (a, b) => Math.abs(b) < 1e-9 ? Math.abs(a - b) : Math.abs((a - b) / b);
const hashOf = (x) => crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex').slice(0, 16);

function main() {
  const kernel = loadKernel();
  const frame = kernel.simulateCanvas({
    schema_version: '1.0', solver: 'formula', case_id: 'xcheck-tower', load_case: LOAD_CASE,
    source: 'verification',
    material: { E_GPa: MATERIAL_REFERENCE.E_GPa, density_g_cm3: MATERIAL_REFERENCE.density_g_cm3 },
    structure: { preset: 'transmission_tower', design_variables: DESIGN_VARS },
  });
  if (!frame.ok) throw new Error('框架内核求解失败：' + frame.error);

  // —— 转换为铰接桁架输入（同几何、同截面、同材料、同支座、同荷载） ——
  const tNodes = frame.nodes.map(n => ({ id: n.id, x: n.x, y: n.y, z: n.z }));
  const tBars = frame.bars.map(b => ({ id: b.id, n1: b.n1, n2: b.n2, A_mm2: A_MM2, E_MPa: E_MPA }));
  const forces = [
    { id: frame.hangs.right, FZ: -(frame.load.kg_right || 0) * G_MS2 },
    { id: frame.hangs.left, FZ: -(frame.load.kg_left || 0) * G_MS2 },
  ].filter(f => f.FZ !== 0);
  const truss = solveTruss3D(tNodes, tBars, frame.feet, forces);
  if (!truss.ok) throw new Error('桁架求解失败：' + truss.error);

  // —— 硬门 1：桁架整体平衡 ΣFZ=0 ——
  const applied = forces.reduce((s, f) => s + Math.abs(f.FZ), 0);
  const trussReactionSum = Object.values(truss.reactions).reduce((s, r) => s + r.FZ, 0);
  const eqErr = rel(trussReactionSum, applied);

  // —— 逐杆轴力对照 ——
  // 符号约定（经 B1/B4 基准核实并冻结）：内核 N_N 受压为正；独立桁架求解器受拉为正。
  // 统一换算为"拉力为正"后比较，约定差异本身作为建模证据记录。
  const trussBarById = new Map(truss.bars.map(b => [b.id, b]));
  const rows = frame.bars.map((fb) => {
    const tb = trussBarById.get(fb.id);
    const nFrameTensionPos = -fb.N_N; // 内核压正 → 拉正
    return {
      id: fb.id, group: fb.group,
      N_frame_N_tension_pos: nFrameTensionPos,
      N_truss_N_tension_pos: tb.N_N,
      abs_rel_err: rel(tb.N_N, nFrameTensionPos),
      sign_flip: Math.sign(nFrameTensionPos) !== Math.sign(tb.N_N) && Math.abs(nFrameTensionPos) > 1e-6,
    };
  });
  const axialRows = rows.filter(r => AXIAL_GROUPS.has(r.group));
  const ringRows = rows.filter(r => r.group === 'ring');
  // 噪声带：峰值轴力的 1%。低于此带的构件在铰接体系中按零力杆规则精确为零，
  // 刚接体系因弯矩重分布出现小力，相对误差无工程意义，单列统计不进硬门。
  const peakN = Math.max(...rows.map(r => Math.max(Math.abs(r.N_frame_N_tension_pos), Math.abs(r.N_truss_N_tension_pos))));
  const NOISE_BAND = 0.01 * peakN;
  const isSignificant = (r) => Math.max(Math.abs(r.N_frame_N_tension_pos), Math.abs(r.N_truss_N_tension_pos)) > NOISE_BAND;
  const significantRows = axialRows.filter(isSignificant);
  const nearZeroRows = axialRows.filter(r => !isSignificant(r));
  const axialErrs = significantRows.map(r => r.abs_rel_err);
  const within5 = significantRows.filter(r => r.abs_rel_err <= 0.05).length;
  const signFlips = significantRows.filter(r => r.sign_flip).map(r => r.id);

  // —— 节点位移对照 ——
  const trussNodeById = new Map(truss.nodes.map(n => [n.id, n]));
  const dispRows = frame.nodes.map((fn) => {
    const tn = trussNodeById.get(fn.id);
    const fMag = Math.hypot(fn.ux || 0, fn.uy || 0, fn.uz || 0);
    const tMag = Math.hypot(tn.ux, tn.uy, tn.uz);
    return { id: fn.id, frame_mag_mm: fMag, truss_mag_mm: tMag, abs_rel_err: rel(tMag, fMag) };
  });
  const hangDisp = Object.values(frame.hangs).map((id) => {
    const f = dispRows.find(d => d.id === id);
    return { hang: id, frame_mm: f.frame_mag_mm, truss_mm: f.truss_mag_mm, abs_rel_err: f.abs_rel_err };
  });

  // —— 硬门判据（预先声明，附工程理由） ——
  const gates = [
    { id: 'G1_equilibrium', name: '桁架整体平衡 ΣFZ（反力和=外荷载）', tol: 1e-9, actual: eqErr,
      rationale: '任何线弹性求解器都必须满足的弱平衡条件' },
    { id: 'G2_axial_5pct_coverage', name: `显著受力构件（>${(NOISE_BAND).toFixed(3)}N，峰值 1%）≥90% 数量在 5% 偏差内`, tol: 0.9,
      actual: significantRows.length ? within5 / significantRows.length : 0, compare: 'coverage',
      rationale: '柱/斜撑/横担以二力杆受力为主，刚接弯矩重分布影响应局限于少数构件；近零力杆不参与相对误差统计' },
    { id: 'G3_no_sign_flip', name: '显著受力构件轴力符号（拉/压）无翻转', tol: 0, actual: signFlips.length, compare: 'zero',
      rationale: '显著构件符号翻转意味着传力路径定性不同，属于建模级分歧而非数值误差；近零力杆过零不计' },
    { id: 'G4_hang_displacement', name: '挂点位移量级一致（中位相对偏差 ≤10%）', tol: 0.1,
      actual: pct(hangDisp.map(h => h.abs_rel_err), 0.5),
      rationale: '刚接/铰接整体刚度不同，位移差异预期大于内力差异；10% 为假定差异的工程容限' },
  ];
  for (const g of gates) {
    if (g.compare === 'zero') g.pass = g.actual === 0;
    else if (g.compare === 'coverage') g.pass = g.actual >= g.tol; // 覆盖率：越大越好
    else g.pass = g.actual <= g.tol;
  }
  const allPass = gates.every(g => g.pass);

  const report = {
    suite: 'tower_dual_solver_crosscheck',
    generated_at: new Date().toISOString(),
    node: process.version,
    model: { preset: 'transmission_tower', design_variables: DESIGN_VARS, section: { id: SECTION_ID, A_mm2: A_MM2 }, E_MPa: E_MPA,
      n_nodes: tNodes.length, n_bars: tBars.length, load_case: LOAD_CASE, applied_N: Number(applied.toFixed(6)) },
    assumptions: {
      frame: '6DOF Euler-Bernoulli 空间梁，节点刚接，支座 6 自由度全固定；N_N 约定受压为正',
      truss: '3DOF 铰接二力杆，无弯曲刚度，支座 3 平移固定；N_N 约定受拉为正',
      sign_normalization: '对照前内核轴力取负号统一为拉正压负；两套约定差异经 B1/B4 封闭解基准核实',
      divergence_note: 'ring 环梁在刚接模型中可传递弯矩，铰接模型中仅余轴力，属预期建模差异，单列统计不纳入 5% 硬门',
    },
    input_hash: hashOf({ tNodes, tBars, feet: frame.feet, forces, E_MPA, A_MM2 }),
    evidence_level: 'SECOND_SOLVER_INDEP_CODE',
    gates,
    stats: {
      peak_abs_N: peakN,
      noise_band_N: NOISE_BAND,
      axial_member_force: {
        significant_count: significantRows.length,
        near_zero_count: nearZeroRows.length,
        near_zero_max_abs_N_frame: nearZeroRows.length ? Math.max(...nearZeroRows.map(r => Math.abs(r.N_frame_N_tension_pos))) : 0,
        within_5pct: within5,
        median_rel_err: pct(axialErrs, 0.5), p95_rel_err: pct(axialErrs, 0.95), max_rel_err: axialErrs.length ? Math.max(...axialErrs) : 0,
      },
      ring_member_force: {
        count: ringRows.length,
        median_abs_N_frame: pct(ringRows.map(r => Math.abs(r.N_frame_N_tension_pos)), 0.5),
        median_abs_N_truss: pct(ringRows.map(r => Math.abs(r.N_truss_N_tension_pos)), 0.5),
        note: '铰接环梁轴力普遍趋零，差异不纳入硬门，仅作建模假定证据留存',
      },
      displacement_mm: {
        max_frame: Math.max(...dispRows.map(d => d.frame_mag_mm)),
        max_truss: Math.max(...dispRows.map(d => d.truss_mag_mm)),
        median_rel_err: pct(dispRows.map(d => d.abs_rel_err).filter(x => Number.isFinite(x)), 0.5),
      },
    },
    hang_displacement: hangDisp,
    member_rows: rows,
    all_pass: allPass,
  };
  const dir = path.join(__dirname, 'results');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'tower-crosscheck-latest.json'), JSON.stringify(report, null, 2));

  for (const g of gates) {
    console.log((g.pass ? 'PASS ' : 'FAIL ') + `${g.id}  ${g.name}  actual=${Number(g.actual).toExponential(3)} tol=${g.tol}`);
  }
  console.log('显著轴力构件 5% 覆盖率:', `${within5}/${significantRows.length}`,
    '（近零力构件', nearZeroRows.length, '根单列）',
    '| 中位偏差', report.stats.axial_member_force.median_rel_err.toExponential(2),
    '| p95', report.stats.axial_member_force.p95_rel_err.toExponential(2),
    '| 显著构件符号翻转', signFlips.length);
  console.log('挂点位移:', hangDisp.map(h => `${h.hang}: frame=${h.frame_mm.toFixed(4)} truss=${h.truss_mm.toFixed(4)}`).join(' | '));
  console.log('报告:', 'server/verify/results/tower-crosscheck-latest.json');
  process.exit(allPass ? 0 : 1);
}

main();
