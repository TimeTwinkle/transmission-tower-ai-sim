/* check-kernel.js — 新增函数（D3/D4/G4/C2B3/F3/E3/H4）冒烟自测
 * 跑法：node tools/check-kernel.js   → 全绿 exit 0
 */
'use strict';
const path = require('node:path');
const R = p => require(path.resolve(__dirname, '..', p));

let pass = 0, fail = 0;
function ok(name, cond) {
  if (cond) { pass++; console.log('  ✔ ' + name); }
  else { fail++; console.log('  ✘ ' + name); }
}
console.log('\n== D3 支座/边界识别 ==');
const boundary = R('server/kernel/boundary.js');
// 显式指定最高优先级
let r = boundary.identifyBoundary([{id:'1'},{id:'2'}], [], { fixed_nodes: ['1'], load_nodes: ['2'] });
ok('显式指定', r.ok && r.confidence === 'explicit' && r.fixed_nodes[0] === '1');
// 标注识别
r = boundary.identifyBoundary([{id:'1'},{id:'2'}], [], { annotations: [{ node_id: '1', layer: 'foundation' }, { node_id: '2', text: '挂点' }] });
ok('标注识别（图层+文字）', r.ok && r.confidence === 'annotated' && r.fixed_nodes.includes('1') && r.load_nodes.includes('2'));
// 几何规则兜底（最低层=柱脚 · 最外伸=挂点）
r = boundary.identifyBoundary([
  { id: 'a', x: -100, y: -100, z: 0 }, { id: 'b', x: 100, y: -100, z: 0 },
  { id: 'c', x: -100, y: 100, z: 0 }, { id: 'd', x: 100, y: 100, z: 0 },
  { id: 'tipL', x: -300, y: 0, z: 400 }, { id: 'tipR', x: 300, y: 0, z: 400 },
], [], {});
ok('几何兜底（最低层4角=柱脚）', r.ok && r.confidence === 'geometric' && r.fixed_nodes.length === 4 && r.needs_manual);
ok('几何兜底（最外伸=挂点）', r.load_nodes.length === 2 && (r.load_nodes.includes('tipL') && r.load_nodes.includes('tipR')));

console.log('\n== D4 网格健全性 ==');
const topo = R('server/kernel/topology.js');
// 健全网格
let t = topo.checkTopology(
  [{ id: '1', x: 0, y: 0, z: 0 }, { id: '2', x: 0, y: 0, z: 100 }, { id: '3', x: 100, y: 0, z: 0 }, { id: '4', x: 100, y: 0, z: 100 }],
  [{ id: 'b1', n1: '1', n2: '2' }, { id: 'b2', n1: '2', n2: '4' }, { id: 'b3', n1: '1', n2: '3' }, { id: 'b4', n1: '3', n2: '4' }],
  { fixed_nodes: ['1', '3'] });
ok('健全网格（2 固定点 → 奇异提示）', t.issues.some(i => i.type === 'singular')); // 2 固定点 < 3 → singular
// 3 不共线固定点
t = topo.checkTopology(
  [{ id: '1', x: 0, y: 0, z: 0 }, { id: '2', x: 100, y: 0, z: 0 }, { id: '3', x: 0, y: 100, z: 0 }, { id: '4', x: 100, y: 100, z: 100 }],
  [{ id: 'b1', n1: '1', n2: '4' }, { id: 'b2', n2: '2', n2: '4' }, { id: 'b3', n1: '3', n2: '4' }, { id: 'b4', n1: '1', n2: '3' }],
  { fixed_nodes: ['1', '2', '3'] });
ok('3 不共线固定点 → 不奇异', !t.issues.some(i => i.type === 'singular'));
// 悬空杆
t = topo.checkTopology(
  [{ id: '1', x: 0, y: 0, z: 0 }, { id: '2', x: 100, y: 0, z: 0 }, { id: '5', x: 50, y: 50, z: 0 }],
  [{ id: 'b1', n1: '1', n2: '2' }, { id: 'b5', n1: '1', n2: '5' }],
  { fixed_nodes: ['1', '2'] });
ok('悬空杆检出（节点5 只连1杆）', t.dangling.includes('5') && !t.ok);

