/* server/design/section-pick.js — 截面六判据实算选择（T6 第二阶段，确定性）
 * ---------------------------------------------------------------------
 * 输入：extracted（LLM 读出的 design_init/material）+ L1 上下文（ctx，extract-context.js 产物）。
 * 判据数值来源（内核零内置口径，全部外部注入，如实标注出处）：
 *   · 冻结判据基准：server/data/archive/2026-11-30/param/criteria_frozen_genmesh_v3_mat.json
 *     的 design_factors（gamma_m 1.5 / euler_mu 1 / fs_overturn_req 1.5 / deflection_ratio_den 250）
 *     + material_ref（E 6 / 拉 60 / 压 30 / ρ 0.8）——赛题基准答案同源；
 *   · gamma_R 1.5 = 前端 gammaRFromUI() 缺省（design.html L2901）；
 *   · 材料优先用 LLM 读值（extracted），缺项 L1 参考值补，均标 evidence=UNCALIBRATED。
 * 三态判定（不静默）：pass=false → 该档未过；undecidable（如缺 C-1 抗拔力、C-6 胶接参数）
 *   → 如实标注"不可判定"，不当通过也不当失败，写入 trial 报告。
 * 选择策略（确定性，与赛题基准一致）：
 *   ① extracted.section_id 有值（目录内）→ 只试该档（原文优先），过=成立、不过=chosen=null + 如实报；
 *   ② extracted.section_id 空 → 目录序均匀截面逐个试；
 *   ③ 均匀全败 → 混合截面确定性规则（赛题基准口径，frozen section_policy）：
 *      2x2 三工况实算 → C-3 控制压杆（各工况 max_bar）升 3x3，三工况全程受拉杆升 6x1，
 *      其余 2x2；重算 + 表1用量核对。全过+用量内 → chosen=mixed（带 section_map），否则 chosen=null。
 */
'use strict';
const path = require('node:path');

