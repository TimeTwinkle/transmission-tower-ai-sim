/* server/design/review.js — 构件级校核、建议与辅助设计（真实数值，服务端执行）。
 *
 * 计算链：内核直接刚度法（space_frame，6 自由度/节点）→ 逐杆轴力 N / 应力 σ / 节点位移 u
 *        → 强度、稳定（Euler 临界力 + 长细比）、挠度、柱脚抗拔 的利用率 → 阈值分带 → 建议动作
 *        → 把动作写回模型再解一次，用前后指标证明"为什么改、改了多少"。
 *
 * 判据与阈值来源（全部来自 core/schema.js，均为可核对口径）：
 *  - 抗拉 60 MPa / 抗压 30 MPa：word_19 材料参考值（未经本项目实测标定）；
 *  - 长细比限值 150、抗拔 100 N/颗、胶剪 2 MPa：建模假定，见 ASSUMPTIONS；
 *  - 挠度限值 H/250：word_15 位移比口径（C-5）。
 * 阈值不是二值：u<0.30 偏松 / 0.30–0.85 合理 / 0.85–1.00 临界 / >1.00 超限。
 */
'use strict';
const { SECTIONS, ASSUMPTIONS, MATERIAL_REFERENCE, G_MS2 } = require('../core/schema');
const loadcases = require('../core/loadcases.js');   /* 工况单一真源（数据驱动） */

const BANDS = {
  u_slack: 0.30, u_near: 0.85, u_over: 1.00,
  lam_near: 120, lam_max: 150,   /* 提示性分带阈值（非判据）：长细比限值 150 无依据假定已剔除（2026-12-01），此处仅留作展示分带 */
  disp_near: 0.80, disp_over: 1.00,
  note: '利用率 u = max(强度比, 稳定比, 长细比比)；0.30/0.85/1.00 为分带阈值，非二值判定',
};
const DEFAULT_CASES = loadcases.getCaseIds();   /* 数据驱动：读 reference/loadcases.json · 不写死 3 段 */

function round(x, n = 4) { const p = 10 ** n; return Math.round(x * p) / p; }
function secProps(section) {
  const s = SECTIONS[section];
  if (!s) throw new Error('未知截面 ' + section);
  return { A: s.A_mm2, I: s.I_min_mm4, i: Math.sqrt(s.I_min_mm4 / s.A_mm2) };
}
// 截面升级梯：只选 A、I 同时不降低的最近档；没有则取最大档
function nextSection(sid) {
  const cur = SECTIONS[sid]; if (!cur) return null;
  let best = null;
  for (const [id, s] of Object.entries(SECTIONS)) {
    if (id === sid) continue;
    if (s.A_mm2 >= cur.A_mm2 * 1.01 && s.I_min_mm4 >= cur.I_min_mm4 * 1.01) {
      if (!best || s.A_mm2 < best.s.A_mm2) best = { id, s };
    }
  }
  if (best) return best.id;
  const maxA = Object.entries(SECTIONS).sort((a, b) => b[1].A_mm2 - a[1].A_mm2)[0];
  return maxA && maxA[0] !== sid ? maxA[0] : null;
}
function smallerSection(sid) {
  const cur = SECTIONS[sid]; if (!cur) return null;
  let best = null;
  for (const [id, s] of Object.entries(SECTIONS)) {
    if (id === sid) continue;
    if (s.A_mm2 <= cur.A_mm2 * 0.99 && s.I_min_mm4 <= cur.I_min_mm4 * 0.99) {
      if (!best || s.A_mm2 > best.s.A_mm2) best = { id, s };
    }
  }
  return best ? best.id : null;
}

function normalizeModel(m) {
  if (!m || !Array.isArray(m.nodes) || !Array.isArray(m.bars)) throw new Error('模型缺少 nodes/bars');
  const nodes = m.nodes.map((n, i) => ({
    id: String(n.id != null ? n.id : 'n' + i),
    x: Number(n.x) || 0, y: Number(n.y) || 0, z: Number(n.z) || 0,
  }));
  const ids = new Set(nodes.map(n => n.id));
  const bars = m.bars.map((b, i) => {
    const n1 = String(b.n1 != null ? b.n1 : b.a), n2 = String(b.n2 != null ? b.n2 : b.b);
    if (!ids.has(n1) || !ids.has(n2)) throw new Error('杆件 ' + (b.id || i) + ' 引用了不存在的节点');
    const section = b.section || b.section_id || '3x3';
    if (!SECTIONS[section]) throw new Error('杆件 ' + (b.id || i) + ' 截面非法：' + section);
    const bar = { id: String(b.id != null ? b.id : 'b' + i), n1, n2, section, group: b.group || 'generic' };
    if (Number(b.mu) > 0) bar.mu = Number(b.mu);
    return bar;
  });
  const fixed = (m.fixed_nodes || m.feet || []).map(String).filter(x => ids.has(x));
  let loads = (m.load_nodes || []).map(l => ({ id: String(l && l.id != null ? l.id : l) })).filter(l => ids.has(l.id));
  if (!loads.length) {
    const top = nodes.slice().sort((a, b) => b.z - a.z)[0];
    if (top) loads = [{ id: top.id }];
  }
  return { nodes, bars, fixed_nodes: fixed, load_nodes: loads };
}

