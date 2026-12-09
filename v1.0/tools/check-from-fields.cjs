/* check-from-fields.cjs — 几何口径 P0 回归
 * 覆盖：悬挑统一到 towerGen 顶面边缘口径；hang_distance/arm_total 优先；620mm 不被压回 600；
 *       mapper 不再丢塔高/底宽/顶宽，输出 generic 结构；agent 求解与几何用同一份 plan；
 *       旧 preset 通道换算 225→200 后挂点仍为 500。
 * 运行：node tools/check-from-fields.cjs
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { structureFromFields, presetOverhangFromTopEdge } = require('../server/design/from-fields.js');
const { mapToModel } = require('../server/parse/mapper.js');
const { buildSolveInput, runGeometry } = require('../server/agent/constraint.js');
const { planTower } = require('../server/design/towerGen.js');

const ROOT = path.join(__dirname, '..');
let pass = 0;
let fail = 0;
function check(name, cond, detail) {
  if (cond) { pass += 1; console.log('PASS', name); }
  else { fail += 1; console.log('FAIL', name, detail == null ? '' : detail); }
}

const HHEHAI = {
  tower_height_mm: 600, base_width_mm: 200, top_width_mm: 50,
  arm_total_mm: 500, arm_bottom_mm: 400, section_id: '2x2', screw_count: 8,
};
const CASE620 = {
  tower_height_mm: 620, base_width_mm: 210, top_width_mm: 55,
  arm_total_mm: 520, arm_bottom_mm: 465, section_id: '3x3', screw_count: 6,
};

function maxZ(nodes) {
  return Math.max(...nodes.map((n) => n.z));
}
function hangSpan(structure) {
  const by = {};
  for (const n of structure.nodes) by[String(n.id)] = n;
  const ids = structure.load_nodes.map((x) => String(x.id));
  return Math.abs(by[ids[0]].x - by[ids[1]].x);
}
let KERNEL = null;
function kernel() {
  if (KERNEL) return KERNEL;
  const sandbox = {};
  const prev = global.window;
  global.window = sandbox;
  try { require(path.join(ROOT, 'server/kernel/engine.js')); }
  finally { if (prev === undefined) delete global.window; else global.window = prev; }
  KERNEL = sandbox.Engine;
  return KERNEL;
}

/* ---- 1. 河海口径：arm_total 优先 → 225，挂点 500 ---- */
const a = structureFromFields(HHEHAI, { rootDir: ROOT });
check('河海 悬挑 225（(500−50)/2）', a.query.arm === 225, a.query.arm);
check('河海 层数 3（600/(600−400)）', a.query.layers === 3, a.query.layers);
check('河海 20 节点 / 71 杆', a.counts.nodes === 20 && a.counts.bars === 71, JSON.stringify(a.counts));
check('河海 几何 checks 全过', a.plan.checks.every((c) => c.pass), a.plan.checks.filter((c) => !c.pass).map((c) => c.name).join(','));
check('河海 挂点跨度 500', hangSpan(a.plan.solver) === 500, hangSpan(a.plan.solver));
check('河海 零缺失', a.missing.length === 0, a.missing.join(','));

/* ---- 2. 挂点中心距优先于横担总长 ---- */
const b = structureFromFields({ ...HHEHAI, arm_total_mm: 480, hang_distance_mm: 500 }, { rootDir: ROOT });
check('挂点中心距优先：仍得 225', b.query.arm === 225, b.query.arm);
check('挂点中心距优先：语义标 derived', /hang_distance/.test(b.arm_semantics), b.arm_semantics);

/* ---- 3. 620mm 不被压回 600 ---- */
const c = structureFromFields(CASE620, { rootDir: ROOT });
check('620mm 塔高保留', c.query.height === 620 && maxZ(c.plan.solver.nodes) === 620, maxZ(c.plan.solver.nodes));
check('620mm 层数 4（620/(620−465)）', c.query.layers === 4, c.query.layers);
check('620mm 24 节点 / 88 杆', c.counts.nodes === 24 && c.counts.bars === 88, JSON.stringify(c.counts));
check('620mm 悬挑 232.5（(520−55)/2）', c.query.arm === 232.5, c.query.arm);
check('620mm 几何 checks 全过', c.plan.checks.every((x) => x.pass), c.plan.checks.filter((x) => !x.pass).map((x) => x.name).join(','));

/* ---- 4. 只有 arm_overhang：采用但告警 ---- */
const d = structureFromFields({ tower_height_mm: 600, base_width_mm: 200, top_width_mm: 50, arm_overhang_mm: 225 }, { rootDir: ROOT });
check('仅 arm_overhang 时采用 225', d.query.arm === 225, d.query.arm);
check('仅 arm_overhang 时给出语义告警', d.warnings.some((w) => /语义未声明/.test(w)), d.warnings.join(' | '));
check('仅 arm_overhang 时来源标未核实', d.sources.arm_overhang_mm.source === 'extracted_unverified', d.sources.arm_overhang_mm.source);

/* ---- 5. mapper：不再丢参、不再走 preset ---- */
const m620 = mapToModel({ ...CASE620, E_GPa: 6, tensile_MPa: 60, compressive_MPa: 30, density_g_cm3: 0.8 });
check('mapper 输出 generic 结构', m620.request.structure.preset === 'generic', m620.request.structure.preset);
check('mapper 请求体不含 transmission_tower', !/transmission_tower/.test(JSON.stringify(m620.request)));
check('mapper 塔高 620 进模型', maxZ(m620.request.structure.nodes) === 620, maxZ(m620.request.structure.nodes));
check('mapper 620 节点数 24', m620.geometry.counts.nodes === 24, JSON.stringify(m620.geometry.counts));
check('mapper 塔高来源 extracted', m620.sources.tower_height_mm.source === 'extracted', JSON.stringify(m620.sources.tower_height_mm));
check('mapper 缺失清单不含塔高/底宽/顶宽',
  !m620.missing.some((x) => ['tower_height_mm', 'base_width_mm', 'top_width_mm'].includes(x.field)),
  m620.missing.map((x) => x.field).join(','));
