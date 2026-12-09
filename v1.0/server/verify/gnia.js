/* server/verify/gnia.js — GNIA 几何非线性分析（corotational 桁架 + Newton-Raphson + 初始缺陷）。
 *
 * 方法（全部独立实现，纯 Node 零依赖）：
 *   - 单元：2 节点 corotational 桁架，工程应变 N = EA(L−L0)/L0（与 truss-solver 本构一致），
 *     切线 k = (EA/L0)·b bᵀ + (N/L)·(G − b bᵀ)，b=[−c;c]，G=[[I,−I],[−I,I]]；
 *   - 平衡：F_int(u) = λF_ext，Newton-Raphson + 回溯线搜索；
 *   - 位移控制（追踪过极值点的全曲线）与荷载控制+二分（求极限荷载 λ_L）；
 *   - 初始缺陷：沿 LBA 一阶振型扰动初始构形，杆件原长取自扰动后几何（无应力装配）。
 *
 * 验证链（消除循环验证）：
 *   G0 切线矩阵 vs F_int 数值 Jacobian（中心差分）——独立验证切线公式；
 *   V1 小荷载退化为线性解（vs solveTruss3D）；
 *   V2 两杆浅拱全曲线（位移控制，含 snap-through）vs 一维平衡封闭解；
 *   V3 对称三脚架全曲线与极限点 vs 封闭解（完美结构）；
 *   V4 初始缺陷敏感性：极限荷载随缺陷幅值单调下降，逐一对封闭解；
 *   C3 整塔：LBA 振型缺陷（H/200、H/500）下荷载控制极限荷载 vs LBA 特征值（并列对照）。
 * 结果写 server/verify/results/gnia-latest.json；硬门不过退出码 1。
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { SECTIONS, G_MS2, MATERIAL_REFERENCE, FIXED_ENVELOPE } = require('../core/schema');
const { solveTruss3D, solveLinearSystem } = require('./truss-solver');
const { criticalBucklingFactor } = require('./lba-core');

const E_MPA = MATERIAL_REFERENCE.E_GPa * 1000;
const A_MM2 = SECTIONS['3x3'].A_mm2;
const rel = (a, b) => Math.abs(b) < 1e-12 ? Math.abs(a - b) : Math.abs((a - b) / b);
const hashOf = (x) => crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex').slice(0, 16);

/* ---------------- corotational 桁架核心 ---------------- */

function buildSystem(nodes, bars, fixedNodeIds, opts = {}) {
  const n = nodes.length;
  const index = new Map();
  nodes.forEach((nd, i) => index.set(String(nd.id), i));
  const X0 = new Float64Array(3 * n);
  nodes.forEach((nd, i) => { X0[3 * i] = nd.x; X0[3 * i + 1] = nd.y; X0[3 * i + 2] = nd.z; });
  const elements = bars.map(b => {
    const i = index.get(String(b.n1)), j = index.get(String(b.n2));
    if (i == null || j == null) throw new Error('杆件引用未知节点 ' + b.id);
    const L0 = Math.hypot(X0[3 * j] - X0[3 * i], X0[3 * j + 1] - X0[3 * i + 1], X0[3 * j + 2] - X0[3 * i + 2]);
    if (!(L0 > 0)) throw new Error('零长度杆 ' + b.id);
    return { id: String(b.id), i, j, L0, EA: Number(b.E_MPa) * Number(b.A_mm2) };
  });
  const fixed = new Set();
  for (const fid of fixedNodeIds || []) {
    const i = index.get(String(fid));
    if (i == null) throw new Error('支座引用未知节点 ' + fid);
    fixed.add(3 * i); fixed.add(3 * i + 1); fixed.add(3 * i + 2);
  }
  for (const d of opts.restrainedDofs || []) fixed.add(d);
  const free = [];
  for (let d = 0; d < 3 * n; d++) if (!fixed.has(d)) free.push(d);
  return { n, index, X0, elements, fixedSet: fixed, free };
}

