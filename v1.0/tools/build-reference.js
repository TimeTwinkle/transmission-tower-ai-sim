/* tools/build-reference.js
 * 重新生成"标准引用文件" —— 唯一真源是代码常量，不是旧 json。
 * 输入：server/core/schema.js（材料/截面/工况/判据/假定）
 *       server/design/towerGen.js（几何规则 R1…R12）
 *       server/param/derive-design.js（由原文约束反推的设计变量）
 * 输出：server/data/reference/*.json
 * 用法：node tools/build-reference.js
 *
 * 原则：旧文件一律不读；数值全部由代码常量 + 公式算出。
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const S = require('../server/core/schema.js');
const { RULES } = require('../server/design/towerGen.js');
const { deriveDesignVars } = require('../server/param/derive-design.js');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'server', 'data', 'reference');
const NOW = new Date().toISOString();
const ENV = S.FIXED_ENVELOPE;

/* ---------- 设计变量：由原文约束反推，不手填 ---------- */
const derived = deriveDesignVars({
  tower_height: ENV.tower_height_mm,
  base_width: ENV.base_mm[0],
  top_width: ENV.top_mm[0],
  cross_arm_length: ENV.arm_total_mm,
  cross_arm_elevation: ENV.arm_bottom_mm,
  hanging_point_spacing: ENV.hang_distance_mm,
});
const armOverhang = derived.derived.arm.value;
const levels = derived.derived.levels.value;

const designVariables = {
  taper_ratio: Number((((ENV.base_mm[0] - ENV.top_mm[0]) / 2) / ENV.tower_height_mm).toFixed(4)),
  arm_overhang_mm: armOverhang,
  arm_height_mm: ENV.arm_high_mm,
  section_id: '2x2',
  screw_count: ENV.screw_max,
  _derivation: {
    taper_ratio: '(底宽 − 顶宽) / 2 / 塔高',
    arm_overhang_mm: '(横担总长 − 顶宽) / 2',
    levels,
    section_id: '原文未指定截面，取赛题原设计 2x2 作基准（ASSUMPTION）',
    screw_count: '原文：自攻螺丝数量不得大于 8',
  },
};

/* ---------- 1. criteria.json（只放定义，不放案例取值 · 2026-12-01 数值零内置） ----------
 * 判规数值全部 L1 输入驱动：threshold 数值为 null（待输入声明），
 * 唯一例外 C-3 的 ≤1 是物理判据常数（R≤1 才不超），不是写死限值。 */
const C = (op, value, unit, extra) => Object.assign({ op, value, unit }, extra || {});
const L1 = 'L1_REQUIRED（数值须由上传材料表/约束声明驱动，缺失即该判规不可判定；内置示例值见 ASSUMPTIONS/MATERIAL_REFERENCE，仅作 L3 参考，不作判据）';
const criteria = [
  { id: 'C-1', name: '柱脚脱开', threshold: { screw_pullout_N: C('≤', null, 'N'), screw_max: C('≤', null, '颗'), screw_d_mm: C('=', null, 'mm') }, unit: 'N', evidence: 'L1_REQUIRED', source: L1 + '；螺钉数量/直径/单颗抗拔力一律由材料表或约束声明驱动，标准文件内不再内置任何案例包络值（2026-12-01 去除 8 颗 / 4mm）' },
  { id: 'C-2', name: '强度超限', threshold: { tensile_MPa: C('≤', null, 'MPa'), compressive_MPa: C('≤', null, 'MPa') }, unit: 'MPa', evidence: 'L1_REQUIRED', source: L1 + '；material.tensile_MPa/compressive_MPa 未声明即不可判定' },
  { id: 'C-3', name: '压杆失稳', threshold: { euler_ratio_max: C('≤', 1.0, '—') }, unit: '—', evidence: 'STANDARD', source: 'Euler 物理判据 σ/σ_cr ≤ 1（σ_cr=π²E/(μL/r)²，μ 可声明）；长细比限值 150 无依据假定已于 2026-12-01 剔除；E 由 material.E_GPa 输入驱动' },
  { id: 'C-4', name: '整体倾覆', threshold: { FS_min: C('≥', null, '—') }, unit: '—', evidence: 'L1_REQUIRED', source: L1 + '；内置 1.5 为无出处建模假定，已不作兜底' },
  { id: 'C-5', name: '横担挠度', threshold: { ratio_den: C('=', null, '—'), limit: C('≤', null, 'mm', { expr: 'H/ratio_den' }) }, unit: 'mm', evidence: 'L1_REQUIRED', source: L1 + '；内置 250 为赛题口径参考值，已不作兜底' },
  { id: 'C-6', name: '胶接不足', threshold: { glue_shear_MPa: C('≤', null, 'MPa'), glue_area_mm2: C('=', null, 'mm2') }, unit: 'MPa', evidence: 'L1_REQUIRED', source: L1 + '；内置 2MPa/400mm² 为无出处建模假定，已不作兜底' },
];

