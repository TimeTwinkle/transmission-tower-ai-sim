/* to-model.js — 卡片 → 三维结构 → 求解（一键预填 / 一键生成 / 一键加载）
 *
 * 流水线位置（constraint-schema.generate_order）：
 *   按 instance 装配卡片 → 卡片可调 → 生成结构 → 加载 → 判据复算
 * 本文件负责后半段：
 *   1) 从卡片取值（DECLARED/STANDARD/DERIVED/ASSUMPTION）→ 设计参数
 *   2) 调 towerGen.planTower 生成 deterministic 三维格构塔（节点/杆件/支座/挂点）
 *   3) 组装 /api/solve 请求（材料 + 判据配置 + 荷载），需要时直接实算
 *
 * 原则：
 *   · 缺值不报错，用 reference 基准兜底并显式列入 missing/warnings（REFERENCE_DEFAULT）。
 *   · 生成器自身修正（planTower.adjusted）原样透出，不静默。
 *   · 判据数值不在这里写死：阈值读冻结判据文件，缺失如实标注。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { buildCards } = require('./build-cards.js');

const ROOT_DEFAULT = path.join(__dirname, '..', '..');

function readJson(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

function resolveRoot(rootDir) {
  return rootDir || ROOT_DEFAULT;
}

function referenceDefaults(rootDir) {
  const root = resolveRoot(rootDir);
  const g = readJson(path.join(root, 'server/data/reference/geometry_rules.json'));
  const env = g.envelope || {};
  const d = g.derived || {};
  return {
    height: env.tower_height_mm,
    base: (env.base_mm || [])[0],
    top: (env.top_mm || [])[0],
    arm: d.arm_overhang_mm,
    levels: d.levels,
    bay: d.bay != null ? d.bay : 1,
    screw: env.screw_max,
    section: '2x2',
    source: 'geometry_rules.json',
  };
}

function findCard(cards, group, id) {
  return cards.find((c) => c.group === group && c.id === id) || null;
}

function cardPick(cards, group, id) {
  const c = findCard(cards, group, id);
  if (!c || c.value == null) return null;
  return { value: c.value, source: c.value_source, ref: c.value_ref };
}

/* 判据配置：案例自带 criteria_config 优先（数据驱动）；否则按 reference/criteria.json 的
 * design_factors 与默认竹材 λc 法给建模假定，并如实标注来源。 */
function criteriaConfig(rootDir, screwCount, overrides) {
  const root = resolveRoot(rootDir);
  const critDoc = readJson(path.join(root, 'server/data/reference/criteria.json'));
  const df = critDoc.design_factors || {};
  const base = {
    gamma_m: df.gamma_m != null ? Number(df.gamma_m) : 1.5,
    euler_mu: df.euler_mu != null ? Number(df.euler_mu) : 1.0,
    gamma_R: df.gamma_m != null ? Number(df.gamma_m) : 1.5,
    stability: { system: 'bamboo_custom', method: 'lambda_c' },
    screw_count: screwCount,
    screws_per_foot: screwCount,
  };
  const o = (overrides && typeof overrides === 'object') ? overrides : null;
  if (!o) {
    return {
      config: base,
      source: 'fallback: reference/criteria.json#design_factors + 默认竹材 λc 法（案例未声明 criteria_config）',
    };
  }
  const stab = o.stability && typeof o.stability === 'object'
    ? { ...base.stability, ...o.stability }
    : base.stability;
  const merged = { ...base, ...o, stability: stab, screw_count: screwCount, screws_per_foot: screwCount };
  return { config: merged, source: o.source || 'case:values.json#criteria_config' };
}

let KERNEL_CACHE = null;
function sandboxKernel(rootDir) {
  if (KERNEL_CACHE) return KERNEL_CACHE;
  const root = resolveRoot(rootDir);
  const sandbox = {};
  const prev = global.window;
  global.window = sandbox;
  try {
    require(path.join(root, 'server/kernel/engine.js'));
  } finally {
    if (prev === undefined) delete global.window;
    else global.window = prev;
  }
  if (!sandbox.Engine || typeof sandbox.Engine.solve !== 'function') {
    throw new Error('计算内核加载失败：server/kernel/engine.js 未导出 solve');
  }
  KERNEL_CACHE = sandbox.Engine;
  return KERNEL_CACHE;
}

/**
 * @param {{facts:object}} input 实例 facts（或直接 facts 对象）
 * @param {object} opts { rootDir, values, contest, topology, solve?:boolean, kernel? }
 */