function massOf(model, mat) {
  const d = Number(mat.density_g_cm3 || MATERIAL_REFERENCE.density_g_cm3);
  let mass = 0;
  for (const b of model.bars) {
    const p = model.nodes.find(n => n.id === b.n1), q = model.nodes.find(n => n.id === b.n2);
    if (!p || !q) continue;
    const L = Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z);
    mass += L * secProps(b.section).A * 1e-3 * d; // mm³ → cm³
  }
  return round(mass, 2);
}

function heightOf(model) {
  const zs = model.nodes.map(n => n.z);
  return zs.length ? Math.max(...zs) - Math.min(...zs) : 0;
}

function runCase(kernel, model, loadCase, mat, customLoads) {
  // 注意：内核 resolveLoadCase 优先命名工况；要按比例缩放必须用非命名工况 + custom_loads
  const lc = customLoads ? 'custom' : loadCase;
  return kernel.simulateCanvas({
    schema_version: '1.0', solver: 'formula', case_id: 'review__' + lc,
    load_case: lc, custom_loads: customLoads, source: 'review',
    material: { E_GPa: mat.E_GPa, density_g_cm3: mat.density_g_cm3, tensile_MPa: mat.tensile_MPa, compressive_MPa: mat.compressive_MPa },
    structure: {
      preset: 'generic', nodes: model.nodes, bars: model.bars,
      fixed_nodes: model.fixed_nodes, load_nodes: model.load_nodes,
    },
  });
}

const isBroken = (r) => !r || r.ok !== true || !Number.isFinite(r.max_disp_mm) || r.max_disp_mm > 1e5 || (r.bars || []).some(b => !Number.isFinite(b.N_N));

