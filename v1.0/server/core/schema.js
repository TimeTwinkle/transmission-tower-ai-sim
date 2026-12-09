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

/** 材料特性参考值（L3 示例区 · 2026-12-01 降级）：
 * 仅供预览/演示基线（/api/baseline）。判规数值一律由传入 material 驱动，
 * 本表不再作判据兜底（缺材料特性 → 该判规不可判定）。换赛题换材料不受本表约束。 */
const MATERIAL_REFERENCE = {
  density_g_cm3: 0.8, tensile_MPa: 60.0, compressive_MPa: 30.0, E_GPa: 6.0,
  system: 'bamboo_custom',   /* 材料体系（选择稳定曲线用）：bamboo_custom / steel_gb50017 / timber_gb50005 / custom */
  value_kind: 'reference',
  note: 'L3 示例值（word_19 竹材参考值）· 非判据 · 判据数值须由 material 传入',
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

/* 截面几何实算：形状 + 外形尺寸 + 壁厚 → A / I_min / 回转半径 r（不查表）
 * box  : A=b·h−(b−2t)(h−2t) ; Ix=(b·h³−(b−2t)(h−2t)³)/12 ; Iy=(h·b³−(h−2t)(b−2t)³)/12
 * tube : A=π(d²−(d−2t)²)/4 ; I=π(d⁴−(d−2t)⁴)/64
 * rect : A=b·h ; Ix=b·h³/12 ; Iy=h·b³/12
 * bark_single : A=w·t ; I_min=w·t³/12
 * bark_double : 两层叠合按完全共同工作（无层间滑移）假定 A=w·2t ; I_min=w·(2t)³/12
 * 与 kernel/engine.js 内的实现逐行一致（engine 为打包产物）。 */
function sectionFromSpec(spec) {
  const s = spec || {};
  const shape = String(s.shape || 'box').toLowerCase();
  const num = (v) => (v === '' || v == null ? NaN : Number(v));
  let b = num(s.b_mm);
  if (!Number.isFinite(b) && Number.isFinite(num(s.side_mm))) b = num(s.side_mm);
  let h = num(s.h_mm);
  if (!Number.isFinite(h) && Number.isFinite(b)) h = b;
  let t = num(s.t_mm);
  let d = num(s.d_mm);
  if (!Number.isFinite(d) && Number.isFinite(num(s.diameter_mm))) d = num(s.diameter_mm);
  let w = num(s.w_mm);
  if (!Number.isFinite(w) && Number.isFinite(num(s.band_mm))) w = num(s.band_mm);
  if (!Number.isFinite(w) && Number.isFinite(b)) w = b;
  const err = [];
  let A = NaN, Ix = NaN, Iy = NaN, depth = NaN, label = '';
  if (shape === 'box') {
    if (!(b > 0 && h > 0 && t > 0 && 2 * t < Math.min(b, h))) err.push('箱形需 b>0、h>0、t>0 且 2t<min(b,h)');
    else {
      const bi = b - 2 * t, hi = h - 2 * t;
      A = b * h - bi * hi;
      Ix = (b * h ** 3 - bi * hi ** 3) / 12;
      Iy = (h * b ** 3 - hi * bi ** 3) / 12;
      depth = Ix <= Iy ? h : b;
      label = `箱形 ${b}×${h} t${t}`;
    }
  } else if (shape === 'tube') {
    if (!(d > 0 && t > 0 && 2 * t < d)) err.push('圆管需 d>0、t>0 且 2t<d');
    else {
      const di = d - 2 * t;
      A = Math.PI * (d * d - di * di) / 4;
      Ix = Math.PI * (d ** 4 - di ** 4) / 64;
      Iy = Ix;
      depth = d;
      label = `圆管 φ${d} t${t}`;
    }
  } else if (shape === 'rect' || shape === 'solid') {
    if (!(b > 0 && h > 0)) err.push('实心矩形需 b>0、h>0');
    else {
      A = b * h; Ix = b * h ** 3 / 12; Iy = h * b ** 3 / 12;
      depth = Ix <= Iy ? h : b;
      label = `实心 ${b}×${h}`;
    }
  } else if (shape === 'bark_single' || shape === 'bark_double') {
    if (!(w > 0 && t > 0)) err.push('竹皮需带宽 w>0、单层厚 t>0');
    else {
      const tt = shape === 'bark_double' ? 2 * t : t;
      A = w * tt; Ix = w * tt ** 3 / 12; Iy = tt * w ** 3 / 12;
      depth = Ix <= Iy ? tt : w;
      label = `${shape === 'bark_double' ? '竹皮双层' : '竹皮单层'} 宽${w} 厚${tt}`;
    }
  } else {
    err.push('截面形状必须为 box / tube / rect / bark_single / bark_double');
  }
  if (err.length) return { ok: false, error: err.join('；') };
  const Imin = Math.min(Ix, Iy), Imax = Math.max(Ix, Iy);
  return {
    ok: true, shape, label,
    b_mm: depth, h_mm: h, t_mm: t, d_mm: d, w_mm: w,
    A_mm2: A, I_min_mm4: Imin, I_max_mm4: Imax,
    r_mm: Math.sqrt(Imin / A),
    formula: shape === 'box' ? 'Ix=(b·h³−(b−2t)(h−2t)³)/12 ; Iy=(h·b³−(h−2t)(b−2t)³)/12 ; A=b·h−(b−2t)(h−2t)'
      : shape === 'tube' ? 'I=π(d⁴−(d−2t)⁴)/64 ; A=π(d²−(d−2t)²)/4'
      : (shape === 'rect' || shape === 'solid') ? 'Ix=b·h³/12 ; Iy=h·b³/12 ; A=b·h'
      : 'I_min=w·t_total³/12 ; A=w·t_total（双层 t_total=2t，完全共同工作假定）',
    source_kind: 'user_input',
  };
}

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
  { id: 'C-1', name: '柱脚脱开', threshold_source: '单颗抗拔力/螺钉数 = 输入驱动（L1 材料表/约束声明）；内置 100N/≤8 颗为赛题 word_19 参考值，仅作 L3 示例，缺声明即不可判定（2026-12-01 数值零内置）' },
  { id: 'C-2', name: '强度超限', threshold_source: '材料特性由 L1 material 驱动：value_kind="design" 直接使用设计值；标准值/参考值须除以抗力分项系数 γ_R（cfg.gamma_R）——γ_R 属规范级参数（按材料规范取值），缺则不可判定。内置 60/30MPa 仅为示例，不作判据（2026-12-01）' },
  { id: 'C-3', name: '压杆失稳', threshold_source: '双控（2026-12-01）：① 曲线法 R=σ/(φ·f_cd)，φ 由稳定曲线库按材料体系选择（reference/stability_curves.json：钢结构 a/b/c/d 就绪，木结构/竹材待录入，未就绪不猜→回落 ②）；② 回落：R=σ/(φ_imp·σ_cr)，无 φ_imp 即纯 Euler 上界并标 upper_bound；③ 屈服封顶 σ/f_cd；④ 构造长细比仅在声明 slenderness_limit 时参与。长细比单值 150 已剔除' },
  { id: 'C-4', name: '整体倾覆', threshold_source: '抗倾覆稳定系数由 L1 声明（cfg.overturn_FS_min，按规范工况取值）；内置 1.5 为无出处假定，已不作兜底，缺声明即不可判定（2026-12-01）' },
  { id: 'C-5', name: '横担挠度', threshold_source: '限值由 L1 声明：cfg.deflection_ratio_den（L/n，n 按构件类别取）或 cfg.deflection_allow_mm 直接给；H 取模型实际高度（不再用赛题常量 600）；内置 250 为赛题口径，已不作兜底（2026-12-01）' },
  { id: 'C-6', name: '胶接不足', threshold_source: '胶接抗剪强度/胶接面积 = 输入驱动（L1 材料表/节点声明）；内置 2MPa/400mm² 为无出处建模假定，已不作兜底，缺声明即不可判定（2026-12-01 数值零内置）' },
];

const ASSUMPTIONS = {
  poisson_ratio: 0.30, screw_pullout_N: 100.0, glue_shear_MPa: 2.0,
  glue_area_mm2: 400.0, overturn_FS_min: 1.5,
  bark_band_width_mm: 20.0,
  note: '以上为 L3 示例/建模假定值，2026-12-01 起不作判规兜底：判规数值全部由传入驱动，缺失即该判规不可判定（§16.3 三态）；均待材料/节点参数试验标定（需求书 §6.7）',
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
  // value_kind 语义（2026-12-01）：design=设计值（直接用）｜characteristic=标准值｜reference=参考值｜calibrated=实测标定
  if (mat.value_kind !== undefined && !['design', 'characteristic', 'reference', 'calibrated'].includes(mat.value_kind))
    errs.push('material.value_kind 必须为 design/characteristic/reference/calibrated');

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
  resolveLoadCase, validateInput, validateOutput, sectionFromSpec,
};
