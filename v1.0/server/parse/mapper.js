/* mapper.js — 计算书抽取结果 → 内核请求体（generic 结构 + material + load_case）。
 *
 * 2026-12-05 P0 修复：
 *   1) 不再走 preset=transmission_tower（它固定 600/400 包络，且悬挑按塔身表面起算），
 *      改为 towerGen.planTower 生成 generic 结构，塔高/底宽/顶宽/悬挑全部来自抽取值。
 *   2) 悬挑统一为 towerGen 顶面边缘口径：优先 (hang_distance−top)/2，其次 (arm_total−top)/2；
 *      只有 arm_overhang 时直接采用并显式告警。
 * 原则不变：抽得到就用并标 source=extracted；抽不到不猜，标 source=default 并给参考值占位，
 * 由前端显式提示「该字段缺失，使用参考值/需人工确认」。绝不把默认值伪装成抽取值。
 */
'use strict';
const { structureFromFields } = require('../design/from-fields.js');

const KERNEL_FIELD = {
  material: ['E_GPa', 'tensile_MPa', 'compressive_MPa', 'density_g_cm3'],
  structure: ['tower_height_mm', 'base_width_mm', 'top_width_mm', 'arm_overhang_mm', 'taper_ratio'],
  design_variables: ['section_id', 'screw_count', 'arm_height_mm'],
  load: ['load_case'],
};

/* 参考值只作占位；真正的结构几何由 from-fields 从 reference/geometry_rules.json 兜底 */
const DEFAULTS = {
  material: { E_GPa: 6, tensile_MPa: 60, compressive_MPa: 30, density_g_cm3: 0.8 },
  design_variables: { section_id: '2x2', screw_count: 8, arm_height_mm: 85 },
  load: { load_case: 'level2_6kg_asym' },
};

const FIELD_LABEL = {
  E_GPa: '弹性模量 E (GPa)', tensile_MPa: '顺纹抗拉 (MPa)', compressive_MPa: '顺纹抗压 (MPa)',
  density_g_cm3: '密度 (g/cm³)', tower_height_mm: '塔高 (mm)', base_width_mm: '底宽 (mm)',
  top_width_mm: '顶宽 (mm)', arm_overhang_mm: '横担悬挑 (mm)', taper_ratio: '收分比',
  section_id: '截面规格', screw_count: '柱脚螺钉数', arm_height_mm: '横担高度 (mm)', load_case: '荷载工况',
  levels: '塔身层数',
};