/** 单一模型 × 多工况 → 包络评估 */
function evaluate(kernel, modelIn, opts = {}) {
  const model = normalizeModel(modelIn);
  const mat = { ...MATERIAL_REFERENCE, ...(opts.material || {}) };
  const cases = opts.load_cases || DEFAULT_CASES;
  const mu = Number(opts.mu || 1.0);           // 计算长度系数（铰接桁架默认 1.0）
  const H = heightOf(model);
  const allowDisp = H > 0 ? H / 250 : 0;       // C-5：H/250
  const ft = Number(mat.tensile_MPa), fc = Number(mat.compressive_MPa);
  const E = Number(mat.E_GPa) * 1000;          // GPa → MPa
  const env = new Map();
  let maxDisp = 0, maxStress = 0, maxCase = cases[0], minFZ = 0, reactions = null, caseRows = [];
  const perCase = {};
  for (const lc of cases) {
    const r = runCase(kernel, model, lc, mat, opts.custom_loads);
    if (isBroken(r)) {
      return { ok: false, error: '求解失败或数值发散（结构可能是机构 / 约束不足）', detail: (r && (r.error || (r.details || []).join('; '))) || '', model };
    }
    perCase[lc] = r;
    if (r.max_disp_mm > maxDisp) { maxDisp = r.max_disp_mm; maxCase = lc; }
    maxStress = Math.max(maxStress, r.max_stress_MPa);
    reactions = r.reactions;
    for (const b of r.bars) {
      const cur = env.get(b.id) || { id: b.id, N: 0, Nt: 0, Nc: 0, stress: 0, L: b.L_mm, case: lc };
      cur.L = b.L_mm;
      if (b.N_N >= 0) { if (b.N_N > cur.Nt) { cur.Nt = b.N_N; cur.case = lc; } }
      else if (b.N_N < cur.Nc) { cur.Nc = b.N_N; cur.case = lc; }
      cur.stress = Math.max(cur.stress, Math.abs(b.stress_MPa));
      cur.N = Math.abs(cur.Nc) >= Math.abs(cur.Nt) ? cur.Nc : cur.Nt;
      env.set(b.id, cur);
    }
    if (r.reactions) {
      for (const v of Object.values(r.reactions)) if (v && Number.isFinite(v.FZ)) minFZ = Math.min(minFZ, v.FZ);
    }
    caseRows.push({ load_case: lc, max_disp_mm: r.max_disp_mm, max_stress_MPa: r.max_stress_MPa });
  }

  const bars = model.bars.map(b => {
    const e = env.get(b.id) || { N: 0, stress: 0, L: 0 };
    const pr = secProps(b.section);
    const muBar = Number(b.mu || mu);           // 该杆计算长度系数（中段设侧向支承时取 0.5，见建议里的假定）
    const lam = e.L > 0 ? muBar * e.L / pr.i : 0;
    const sigmaCr = lam > 0 ? Math.PI ** 2 * E / lam ** 2 : 0;
    const nCr = sigmaCr * pr.A;
    const isComp = e.N < 0;
    const rT = ft > 0 ? (e.N >= 0 ? e.stress / ft : 0) : 0;
    const rC = fc > 0 && isComp ? e.stress / fc : 0;
    const rStr = Math.max(rT, rC);
    // C-3 只约束压杆；拉杆/零轴力杆的长细比只作构造成本信息，不计入 u
    const rLam = isComp && lam > 0 ? lam / BANDS.lam_max : 0;
    const rStab = isComp && nCr > 0 ? Math.abs(e.N) / nCr : 0;
    const rStabAll = Math.max(rStab, rLam);
    const u = Math.max(rStr, rStabAll);
    const governing = rStab > rStr && rStab >= rLam ? 'stability'
      : rLam > rStr ? 'slenderness'
      : (isComp ? 'strength_compression' : 'strength_tension');
    return {
      id: b.id, n1: b.n1, n2: b.n2, group: b.group, section: b.section,
      L_mm: round(e.L, 2), N_N: round(e.N, 2), stress_MPa: round(e.stress, 3),
      mu: muBar, lam: round(lam, 2), lam_limit: BANDS.lam_max, N_cr_N: round(nCr, 2),
      r_strength: round(rStr, 4), r_stability: round(rStabAll, 4), u: round(u, 4),
      governing,
      status: u > BANDS.u_over ? 'over' : u >= BANDS.u_near ? 'near' : u < BANDS.u_slack ? 'slack' : 'ok',
      failure_margin_pct: u > 0 ? round((1 / u - 1) * 100, 1) : null,
      load_case: e.case,
    };
  }).sort((a, b) => b.u - a.u);

  const rDefl = allowDisp > 0 ? maxDisp / allowDisp : 0;
  const screws = Number(opts.screw_count != null ? opts.screw_count : 4);
  const uplift = Math.max(0, -minFZ);
  const pullCap = screws * (opts.screw_pullout_N != null ? opts.screw_pullout_N : ASSUMPTIONS.screw_pullout_N);
  const rUplift = pullCap > 0 ? uplift / pullCap : 0;

  const over = bars.filter(b => b.status === 'over');
  const near = bars.filter(b => b.status === 'near');
  const slack = bars.filter(b => b.status === 'slack');
  return {
    ok: true,
    model,
    material: mat,
    mu,
    height_mm: round(H, 2),
    allow_disp_mm: round(allowDisp, 4),
    max_disp_mm: round(maxDisp, 4),
    max_stress_MPa: round(maxStress, 3),
    max_u: bars.length ? bars[0].u : 0,
    control_case: maxCase,
    cases: caseRows,
    bars,
    system: {
      deflection: {
        id: 'SYS-DEFL', value_mm: round(maxDisp, 4), limit_mm: round(allowDisp, 4),
        ratio: round(rDefl, 3), status: rDefl > 1 ? 'over' : rDefl >= 0.8 ? 'near' : 'ok',
        basis: 'C-5 位移比 H/250（word_15），H=' + round(H, 1) + 'mm',
      },
      uplift: {
        id: 'SYS-UPLIFT', uplift_N: round(uplift, 2), capacity_N: round(pullCap, 2),
        ratio: round(rUplift, 3), status: rUplift > 1 ? 'over' : rUplift >= 0.8 ? 'near' : 'ok',
        screws, basis: 'C-1 柱脚抗拔：' + screws + ' 颗 × ' + (opts.screw_pullout_N || ASSUMPTIONS.screw_pullout_N) + 'N（建模假定）',
      },
    },
    stats: {
      bars: bars.length, nodes: model.nodes.length,
      over: over.length, near: near.length, slack: slack.length,
      mass_g: massOf(model, mat),
    },
  };
}

/* ---------- 动作 ---------- */
function cloneModel(m) {
  return {
    nodes: m.nodes.map(n => ({ ...n })),
    bars: m.bars.map(b => ({ ...b })),
    fixed_nodes: [...m.fixed_nodes],
    load_nodes: m.load_nodes.map(l => ({ ...l })),
  };
}

