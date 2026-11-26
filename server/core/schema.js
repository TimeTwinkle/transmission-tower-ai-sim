/* schema.js — 冻结常量、枚举、阈值来源与纯函数校验。
 * 移植自 core/schema.py，数值与来源逐条一致。零 IO/网络/DOM。
 */
'use strict';

const SCHEMA_VERSION = '1.0';
const DATASET_VERSION = '1.0.0-baseline';

const FIXED_ENVELOPE = {
  tower_height_mm: 600, base_mm: [200, 200], top_mm: [50, 50],
  arm_total_mm: 500, arm_bottom_mm: 400, arm_high_mm: 85,
  base_plate_mm: [300, 300], hang_distance_mm: 500, hang_tol_mm: 10,
  screw_d_mm: 4, screw_max: 8,
};

const MATERIAL_REFERENCE = {
  density_g_cm3: 0.8, tensile_MPa: 60.0, compressive_MPa: 30.0, E_GPa: 6.0,
};

const SECTIONS = {
  '2x2':         { b_mm: 2.0,  h_mm: 2.0,  A_mm2: 4.0, I_min_mm4: 1.333333, family: 'solid', source: 'word_19 竹杆 930×2×2.0' },
  '3x3':         { b_mm: 3.0,  h_mm: 3.0,  A_mm2: 9.0, I_min_mm4: 6.75,     family: 'solid', source: 'word_19 竹杆 930×3×3.0' },
  '6x1':         { b_mm: 6.0,  h_mm: 1.0,  A_mm2: 6.0, I_min_mm4: 0.5,      family: 'solid', source: 'word_19 竹杆 930×6×1.0' },
  bark_single: { b_mm: 20.0, h_mm: 0.2,  A_mm2: 4.0, I_min_mm4: 0.013333, family: 'sheet', source: 'word_19 竹皮 0.20mm 单层；折算宽度 20mm 为建模假定（待标定）' },
  bark_double: { b_mm: 20.0, h_mm: 0.35, A_mm2: 7.0, I_min_mm4: 0.071458, family: 'sheet', source: 'word_19 竹皮 0.35mm 双层；折算宽度 20mm 为建模假定（待标定）' },

  /* —— 封闭截面（箱形 / 圆管）：为回答「改截面能否通过 C-3」而补，几何与 I 由公式实算 ——
   * 箱形：I = (b·h³ − (b−2t)(h−2t)³)/12，A = b·h − (b−2t)(h−2t)
   * 圆管：I = π(d⁴ − (d−2t)⁴)/64，A = π(d² − (d−2t)²)/4
   * 规格（外形与壁厚）为自设校核档位，来源标注 source_kind=modelling_assumption；
   * 竹材压制箱形/圆管的真实壁厚公差与胶合效率需构件级试验标定，本档位仅用于展示"换截面→通过"的力学机制，不作为施工依据。
   */
  'box_5x5x0.4':  { b_mm: 5.0,  h_mm: 5.0,  t_mm: 0.4, A_mm2: 7.36,   I_min_mm4: 26.1525,  family: 'box',  source_kind: 'modelling_assumption', source: '自设校核档：箱形 5×5 壁厚 0.4mm（I=26.15mm⁴，A=7.36mm²），仅用于迭代演示' },
  'box_6x6x0.5':  { b_mm: 6.0,  h_mm: 6.0,  t_mm: 0.5, A_mm2: 11.0,   I_min_mm4: 55.9167,  family: 'box',  source_kind: 'modelling_assumption', source: '自设校核档：箱形 6×6 壁厚 0.5mm（I=55.92mm⁴，A=11.0mm²），仅用于迭代演示' },
  'box_10x10x1':  { b_mm: 10.0, h_mm: 10.0, t_mm: 1.0, A_mm2: 36.0,   I_min_mm4: 492.0,    family: 'box',  source_kind: 'modelling_assumption', source: '自设校核档：箱形 10×10 壁厚 1.0mm（I=492.0mm⁴，A=36.0mm²），仅用于迭代演示' },
  'tube_10x1':    { b_mm: 10.0, h_mm: 10.0, t_mm: 1.0, A_mm2: 28.2743, I_min_mm4: 289.8119, family: 'tube', source_kind: 'modelling_assumption', source: '自设校核档：圆管 外径10 壁厚1.0mm（I=289.81mm⁴，A=28.27mm²），仅用于迭代演示' },
};

const G_MS2 = 9.80665;

const LOAD_CASES = {
  level1_4kg_sym:  { kg_left: 2.0, kg_right: 2.0, hold_s: 10, label: '一级 4kg 对称' },
  level2_6kg_asym: { kg_left: 4.0, kg_right: 2.0, hold_s: 10, label: '二级 6kg 不对称' },
  level3_12kg_sym: { kg_left: 6.0, kg_right: 6.0, hold_s: 10, label: '三级 12kg 对称' },
};

// 用户可自定义工况：明确声明左/右挂点加载质量。内置三级仅为便捷预设。
function resolveLoadCase(lc, customLoads) {
  if (LOAD_CASES[lc]) return LOAD_CASES[lc];
  if (customLoads && typeof customLoads === 'object' &&
      Number.isFinite(customLoads.kg_left) && Number.isFinite(customLoads.kg_right)) {
    return { kg_left: customLoads.kg_left, kg_right: customLoads.kg_right,
             hold_s: customLoads.hold_s || 10, label: '自定义', custom: true };
  }
  return null;
}

