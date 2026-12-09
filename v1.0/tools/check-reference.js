/* tools/check-reference.js
 * 标准文件不允许出错：逐条比对代码常量与公式，任何一条不符即退出码 1。
 * 用法：node tools/check-reference.js
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const S = require('../server/core/schema.js');
const { deriveDesignVars } = require('../server/param/derive-design.js');

const ROOT = path.resolve(__dirname, '..');
const DIR = path.join(ROOT, 'server', 'data', 'reference');
const CASE_DIR = path.join(ROOT, 'server', 'data', 'cases', 'hehai-2026-tower');
const read = (f) => JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf-8'));
const readCase = (f) => JSON.parse(fs.readFileSync(path.join(CASE_DIR, f), 'utf-8'));

const fails = [];
const ok = (cond, msg) => { if (!cond) fails.push(msg); };
const near = (a, b, tol) => Math.abs(a - b) <= (tol == null ? 1e-6 : tol);

const crit = read('criteria.json');
const mat = read('materials.json');
const sec = read('sections.json');
const lc = read('loadcases.json');
const geo = read('geometry_rules.json');
const units = read('units.json');
const values = readCase('values.json');

/* 1. 判据完整性 · 算子必须显式 */
const OP_SET = ['=', '≤', '<', '≥', '>', '±', '[a,b]', null];
const ids = crit.criteria.map((c) => c.id);
ok(JSON.stringify(ids) === JSON.stringify(['C-1', 'C-2', 'C-3', 'C-4', 'C-5', 'C-6']), '判据必须恰为 C-1…C-6，实际 ' + ids.join(','));
for (const c of crit.criteria) {
  ok(c.threshold && Object.keys(c.threshold).length > 0, c.id + ' 缺阈值');
  ok(!!c.source, c.id + ' 缺来源');
  ok(!!c.evidence, c.id + ' 缺证据等级');
  for (const [k, t] of Object.entries(c.threshold || {})) {
    ok(t && typeof t === 'object' && !Array.isArray(t), c.id + '.' + k + ' 阈值必须是约束对象 {op,value,unit}');
    ok(t && OP_SET.includes(t.op), c.id + '.' + k + ' 的 op 非法：' + JSON.stringify(t && t.op));
    // 2026-12-01 数值零内置：L1_REQUIRED（判规数值由上传文件驱动）允许 value=null
    const l1 = (c.evidence || '').indexOf('L1_REQUIRED') === 0;
    ok(t && ((t.value != null || !!t.expr) || l1), c.id + '.' + k + (l1 ? ' L1 项必须声明 L1_REQUIRED 证据' : ' 必须给 value 或 expr'));
  }
}

/* 2. 标准文件不得混入案例取值 */
ok(crit.structure === undefined, 'criteria.json 不得再含 structure（案例包络/设计变量应迁至 cases/<case>/values.json）');
ok(crit.case_values === undefined, 'criteria.json 不得含 case_values');
ok(values.case_id === 'hehai-2026-tower', 'values.json case_id 不符');

/* 3. 案例取值与 schema 包络一致，反推项必须标关系未知 */
const env = values.envelope;
for (const k of Object.keys(S.FIXED_ENVELOPE)) {
  ok(JSON.stringify(env[k]) === JSON.stringify(S.FIXED_ENVELOPE[k]), '包络 ' + k + ' 与 schema 不一致');
}
const cByKey = Object.fromEntries((values.constraints || []).map((c) => [c.key, c]));
for (const req of ['geom.tower_height', 'geom.base_width', 'geom.top_width', 'geom.cross_arm_length', 'geom.cross_arm_elevation']) {
  ok(!!cByKey[req], 'values.json 缺约束 ' + req);
}
ok(cByKey['geom.cross_arm_elevation'].op === '≤', '横担距地必须是 ≤ 边界，不得当成 = 取值');
ok(cByKey['geom.layer_count'].op === null, '层数是反推值，op 必须为 null（关系未知）');
ok(cByKey['geom.cross_arm_span'].op === null, '悬挑是反推值，op 必须为 null（关系未知）');
for (const c of values.constraints || []) {
  ok(!!c.quote, '约束 ' + c.key + ' 缺原文出处 quote');
  ok(OP_SET.includes(c.op), '约束 ' + c.key + ' 的 op 非法：' + JSON.stringify(c.op));
}

/* 4. 设计变量可反推且落在 schema 允许区间 */
const dv = values.design_values;
const d = deriveDesignVars({
  tower_height: env.tower_height_mm, base_width: env.base_mm[0], top_width: env.top_mm[0],
  cross_arm_length: env.arm_total_mm, cross_arm_elevation: env.arm_bottom_mm,
});
ok(near(dv.arm_overhang_mm, d.derived.arm.value), 'arm_overhang_mm 应等于反推值 ' + d.derived.arm.value);
ok(dv.arm_overhang_mm >= 120 && dv.arm_overhang_mm <= 280, 'arm_overhang_mm 超出 schema 允许 [120,280]：' + dv.arm_overhang_mm);
ok(dv.taper_ratio >= 0.125 && dv.taper_ratio <= 0.16, 'taper_ratio 超出 schema 允许 [0.125,0.16]：' + dv.taper_ratio);
ok(near(geo.derived.levels, d.derived.levels.value), 'geometry_rules.derived.levels 与反推不一致');
ok(near(geo.derived.arm_overhang_mm, d.derived.arm.value), 'geometry_rules.derived.arm 与反推不一致');
ok(near(cByKey['geom.cross_arm_span'].value, dv.arm_overhang_mm), 'values 悬挑与 design_values 不一致');

