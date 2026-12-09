/* server/core/loadcases.js — 工况单一真源（数据驱动 · 不写死 3 段）
 * ---------------------------------------------------------------------
 * 背景（用户关切）：工况不能在代码里写死成竞赛的 level1/2/3 三段。
 *   全参量体系里，跑几段工况应随"数据源"和"上传文件声明"变化：
 *   · 默认 = reference/loadcases.json 的全部工况（当前 3 段 · 由 build-reference 从 schema 生成）
 *   · 上传文件声明 2 段 / N 段 → 按声明走（normalizeList 校验）
 *   · 自定义工况（custom_loads 给 kg_left/kg_right）→ 直接可解
 *
 * 单一真源优先级：
 *   1. server/data/reference/loadcases.json（运行时可改 · 无需重打包内核）
 *   2. 回退 schema.LOAD_CASES（预设数据 · 非逻辑硬编码 · 仅在 json 缺失时）
 *
 * 注意：本模块仅 Node 侧使用（index/review/constraint）。
 *       内核 engine.js 是构建产物，其内部默认值不动；调用方显式传 load_cases 即可覆盖。
 * 零副作用（只读文件 · 懒加载缓存）。
 * ===================================================================== */
'use strict';

const path = require('node:path');
const fs = require('node:fs');

let _cache = null;

/* 读数据源；文件缺失/损坏时回退 schema.LOAD_CASES（预设数据） */
function load() {
  if (_cache) return _cache;
  let cases = null;
  let meta = { source: 'unknown', version: null };
  try {
    const f = path.join(__dirname, '..', 'data', 'reference', 'loadcases.json');
    if (fs.existsSync(f)) {
      const j = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (j && j.cases && Object.keys(j.cases).length) {
        cases = j.cases;
        meta = { source: 'reference/loadcases.json', version: j.version || null };
      }
    }
  } catch (e) { /* 落回 schema 预设 */ }
  if (!cases) {
    const schema = require('./schema.js');
    cases = schema.LOAD_CASES;
    meta = { source: 'schema.LOAD_CASES(fallback)', version: null };
  }
  _cache = { cases, meta };
  return _cache;
}

/* 全部工况（浅拷贝 · 防调用方误改缓存） */
function getCases() { return Object.assign({}, load().cases); }

/* 全部工况 id（有序 · 按数据源定义顺序） */
function getCaseIds() { return Object.keys(load().cases); }

/* 单个工况定义（不存在返回 null） */
function getCase(id) {
  const c = load().cases;
  return c && c[id] ? c[id] : null;
}

/* 是否合法命名工况 */
function isValidCase(id) { return !!getCase(id); }

/* 数据源元信息（来源/版本 · 供证据链标注） */
function source() { return Object.assign({}, load().meta); }

/**
 * 解析一个工况：命名工况优先；否则 custom_loads（kg_left/kg_right 齐备）。
 * 与 schema.resolveLoadCase 行为一致，但真源改读 reference。
 */
function resolve(id, customLoads) {
  const named = getCase(id);
  if (named) return named;
  if (customLoads && typeof customLoads === 'object' &&
      Number.isFinite(customLoads.kg_left) && Number.isFinite(customLoads.kg_right)) {
    return { kg_left: customLoads.kg_left, kg_right: customLoads.kg_right,
             hold_s: customLoads.hold_s || 10, label: '自定义', custom: true };
  }
  return null;
}

/**
 * 归一工况列表（入参可覆盖默认）：
 *   input=null/undefined → 数据源全部工况
 *   input=string/array   → 逐个校验，非法项剔除并记录（不静默跑错工况）
 * @returns {{ok, cases:string[], rejected:Array<{case,reason}>, error?}}
 */
function normalizeList(input) {
  if (input == null) return { ok: true, cases: getCaseIds(), rejected: [] };
  const arr = Array.isArray(input) ? input : [input];
  const cases = [];
  const rejected = [];
  arr.forEach(id => {
    const s = String(id);
    if (isValidCase(s)) { if (!cases.includes(s)) cases.push(s); }
    else rejected.push({ case: s, reason: '不在工况数据源（reference/loadcases.json）' });
  });
  if (!cases.length) return { ok: false, cases: [], rejected, error: '无合法工况' };
  return { ok: true, cases, rejected };
}

/* 测试用：清缓存（改了 reference 文件后重读） */
function _resetCache() { _cache = null; }

module.exports = {
  load, getCases, getCaseIds, getCase, isValidCase, source,
  resolve, normalizeList, _resetCache,
};
