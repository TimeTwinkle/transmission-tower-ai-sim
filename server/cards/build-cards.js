/* build-cards.js — 约束卡片装配层（L-C 之后、L-D 之前）
 *
 * 输入：实例 facts（presence 可带 value）+ 元定义 constraint-schema + 装配矩阵 field-assembly-matrix
 * 输出：按 show_when 装配的卡片列表
 *   facts 型：实例有这个字段才显示；没有则留库不显示
 *   design 型：始终显示
 * 推荐值按 recommend 顺序取第一个可用档位，并在卡上标注档位：
 *   DECLARED   实例/赛题明文给定
 *   STANDARD   规范/材料参考库给定（materials.json）
 *   DERIVED    由已声明字段按确定性公式反推
 *   ASSUMPTION 建模假定（l3-defaults.json 的示例值）
 *
 * 铁律（对应 constraint-schema.validation）：
 *   V-1 元定义不含值 —— 本文件不往 schema 写值。
 *   V-2 值必须来自实例或参考库，不由 schema 提供默认值。
 *   V-3 值越界标 OUT_OF_RANGE，但不静默改值。
 *   V-5 每个值带 value_source + value_ref。
 *   V-6/V-7 装配与档位见上。
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT_DEFAULT = path.join(__dirname, '..', '..');
const structureTypes = require('../core/structure-types.js');

/* 赛题键不再写死在代码：从装配矩阵 fields 的布尔列动态发现；标签从案例注册表清单取 */
function discoverContests(matrix) {
  const fields = (matrix && Array.isArray(matrix.fields)) ? matrix.fields : [];
  const keys = [];
  for (const f of fields) {
    for (const [k, v] of Object.entries(f || {})) {
      if (k === 'id' || k === 'sources' || k === 'label') continue;
      if (typeof v === 'boolean' && !keys.includes(k)) keys.push(k);
    }
  }
  return keys;
}
function contestLabels(rootDir) {
  const out = {};
  try {
    const cases = require('../core/case-registry.js').listCases(rootDir);
    for (const c of cases) {
      if (c.contest) out[c.contest] = c.contest_label || c.name || c.contest;
    }
  } catch (_) { /* 注册表不可用时回退键名 */ }
  return out;
}
const CONTESTS = discoverContests(readJson(path.join(ROOT_DEFAULT, 'server/data/reference/field-assembly-matrix.json')));
const CONTEST_LABEL = contestLabels(ROOT_DEFAULT);

/* 赛题/案例取值 → facts_meta.id 的别名（values.json 与 l3-defaults 用点号键） */
const KEY_ALIAS = {
  'geom.tower_height': 'tower_height_mm',
  'geom.base_width': 'base_width_mm',
  'geom.top_width': 'top_width_mm',
  'geom.cross_arm_length': 'arm_total_mm',
  'geom.cross_arm_elevation': 'arm_bottom_mm',
  'geom.cross_arm_height': 'arm_height_mm',
  'geom.hanging_point_spacing': 'hang_distance_mm',
  'geom.base_plate_size': 'base_plate_mm',
  'geom.layer_count': 'levels',
  'geom.cross_arm_span': 'arm_overhang_mm',
  base_mm: 'base_width_mm',
  top_mm: 'top_width_mm',
  arm_high_mm: 'arm_height_mm',
  hang_tol_mm: 'hang_tolerance_mm',
};

const L3_FACT_ALIAS = {
  'geom.tower_height': 'tower_height_mm',
  'geom.base_width': 'base_width_mm',
  'geom.top_width': 'top_width_mm',
  'geom.cross_arm_length': 'arm_total_mm',
  'geom.hanging_point_spacing': 'hang_distance_mm',
  'geom.base_plate_size': 'base_plate_mm',
  'load.weight_per_unit': 'symmetric_each_kg',
  'load.total_weight': 'level1_total_kg',
  'load.hold_time': 'hold_time_s',
  'mat.density': 'density_g_cm3',
  'mat.tensile_strength': 'tensile_MPa',
  'mat.compressive_strength': 'compressive_MPa',
  'mat.elastic_modulus': 'E_GPa',
  'conn.screw_diameter': 'screw_d_mm',
  'conn.screw_count': 'screw_max',
};

const L3_DESIGN_ALIAS = {
  levels: 'geom.layer_count',
  screw_count: 'conn.screw_count',
};

const MATERIAL_IDS = ['density_g_cm3', 'tensile_MPa', 'compressive_MPa', 'E_GPa'];
const DESIGN_ORDER_SOURCE = {
  taper_ratio: 'DERIVED',
  arm_overhang_mm: 'DERIVED',
  arm_height_mm: 'DERIVED',
  levels: 'DERIVED',
  screw_count: 'DERIVED',
  section_id: 'ASSUMPTION',
  kg_left: 'DERIVED',
  kg_right: 'DERIVED',
};

