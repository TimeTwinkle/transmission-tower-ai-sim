/* check-instance-store.cjs — 约束实例仓库回归
 * 断言：编号格式、两次生成不同、目录与两文件存在、sha256 一致、provenance 指向元定义。
 * 运行：node tools/check-instance-store.cjs
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { createInstance, sha256 } = require('../server/intake/instance-store.js');

const ROOT = path.join(__dirname, '..');
let pass = 0;
let fail = 0;
function check(name, cond, detail) {
  if (cond) { pass += 1; console.log('PASS', name); }
  else { fail += 1; console.log('FAIL', name, detail == null ? '' : detail); }
}

(async () => {
  const buf = fs.readFileSync(path.join(ROOT, 'server/data/cases/_external-contests/zhongnan-5th.pdf'));
  const readResult = { method: 'text', quality: { total: 2599, usable: true }, evidence: [{ method: 'text', chars: 2599 }] };
  const classification = { is_constraint_doc: true, score: 0.3, hits: ['输电塔'], missing: [], threshold: 0.25 };

  const a = createInstance({ rootDir: ROOT, filename: 'zhongnan-5th.pdf', buffer: buf, readResult, classification });
  await new Promise((r) => setTimeout(r, 1100));
  const b = createInstance({ rootDir: ROOT, filename: 'zhongnan-5th.pdf', buffer: buf, readResult, classification });

  check('实例编号格式 INS-yyyymmdd-HHMMSS-hash8', /^INS-\d{8}-\d{6}-[0-9a-f]{8}$/.test(a.instance_id), a.instance_id);
  check('两次生成编号不同', a.instance_id !== b.instance_id, a.instance_id + ' vs ' + b.instance_id);
  check('实例目录存在', fs.existsSync(a.dir), a.dir);
  check('source.json 存在', fs.existsSync(a.source_path));
  check('constraints.json 存在', fs.existsSync(a.constraints_path));

  const src = JSON.parse(fs.readFileSync(a.source_path, 'utf8'));
  check('sha256 与源文件一致', src.sha256 === sha256(buf));
  check('记录原文件名（非写死）', src.original_filename === 'zhongnan-5th.pdf', src.original_filename);

  const cons = JSON.parse(fs.readFileSync(a.constraints_path, 'utf8'));
  check('实例指向元定义 schema', String(cons.provenance.meta_schema).includes('constraint-schema.json'));
  check('实例含分类结果', !!(cons.classification && cons.classification.is_constraint_doc === true));

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('FATAL', e.message); process.exit(1); });