const CRITERIA_DEFS = [
  { id: 'C-1', name: '柱脚脱开', threshold_source: '螺钉 ≤8 颗、每颗计 1g、直径 4mm 依据 word_19；单颗抗拔力 100N 为建模假定（待抽样标定）' },
  { id: 'C-2', name: '强度超限', threshold_source: '顺纹抗拉 60MPa / 抗压 30MPa 为 word_19 材料参考值；reference 不得直接当设计值（word_4）' },
  { id: 'C-3', name: '压杆失稳', threshold_source: '长细比限值 150 为建模假定（参照木结构常用值，待标定）；判据必须存在依据 markdown_2 块D' },
  { id: 'C-4', name: '整体倾覆', threshold_source: '抗倾覆安全系数阈值 1.5 为建模假定（待标定）；二级不对称倾覆机制依据 markdown_10' },
  { id: 'C-5', name: '横担挠度', threshold_source: '位移比 1/250 口径依据 word_15（负面样本中出现的验算比），限值 = H/250' },
  { id: 'C-6', name: '胶接不足', threshold_source: '胶接抗剪强度 2MPa、节点胶接面积 400mm² 为建模假定（待标定）；判据存在依据 markdown_2 块D' },
];

const ASSUMPTIONS = {
  poisson_ratio: 0.30, screw_pullout_N: 100.0, glue_shear_MPa: 2.0,
  glue_area_mm2: 400.0, overturn_FS_min: 1.5, slenderness_max: 150.0,
  bark_band_width_mm: 20.0,
  note: '以上为建模假定，均待材料/节点参数试验标定（本版未执行，见需求书 §6.7）',
};

const SOLVERS = ['formula', 'surrogate', 'midas'];

/** 纯函数：校验输入，返回错误字符串数组（空=合法）。
 * 支持两种输入：
 *  A) 预设输电塔：structure.preset='transmission_tower' + design_variables
 *  B) 通用杆系：structure.nodes[] + structure.bars[] + fixed_nodes + load_nodes
 */
function validateInput(p) {
  const errs = [];
  if (!p || typeof p !== 'object' || Array.isArray(p)) return ['输入必须是对象'];
  if (p.schema_version !== SCHEMA_VERSION)
    errs.push(`schema_version 必须为 ${SCHEMA_VERSION}`);
  if (!p.case_id || typeof p.case_id !== 'string') errs.push('case_id 必须为非空字符串');

  const st = p.structure;
  if (!st || typeof st !== 'object') return [...errs, 'structure 必须是对象'];

  const mat = p.material || {};
  if (mat.value_kind !== undefined && !['reference', 'calibrated'].includes(mat.value_kind))
    errs.push('material.value_kind 必须为 reference/calibrated');

  if (!SOLVERS.includes(p.solver)) errs.push(`solver 必须为 ${SOLVERS.join(' / ')} 之一`);

  if (st.preset === 'transmission_tower') {
    const dv = st.design_variables || {};
    const t = dv.taper_ratio;
    if (!Number.isFinite(t) || t < 0.125 || t > 0.16)
      errs.push('taper_ratio 必须 ∈ [0.125, 0.160]');
    const oh = dv.arm_overhang_mm;
    if (!Number.isFinite(oh) || oh < 120 || oh > 280) errs.push('arm_overhang_mm 必须 ∈ [120,280]');
    const ah = dv.arm_height_mm;
    if (!Number.isFinite(ah) || ah < 60 || ah > 110) errs.push('arm_height_mm 必须 ∈ [60,110]');
    if (!SECTIONS[dv.section_id]) errs.push(`section_id 必须为 ${Object.keys(SECTIONS).join(',')} 之一`);
    const sc = dv.screw_count;
    if (!Number.isInteger(sc) || sc < 0 || sc > FIXED_ENVELOPE.screw_max)
      errs.push('screw_count 必须为 0..8 的整数');
    const lc = resolveLoadCase(p.load_case, p.custom_loads);
    if (!lc) errs.push('load_case 非法且 custom_loads 未声明 kg_left/kg_right');
  } else if (st.preset === 'generic') {
    if (!Array.isArray(st.nodes) || st.nodes.length < 2) errs.push('generic 结构需 ≥2 个节点');
    if (!Array.isArray(st.bars) || st.bars.length < 1) errs.push('generic 结构需 ≥1 根杆');
    if (!Array.isArray(st.fixed_nodes) || st.fixed_nodes.length < 1) errs.push('generic 结构需 ≥1 个固定节点');
    if (!Array.isArray(st.load_nodes) || st.load_nodes.length < 1) errs.push('generic 结构需 ≥1 个加载节点');
    if (st.nodes && st.nodes.some(n => ![n.x, n.y, n.z].every(Number.isFinite)))
      errs.push('所有节点需含有限数值 x/y/z');
    if (st.bars && st.bars.some(b => !SECTIONS[b.section]))
      errs.push('每根杆的 section 必须在截面库中');
    if (!p.load_case && !p.custom_loads) errs.push('需声明 load_case 或 custom_loads');
  } else {
    errs.push("structure.preset 必须为 'transmission_tower' 或 'generic'");
  }
  return errs;
}

function validateOutput(r) {
  const errs = [];
  if (!r || typeof r !== 'object') return ['输出必须是对象'];
  for (const k of ['responses', 'criteria', 'error_budget', 'meta', 'max_error'])
    if (!(k in r)) errs.push(`输出缺字段 ${k}`);
  if (Array.isArray(r.criteria) && r.criteria.length !== 6) errs.push('criteria 必须恰为 6 条');
  return errs;
}

module.exports = {
  SCHEMA_VERSION, DATASET_VERSION, FIXED_ENVELOPE, MATERIAL_REFERENCE,
  SECTIONS, G_MS2, LOAD_CASES, CRITERIA_DEFS, ASSUMPTIONS, SOLVERS,
  resolveLoadCase, validateInput, validateOutput,
};
