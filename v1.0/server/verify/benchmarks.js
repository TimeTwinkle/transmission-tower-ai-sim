/* server/verify/benchmarks.js — 封闭解基准套件（V&V 第 1 层：代码验证）。
 *
 * 每个算例都有：解析解表达式、出处、容差、实测相对误差、pass/fail、证据等级。
 * 结果写入 server/verify/results/benchmarks-latest.json，含输入哈希，供数值回归。
 * 不允许只打印"通过"：任何一项 fail，进程退出码非 0。
 */
'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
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

const E_MPA = MATERIAL_REFERENCE.E_GPa * 1000; // 6000
const relErr = (actual, expected) => Math.abs(expected) < 1e-12 ? Math.abs(actual - expected) : Math.abs((actual - expected) / expected);
const hashOf = (x) => crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex').slice(0, 16);

function frameCall(kernel, nodes, bars, fixed, loadNodes, kgRight, kgLeft) {
  return kernel.simulateCanvas({
    schema_version: '1.0', solver: 'formula', case_id: 'benchmark', load_case: 'custom',
    custom_loads: { kg_left: kgLeft || 0, kg_right: kgRight }, source: 'verification',
    material: { E_GPa: MATERIAL_REFERENCE.E_GPa, density_g_cm3: MATERIAL_REFERENCE.density_g_cm3,
      tensile_MPa: MATERIAL_REFERENCE.tensile_MPa, compressive_MPa: MATERIAL_REFERENCE.compressive_MPa },
    structure: { preset: 'generic', nodes, bars, fixed_nodes: fixed, load_nodes: loadNodes },
  });
}

