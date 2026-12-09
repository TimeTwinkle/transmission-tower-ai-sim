/* server/verify/truss-solver.js — 独立第二求解器（云端路径，纯 Node 零依赖）。
 *
 * 独立性声明（证据等级 SECOND_SOLVER_INDEP_CODE）：
 *  - 与 kernel/engine.js 完全不同的代码路径与单元假定：这里是铰接空间桁架（每节点 3 个平移自由度），
 *    内核是刚接空间梁（6 自由度 Euler-Bernoulli）；
 *  - 本文件自带方向余弦组装与部分主元高斯消元，不引用 kernel 的 linalg / frameElement；
 *  - 输入直接接受节点力分量 (N)，不复用内核的 kg 挂点荷载约定。
 * 局限：同语言（Node）独立实现，证据强度低于第三方求解器 OpenSees（本地交叉核对见 verify/opensees/）。
 */
'use strict';

/**
 * @param {Array<{id:string,x:number,y:number,z:number}>} nodes
 * @param {Array<{id?:string,n1:string,n2:string,A_mm2:number,E_MPa:number}>} bars
 * @param {string[]} fixedNodeIds 铰接支座：约束 3 个平移自由度
 * @param {Array<{id:string,FX?:number,FY?:number,FZ?:number}>} forces 节点外力（N）
 * @returns {{ok:boolean, error?:string, nodes:Array, bars:Array, reactions:Object}}
 */
function solveTruss3D(nodes, bars, fixedNodeIds, forces) {
  const n = nodes.length;
  if (n < 2) return { ok: false, error: '节点数 < 2' };
  const index = new Map();
  nodes.forEach((nd, i) => index.set(String(nd.id), i));
  const ndof = 3 * n;
  const K = Array.from({ length: ndof }, () => new Float64Array(ndof));
  const F = new Float64Array(ndof);

  for (const b of bars) {
    const i = index.get(String(b.n1)), j = index.get(String(b.n2));
    if (i == null || j == null) return { ok: false, error: '杆件引用未知节点 ' + b.id };
    const p = nodes[i], q = nodes[j];
    const dx = q.x - p.x, dy = q.y - p.y, dz = q.z - p.z;
    const L = Math.hypot(dx, dy, dz);
    if (!(L > 0)) return { ok: false, error: '零长度杆件 ' + b.id };
    const c = [dx / L, dy / L, dz / L];
    const k = (Number(b.E_MPa) * Number(b.A_mm2)) / L;
    const dofs = [3 * i, 3 * i + 1, 3 * i + 2, 3 * j, 3 * j + 1, 3 * j + 2];
    // ke = k * (c c^T)，2 节点桁架单元 6x6
    for (let a = 0; a < 6; a++) {
      for (let bb = 0; bb < 6; bb++) {
        const sa = a < 3 ? 1 : -1, sb = bb < 3 ? 1 : -1;
        K[dofs[a]][dofs[bb]] += sa * sb * k * c[a % 3] * c[bb % 3];
      }
    }
  }
  for (const f of forces || []) {
    const i = index.get(String(f.id));
    if (i == null) return { ok: false, error: '荷载引用未知节点 ' + f.id };
    F[3 * i] += Number(f.FX || 0);
    F[3 * i + 1] += Number(f.FY || 0);
    F[3 * i + 2] += Number(f.FZ || 0);
  }

  const fixed = new Set();
  for (const fid of fixedNodeIds || []) {
    const i = index.get(String(fid));
    if (i == null) return { ok: false, error: '支座引用未知节点 ' + fid };
    fixed.add(3 * i); fixed.add(3 * i + 1); fixed.add(3 * i + 2);
  }
  const free = [];
  for (let d = 0; d < ndof; d++) if (!fixed.has(d)) free.push(d);
  if (!free.length) return { ok: false, error: '全部自由度被约束' };

  // 部分主元高斯消元（独立实现）
  const m = free.length;
  const A = free.map(d => free.map(e => K[d][e]));
  const b = free.map(d => F[d]);
  for (let col = 0; col < m; col++) {
    let piv = col;
    for (let r = col + 1; r < m; r++) if (Math.abs(A[r][col]) > Math.abs(A[piv][col])) piv = r;
    if (Math.abs(A[piv][col]) < 1e-14) return { ok: false, error: '刚度矩阵奇异（机构 / 约束不足），主元=' + A[piv][col] };
    if (piv !== col) { [A[piv], A[col]] = [A[col], A[piv]]; const tmp = b[piv]; b[piv] = b[col]; b[col] = tmp; }
    for (let r = col + 1; r < m; r++) {
      const f = A[r][col] / A[col][col];
      for (let cc = col; cc < m; cc++) A[r][cc] -= f * A[col][cc];
      b[r] -= f * b[col];
    }
  }
  const uf = new Float64Array(m);
  for (let r = m - 1; r >= 0; r--) {
    let s = b[r];
    for (let cc = r + 1; cc < m; cc++) s -= A[r][cc] * uf[cc];
    uf[r] = s / A[r][r];
  }
  const u = new Float64Array(ndof);
  free.forEach((d, k) => { u[d] = uf[k]; });

  // 反力 R = K u - F
  const R = new Float64Array(ndof);
  for (let i = 0; i < ndof; i++) {
    let s = 0;
    for (let j = 0; j < ndof; j++) s += K[i][j] * u[j];
    R[i] = s - F[i];
  }
  const outNodes = nodes.map((nd) => {
    const i = index.get(String(nd.id));
    return { id: String(nd.id), ux: u[3 * i], uy: u[3 * i + 1], uz: u[3 * i + 2],
      mag: Math.hypot(u[3 * i], u[3 * i + 1], u[3 * i + 2]) };
  });
  const outBars = bars.map((b) => {
    const i = index.get(String(b.n1)), j = index.get(String(b.n2));
    const p = nodes[i], q = nodes[j];
    const L0 = Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z);
    const c = [(q.x - p.x) / L0, (q.y - p.y) / L0, (q.z - p.z) / L0];
    const du = [u[3 * j] - u[3 * i], u[3 * j + 1] - u[3 * i + 1], u[3 * j + 2] - u[3 * i + 2]];
    const axial = du[0] * c[0] + du[1] * c[1] + du[2] * c[2];
    const N = Number(b.E_MPa) * Number(b.A_mm2) * axial / L0; // 拉力为正
    return { id: String(b.id || b.n1 + '-' + b.n2), n1: String(b.n1), n2: String(b.n2),
      L_mm: L0, N_N: N, stress_MPa: N / Number(b.A_mm2), elongation_mm: axial };
  });
  const reactions = {};
  for (const fid of fixedNodeIds || []) {
    const i = index.get(String(fid));
    reactions[String(fid)] = { FX: R[3 * i], FY: R[3 * i + 1], FZ: R[3 * i + 2] };
  }
  return { ok: true, nodes: outNodes, bars: outBars, reactions, _K: K, _u: u };
}

