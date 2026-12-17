/* case-registry.js — 案例注册表（扫描 server/data/cases/* 自动发现）
 * ---------------------------------------------------------------------
 * 约定：每个案例一个目录 server/data/cases/<id>/，至少含 case.json 清单；
 *   清单 files 指向 values.json / load_cases.json / derived_params.json / 原文（docx|pdf|txt）。
 * 新增案例 = 加一个目录 + case.json，不改任何编译期常量 / 前端文案。
 * 兼容旧目录（无 case.json 但有 values.json）：按目录名推断 id，structure_type 默认取配置默认值。
 * ===================================================================== */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { extractDocxText } = require('../intake/office.js');
const structureTypes = require('./structure-types.js');

const ROOT_DEFAULT = path.join(__dirname, '..', '..');

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return fallback; }
}

function casesBase(root) {
  return path.join(root, 'server', 'data', 'cases');
}

function listCaseDirs(root) {
  const base = casesBase(root);
  if (!fs.existsSync(base)) return [];
  return fs.readdirSync(base, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('_') && !d.name.startsWith('.'))
    .map((d) => d.name)
    .filter((id) => fs.existsSync(path.join(base, id, 'case.json')) || fs.existsSync(path.join(base, id, 'values.json')))
    .sort();
}

function readManifest(root, id) {
  const dir = path.join(casesBase(root), id);
  const m = readJson(path.join(dir, 'case.json'), null);
  if (m && m.id) return { dir, manifest: m };
  /* 旧目录兼容：无 case.json 时按约定推导 */
  return {
    dir,
    manifest: {
      schema: 'case_manifest', version: '0',
      id,
      name: id,
      contest: null,
      contest_label: null,
      year: null,
      structure_type: structureTypes.defaultId(root),
      description: '',
      files: { values: 'values.json', load_cases: 'load_cases.json', derived_params: 'derived_params.json', source_text: 'original.docx', source_pdf: 'original.pdf' },
      tags: [],
      legacy: true,
    },
  };
}

const cache = new Map();

function loadCase(id, rootDir) {
  const root = rootDir || ROOT_DEFAULT;
  const key = root + '|' + id;
  if (cache.has(key)) return cache.get(key);
  const { dir, manifest } = readManifest(root, id);
  const files = manifest.files || {};
  const values = readJson(path.join(dir, files.values || 'values.json'), {});
  const loadFile = readJson(path.join(dir, files.load_cases || 'load_cases.json'), {});
  const derived = readJson(path.join(dir, files.derived_params || 'derived_params.json'), {});
  const matRef = readJson(path.join(root, 'server', 'data', 'reference', 'materials.json'), {});
  const env = values.envelope || {};
  const cons = {};
  for (const c of (values.constraints || [])) if (c && c.key) cons[c.key] = c;
  const dv = values.design_values || {};

  const geom = {
    tower_height_mm: env.tower_height_mm,
    base_width_mm: Array.isArray(env.base_mm) ? env.base_mm[0] : undefined,
    top_width_mm: Array.isArray(env.top_mm) ? env.top_mm[0] : undefined,
    arm_total_mm: env.arm_total_mm,
    arm_bottom_mm: env.arm_bottom_mm,
    arm_height_mm: env.arm_high_mm,
    hang_distance_mm: env.hang_distance_mm,
    base_plate_mm: env.base_plate_mm,
    screw_d_mm: env.screw_d_mm,
    screw_max: env.screw_max,
  };
  const mat = matRef.reference || {};
  const material = {
    E_GPa: cons['mat.elastic_modulus'] ? cons['mat.elastic_modulus'].value : mat.E_GPa,
    density_g_cm3: cons['mat.density'] ? cons['mat.density'].value : mat.density_g_cm3,
    tensile_MPa: cons['mat.tensile_strength'] ? cons['mat.tensile_strength'].value : mat.tensile_MPa,
    compressive_MPa: cons['mat.compressive_strength'] ? cons['mat.compressive_strength'].value : mat.compressive_MPa,
    poisson_ratio: (matRef.derived_allowables && matRef.derived_allowables.poisson_ratio) || 0.3,
    value_kind: mat.value_kind || 'reference',
    note: mat.note || '',
  };
  const design_values = {
    taper_ratio: dv.taper_ratio,
    arm_overhang_mm: dv.arm_overhang_mm,
    arm_height_mm: dv.arm_height_mm,
    section_id: dv.section_id,
    screw_count: dv.screw_count,
    levels: dv.levels != null ? dv.levels : (cons['geom.layer_count'] ? cons['geom.layer_count'].value : undefined),
  };
  const load_cases = Array.isArray(loadFile.load_cases) ? loadFile.load_cases : [];
  const facts = {
    tower_height_mm: geom.tower_height_mm,
    base_width_mm: geom.base_width_mm,
    top_width_mm: geom.top_width_mm,
    arm_total_mm: geom.arm_total_mm,
    arm_bottom_mm: geom.arm_bottom_mm,
    arm_height_mm: geom.arm_height_mm,
    hang_distance_mm: geom.hang_distance_mm,
    levels: design_values.levels,
    arm_overhang_mm: design_values.arm_overhang_mm,
    section_id: design_values.section_id,
    screw_count: design_values.screw_count,
    E_GPa: material.E_GPa,
    density_g_cm3: material.density_g_cm3,
    tensile_MPa: material.tensile_MPa,
    compressive_MPa: material.compressive_MPa,
  };
  const st = structureTypes.get(manifest.structure_type, root);
  const sourceFiles = Object.keys(files).map((k) => 'server/data/cases/' + id + '/' + files[k]);
  const caseObj = {
    id,
    name: manifest.name || id,
    desc: manifest.description || manifest.name || id,
    contest: manifest.contest || null,
    contest_label: manifest.contest_label || manifest.contest || null,
    year: manifest.year != null ? manifest.year : null,
    structure_type: manifest.structure_type || (st && st.id) || structureTypes.defaultId(root),
    structure_type_label: st ? (st.short_label || st.label) : null,
    structure_type_supported: !!(st && st.status === 'supported'),
    tags: Array.isArray(manifest.tags) ? manifest.tags : [],
    source_dir: 'server/data/cases/' + id + '/',
    source_files: sourceFiles,
    files,
    geom,
    material,
    design_values,
    load_cases,
    criteria_config: values.criteria_config || null,
    verification: values.verification || null,
    constraints: values.constraints || [],
    facts,
    note: values.note || '',
    provenance: {
      case_id: id,
      source_dir: 'server/data/cases/' + id,
      derived_params_count: Array.isArray(derived.params) ? derived.params.length : 0,
      derived_generated_at: derived.generated_at || null,
    },
  };
  cache.set(key, caseObj);
  return caseObj;
}