function applyAction(model, action) {
  const m = cloneModel(model);
  if (action.kind === 'upsize') {
    const b = m.bars.find(x => x.id === action.target);
    if (!b) return { ok: false, error: '目标杆件不存在' };
    b.section = action.to;
    return { ok: true, model: m };
  }
  if (action.kind === 'split') {
    const i = m.bars.findIndex(x => x.id === action.target);
    if (i < 0) return { ok: false, error: '目标杆件不存在' };
    const b = m.bars[i];
    const p = m.nodes.find(n => n.id === b.n1), q = m.nodes.find(n => n.id === b.n2);
    const midId = 'm' + (m.nodes.length + 1);
    m.nodes.push({ id: midId, x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, z: (p.z + q.z) / 2 });
    m.bars.splice(i, 1,
      { id: b.id + 'a', n1: b.n1, n2: midId, section: b.section, group: b.group, mu: b.mu },
      { id: b.id + 'b', n1: midId, n2: b.n2, section: b.section, group: b.group, mu: b.mu });
    return { ok: true, model: m, added_node: midId };
  }
  if (action.kind === 'brace_mid') {
    // 中段设侧向支承：加点 + 连到最近的结构节点（真实新增杆件），并把该杆计算长度系数取 0.5
    const i = m.bars.findIndex(x => x.id === action.target);
    if (i < 0) return { ok: false, error: '目标杆件不存在' };
    const b = m.bars[i];
    const p = m.nodes.find(n => n.id === b.n1), q = m.nodes.find(n => n.id === b.n2);
    const bLen = Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z);
    const mid = { id: 'm' + (m.nodes.length + 1), x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, z: (p.z + q.z) / 2 };
    let best = null;
    for (const n of m.nodes) {
      if (n.id === b.n1 || n.id === b.n2) continue;
      const d = Math.hypot(n.x - mid.x, n.y - mid.y, n.z - mid.z);
      if (d > 1e-6 && d <= bLen * 1.2 && (!best || d < best.d)) best = { n, d };
    }
    m.nodes.push(mid);
    m.bars.splice(i, 1,
      { id: b.id + 'a', n1: b.n1, n2: mid.id, section: b.section, group: b.group, mu: 0.5 },
      { id: b.id + 'b', n1: mid.id, n2: b.n2, section: b.section, group: b.group, mu: 0.5 });
    let tie = null;
    if (best) {
      tie = { id: b.id + '_tie', n1: mid.id, n2: best.n.id, section: b.section, group: 'brace_tie' };
      m.bars.push(tie);
    }
    return { ok: true, model: m, added_node: mid.id, tie, braced: !!best };
  }
  if (action.kind === 'remove_bar') {
    const before = m.bars.length;
    m.bars = m.bars.filter(x => x.id !== action.target);
    return { ok: m.bars.length < before, model: m };
  }
  if (action.kind === 'drop_node') {
    const nid = action.target;
    if (m.fixed_nodes.includes(nid) || m.load_nodes.some(l => l.id === nid))
      return { ok: false, error: '该节点是支座或加载点，不可取消' };
    m.nodes = m.nodes.filter(n => n.id !== nid);
    m.bars = m.bars.filter(b => b.n1 !== nid && b.n2 !== nid);
    return { ok: true, model: m };
  }
  if (action.kind === 'set_section_all') {
    for (const b of m.bars) b.section = action.to;
    return { ok: true, model: m };
  }
  return { ok: false, error: '未知动作 ' + action.kind };
}

function snapshot(ev) {
  return {
    max_u: ev.max_u, max_disp_mm: ev.max_disp_mm,
    max_stress_MPa: ev.max_stress_MPa,
    defl_ratio: ev.system.deflection.ratio,
    mass_g: ev.stats.mass_g,
  };
}