function readJson(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

const META_CACHE = new Map();
function resolveMeta(rootDir, override, structureType) {
  if (override) return override;
  const root = rootDir || ROOT_DEFAULT;
  const st = structureType || structureTypes.defaultId(root);
  const key = root + '|' + st;
  if (META_CACHE.has(key)) return META_CACHE.get(key);
  const meta = {
    structure_type: st,
    /* 约束 schema 按结构类型配置选取（structure-types.json#constraint_schema），不写死 tower */
    schema: structureTypes.constraintSchema(st, root),
    matrix: readJson(path.join(root, 'server/data/reference/field-assembly-matrix.json')),
    materials: structureTypes.materials(st, root),
    sections: structureTypes.sections(st, root),
    l3: readJson(path.join(root, 'server/data/reference/l3-defaults.json')),
  };
  META_CACHE.set(key, meta);
  return meta;
}

/* facts 统一成 { id: { present, value, sources } }，兼容纯值 / 对象两种写法 */
function normalizeFacts(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [id, v] of Object.entries(raw)) {
    if (v == null) continue;
    if (typeof v === 'object' && !Array.isArray(v)) {
      out[id] = {
        present: v.present !== false,
        value: v.value != null ? v.value : null,
        sources: Array.isArray(v.sources) ? v.sources : [],
      };
    } else {
      out[id] = { present: true, value: v, sources: [] };
    }
  }
  return out;
}

/* 案例取值文件 / 扁平值表 → { facts:{id:value}, design:{id:value} } */
function collectProvided(values, schema) {
  const res = { facts: {}, design: {} };
  if (!values || typeof values !== 'object') return res;
  const designIds = new Set((schema.design_meta && schema.design_meta.vars || []).map((v) => v.id));
  const factIds = new Set();
  for (const group of ['geometry', 'loads', 'material', 'connection']) {
    for (const f of schema.facts_meta[group] || []) factIds.add(f.id);
  }
  /* 同名冲突（arm_height_mm 同时是 facts 与 design 变量）落到两边，避免任一侧丢值 */
  const put = (key, value, preferDesign) => {
    if (value == null) return;
    const id = KEY_ALIAS[key] || key;
    const v = Array.isArray(value) ? value[0] : value;
    if (factIds.has(id)) res.facts[id] = v;
    if (designIds.has(id) && (preferDesign || !factIds.has(id))) res.design[id] = v;
  };

  const isCaseFile = values.envelope || values.design_values || Array.isArray(values.constraints);
  if (!isCaseFile) {
    for (const [k, v] of Object.entries(values)) put(k, v, false);
    return res;
  }
  for (const [k, v] of Object.entries(values.envelope || {})) put(k, v, false);
  for (const [k, v] of Object.entries(values.design_values || {})) {
    if (k.startsWith('_')) continue;
    put(k, v, true);
  }
  for (const c of values.constraints || []) {
    if (!c || !c.key || c.value == null) continue;
    put(c.key, c.value, false);
  }
  return res;
}

function l3Index(meta) {
  const idx = {};
  const defaults = (meta.l3 && meta.l3.defaults) || {};
  for (const [key, ent] of Object.entries(defaults)) {
    if (!ent || ent.value == null) continue;
    const id = L3_FACT_ALIAS[key];
    if (!id || idx[id]) continue;
    idx[id] = {
      value: ent.value,
      ref: `l3-defaults.json#${key}`,
      kind: ent.kind,
      standard_name: ent.standard_name,
      source_note: ent.source,
    };
  }
  return idx;
}

function inferContest(factIds, matrix) {
  if (!matrix || !Array.isArray(matrix.fields) || !factIds.length) return null;
  const set = new Set(factIds);
  let best = null;
  for (const contest of CONTESTS) {
    const ids = new Set(matrix.fields.filter((f) => f[contest]).map((f) => f.id));
    let inter = 0;
    for (const id of set) if (ids.has(id)) inter += 1;
    const union = new Set([...set, ...ids]).size;
    const jaccard = union ? inter / union : 0;
    if (!best || jaccard > best.jaccard) best = { contest, jaccard, missing: ids.size - inter, extra: set.size - inter };
  }
  return best && best.jaccard >= 0.6 ? best.contest : null;
}

