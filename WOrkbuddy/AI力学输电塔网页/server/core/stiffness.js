/* stiffness.js — 直接刚度法杆系求解（维度A 空间桁架 / 维度B 空间刚架）。
 * 移植自 core/stiffness.py，用 linalg.js 替代 numpy。
 * 通用化：逐杆截面、自定义加载节点/方向，不再绑死输电塔挂点。
 * 纯函数，零 IO/DOM。
 */
'use strict';
const { SECTIONS, ASSUMPTIONS, G_MS2, resolveLoadCase } = require('./schema');
const L = require('./linalg');

function round(x, n = 4) { const p = 10 ** n; return Math.round(x * p) / p; }

function sectionProps(sectionId, E_MPa) {
  const s = SECTIONS[sectionId];
  const I = s.I_min_mm4;
  const G = E_MPa / (2.0 * (1.0 + ASSUMPTIONS.poisson_ratio));
  return { A: s.A_mm2, I, J: 2.0 * I, E: E_MPa, G, b: s.b_mm };
}

function trussElement(p1, p2, EA) {
  const d = [p2.x - p1.x, p2.y - p1.y, p2.z - p1.z];
  const len = L.norm(d);
  const c = d.map(v => v / len);
  // 6x6 整体刚度 = EA/L * [[cc,-cc],[-cc,cc]]
  const k = L.zeros(6, 6);
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) {
      const v = (EA / len) * c[i] * c[j];
      k[i][j] += v; k[i + 3][j + 3] += v;
      k[i][j + 3] -= v; k[i + 3][j] -= v;
    }
  return { k, len, c };
}

/** 空间梁单元：返回 {kg(整体12x12), kloc(局部12x12), T(12x12), len} */
function frameElement(p1, p2, props) {
  const d = [p2.x - p1.x, p2.y - p1.y, p2.z - p1.z];
  const len = L.norm(d);
  const ex = d.map(v => v / len);
  let ref = [0, 0, 1];
  if (Math.abs(L.dot(ex, ref)) > 0.999) ref = [0, 1, 0];
  let ey = L.cross(ref, ex);
  const eyn = L.norm(ey); ey = ey.map(v => v / eyn);
  const ez = L.cross(ex, ey);
  const R = [ex, ey, ez]; // 3x3 行=局部轴在整体坐标的方向余弦

  const { E, G, A, I, J } = props;
  const k = L.zeros(12, 12);
  k[0][0] = k[6][6] = E * A / len; k[0][6] = k[6][0] = -E * A / len;
  k[3][3] = k[9][9] = G * J / len; k[3][9] = k[9][3] = -G * J / len;
  const a = 12 * E * I / len ** 3, b = 6 * E * I / len ** 2,
        cc = 4 * E * I / len, dd = 2 * E * I / len;
  // 绕局部 z 弯曲（uy, rot_z）
  k[1][1] += a; k[7][7] += a; k[1][7] += -a; k[7][1] += -a;
  k[1][5] += b; k[5][1] += b; k[7][5] += -b; k[5][7] += -b;
  k[1][11] += b; k[11][1] += b; k[7][11] += -b; k[11][7] += -b;
  k[5][5] += cc; k[11][11] += cc; k[5][11] += dd; k[11][5] += dd;
  // 绕局部 y 弯曲（uz, rot_y）
  k[2][2] += a; k[8][8] += a; k[2][8] += -a; k[8][2] += -a;
  k[2][4] += -b; k[4][2] += -b; k[8][4] += b; k[4][8] += b;
  k[2][10] += -b; k[10][2] += -b; k[8][10] += b; k[10][8] += b;
  k[4][4] += cc; k[10][10] += cc; k[4][10] += dd; k[10][4] += dd;

  const T = L.zeros(12, 12);
  for (let blk = 0; blk < 4; blk++)
    for (let i = 0; i < 3; i++)
      for (let j = 0; j < 3; j++) T[3 * blk + i][3 * blk + j] = R[i][j];

  const Rt = L.transpose(R);
  // kg = T^T · k · T，按 4 个 3x3 块计算（避免全 12x12 乘）
  const tmp = L.zeros(12, 12);
  for (let bi = 0; bi < 4; bi++)
    for (let bj = 0; bj < 4; bj++) {
      const block = L.zeros(3, 3);
      for (let i = 0; i < 3; i++)
        for (let j = 0; j < 3; j++)
          for (let m = 0; m < 3; m++)
            for (let n = 0; n < 3; n++)
              block[i][j] += R[m][i] * k[3 * bi + m][3 * bj + n] * R[n][j];
      for (let i = 0; i < 3; i++)
        for (let j = 0; j < 3; j++) tmp[3 * bi + i][3 * bj + j] = block[i][j];
    }
  return { kg: tmp, kloc: k, T, len };
}