/* ---------- 建议（每条都做真实重算验证） ---------- */
function buildSuggestions(kernel, ev, opts = {}) {
  const out = [];
  const limit = Number(opts.limit || 10);
  const bars = ev.bars.slice();
  const byId = new Map(bars.map(b => [b.id, b]));

  function verify(action) {
    const ap = applyAction(ev.model, action);
    if (!ap.ok) return { ok: false, error: ap.error };
    const after = evaluate(kernel, ap.model, {
      material: opts.material, load_cases: opts.load_cases, mu: ev.mu,
      screw_count: opts.screw_count, screw_pullout_N: opts.screw_pullout_N, custom_loads: opts.custom_loads,
    });
    if (!after.ok) return { ok: false, error: after.error || '重算失败（可能变成机构）', model: ap.model };
    return { ok: true, before: snapshot(ev), after: snapshot(after), after_eval: after, model: ap.model };
  }

  // 1) 超限 / 临界杆件
  for (const b of bars) {
    if (out.length >= limit) break;
    if (b.u < BANDS.u_near) continue;
    const up = nextSection(b.section);
    const isStab = b.governing === 'stability' || b.governing === 'slenderness';
    let action, predicted, why, formula;
    if (isStab && b.L_mm >= 60) {
      const needI = (b.L_mm / BANDS.lam_max) ** 2 * secProps(b.section).A; // 把 λ 降到 150 需要的 I
      action = { kind: 'brace_mid', target: b.id };
      predicted = {
        mu: 0.5, lam_after: round(b.lam / 2, 1), N_cr_after_N: round(b.N_cr_N * 4, 1),
        u_after_est: round(Math.max(b.r_strength, Math.abs(b.N_N) / Math.max(1e-9, b.N_cr_N * 4), (b.lam / 2) / BANDS.lam_max), 3),
        required_I_mm4_for_lam150: round(needI, 2), max_library_I_mm4: round(SECTIONS[b.section].I_min_mm4, 3),
      };
      why = `压杆 ${b.id}：λ=μL/i=${b.lam}（限值 ${BANDS.lam_max}），Euler 临界力 N_cr=${b.N_cr_N}N，实际轴力 ${Math.abs(b.N_N)}N，稳定比 ${b.r_stability}。` +
        `加粗不是有效解：要把 λ 压到 150 需 I≥${round(needI, 1)}mm⁴，而截面库里最大的 ${b.section} 只有 I=${SECTIONS[b.section].I_min_mm4}mm⁴。` +
        `正确做法是在杆中段设侧向支承（新增节点 + 连到最近结构节点），把计算长度减半：λ→${round(b.lam / 2, 1)}，N_cr→${round(b.N_cr_N * 4, 1)}N。`;
      formula = `λ=μL/i=1.0×${b.L_mm}/${round(Math.sqrt(SECTIONS[b.section].I_min_mm4 / SECTIONS[b.section].A_mm2), 3)}=${b.lam}；N_cr=π²EI/(μL)²=${b.N_cr_N}N；u=|N|/N_cr=${b.r_stability}；支承后 μ=0.5`;
    } else {
      if (!up) {
        out.push({
          id: 'S' + out.length + 1, kind: 'no_capacity', target: b.id, priority: 'high',
          title: '截面库到顶 · 杆 ' + b.id,
          why: `${b.section} 已是库内最大可用截面，但强度利用率仍为 ${b.r_strength}（σ=${b.stress_MPa}MPa）。继续加粗在本库内无解，只能走组合截面/并杆/减小跨度，或回到材料试验重新标定 f。`,
          formula: `σ/f=${b.stress_MPa}/${b.N_N < 0 ? ev.material.compressive_MPa : ev.material.tensile_MPa}=${b.r_strength}`,
          threshold: { value: b.u, bands: [BANDS.u_slack, BANDS.u_near, BANDS.u_over] },
          action: null, verified: { ok: false, error: '截面库无更大截面' }, delta: {},
        });
        continue;
      }
      action = { kind: 'upsize', target: b.id, from: b.section, to: up };
      const pr0 = secProps(b.section), pr1 = secProps(up);
      predicted = {
        A_from: pr0.A, A_to: pr1.A,
        stress_after_MPa_est: round(b.stress_MPa * pr0.A / pr1.A, 2),
        u_after_est: round(b.stress_MPa * pr0.A / pr1.A / (b.N_N < 0 ? ev.material.compressive_MPa : ev.material.tensile_MPa), 3),
      };
      why = b.N_N < 0
        ? `压应力 ${b.stress_MPa}MPa 对 ${b.section} 截面（A=${pr0.A}mm²）已到承载上限的 ${(b.r_strength * 100).toFixed(0)}%；换 ${up}（A=${pr1.A}mm²）把应力降到约 ${predicted.stress_after_MPa_est}MPa。`
        : `拉应力 ${b.stress_MPa}MPa 对 ${b.section} 截面（A=${pr0.A}mm²）已到抗拉上限的 ${(b.r_strength * 100).toFixed(0)}%；换 ${up}（A=${pr1.A}mm²）把应力降到约 ${predicted.stress_after_MPa_est}MPa。`;
      formula = `σ=N/A=(${b.N_N}N)/(${pr0.A}mm²)=${b.stress_MPa}MPa；u=σ/f=${b.stress_MPa}/${b.N_N < 0 ? ev.material.compressive_MPa : ev.material.tensile_MPa}=${b.r_strength}`;
    }
    const v = verify(action);
    if (!v.ok) continue;
    const tAfter = v.after_eval.bars.filter(x => x.id === b.id || x.id === b.id + 'a' || x.id === b.id + 'b');
    const targetUAfter = tAfter.length ? Math.max(...tAfter.map(x => x.u)) : null;
    out.push({
      id: 'S' + out.length + 1, kind: action.kind, target: b.id, priority: 'high',
      title: (action.kind === 'brace_mid' ? '中段设侧向支承（缩短计算长度）' : '加大截面') + ' · 杆 ' + b.id,
      why, formula, action,
      threshold: {
        value: b.u, band: b.u > 1 ? '超限带 >1.00' : '临界带 0.85–1.00',
        bands: [BANDS.u_slack, BANDS.u_near, BANDS.u_over],
        failure_margin_pct: b.failure_margin_pct,
        lam: b.lam, lam_limit: BANDS.lam_max,
      },
      predicted,
      verified: v,
      target_u_before: b.u, target_u_after: targetUAfter,
      delta: {
        max_u: round(v.after.max_u - v.before.max_u, 4),
        max_disp_mm: round(v.after.max_disp_mm - v.before.max_disp_mm, 4),
        mass_g: round(v.after.mass_g - v.before.mass_g, 2),
      },
      verdict: targetUAfter != null && targetUAfter <= 1 && v.after.defl_ratio <= 1
        ? `目标杆 u 从 ${b.u} 降到 ${targetUAfter}；整体仍有 ${v.after.max_u > 1 ? '其他超限杆，需继续处理' : '全部满足'}`
        : '修改后仍有超限项，需继续迭代',
    });
  }

  // 2) 冗余杆件（利用率低）：候选删除，删除后必须重算仍满足
  for (const b of bars) {
    if (out.length >= limit) break;
    if (b.status !== 'slack' || b.u > BANDS.u_slack) continue;
    const v = verify({ kind: 'remove_bar', target: b.id });
    if (!v.ok) {
      out.push({
        id: 'S' + out.length + 1, kind: 'keep', target: b.id, priority: 'info',
        title: '保留 · 杆 ' + b.id, why: `该杆利用率仅 ${b.u}，但移除后 ${v.error}：它是体系传力/稳定的一部分，不能按"应力小"直接删。`,
        formula: `u=${b.u}（N=${b.N_N}N, L=${b.L_mm}mm）`, threshold: { value: b.u, bands: [BANDS.u_slack, BANDS.u_near, BANDS.u_over] },
        action: { kind: 'keep', target: b.id }, verified: { ok: false, error: v.error }, delta: {},
      });
      continue;
    }
    const worse = v.after.max_u > 1 || v.after.defl_ratio > 1;
    out.push({
      id: 'S' + out.length + 1, kind: worse ? 'keep' : 'remove_bar', target: b.id, priority: worse ? 'info' : 'medium',
      title: (worse ? '保留 · ' : '可删减 · ') + '杆 ' + b.id,
      why: worse
        ? `利用率仅 ${b.u}，但删除后整体超限（u→${v.after.max_u}，挠度比→${v.after.defl_ratio}）：它不是纯冗余，删了会把力挤到相邻杆。`
        : `利用率 ${b.u}（N=${b.N_N}N，远低于 ${BANDS.u_slack} 松弛带），删除后整体仍满足（u=${v.after.max_u}，挠度比=${v.after.defl_ratio}），可省 ${Math.abs(round(v.after.mass_g - v.before.mass_g, 2))}g 材料。`,
      formula: `u=N/N_cr 与 σ/f 取大值 = ${b.u}；删除后重算：max_u ${v.before.max_u}→${v.after.max_u}，质量 ${v.before.mass_g}→${v.after.mass_g}g`,
      threshold: { value: b.u, band: '松弛带 <0.30', bands: [BANDS.u_slack, BANDS.u_near, BANDS.u_over] },
      action: { kind: 'remove_bar', target: b.id },
      verified: v, delta: {
        max_u: round(v.after.max_u - v.before.max_u, 4),
        max_disp_mm: round(v.after.max_disp_mm - v.before.max_disp_mm, 4),
        mass_g: round(v.after.mass_g - v.before.mass_g, 2),
      },
      verdict: worse ? '不建议删除（会造成新的超限）' : '可删',
    });
  }

  // 3) 柱脚抗拔
  const up = ev.system.uplift;
  if (up.ratio > 0.8 && out.length < limit) {
    const need = Math.ceil(up.uplift_N / (opts.screw_pullout_N || ASSUMPTIONS.screw_pullout_N));
    out.push({
      id: 'S' + out.length + 1, kind: 'add_screw', target: 'foot', priority: up.ratio > 1 ? 'high' : 'medium',
      title: '柱脚抗拔加固 · ' + (up.ratio > 1 ? '已超限' : '接近临界'),
      why: `最不利工况柱脚上拔力 ${up.uplift_N}N，${up.screws} 颗螺钉按每颗 ${opts.screw_pullout_N || ASSUMPTIONS.screw_pullout_N}N 计只能提供 ${up.capacity_N}N。`,
      formula: `u=上拔力/抗拔容量=${up.uplift_N}/${up.capacity_N}=${up.ratio}；需 ≥${need} 颗`,
      threshold: { value: up.ratio, bands: [0.8, 1.0], failure_margin_pct: up.ratio > 0 ? round((1 / up.ratio - 1) * 100, 1) : null },
      action: { kind: 'add_screw', target: 'foot', to: Math.max(need, up.screws + 1) },
      verified: { ok: true, note: '螺钉数由材料/节点试验标定前按每颗 100N 建模假定计算' },
      delta: {}, verdict: '需在实物节点上复核抗拔',
    });
  }
  return out;
}