function listCases(rootDir) {
  const root = rootDir || ROOT_DEFAULT;
  return listCaseDirs(root).map((id) => loadCase(id, root));
}

function getCase(id, rootDir) {
  const root = rootDir || ROOT_DEFAULT;
  if (!id) return listCases(root)[0] || null;
  if (!fs.existsSync(path.join(casesBase(root), id))) return null;
  return loadCase(id, root);
}

const textCache = new Map();
function getCaseText(id, rootDir) {
  const root = rootDir || ROOT_DEFAULT;
  const c = getCase(id, root);
  if (!c) return null;
  const key = root + '|' + c.id;
  if (textCache.has(key)) return textCache.get(key);
  const dir = path.join(casesBase(root), c.id);
  const files = c.files || {};
  const candidates = [files.source_text, files.source_txt, files.source_pdf, 'original.docx', 'original.txt', 'original.pdf'].filter(Boolean);
  let value = null;
  for (const name of candidates) {
    const p = path.join(dir, name);
    if (!fs.existsSync(p)) continue;
    try {
      if (name.toLowerCase().endsWith('.docx')) {
        const r = extractDocxText(fs.readFileSync(p), name);
        value = { text: r.text || '', notes: r.notes || '', format: 'docx', file: name };
      } else if (name.toLowerCase().endsWith('.txt') || name.toLowerCase().endsWith('.md')) {
        value = { text: fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''), notes: '', format: 'txt', file: name };
      } else if (name.toLowerCase().endsWith('.pdf')) {
        const { extractPdfText } = require('../intake/pdf.js');
        const r = extractPdfText(fs.readFileSync(p), name);
        value = { text: r.text || '', notes: r.notes || '', format: 'pdf', file: name };
      }
    } catch (e) {
      value = { text: '', notes: '原文抽取失败：' + e.message, format: name.split('.').pop(), file: name };
    }
    if (value) break;
  }
  textCache.set(key, value);
  return value;
}

module.exports = { listCases, getCase, getCaseText, listCaseDirs, loadCase };