/** 提取载荷：塔预设用挂点左/右；通用用 load_nodes */
function buildLoadVector(model, dofPer, idx, params, ndof) {
  const F = new Float64Array(ndof);
  const lc = resolveLoadCase(params.load_case, params.custom_loads);
  if (!lc) throw new Error('未解析到有效工况');
  if (model.hangs && model.hangs.right && model.hangs.left) {
    // 输电塔预设：kg_right / kg_left 竖向 -Z
    F[dofPer * idx[model.hangs.right] + 2] -= lc.kg_right * G_MS2;
    F[dofPer * idx[model.hangs.left] + 2] -= lc.kg_left * G_MS2;
  } else if (model.loadNodes) {
    // 通用：按顺序把 kg_right 给第0个、kg_left 给第1个加载节点（可扩）
    const ids = Object.values(model.hangs);
    if (ids[0] !== undefined) F[dofPer * idx[ids[0]] + 2] -= lc.kg_right * G_MS2;
    if (ids[1] !== undefined) F[dofPer * idx[ids[1]] + 2] -= lc.kg_left * G_MS2;
  }
  return F;
}

function assembleResponse(model, ids, idx, u, R, memberForces, kind) {
  const dofPer = kind === 'space_frame' ? 6 : 3;
  const hangDisp = {};
  for (const [side, hid] of Object.entries(model.hangs))
    hangDisp[side] = round(u[dofPer * idx[hid] + 2], 5);
  const topIds = Object.entries(model.nodes)
    .filter(([, v]) => Math.abs(v.z - 600) < 1e-6).map(([k]) => k);
  let topSway = 0;
  for (const t of topIds)
    topSway = Math.max(topSway, Math.hypot(u[dofPer * idx[t]], u[dofPer * idx[t] + 1]));

  const reactions = {};
  for (const fid of model.feet) {
    reactions[fid] = {
      FX: round(R[dofPer * idx[fid] + 0], 4),
      FY: round(R[dofPer * idx[fid] + 1], 4),
      FZ: round(R[dofPer * idx[fid] + 2], 4),
    };
  }
  const fzs = Object.values(reactions).map(v => v.FZ);
  const maxAbsStress = Math.max(0, ...memberForces.map(m => Math.abs(m.stress_MPa)));
  const maxCompN = Math.min(0, ...memberForces.map(m => m.N_N));
  return {
    model_kind: kind,
    max_abs_stress_MPa: round(maxAbsStress, 4),
    max_compression_N: round(maxCompN, 4),
    min_foot_FZ_N: round(Math.min(...fzs), 4),
    max_foot_FZ_N: round(Math.max(...fzs), 4),
    hang_deflection_mm: hangDisp,
    max_hang_deflection_mm: round(Math.max(0, ...Object.values(hangDisp).map(Math.abs)), 5),
    top_sway_mm: round(topSway, 5),
    reactions, member_forces: memberForces,
  };
}

/** 维度A：空间桁架（3DOF/节点，铰接） */
function solveTruss(model, params, mat) {
  const ids = Object.keys(model.nodes);
  const idx = {}; ids.forEach((nid, i) => idx[nid] = i);
  const ndof = 3 * ids.length;
  const K = L.zeros(ndof, ndof);
  const E = Number(mat.E_GPa || 6.0) * 1000.0;
  const propsCache = {};
  const propsFor = sid => propsCache[sid] || (propsCache[sid] = sectionProps(sid, E));
  const elem = [];
  for (const b of model.bars) {
    const pr = propsFor(b.section_id);
    const EA = pr.E * pr.A;
    const { k, len, c } = trussElement(model.nodes[b.n1], model.nodes[b.n2], EA);
    const dofs = [3 * idx[b.n1], 3 * idx[b.n1] + 1, 3 * idx[b.n1] + 2,
                  3 * idx[b.n2], 3 * idx[b.n2] + 1, 3 * idx[b.n2] + 2];
    for (let a = 0; a < 6; a++) for (let bb = 0; bb < 6; bb++) K[dofs[a]][dofs[bb]] += k[a][bb];
    elem.push({ b, dofs, len, c, EA, A: pr.A });
  }
  const F = buildLoadVector(model, 3, idx, params, ndof);
  const fixed = new Set();
  for (const fid of model.feet) for (let i = 0; i < 3; i++) fixed.add(3 * idx[fid] + i);
  const free = []; for (let d = 0; d < ndof; d++) if (!fixed.has(d)) free.push(d);
  const Kff = L.submatrix(K, free, free);
  const reg = L.trace(Kff) / free.length * 1e-12;
  for (let i = 0; i < free.length; i++) Kff[i][i] += reg;
  const uf = L.solve(Kff, Array.from(F).filter((_, d) => free.includes(d)));
  const u = new Float64Array(ndof);
  free.forEach((d, i) => u[d] = uf[i]);
  // R = K·u − F
  const R = new Float64Array(ndof);
  for (let i = 0; i < ndof; i++) {
    let s = 0; for (let j = 0; j < ndof; j++) s += K[i][j] * u[j];
    R[i] = s - F[i];
  }
  const memberForces = elem.map(e => {
    const u1 = [u[e.dofs[0]], u[e.dofs[1]], u[e.dofs[2]]];
    const u2 = [u[e.dofs[3]], u[e.dofs[4]], u[e.dofs[5]]];
    const du = [u2[0] - u1[0], u2[1] - u1[1], u2[2] - u1[2]];
    const N = (e.EA / e.len) * L.dot(e.c, du);
    return { id: e.b.id, group: e.b.group, N_N: round(N, 4),
             stress_MPa: round(N / e.A, 4), L_mm: round(e.len, 3) };
  });
  return assembleResponse(model, ids, idx, u, R, memberForces, 'space_truss');
}