/* 5. 截面几何：A / I 用公式复算 */
for (const secs of sec.sections) {
  const b = secs.b_mm, h = secs.h_mm;
  const A = b * h;
  const I = Math.min(b * h ** 3 / 12, h * b ** 3 / 12);
  if (secs.t_mm || secs.family === 'sheet') continue;           // 箱形/竹皮另算，跳过
  ok(near(A, secs.A_mm2, 1e-3 * Math.max(1, A)), '截面 ' + secs.id + ' A 不符：' + A + ' vs ' + secs.A_mm2);
  ok(near(I, secs.I_min_mm4, 1e-3 * Math.max(1, I)), '截面 ' + secs.id + ' I_min 不符：' + I + ' vs ' + secs.I_min_mm4);
}

/* 5. 工况总量 */
const sum = (c) => c.kg_left + c.kg_right;
ok(near(sum(lc.cases.level1_4kg_sym), 4), 'level1 总重应为 4kg');
ok(near(sum(lc.cases.level2_6kg_asym), 6), 'level2 总重应为 6kg');
ok(near(sum(lc.cases.level3_12kg_sym), 12), 'level3 总重应为 12kg');

/* 6. 量纲换算可逆 · 与 normalize.js 实际读取的表一致（禁止第二份单位表） */
for (const group of Object.keys(units.conversions)) {
  const t = units.conversions[group];
  const keys = Object.keys(t);
  for (const a of keys) for (const b of keys) {
    const back = (1 * t[a]) / t[b];
    ok(Number.isFinite(back) && back > 0, '换算 ' + a + '↔' + b + ' 非法');
  }
}
const norm = require('../server/param/normalize.js');
for (const [group, table] of Object.entries(units.conversions)) {
  const base = units.base_units[group];
  for (const [u, k] of Object.entries(table)) {
    const c = norm.convert(1, u, base);
    ok(c != null && near(c, k, Math.abs(k) * 1e-9), 'normalize.convert(' + u + '→' + base + ') 与 units.json 不一致：' + c + ' vs ' + k);
  }
}
for (const [alias, sym] of Object.entries(units.aliases || {})) {
  ok(norm.normUnit(alias) === sym, '别名 ' + alias + ' 未归一到 ' + sym);
}
ok(typeof norm.convert === 'function', 'normalize.js 必须导出 convert（单位表统一来自 reference/units.json）');

/* 7. 判定层三态自测（约束对象 → 满足 / 超限 / 不可判定） */
const J = require('../server/param/constraints.js');
const mc = (x) => J.makeConstraint(x);
ok(J.judge(mc({ key: 't.a', op: '≤', value: 400, unit: 'mm' }), 380).state === 'satisfied', '≤400 时 380 应判满足');
ok(J.judge(mc({ key: 't.b', op: '≤', value: 400, unit: 'mm' }), 450).state === 'exceeded', '≤400 时 450 应判超限');
ok(J.judge(mc({ key: 't.c', op: null, value: 225, unit: 'mm' }), 225).state === 'undecidable', '算子缺失必须判不可判定，不得按等号');
ok(J.judge(mc({ key: 't.d', op: '≤', value: 400, unit: 'mm' }), { value: 0.5, unit: 'kg' }).state === 'undecidable', '量纲不兼容必须判不可判定，不得当满足');
ok(J.judge(mc({ key: 't.e', op: '≤', value: 400, unit: 'mm' }), { value: 0.45, unit: 'm' }).state === 'exceeded', '0.45m 应换算为 450mm 后判超限');
ok(J.judge(mc({ key: 't.f', op: '±', value: 500, unit: 'mm', tol: 10 }), 509).state === 'satisfied', '500±10 时 509 应满足');
ok(J.judge(mc({ key: 't.g', op: '[a,b]', value: [100, 200], unit: 'mm' }), 250).state === 'exceeded', '[100,200] 时 250 应超限');
const multi = J.judgeAcrossCases([mc({ key: 't.h', op: '≤', value: 100, unit: 'N' })], { L1: { 't.h': 80 }, L2: { 't.h': 120 } });
ok(multi[0].state === 'exceeded' && multi[0].worst_case === 'L2', '多工况应取最不利（L2 超限）');
for (const c of crit.criteria) {
  const l1 = (c.evidence || '').indexOf('L1_REQUIRED') === 0;   // 数值零内置：L1 项 value=null 合法
  for (const [k, t] of Object.entries(c.threshold)) {
    ok(J.OPS.includes(t.op) && ((t.value != null || !!t.expr) || l1), '判据 ' + c.id + '.' + k + (l1 ? ' 为 L1 项（数值由输入驱动）' : ' 无法作为约束对象判定'));
  }
}

/* 8. 材料与 schema 一致（含 L3 标注字段 value_kind/note 逐键对齐） */
for (const k of Object.keys(S.MATERIAL_REFERENCE)) {
  ok(mat.reference[k] === S.MATERIAL_REFERENCE[k] || (typeof S.MATERIAL_REFERENCE[k] === 'number' && near(mat.reference[k], S.MATERIAL_REFERENCE[k])),
    '材料 ' + k + ' 与 schema 不一致');
}

if (fails.length) {
  console.error('[check-reference] 失败 ' + fails.length + ' 条：');
  for (const f of fails) console.error('  ✗ ' + f);
  process.exit(1);
}
console.log('[check-reference] 通过：判据 6 / 包络 ' + Object.keys(env).length + ' / 截面 ' + sec.sections.length +
  ' / 工况 3 / 量纲 5 组 / 材料 4 项');
console.log('[check-reference] 设计变量：arm ' + dv.arm_overhang_mm + 'mm · taper ' + dv.taper_ratio +
  ' · 层间 ' + geo.derived.levels + ' · 层数 ' + geo.derived.layers);
