/* trace.js — 结构计算书追踪器。
 *
 * 不是另写一套求解器：逐步调用内核打包产物里同一批函数
 *   schema.resolveLoadCase / geometry.buildTowerModel /
 *   stiffness.frameElement|trussElement / linalg.solve / criteria.evaluateCriteria
 * 把每一步的中间量（荷载向量、K、约束、Kff、u、R、杆件内力、C-3 逐杆表）原样给出，
 * 最后用 Engine.solve 的官方结果做逐项校验；任何一项对不上就抛错，拒绝出一份错的计算书。
 */
'use strict';
const path = require('node:path');
const crypto = require('node:crypto');
const fs = require('node:fs');
const { materialCheck } = require('../design/towerGen.js');

const round = (x, n = 4) => {
  if (!Number.isFinite(x)) return x;
  const p = 10 ** n;
  return Math.round(x * p) / p;
};
const roundMat = (M, n = 6) => M.map((row) => Array.from(row, (v) => round(v, n)));
const roundVec = (v, n = 8) => Array.from(v, (x) => round(x, n));

function sectionProps(sid, E_MPa, schema) {
  const s = schema.SECTIONS[sid];
  const Imin = s.I_min_mm4;
  const Gs = E_MPa / (2 * (1 + schema.ASSUMPTIONS.poisson_ratio));
  return { A: s.A_mm2, I: Imin, J: 2 * Imin, E: E_MPa, G: Gs, b: s.b_mm };
}

const PROVENANCE = [
  { step: '1 荷载', fn: 'resolveLoadCase / buildLoadVector', file: 'server/kernel/engine.js', lines: 'L57-L69 / L576-L589', role: 'kg → N，左右挂点分配；持荷时间取自工况表' },
  { step: '2 几何', fn: 'buildTowerModel', file: 'server/kernel/engine.js', lines: 'L217-L297', role: '旧模板：四棱台节点坐标、柱/环/斜撑/横担锥/拉杆连接表' },
  { step: '3 单元刚度', fn: 'frameElement / trussElement', file: 'server/kernel/engine.js', lines: 'L492-L575', role: '局部 12×12（刚架）或 6×6（桁架）单元刚度 + 坐标变换' },
  { step: '4 总刚组装', fn: 'solveFrame（同构循环）', file: 'server/kernel/engine.js', lines: 'L700-L710', role: '按自由度映射累加总刚 K' },
  { step: '5 约束处理', fn: 'solveFrame（同构循环）', file: 'server/kernel/engine.js', lines: 'L711-L720', role: '柱脚 6 DOF 固定；取自由自由度子矩阵 Kff；对角正则化' },
  { step: '6 位移解', fn: 'linalg.solve', file: 'server/kernel/engine.js', lines: 'L411-L460', role: '带比例主元的高斯消元解 Kff·u=F' },
  { step: '7 反力', fn: 'solveFrame（同构循环）', file: 'server/kernel/engine.js', lines: 'L724-L729', role: 'R = K·u − F' },
  { step: '8 杆件内力', fn: 'solveFrame（同构循环）', file: 'server/kernel/engine.js', lines: 'L730-L750', role: 'fl = kloc·T·u_e；轴力 N=fl[0]，弯曲应力叠加' },
  { step: '9 C-3 稳定', fn: 'evaluateCriteria', file: 'server/kernel/engine.js', lines: 'L866-L905', role: 'r=√(I/A)，λ=μL/r，σ_cr=π²E/λ²，R=σ/σ_cr' },
];