check('mapper 报告悬挑语义', /arm_total/.test(m620.geometry.arm_semantics), m620.geometry.arm_semantics);

const mhh = mapToModel({ ...HHEHAI, E_GPa: 6, tensile_MPa: 60, compressive_MPa: 30, density_g_cm3: 0.8 });
check('mapper 河海挂点 500', hangSpan(mhh.request.structure) === 500, hangSpan(mhh.request.structure));
check('mapper 悬挑可回填（source=extracted + derived 标记）',
  mhh.sources.arm_overhang_mm && mhh.sources.arm_overhang_mm.source === 'extracted' && mhh.sources.arm_overhang_mm.derived === true,
  JSON.stringify(mhh.sources.arm_overhang_mm));
check('mapper 收分比可回填（source=extracted + derived 标记）',
  mhh.sources.taper_ratio && mhh.sources.taper_ratio.source === 'extracted' && mhh.sources.taper_ratio.derived === true,
  JSON.stringify(mhh.sources.taper_ratio));
check('mapper 河海几何 checks 全过', mhh.geometry.checks.every((x) => x.pass), mhh.geometry.checks.filter((x) => !x.pass).map((x) => x.name).join(','));

/* ---- 6. agent：求解与几何同一份 plan ---- */
const agentInput = buildSolveInput({ ...CASE620, E_GPa: 6, tensile_MPa: 60, compressive_MPa: 30, density_g_cm3: 0.8 }, 'level1_4kg_sym');
check('agent 输出 generic 结构', agentInput.structure.preset === 'generic', agentInput.structure.preset);
check('agent 塔高 620 进模型', maxZ(agentInput.structure.nodes) === 620, maxZ(agentInput.structure.nodes));
check('agent 输出 arm_semantics', /arm_total/.test(agentInput.arm_semantics), agentInput.arm_semantics);
const planInfo = structureFromFields(CASE620, { rootDir: ROOT });
const geo = runGeometry(planTower, planInfo);
check('agent 几何与求解同参（24 节点）', geo.ok && geo.counts.nodes === 24, JSON.stringify(geo.counts));
check('agent 几何 checks 全过', (geo.checks || []).every((x) => x.pass), (geo.checks || []).filter((x) => !x.pass).map((x) => x.name).join(','));

/* ---- 7. 旧 preset 通道换算：225（顶面边缘）→ 200（塔身表面）→ 挂点 500 ---- */
const conv = presetOverhangFromTopEdge({ armTop: 225, topWidth: 50, baseWidth: 200, taper: 0.125, armZ: 400 });
check('preset 换算 225 → 200', conv === 200, conv);
const k = kernel();
const mat = { E_GPa: 6, tensile_MPa: 60, compressive_MPa: 30, density_g_cm3: 0.8 };
const presetSolve = k.solve({
  schema_version: '1.0', solver: 'formula', case_id: 'preset-check', load_case: 'level1_4kg_sym', material: mat,
  structure: { preset: 'transmission_tower', design_variables: { tower_height_mm: 600, taper_ratio: 0.125, arm_overhang_mm: conv, arm_height_mm: 85, section_id: '2x2', screw_count: 8 } },
});
check('preset 换算后挂点 500 / envelope_hang_ok',
  presetSolve && presetSolve.meta && presetSolve.meta.model &&
  presetSolve.meta.model.hang_center_distance_mm === 500 && presetSolve.meta.model.envelope_hang_ok === true,
  JSON.stringify(presetSolve && presetSolve.meta && presetSolve.meta.model));
const presetBad = k.solve({
  schema_version: '1.0', solver: 'formula', case_id: 'preset-bad', load_case: 'level1_4kg_sym', material: mat,
  structure: { preset: 'transmission_tower', design_variables: { tower_height_mm: 600, taper_ratio: 0.125, arm_overhang_mm: 225, arm_height_mm: 85, section_id: '2x2', screw_count: 8 } },
});
check('preset 直接传 225 仍是 550（证明必须换算）',
  presetBad && presetBad.meta && presetBad.meta.model && presetBad.meta.model.hang_center_distance_mm === 550,
  JSON.stringify(presetBad && presetBad.meta && presetBad.meta.model));

/* ---- 8. 抽取提示词：arm_overhang 口径统一 + 确定性重算 ---- */
const EVP = require('../shared/extract-vision-prompt.js');
check('提示词明确禁止 横担总长/2 口径', /禁止把横担总长\/2 当作悬挑/.test(EVP.EXTRACT_SCHEMA));
const fixData = { design_init: { tower_height_mm: 600, base_width_mm: 200, top_width_mm: 50, arm_total_mm: 500, arm_overhang_mm: 250 } };
const fixNotes = [];
EVP.deterministicFixups(fixData, fixNotes, null);
check('抽取 250（总长/2）被确定性重算为 225', fixData.design_init.arm_overhang_mm === 225, fixData.design_init.arm_overhang_mm);
check('重算留痕说明旧口径', fixNotes.some((n) => /arm_overhang_mm/.test(n) && /确定性重算/.test(n)), fixNotes.join(' | '));
const fixHang = { design_init: { tower_height_mm: 600, top_width_mm: 50, hang_distance_mm: 500, arm_overhang_mm: 250 } };
EVP.deterministicFixups(fixHang, [], null);
check('挂点中心距优先重算为 225', fixHang.design_init.arm_overhang_mm === 225, fixHang.design_init.arm_overhang_mm);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