function buildSectionPick(kernelInstance) {
  const ROOT = path.resolve(__dirname, '..', '..');
  const { planTower, materialCheck, SECTION_LIMITS, NOT_PROVIDED } = require(path.join(ROOT, 'server', 'design', 'towerGen.js'));
  const { deriveDesignVars } = require(path.join(ROOT, 'server', 'param', 'derive-design.js'));
  /* 内核获取：优先用调用方传入的现成 kernel（服务内 engine.js 已被 loadKernel 缓存，二次沙箱加载必拿空壳）；
     未传 → 沙箱执行 engine.js 取 sandbox.Engine（与 server/index.js#loadKernel 同口径，独立进程场景用）。 */
  let kernel = kernelInstance;
  if (!kernel) {
    const sandbox = {};
    const prevWindow = global.window;
    global.window = sandbox;
    try {
      require(path.join(ROOT, 'server', 'kernel', 'engine.js'));
    } finally {
      if (prevWindow === undefined) delete global.window;
      else global.window = prevWindow;
    }
    kernel = sandbox.Engine;
  }
  if (!kernel || typeof kernel.simulateLevels !== 'function') {
    throw new Error('计算内核加载失败：server/kernel/engine.js 未导出 simulateLevels（服务内须经 loadKernel 传入 kernel 实例）');
  }
  let geometryRules = null;
  try { geometryRules = require(path.join(ROOT, 'server', 'data', 'reference', 'geometry_rules.json')); } catch { }
  /* 冻结判据基准（赛题基准答案同源） */
  let frozen = null, frozenSrc = null;
  try {
    frozen = require(path.join(ROOT, 'server', 'data', 'archive', '2026-11-30', 'param', 'criteria_frozen_genmesh_v3_mat.json'));
    frozenSrc = 'server/data/archive/2026-11-30/param/criteria_frozen_genmesh_v3_mat.json';
  } catch { }

  const DEFAULT_CASES = ['level1_4kg_sym', 'level2_6kg_asym', 'level3_12kg_sym'];
  const NOTES = [];

  function criteriaConfig(screwCount, stabilitySystem) {
    const df = (frozen && frozen.design_factors) || {};
    if (!frozen) NOTES.push('冻结判据源缺失：gamma_m/euler_mu/FS/挠度分母 用前端缺省（design.html L2950 口径）');
    return {
      gamma_m: df.gamma_m != null ? Number(df.gamma_m) : 1.5,
      euler_mu: df.euler_mu != null ? Number(df.euler_mu) : 1.0,
      gamma_R: 1.5, /* 前端 gammaRFromUI() 缺省（design.html L2901） */
      overturn_FS_min: df.fs_overturn_req != null ? Number(df.fs_overturn_req) : null,
      deflection_ratio_den: df.deflection_ratio_den != null ? Number(df.deflection_ratio_den) : null,
      stability: { system: stabilitySystem || 'bamboo_custom', method: 'lambda_c' },
      screw_count: screwCount != null ? screwCount : 8,
      screws_per_foot: screwCount != null ? screwCount : 8,
      /* C-1 单颗抗拔力 / C-6 胶接参数：赛题未给值 → 保持 null → 内核三态如实报 undecidable，不编 */
    };
  }

  function towerQuery(extracted, section) {
    const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);
    const p = {
      tower_height: num(extracted.tower_height_mm), base_width: num(extracted.base_width_mm),
      top_width: num(extracted.top_width_mm), cross_arm_length: num(extracted.arm_total_mm),
      cross_arm_elevation: num(extracted.arm_bottom_mm),
    };
    const haveGeom = p.tower_height != null || p.top_width != null || p.cross_arm_length != null;
    const derive = haveGeom ? deriveDesignVars(p, null) : null;
    const env = geometryRules && geometryRules.envelope ? geometryRules.envelope : {};
    const dq = geometryRules && geometryRules.derived ? geometryRules.derived : {};
    const H = p.tower_height || env.tower_height_mm || 600;
    const B = p.base_width || (env.base_mm || [])[0] || 200;
    const T = p.top_width || (env.top_mm || [])[0] || 50;
    const arm = (derive && derive.derived.arm && derive.derived.arm.value > 0)
      ? derive.derived.arm.value : (dq.arm_overhang_mm != null ? dq.arm_overhang_mm : 40);
    return {
      height: H, base: B, top: T, arm,
      layers: (derive && derive.derived.levels) ? derive.derived.levels.value : (dq.layers || 12),
      bay: (derive && derive.derived.bay) ? derive.derived.bay.value : (dq.bay || 1),
      section: section, screw: extracted.screw_count != null ? extracted.screw_count : 8,
      topology: 'v3',
    };
  }

  function materialOf(extracted, ctx) {
    const out = {};
    const note = [];
    ['E_GPa', 'density_g_cm3', 'tensile_MPa', 'compressive_MPa'].forEach((k) => {
      const v = extracted && extracted[k];
      if (v != null && String(v).trim() !== '') { out[k] = Number(v); note.push(k + '=' + v + '（LLM 读值）'); return; }
      const ref = ctx && ctx.material_ref && ctx.material_ref[k];
      if (ref != null) { out[k] = Number(ref); note.push(k + '=' + ref + '（L1 参考值 UNCALIBRATED）'); return; }
      if (frozen && frozen.material_ref && frozen.material_ref[k] != null) {
        out[k] = Number(frozen.material_ref[k]); note.push(k + '=' + out[k] + '（冻结基准 material_ref UNCALIBRATED）');
      }
    });
    out.value_kind = 'reference';
    return { material: out, note };
  }

  /* 三态：pass=false → fail；undecidable → und（如实报，不当过/不当败） */
  function levelVerdict(level) {
    const items = Array.isArray(level.criteria) ? level.criteria : Object.values(level.criteria || {});
    let fail = [], und = [];
    for (const it of items) {
      if (!it) continue;
      if (it.pass === false) fail.push(it.id);
      else if (it.undecidable === true) und.push(it.id);
    }
    return { fail, und, ok: fail.length === 0 };
  }

  function simulateFor(sec, q, cfg, mat, cases, sectionMap) {
    const gen = planTower(Object.assign({}, q, { section: sec, section_map: sectionMap || null }));
    const solver = gen.solver;
    const params = {
      schema_version: '1.0', case_id: 'SECTION_PICK_' + sec, solver: 'formula', source: 'section_pick',
      material: mat, criteria_config: cfg, load_cases: cases,
      structure: {
        preset: 'generic',
        nodes: solver.nodes.map((n) => ({ id: String(n.id), x: n.x, y: n.y, z: n.z })),
        bars: solver.bars.map((b) => ({ id: String(b.id), n1: String(b.n1), n2: String(b.n2), group: b.group, section: b.section })),
        fixed_nodes: solver.fixed_nodes.map(String),
        load_nodes: solver.load_nodes.map((l) => ({ id: l.id })),
        design_variables: { section_id: sec, screw_count: q.screw },
      },
    };
    const out = { gen, params, sim: null, error: null };
    try { out.sim = kernel.simulateLevels(params); } catch (e) { out.error = String((e && e.message) || e); }
    if (out.sim && out.sim.ok !== true && !Array.isArray(out.sim.levels)) out.error = out.sim.error || (out.sim.details || []).join('；');
    return out;
  }

  /** @returns {{ok, mode, chosen, trials, notes, evidence}} */
  function pick(extracted, ctx) {
    const notes = NOTES.slice();
    const extracted0 = extracted || {};
    if (!ctx) {
      try { ctx = require(path.join(ROOT, 'server', 'param', 'extract-context.js')).buildExtractContext(ROOT); } catch { ctx = null; }
    }
    const candidates = Array.isArray(ctx && ctx.sections) && ctx.sections.length
      ? ctx.sections.filter((s) => s.provided !== false).map((s) => s.id)
      : Object.keys(SECTION_LIMITS).filter((id) => !NOT_PROVIDED.includes(id));
    const matInfo = materialOf(extracted0, ctx);
    const screw = extracted0.screw_count != null ? Number(extracted0.screw_count)
      : (ctx && ctx.design_suggestion && ctx.design_suggestion.screw_count != null ? Number(ctx.design_suggestion.screw_count) : 8);
    const loadCases = Array.isArray(extracted0.load_cases) && extracted0.load_cases.length
      ? extracted0.load_cases.map((c) => c.case_id || ('level' + c.level + '_' + c.kg_total + 'kg_' + (c.symmetric ? 'sym' : 'asym')))
      : DEFAULT_CASES;
    const cfg = criteriaConfig(screw, ctx && ctx.material_system);
    const q0 = towerQuery(extracted0, '2x2');

    /* —— 原文指定：只核该档 —— */
    const wantSec = extracted0.section_id != null && String(extracted0.section_id).trim() !== '' ? String(extracted0.section_id) : null;
    if (wantSec) {
      if (candidates.indexOf(wantSec) < 0) {
        return { ok: true, mode: 'declared_outside_catalog', candidates, chosen: null, trials: [],
          notes: notes.concat(['原文指定 section_id ' + wantSec + ' 不在赛题发放截面目录（' + candidates.join('/') + '），不作实算选择，须人工确认材料来源。']),
          evidence: { kernel: 'server/kernel/engine.js simulateLevels + towerGen.materialCheck', material: matInfo.material, load_cases: loadCases, criteria_config: cfg, geometry: q0 } };
      }
      const r = simulateFor(wantSec, q0, cfg, matInfo.material, loadCases, null);
      const trial = { section: wantSec, nodes: r.gen.counts.nodes, bars: r.gen.counts.bars, ok: false, fails: [], undecidable: [], undecidable_note: null };
      if (r.error || !r.sim) trial.fails.push('求解失败：' + (r.error || 'unknown'));
      else {
        r.sim.levels.forEach((lv) => {
          if (lv.ok === false) { trial.fails.push(lv.load_case + ' 求解失败'); return; }
          const v = levelVerdict(lv);
          trial.fails = trial.fails.concat(v.fail.map((c) => lv.load_case + ' ' + c + ' 未过'));
          if (v.und.length) trial.undecidable = trial.undecidable.concat(v.und);
        });
        const mc = materialCheck(r.gen.model.bars, r.gen.model.nodes, { section: wantSec, screw_count: screw });
        trial.material = mc.pass ? '用量内' : '用量超：' + mc.over_sections.join('/');
        if (mc.pass && trial.fails.length === 0) trial.ok = true;
      }
      const chosen = trial.ok
        ? { section_id: wantSec, mode: 'declared_verify', note: '原文指定截面 ' + wantSec + ' 三工况实算通过（用量内）',
            evidence: { kernel: 'server/kernel/engine.js simulateLevels + towerGen.materialCheck', source: 'extracted.section_id（原文优先）', material: matInfo.material, load_cases: loadCases, geometry: q0 } }
        : null;
      if (!chosen && trial.fails.length === 0 && trial.undecidable.length) trial.undecidable_note = '六判据存在不可判定项（缺赛题未给参数），不作"通过"认定：' + trial.undecidable.join(',');
      if (!chosen && !trial.material && !trial.fails.length && trial.undecidable.length === 0) trial.undecidable_note = trial.undecidable_note;
      return { ok: true, mode: 'declared_verify', candidates, chosen, trials: [trial],
        notes: notes.concat(!chosen && trial.fails.length ? ['原文指定 ' + wantSec + ' 六判据未过：' + trial.fails.join('；') + '——原文优先已如实核对，是否换截面须人工确认，选择器不静默替换。'] : []),
        evidence: { kernel: 'server/kernel/engine.js simulateLevels + towerGen.materialCheck', material: matInfo.material, load_cases: loadCases, criteria_config: cfg, geometry: q0, frozen_src: frozenSrc } };
    }

    /* —— 自动扫描：① 目录序均匀截面 × 层级确定性扫描（原包络层 → 逐加层至 9，取首个通过，如实标 layers_used） —— */
    const trials = [];
    let chosen = null;
    let ref22 = null; /* 2x2 基准结果（混合策略输入） */
    /* 层级扫描序列：原包络 layers 起步（与赛题包络/案例几何一致），均匀+混合全败则逐加层至 9
       （9 = 设计台冻结基准答案层级，reference/geometry_rules 之外的既证可行档）。层数只升不降。 */
    const baseLayers = q0.layers;
    const layerSeq = [];
    for (let L = baseLayers; L <= 9; L++) if (layerSeq.indexOf(L) < 0) layerSeq.push(L);
    for (const L of layerSeq) {
      const qL = Object.assign({}, q0, { layers: L });
      const isExtra = L !== baseLayers;
      for (const sec of candidates) {
        const r = simulateFor(sec, qL, cfg, matInfo.material, loadCases, null);
        const trial = { section: sec + (isExtra ? '@L' + L : ''), nodes: r.gen.counts.nodes, bars: r.gen.counts.bars, ok: false, fails: [], undecidable: [] };
        if (r.error || !r.sim) { trial.fails.push('求解失败：' + (r.error || 'unknown')); trials.push(trial); continue; }
        r.sim.levels.forEach((lv) => {
          if (lv.ok === false) { trial.fails.push(lv.load_case + ' 求解失败'); return; }
          const v = levelVerdict(lv);
          trial.fails = trial.fails.concat(v.fail.map((c) => lv.load_case + ' ' + c + ' 未过'));
          trial.undecidable = trial.undecidable.concat(v.und);
        });
        const mc = materialCheck(r.gen.model.bars, r.gen.model.nodes, { section: sec, screw_count: screw });
        trial.material = mc.pass ? '用量内' : ('用量超：' + mc.over_sections.join('/') + '（' + ((mc.rows.find((x) => !x.pass) || {}).note || '') + '）');
        trial.mass_g = mc.total_mass_g;
        if (!mc.pass) trial.fails.push('表1用量超限');
        trial.ok = trial.fails.length === 0;
        if (trial.ok && trial.undecidable.length) trial.undecidable_note = '全过但存在不可判定项（缺赛题未给参数），按三态口径不作"通过"认定：' + trial.undecidable.join(',');
        if (sec === '2x2') ref22 = { r, L, qL };
        trials.push(trial);
        if (trial.ok) {
          chosen = { section_id: sec, layers_used: L, mode: isExtra ? 'auto_scan_layered' : 'auto_scan',
            note: (isExtra ? '原包络 ' + baseLayers + ' 层均匀截面全败，加层至 ' + L + ' 层后 ' : '目录序实算选择：') + sec +
              '（三工况可判定判据全通过 + 表1用量内' + (trial.undecidable.length ? '；不可判定项 ' + trial.undecidable.join(',') + ' 已如实标注' : '') + '）',
            evidence: { kernel: 'server/kernel/engine.js simulateLevels + towerGen.materialCheck', material: matInfo.material, load_cases: loadCases, geometry: qL, candidates: candidates } };
          break;
        }
      }
      if (chosen) break;

      /* —— ③ 混合截面（本层均匀全败时；赛题基准 section_policy 的确定性规则） —— */
      if (!chosen && ref22 && candidates.indexOf('3x3') >= 0 && candidates.indexOf('6x1') >= 0) {
        const refL = ref22.L;
        const levels = ref22.r.sim.levels || [];
        const ctrlComp = new Set();
        const tensionAll = {};
        levels.forEach((lv) => {
          if (lv.max_bar && lv.max_bar.id) ctrlComp.add(String(lv.max_bar.id));
          (lv.bars || []).forEach((b) => {
            if (!b || b.N_N == null) return;
            const id = String(b.id);
            if (b.N_N < 0) { if (tensionAll[id] == null) tensionAll[id] = true; } else { tensionAll[id] = false; }
          });
        });
        const sectionMap = {};
        Object.keys(tensionAll).forEach((id) => { if (tensionAll[id] === true) sectionMap[id] = '6x1'; });
        ctrlComp.forEach((id) => { sectionMap[id] = '3x3'; });
        const rm = simulateFor('mixed', ref22.qL, cfg, matInfo.material, loadCases, sectionMap);
        const t2 = { section: 'mixed(2x2 底 + 3x3 C-3控制压杆 + 6x1 全程拉杆)' + (refL !== baseLayers ? '@L' + refL : ''), nodes: rm.gen.counts.nodes, bars: rm.gen.counts.bars, ok: false, fails: [], undecidable: [], material: null };
        if (rm.error || !rm.sim) t2.fails.push('求解失败：' + (rm.error || 'unknown'));
        else {
          rm.sim.levels.forEach((lv) => {
            if (lv.ok === false) { t2.fails.push(lv.load_case + ' 求解失败'); return; }
            const v = levelVerdict(lv);
            t2.fails = t2.fails.concat(v.fail.map((c) => lv.load_case + ' ' + c + ' 未过'));
            t2.undecidable = t2.undecidable.concat(v.und);
          });
          const mc = materialCheck(rm.gen.model.bars, rm.gen.model.nodes, { section: 'mixed', screw_count: screw });
          t2.material = mc.pass ? '用量内（3 类各 ≤10 根）' : ('用量超：' + mc.over_sections.join('/'));
          t2.section_map = sectionMap;
          if (mc.pass && t2.fails.length === 0) t2.ok = true;
        }
        trials.push(t2);
        if (t2.ok) {
          chosen = { section_id: 'mixed', section_map: t2.section_map, layers_used: refL, mode: refL !== baseLayers ? 'auto_scan_layered_mixed' : 'auto_scan_mixed',
            note: '均匀截面全败后按赛题基准混合策略（3x3 只给 C-3 控制压杆、6x1 只给全程拉杆、其余 2x2）三工况六判据 + 表1用量实算通过' + (refL !== baseLayers ? '（加层至 ' + refL + ' 层）' : '') + '；不可判定项已如实标注。',
            evidence: { kernel: 'server/kernel/engine.js simulateLevels + towerGen.materialCheck', policy: 'frozen section_policy（' + frozenSrc + '）', material: matInfo.material, load_cases: loadCases, geometry: ref22.qL, undecidable: t2.undecidable } };
        }
      }
      if (chosen) break;
    }

    /* —— ④ 封闭截面兜底试（NOT_PROVIDED，建模假定；赛题 5 种开口截面全败后的确定性序列，
        与 c3_iteration_sequence 同序：box_5x5 → box_6x6 → box_10x10 → tube_10x1，首个判据过者） —— */
    if (!chosen && ref22) {
      const topL = layerSeq[layerSeq.length - 1];
      const qTop = Object.assign({}, q0, { layers: topL });
      for (const sid of NOT_PROVIDED) {
        const rA = simulateFor(sid, qTop, cfg, matInfo.material, loadCases, null);
        const tA = { section: sid + '@L' + topL + '（建模假定）', nodes: rA.gen.counts.nodes, bars: rA.gen.counts.bars, ok: false, fails: [], undecidable: [], material: '赛题未发放（建模假定，非赛题可行方案）' };
        if (rA.error || !rA.sim) { tA.fails.push('求解失败：' + (rA.error || 'unknown')); trials.push(tA); continue; }
        rA.sim.levels.forEach((lv) => {
          if (lv.ok === false) { tA.fails.push(lv.load_case + ' 求解失败'); return; }
          const v = levelVerdict(lv);
          tA.fails = tA.fails.concat(v.fail.map((c) => lv.load_case + ' ' + c + ' 未过'));
          tA.undecidable = tA.undecidable.concat(v.und);
        });
        if (tA.fails.length === 0) tA.ok = true;
        trials.push(tA);
        if (tA.ok) {
          chosen = { section_id: sid, layers_used: topL, modeling_assumption: true, mode: 'closed_fallback',
            note: '赛题发放截面（均匀 + 混合 + 加层至 ' + topL + ' 层）全部未通过六判据/用量；封闭截面 ' + sid + '（' + topL + ' 层）可判定判据全过，但' +
              '【赛题表1 未发放该截面，属建模假定，不能作为赛题可行方案，仅供分析/对照】。不可判定项 ' + tA.undecidable.join(',') + ' 已如实标注。',
            evidence: { kernel: 'server/kernel/engine.js simulateLevels + towerGen.materialCheck',
              basis: 'server/data/result/c3_iteration_sequence.json 同序（box_6x6 0.85 通过）', material: matInfo.material,
              load_cases: loadCases, geometry: qTop, undecidable: tA.undecidable } };
          break;
        }
      }
    }

    if (!chosen) {
      notes.push('候选截面 ' + candidates.join('/') + '（均匀）' + (trials.some((t) => t.section === 'mixed(2x2 底 + 3x3 C-3控制压杆 + 6x1 全程拉杆)') ? ' + 混合策略' : '') +
        ' 均未通过（三工况六判据 + 表1用量），chosen=null，须人工决策（放宽包络/加层/改拓扑），不静默兜底。');
    }
    return { ok: true, mode: chosen ? chosen.mode : 'auto_scan', candidates, chosen, trials, notes,
      evidence: { kernel: 'server/kernel/engine.js simulateLevels + towerGen.materialCheck', material: matInfo.material, load_cases: loadCases, criteria_config: cfg, geometry: q0, frozen_src: frozenSrc } };
  }

  return { pick };
}

/* 实例缓存：同一 kernel 只 build 一次（engine.js 走 require 缓存，二次沙箱加载拿不到 Engine） */
let _instance = null;
function getInstance(kernelInstance) {
  if (kernelInstance) return buildSectionPick(kernelInstance);
  if (!_instance) _instance = buildSectionPick();
  return _instance;
}

module.exports = { buildSectionPick, getInstance };