/** 维度B：空间刚架（6DOF/节点，刚接含弯曲/扭转） */
function solveFrame(model, params, mat) {
  const ids = Object.keys(model.nodes);
  const idx = {}; ids.forEach((nid, i) => idx[nid] = i);
  const ndof = 6 * ids.length;
  const K = L.zeros(ndof, ndof);
  const E = Number(mat.E_GPa || 6.0) * 1000.0;
  const propsCache = {};
  const propsFor = sid => propsCache[sid] || (propsCache[sid] = sectionProps(sid, E));
  const elem = [];
  for (const b of model.bars) {
    const pr = propsFor(b.section_id);
    const { kg } = frameElement(model.nodes[b.n1], model.nodes[b.n2], pr);
    // 12 自由度顺序须与 kg 一致：[n1 0..5, n2 0..5]
    const ordered = [...Array(6).keys()].map(i => 6 * idx[b.n1] + i)
      .concat([...Array(6).keys()].map(i => 6 * idx[b.n2] + i));
    for (let a = 0; a < 12; a++) for (let bb = 0; bb < 12; bb++) K[ordered[a]][ordered[bb]] += kg[a][bb];
    elem.push({ b, dofs: ordered, pr });
  }
  const F = buildLoadVector(model, 6, idx, params, ndof);
  const fixed = new Set();
  for (const fid of model.feet) for (let i = 0; i < 6; i++) fixed.add(6 * idx[fid] + i);
  const free = []; for (let d = 0; d < ndof; d++) if (!fixed.has(d)) free.push(d);
  const Kff = L.submatrix(K, free, free);
  const reg = L.trace(Kff) / free.length * 1e-12;
  for (let i = 0; i < free.length; i++) Kff[i][i] += reg;
  const freeSet = new Set(free);
  const Ffree = Array.from(F).filter((_, d) => freeSet.has(d));
  const uf = L.solve(Kff, Ffree);
  const u = new Float64Array(ndof);
  free.forEach((d, i) => u[d] = uf[i]);
  const R = new Float64Array(ndof);
  for (let i = 0; i < ndof; i++) {
    let s = 0; for (let j = 0; j < ndof; j++) s += K[i][j] * u[j];
    R[i] = s - F[i];
  }
  const memberForces = [];
  for (const e of elem) {
    const { kloc, T, len } = frameElement(model.nodes[e.b.n1], model.nodes[e.b.n2], e.pr);
    const ue = e.dofs.map(d => u[d]);
    // fl = kloc · (T · ue)
    const Tue = L.zeros(12, 1);
    for (let i = 0; i < 12; i++) for (let j = 0; j < 12; j++) Tue[i][0] += T[i][j] * ue[j];
    const fl = L.zeros(12, 1);
    for (let i = 0; i < 12; i++) for (let j = 0; j < 12; j++) fl[i][0] += kloc[i][j] * Tue[j][0];
    const N = fl[0][0];
    const Mmax = Math.max(Math.abs(fl[4][0]), Math.abs(fl[5][0]), Math.abs(fl[10][0]), Math.abs(fl[11][0]));
    const cHalf = e.pr.b / 2.0;
    const stress = Math.abs(N) / e.pr.A + Mmax * cHalf / e.pr.I;
    memberForces.push({ id: e.b.id, group: e.b.group, N_N: round(N, 4),
                        stress_MPa: round(stress, 4), L_mm: round(len, 3) });
  }
  return assembleResponse(model, ids, idx, u, R, memberForces, 'space_frame');
}

module.exports = { solveTruss, solveFrame, frameElement, trussElement };