function oneClick(input, opts) {
  opts = opts || {};
  const root = resolveRoot(opts.rootDir);
  const { planTower } = require('../design/towerGen.js');
  const ref = referenceDefaults(root);

  const cardRes = buildCards(input, { rootDir: root, values: opts.values, contest: opts.contest, structure_type: opts.structure_type });
  const cards = cardRes.cards;
  const warnings = [];
  const missing = [];
  const sources = {};

  const takeFact = (id, fallback, label) => {
    const hit = cardPick(cards, 'facts', id);
    if (hit) { sources[id] = hit; return hit.value; }
    missing.push(id);
    warnings.push(`${label || id} 未取到值，按参考基准 ${fallback} 生成（REFERENCE_DEFAULT）`);
    sources[id] = { value: fallback, source: 'REFERENCE_DEFAULT', ref: ref.source };
    return fallback;
  };

  const takeDesign = (id, fallback, label) => {
    const hit = cardPick(cards, 'design', id);
    if (hit) { sources[id] = hit; return hit.value; }
    missing.push(id);
    warnings.push(`${label || id} 未取到推荐值，按参考基准 ${fallback} 生成（REFERENCE_DEFAULT）`);
    sources[id] = { value: fallback, source: 'REFERENCE_DEFAULT', ref: ref.source };
    return fallback;
  };

  const height = takeFact('tower_height_mm', ref.height, '塔身高度');
  const base = takeFact('base_width_mm', ref.base, '底面边长');
  const top = takeFact('top_width_mm', ref.top, '顶面边长');
  const arm = takeDesign('arm_overhang_mm', ref.arm, '横担悬挑');
  const levels = takeDesign('levels', ref.levels, '塔身层数');
  const sectionId = takeDesign('section_id', ref.section, '杆件截面');
  const screwCount = takeDesign('screw_count', ref.screw, '柱脚螺钉数');
  const taperCard = cardPick(cards, 'design', 'taper_ratio');
  const kgLeft = cardPick(cards, 'design', 'kg_left');
  const kgRight = cardPick(cards, 'design', 'kg_right');

  /* 材料：卡片有就用（DECLARED/STANDARD），缺则材料参考库兜底并标注 */
  const matRef = readJson(path.join(root, 'server/data/reference/materials.json')).reference || {};
  const material = {};
  for (const id of ['E_GPa', 'tensile_MPa', 'compressive_MPa', 'density_g_cm3']) {
    const hit = cardPick(cards, 'facts', id);
    if (hit && typeof hit.value === 'number') {
      material[id] = hit.value;
      sources[id] = hit;
    } else {
      material[id] = matRef[id];
      missing.push(id);
      warnings.push(`${id} 未取到值，按材料参考库 ${matRef[id]} 生成（REFERENCE_DEFAULT）`);
      sources[id] = { value: matRef[id], source: 'REFERENCE_DEFAULT', ref: 'materials.json#reference.' + id };
    }
  }

  /* 荷载：优先卡片里的左右挂点（kg），缺则内置一级工况兜底 */
  let loadCase = 'custom';
  let customLoads = null;
  if (kgLeft && kgRight && kgLeft.value != null && kgRight.value != null) {
    customLoads = { kg_left: Number(kgLeft.value), kg_right: Number(kgRight.value) };
    sources.kg_left = kgLeft;
    sources.kg_right = kgRight;
  } else {
    const lc = readJson(path.join(root, 'server/data/reference/loadcases.json'));
    const firstKey = Object.keys(lc.cases || {})[0];
    const first = (lc.cases || {})[firstKey] || { kg_left: 2, kg_right: 2 };
    loadCase = firstKey || 'custom';
    customLoads = { kg_left: first.kg_left, kg_right: first.kg_right };
    warnings.push(`挂点荷载未取到推荐值，按内置工况 ${loadCase} 生成（REFERENCE_DEFAULT）`);
    sources.kg_left = { value: first.kg_left, source: 'REFERENCE_DEFAULT', ref: 'loadcases.json#' + loadCase };
    sources.kg_right = { value: first.kg_right, source: 'REFERENCE_DEFAULT', ref: 'loadcases.json#' + loadCase };
  }

  /* 三维结构生成（towerGen 唯一真源；参数修正 plan.adjusted 原样透出） */
  const plan = planTower({
    height,
    base,
    top,
    arm,
    layers: levels,
    bay: ref.bay,
    section: sectionId,
    screw: screwCount,
    topology: opts.topology || 'v3',
  });
  for (const note of plan.adjusted || []) warnings.push('生成器参数修正：' + note);

  const crit = criteriaConfig(root, screwCount, opts.criteria_config);
  const request = {
    schema_version: '1.0',
    solver: 'formula',
    case_id: 'cards-oneclick',
    load_case: loadCase,
    custom_loads: customLoads,
    material,
    criteria_config: crit.config,
    structure: plan.solver,
  };

  let solved = null;
  if (opts.solve !== false) {
    const kernel = opts.kernel || sandboxKernel(root);
    solved = kernel.solve(request);
  }

  return {
    ok: true,
    contest: cardRes.contest,
    contest_label: cardRes.contest_label,
    design: {
      tower_height_mm: height,
      base_width_mm: base,
      top_width_mm: top,
      taper_ratio: taperCard ? taperCard.value : null,
      arm_overhang_mm: arm,
      levels,
      section_id: sectionId,
      screw_count: screwCount,
      kg_left: customLoads.kg_left,
      kg_right: customLoads.kg_right,
    },
    sources,
    missing,
    warnings,
    model: {
      mesh_kind: 'generated',
      topology: plan.topology.id,
      counts: plan.counts,
      checks: plan.checks,
      material_check: plan.material,
      nodes: plan.solver.nodes,
      bars: plan.solver.bars,
      fixed_nodes: plan.solver.fixed_nodes,
      load_nodes: plan.solver.load_nodes,
      section_map: plan.solver.section_map,
    },
    request,
    criteria_config_source: crit.source,
    solve: solved,
    criteria: solved ? solved.criteria : null,
    counts: cardRes.counts,
    note: '卡片 → 设计参数 → towerGen 生成 → 内核实算；REFERENCE_DEFAULT 项已逐条列入 warnings，未冒充抽取值。',
  };
}

module.exports = { oneClick, criteriaConfig, referenceDefaults };
