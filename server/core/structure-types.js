/* structure-types.js — 结构类型配置读取器（tower / bridge / building …）
 * ---------------------------------------------------------------------
 * 唯一配置源：server/data/reference/structure-types.json
 * 几何生成器 / 约束 schema / 判据集合 / 单位 / 截面与材料参考 全部按 type 选取，
 * 不在代码或前端写死 tower。新增结构类型 = 加一条配置（+ 必要时补生成器模块）。
 * status=config_only 的类型明确返回 supported:false 与 missing 清单，不静默降级。
 * ===================================================================== */
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const ROOT_DEFAULT = path.join(__dirname, '..', '..');
const REL = 'server/data/reference/structure-types.json';

function readJson(file, dflt) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return dflt; }
}

const cache = new Map();
function load(rootDir) {
  const root = rootDir || ROOT_DEFAULT;
  if (cache.has(root)) return cache.get(root);
  const doc = readJson(path.join(root, REL), { types: [], default_type: 'tower' });
  const types = Array.isArray(doc.types) ? doc.types : [];
  const byId = new Map(types.map((t) => [t.id, t]));
  const defaultId = byId.has(doc.default_type) ? doc.default_type : (types[0] ? types[0].id : null);
  const out = { doc, types, byId, defaultId };
  cache.set(root, out);
  return out;
}

function list(rootDir) {
  return load(rootDir).types.slice();
}

function defaultId(rootDir) {
  return load(rootDir).defaultId;
}

function get(id, rootDir) {
  const l = load(rootDir);
  return l.byId.get(id || l.defaultId) || null;
}

function summary(t) {
  if (!t) return null;
  return {
    id: t.id,
    label: t.label,
    short_label: t.short_label || t.label,
    status: t.status || 'config_only',
    supported: t.status === 'supported',
    description: t.description || '',
    geometry: t.geometry || null,
    criteria_ids: Array.isArray(t.criteria_ids) ? t.criteria_ids.slice() : [],
    units: t.units || null,
    missing: Array.isArray(t.missing) ? t.missing.slice() : [],
  };
}

/* 结构类型 → 约束 schema（从配置取路径；缺配置回落 tower 默认） */
function constraintSchema(typeId, rootDir) {
  const root = rootDir || ROOT_DEFAULT;
  const t = get(typeId, root) || get(null, root);
  const rel = (t && t.constraint_schema) || 'reference/constraint-schema.json';
  return readJson(path.join(root, 'server', 'data', rel), {});
}

/* 结构类型 → 判据集合（按 criteria_ids 过滤 criteria.json；config_only 为空数组） */
function criteriaDefs(typeId, rootDir) {
  const root = rootDir || ROOT_DEFAULT;
  const t = get(typeId, root) || get(null, root);
  const rel = (t && t.criteria_set) || 'reference/criteria.json#criteria';
  const [fileRel] = String(rel).split('#');
  const doc = readJson(path.join(root, 'server', 'data', fileRel), {});
  const all = Array.isArray(doc.criteria) ? doc.criteria : [];
  const ids = Array.isArray(t && t.criteria_ids) ? t.criteria_ids : [];
  if (!ids.length) return [];
  const byId = new Map(all.map((c) => [c.id, c]));
  return ids.map((id) => byId.get(id)).filter(Boolean);
}

function sections(typeId, rootDir) {
  const root = rootDir || ROOT_DEFAULT;
  const t = get(typeId, root) || get(null, root);
  const rel = (t && t.sections_ref) || 'reference/sections.json';
  return readJson(path.join(root, 'server', 'data', rel), { sections: [] });
}

function materials(typeId, rootDir) {
  const root = rootDir || ROOT_DEFAULT;
  const t = get(typeId, root) || get(null, root);
  const rel = (t && t.materials_ref) || 'reference/materials.json';
  return readJson(path.join(root, 'server', 'data', rel), {});
}

function units(typeId, rootDir) {
  const root = rootDir || ROOT_DEFAULT;
  const t = get(typeId, root) || get(null, root);
  return (t && t.units) || { length: 'mm', mass: 'kg', force: 'N', stress: 'MPa', modulus: 'GPa', density: 'g/cm³', time: 's', angle: '°' };
}

function assertSupported(typeId, rootDir) {
  const t = get(typeId, rootDir);
  if (!t) return { ok: false, error: '未知结构类型：' + String(typeId), missing: [] };
  if (t.status !== 'supported') {
    return {
      ok: false,
      error: `结构类型「${t.label || t.id}」仅配置骨架（status=${t.status || 'config_only'}），几何生成与判据尚未接入`,
      missing: Array.isArray(t.missing) ? t.missing.slice() : [],
    };
  }
  return { ok: true, type: t };
}

/* /api/meta 用：结构类型摘要 + 单位 + 判据清单（供前端数据驱动，不写死） */
function meta(rootDir) {
  const root = rootDir || ROOT_DEFAULT;
  const l = load(root);
  const def = get(null, root);
  const critDoc = readJson(path.join(root, 'server', 'data', 'reference', 'criteria.json'), {});
  const allCrit = Array.isArray(critDoc.criteria) ? critDoc.criteria : [];
  const secDoc = sections(null, root);
  const secs = Array.isArray(secDoc.sections) ? secDoc.sections : [];
  return {
    default_type: l.defaultId,
    structure_types: l.types.map(summary),
    units: units(null, root),
    criteria: allCrit.map((c) => ({ id: c.id, name: c.name, unit: c.unit || '' })),
    default_criteria_ids: Array.isArray(def && def.criteria_ids) ? def.criteria_ids.slice() : [],
    sections: secs.map((s) => ({ id: s.id, label: s.label || s.id })),
  };
}

module.exports = {
  REL, load, list, get, defaultId, summary, constraintSchema, criteriaDefs,
  sections, materials, units, assertSupported, meta,
};