function elementFT(el, X0, u) {
  const { i, j, L0, EA } = el;
  const d = [0, 0, 0];
  for (let k = 0; k < 3; k++) d[k] = (X0[3 * j + k] + u[3 * j + k]) - (X0[3 * i + k] + u[3 * i + k]);
  const L = Math.hypot(d[0], d[1], d[2]);
  const c = [d[0] / L, d[1] / L, d[2] / L];
  const N = EA * (L - L0) / L0; // 工程应变，拉力为正
  const f = new Float64Array(6);
  for (let a = 0; a < 6; a++) f[a] = N * (a < 3 ? -c[a] : c[a - 3]); // b=[−c;c]
  const k = Array.from({ length: 6 }, () => new Float64Array(6));
  for (let a = 0; a < 6; a++) {
    const sa = a < 3 ? 1 : -1;
    const ba = a < 3 ? -c[a] : c[a - 3];
    for (let b2 = 0; b2 < 6; b2++) {
      const sb = b2 < 3 ? 1 : -1;
      const bb = b2 < 3 ? -c[b2] : c[b2 - 3];
      const delta = (a % 3) === (b2 % 3) ? 1 : 0;
      // (EA/L0)·b bᵀ + (N/L)·(G − b bᵀ)，(G−bbᵀ)_{ab} = s_a s_b (δ_ab − c_a c_b)
      k[a][b2] = (EA / L0) * ba * bb + (N / L) * sa * sb * (delta - c[a % 3] * c[b2 % 3]);
    }
  }
  return { N, L, f, k };
}

function assemble(sys, u) {
  const nd = 3 * sys.n;
  const F = new Float64Array(nd);
  const K = Array.from({ length: nd }, () => new Float64Array(nd));
  for (const el of sys.elements) {
    const { N, L, f, k } = elementFT(el, sys.X0, u);
    el._N = N; el._L = L;
    const dofs = [3 * el.i, 3 * el.i + 1, 3 * el.i + 2, 3 * el.j, 3 * el.j + 1, 3 * el.j + 2];
    for (let a = 0; a < 6; a++) {
      F[dofs[a]] += f[a];
      for (let b2 = 0; b2 < 6; b2++) K[dofs[a]][dofs[b2]] += k[a][b2];
    }
  }
  return { F, K };
}

function newtonSolve(sys, F_ext, uStart, opts = {}) {
  const tolRel = opts.tol ?? 1e-10;
  const maxIter = opts.maxIter ?? 80;
  const dofs = opts.solveDofs || sys.free;
  const u = Float64Array.from(uStart);
  const scale = opts.forceScale || 1;
  // 收敛阈值取相对项与绝对力下限的较大者：F_int 计算存在浮点噪声底（~eps·|N|，约 1e-11 N），
  // 阈值低于噪声底会导致残差停滞、线搜索误判失败。
  const tol = Math.max(tolRel * scale, opts.tolAbs ?? 1e-9);
  for (let iter = 0; iter <= maxIter; iter++) {
    const { F, K } = assemble(sys, u);
    const r = dofs.map(d => F[d] - F_ext[d]);
    const rnorm = Math.max(0, ...r.map(Math.abs));
    if (rnorm <= tol) return { ok: true, u, iters: iter, rnorm };
    if (iter === maxIter) break;
    const Kff = dofs.map(ii => dofs.map(jj => K[ii][jj]));
    const sol = solveLinearSystem(Kff, r.map(x => -x));
    if (!sol.ok) return { ok: false, u, iters: iter, rnorm, error: '切线奇异: ' + sol.error };
    let okStep = false, step = 1;
    for (let bt = 0; bt < 14; bt++) {
      const u2 = Float64Array.from(u);
      dofs.forEach((d, kk) => { u2[d] += step * sol.x[kk]; });
      const { F: F2 } = assemble(sys, u2);
      let r2 = 0;
      for (const d of dofs) { const v = Math.abs(F2[d] - F_ext[d]); if (v > r2) r2 = v; }
      if (r2 < rnorm || r2 <= tol) { u.set(u2); okStep = true; break; }
      step *= 0.5;
    }
    if (!okStep) return { ok: false, u, iters: iter, rnorm, error: '线搜索失败（接近极值点/失稳）' };
  }
  return { ok: false, u, iters: maxIter, rnorm: NaN, error: 'NR 未收敛' };
}

/** 位移控制追踪：强制某节点某自由度的【当前坐标】取给定值序列，返回该处反力（= 需施加的外力分量） */
function traceDispControl(sys, { nodeId, dof, values }) {
  const cd = 3 * sys.index.get(String(nodeId)) + dof;
  const solveDofs = sys.free.filter(d => d !== cd);
  const u = new Float64Array(3 * sys.n);
  const points = [];
  for (const val of values) {
    u[cd] = val - sys.X0[cd]; // u 是位移向量：目标坐标 − 初始坐标
    const F_ext = new Float64Array(3 * sys.n);
    const prev = points.length ? Math.abs(points[points.length - 1].reaction) : 0;
    const res = newtonSolve(sys, F_ext, u, { solveDofs, forceScale: prev + 1 });
    if (!res.ok) return { ok: false, points, error: `坐标值=${val}: ${res.error}` };
    u.set(res.u); u[cd] = val - sys.X0[cd];
    const { F } = assemble(sys, u);
    points.push({ value: val, reaction: F[cd], iterations: res.iters });
  }
  return { ok: true, points, u };
}