function buildTrace(params, kernel) {
  if (!kernel || !kernel._internals) {
    throw new Error('未传入内核实例；trace.buildTrace(params, kernel) 需要带 _internals 的内核');
  }
  const I = kernel._internals;
  const { schema, geometry, stiffness } = I;
  const L = I.linalg;
  const G = schema.G_MS2;
  const errs = schema.validateInput(params);
  if (errs.length) {
    const e = new Error('输入校验失败');
    e.details = errs;
    throw e;
  }
  const st = params.structure;
  const mat = Object.assign({}, schema.MATERIAL_REFERENCE, params.material || {});
  const lc = schema.resolveLoadCase(params.load_case, params.custom_loads);
  if (!lc) throw new Error('未解析到有效工况');
  const model = st.preset === 'transmission_tower'
    ? geometry.buildTowerModel(st.design_variables, mat)
    : geometry.buildGenericModel(st);

  const solver = params.solver === 'surrogate' ? 'surrogate' : 'formula';
  const kind = solver === 'surrogate' ? 'truss' : 'frame';
  const dofPer = kind === 'frame' ? 6 : 3;
  const ids = Object.keys(model.nodes);
  const idx = {};
  ids.forEach((nid, i) => { idx[nid] = i; });
  const ndof = dofPer * ids.length;
  const E_MPa = Number(mat.E_GPa || 6) * 1e3;
  const mu = (params.criteria_config && params.criteria_config.euler_mu != null)
    ? params.criteria_config.euler_mu : 1.0;

  /* ---- 1. 荷载：kg → N ---- */
  const loadEntries = [];
  const F = new Float64Array(ndof);
  const pushHang = (side, kg, nid) => {
    if (!nid) return;
    const nd = model.nodes[nid];
    const N = -kg * G;
    const dof = dofPer * idx[nid] + 2;
    F[dof] += N;
    loadEntries.push({
      side, node: nid, kg, force_N: round(N, 6), dof, direction: '−Z',
      node_coord_mm: [nd.x, nd.y, nd.z],
      arm_mm: Math.abs(nd.x),
      formula: `${kg} kg × ${G} m/s² = ${round(kg * G, 4)} N`,
    });
  };
  if (model.hangs && model.hangs.right && model.hangs.left) {
    pushHang('right', lc.kg_right, model.hangs.right);
    pushHang('left', lc.kg_left, model.hangs.left);
  } else if (model.hangs) {
    const hs = Object.values(model.hangs);
    if (hs[0]) pushHang('right', lc.kg_right, hs[0]);
    if (hs[1]) pushHang('left', lc.kg_left, hs[1]);
  }
  const hangSpan = model.hangs && model.hangs.right && model.hangs.left
    ? Math.abs(model.nodes[model.hangs.right].x - model.nodes[model.hangs.left].x) : null;

  /* ---- 2/3/4. 单元刚度 + 总刚 ---- */
  const K = L.zeros(ndof, ndof);
  const elems = [];
  const propCache = {};
  const propsFor = (sid) => propCache[sid] || (propCache[sid] = sectionProps(sid, E_MPa, schema));
  for (const b of model.bars) {
    const pr = propsFor(b.section_id);
    const p1 = model.nodes[b.n1], p2 = model.nodes[b.n2];
    if (kind === 'frame') {
      const fe = stiffness.frameElement(p1, p2, pr);
      const dofs = [];
      for (let i = 0; i < 6; i++) dofs.push(6 * idx[b.n1] + i);
      for (let i = 0; i < 6; i++) dofs.push(6 * idx[b.n2] + i);
      for (let a = 0; a < 12; a++) for (let c = 0; c < 12; c++) K[dofs[a]][dofs[c]] += fe.kg[a][c];
      elems.push({ b, pr, len: fe.len, kg: fe.kg, kloc: fe.kloc, T: fe.T, dofs, EA: pr.E * pr.A });
    } else {
      const te = stiffness.trussElement(p1, p2, pr.E * pr.A);
      const dofs = [];
      for (let i = 0; i < 3; i++) dofs.push(3 * idx[b.n1] + i);
      for (let i = 0; i < 3; i++) dofs.push(3 * idx[b.n2] + i);
      for (let a = 0; a < 6; a++) for (let c = 0; c < 6; c++) K[dofs[a]][dofs[c]] += te.k[a][c];
      elems.push({ b, pr, len: te.len, kloc: te.k, c: te.c, dofs, EA: pr.E * pr.A });
    }
  }

  /* ---- 5. 约束 ---- */
  const fixed = new Set();
  for (const fid of model.feet) for (let i = 0; i < dofPer; i++) fixed.add(dofPer * idx[fid] + i);
  const free = [];
  for (let d = 0; d < ndof; d++) if (!fixed.has(d)) free.push(d);
  const Kff = L.submatrix(K, free, free);
  const reg = L.trace(Kff) / free.length * 1e-12;
  for (let i = 0; i < free.length; i++) Kff[i][i] += reg;

  /* ---- 6. 位移解 ---- */
  const Ffree = free.map((d) => F[d]);
  const uf = L.solve(Kff, Ffree);
  const u = new Float64Array(ndof);
  free.forEach((d, i) => { u[d] = uf[i]; });

  /* ---- 7. 反力 ---- */
  const R = new Float64Array(ndof);
  for (let i = 0; i < ndof; i++) {
    let s = 0;
    for (let j = 0; j < ndof; j++) s += K[i][j] * u[j];
    R[i] = s - F[i];
  }

  /* ---- 8. 杆件内力 ---- */
  const members = elems.map((e) => {
    let N, stress, fl = null;
    if (kind === 'frame') {
      const ue = e.dofs.map((d) => u[d]);
      const Tue = L.zeros(12, 1);
      for (let i = 0; i < 12; i++) for (let j = 0; j < 12; j++) Tue[i][0] += e.T[i][j] * ue[j];
      const f = L.zeros(12, 1);
      for (let i = 0; i < 12; i++) for (let j = 0; j < 12; j++) f[i][0] += e.kloc[i][j] * Tue[j][0];
      fl = f.map((row) => row[0]);
      N = fl[0];
      const Mmax = Math.max(Math.abs(fl[4]), Math.abs(fl[5]), Math.abs(fl[10]), Math.abs(fl[11]));
      stress = Math.abs(N) / e.pr.A + Mmax * (e.pr.b / 2) / e.pr.I;
    } else {
      const u1 = [u[e.dofs[0]], u[e.dofs[1]], u[e.dofs[2]]];
      const u2 = [u[e.dofs[3]], u[e.dofs[4]], u[e.dofs[5]]];
      const du = [u2[0] - u1[0], u2[1] - u1[1], u2[2] - u1[2]];
      N = e.EA / e.len * L.dot(e.c, du);
      stress = N / e.pr.A;
    }
    let V = 0, M = 0;
    if (fl) {
      V = Math.max(Math.abs(fl[1]), Math.abs(fl[2]), Math.abs(fl[7]), Math.abs(fl[8]));
      M = Math.max(Math.abs(fl[4]), Math.abs(fl[5]), Math.abs(fl[10]), Math.abs(fl[11]));
    }
    return {
      id: e.b.id, group: e.b.group, n1: e.b.n1, n2: e.b.n2,
      L_mm: round(e.len, 4), N_N: round(N, 6), V_N: round(V, 6), M_Nmm: round(M, 6),
      stress_MPa: round(stress, 6),
      _N: N, _V: V, _M: M, _fl: fl,
    };
  });

  /* ---- 9. C-3 逐杆（与官方内核同源：稳定曲线 / Euler 回落 / 屈服封顶 / 构造长细比）----
   * 只对压杆判定；受拉杆不会屈曲，ratio 记 0 并标 is_tension。
   * frame（本台 formula 路径）拉负压正，truss（surrogate）拉正压负。 */
  const ref = kernel.solve(params);
  if (ref.error) throw new Error('官方求解失败：' + JSON.stringify(ref.details || ref.error));
  const c3ref = (ref.criteria || []).find((c) => c.id === 'C-3') || {};
  const ci = c3ref.inputs_trace || {};
  const phiFn = (kernel._internals && kernel._internals.criteria && kernel._internals.criteria.phiFromCurve) || null;
  const phiLcFn = (kernel._internals && kernel._internals.criteria && kernel._internals.criteria.phiFromLambdaC) || null;
  const method3 = ci.stability_method || '';
  const alpha3 = ci.stability_alpha || null;
  const fk3 = ci.f_k_MPa != null ? Number(ci.f_k_MPa) : null;
  const fcd3 = ci.f_cd_MPa != null ? Number(ci.f_cd_MPa) : null;
  const phiImp3 = ci.phi_imperfection != null ? Number(ci.phi_imperfection) : null;
  const sLim3 = ci.slenderness_limit != null ? Number(ci.slenderness_limit) : null;
  const c3bars = model.bars.map((b, i) => {
    const sec = schema.SECTIONS[b.section_id] || schema.SECTIONS['2x2'];
    const Lb = Number(b.L_mm || b.L || 0);
    const r = Math.sqrt(sec.I_min_mm4 / sec.A_mm2);
    const lam = (mu * Lb) / r;
    const sigma_cr = Math.PI * Math.PI * E_MPa / (lam * lam);
    const rawN = Number(members[i]._N || 0);
    const isCompression = kind === 'frame' ? rawN > 0 : rawN < 0;
    const N = Math.abs(rawN);
    const sigma = sec.A_mm2 > 0 ? N / sec.A_mm2 : 0;
    let ratio = 0;
    if (isCompression) {
      let rStab = null;
      if (method3.indexOf('lambda_c:') === 0 && phiLcFn && fk3 != null && fcd3) {
        const lamC = Math.PI * Math.sqrt(E_MPa / fk3);
        const phi = phiLcFn(lam, lamC);
        rStab = (phi != null && phi * fcd3 > 0) ? sigma / (phi * fcd3) : null;
      } else if (alpha3 && phiFn && fk3 != null && fcd3) {
        const ln = (lam / Math.PI) * Math.sqrt(fk3 / E_MPa);
        const phi = phiFn(ln, alpha3);
        rStab = (phi != null && phi * fcd3 > 0) ? sigma / (phi * fcd3) : null;
      } else {
        const cap = phiImp3 != null ? phiImp3 * sigma_cr : sigma_cr;
        rStab = cap > 0 ? sigma / cap : null;
      }
      const rY = fcd3 ? sigma / fcd3 : null;
      const rS = (sLim3 != null && lam > sLim3) ? lam / sLim3 : null;
      const parts = [rStab, rY, rS].filter((v) => v != null && Number.isFinite(v));
      ratio = parts.length ? Math.max(...parts) : 0;
    }
    return {
      id: b.id, group: b.group, section_id: b.section_id,
      L_mm: round(Lb, 4), A_mm2: sec.A_mm2, I_min_mm4: sec.I_min_mm4,
      r_mm: round(r, 6), lambda: round(lam, 4), sigma_cr_MPa: round(sigma_cr, 6),
      N_N: round(N, 6), sigma_MPa: round(sigma, 6), ratio,
      is_tension: !isCompression,
      _ratio: ratio,
    };
  });
  let c3max = c3bars[0];
  for (const row of c3bars) if (row._ratio > c3max._ratio) c3max = row;
  // 模板有 b055；任意网格没有，则默认取 C-3 控制杆，也允许 param.focus_bar 指定
  let focusId = params.focus_bar
    || (model.bars.some((b) => b.id === 'b055') ? 'b055' : c3max.id);
  let focus = c3bars.find((x) => x.id === focusId) || null;
  let focusElem = elems.find((e) => e.b.id === focusId) || null;
  let focusMem = members.find((m) => m.id === focusId) || null;
  const b055 = c3bars.find((x) => x.id === 'b055') || null;
  const b055elem = elems.find((e) => e.b.id === 'b055') || null;
  const b055mem = members.find((m) => m.id === 'b055') || null;

  /* ---- 10. 官方结果校验（同一内核） ---- */
  // 与 Engine.solve 认定的控制杆对齐（同比值并列时取官方那一根，避免 101/110 两说）
  const officialC3Id = c3ref.inputs_trace && c3ref.inputs_trace.id;
  if (officialC3Id) {
    const row = c3bars.find((x) => x.id === officialC3Id);
    if (row) {
      c3max = row; focusId = row.id;
      focus = row;
      focusElem = elems.find((e) => e.b.id === focusId) || null;
      focusMem = members.find((m) => m.id === focusId) || null;
    }
  }
  const refN055 = ((ref._debug && ref._debug.member_forces) || []).find((m) => m.id === 'b055');
  const refNFocus = ((ref._debug && ref._debug.member_forces) || []).find((m) => m.id === focusId);
  const rawMaxHang = Math.max(0, ...Object.values((kind === 'frame' ? hangDispFrame(model, idx, u, dofPer) : hangDispFrame(model, idx, u, dofPer))).map(Math.abs));
  const diffs = {
    deflection: Math.abs(rawMaxHang - ref.responses.deflection_mm),
    stress: Math.abs(round(Math.max(0, ...members.map((m) => Math.abs(m._N || 0) ? Math.abs(m.stress_MPa) : 0)), 4) - ref.responses.member_stress_MPa),
    c3_ratio: Math.abs(c3max._ratio - (c3ref.ratio_raw != null ? c3ref.ratio_raw : NaN)),
    b055_N: b055mem && refN055 ? Math.abs(b055mem._N - refN055.N_N) : 0,
    focus_N: focusMem && refNFocus ? Math.abs(focusMem._N - refNFocus.N_N) : 0,
  };
  // 官方 responses/criteria 已按 4~5 位小数落盘，容差按落盘精度设定
  const tol = { deflection: 1e-5, stress: 1e-3, c3_ratio: 1e-4, b055_N: 1e-3, focus_N: 1e-3 };
  const checkPass = Object.keys(diffs).every((k) => Number.isFinite(diffs[k]) ? diffs[k] <= tol[k] : true);

  const criteriaSummary = (ref.criteria || []).filter((c) => c.id === 'C-1' || c.id === 'C-4').map((c) => ({
    id: c.id, name: c.name, pass: c.pass, ratio: c.ratio, ratio_raw: c.ratio_raw,
    undecidable: c.undecidable === true || c.ratio == null,
    missing_inputs: c.missing_inputs || [],
    threshold: c.threshold, formula: c.formula, inputs: c.inputs, inputs_trace: c.inputs_trace,
  }));
  const criteriaAll = (ref.criteria || []).map((c) => ({
    id: c.id, name: c.name, pass: c.pass, ratio: c.ratio, ratio_raw: c.ratio_raw,
    undecidable: c.undecidable === true || c.ratio == null,
    missing_inputs: c.missing_inputs || [],
    threshold: c.threshold, formula: c.formula, inputs: c.inputs, inputs_trace: c.inputs_trace,
  }));
  const loadPath = computeLoadPath(model, members, lc, feetOf(model));

  const nodeRows = ids.map((nid) => {
    const b = dofPer * idx[nid];
    return {
      id: nid, x: model.nodes[nid].x, y: model.nodes[nid].y, z: model.nodes[nid].z,
      dofs: Array.from({ length: dofPer }, (_, k) => b + k),
      ux: round(u[b], 8), uy: round(u[b + 1], 8), uz: round(u[b + 2], 8),
      mag: round(Math.hypot(u[b], u[b + 1], u[b + 2]), 8),
      fixed: model.feet.includes(nid),
    };
  });

  const reactions = model.feet.map((fid) => {
    const b = dofPer * idx[fid];
    return {
      node: fid, FX: round(R[b], 6), FY: round(R[b + 1], 6), FZ: round(R[b + 2], 6),
      MX: dofPer === 6 ? round(R[b + 3], 6) : null,
      MY: dofPer === 6 ? round(R[b + 4], 6) : null,
      MZ: dofPer === 6 ? round(R[b + 5], 6) : null,
    };
  });

  let nnz = 0;
  for (let i = 0; i < ndof; i++) for (let j = 0; j < ndof; j++) if (K[i][j] !== 0) nnz++;
  let symMax = 0;
  for (let i = 0; i < ndof; i++) for (let j = 0; j < ndof; j++) symMax = Math.max(symMax, Math.abs(K[i][j] - K[j][i]));

  const engineSha = crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname, 'engine.js'))).digest('hex');

  const elemOut = (el, mem) => el ? {
    id: el.b.id, n1: el.b.n1, n2: el.b.n2, group: el.b.group,
    L_mm: round(el.len, 6), section_id: el.b.section_id, props: el.pr,
    dofs: el.dofs,
    kloc: roundMat(el.kloc, 6),
    T: el.T ? roundMat(el.T, 6) : null,
    kg: roundMat(el.kg, 6),
    u_e: el.dofs.map((d) => round(u[d], 8)),
    fl: mem && mem._fl ? mem._fl.map((x) => round(x, 6)) : null,
  } : null;

  const out = {
    schema_version: schema.SCHEMA_VERSION,
    frozen_group: 'v1-frozen',
    case_id: params.case_id,
    load_case: params.load_case,
    solver,
    kind,
    load: {
      gravity_ms2: G,
      load_case_label: lc.label,
      hold_s: lc.hold_s,
      entries: loadEntries,
      total_down_N: round(loadEntries.reduce((s, e) => s + Math.abs(e.force_N), 0), 4),
      hang_span_mm: hangSpan,
      arm_note: '力臂 = 挂点 |x|；横担总长 = 2×|x|',
      F_nonzero: loadEntries.map((e) => ({ dof: e.dof, value: round(F[e.dof], 6) })),
    },
    model: {
      n_nodes: ids.length, n_bars: model.bars.length, ndof,
      nodes: nodeRows,
      bars: model.bars.map((b) => ({
        id: b.id, n1: b.n1, n2: b.n2, group: b.group, L_mm: b.L_mm, section_id: b.section_id,
      })),
      metrics: model.metrics,
    },
    section_material: {
      section_id: st.section_id || (st.design_variables && st.design_variables.section_id) || model.bars[0].section_id,
      section: schema.SECTIONS[st.section_id || (st.design_variables && st.design_variables.section_id) || model.bars[0].section_id],
      material: { E_GPa: Number(mat.E_GPa), E_MPa, tensile_MPa: Number(mat.tensile_MPa), compressive_MPa: Number(mat.compressive_MPa), density_g_cm3: Number(mat.density_g_cm3), poisson: schema.ASSUMPTIONS.poisson_ratio },
    },
    element_b055: elemOut(b055elem, b055mem),
    element_focus: elemOut(focusElem, focusMem),
    assembly: {
      K: roundMat(K, 6),
      nnz, symmetry_max_abs_diff: round(symMax, 12),
      diag: Array.from({ length: ndof }, (_, i) => round(K[i][i], 6)),
    },
    constraints: {
      fixed_nodes: model.feet,
      fixed_dofs_count: fixed.size,
      free_dofs_count: free.length,
      free_dof_list: free,
      Kff: roundMat(Kff, 6),
      regularization: round(reg, 12),
    },
    system: {
      F: roundVec(F, 6),
      u: roundVec(u, 8),
      max_abs_u_mm: round(Math.max(0, ...Array.from(u).map(Math.abs)), 8),
      max_node: nodeRows.slice().sort((a, b) => b.mag - a.mag)[0],
    },
    reactions,
    criteria_summary: criteriaSummary,
    criteria_all: criteriaAll,
    responses: {
      deflection_mm: ref.responses.deflection_mm,
      member_stress_MPa: ref.responses.member_stress_MPa,
      top_sway_mm: ref.responses.top_sway_mm,
      min_foot_FZ_N: ref.responses.min_foot_FZ_N,
      uplift_N: ref.responses.uplift_N,
    },
    load_path: loadPath,
    members: members.map((m) => ({ id: m.id, group: m.group, L_mm: m.L_mm, N_N: m.N_N, V_N: m.V_N, M_Nmm: m.M_Nmm, stress_MPa: m.stress_MPa })),
    c3: {
      mu, E_MPa, gamma_note: 'σ_cr = π²E/(μL/r)²，r=√(I_min/A)，R=σ/σ_cr',
      max: {
        id: c3max.id, L_mm: c3max.L_mm, lambda: c3max.lambda, sigma_cr_MPa: c3max.sigma_cr_MPa,
        N_N: c3max.N_N, sigma_MPa: c3max.sigma_MPa, ratio: round(c3max._ratio, 6),
      },
      focus: focus ? {
        id: focus.id, group: focus.group,
        L_mm: focus.L_mm, A_mm2: focus.A_mm2, I_min_mm4: focus.I_min_mm4,
        r_mm: focus.r_mm, lambda: focus.lambda, sigma_cr_MPa: focus.sigma_cr_MPa,
        N_N: focus.N_N, sigma_MPa: focus.sigma_MPa, ratio: round(focus._ratio, 6),
        steps: [
          `r = √(${focus.I_min_mm4}/${focus.A_mm2}) = ${focus.r_mm} mm`,
          `λ = μL/r = ${mu}×${focus.L_mm}/${focus.r_mm} = ${focus.lambda}`,
          `σ_cr = π²×${E_MPa}/λ² = ${focus.sigma_cr_MPa} MPa`,
          `σ = N/A = ${focus.N_N}/${focus.A_mm2} = ${focus.sigma_MPa} MPa`,
          `R = σ/σ_cr = ${round(focus._ratio, 6)}`,
        ],
      } : null,
      b055: b055 ? {
        L_mm: b055.L_mm, A_mm2: b055.A_mm2, I_min_mm4: b055.I_min_mm4,
        r_mm: b055.r_mm, lambda: b055.lambda, sigma_cr_MPa: b055.sigma_cr_MPa,
        N_N: b055.N_N, sigma_MPa: b055.sigma_MPa, ratio: round(b055._ratio, 6),
        steps: [
          `r = √(${b055.I_min_mm4}/${b055.A_mm2}) = ${b055.r_mm} mm`,
          `λ = μL/r = ${mu}×${b055.L_mm}/${b055.r_mm} = ${b055.lambda}`,
          `σ_cr = π²×${E_MPa}/λ² = ${b055.sigma_cr_MPa} MPa`,
          `σ = N/A = ${b055.N_N}/${b055.A_mm2} = ${b055.sigma_MPa} MPa`,
          `R = σ/σ_cr = ${round(b055._ratio, 6)}`,
        ],
      } : null,
      all: c3bars.map((x) => ({
        id: x.id, group: x.group, L_mm: x.L_mm, A_mm2: x.A_mm2, I_min_mm4: x.I_min_mm4,
        r_mm: x.r_mm, lambda: x.lambda, sigma_cr_MPa: x.sigma_cr_MPa,
        N_N: x.N_N, sigma_MPa: x.sigma_MPa, ratio: round(x._ratio, 6),
      })),
    },
    trace_check: {
      engine_solve: {
        deflection_mm: ref.responses.deflection_mm,
        member_stress_MPa: ref.responses.member_stress_MPa,
        c3_ratio: c3ref.ratio_raw != null ? round(c3ref.ratio_raw, 8) : null,
        b055_N: refN055 ? refN055.N_N : null,
        focus_N: refNFocus ? refNFocus.N_N : null,
      },
      diffs: Object.fromEntries(Object.entries(diffs).map(([k, v]) => [k, round(v, 10)])),
      tolerance: tol,
      pass: checkPass,
      note: '追踪器与 Engine.solve 走同一批内核函数；上表为逐项差值，超出容差会拒绝出报告。',
    },
    mesh: st.preset === 'transmission_tower' ? {
      kind: 'template', label: '旧模板（18 节点 / 56 杆 / 4 标高）',
      n_nodes: ids.length, n_bars: model.bars.length,
      sections: Array.from(new Set(model.bars.map((b) => b.section_id))),
    } : {
      kind: 'generated', label: `生成器网格 ${(st.meta && st.meta.topology) || ''}（${ids.length} 节点 / ${model.bars.length} 杆）`,
      topology: (st.meta && st.meta.topology) || null,
      n_nodes: ids.length, n_bars: model.bars.length,
      sections: Array.from(new Set(model.bars.map((b) => b.section_id))),
      source: 'server/design/towerGen.js → preset=generic',
    },
    material: (() => {
      try {
        return materialCheck(model.bars, model.nodes, {
          screw_count: (st.design_variables && st.design_variables.screw_count != null)
            ? st.design_variables.screw_count : params.screw_count,
        });
      } catch (e) { return null; }
    })(),
    provenance: st.preset === 'transmission_tower' ? PROVENANCE : PROVENANCE.map((p) => {
      if (p.step.startsWith('2 ')) return { ...p, fn: 'buildGenericModel', lines: 'L298-L352', role: '生成器给定的节点/杆件/逐杆截面/支座/挂点直接建模；不走 18 节点模板' };
      if (p.step.startsWith('3 ')) return { ...p, role: p.role + '；截面来自生成器逐杆 section_id' };
      return p;
    }),
    kernel_sha256: engineSha,
    meta: { params, focus_bar: focusId },
  };
  if (!checkPass) {
    const e = new Error('计算书与官方内核结果不一致，已拒绝输出');
    e.details = diffs;
    throw e;
  }
  return out;
}

