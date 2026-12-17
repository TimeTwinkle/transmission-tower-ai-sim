/* tools/_solve_core_smoke.mjs — 云端力学内核 tower-solve_core.mjs 本地跑通验证
 * 输入全部按内核契约外部注入（赛题几何/材料/截面/荷载/六判据），内核零硬编码。
 * 运行：node tools/_solve_core_smoke.mjs [core.mjs 路径]
 * 缺省 = 主树云端内核 supabase/functions/tower-solve/core.mjs
 */
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const corePath = process.argv[2] && !process.argv[2].startsWith('--')
  ? path.resolve(process.argv[2])
  : path.resolve(HERE, '..', 'supabase', 'functions', 'tower-solve', 'core.mjs');
if (!fs.existsSync(corePath)) {
  console.error('内核文件不存在：' + corePath);
  process.exit(1);
}
const { solve, solveAll, simulateCanvas } = await import(pathToFileURL(corePath).href);

/* 赛题输入（河海 2026 输电塔）：塔高600 / 底200 / 顶50 / 横担总长500 / 横担底400
 * 两套内核契约自适应：
 *   - 交付包版（schema 2.0）：structure.design_basis{tower_height_mm,base_mm,top_mm,arm_total_mm,arm_bottom_mm}
 *   - 项目内置版（schema 1.0）：structure.design_variables{taper_ratio,arm_overhang_mm,arm_height_mm,...}
 */
const isV1 = process.argv.includes('--v1');
const material = {
  E_GPa: 6, density_g_cm3: 0.8, poisson_ratio: 0.3,
  tensile_MPa: 60, compressive_MPa: 30,
  sections: {
    /* 2x2 实心竹条：A=4mm²，I=b·h³/12=2·8/12=1.333mm⁴，b_mm=2（应力计算需 b） */
    '2x2': { A_mm2: 4, I_min_mm4: 4 / 3, b_mm: 2 },
  },
};
const criteria = [
  { id: 'C-1', name: '柱脚抗拔', mechanism: 'pullout', capacity: { screw_pullout_N: 300 }, evidence: 'uncalibrated' },
  { id: 'C-2', name: '杆件强度', mechanism: 'strength', capacity: { limit_MPa: 60 }, evidence: 'uncalibrated' },
  { id: 'C-3', name: '压杆稳定', mechanism: 'buckling', capacity: { slenderness_max: 150 }, evidence: 'uncalibrated' },
  { id: 'C-4', name: '整体倾覆', mechanism: 'overturn', capacity: { overturn_FS_min: 1.5 }, evidence: 'uncalibrated' },
  { id: 'C-5', name: '横担挠度', mechanism: 'deflection', capacity: { ratio_denominator: 250 }, evidence: 'uncalibrated' },
  { id: 'C-6', name: '胶接', mechanism: 'glue', capacity: { glue_shear_MPa: 2, glue_area_mm2: 100 }, evidence: 'uncalibrated' },
];
const base = isV1 ? {
  schema_version: '1.0',
  case_id: 'hehai-2026-tower/level2',
  solver: 'formula',
  source: 'smoke_test',
  structure: {
    preset: 'transmission_tower',
    design_variables: {
      /* taper=(200-50)/(2*600)=0.125；overhang=250-(100-0.125*400)=250-50=200（从横担高处塔身表面到挂点）；
         横担高 85；挂点间距 = 2*(50+200)=500 ✓ */
      taper_ratio: 0.125, arm_overhang_mm: 200, arm_height_mm: 85,
      section_id: '2x2', screw_count: 8,
    },
  },
  material,
  criteria_config: { gamma_m: 1.5, euler_mu: 1.0, screw_count: 8, criteria },
  custom_loads: { kg_left: 4, kg_right: 2, hold_s: 10, label: 'L2 6kg 不对称' },
} : {
  schema_version: '2.0',
  case_id: 'hehai-2026-tower/level2',
  solver: 'formula',
  source: 'smoke_test',
  structure: {
    preset: 'transmission_tower',
    design_basis: {
      tower_height_mm: 600, base_mm: 200, top_mm: 50,
      arm_total_mm: 500, arm_bottom_mm: 400,
      section_id: '2x2', screw_count: 8,
    },
  },
  material,
  criteria_config: { gamma_m: 1.5, euler_mu: 1.0, screw_count: 8, criteria },
  custom_loads: { kg_left: 4, kg_right: 2, hold_s: 10, label: 'L2 6kg 不对称' },
};

function line(t) { console.log('\n===== ' + t + ' ====='); }

line('① solve（桁架+刚架+六判据）');
const r1 = solve(JSON.parse(JSON.stringify(base)));
if (r1.error) { console.log('✘ solve 失败：', r1.error, r1.details); }
else {
  console.log('ok | case:', r1.case_id, '| 工况:', r1.load_case, '| solver:', r1.solver);
  console.log('model:', JSON.stringify(r1.meta.model));
  console.log('responses:', JSON.stringify(r1.responses));
  console.log('failure_sequence:', r1.meta.failure_sequence.join(' > '));
  r1.criteria.forEach(c => {
    console.log('  ' + c.id, c.mechanism, '| ratio=' + c.ratio, '| pass=' + c.pass, '|', c.verdict);
  });
}

line('② simulateCanvas（画布节点位移 + 杆件内力）');
const r2 = simulateCanvas(JSON.parse(JSON.stringify(base)));
if (!r2.ok) { console.log('✘ simulateCanvas 失败：', r2.error, r2.details); }
else {
  console.log('ok | nodes:', r2.nodes.length, '| bars:', r2.bars.length, '| feet:', r2.feet.length, '| hangs:', Object.keys(r2.hangs).join(','));
  console.log('max_disp_mm:', r2.max_disp_mm, '| max_stress_MPa:', r2.max_stress_MPa);
  console.log('样例节点:', JSON.stringify(r2.nodes[0]));
  const worst = r2.bars.slice().sort((a, b) => Math.abs(b.N_N) - Math.abs(a.N_N))[0];
  console.log('最大轴力杆:', JSON.stringify(worst));
  console.log('evidence_note:', r2.meta.evidence_note);
}

line('③ solveAll（三级工况批量）');
const r3 = solveAll({
  ...JSON.parse(JSON.stringify(base)),
  case_id: 'hehai-2026-tower',
  load_cases: [
    { label: 'L1 4kg 对称', kg_left: 2, kg_right: 2 },
    { label: 'L2 6kg 不对称', kg_left: 4, kg_right: 2 },
    { label: 'L3 12kg 对称', kg_left: 6, kg_right: 6 },
  ],
});
if (r3.error) { console.log('✘ solveAll 失败：', r3.error); }
else {
  Object.keys(r3).forEach(k => {
    const r = r3[k];
    if (r.error) { console.log('  ' + k + ' ✘', r.error); return; }
    const c3 = r.criteria.find(c => c.id === 'C-3');
    console.log('  ' + k + ' | max_disp=' + r.responses.deflection_mm + 'mm | σmax=' + r.responses.member_stress_MPa + 'MPa | C-3 ratio=' + (c3 && c3.ratio) + ' | 控制:', r.meta.failure_sequence[0]);
  });
}

console.log('\n内核跑通验证完毕。');