function factValue(id, facts, provided, l3, matRef) {
  if (facts[id] && facts[id].value != null) {
    return { value: facts[id].value, value_source: 'DECLARED', value_ref: 'instance.facts.' + id, sources: facts[id].sources };
  }
  if (provided.facts[id] != null) {
    return { value: provided.facts[id], value_source: 'DECLARED', value_ref: 'values.' + id, sources: [] };
  }
  if (MATERIAL_IDS.includes(id) && matRef && matRef[id] != null) {
    return { value: matRef[id], value_source: 'STANDARD', value_ref: 'materials.json#reference.' + id, sources: [] };
  }
  if (l3[id]) {
    return {
      value: l3[id].value,
      value_source: l3[id].kind === 'standard_backing' ? 'STANDARD' : 'ASSUMPTION',
      value_ref: l3[id].ref,
      sources: [],
      standard_name: l3[id].standard_name,
      source_note: l3[id].source_note,
    };
  }
  return { value: null, value_source: 'UNRESOLVED', value_ref: null, sources: [] };
}

function makeGetter(facts, provided, l3, matRef) {
  const cache = {};
  return (id) => {
    if (!(id in cache)) cache[id] = factValue(id, facts, provided, l3, matRef);
    return cache[id].value;
  };
}

/* 由已声明字段反推设计变量（确定性公式，不猜） */
function deriveDesign(get) {
  const out = {};
  const H = get('tower_height_mm');
  const base = get('base_width_mm');
  const top = get('top_width_mm');
  const armTotal = get('arm_total_mm');
  const armBottom = get('arm_bottom_mm');
  const armHeight = get('arm_height_mm');
  const screwMax = get('screw_max');

  if (H && base != null && top != null) {
    out.taper_ratio = { value: +(((base - top) / 2 / H).toFixed(4)), value_source: 'DERIVED', value_ref: '(base_width−top_width)/2/tower_height' };
  }
  if (armTotal != null && top != null) {
    out.arm_overhang_mm = { value: +(((armTotal - top) / 2).toFixed(2)), value_source: 'DERIVED', value_ref: '(arm_total−top_width)/2' };
  }
  if (armHeight != null) {
    out.arm_height_mm = { value: armHeight, value_source: 'DECLARED', value_ref: 'facts.arm_height_mm' };
  }
  if (H && armBottom != null && armBottom > 0 && armBottom < H) {
    const n = Math.round(H / (H - armBottom));
    if (n >= 2) out.levels = { value: n, value_source: 'DERIVED', value_ref: 'tower_height/(tower_height−arm_bottom)' };
  }
  if (screwMax != null) {
    out.screw_count = { value: screwMax, value_source: 'DERIVED', value_ref: 'facts.screw_max' };
  }
  const each = get('symmetric_each_kg') != null ? get('symmetric_each_kg') : get('arm_end_each_kg');
  if (each != null) {
    out.kg_left = { value: each, value_source: 'DECLARED', value_ref: 'facts.symmetric_each_kg' };
    out.kg_right = { value: each, value_source: 'DECLARED', value_ref: 'facts.symmetric_each_kg' };
  } else {
    const l1 = get('level1_total_kg');
    if (l1 != null) {
      out.kg_left = { value: +(l1 / 2).toFixed(2), value_source: 'DERIVED', value_ref: 'level1_total_kg/2' };
      out.kg_right = { value: +(l1 / 2).toFixed(2), value_source: 'DERIVED', value_ref: 'level1_total_kg/2' };
    }
  }
  return out;
}

function inRange(field, value) {
  if (value == null || typeof value !== 'number' || !Array.isArray(field.range)) return null;
  return value >= field.range[0] && value <= field.range[1];
}

function baseCard(field, group) {
  return {
    card_id: `${group}:${field.id}`,
    id: field.id,
    group,
    label: field.label,
    unit: field.unit,
    type: field.type,
    control: field.control || 'input',
    step: field.step != null ? field.step : null,
    range: Array.isArray(field.range) ? field.range.slice() : null,
    show_when: field.show_when || (group === 'design' ? 'always' : 'facts'),
    show: true,
  };
}

function buildFactsCard(field, group, ctx) {
  const card = baseCard(field, 'facts');
  const r = factValue(field.id, ctx.facts, ctx.provided, ctx.l3, ctx.matRef);
  Object.assign(card, {
    value: r.value,
    value_source: r.value_source,
    value_ref: r.value_ref,
    in_range: inRange(field, r.value),
    sources: r.sources,
    standard_name: r.standard_name,
    source_note: r.source_note,
  });
  return card;
}