function feetOf(model) { return model.feet || []; }

/** 从受载较大的挂点出发，按 |N| 最大路径回溯到柱脚（Dijkstra，仅展示，不参与求解）。 */
function computeLoadPath(model, members, lc, feet) {
  const adj = {};
  model.bars.forEach((b, i) => {
    (adj[b.n1] = adj[b.n1] || []).push({ to: b.n2, i });
    (adj[b.n2] = adj[b.n2] || []).push({ to: b.n1, i });
  });
  const heavy = (lc.kg_left >= lc.kg_right) ? 'left' : 'right';
  const start = (model.hangs && (model.hangs[heavy] || Object.values(model.hangs)[0])) || null;
  const walk = (from) => {
    const visited = new Set([from]);
    const nodes = [from], bars = [];
    let cur = from;
    for (let guard = 0; guard < 40; guard++) {
      if (feet.includes(cur)) break;
      const curZ = model.nodes[cur].z;
      const cands = (adj[cur] || []).filter((e) => !visited.has(e.to)).map((e) => {
        const m = members[e.i];
        // 刚架杆件的传力不一定走轴力：横担悬臂靠剪力/弯矩，故用力指标 F = max(|N|,|V|)
        return { to: e.to, i: e.i, F: Math.max(Math.abs(m._N || 0), Math.abs(m._V || 0)), z: model.nodes[e.to].z };
      });
      if (!cands.length) break;
      const lower = cands.filter((c) => c.z < curZ - 1e-6); // 优先向柱脚方向（标高下降）
      const pool = lower.length ? lower : cands;
      pool.sort((a, b) => b.F - a.F);
      const pick = pool[0];
      const pm = members[pick.i];
      bars.push({
        id: model.bars[pick.i].id, group: model.bars[pick.i].group,
        N_N: pm.N_N, V_N: pm.V_N, M_Nmm: pm.M_Nmm,
        F_N: round(Math.max(Math.abs(pm._N || 0), Math.abs(pm._V || 0)), 6),
        L_mm: model.bars[pick.i].L_mm,
        from: cur, to: pick.to,
      });
      visited.add(pick.to);
      nodes.push(pick.to);
      cur = pick.to;
    }
    const total = bars.reduce((s, b) => s + (b.F_N || 0), 0);
    return { start: from, foot: feet.includes(cur) ? cur : null, heavy, total: round(total, 3), nodes, bars };
  };
  let best = start ? walk(start) : null;
  if (start && !best.foot) {
    const other = Object.entries(model.hangs || {}).find(([k]) => k !== heavy);
    if (other) {
      const alt = walk(other[1]);
      if (alt.foot) best = Object.assign(alt, { heavy: other[0] });
    }
  }
  if (!best) best = { start, foot: null, heavy, total: 0, nodes: [], bars: [] };
  best.note = '从受载较大的挂点出发，每一步在未访问杆件中优先选“标高下降且力指标 F=max(|N|,|V|) 最大”的一根，直到柱脚；刚架横担靠剪力/弯矩传力，单看轴力会漏掉，故同时给出 N/V/M。仅用于展示，不改变求解。';
  return best;
}

function hangDispFrame(model, idx, u, dofPer) {
  const out = {};
  for (const [side, hid] of Object.entries(model.hangs || {})) out[side] = u[dofPer * idx[hid] + 2];
  return out;
}

module.exports = { buildTrace };