/** 荷载控制极限荷载：λ 升至 NR 失败，随后在 [λ_ok, λ_fail] 二分（相对精度 relTol） */
function findLimitLoad(sys, F_ref, opts = {}) {
  const lambdaMax = opts.lambdaMax;
  const rampSteps = opts.rampSteps || 30;
  const relTol = opts.relTol || 1e-4;
  const nd = 3 * sys.n;
  const refScale = Math.max(1, ...Array.from(F_ref).map(Math.abs));
  const lamVec = (lam) => { const v = new Float64Array(nd); for (let d = 0; d < nd; d++) v[d] = lam * F_ref[d]; return v; };
  const points = [];
  let u = new Float64Array(nd);
  let lo = 0, uLo = Float64Array.from(u), hi = null;
  for (let k = 1; k <= rampSteps; k++) {
    const lam = lambdaMax * k / rampSteps;
    const res = newtonSolve(sys, lamVec(lam), u, { forceScale: lam * refScale + 1 });
    if (res.ok) {
      u = res.u;
      lo = lam; uLo = Float64Array.from(u);
      let uMax = 0; for (const v of u) if (Math.abs(v) > uMax) uMax = Math.abs(v);
      points.push({ lambda: lam, converged: true, max_disp_mm: uMax, iterations: res.iters });
    } else {
      hi = lam;
      points.push({ lambda: lam, converged: false, error: res.error });
      break;
    }
  }
  if (hi == null) return { lambdaLimit: lambdaMax, censored: true, points, bisections: 0 };
  let bis = 0;
  while ((hi - lo) / hi > relTol && bis < 40) {
    const mid = 0.5 * (lo + hi);
    const res = newtonSolve(sys, lamVec(mid), uLo, { forceScale: mid * refScale + 1 });
    if (res.ok) { lo = mid; uLo = res.u; } else hi = mid;
    bis++;
  }
  let uMax = 0; for (const v of uLo) if (Math.abs(v) > uMax) uMax = Math.abs(v);
  return { lambdaLimit: lo, censored: false, points, bisections: bis, bracket: [lo, hi], limit_max_disp_mm: uMax };
}

/** F_int 数值 Jacobian（中心差分）——切线公式的独立验证 */
function numericalJacobian(sys, u) {
  const nd = 3 * sys.n;
  const J = Array.from({ length: nd }, () => new Float64Array(nd));
  const h = 1e-5;
  for (let q = 0; q < nd; q++) {
    const up = Float64Array.from(u); up[q] += h;
    const um = Float64Array.from(u); um[q] -= h;
    const Fp = assemble(sys, up).F, Fm = assemble(sys, um).F;
    for (let p = 0; p < nd; p++) J[p][q] = (Fp[p] - Fm[p]) / (2 * h);
  }
  return J;
}

/** 封闭解峰值（密扫 + 抛物线细化），返回 {P, zc} */
function cfPeak(zcLo, zcHi, Pfun) {
  let best = { P: -Infinity, zc: NaN };
  const M = 200001;
  for (let k = 0; k < M; k++) {
    const z = zcLo + (zcHi - zcLo) * k / (M - 1);
    const P = Pfun(z);
    if (P > best.P) best = { P, zc: z };
  }
  return best;
}