console.log('\n== G4 比对报告 ==');
const compare = R('server/report/compare.js');
let rep = compare.compareReport(
  [{ key: 'deflection', op: '≤', value: 2.4, unit: 'mm', quote: '挠度限值' }, { key: 'stress', op: '<', value: 40, unit: 'MPa' }, { key: 'mass', op: null, value: 100 }],
  { deflection: 0.71, stress: 55, mass: 90 });
let byKey = {}; rep.rows.forEach(x => { byKey[x.key] = x; });
ok('满足（0.71 ≤ 2.4）', byKey.deflection.state === 'satisfied');
ok('超限（55 ≥ 40）+ 越界量', byKey.stress.state === 'exceeded' && byKey.stress.exceed_amount > 0);
ok('不可判定（op=null）', byKey.mass.state === 'undecidable');
ok('最不利=超限项', rep.summary.worst && rep.summary.worst.key === 'stress');

console.log('\n== B3 证据 + C2 矛盾裁定 ==');
const ev = R('server/agent/evidence.js');
let m = ev.evidenceManage([
  { field_id: 'H', value: 600, evidence: '塔高 600mm', confidence: 0.9, position: 10 },
  { field_id: 'H', value: 6000, evidence: '另处写 6000', confidence: 0.4, position: 20, has_op: true },
  { field_id: 'E', value: 6, confidence: 0.95 },
]);
let hPick = m.cleaned.find(x => x.field_id === 'H');
ok('矛盾裁定取 has_op 值（6000）', hPick && hPick.value === 6000 && hPick.status === 'conflict_resolved');
ok('单值直接取（E=6）', m.cleaned.find(x => x.field_id === 'E').value === 6);
ok('低置信度标记（H 第二值 0.4）', m.low_conf.includes('H'));
let rc = ev.resolveConflict('H', [{ value: 600, confidence: 0.9, has_op: false }, { value: 600, confidence: 0.8, has_op: true }]);
ok('裁定 basis=has_operator', rc.resolved && rc.reason.includes('has_operator') && rc.chosen.has_op);

console.log('\n== F3 结论分级 ==');
const grade = R('server/kernel/grade.js');
let g = grade.gradeConclusion({ id: 'C-3', pass: false, ratio: 9.9, source_kind: 'SPEC_MANDATORY' }, {});
ok('实算级（SPEC_MANDATORY）', g.grade === 'computed' && g.grade_label === '实算');
let g2 = grade.gradeSet([
  { id: 'C-1', pass: true, ratio: 0.1, source_kind: 'MODELLING_ASSUMPTION' },
  { id: 'C-3', pass: false, ratio: 9.9, source_kind: 'SPEC_MANDATORY' },
], {});
ok('短板强度（有假定→整体假定）', g2.overall_grade === 'assumed');
let g3 = grade.gradeConclusion({ id: 'C-5', pass: null, ratio: null, source_kind: 'SPEC_MANDATORY' }, { input_missing: ['C-5'] });
ok('输入缺→缺级+不可判定', g3.grade === 'missing' && g3.verdict === 'undecidable');

console.log('\n== E3 求解失败降级 ==');
const fb = R('server/kernel/fallback.js');
let f1 = fb.onSolveFail({ code: 'singular' });
ok('奇异性→不自动恢复', f1.recovered === false && f1.action === 'none' && f1.user_hint.includes('奇异'));
let f2 = fb.onSolveFail({ code: 'out_of_range' });
ok('越界→可重试', f2.recoverable === true && f2.action === 'clamp');

console.log('\n== H4 段执行器 ==');
const router = R('server/agent/router.js');
let plan = router.routePipeline(['domain', 'llm', 'normalize', 'solve'], { node_ok: true, supabase_ok: true, llm_key: true });
ok('本地全可用→全本地', plan.ok && plan.plan.every(x => x.node === 'L'));
plan = router.routePipeline(['domain', 'llm', 'normalize', 'solve'], { node_ok: true, supabase_ok: true, llm_key: false });
ok('本地无密钥→LLM段走云端·其余本地', plan.plan.find(x => x.stage === 'llm').node === 'C' && plan.plan.find(x => x.stage === 'solve').node === 'L');
plan = router.routePipeline(['domain', 'solve'], { node_ok: false, supabase_ok: false, llm_key: false });
ok('全不可用→卡死', plan.ok === false && plan.blocked_stages.includes('domain') && plan.blocked_stages.includes('solve'));
let st = router.stampIntermediate('domain', { score: 0.8, chunks: [] }, 'L');
ok('中间结果带 version+source', st.version && st.source === 'node/domain');