function runBenchmarks() {
  const kernel = loadKernel();
  const cases = [];
  const add = (c) => { cases.push({ ...c, input_hash: hashOf(c.input), rel_err: relErr(c.actual, c.expected), pass: relErr(c.actual, c.expected) <= c.tol }); };

  /* B1 单杆轴向拉伸（材料力学精确解）：δ=FL/(EA)，N=F，σ=F/A */
  {
    const L = 300, kg = 1, F = kg * G_MS2, A = SECTIONS['3x3'].A_mm2;
    const nodes = [{ id: 'n1', x: 0, y: 0, z: 0 }, { id: 'n2', x: 0, y: 0, z: L }];
    const bars = [{ id: 'b1', n1: 'n1', n2: 'n2', section: '3x3' }];
    const r = frameCall(kernel, nodes, bars, ['n1'], [{ id: 'n2' }], kg, 0);
    const dExp = F * L / (E_MPA * A);
    const dAct = Math.abs(r.nodes.find(n => n.id === 'n2').uz);
    const nAct = r.bars[0].N_N, sAct = r.bars[0].stress_MPa;
    add({ id: 'B1a', name: '单杆轴向拉伸 端部位移 δ=FL/(EA)', basis: '材料力学一维弹性精确解',
      formula: `F*L/(E*A) = ${F.toFixed(5)}*${L}/(${E_MPA}*${A})`, expected: dExp, actual: dAct, tol: 0.01,
      evidence_level: 'CLOSED_FORM', input: { nodes, bars, kg, E_MPA } });
    add({ id: 'B1b', name: '单杆轴向拉伸 轴力 N=F', basis: '截面法平衡（内核 N_N 输出保留 4 位小数，容差按输出精度设定）', formula: 'N = kg*g',
      expected: F, actual: nAct, tol: 1e-4, evidence_level: 'CLOSED_FORM', input: { kg } });
    add({ id: 'B1c', name: '单杆轴向拉伸 应力 σ=F/A', basis: '轴向应力定义', formula: 'F/A',
      expected: F / A, actual: sAct, tol: 0.01, evidence_level: 'CLOSED_FORM', input: { kg, A } });
  }

  /* B2 悬臂梁端载（Euler-Bernoulli 精确解）：δ=PL³/(3EI)；单根三次梁单元端部位移理论精确 */
  {
    const L = 100, kg = 0.01, P = kg * G_MS2, I = SECTIONS['3x3'].I_min_mm4;
    const nodes = [{ id: 'n1', x: 0, y: 0, z: 0 }, { id: 'n2', x: L, y: 0, z: 0 }];
    const bars = [{ id: 'b1', n1: 'n1', n2: 'n2', section: '3x3' }];
    const r = frameCall(kernel, nodes, bars, ['n1'], [{ id: 'n2' }], kg, 0);
    const dExp = P * L ** 3 / (3 * E_MPA * I);
    add({ id: 'B2', name: '悬臂梁端部横向挠度 δ=PL³/(3EI)', basis: 'Euler-Bernoulli 梁理论（三次形函数单元对此工况节点位移精确）',
      formula: `P*L^3/(3*E*I) = ${P.toFixed(6)}*${L}^3/(3*${E_MPA}*${I})`, expected: dExp,
      actual: r.max_disp_mm, tol: 0.01, evidence_level: 'CLOSED_FORM', input: { nodes, bars, kg, I } });
  }

  /* B3 独立桁架求解器：竖向主杆 + 两根正交稳定杆（荷载下稳定杆轴力为 0，主杆解仍为精确一维解） */
  {
    const L = 300, A = SECTIONS['3x3'].A_mm2, F = G_MS2;
    const nodes = [
      { id: 'n1', x: 0, y: 0, z: 0 }, { id: 'n2', x: 0, y: 0, z: L },
      { id: 'n3', x: 100, y: 0, z: 0 }, { id: 'n4', x: 0, y: 100, z: 0 },
    ];
    const bars = [
      { id: 'main', n1: 'n1', n2: 'n2', A_mm2: A, E_MPa: E_MPA },
      { id: 'stab-x', n1: 'n3', n2: 'n2', A_mm2: A, E_MPa: E_MPA },
      { id: 'stab-y', n1: 'n4', n2: 'n2', A_mm2: A, E_MPa: E_MPA },
    ];
    const t = solveTruss3D(nodes, bars, ['n1', 'n3', 'n4'], [{ id: 'n2', FZ: -F }]);
    if (!t.ok) throw new Error('B3 求解失败：' + t.error);
    const dExp = F * L / (E_MPA * A);
    add({ id: 'B3', name: '独立桁架求解器 主杆轴向 δ=FL/(EA)（稳定杆零力）', basis: '材料力学精确解（第二求解器）',
      formula: 'F*L/(E*A)', expected: dExp, actual: Math.abs(t.nodes[1].uz), tol: 1e-9,
      evidence_level: 'CLOSED_FORM', input: { nodes, bars, F } });
    const stabForce = Math.max(Math.abs(t.bars[1].N_N), Math.abs(t.bars[2].N_N));
    add({ id: 'B3b', name: '独立桁架求解器 稳定杆轴力为 0（解耦验证）', basis: '对称构造下横向位移为 0',
      formula: 'N_stab = 0', expected: 0, actual: stabForce, tol: 1e-9,
      evidence_level: 'CLOSED_FORM', input: { geometry: 'stabilized' } });

    /* B5 同物理问题双求解器交叉：单杆轴向拉伸。
     * 框架解取 B1 单杆（同轴荷载下弯曲自由度不激活）；桁架解取上方稳定构造（B3b 已证稳定杆零力，
     * 仅用于消除铰接体系刚体模态）。两者描述同一物理问题，差异只应来自内核 5 位小数输出舍入。 */
    const r = frameCall(kernel,
      [{ id: 'n1', x: 0, y: 0, z: 0 }, { id: 'n2', x: 0, y: 0, z: L }],
      [{ id: 'main', n1: 'n1', n2: 'n2', section: '3x3' }],
      ['n1'], [{ id: 'n2' }], 1, 0);
    if (!r.ok) throw new Error('B5 内核求解失败：' + (r.error || ''));
    add({ id: 'B5', name: '双求解器交叉核对（同一轴向问题：6DOF 梁 vs 3DOF 铰接桁架）', basis: '独立代码路径；约束差异由 B3b 零力证明不影响主杆',
      formula: '|δ_frame - δ_truss| / δ_truss', expected: Math.abs(t.nodes[1].uz),
      actual: Math.abs(r.nodes.find(n => n.id === 'n2').uz), tol: 1e-4,
      evidence_level: 'SECOND_SOLVER_INDEP_CODE', input: { L, A, F } });
  }

  /* B4 静定三角桁架节点法：对称 V 形架，N=P/(2sinθ)；加出平面稳定杆消除 3D 机构（面内荷载下零力） */
  {
    const a = 100, h = 100, P = 10, A = SECTIONS['3x3'].A_mm2;
    const nodes = [
      { id: 'A', x: -a, y: 0, z: 0 }, { id: 'B', x: a, y: 0, z: 0 },
      { id: 'D', x: 0, y: 100, z: 0 }, { id: 'C', x: 0, y: 0, z: h },
    ];
    const bars = [
      { id: 'AC', n1: 'A', n2: 'C', A_mm2: A, E_MPa: E_MPA },
      { id: 'BC', n1: 'B', n2: 'C', A_mm2: A, E_MPa: E_MPA },
      { id: 'DC', n1: 'D', n2: 'C', A_mm2: A, E_MPa: E_MPA },
    ];
    const t = solveTruss3D(nodes, bars, ['A', 'B', 'D'], [{ id: 'C', FZ: -P }]);
    if (!t.ok) throw new Error('B4 求解失败：' + t.error);
    const Lb = Math.hypot(a, h), sin = h / Lb;
    const nExp = -P / (2 * sin); // 压力为负
    const dVertExp = Math.abs(nExp) * Lb / (E_MPA * A) / sin;
    add({ id: 'B4a', name: '静定桁架节点法 斜杆轴力 N=P/(2sinθ)', basis: '节点 C 竖向平衡（静定，唯一解）',
      formula: `-P/(2*sinθ), sinθ=${sin.toFixed(6)}`, expected: nExp, actual: t.bars[0].N_N, tol: 1e-9,
      evidence_level: 'CLOSED_FORM', input: { a, h, P } });
    add({ id: 'B4b', name: '静定桁架 顶点竖向位移（变形协调封闭解）', basis: 'ΔL/sinθ，ΔL=|N|L/(EA)',
      formula: '|N|*L/(E*A)/sinθ', expected: dVertExp,
      actual: Math.abs(t.nodes.find(n => n.id === 'C').uz), tol: 1e-9,
      evidence_level: 'CLOSED_FORM', input: { a, h, P } });
    add({ id: 'B4c', name: '出平面稳定杆轴力为 0（3D 机构约束不改变面内解析解）', basis: '面内对称荷载下 uy=0',
      formula: 'N_DC = 0', expected: 0, actual: Math.abs(t.bars.find(b => b.id === 'DC').N_N), tol: 1e-9,
      evidence_level: 'CLOSED_FORM', input: { geometry: 'planar-plus-out-of-plane' } });
  }

  /* B6 整体平衡封闭：内置预设塔反力之和 = 外荷载（任意求解器都必须满足） */
  {
    const r = kernel.simulateCanvas({
      schema_version: '1.0', solver: 'formula', case_id: 'bench-eq', load_case: 'level2_6kg_asym',
      source: 'verification',
      material: { E_GPa: MATERIAL_REFERENCE.E_GPa, density_g_cm3: MATERIAL_REFERENCE.density_g_cm3 },
      structure: { preset: 'transmission_tower', design_variables: {
        taper_ratio: 0.15, arm_overhang_mm: 200, arm_height_mm: 85, section_id: '3x3', screw_count: 4 } },
    });
    const applied = (2 + 4) * G_MS2; // level2: kg_right 2 + kg_left 4
    const sumFZ = Object.values(r.reactions).reduce((s, v) => s + v.FZ, 0);
    add({ id: 'B6', name: '整体平衡 ΣFZ=0（反力和=外荷载）', basis: '牛顿第三定律 / 弱平衡检验',
      formula: 'ΣR_FZ - P_applied = 0', expected: applied, actual: sumFZ, tol: 1e-9,
      evidence_level: 'EQUILIBRIUM', input: { case: 'level2_6kg_asym', applied_N: applied } });
  }

  /* B7 Euler 临界力参考常量（为 B8/LBA 特征值基准冻结数值） */
  {
    const L = 300, mu = 1, I = SECTIONS['3x3'].I_min_mm4, A = SECTIONS['3x3'].A_mm2;
    const ncr = Math.PI ** 2 * E_MPA * I / (mu * L) ** 2;
    const i = Math.sqrt(I / A), lam = mu * L / i;
    add({ id: 'B7', name: 'Euler 临界力参考值冻结 N_cr=π²EI/(μL)²', basis: '弹性稳定理论（供 LBA 特征值对照）',
      formula: 'π²*E*I/(μL)²', expected: 4.441323, actual: Number(ncr.toFixed(6)), tol: 1e-5,
      evidence_level: 'CLOSED_FORM', input: { L, mu, I, lam: Number(lam.toFixed(4)) } });
  }

  const passed = cases.filter(c => c.pass).length;
  const report = {
    generated_at: new Date().toISOString(),
    node: process.version,
    schema_version: '1.0',
    summary: { total: cases.length, passed, failed: cases.length - passed,
      all_pass: passed === cases.length },
    evidence_legend: {
      CLOSED_FORM: '解析封闭解（材料力学/梁理论/平衡）',
      EQUILIBRIUM: '整体平衡弱检验',
      SECOND_SOLVER_INDEP_CODE: '同语言独立代码路径第二求解器（强度低于第三方 OpenSees）',
      THIRD_PARTY_SOLVER: '第三方独立求解器（OpenSees/CalculiX）',
      PHYSICAL_TEST: '实物试验确认（本项目未执行，标未确认）',
    },
    cases: cases.map(c => ({ id: c.id, name: c.name, basis: c.basis, formula: c.formula,
      expected: c.expected, actual: c.actual, rel_err: c.rel_err, tol: c.tol, pass: c.pass,
      evidence_level: c.evidence_level, input_hash: c.input_hash })),
  };
  const dir = path.join(__dirname, 'results');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'benchmarks-latest.json'), JSON.stringify(report, null, 2));
  return report;
}

module.exports = { runBenchmarks };
