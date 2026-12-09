/* from-fields.js — 抽取/设计字段 → towerGen 三维结构（唯一几何口径）
 *
 * 背景（见 .trae/documents/版本资产对照与现状核对_20261205.md §4.2）：
 *   横担悬挑曾有三套语义——
 *     · towerGen / 卡片：(横担总长 − 顶宽)/2 = 225（从顶面边缘伸出）→ 挂点 500
 *     · engine preset：从横担高处塔身表面起算 = 200 → 挂点 500
 *     · 抽取提示词：横担总长/2 = 250（从塔中心）→ 两条通道都不是 500
 * 本模块统一为 towerGen 口径，并优先用「挂点中心距」或「横担总长」反推，避免语义歧义：
 *   arm = (hang_distance − top)/2   ← 最直接（挂点中心距是赛题明文）
 *   arm = (arm_total − top)/2       ← 其次（横担水平总长是赛题明文）
 *   只有 arm_overhang 时按顶面边缘直接采用，并显式告警（语义未声明）。
 *
 * 输出直接喂 towerGen.planTower，preset 通道不再参与任意赛题建模。
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT_DEFAULT = path.join(__dirname, '..', '..');
const TOPOLOGIES = ['v1', 'v2', 'v3'];

function readJson(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

function num(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function round(v, n = 2) {
  const p = 10 ** n;
  return Math.round(v * p) / p;
}

const REF_CACHE = new Map();
function referenceDefaults(rootDir) {
  const root = rootDir || ROOT_DEFAULT;
  if (REF_CACHE.has(root)) return REF_CACHE.get(root);
  const g = readJson(path.join(root, 'server/data/reference/geometry_rules.json'));
  const env = g.envelope || {};
  const d = g.derived || {};
  const ref = {
    height: env.tower_height_mm,
    base: (env.base_mm || [])[0],
    top: (env.top_mm || [])[0],
    arm: d.arm_overhang_mm,
    levels: d.levels,
    bay: d.bay != null ? d.bay : 1,
    section: '2x2',
    screw: env.screw_max,
    source: 'geometry_rules.json',
  };
  REF_CACHE.set(root, ref);
  return ref;
}

/**
 * @param {object} fields 抽取/设计字段（tower_height_mm / base_width_mm / top_width_mm /
 *   arm_total_mm / arm_bottom_mm / hang_distance_mm / arm_overhang_mm / arm_height_mm /
 *   section_id / screw_count / levels）
 * @param {object} [opts] { rootDir, topology }
 * @returns {{query, plan, warnings, missing, sources, arm_semantics}}
 */