console.log('\n== 工况单一真源（数据驱动·不写死 3 段）==');
const lc = R('server/core/loadcases.js');
lc._resetCache();
const ids = lc.getCaseIds();
ok('默认工况来自 reference/loadcases.json（≥1 段）', ids.length >= 1 && lc.source().source === 'reference/loadcases.json');
ok('合法工况可解析', lc.isValidCase(ids[0]) && lc.getCase(ids[0]).kg_left != null);
ok('非法工况名被拒（不静默）', !lc.isValidCase('__not_a_case__'));
let nl = lc.normalizeList(['__bad__', ids[0]]);
ok('列表归一剔除非法项并保留合法', nl.ok && nl.cases.length === 1 && nl.rejected.length === 1);
let nl2 = lc.normalizeList(null);
ok('不传→默认全部工况', nl2.ok && nl2.cases.length === ids.length);
let rc2 = lc.resolve('__bad__', { kg_left: 3, kg_right: 5 });
ok('自定义工况（custom_loads）可解', rc2 && rc2.custom === true && rc2.kg_left === 3);
// 若数据源 ≥2 段：验证"只跑 2 段"合法（模拟上传文件声明段数）
if (ids.length >= 2) {
  let nl3 = lc.normalizeList(ids.slice(0, 2));
  ok('可只跑声明的前 2 段（工况数随数据走）', nl3.ok && nl3.cases.length === 2);
}

console.log('\n== D4 分级（hard/soft · 提案 A）==');
let tBad = topo.checkTopology(
  [{ id: '1', x: 0, y: 0, z: 0 }, { id: '2', x: 100, y: 0, z: 0 }, { id: '5', x: 50, y: 50, z: 0 }],
  [{ id: 'b1', n1: '1', n2: '2' }, { id: 'b5', n1: '1', n2: '5' }],
  { fixed_nodes: ['1', '2'] });
let cls = topo.classifyIssues(tBad.issues);
ok('悬空/固定不足 → 硬错拦截', cls.blocked === true && cls.hard.length >= 2);
let tGood = topo.checkTopology(
  [{ id: '1', x: 0, y: 0, z: 0 }, { id: '2', x: 100, y: 0, z: 0 }, { id: '3', x: 0, y: 100, z: 0 }, { id: '4', x: 100, y: 100, z: 100 }],
  [{ id: 'b1', n1: '1', n2: '4' }, { id: 'b2', n1: '2', n2: '4' }, { id: 'b3', n1: '3', n2: '4' }, { id: 'b4', n1: '1', n2: '3' }],
  { fixed_nodes: ['1', '2', '3'] });
cls = topo.classifyIssues(tGood.issues);
ok('健全网格 → 不拦截', cls.blocked === false && cls.hard.length === 0);