const criteriaDoc = {
  schema: 'reference_criteria', version: 'ref-2.0', generated_at_utc: NOW,
  source_of_truth: ['server/core/schema.js', 'server/design/towerGen.js'],
  note: '标准引用文件：只放判据定义、算子与标准默认阈值，不放任何案例取值。案例取值见 cases/<case_id>/values.json；禁止读取旧 criteria_frozen*.json。',
  threshold_form: '{ op, value, unit, tol?, expr? } —— op ∈ = / ≤ / < / ≥ / > / ± / [a,b] / null（关系未知）',
  design_factors: {
    gamma_m: 1.5, euler_mu: 1.0, fs_overturn_req: 1.5, deflection_ratio_den: 250,
    value_kind: 'example',
    note: '示例值（原赛题口径）。2026-12-01 起不作判据默认：判据数值须由 L1（材料表/约束声明）传入；γ_R 仅在 material.value_kind≠design 时使用。',
  },
  material_ref: Object.assign({}, S.MATERIAL_REFERENCE, {
    source_kind: 'MATERIAL_REFERENCE',
    source: 'schema.MATERIAL_REFERENCE（word_19 竹材参考值，未标定）',
  }),
  assumptions: S.ASSUMPTIONS,
  criteria,
};

/* ---------- 1b. 案例取值（会随赛题变化，不属于标准） ---------- */
const caseConstraints = [
  { key: 'geom.tower_height', op: '=', value: ENV.tower_height_mm, unit: 'mm', tol: null, quote: 'word_15 塔身总高 600mm' },
  { key: 'geom.base_width', op: '=', value: ENV.base_mm[0], unit: 'mm', tol: null, quote: 'word_15 底面 200mm×200mm' },
  { key: 'geom.top_width', op: '=', value: ENV.top_mm[0], unit: 'mm', tol: null, quote: 'word_15 顶面 50mm×50mm' },
  { key: 'geom.cross_arm_length', op: '=', value: ENV.arm_total_mm, unit: 'mm', tol: null, quote: 'word_15 横担水平总长 500mm' },
  { key: 'geom.cross_arm_elevation', op: '≤', value: ENV.arm_bottom_mm, unit: 'mm', tol: null, quote: '原文：横担距地不允许超过 400mm（400 是边界，不是取值）' },
  { key: 'geom.cross_arm_height', op: '=', value: ENV.arm_high_mm, unit: 'mm', tol: null, quote: 'word_15 横担高度 85mm' },
  { key: 'geom.hanging_point_spacing', op: '=', value: ENV.hang_distance_mm, unit: 'mm', tol: ENV.hang_tol_mm, quote: 'word_15 挂点中心距 500mm，容差 ±10mm' },
  { key: 'geom.layer_count', op: null, value: levels, unit: '层', tol: null, quote: '由 z_arm = H·(n−1)/n 反推；算子未回原文确认，按关系未知处理', evidence: 'APPROX' },
  { key: 'geom.cross_arm_span', op: null, value: armOverhang, unit: 'mm', tol: null, quote: '由 横担总长 = top + 2·arm 反推；仅是上界表达，按关系未知处理', evidence: 'APPROX' },
];

const caseValuesDoc = {
  schema: 'case_values', version: 'ref-2.0', generated_at_utc: NOW,
  case_id: 'hehai-2026-tower',
  source_of_truth: ['server/core/schema.js#FIXED_ENVELOPE', 'server/param/derive-design.js', 'word_15（赛题原文）'],
  note: '案例取值：随赛题变化，不是标准定义。键定义见 reference/，反推项一律 op=null 标关系未知。',
  envelope: ENV,
  constraints: caseConstraints,
  design_values: designVariables,
};

/* ---------- 2. materials.json ---------- */
const materialsDoc = {
  schema: 'reference_materials', version: 'ref-1.0', generated_at_utc: NOW,
  source_of_truth: ['server/core/schema.js#MATERIAL_REFERENCE'],
  reference: S.MATERIAL_REFERENCE,
  derived_allowables: {
    poisson_ratio: S.ASSUMPTIONS.poisson_ratio,
    note: '泊松比与胶接参数为建模假定，待试验标定',
  },
  value_kind: 'reference',
  note: '参考值不是设计值；使用前须按标定流程确认。',
};

/* ---------- 3. sections.json ---------- */
const sectionsDoc = {
  schema: 'reference_sections', version: 'ref-1.0', generated_at_utc: NOW,
  source_of_truth: ['server/core/schema.js#SECTIONS', 'server/design/towerGen.js#SECTION_LIMITS'],
  sections: Object.entries(S.SECTIONS).map(([id, v]) => Object.assign({ id }, v)),
  not_provided: ['box_5x5x0.4', 'box_6x6x0.5', 'box_10x10x1', 'tube_10x1'],
  note: 'not_provided 为赛题未发放截面，不能作为可行方案。',
};

/* ---------- 4. loadcases.json ---------- */
const loadcasesDoc = {
  schema: 'reference_loadcases', version: 'ref-1.0', generated_at_utc: NOW,
  source_of_truth: ['server/core/schema.js#LOAD_CASES'],
  g_ms2: S.G_MS2,
  cases: S.LOAD_CASES,
  envelope: ENV,
};