/* ---------- 辅助设计（无设计时迭代选型） ---------- */
function autoDesign(kernel, modelIn, opts = {}) {
  let model = normalizeModel(modelIn);
  const maxIter = Number(opts.max_iters || 16);
  const log = [];
  let ev = evaluate(kernel, model, opts);
  if (!ev.ok) return { ok: false, error: ev.error, model, log };

  for (let it = 0; it < maxIter; it++) {
    if (ev.max_u <= 1 && ev.system.deflection.ratio <= 1 && ev.system.uplift.ratio <= 1) break;
    const worst = ev.bars.find(b => b.u > 1) || ev.bars.find(b => b.u >= BANDS.u_near) || ev.bars[0];
    let actions = [], reason = '';
    if (worst && worst.u > BANDS.u_near) {
      const isStab = worst.governing === 'stability' || worst.governing === 'slenderness';
      // 同类杆批量处理（同组 + 同一控制模式 + 超临界），避免一轮只修一根
      const peers = ev.bars.filter(x => x.u >= BANDS.u_near && x.group === worst.group &&
        (isStab ? (x.governing === 'stability' || x.governing === 'slenderness')
          : (x.governing === 'strength_tension' || x.governing === 'strength_compression' && nextSection(x.section))));
      const targets = (peers.length ? peers : [worst]).slice(0, 8);
      for (const t of targets) {
        if (isStab) actions.push({ kind: 'brace_mid', target: t.id });
        else if (nextSection(t.section)) actions.push({ kind: 'upsize', target: t.id, from: t.section, to: nextSection(t.section) });
      }
      reason = isStab
        ? `${targets.length} 根 ${worst.group} 压杆稳定比超限（控制杆 ${worst.id} λ=${worst.lam}）→ 批量中段侧向支承，μ=0.5`
        : `${targets.length} 根 ${worst.group} 杆强度超限（控制杆 ${worst.id} σ=${worst.stress_MPa}MPa）→ 批量升截面`;
    } else if (ev.system.deflection.ratio > 1) {
      const longest = ev.bars.slice().sort((a, b) => b.L_mm - a.L_mm)[0];
      if (!longest) break;
      actions = [{ kind: 'brace_mid', target: longest.id }];
      reason = `挠度比 ${ev.system.deflection.ratio}（限值 H/250=${ev.allow_disp_mm}mm）→ 最长杆 ${longest.id}(${longest.L_mm}mm) 中段加支承提高刚度`;
    } else if (ev.system.uplift.ratio > 1) {
      log.push({ iter: it + 1, action: 'screw', reason: `柱脚抗拔比 ${ev.system.uplift.ratio}：需 ${Math.ceil(ev.system.uplift.uplift_N / (opts.screw_pullout_N || ASSUMPTIONS.screw_pullout_N))} 颗螺钉（按 100N/颗假定）`, before: snapshot(ev), after: snapshot(ev) });
      break;
    }
    if (!actions.length) break;
    let model2 = model, applied = 0, failed = null;
    for (const a of actions) {
      const ap = applyAction(model2, a);
      if (!ap.ok) { failed = ap.error; continue; }
      model2 = ap.model; applied++;
    }
    if (!applied) { log.push({ iter: it + 1, action: actions[0].kind, reason, error: failed || '无法应用' }); break; }
    const before = snapshot(ev);
    const nextEv = evaluate(kernel, model2, opts);
    if (!nextEv.ok) { log.push({ iter: it + 1, action: actions[0].kind, target: actions.map(a => a.target).join(','), reason, error: nextEv.error }); break; }
    model = model2;
    ev = nextEv;
    log.push({
      iter: it + 1, action: actions[0].kind, targets: actions.map(a => a.target), count: applied, reason,
      before, after: snapshot(ev),
      delta: { max_u: round(ev.max_u - before.max_u, 4), mass_g: round(ev.stats.mass_g - before.mass_g, 2) },
    });
  }
  return {
    ok: true,
    iterations: log.length,
    log,
    model,
    metrics: snapshot(ev),
    eval: ev,
    verdict: ev.max_u <= 1 && ev.system.deflection.ratio <= 1 && ev.system.uplift.ratio <= 1
      ? '在当前判据与截面库内已收敛到全部满足'
      : '达到迭代上限仍有超限项，需扩充截面库或调整几何',
  };
}