/**
 * 部分主元高斯消元求解 A x = b（独立实现，供 LBA 逆迭代等复用）。
 * @param {Array<Array<number>>|Float64Array[]} A 方阵（不会被修改）
 * @param {Array<number>|Float64Array} b
 * @returns {{ok:boolean, error?:string, x:number[]}}
 */
function solveLinearSystem(A, b) {
  const m = A.length;
  const M = A.map(row => row.slice());
  const y = b.slice();
  for (let col = 0; col < m; col++) {
    let piv = col;
    for (let r = col + 1; r < m; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
    if (Math.abs(M[piv][col]) < 1e-14) return { ok: false, error: '矩阵奇异，主元=' + M[piv][col], x: [] };
    if (piv !== col) { [M[piv], M[col]] = [M[col], M[piv]]; const tmp = y[piv]; y[piv] = y[col]; y[col] = tmp; }
    for (let r = col + 1; r < m; r++) {
      const f = M[r][col] / M[col][col];
      for (let cc = col; cc < m; cc++) M[r][cc] -= f * M[col][cc];
      y[r] -= f * y[col];
    }
  }
  const x = new Array(m).fill(0);
  for (let r = m - 1; r >= 0; r--) {
    let s = y[r];
    for (let cc = r + 1; cc < m; cc++) s -= M[r][cc] * x[cc];
    x[r] = s / M[r][r];
  }
  return { ok: true, x };
}

module.exports = { solveTruss3D, solveLinearSystem };