/* ---------- 5. geometry_rules.json ---------- */
const geometryDoc = {
  schema: 'reference_geometry_rules', version: 'ref-1.0', generated_at_utc: NOW,
  source_of_truth: ['server/design/towerGen.js'],
  envelope: ENV,
  formulas: {
    level_z: 'z_i = H · i / n，n = layers × bay',
    half_width: 'b_i = b0 + (b1 − b0) · i / n',
    arm_elevation: '横担固定在倒数第二层：z_arm = H · (n−1)/n',
    arm_tip: '端部 x = ±(top/2 + arm)，即横担总长 = top + 2·arm',
  },
  derived: {
    arm_overhang_mm: armOverhang,
    levels,
    bay: derived.derived.bay.value,
    layers: derived.derived.layers.value,
    rule: derived.derived.levels.rule,
  },
  rules: RULES,
};

/* ---------- 6. units.json（唯一单位真源；normalize.js 只读这里） ---------- */
const unitsDoc = {
  schema: 'reference_units', version: 'ref-2.0', generated_at_utc: NOW,
  source_of_truth: ['tools/build-reference.js'],
  base_units: { length: 'mm', mass: 'kg', force: 'N', stress: 'MPa', time: 's' },
  conversions: {
    length: { mm: 1, cm: 10, m: 1000, km: 1e6 },
    mass: { g: 0.001, kg: 1, t: 1000 },
    force: { n: 1, kn: 1000 },
    stress: { pa: 1e-6, kpa: 1e-3, mpa: 1, gpa: 1000 },
    time: { s: 1, min: 60, h: 3600 },
  },
  aliases: {
    '毫米': 'mm', '㎜': 'mm', '厘米': 'cm', '米': 'm', '公里': 'km',
    '克': 'g', '千克': 'kg', '公斤': 'kg', '吨': 't',
    '牛': 'n', '千牛': 'kn',
    '帕': 'pa', '千帕': 'kpa', '兆帕': 'mpa', '吉帕': 'gpa',
    '秒': 's', '分钟': 'min', '小时': 'h',
    '度': '°', '摄氏度': '℃',
  },
  note: '换算因子均为"1 该单位 = 多少基准单位"；aliases 为中文/全角写法到符号的归一。',
};

/* ---------- 7. provenance.json ---------- */
const provenanceDoc = {
  schema: 'reference_provenance', version: 'ref-1.0', generated_at_utc: NOW,
  note: '标准文件的每一段来源；旧 criteria_frozen*/result*/model* 不在其中。',
  entries: [
    { file: 'criteria.json', source: 'server/core/schema.js#CRITERIA_DEFS / ASSUMPTIONS / MATERIAL_REFERENCE', evidence: 'MODELLING_ASSUMPTION + MATERIAL_REFERENCE', scope: '仅定义与标准阈值；案例取值不在本文件' },
    { file: 'materials.json', source: 'server/core/schema.js#MATERIAL_REFERENCE', evidence: 'MATERIAL_REFERENCE' },
    { file: 'sections.json', source: 'server/core/schema.js#SECTIONS', evidence: 'DECLARED（word_19 发放表）' },
    { file: 'loadcases.json', source: 'server/core/schema.js#LOAD_CASES', evidence: 'DECLARED' },
    { file: 'geometry_rules.json', source: 'server/design/towerGen.js#RULES + derive-design.js', evidence: 'DECLARED + 反推' },
    { file: 'units.json', source: 'tools/build-reference.js', evidence: 'STANDARD' },
    { file: 'cases/hehai-2026-tower/values.json', source: 'server/core/schema.js#FIXED_ENVELOPE + word_15 + derive-design.js', evidence: 'DECLARED + 反推（op=null 项待确认）' },
  ],
};

const FILES = {
  'criteria.json': criteriaDoc,
  'materials.json': materialsDoc,
  'sections.json': sectionsDoc,
  'loadcases.json': loadcasesDoc,
  'geometry_rules.json': geometryDoc,
  'units.json': unitsDoc,
  'provenance.json': provenanceDoc,
};

fs.mkdirSync(OUT, { recursive: true });
for (const [name, doc] of Object.entries(FILES)) {
  fs.writeFileSync(path.join(OUT, name), JSON.stringify(doc, null, 2), 'utf-8');
  console.log('[reference] 写入', name, '(' + JSON.stringify(doc).length + ' 字节)');
}
const CASE_OUT = path.join(ROOT, 'server', 'data', 'cases', caseValuesDoc.case_id);
fs.mkdirSync(CASE_OUT, { recursive: true });
fs.writeFileSync(path.join(CASE_OUT, 'values.json'), JSON.stringify(caseValuesDoc, null, 2), 'utf-8');
console.log('[reference] 写入 cases/' + caseValuesDoc.case_id + '/values.json (' + caseConstraints.length + ' 条约束)');
console.log('\n[reference] 反推设计变量：悬挑', armOverhang, 'mm · 层间', levels, '· 层数', derived.derived.layers.value);
console.log('[reference] 不可反推：', derived.unable.join(' | '));