function structureFromFields(fields, opts) {
  opts = opts || {};
  const root = opts.rootDir || ROOT_DEFAULT;
  const ref = referenceDefaults(root);
  const { planTower } = require('./towerGen.js');
  const f = fields || {};
  const warnings = [];
  const missing = [];
  const sources = {};

  const take = (key, fallback, label) => {
    const v = num(f[key]);
    if (v != null) {
      sources[key] = { value: v, source: 'extracted', ref: 'fields.' + key };
      return v;
    }
    missing.push(key);
    warnings.push(`${label || key} 未取到值，按参考基准 ${fallback} 生成（REFERENCE_DEFAULT）`);
    sources[key] = { value: fallback, source: 'default', ref: ref.source };
    return fallback;
  };

  const H = take('tower_height_mm', ref.height, '塔身高度');
  const B = take('base_width_mm', ref.base, '底面边长');
  const T = take('top_width_mm', ref.top, '顶面边长');
  const armBottom = num(f.arm_bottom_mm);
  const hangDistance = num(f.hang_distance_mm);
  const armTotal = num(f.arm_total_mm);
  const armDeclared = num(f.arm_overhang_mm);

  /* ---- 悬挑：统一到 towerGen 顶面边缘口径 ---- */
  let arm = null;
  let armSemantics = null;
  if (hangDistance != null && T != null) {
    arm = round((hangDistance - T) / 2);
    armSemantics = 'derived: (hang_distance − top)/2';
  } else if (armTotal != null && T != null) {
    arm = round((armTotal - T) / 2);
    armSemantics = 'derived: (arm_total − top)/2';
  } else if (armDeclared != null) {
    arm = round(armDeclared);
    armSemantics = 'assumed: arm_overhang treated as top-edge';
    warnings.push('未取到 hang_distance_mm / arm_total_mm，arm_overhang_mm 语义未声明；按 towerGen 顶面边缘口径直接采用，须人工核对');
  } else {
    arm = ref.arm;
    armSemantics = 'reference: geometry_rules.derived.arm_overhang_mm';
    missing.push('arm_overhang_mm');
    warnings.push(`横担悬挑未取到值，按参考基准 ${ref.arm} 生成（REFERENCE_DEFAULT）`);
  }
  sources.arm_overhang_mm = {
    value: arm,
    source: armSemantics.indexOf('assumed') === 0 ? 'extracted_unverified' : (armSemantics.indexOf('reference') === 0 ? 'default' : 'derived'),
    ref: armSemantics,
  };

  /* ---- 层数：横担固定在倒数第二层，n = H/(H−armZ)；否则用参考层数 ---- */
  const levelsDeclared = num(f.levels);
  let levels = ref.levels;
  let levelsSource = 'default';
  if (levelsDeclared != null) {
    levels = Math.round(levelsDeclared);
    levelsSource = 'extracted';
  } else if (armBottom != null && H > 0 && armBottom > 0 && armBottom < H) {
    levels = Math.round(H / (H - armBottom));
    levelsSource = 'derived';
  }
  sources.levels = { value: levels, source: levelsSource, ref: levelsSource === 'derived' ? 'tower_height/(tower_height−arm_bottom)' : ref.source };

  /* ---- 截面 / 螺钉 ---- */
  const section = f.section_id != null && String(f.section_id).trim() !== '' ? String(f.section_id) : ref.section;
  if (f.section_id == null || String(f.section_id).trim() === '') {
    missing.push('section_id');
    warnings.push(`杆件截面未取到值，按参考基准 ${ref.section} 生成（REFERENCE_DEFAULT）`);
    sources.section_id = { value: section, source: 'default', ref: ref.source };
  } else {
    sources.section_id = { value: section, source: 'extracted', ref: 'fields.section_id' };
  }
  const screw = num(f.screw_count) != null ? Math.round(num(f.screw_count)) : ref.screw;
  if (num(f.screw_count) == null) {
    missing.push('screw_count');
    warnings.push(`柱脚螺钉数未取到值，按参考基准 ${ref.screw} 生成（REFERENCE_DEFAULT）`);
    sources.screw_count = { value: screw, source: 'default', ref: ref.source };
  } else {
    sources.screw_count = { value: screw, source: 'extracted', ref: 'fields.screw_count' };
  }

  const topology = TOPOLOGIES.includes(opts.topology) ? opts.topology : 'v3';
  const query = { height: H, base: B, top: T, arm, layers: levels, bay: ref.bay, section, screw, topology };
  const plan = planTower(query);
  for (const note of plan.adjusted || []) warnings.push('生成器参数修正：' + note);

  /* 横担实际标高与输入值的偏差：不静默 */
  if (armBottom != null && H > 0) {
    const actualZ = round(H * (levels - 1) / levels);
    if (Math.abs(actualZ - armBottom) > 1) {
      warnings.push(`横担标高中输入 ${armBottom} mm，生成器按 ${levels} 层落在 ${actualZ} mm（层数由塔高/横担标高反推，偏差 >1mm 须核对）`);
    }
    sources.arm_bottom_mm = { value: armBottom, source: 'extracted', ref: 'fields.arm_bottom_mm' };
  }

  return {
    query,
    plan,
    warnings,
    missing,
    sources,
    arm_semantics: armSemantics,
    counts: plan.counts,
  };
}

/**
 * 旧 preset 通道换算：towerGen 顶面边缘悬挑 → preset 的「塔身表面」悬挑。
 * 仅用于历史模板对照，不用于新链路。
 * @param {{armTop:number, topWidth:number, baseWidth:number, taper:number, armZ:number}} v
 */
function presetOverhangFromTopEdge(v) {
  const topHalf = Number(v.topWidth) / 2;
  const bodyHalf = Number(v.baseWidth) / 2 - Number(v.taper) * Number(v.armZ);
  return +(Number(v.armTop) - bodyHalf + topHalf).toFixed(3);
}

module.exports = { structureFromFields, referenceDefaults, presetOverhangFromTopEdge };
