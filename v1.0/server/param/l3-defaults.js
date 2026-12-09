/* server/param/l3-defaults.js
 * L3 标准名小库 · 加载 + sha256 锁（攻守两手·来源防守 #87④）
 * ---------------------------------------------------------------------
 * 定位：35 字段三层分组的 L3 档真源。同一份本地固定文件（无 LLM），
 *   读入即算 sha256，把指纹落进每次响应，前端可"来源防守"（哈希值可追溯）。
 *   value_kind=l3_example 的 value 为示例/建模假定（非判据）；
 *   kind=standard_backing 的 value 可为 null，只给标准名+出处（背书，需 L1 声明）。
 * 铁律：判规数值仍随 L1 走（#88/#91），本库只作字段覆盖兜底与背书，不作判据。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('node:crypto');

const FILE = path.join(__dirname, '..', 'data', 'reference', 'l3-defaults.json');

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

let cached = null;

/**
 * 读入 L3 小库并算文件指纹。
 * @returns {{defaults:Object,string:*, version:string, name:string, sha256:string, bytes:number}}
 */
function load() {
  if (cached) return cached;
  const buf = fs.readFileSync(FILE);
  const doc = JSON.parse(buf.toString('utf8'));
  cached = {
    defaults: doc.defaults || {},
    version: doc.version || 'l3-1.0',
    name: doc.name || '',
    note: doc.note || '',
    sha256: sha256(buf),
    bytes: buf.length,
  };
  return cached;
}

/** 取单字段 L3 条目（可能 value=null）。无则返回 null（该字段 L3 缺 → 走 L4）。 */
function get(fieldId) {
  const d = load().defaults;
  const e = d[fieldId];
  return e ? { field_id: fieldId, value: e.value == null ? null : e.value, unit: e.unit || '', kind: e.kind || 'standard_backing', standard_name: e.standard_name || '', source: e.source || '' } : null;
}

/** L3 是否对该字段有可展示内容（有值或有背书标准名即算"有标"）。 */
function has(fieldId) {
  return !!get(fieldId);
}

module.exports = { load, get, has, FILE, sha256 };