console.log('\n== 复核校验线 composite（G4 全链路 · R1）==');
const comp = R('server/verify/composite.js');
// 数值一致性：confirmed / corrected
let cRep = comp.runComposite({}, {
  responses: { deflection_mm: 0.71, member_stress_MPa: 1.33, top_sway_mm: 0.5 },
  criteria: [{ id: 'C-3', pass: false, ratio: 9.9 }],
});
let byKey2 = {}; cRep.rows.forEach(x => { byKey2[x.key + (x.type)] = x; });
ok('无主张 → 空报告不崩', cRep.rows.length === 0 && cRep.summary.total === 0);
cRep = comp.runComposite({ claims: [
  { key: 'deflection_mm', value: 0.71 },
  { key: 'member_stress_MPa', value: 5.0 },
  { key: 'unknown_field_xyz', value: 3 },
]}, {
  responses: { deflection_mm: 0.71, member_stress_MPa: 1.33 },
  criteria: [],
});
byKey2 = {}; cRep.rows.forEach(x => { byKey2[x.key + (x.type)] = x; });
ok('一致性·吻合(2%内)=confirmed', byKey2['deflection_mmconsistency'].state === 'confirmed');
ok('一致性·不符=corrected+越界量', byKey2['member_stress_MPaconsistency'].state === 'corrected' && byKey2['member_stress_MPaconsistency'].delta > 0);
ok('未知字段=undecidable(unmapped·不猜)', byKey2['unknown_field_xyzconsistency'].state === 'undecidable');
// 约束判定三态
cRep = comp.runComposite({ claims: [
  { key: 'deflection_mm', op: '≤', value: 2.4, unit: 'mm', quote: '挠度限值' },
  { key: 'member_stress_MPa', op: '<', value: 1.0, quote: '强度' },
  { key: 'top_sway_mm', op: null, value: 0.4 },
]}, {
  responses: { deflection_mm: 0.71, member_stress_MPa: 1.33, top_sway_mm: 0.4 },
  criteria: [],
});
byKey2 = {}; cRep.rows.forEach(x => { byKey2[x.key + x.type] = x; });
ok('约束·0.71≤2.4=satisfied', byKey2['deflection_mmconstraint'].state === 'satisfied');
ok('约束·1.33≥1.0=exceeded(带越界区间)', byKey2['member_stress_MPaconstraint'].state === 'exceeded' && byKey2['member_stress_MPaconstraint'].interval != null);
ok('op=null=undecidable(不默认等号·§16.3)', byKey2['top_sway_mmconstraint'].state === 'undecidable');
ok('最不利=exceeded 项', cRep.summary.worst && cRep.summary.worst.state === 'exceeded');
// 多工况聚合：位移取最大·判据取未通过优先
let agg = comp.aggregateCases({
  L1: { responses: { deflection_mm: 0.5 }, criteria: [{ id: 'C-3', pass: true, ratio: 0.9 }] },
  L2: { responses: { deflection_mm: 0.8 }, criteria: [{ id: 'C-3', pass: false, ratio: 9.9 }] },
});
ok('聚合·位移取最不利(0.8)', agg.responses.deflection_mm === 0.8);
ok('聚合·判据未通过优先(C-3 ratio 9.9)', agg.criteria.find(x => x.id === 'C-3').ratio === 9.9);

console.log('\n== D1 域判定（domain.js · 无 LLM 字段库驱动）==');
const dom = R('server/kernel/domain.js');
const ROOT = path.resolve(__dirname, '..');
let prevWin = global.window; const sb = {}; global.window = sb;
try { require(ROOT + '/server/kernel/engine.js'); } finally { if (prevWin === undefined) delete global.window; else global.window = prevWin; }
const eng = sb.Engine;
const compText = eng.builtin().text;
let dj = dom.judge(compText);
ok('竞赛赛题文本 → accepted', dj.verdict === 'accepted');
ok('核心覆盖 total=35 且 present>15', dj.coverage.total === 35 && dj.coverage.present > 15, '（present=' + dj.coverage.present + '）');
ok('几何维度命中最多', dj.dim_hits.geometry >= dj.dim_hits.material, '（geom=' + dj.dim_hits.geometry + ' mat=' + dj.dim_hits.material + '）');
let djBad = dom.judge('今天天气不错，红烧肉的做法：五花肉切块，冰糖炒色，加水小火炖一小时。');
ok('非输电塔文本 → rejected', djBad.verdict === 'rejected');
let djLow = dom.judge('附件：某结构说明。塔高约600mm。底面为正方形200mm。横担水平方向总长500mm。其余为项目管理说明（略）。');
ok('稀命中(3字段·1维) → low_confidence', djLow.verdict === 'low_confidence', '（field_count=' + djLow.field_count + ' dims=' + djLow.struct_dims.length + '）');
let djOk = dom.judge('附件：某结构说明。塔高约600mm。底面为正方形200mm。横担水平方向总长500mm。材料竹材，密度0.8，抗拉60MPa。其余为项目管理说明（略）。');
ok('6字段·2维 → accepted', djOk.verdict === 'accepted');
let djEmpty = dom.judge('   ');
ok('空文本 → 报错不崩', djEmpty.ok === false);

