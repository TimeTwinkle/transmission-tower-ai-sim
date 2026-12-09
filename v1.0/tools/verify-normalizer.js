/* tools/verify-normalizer.js
 * 用真实脏 key 回归验证 NODE 规范化层，产出可核对的报告。
 * 输入：server/data/param/field_registry_v1.json
 * 输出：server/data/param/normalize_report_v1.json
 * 用法：node tools/verify-normalizer.js
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { runRegistry } = require('../server/param/normalize');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'server', 'data', 'param', 'field_registry_v1.json');
const OUT = path.join(ROOT, 'server', 'data', 'param', 'normalize_report_v1.json');

const registry = JSON.parse(fs.readFileSync(SRC, 'utf-8'));
const report = runRegistry(registry);

fs.writeFileSync(OUT, JSON.stringify(report, null, 2), 'utf-8');

const t = report.totals;
console.log('[normalize] 字段库:', report.library.total, '项 · 必需', report.library.required,
  '· 核心', report.library.by_class.core);
console.log('[normalize] 输入', t.rows, '条 → active', t.active, '/ candidate', t.candidate,
  '/ pending', t.pending, '/ rejected', t.rejected);
console.log('[normalize] 覆盖率', (t.coverage * 100).toFixed(1) + '%', '· 高置信率', (t.active_coverage * 100).toFixed(1) + '%');

console.log('\n--- 已裁定 ---');
for (const r of report.rows) {
  if (r.status !== 'active' && r.status !== 'candidate') continue;
  const v = r.value == null ? '-' : r.value + ' ' + (r.unit_out || '');
  console.log(`  [${r.status.padEnd(9)}] ${r.score}  ${r.key.replace(/\n/g, ' ')}  →  ${r.field_id} (${r.field_name}) ${v}${r.flags.length ? ' ⚑' + r.flags.join(',') : ''}`);
}

console.log('\n--- 未收 ---');
for (const p of report.pending) {
  const s = p.suggest && p.suggest.length ? ' 近邻: ' + p.suggest.map((x) => x.field_id).join(' / ') : '';
  console.log(`  [${p.status}/${p.reason}] ${p.key.replace(/\n/g, ' ')}${s}`);
}

if (report.conflicts.length) {
  console.log('\n--- 冲突（同字段多值）---');
  for (const c of report.conflicts) console.log('  ', c.field_id, c.values.map((v) => v.value + v.unit).join(' vs '));
}
if (report.composites.length) {
  console.log('\n--- 复合尺寸对 ---');
  for (const c of report.composites) console.log('  ', c.a.replace(/\n/g, ' '), '+', c.b.replace(/\n/g, ' '));
}

console.log('\n[normalize] 已写入', path.relative(ROOT, OUT));
