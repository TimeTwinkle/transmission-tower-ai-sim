/* server/core/case-values.js
 * 案例取值读取器：reference/ 只放标准定义，案例取值一律从这里读。
 * 唯一数据源：server/data/cases/<case_id>/values.json（由 tools/build-reference.js 生成）。
 * 反推项在 values.json 里 op=null（关系未知），带 quote 溯源，不得当定值直接使用。
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const CASE_ID = 'hehai-2026-tower';
const FILE = path.join(__dirname, '..', 'data', 'cases', CASE_ID, 'values.json');

let cached = null;

function load() {
  if (!cached) cached = JSON.parse(fs.readFileSync(FILE, 'utf-8'));
  return cached;
}

module.exports = { CASE_ID, FILE, load };