function main() {
  const gates = [];
  const cases = [];

  /* ============ G0 切线矩阵 vs 数值 Jacobian ============ */
  {
    const r = 173.20508075688772, h = 100;
    const nodes = [0, 1, 2].map(k => {
      const phi = 2 * Math.PI * k / 3;
      return { id: 'S' + k, x: r * Math.cos(phi), y: r * Math.sin(phi), z: 0 };
    }).concat([{ id: 'C', x: 0, y: 0, z: h }]);
    const bars = [0, 1, 2].map(k => ({ id: 'b' + k, n1: 'S' + k, n2: 'C', A_mm2: A_MM2, E_MPa: E_MPA }));
    const sys = buildSystem(nodes, bars, ['S0', 'S1', 'S2']);
    const u = new Float64Array(3 * sys.n);
    const ci = sys.index.get('C');
    u[3 * ci + 2] = -20; // 顶点下压 20mm 的非零应变状态
    const { K } = assemble(sys, u);
    const J = numericalJacobian(sys, u);
    let maxDiff = 0, maxK = 0;
    for (let p = 0; p < 3 * sys.n; p++) for (let q = 0; q < 3 * sys.n; q++) {
      maxK = Math.max(maxK, Math.abs(K[p][q]));
      maxDiff = Math.max(maxDiff, Math.abs(K[p][q] - J[p][q]));
    }
    const err = maxDiff / maxK;
    gates.push({ id: 'G0_tangent_vs_jacobian', name: 'corotational 切线 vs F_int 数值 Jacobian（中心差分）', tol: 1e-6, actual: err,
      pass: err <= 1e-6, rationale: '切线公式 (EA/L0)bbᵀ+(N/L)(G−bbᵀ) 由力向量有限差分独立复核，排除推导循环',
      evidence_level: 'TANGENT_FINITE_DIFF' });
    cases.push({ id: 'G0', name: '切线 Jacobian 校验', max_abs_diff: maxDiff, max_abs_K: maxK, rel_err: err, state: '三脚架顶点下压 20mm' });
  }

  /* ============ V1 小荷载退化为线性解 ============ */
  {
    const r = 173.20508075688772, h = 100;
    const nodes = [0, 1, 2].map(k => {
      const phi = 2 * Math.PI * k / 3;
      return { id: 'S' + k, x: r * Math.cos(phi), y: r * Math.sin(phi), z: 0 };
    }).concat([{ id: 'C', x: 0, y: 0, z: h }]);
    const bars = [0, 1, 2].map(k => ({ id: 'b' + k, n1: 'S' + k, n2: 'C', A_mm2: A_MM2, E_MPa: E_MPA }));
    const P = 1e-3; // 极小荷载，几何非线性可忽略
    const lin = solveTruss3D(nodes, bars, ['S0', 'S1', 'S2'], [{ id: 'C', FZ: -P }]);
    const sys = buildSystem(nodes, bars, ['S0', 'S1', 'S2']);
    const F_ext = new Float64Array(3 * sys.n);
    F_ext[3 * sys.index.get('C') + 2] = -P;
    const res = newtonSolve(sys, F_ext, new Float64Array(3 * sys.n), { forceScale: P });
    if (!res.ok) throw new Error('V1 NR 失败: ' + res.error);
    const ci = sys.index.get('C');
    const gn = [res.u[3 * ci], res.u[3 * ci + 1], res.u[3 * ci + 2]];
    const ln = lin.nodes.find(n => n.id === 'C');
    const err = Math.max(rel(gn[0], ln.ux), rel(gn[1], ln.uy), rel(gn[2], ln.uz));
    gates.push({ id: 'G1_linear_consistency', name: 'V1 小荷载下 GNIA 退化为线性解（vs solveTruss3D）', tol: 1e-9, actual: err,
      pass: err <= 1e-9, rationale: '零应变切线=线性刚度，NR 第一步应精确等于线性解（数值精度内）',
      evidence_level: 'SECOND_SOLVER_INDEP_CODE' });
    cases.push({ id: 'V1', name: '小荷载线性一致性', load_N: P, gnia_uz: gn[2], linear_uz: ln.uz, rel_err: err });
  }

  /* ============ V2 两杆浅拱全曲线 vs 一维封闭解（位移控制，含 snap-through） ============ */
  {
    const a = 100, h0 = 20;
    const nodes = [
      { id: 'A', x: -a, y: 0, z: 0 }, { id: 'B', x: a, y: 0, z: 0 }, { id: 'C', x: 0, y: 0, z: h0 },
    ];
    const bars = [
      { id: 'AC', n1: 'A', n2: 'C', A_mm2: A_MM2, E_MPa: E_MPA },
      { id: 'BC', n1: 'B', n2: 'C', A_mm2: A_MM2, E_MPa: E_MPA },
    ];
    const ci = 2; // C 的索引
    const sys = buildSystem(nodes, bars, ['A', 'B'], { restrainedDofs: [3 * ci + 1] }); // 平面问题：约束顶点 uy
    const L0 = Math.hypot(a, h0);
    const Pcf = (zc) => {
      const L = Math.hypot(a, zc);
      const N = E_MPA * A_MM2 * (L - L0) / L0;
      return -2 * N * zc / L;
    };
    const values = [];
    for (let z = h0; z >= -10 - 1e-9; z -= 0.5) values.push(Number(z.toFixed(6)));
    const trace = traceDispControl(sys, { nodeId: 'C', dof: 2, values });
    if (!trace.ok) throw new Error('V2 追踪失败: ' + trace.error);
    let maxErr = 0;
    const rows = trace.points.map(p => {
      const cf = Pcf(p.value);
      const e = rel(-p.reaction, cf); // P_down = −F_int_z
      if (e > maxErr) maxErr = e;
      return { zc: p.value, P_gnia_N: -p.reaction, P_cf_N: cf, rel_err: e };
    });
    const peakCf = cfPeak(-10, h0, Pcf);
    const peakGn = rows.reduce((m, x) => x.P_gnia_N > m.P_gnia_N ? x : m, { P_gnia_N: -Infinity });
    const peakErr = rel(peakGn.P_gnia_N, peakCf.P);
    gates.push({ id: 'G2_twobar_curve', name: 'V2 两杆浅拱全曲线（含 snap-through）= 一维平衡封闭解', tol: 1e-7, actual: maxErr,
      pass: maxErr <= 1e-7, rationale: '封闭解由总势能一维驻值条件独立导出，验证 NR 全路径（过极值点）正确性',
      evidence_level: 'CLOSED_FORM' });
    gates.push({ id: 'G2p_twobar_peak', name: 'V2 离散追踪峰值 ≈ 封闭解峰值（≤1%）', tol: 0.01, actual: peakErr,
      pass: peakErr <= 0.01, rationale: '离散步长下峰值不低于真实峰值，允许 ≤1% 的离散化误差',
      evidence_level: 'CLOSED_FORM' });
    cases.push({ id: 'V2', name: '两杆浅拱位移控制全曲线',
      input_hash: hashOf({ nodes, bars, values }),
      geometry: { a_mm: a, h_mm: h0, L0_mm: L0 }, n_points: rows.length,
      max_rel_err: maxErr, peak_gnia_N: peakGn.P_gnia_N, peak_gnia_zc: peakGn.zc,
      peak_cf_N: peakCf.P, peak_cf_zc: peakCf.zc, peak_rel_err: peakErr,
      curve: rows.filter((_, k) => k % 6 === 0 || k === rows.length - 1) });
  }

  /* ============ V3 对称三脚架全曲线 + 极限点 vs 封闭解（完美结构） ============ */
  let tripodPeakPerfect;
  {
    const theta = 30 * Math.PI / 180, h0 = 100;
    const r = h0 / Math.tan(theta);
    const nodes = [0, 1, 2].map(k => {
      const phi = 2 * Math.PI * k / 3;
      return { id: 'S' + k, x: r * Math.cos(phi), y: r * Math.sin(phi), z: 0 };
    }).concat([{ id: 'C', x: 0, y: 0, z: h0 }]);
    const bars = [0, 1, 2].map(k => ({ id: 'b' + k, n1: 'S' + k, n2: 'C', A_mm2: A_MM2, E_MPa: E_MPA }));
    const sys = buildSystem(nodes, bars, ['S0', 'S1', 'S2']);
    const L0 = Math.hypot(r, h0);
    const Pcf = (zc) => {
      const L = Math.hypot(r, zc);
      const N = E_MPA * A_MM2 * (L - L0) / L0;
      return -3 * N * zc / L;
    };
    const values = [];
    for (let z = h0; z >= 30 - 1e-9; z -= 1) values.push(Number(z.toFixed(6)));
    const trace = traceDispControl(sys, { nodeId: 'C', dof: 2, values });
    if (!trace.ok) throw new Error('V3 追踪失败: ' + trace.error);
    let maxErr = 0;
    const rows = trace.points.map(p => {
      const cf = Pcf(p.value);
      const e = rel(-p.reaction, cf);
      if (e > maxErr) maxErr = e;
      return { zc: p.value, P_gnia_N: -p.reaction, P_cf_N: cf, rel_err: e };
    });
    const peakCf = cfPeak(30, h0, Pcf);
    const peakGn = rows.reduce((m, x) => x.P_gnia_N > m.P_gnia_N ? x : m, { P_gnia_N: -Infinity });
    const peakErr = rel(peakGn.P_gnia_N, peakCf.P);
    gates.push({ id: 'G3_tripod_curve', name: 'V3 三脚架全曲线（完美结构）= 一维平衡封闭解', tol: 1e-7, actual: maxErr,
      pass: maxErr <= 1e-7, rationale: '轴对称路径封闭解独立于矩阵组装，验证大变形 corotational 公式',
      evidence_level: 'CLOSED_FORM' });
    gates.push({ id: 'G3p_tripod_peak', name: 'V3 完美结构极限荷载 ≈ 封闭解峰值（≤1%）', tol: 0.01, actual: peakErr,
      pass: peakErr <= 0.01, rationale: 'GNIA 极限荷载（位移控制追踪峰值）与封闭解峰值一致',
      evidence_level: 'CLOSED_FORM' });
    tripodPeakPerfect = peakGn.P_gnia_N;
    cases.push({ id: 'V3', name: '三脚架完美结构全曲线与极限点（θ=30°）',
      input_hash: hashOf({ nodes, bars, values }),
      geometry: { r_mm: r, h_mm: h0, L0_mm: L0, theta_deg: 30 }, n_points: rows.length,
      max_rel_err: maxErr, peak_gnia_N: peakGn.P_gnia_N, peak_gnia_zc: peakGn.zc,
      peak_cf_N: peakCf.P, peak_cf_zc: peakCf.zc, peak_rel_err: peakErr,
      curve: rows.filter((_, k) => k % 7 === 0 || k === rows.length - 1) });
  }

  /* ============ V4 初始缺陷敏感性（GNIA 独有信息） ============ */
  {
    const theta = 30 * Math.PI / 180, h0 = 100;
    const r = h0 / Math.tan(theta);
    const deltas = [0, h0 / 500, h0 / 200, h0 / 50]; // 顶点预降低量（沿竖向分岔模态）
    const peaks = [];
    for (const delta of deltas) {
      const z0 = h0 - delta;
      const nodes = [0, 1, 2].map(k => {
        const phi = 2 * Math.PI * k / 3;
        return { id: 'S' + k, x: r * Math.cos(phi), y: r * Math.sin(phi), z: 0 };
      }).concat([{ id: 'C', x: 0, y: 0, z: z0 }]);
      const bars = [0, 1, 2].map(k => ({ id: 'b' + k, n1: 'S' + k, n2: 'C', A_mm2: A_MM2, E_MPa: E_MPA }));
      const sys = buildSystem(nodes, bars, ['S0', 'S1', 'S2']); // 原长取自扰动后几何（无应力装配）
      const L0 = Math.hypot(r, z0);
      const Pcf = (zc) => {
        const L = Math.hypot(r, zc);
        const N = E_MPA * A_MM2 * (L - L0) / L0;
        return -3 * N * zc / L;
      };
      const values = [];
      for (let z = z0; z >= 30 - 1e-9; z -= 1) values.push(Number(z.toFixed(6)));
      const trace = traceDispControl(sys, { nodeId: 'C', dof: 2, values });
      if (!trace.ok) throw new Error(`V4 δ=${delta} 追踪失败: ` + trace.error);
      let maxErr = 0;
      for (const p of trace.points) maxErr = Math.max(maxErr, rel(-p.reaction, Pcf(p.value)));
      const peakCf = cfPeak(30, z0, Pcf);
      const peakGn = trace.points.reduce((m, x) => -x.reaction > m ? -x.reaction : m, -Infinity);
      peaks.push({ delta_mm: delta, L0_mm: L0, peak_gnia_N: peakGn, peak_cf_N: peakCf.P,
        peak_rel_err: rel(peakGn, peakCf.P), curve_max_rel_err: maxErr });
    }
    const monotone = peaks.slice(1).every((p, k) => p.peak_gnia_N < peaks[k].peak_gnia_N);
    const allCf = peaks.every(p => p.peak_rel_err <= 0.01 && p.curve_max_rel_err <= 1e-7);
    gates.push({ id: 'G4_imperfection_monotone', name: 'V4 极限荷载随缺陷幅值严格单调下降', tol: 0, actual: monotone ? 0 : 1,
      pass: monotone, rationale: '初始缺陷削弱极限承载力是 GNIA 的核心物理结论，必须随幅值单调',
      evidence_level: 'CLOSED_FORM' });
    gates.push({ id: 'G4cf_imperfection_closedform', name: 'V4 各缺陷幅值曲线与峰值均与封闭解一致（曲线≤1e-7，峰值≤1%）', tol: 0, actual: allCf ? 0 : 1,
      pass: allCf, rationale: '扰动后无应力装配的封闭解独立可算，逐档核对',
      evidence_level: 'CLOSED_FORM' });
    cases.push({ id: 'V4', name: '三脚架初始缺陷敏感性（顶点预降低，无应力装配）',
      peaks, perfect_peak_N: tripodPeakPerfect,
      note: '缺陷幅值为演示用几何扰动；实物缺陷分布未经试验标定' });
  }

  /* ============ C3 整塔 GNIA：LBA 振型缺陷 + 荷载控制极限荷载 ============ */
  {
    const prev = global.window;
    const sandbox = {};
    global.window = sandbox;
    try { require('../kernel/engine.js'); }
    finally { if (prev === undefined) delete global.window; else global.window = prev; }
    const frame = sandbox.Engine.simulateCanvas({
      schema_version: '1.0', solver: 'formula', case_id: 'gnia-tower', load_case: 'level2_6kg_asym',
      source: 'verification',
      material: { E_GPa: MATERIAL_REFERENCE.E_GPa, density_g_cm3: MATERIAL_REFERENCE.density_g_cm3 },
      structure: { preset: 'transmission_tower', design_variables: {
        taper_ratio: 0.15, arm_overhang_mm: 200, arm_height_mm: 85, section_id: '3x3', screw_count: 4 } },
    });
    if (!frame.ok) throw new Error('整塔内核取模失败: ' + frame.error);
    const nodes = frame.nodes.map(n => ({ id: n.id, x: n.x, y: n.y, z: n.z }));
    const bars = frame.bars.map(b => ({ id: b.id, n1: b.n1, n2: b.n2, A_mm2: A_MM2, E_MPa: E_MPA }));
    const F_ref = new Float64Array(3 * nodes.length);
    const hangLoads = [
      [frame.hangs.right, -(frame.load.kg_right || 0) * G_MS2],
      [frame.hangs.left, -(frame.load.kg_left || 0) * G_MS2],
    ];
    const nodeId2i = new Map(nodes.map((n, i) => [String(n.id), i]));
    for (const [hid, fz] of hangLoads) F_ref[3 * nodeId2i.get(String(hid)) + 2] = fz;
    const appliedN = hangLoads.reduce((s, x) => s + Math.abs(x[1]), 0);

    const lba = criticalBucklingFactor(nodes, bars, frame.feet,
      hangLoads.map(([id, fz]) => ({ id, FZ: fz })), { seed: 90210 });
    const H = FIXED_ENVELOPE.tower_height_mm;
    const modeMax = Math.max(...lba.modeFull.map(Math.abs));
    const unitMode = lba.modeFull.map(x => x / modeMax); // max 分量归一 → 幅值即最大节点偏差

    const amps = [0, H / 500, H / 200];
    const runs = [];
    for (const amp of amps) {
      // 初始缺陷方向：LBA 特征向量符号任意，GNIA 标准做法取 ± 两方向的最不利值
      const signs = amp === 0 ? [0] : [1, -1];
      const variants = [];
      for (const s of signs) {
        const nodesP = nodes.map((n, i) => ({
          id: n.id,
          x: n.x + s * amp * unitMode[3 * i],
          y: n.y + s * amp * unitMode[3 * i + 1],
          z: n.z + s * amp * unitMode[3 * i + 2],
        }));
        const sys = buildSystem(nodesP, bars, frame.feet); // 原长取自扰动后几何（无应力装配）
        const lim = findLimitLoad(sys, F_ref, {
          lambdaMax: 1.5 * lba.lambda_cr, rampSteps: 40, relTol: 1e-4,
        });
        variants.push({
          sign: s, lambda_limit: lim.lambdaLimit, censored: lim.censored,
          limit_max_disp_mm: lim.limit_max_disp_mm ?? null, bisections: lim.bisections,
          bracket: lim.bracket ?? null,
          path: lim.points.map(p => ({ lambda: p.lambda, converged: p.converged, max_disp_mm: p.max_disp_mm ?? null })),
        });
      }
      const worst = variants.reduce((m, v) => (v.lambda_limit < m.lambda_limit ? v : m), variants[0]);
      runs.push({
        imperfection_mm: amp, imperfection_ratio: amp ? `1/${Math.round(H / amp)}` : '完美',
        lambda_limit: worst.lambda_limit, worst_sign: worst.sign, censored: worst.censored,
        limit_load_N: worst.lambda_limit * appliedN, limit_max_disp_mm: worst.limit_max_disp_mm ?? null,
        bisections: worst.bisections, bracket: worst.bracket ?? null,
        variants: variants.map(v => ({ sign: v.sign, lambda_limit: v.lambda_limit, censored: v.censored })),
        path: worst.path,
      });
    }
    const perfect = runs[0], h500 = runs[1], h200 = runs[2];
    const belowLba = !h200.censored && h200.lambda_limit > 0 && h200.lambda_limit < lba.lambda_cr;
    gates.push({ id: 'G5_tower_limit_finite_below_lba', name: `C3 整塔 H/200 缺陷极限荷载因子有限且 < λ_LBA（${lba.lambda_cr.toFixed(2)}）`, tol: 0, actual: belowLba ? 0 : 1,
      pass: belowLba, rationale: '冻结几何 LBA 是上界估计；缺陷+大变形极限不得高于特征值，且必须收敛于有限值',
      evidence_level: 'UNCALIBRATED_ASSUMPTION' });
    const mono = h200.lambda_limit <= h500.lambda_limit + 1e-6 && h500.lambda_limit <= perfect.lambda_limit + 1e-6
      && !h200.censored && !h500.censored;
    gates.push({ id: 'G6_tower_imperfection_sensitivity', name: 'C3 整塔最不利方向缺陷极限荷载单调不增（完美 ≥ H/500 ≥ H/200）', tol: 0, actual: mono ? 0 : 1,
      pass: mono, rationale: '缺陷敏感性方向必须符合物理（最不利方向下缺陷越大承载越低）；LBA 振型符号任意，取 ± 双向最小值',
      evidence_level: 'UNCALIBRATED_ASSUMPTION' });
    cases.push({
      id: 'C3', name: '整塔 GNIA 极限荷载（level2 非对称 6kg 比例加载）',
      input_hash: hashOf({ nodes, bars, feet: frame.feet, loads: hangLoads }),
      reference: { applied_N: appliedN, lba_lambda_cr: lba.lambda_cr, lba_critical_load_N: lba.lambda_cr * appliedN,
        lba_iterations: lba.iterations },
      imperfection_basis: `LBA 一阶振型，最大节点偏差 ${H}/500 与 ${H}/200 mm（幅值为工程常用假定，未经实测标定）`,
      runs,
      gnia_over_lba_ratio: runs.map(x => ({ imperfection_ratio: x.imperfection_ratio, ratio: x.lambda_limit / lba.lambda_cr })),
    });
  }

  const allPass = gates.every(g => g.pass);
  const report = {
    suite: 'geometric_nonlinear_gnia',
    generated_at: new Date().toISOString(),
    node: process.version,
    method: {
      element: '2 节点 corotational 桁架，工程应变 N=EA(L−L0)/L0',
      tangent: 'k = (EA/L0)·b bᵀ + (N/L)·(G − b bᵀ)，b=[−c;c]；已由数值 Jacobian 独立验证（G0）',
      equilibrium: 'F_int(u)=λF_ext，Newton-Raphson + 回溯线搜索',
      path_following: '位移控制（过极值点全曲线）；荷载控制 + 二分求极限荷载',
      imperfection: '沿 LBA 一阶振型扰动初始构形，杆件原长取自扰动后几何（无应力装配）',
    },
    constants: { E_MPA, A_mm2: A_MM2, g: G_MS2, tower_height_mm: FIXED_ENVELOPE.tower_height_mm },
    gates, cases, all_pass: allPass,
  };
  const dir = path.join(__dirname, 'results');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'gnia-latest.json'), JSON.stringify(report, null, 2));

  for (const g of gates) console.log((g.pass ? 'PASS ' : 'FAIL ') + `${g.id}  ${g.name}  actual=${Number(g.actual).toExponential(3)} tol=${g.tol}`);
  const v2 = cases.find(c => c.id === 'V2'), v3 = cases.find(c => c.id === 'V3');
  console.log(`V2 两杆浅拱: 峰值 GNIA=${v2.peak_gnia_N.toFixed(3)} N vs 封闭解=${v2.peak_cf_N.toFixed(3)} N（曲线最大偏差 ${v2.max_rel_err.toExponential(2)}）`);
  console.log(`V3 三脚架:   峰值 GNIA=${v3.peak_gnia_N.toFixed(3)} N vs 封闭解=${v3.peak_cf_N.toFixed(3)} N（zc*=${v3.peak_gnia_zc.toFixed(1)}，曲线最大偏差 ${v3.max_rel_err.toExponential(2)}）`);
  const v4 = cases.find(c => c.id === 'V4');
  console.log('V4 缺陷敏感性:', v4.peaks.map(p => `δ=${p.delta_mm}mm→${p.peak_gnia_N.toFixed(1)}N`).join(' '));
  const c3 = cases.find(c => c.id === 'C3');
  for (const x of c3.runs) console.log(`C3 ${x.imperfection_ratio}: λ_L=${x.lambda_limit.toFixed(3)}（= ${x.limit_load_N.toFixed(1)} N）${x.censored ? '（未达极限，截尾）' : ''} | λ_L/λ_LBA=${(x.lambda_limit / c3.reference.lba_lambda_cr).toFixed(4)}`);
  console.log('报告:', 'server/verify/results/gnia-latest.json');
  process.exit(allPass ? 0 : 1);
}

main();
