/* check-constraint-schema.cjs — 约束 schema 自洽性回归（v2：元定义 / 实例分离）
 * 断言：元定义不含具体值；35 字段、6 判据、gate 与 instance 契约完整。
 * 运行：node tools/check-constraint-schema.cjs
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const S = JSON.parse(fs.readFileSync(path.join(ROOT, 'server/data/reference/constraint-schema.json'), 'utf8'));
let pass = 0;
let fail = 0;
function check(name, cond, detail) {
  if (cond) { pass += 1; console.log('PASS', name); }
  else { fail += 1; console.log('FAIL', name, detail == null ? '' : detail); }
}

check('kind=META', S.kind === 'META', S.kind);
check('声明了字段集样本覆盖', !!(S.coverage && Array.isArray(S.coverage.sampled_files) && S.coverage.sampled_files.length >= 4), S.coverage && S.coverage.sampled_files && S.coverage.sampled_files.length);
check('声明了字段集增长规则', typeof S.coverage.growth_rule === 'string' && S.coverage.growth_rule.length > 10);
check('声明了生成顺序', typeof S.generate_order === 'string' && S.generate_order.length > 10);

const dims = ['geometry', 'loads', 'material', 'connection'];
const all = [];
for (const d of dims) for (const f of S.facts_meta[d] || []) all.push(f);

check('facts_meta 总数为 47（河海 35 + 三赛题新增 12）', all.length === 47, '实际 ' + all.length);
check('并集字段数与 facts_meta 一致', S.coverage.current_union_fields === all.length, S.coverage.current_union_fields + ' vs ' + all.length);
check('facts_meta id 唯一', new Set(all.map((f) => f.id)).size === all.length);
const incomplete = all.filter((f) => !(f.id && f.label && f.unit && f.type && f.range && f.source_rule));
check('facts_meta 字段完整', incomplete.length === 0, incomplete.map((f) => f.id).join(','));

/* V-1：元定义不得含具体值 */
const hasValue = all.filter((f) => Object.prototype.hasOwnProperty.call(f, 'value'));
check('V-1 元定义不含 value', hasValue.length === 0, hasValue.map((f) => f.id).join(','));
const designHasValue = (S.design_meta.vars || []).filter((v) => Object.prototype.hasOwnProperty.call(v, 'value'));
check('V-1 设计变量元定义不含 value', designHasValue.length === 0, designHasValue.map((v) => v.id).join(','));

check('gate 有关键词引用', typeof S.gate.keyword_seed_ref === 'string' && S.gate.keyword_seed_ref.length > 0);
check('gate 有阈值', typeof S.gate.threshold === 'number');
check('gate 有输出契约', typeof S.gate.output_contract === 'string');

check('criteria_meta 为 6 条', S.criteria_meta.items.length === 6, '实际 ' + S.criteria_meta.items.length);
const badCrit = S.criteria_meta.items.filter((c) => !(c.id && c.name && c.inputs && c.threshold_form && c.source_doc && c.evidence && c.undecidable_when));
check('criteria_meta 字段完整', badCrit.length === 0, badCrit.map((c) => c.id).join(','));
const critHasValue = S.criteria_meta.items.some((c) => JSON.stringify(c.threshold_form).includes('"value"'));
check('判据阈值不含写死数值', critHasValue === false);

const badDesign = S.design_meta.vars.filter((v) => !(v.range || v.enum_ref));
check('design_meta 每个变量都有 range 或 enum', badDesign.length === 0, badDesign.map((v) => v.id).join(','));

check('instance 由 instance-store 生成', S.instance.store === 'server/intake/instance-store.js', S.instance.store);
check('instance 目录模板不写死', typeof S.instance.dir_template === 'string' && S.instance.dir_template.includes('<instance_id>'), S.instance.dir_template);
check('instance 编号格式动态', typeof S.instance.id_format === 'string' && S.instance.id_format.includes('<'), S.instance.id_format);

const badRefs = Object.entries(S.refs).filter(([, p]) => !fs.existsSync(path.join(ROOT, p)));
check('refs 引用文件均存在', badRefs.length === 0, badRefs.map(([k, p]) => k + ':' + p).join(' | '));

/* 卡片定义完整性 */
const ALLOWED = new Set(['slider', 'increment', 'select', 'input', 'toggle']);
const lackControl = all.filter((f) => !ALLOWED.has(f.control));
check('facts_meta 每项有合法 control', lackControl.length === 0, lackControl.map((f) => f.id).join(','));
const lackRec = all.filter((f) => typeof f.recommend !== 'string' || !f.recommend.includes('>'));
check('facts_meta 每项有 recommend 链', lackRec.length === 0, lackRec.map((f) => f.id).join(','));
const lackShow = all.filter((f) => !['facts', 'always'].includes(f.show_when));
check('facts_meta 每项有 show_when', lackShow.length === 0, lackShow.map((f) => f.id).join(','));
const lackStep = all.filter((f) => (f.control === 'slider' || f.control === 'increment') && !(f.step > 0));
check('slider/increment 都有 step', lackStep.length === 0, lackStep.map((f) => f.id).join(','));
const dv = S.design_meta.vars;
check('design_meta 每项有合法 control', dv.every((v) => ALLOWED.has(v.control)));
check('design_meta 每项有 recommend', dv.every((v) => typeof v.recommend === 'string' && v.recommend.length > 0));
check('card_block recommend_order 为 4 档', Array.isArray(S.card_block.recommend_order) && S.card_block.recommend_order.length === 4);
check('card_block 定义 5 种控件', Object.keys(S.card_block.controls).length === 5);
check('校验规则 ≥7 条', S.validation.rules.length >= 7, '实际 ' + S.validation.rules.length);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
