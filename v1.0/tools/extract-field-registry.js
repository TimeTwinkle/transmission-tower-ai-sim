/* tools/extract-field-registry.js
 * 从真实的 LLM 解读样本中归纳「字段库 v1」种子，而不是人工凭空列项。
 * 输入：server/data/evidence/llm_requirement_sample.json（/api/agent/analyze 原始返回）
 * 输出：server/data/param/field_registry_v1.json + 控制台摘要
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'server', 'data', 'evidence', 'llm_requirement_sample.json');
const OUT = path.join(ROOT, 'server', 'data', 'param', 'field_registry_v1.json');

const raw = JSON.parse(fs.readFileSync(SRC, 'utf-8'));
const dimsSeen = [];
(function walk(node, depth) {
  if (!node || typeof node !== 'object' || depth > 8) return;
  if (node.dims && typeof node.dims === 'object' && !Array.isArray(node.dims)) dimsSeen.push(node.dims);
  for (const k of Object.keys(node)) walk(node[k], depth + 1);
})(raw, 0);

const REG = {};
let totalItems = 0;
for (const dims of dimsSeen) {
  for (const dim of Object.keys(dims)) {
    const arr = Array.isArray(dims[dim]) ? dims[dim] : (dims[dim] && Array.isArray(dims[dim].items) ? dims[dim].items : []);
    if (!REG[dim]) REG[dim] = new Map();
    for (const it of arr) {
      if (!it || typeof it !== 'object') continue;
      const key = String(it.key || it.name || '').trim();
      if (!key) continue;
      const unit = String(it.unit || '').trim();
      const bucket = REG[dim];
      const id = key + '|' + unit;
      if (!bucket.has(id)) bucket.set(id, { key, unit, dim, count: 0, samples: [] });
      const rec = bucket.get(id);
      rec.count += 1;
      if (it.value != null && rec.samples.length < 3) rec.samples.push(String(it.value));
      totalItems += 1;
    }
  }
}

const out = {
  schema: 'field_registry',
  version: '1.0-seed',
  generated_at: new Date().toISOString(),
  source_file: 'server/data/evidence/llm_requirement_sample.json',
  note: '本文件由真实 LLM 解读结果归纳，不是人工臆造；扩展时按 pack 追加，不改结构。',
  dims: {},
  totals: {},
};
let unique = 0;
for (const dim of Object.keys(REG)) {
  const rows = [...REG[dim].values()].sort((a, b) => b.count - a.count);
  out.dims[dim] = rows;
  unique += rows.length;
}
out.totals = { occurrences: totalItems, unique_fields: unique, dims: Object.keys(REG).length };

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(out, null, 2), 'utf-8');

console.log('[field-registry] 样本 dims 块:', dimsSeen.length);
console.log('[field-registry] 出现次数合计:', totalItems, '· 唯一字段:', unique, '· 维度:', Object.keys(REG).length);
for (const dim of Object.keys(out.dims)) {
  console.log('  -', dim, ':', out.dims[dim].map((x) => x.key + (x.unit ? '(' + x.unit + ')' : '')).join(' / '));
}
console.log('[field-registry] 已写入', path.relative(ROOT, OUT));
