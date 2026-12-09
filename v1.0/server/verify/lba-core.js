/* server/verify/lba-core.js — 线性屈曲分析（LBA）核心算法（供 lba.js / gnia.js 复用）。
 * 纯 Node 零依赖：几何刚度组装 + 确定性幂迭代特征值。方法与验证见 lba.js 头注释。
 */
'use strict';
const { solveTruss3D, solveLinearSystem } = require('./truss-solver');

/** 确定性伪随机单位向量（LCG），保证回归可复现 */
function seededUnitVector(m, seed = 20240517) {
  let s = seed >>> 0;
  const v = new Array(m);
  let norm = 0;
  for (let k = 0; k < m; k++) {
    s = (Math.imul(1103515245, s) + 12345) >>> 0;
    v[k] = (s / 2147483648) - 1;
    norm += v[k] * v[k];
  }
  norm = Math.sqrt(norm);
  return v.map(x => x / norm);
}

/** 组装全局几何刚度 Kg（ndof×ndof），N0 拉力为正。
 * 单元几何刚度 = (N0/L)·(G − b·bᵀ)，b=[−c;c]，G=[[I,−I],[−I,I]]（corotational 桁架切线的几何部分）。
 * 注意：勿与 Total-Lagrangian 公式 (N0/L)·G 混淆——后者漏掉 −(N0/L)·b·bᵀ，
 * 在弯曲主导模态（如三脚架顶点竖向）上会给出错误特征值（本项目曾由此产生循环验证，已修正）。 */
function assembleKg(nodes, bars, nById, index) {
  const ndof = 3 * nodes.length;
  const Kg = Array.from({ length: ndof }, () => new Float64Array(ndof));
  for (const b of bars) {
    const i = index.get(String(b.n1)), j = index.get(String(b.n2));
    const p = nodes[i], q = nodes[j];
    const L = Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z);
    const N0 = nById.get(b.id) || 0;
    const c = [(q.x - p.x) / L, (q.y - p.y) / L, (q.z - p.z) / L];
    const g = N0 / L;
    const dofs = [3 * i, 3 * i + 1, 3 * i + 2, 3 * j, 3 * j + 1, 3 * j + 2];
    for (let a = 0; a < 6; a++) {
      const sa = a < 3 ? 1 : -1;
      for (let bb = 0; bb < 6; bb++) {
        const sb = bb < 3 ? 1 : -1;
        const delta = (a % 3) === (bb % 3) ? 1 : 0;
        // (G − b bᵀ)_{ab} = s_a·s_b·(δ_ab − c_a·c_b)
        Kg[dofs[a]][dofs[bb]] += g * sa * sb * (delta - c[a % 3] * c[bb % 3]);
      }
    }
  }
  return Kg;
}

/** 幂迭代求 B=-Kff⁻¹Kg_ff 主导特征值 μ，返回 {mu, lambda_cr, mode, modeFull, iterations, reference_forces} */
function criticalBucklingFactor(nodes, bars, fixedNodeIds, forces, opts = {}) {
  const lin = solveTruss3D(nodes, bars, fixedNodeIds, forces);
  if (!lin.ok) throw new Error('LBA 参考静力求解失败：' + lin.error);
  const index = new Map();
  nodes.forEach((nd, i) => index.set(String(nd.id), i));
  const nById = new Map(lin.bars.map(b => [b.id, b.N_N]));
  const Kg = assembleKg(nodes, bars, nById, index);
  const fixed = new Set();
  for (const fid of fixedNodeIds) {
    const i = index.get(String(fid));
    for (let k = 0; k < 3; k++) fixed.add(3 * i + k);
  }
  const free = [];
  for (let d = 0; d < 3 * nodes.length; d++) if (!fixed.has(d)) free.push(d);
  const m = free.length;
  const Kff = free.map(d => free.map(e => lin._K[d][e]));
  const Kgff = free.map(d => free.map(e => Kg[d][e]));
  const matVec = (M, x) => {
    const y = new Array(m).fill(0);
    for (let r = 0; r < m; r++) { let s = 0; const row = M[r]; for (let c = 0; c < m; c++) s += row[c] * x[c]; y[r] = s; }
    return y;
  };
  let v = seededUnitVector(m, opts.seed || 20240517);
  let muPrev = NaN, mu = NaN, iter = 0;
  const maxIter = 2000;
  for (; iter < maxIter; iter++) {
    const w = matVec(Kgff, v).map(x => -x); // w = -Kgff·v
    const sol = solveLinearSystem(Kff, w);   // y = Kff⁻¹·w = B·v
    if (!sol.ok) throw new Error('LBA 方程求解失败：' + sol.error);
    const y = sol.x;
    const vy = v.reduce((s, x, k) => s + x * y[k], 0);
    const vv = v.reduce((s, x) => s + x * x, 1e-300);
    mu = vy / vv; // Rayleigh 商
    const yn = Math.sqrt(y.reduce((s, x) => s + x * x, 0));
    v = y.map(x => x / yn);
    if (Number.isFinite(muPrev) && Math.abs(mu - muPrev) <= 1e-10 * Math.max(1, Math.abs(mu))) break;
    muPrev = mu;
  }
  const modeFull = new Array(3 * nodes.length).fill(0);
  free.forEach((d, k) => { modeFull[d] = v[k]; });
  return {
    mu, lambda_cr: 1 / mu, iterations: iter + 1, converged: iter < maxIter,
    modeFull,
    mode: nodes.map((nd) => {
      const i = index.get(String(nd.id));
      return { id: String(nd.id), phi: [modeFull[3 * i], modeFull[3 * i + 1], modeFull[3 * i + 2]],
        mag: Math.hypot(modeFull[3 * i], modeFull[3 * i + 1], modeFull[3 * i + 2]) };
    }),
    reference_forces: lin.bars.map(b => ({ id: b.id, N0_N: b.N_N, L_mm: b.L_mm })),
  };
}

module.exports = { seededUnitVector, assembleKg, criticalBucklingFactor };
