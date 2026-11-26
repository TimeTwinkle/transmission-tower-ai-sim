/* _intaketest.js — 验收门错位用例测试（开发期验证，保留作证据）。 */
'use strict';
const { parseDesignBook } = require('./intake/designBook');
const { parseDxf } = require('./intake/cad');
const { verifyIntake, classifyStructure } = require('./intake/verify');

let fails = [];
function ok(c, m) { console.log((c ? '  PASS ' : '  FAIL ') + m); if (!c) fails.push(m); }

const cases = [];

// 反例1：混凝土梁计算书（参考包里的 real sample）——必须拒绝
cases.push({
  name: '反例1 混凝土简支梁计算书 → 应拒绝',
  kind: 'design_book',
  expect: 'rejected',
  text: `# 某简支混凝土梁计算书
## 1. 结构信息
- 类型：钢筋混凝土简支梁，单跨
- 材料：C30 混凝土
- 纵向钢筋：HRB300，as_area = 1256 mm^2（4C18）
- 跨度：6.0 m
- 均布荷载（可变）：20 kN/m
- 初始截面：200 x 300
## 2. 设计要求
- 承载能力利用率 ≤ 1.0
- 服务性挠度限值：≤ 20 mm`,
});

// 反例2：空文件 → 应拒绝
cases.push({ name: '反例2 空文件 → 应拒绝', kind: 'design_book', expect: 'rejected', text: '' });

// 反例3：只有零散数字、无结构类型 → 应拒绝
cases.push({ name: '反例3 无结构类型文本 → 应拒绝', kind: 'design_book', expect: 'rejected',
  text: '密度 0.8 g/cm3，弹性模量 6 GPa，三级荷载 4kg 6kg 12kg。' });

// 正例：真实输电塔计算书（含结构类型+关键字段）→ 应通过
cases.push({
  name: '正例 输电塔计算书（字段齐全）→ 应通过',
  kind: 'design_book', expect: 'accepted',
  text: `# 竹质输电塔结构计算书
结构类型：格构式输电塔，柱身四棱台，横担四棱锥。
塔身高度 600mm，塔身收分比例 0.125。
导线挂点中心距 500mm。
杆件截面：竹杆 930×3×3.0
材料密度：0.8 g/cm3
弹性模量 E = 6 GPa
顺纹抗拉强度 60 MPa，顺纹抗压强度 30 MPa
柱脚采用 4 颗自攻螺钉锚固。
三级静载：一级4kg、二级6kg、三级12kg。`,
  declared: {},
});

// 正例补齐：结构类型对但缺字段，用户声明补齐 → 应通过
cases.push({
  name: '正例 输电塔结构+声明补齐字段 → 应通过',
  kind: 'design_book', expect: 'accepted',
  text: '输电塔设计：横担、挂点、塔身收分结构形式。',
  declared: { section_id: '3x3', E_GPa: 6, tower_height_mm: 600, density_g_cm3: 0.8 },
});

console.log('=== 计算书验收门错位用例 ===');
for (const c of cases) {
  const parsed = parseDesignBook(c.text, 'test.txt');
  const report = verifyIntake({ kind: c.kind, text: c.text, sourceFile: 'test.txt',
    extracted: parsed.extracted, declared: c.declared || {} });
  const got = report.verdict;
  ok(got === c.expect, `${c.name} → ${got}（${report.reject_reasons.length} 条拒绝理由）`);
  if (got === 'rejected') {
    const codes = report.reject_reasons.map(r => r.code);
    console.log('     拒绝码:', codes.join(', '));
  }
}

console.log('\n=== 结构类型分类器 ===');
ok(!classifyStructure('钢筋混凝土简支梁 C30 HRB300 配筋率').isTower, '混凝土梁 → 非输电塔');
ok(classifyStructure('输电塔 横担 竹杆 挂点 收分').isTower, '输电塔 → 是');

console.log('\n=== DXF 实体级解析（用参考包真 DXF）===');
const fs = require('node:fs');
const dxfPath = 'C:/Users/TimeTwinkle/.workbuddy/学习板块/参考材料_MACA/勒勒车2-2.dxf';
if (fs.existsSync(dxfPath)) {
  const dxfText = fs.readFileSync(dxfPath, 'utf8');
  const g = parseDxf(dxfText, '勒勒车2-2.dxf');
  ok(g.stats.entities > 0, `实体数=${g.stats.entities}`);
  ok(g.stats.bars > 0, `杆件数=${g.stats.bars}`);
  ok(g.geometry.bars.every(b => b.section === null), '未编造截面（全为 null，待声明）');
  console.log('     stats:', JSON.stringify(g.stats));
  // 勒勒车不是输电塔 → CAD 应拒绝
  const r = verifyIntake({ kind: 'cad', text: dxfText, sourceFile: '勒勒车2-2.dxf',
    extracted: { ...g.geometry, texts: g.annotations.texts, stats: g.stats }, declared: {} });
  ok(r.verdict === 'rejected', `勒勒车 CAD → 拒绝（非输电塔）→ ${r.verdict}`);
} else {
  console.log('  SKIP DXF（文件不存在）');
}

console.log('\n=== 结论 ===', fails.length ? `${fails.length} 项失败` : '全部通过');
process.exit(fails.length ? 1 : 0);
