/* mapper.js — 计算书抽取结果 → 内核请求体（design_variables / material / load_case）。
 * 原则：抽得到就用抽取值并标 source=extracted；抽不到不猜，标 source=missing 并给默认值占位，
 * 由前端显式提示"该字段缺失，使用默认值/需人工确认"。绝不把默认值伪装成抽取值。
 */
'use strict';

const KERNEL_FIELD = {
  material: ['E_GPa', 'tensile_MPa', 'compressive_MPa', 'density_g_cm3'],
  structure: ['tower_height_mm', 'base_width_mm', 'top_width_mm', 'arm_overhang_mm', 'taper_ratio'],
  design_variables: ['section_id', 'screw_count', 'arm_height_mm'],
  load: ['load_case'],
};

// 内核默认值（赛题包络/材料参考值），仅作占位，标注 source=default
const DEFAULTS = {
  material: { E_GPa: 6, tensile_MPa: 60, compressive_MPa: 30, density_g_cm3: 0.8 },
  structure: { tower_height_mm: 600, base_width_mm: 200, top_width_mm: 50, arm_overhang_mm: 250, taper_ratio: 0.15 },
  design_variables: { section_id: '2x2', screw_count: 6, arm_height_mm: 85 },
  load: { load_case: 'level2_6kg_asym' },
};

const FIELD_LABEL = {
  E_GPa: '弹性模量 E (GPa)', tensile_MPa: '顺纹抗拉 (MPa)', compressive_MPa: '顺纹抗压 (MPa)',
  density_g_cm3: '密度 (g/cm³)', tower_height_mm: '塔高 (mm)', base_width_mm: '底宽 (mm)',
  top_width_mm: '顶宽 (mm)', arm_overhang_mm: '横担悬挑 (mm)', taper_ratio: '收分比',
  section_id: '截面规格', screw_count: '柱脚螺钉数', arm_height_mm: '横担高度 (mm)', load_case: '荷载工况',
};

/** 把 parseDesignBook 的 extracted 映射为内核请求体 + 逐字段来源清单 */
function mapToModel(extracted, opts) {
  const ex = extracted || {};
  const o = opts || {};
  const loadCaseOverride = o.load_case || null;

  const material = {};
  const structure = {};
  const design_variables = {};
  const sources = {}; // field -> {value, source, evidence?}

  const put = (bucket, field, val, source) => {
    bucket[field] = val;
    sources[field] = { value: val, source };
  };

  for (const k of KERNEL_FIELD.material) {
    if (ex[k] != null) put(material, k, ex[k], 'extracted');
    else put(material, k, DEFAULTS.material[k], 'default');
  }
  for (const k of KERNEL_FIELD.structure) {
    if (ex[k] != null) put(structure, k, ex[k], 'extracted');
    else put(structure, k, DEFAULTS.structure[k], 'default');
  }
  for (const k of KERNEL_FIELD.design_variables) {
    if (ex[k] != null) put(design_variables, k, ex[k], 'extracted');
    else put(design_variables, k, DEFAULTS.design_variables[k], 'default');
  }

  // 荷载工况：从 loads_detected 推；抽不到则 default
  let load_case = loadCaseOverride || DEFAULTS.load.load_case;
  let loadSource = loadCaseOverride ? 'user_selected' : 'default';
  if (!loadCaseOverride && ex.loads_detected) {
    if (ex.loads_detected['二级'] != null) { load_case = 'level2_6kg_asym'; loadSource = 'extracted'; }
    else if (ex.loads_detected['三级'] != null) { load_case = 'level3_12kg_sym'; loadSource = 'extracted'; }
    else if (ex.loads_detected['一级'] != null) { load_case = 'level1_4kg_sym'; loadSource = 'extracted'; }
  }
  sources.load_case = { value: load_case, source: loadSource, detected: ex.loads_detected || null };

  // 缺失清单（source=default 的都是缺口，如实列出）
  const missing = Object.entries(sources).filter(([, v]) => v.source === 'default')
    .map(([k, v]) => ({ field: k, label: FIELD_LABEL[k] || k, used_default: v.value }));

  const extractedCount = Object.values(sources).filter(v => v.source === 'extracted').length;
  const totalCount = Object.keys(sources).length;

  return {
    request: {
      schema_version: '1.0',
      solver: 'formula',
      case_id: 'calcbook-map',
      load_case,
      material,
      structure: { preset: 'transmission_tower', design_variables },
    },
    sources,
    missing,
    coverage: { extracted: extractedCount, total: totalCount, ratio: Math.round((extractedCount / totalCount) * 100) / 100 },
    note: extractedCount
      ? `映射完成：${extractedCount}/${totalCount} 项来自计算书抽取，其余 ${missing.length} 项为默认值占位（已如实标注，未冒充抽取值）`
      : `计算书未抽取到可直接映射的字段：${totalCount} 项全部为默认值占位，须人工确认后使用`,
    disclaimer: 'source=default 的字段不是计算书里的数，只是让求解器能跑的占位值；提交版必须逐项核实来源等级。',
  };
}

module.exports = { mapToModel, KERNEL_FIELD, DEFAULTS };
