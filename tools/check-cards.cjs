/* check-cards.cjs — 约束卡片装配回归
 * 覆盖：4 个实例各自按装配矩阵出卡；每卡有 control 与 value 键；设计变量始终出卡；
 *       推荐档位标注；越界不静默改值；hehai 用案例取值文件做 DECLARED/STANDARD/DERIVED 闭环。
 * 运行：node tools/check-cards.cjs
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { buildCards, recommendField, CONTEST_LABEL } = require('../server/cards/build-cards.js');

const ROOT = path.join(__dirname, '..');
let pass = 0;
let fail = 0;
function check(name, cond, detail) {
  if (cond) { pass += 1; console.log('PASS', name); }
  else { fail += 1; console.log('FAIL', name, detail == null ? '' : detail); }
}

/* 同一源文件的幂等实例可能有多次上传（后一次可能 facts 为空），取 facts 最多的那次 */
function latestInstances() {
  const base = path.join(ROOT, 'server/data/instances');
  const bySuffix = {};
  for (const name of fs.readdirSync(base)) {
    const m = /^INS-(\d{8})-(\d{6})-([0-9a-f]{8})$/.exec(name);
    if (!m) continue;
    const p = path.join(base, name, 'constraints.json');
    if (!fs.existsSync(p)) continue;
    const constraints = JSON.parse(fs.readFileSync(p, 'utf8'));
    const count = Object.keys(constraints.facts || {}).length;
    const suffix = m[3];
    const prev = bySuffix[suffix];
    if (!prev || count > prev.count || (count === prev.count && name > prev.name)) {
      bySuffix[suffix] = { name, count, constraints };
    }
  }
  const out = {};
  for (const [suffix, v] of Object.entries(bySuffix)) out[suffix] = { instance_id: v.name, constraints: v.constraints };
  return out;
}