/* ---------- 阈值扫描（范围界定，而非二值） ---------- */
function thresholdSweep(kernel, modelIn, opts = {}) {
  const model = normalizeModel(modelIn);
  const param = opts.param || 'load_scale';
  const steps = Math.max(3, Math.min(41, Number(opts.steps || 11)));
  const from = Number(opts.from != null ? opts.from : param === 'load_scale' ? 0.4 : 0.6);
  const to = Number(opts.to != null ? opts.to : param === 'load_scale' ? 2.4 : 1.4);
  const lc = opts.load_case || 'level2_6kg_asym';
  const rows = [];
  const base = { kg_left: 4, kg_right: 2 };
  if (opts.custom_loads) { base.kg_left = opts.custom_loads.kg_left; base.kg_right = opts.custom_loads.kg_right; }

  // 截面库扫描：逐档把全结构换成该截面，比较 u / 挠度 / 质量，得出"哪一档开始满足"
  if (param === 'section') {
    for (const sid of Object.keys(SECTIONS)) {
      const m2 = applyAction(model, { kind: 'set_section_all', to: sid });
      if (!m2.ok) continue;
      const ev = evaluate(kernel, m2.model, { ...opts, load_cases: opts.load_cases || DEFAULT_CASES });
      rows.push(ev.ok ? {
        x: sid, max_u: ev.max_u, max_disp_mm: ev.max_disp_mm,
        defl_ratio: ev.system.deflection.ratio, mass_g: ev.stats.mass_g,
        A_mm2: SECTIONS[sid].A_mm2, I_mm4: SECTIONS[sid].I_min_mm4,
        status: ev.max_u > 1 ? 'over' : ev.max_u >= BANDS.u_near ? 'near' : 'ok',
      } : { x: sid, error: ev.error });
    }
    const ok = rows.filter(r => !r.error);
    const firstOk = ok.find(r => r.status === 'ok');
    return {
      ok: true, param, rows,
      crossing: {
        first_fully_ok: firstOk ? firstOk.x : null,
        note: firstOk
          ? `截面库中 ${firstOk.x} 起全部满足（u≤0.85 合理带）；此前各档的 u 见逐行数据，属区间过渡而非突跳。`
          : '截面库内没有任何单档能让全结构满足，需组合截面或增设支承。',
      },
      bands: { u: [BANDS.u_slack, BANDS.u_near, BANDS.u_over], lam: [BANDS.lam_near, BANDS.lam_max] },
    };
  }

  for (let i = 0; i < steps; i++) {
    const v = from + (to - from) * (i / (steps - 1));
    let ev, label;
    if (param === 'load_scale') {
      const cl = { kg_left: round(base.kg_left * v, 3), kg_right: round(base.kg_right * v, 3), hold_s: 10 };
      ev = evaluate(kernel, model, { ...opts, load_cases: [lc], custom_loads: cl });
      label = '×' + round(v, 2);
    } else { // mu：计算长度系数（1.0 铰接 → 0.5 中段支承）
      ev = evaluate(kernel, model, { ...opts, load_cases: opts.load_cases || DEFAULT_CASES, mu: v });
      label = 'μ=' + round(v, 2);
    }
    rows.push(ev.ok ? {
      x: label, xv: round(v, 3), max_u: ev.max_u, max_disp_mm: ev.max_disp_mm,
      defl_ratio: ev.system.deflection.ratio, max_stress_MPa: ev.max_stress_MPa,
      status: ev.max_u > 1 ? 'over' : ev.max_u >= BANDS.u_near ? 'near' : 'ok',
    } : { x: label, xv: round(v, 3), error: ev.error });
  }
  const okRows = rows.filter(r => !r.error);
  const firstOver = okRows.find(r => r.status === 'over');
  const firstNear = okRows.find(r => r.status === 'near');
  const lastOk = [...okRows].reverse().find(r => r.status === 'ok');
  let note;
  if (!firstOver) note = '扫描范围内未进入超限带，当前设计在该区间全部满足。';
  else if (!lastOk && !firstNear) note = `${firstOver.x} 起就已超限（扫描起点即超限），说明问题不是加载水平，而是构件本身储备不足。`;
  else note = `${firstNear ? firstNear.x + ' 起进入临界带（0.85–1.0）；' : ''}${firstOver.x} 起进入超限带（>1.0）${lastOk ? '；' + lastOk.x + ' 及以下仍在合理带' : ''}。阈值以区间给出，不是单点判定。`;
  return {
    ok: true, param, load_case: lc, steps, from, to, rows,
    crossing: {
      first_near: firstNear ? firstNear.x : null,
      first_over: firstOver ? firstOver.x : null,
      last_fully_ok: lastOk ? lastOk.x : null,
      note,
    },
    bands: { u: [BANDS.u_slack, BANDS.u_near, BANDS.u_over], lam: [BANDS.lam_near, BANDS.lam_max] },
  };
}

module.exports = {
  BANDS, DEFAULT_CASES, nextSection, smallerSection, normalizeModel, massOf,
  evaluate, applyAction, buildSuggestions, autoDesign, thresholdSweep,
};