function buildDesignCard(field, ctx) {
  const card = baseCard(field, 'design');
  const derived = ctx.derived[field.id];
  let pick = derived || null;
  if (!pick && ctx.provided.design[field.id] != null) {
    pick = {
      value: ctx.provided.design[field.id],
      value_source: DESIGN_ORDER_SOURCE[field.id] || 'ASSUMPTION',
      value_ref: 'values.design_values.' + field.id,
    };
  }
  if (!pick && L3_DESIGN_ALIAS[field.id]) {
    const ent = ((ctx.meta.l3 && ctx.meta.l3.defaults) || {})[L3_DESIGN_ALIAS[field.id]];
    if (ent && ent.value != null) {
      pick = { value: ent.value, value_source: 'ASSUMPTION', value_ref: 'l3-defaults.json#' + L3_DESIGN_ALIAS[field.id], standard_name: ent.standard_name };
    }
  }
  if (!pick) pick = { value: null, value_source: 'UNRESOLVED', value_ref: null };
  Object.assign(card, {
    value: pick.value,
    value_source: pick.value_source,
    value_ref: pick.value_ref,
    in_range: inRange(field, pick.value),
    standard_name: pick.standard_name,
  });
  if (field.type === 'enum') {
    card.options = (ctx.meta.sections.sections || []).map((s) => s.id);
  }
  return card;
}

/**
 * 单字段推荐（供 /api/cards/build 之外的调用方复用）
 * @param {object} field constraint-schema 的 facts_meta/design_meta 条目
 * @param {object} instance { facts } 或 facts 原样
 * @param {object} [opts] { rootDir, values, meta }
 */
function recommendField(field, instance, opts) {
  opts = opts || {};
  const meta = resolveMeta(opts.rootDir, opts.meta, opts.structure_type);
  const facts = normalizeFacts(instance && instance.facts ? instance.facts : instance);
  const provided = collectProvided(opts.values, meta.schema);
  const l3 = l3Index(meta);
  const matRef = (meta.materials && meta.materials.reference) || {};
  const get = makeGetter(facts, provided, l3, matRef);
  const ctx = { facts, provided, l3, matRef, meta, derived: deriveDesign(get) };
  const group = field.show_when === 'always' ? 'design' : 'facts';
  return group === 'design' ? buildDesignCard(field, ctx) : buildFactsCard(field, 'facts', ctx);
}

/**
 * @param {object} input { facts } 或 { instance_id, facts }（instance_id 由调用方先加载成 facts）
 * @param {object} [opts] { rootDir, values, contest, meta }
 * @returns {{contest, contest_label, counts, cards, unresolved}}
 */
function buildCards(input, opts) {
  opts = opts || {};
  const root = opts.rootDir || ROOT_DEFAULT;
  const meta = resolveMeta(root, opts.meta, opts.structure_type);
  const schema = meta.schema;
  const facts = normalizeFacts(input && input.facts ? input.facts : input);
  const factIds = Object.keys(facts).filter((id) => facts[id].present !== false);
  const contest = opts.contest || inferContest(factIds, meta.matrix);
  const labels = Object.keys(CONTEST_LABEL).length ? CONTEST_LABEL : contestLabels(root);
  const provided = collectProvided(opts.values, schema);
  const l3 = l3Index(meta);
  const matRef = (meta.materials && meta.materials.reference) || {};
  const get = makeGetter(facts, provided, l3, matRef);
  const derived = deriveDesign(get);
  const ctx = { facts, provided, l3, matRef, meta, derived };

  const metaById = {};
  for (const group of ['geometry', 'loads', 'material', 'connection']) {
    for (const f of schema.facts_meta[group] || []) metaById[f.id] = { field: f, group };
  }

  let orderedIds;
  if (contest) {
    orderedIds = meta.matrix.fields.filter((f) => f[contest]).map((f) => f.id);
  } else {
    orderedIds = factIds;
  }
  /* V-6：实例没有的字段留库不显示 */
  orderedIds = orderedIds.filter((id) => metaById[id] && facts[id] && facts[id].present !== false);

  const cards = orderedIds.map((id) => buildFactsCard(metaById[id].field, metaById[id].group, ctx));
  for (const v of (schema.design_meta && schema.design_meta.vars) || []) cards.push(buildDesignCard(v, ctx));

  const factsCards = cards.filter((c) => c.group === 'facts');
  const designCards = cards.filter((c) => c.group === 'design');
  return {
    ok: true,
    contest,
    contest_label: contest ? (labels[contest] || contest) : null,
    structure_type: meta.structure_type,
    counts: {
      total: cards.length,
      facts_total: factsCards.length,
      facts_with_value: factsCards.filter((c) => c.value != null).length,
      facts_unresolved: factsCards.filter((c) => c.value == null).length,
      design_total: designCards.length,
      design_with_value: designCards.filter((c) => c.value != null).length,
      out_of_range: cards.filter((c) => c.in_range === false).length,
    },
    cards,
    unresolved: factsCards.filter((c) => c.value == null).map((c) => c.id),
  };
}

module.exports = {
  buildCards,
  recommendField,
  inferContest,
  normalizeFacts,
  collectProvided,
  CONTESTS,
  CONTEST_LABEL,
};