(async () => {
  const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'server/data/reference/constraint-schema.json'), 'utf8'));
  const matrix = JSON.parse(fs.readFileSync(path.join(ROOT, 'server/data/reference/field-assembly-matrix.json'), 'utf8'));
  const values = JSON.parse(fs.readFileSync(path.join(ROOT, 'server/data/cases/hehai-2026-tower/values.json'), 'utf8'));
  const designTotal = schema.design_meta.vars.length;
  const instances = latestInstances();

  const expected = { hehai: 35, zhongnan: 16, nscs: 4, jilin: 5 };
  const matrixCount = (contest) => matrix.fields.filter((f) => f[contest]).length;
  for (const contest of Object.keys(expected)) {
    check(`装配矩阵 ${contest} 字段数 = ${expected[contest]}`, matrixCount(contest) === expected[contest], matrixCount(contest));
  }

  for (const suffix of ['7d64783d', 'd3dca21b', '0eac1f21', 'fd4aa439']) {
    const inst = instances[suffix];
    check(`实例 ${suffix} 存在`, !!inst);
    if (!inst) continue;
    const r = buildCards({ facts: inst.constraints.facts }, { rootDir: ROOT });
    check(`实例 ${suffix} 识别为 ${CONTEST_LABEL[r.contest] || r.contest}`, expected[r.contest] != null, r.contest);
    const factCards = r.cards.filter((c) => c.group === 'facts');
    const designCards = r.cards.filter((c) => c.group === 'design');
    check(`${r.contest} facts 卡片数 = ${expected[r.contest]}`, factCards.length === expected[r.contest], factCards.length);
    check(`${r.contest} design 卡片始终显示 = ${designTotal}`, designCards.length === designTotal, designCards.length);
    check(`${r.contest} 每卡有 control / value / value_source`,
      r.cards.every((c) => typeof c.control === 'string' && 'value' in c && typeof c.value_source === 'string'),
      r.cards.filter((c) => !c.control || !('value' in c) || !c.value_source).map((c) => c.card_id).join(','));
    const ids = new Set(r.cards.map((c) => c.card_id));
    check(`${r.contest} card_id 唯一（facts/design 同名不冲突）`, ids.size === r.cards.length, `${ids.size}/${r.cards.length}`);
    check(`${r.contest} 无越界值静默通过`, r.counts.out_of_range === 0, r.counts.out_of_range);
    check(`${r.contest} unresolved 与空值卡一致`, r.unresolved.length === r.counts.facts_unresolved,
      `${r.unresolved.length} vs ${r.counts.facts_unresolved}`);
    if (r.contest !== 'hehai') {
      const declared = factCards.filter((c) => c.value_source === 'DECLARED');
      check(`${r.contest} 无取值文件时不虚标 DECLARED`, declared.length === 0, declared.map((c) => c.id).join(','));
    }
  }

  /* hehai 实例 + 案例取值文件：DECLARED / STANDARD / DERIVED 闭环 */
  const hehai = instances['7d64783d'];
  if (hehai) {
    const r = buildCards({ facts: hehai.constraints.facts }, { rootDir: ROOT, values });
    const byId = {};
    for (const c of r.cards) byId[c.card_id] = c;
    const f = (id) => byId['facts:' + id];
    const d = (id) => byId['design:' + id];

    check('hehai 取值文件后 facts 有值数 ≥ 18', r.counts.facts_with_value >= 18, r.counts.facts_with_value);
    check('tower_height DECLARED 600', f('tower_height_mm').value === 600 && f('tower_height_mm').value_source === 'DECLARED',
      JSON.stringify(f('tower_height_mm')));
    check('base_width DECLARED 200', f('base_width_mm').value === 200, f('base_width_mm').value);
    check('arm_total DECLARED 500', f('arm_total_mm').value === 500, f('arm_total_mm').value);
    check('hang_tolerance 由 hang_tol_mm 映射为 10', f('hang_tolerance_mm').value === 10, f('hang_tolerance_mm').value);
    check('density STANDARD 0.8（materials.json）',
      f('density_g_cm3').value === 0.8 && f('density_g_cm3').value_source === 'STANDARD', JSON.stringify(f('density_g_cm3')));
    check('E_GPa STANDARD 6', f('E_GPa').value === 6 && f('E_GPa').value_source === 'STANDARD', f('E_GPa').value);
    check('taper_ratio DERIVED = 0.125', d('taper_ratio').value === 0.125 && d('taper_ratio').value_source === 'DERIVED',
      JSON.stringify(d('taper_ratio')));
    check('arm_overhang DERIVED = 225（(500−50)/2）', d('arm_overhang_mm').value === 225, d('arm_overhang_mm').value);
    check('levels DERIVED = 3（600/(600−400)）', d('levels').value === 3, d('levels').value);
    check('screw_count DERIVED = 8（screw_max）', d('screw_count').value === 8, d('screw_count').value);
    check('section_id 取自案例取值 2x2', d('section_id').value === '2x2' && d('section_id').value_source === 'ASSUMPTION',
      JSON.stringify(d('section_id')));
    check('section_id 卡片带 options', Array.isArray(d('section_id').options) && d('section_id').options.includes('2x2'));
    check('kg_left 有推荐值且标注档位', d('kg_left').value != null && d('kg_left').value_source !== 'UNRESOLVED',
      JSON.stringify(d('kg_left')));
    check('每卡 value_ref 与档位匹配（DECLARED/STANDARD/DERIVED 都有出处）',
      r.cards.every((c) => c.value == null || !!c.value_ref), r.cards.filter((c) => c.value != null && !c.value_ref).map((c) => c.card_id).join(','));
    check('越界值 0 个', r.counts.out_of_range === 0, r.counts.out_of_range);
  }

  /* 单字段推荐 API */
  const one = recommendField(
    schema.facts_meta.geometry.find((x) => x.id === 'tower_height_mm'),
    { facts: { tower_height_mm: { present: true, value: 620, sources: ['测试'] } } },
    { rootDir: ROOT }
  );
  check('recommendField 单字段返回 DECLARED 620', one.value === 620 && one.value_source === 'DECLARED', JSON.stringify(one));
  check('recommendField 返回 control', one.control === 'slider', one.control);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('FATAL', e && e.stack || e.message); process.exit(1); });