/** 把 parseDesignBook / LLM 抽取的 extracted 映射为内核请求体 + 逐字段来源清单 */
function mapToModel(extracted, opts) {
  const ex = extracted || {};
  const o = opts || {};

  /* ---- 几何：towerGen 唯一口径 ---- */
  const geom = structureFromFields({
    tower_height_mm: ex.tower_height_mm,
    base_width_mm: ex.base_width_mm,
    top_width_mm: ex.top_width_mm,
    arm_total_mm: ex.arm_total_mm,
    arm_bottom_mm: ex.arm_bottom_mm,
    hang_distance_mm: ex.hang_distance_mm,
    arm_overhang_mm: ex.arm_overhang_mm,
    arm_height_mm: ex.arm_height_mm,
    section_id: ex.section_id,
    screw_count: ex.screw_count,
    levels: ex.levels,
  }, { rootDir: o.rootDir, topology: o.topology });

  const sources = {};
  const missing = [];
  for (const [k, v] of Object.entries(geom.sources)) {
    /* 前端 applyMapped 只认 extracted / user_selected / default 三档；
       derived（由抽取字段确定性推导）与 extracted_unverified 都归入 extracted 以便回填，
       同时保留 derived/unverified 标记，界面不会把它当成“默认值”。 */
    const derived = v.source === 'derived' || v.source === 'extracted_unverified';
    sources[k] = {
      value: v.value,
      source: v.source === 'default' ? 'default' : 'extracted',
      ref: v.ref,
      derived,
      unverified: v.source === 'extracted_unverified' || undefined,
    };
  }
  for (const k of geom.missing) {
    missing.push({ field: k, label: FIELD_LABEL[k] || k, used_default: geom.sources[k] ? geom.sources[k].value : null });
  }

  /* ---- 收分比：确定性重算，与 towerGen 的 (B−T)/(2H) 同式 ---- */
  const q = geom.query;
  const taper = q.height > 0 ? +(((q.base - q.top) / 2 / q.height).toFixed(6)) : null;
  sources.taper_ratio = { value: taper, source: 'extracted', derived: true, ref: '(base_width−top_width)/(2×tower_height)' };
  if (ex.taper_ratio != null && taper != null && Math.abs(Number(ex.taper_ratio) - taper) > 1e-6) {
    geom.warnings.push(`taper_ratio 抽取值 ${ex.taper_ratio} 与公式值 ${taper} 不符，已按公式值（towerGen 同式）`);
  }

  /* ---- 横担构造高：抽不到用建模假定 ---- */
  const armHeight = ex.arm_height_mm != null ? Number(ex.arm_height_mm) : DEFAULTS.design_variables.arm_height_mm;
  if (ex.arm_height_mm == null) {
    missing.push({ field: 'arm_height_mm', label: FIELD_LABEL.arm_height_mm, used_default: armHeight });
    sources.arm_height_mm = { value: armHeight, source: 'default', ref: 'mapper.DEFAULTS' };
  } else {
    sources.arm_height_mm = { value: armHeight, source: 'extracted', ref: 'extracted.arm_height_mm' };
  }

  /* ---- 材料 ---- */
  const material = {};
  for (const k of KERNEL_FIELD.material) {
    if (ex[k] != null) {
      material[k] = Number(ex[k]);
      sources[k] = { value: material[k], source: 'extracted', ref: 'extracted.' + k };
    } else {
      material[k] = DEFAULTS.material[k];
      sources[k] = { value: material[k], source: 'default', ref: 'mapper.DEFAULTS' };
      missing.push({ field: k, label: FIELD_LABEL[k] || k, used_default: material[k] });
    }
  }

  /* ---- 荷载工况 ---- */
  const loadCaseOverride = o.load_case || null;
  let load_case = loadCaseOverride || DEFAULTS.load.load_case;
  let loadSource = loadCaseOverride ? 'user_selected' : 'default';
  if (!loadCaseOverride && ex.loads_detected) {
    if (ex.loads_detected['二级'] != null) { load_case = 'level2_6kg_asym'; loadSource = 'extracted'; }
    else if (ex.loads_detected['三级'] != null) { load_case = 'level3_12kg_sym'; loadSource = 'extracted'; }
    else if (ex.loads_detected['一级'] != null) { load_case = 'level1_4kg_sym'; loadSource = 'extracted'; }
  }
  sources.load_case = { value: load_case, source: loadSource, detected: ex.loads_detected || null };

  /* ---- 请求体：generic 结构，节点/杆件/支座/挂点全部显式 ---- */
  const request = {
    schema_version: '1.0',
    solver: 'formula',
    case_id: 'calcbook-map',
    load_case,
    material,
    structure: geom.plan.solver,
  };

  const extractedCount = Object.values(sources).filter((v) => v.source === 'extracted' || v.source === 'derived').length;
  const totalCount = Object.keys(sources).length;

  return {
    request,
    sources,
    missing,
    warnings: geom.warnings,
    geometry: {
      counts: geom.plan.counts,
      checks: geom.plan.checks,
      arm_semantics: geom.arm_semantics,
      topology: geom.plan.topology.id,
    },
    coverage: { extracted: extractedCount, total: totalCount, ratio: Math.round((extractedCount / totalCount) * 100) / 100 },
    note: extractedCount
      ? `映射完成：${extractedCount}/${totalCount} 项来自抽取或确定性推导，其余 ${missing.length} 项为参考值占位（已如实标注，未冒充抽取值）；结构由 towerGen 按抽取值生成`
      : `计算书未抽取到可直接映射的字段：${totalCount} 项全部为参考值占位，须人工确认后使用`,
    disclaimer: 'source=default 的字段不是计算书里的数，只是让求解器能跑的参考占位值；提交版必须逐项核实来源等级。',
  };
}

module.exports = { mapToModel, KERNEL_FIELD, DEFAULTS };