console.log('\n== 稳定曲线库（L3 · 可选 · 未就绪不猜）==');
const stab = R('server/core/stability.js');
const sysList = stab.systems();
ok('曲线库可枚举（≥3 个材料体系）', sysList.length >= 3, '（' + sysList.map(s => s.id).join(',') + '）');
const steel = stab.resolve({ system: 'steel_gb50017', curve: 'b' });
ok('钢结构 b 曲线就绪（α 三系数齐全）', steel && steel.status === 'ready' && steel.alpha && Number.isFinite(steel.alpha.a1));
const steelA = stab.resolve({ system: 'steel_gb50017', curve: 'a' });
ok('钢结构 a 曲线与 b 曲线不同', steelA && steelA.alpha.a2 !== steel.alpha.a2);
const timber = stab.resolve({ system: 'timber_gb50005' });
ok('木结构 → λc 法就绪（method=lambda_c）', timber && timber.status === 'ready' && timber.method === 'lambda_c');
const bamboo = stab.resolve({ system: 'bamboo_custom' });
ok('竹材 → λc 法就绪（method=lambda_c）', bamboo && bamboo.status === 'ready' && bamboo.method === 'lambda_c');
const custom = stab.resolve({ system: 'custom', alpha: { a1: 0.5, a2: 0.9, a3: 0.3 } });
ok('自定义 alpha 可直接用', custom && custom.status === 'ready' && custom.alpha.a1 === 0.5);
// 内核口径：同一模型 steel b 曲线 vs 无曲线（Euler 上界），后者更乐观
const mkParams = (extraCfg) => ({
  schema_version: '1.0', solver: 'formula', case_id: 'STAB', load_case: 'level2_6kg_asym',
  structure: { preset: 'transmission_tower', design_variables: { taper_ratio: 0.125, arm_overhang_mm: 225, arm_height_mm: 85, section_id: '2x2', screw_count: 6 } },
  material: { E_GPa: 6, tensile_MPa: 60, compressive_MPa: 30, density_g_cm3: 0.8, value_kind: 'design', system: 'steel_gb50017' },
  criteria_config: Object.assign({ gamma_R: 1.5, screw_pullout_N: 100, overturn_FS_min: 1.5, deflection_ratio_den: 250, glue_shear_MPa: 2, glue_area_mm2: 400 }, extraCfg || {}),
});
const rNoCurve = eng.solve(mkParams({}));
const rCurveB = eng.solve(mkParams({ stability: steel }));
const c3No = (rNoCurve.criteria || []).find(c => c.id === 'C-3');
const c3B = (rCurveB.criteria || []).find(c => c.id === 'C-3');
ok('无曲线 → stability_method=euler_upper_bound 且 upper_bound=true', c3No && c3No.inputs_trace.stability_method === 'euler_upper_bound' && c3No.inputs_trace.upper_bound === true);
ok('steel b 曲线 → stability_method=curve:steel_gb50017:b', c3B && c3B.inputs_trace.stability_method === 'curve:steel_gb50017:b');
ok('曲线法 φ∈(0,1] 且与 Euler 上界同量级（偏差<20%）', c3B && c3B.inputs_trace.phi > 0 && c3B.inputs_trace.phi <= 1 && c3No.ratio > 0 && Math.abs(c3B.ratio - c3No.ratio) / c3No.ratio < 0.2, '（curve=' + (c3B && c3B.ratio) + ' vs euler=' + (c3No && c3No.ratio) + '）');
// λc 法（木结构/竹材）：同一模型走 lambda_c，结果应与曲线法同量级、且 φ≤1
const rLc = eng.solve(mkParams({ stability: timber }));
const c3Lc = (rLc.criteria || []).find(c => c.id === 'C-3');
ok('λc 法 method=lambda_c:timber_gb50005', c3Lc && c3Lc.inputs_trace.stability_method === 'lambda_c:timber_gb50005');
ok('λc 法 φ∈(0,1] 且 λc=π√(E/f) 合理', c3Lc && c3Lc.inputs_trace.phi > 0 && c3Lc.inputs_trace.phi <= 1 && c3Lc.inputs_trace.lambda_c > 0, '（phi=' + (c3Lc && c3Lc.inputs_trace.phi) + ' λc=' + (c3Lc && c3Lc.inputs_trace.lambda_c) + '）');

console.log('\n== 汇总 ==');
console.log('  通过 ' + pass + ' / 失败 ' + fail);
process.exit(fail ? 1 : 0);
