/* rerun.js — 离线重跑与逐项核对（打包时本模板原样写入离线包根目录）。
 *
 * 运行：node rerun.js          （Node >= 18，无需 npm install，无需联网）
 * 做什么：
 *   1) 读取 data/param/criteria_frozen.json 的冻结参数（γm、μ、截面、材料）
 *   2) 调用包内 kernel/engine.js（与本项目线上服务同一份内核打包产物）
 *   3) 复算三工况，并把每个数字与 data/result/result_level{1,2,3}.json 逐项比对
 *   4) 复算 C-3 截面阶梯 9 档，与 data/result/c3_iteration_sequence.json 比对
 * 任何一项超出容差即退出码 1，并打印明细。
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const BASE = __dirname;
const readJson = (p) => JSON.parse(fs.readFileSync(path.join(BASE, p), 'utf8'));
const f = (x, d = 4) => (Number.isFinite(x) ? Number(x).toFixed(d) : String(x));

/* ---------- 1. 加载内核（打包产物通过 window.Engine 导出） ---------- */
globalThis.window = {};
require(path.join(BASE, 'kernel', 'engine.js'));
const Engine = globalThis.window.Engine;
if (!Engine || typeof Engine.solve !== 'function') {
  console.error('[FAIL] 内核加载失败：kernel/engine.js 未导出 Engine.solve');
  process.exit(2);
}

const frozen = readJson('data/param/criteria_frozen.json');
const df = frozen.design_factors || {};
const mat = frozen.material_ref || {};
const dv = (frozen.structure && frozen.structure.design_variables) || {};
const GROUP = frozen.version || 'unknown';

console.log('='.repeat(78));
console.log('输电塔离线证据包 · 重跑核对');
console.log('冻结组 : ' + GROUP);
console.log('Node   : ' + process.version + '   (无需联网、无需 npm install)');
console.log('内核   : kernel/engine.js  ' + fs.statSync(path.join(BASE, 'kernel', 'engine.js')).size + ' bytes');
console.log('='.repeat(78));

/* ---------- 2. 复算 ---------- */
function solve(loadCase, sectionId) {
  return Engine.solve({
    schema_version: '1.0',
    solver: 'formula',
    case_id: 'offline-' + loadCase + (sectionId ? '-' + sectionId : ''),
    load_case: loadCase,
    material: {
      E_GPa: mat.E_GPa, tensile_MPa: mat.tensile_MPa,
      compressive_MPa: mat.compressive_MPa, density_g_cm3: mat.density_g_cm3,
      value_kind: 'reference',
    },
    structure: {
      preset: 'transmission_tower',
      design_variables: Object.assign({}, dv, sectionId ? { section_id: sectionId } : {}),
    },
    criteria_config: { gamma_m: df.gamma_m, euler_mu: df.euler_mu },
  });
}

const rows = [];
let fails = 0;

function close(actual, expected) {
  if (!Number.isFinite(actual) || !Number.isFinite(expected)) return false;
  return Math.abs(actual - expected) <= 5e-4 + Math.abs(expected) * 1e-5;
}
function check(caseId, metric, actual, expected, fmt) {
  const ok = close(actual, expected);
  if (!ok) fails++;
  rows.push({
    case: caseId, metric,
    expected: fmt === 'bool' ? String(expected) : f(expected),
    got: fmt === 'bool' ? String(actual) : f(actual),
    ok,
  });
}

/* 2a. 三工况：位移、应力、六判据比值、C-3 通过标志 */
for (const n of [1, 2, 3]) {
  const exp = readJson(`data/result/result_level${n}.json`);
  if (exp.frozen_group && exp.frozen_group !== GROUP) {
    console.warn(`[WARN] result_level${n}.json 的冻结组 ${exp.frozen_group} 与当前 ${GROUP} 不一致`);
  }
  const got = solve(exp.load_case);
  if (got.error) {
    console.error(`[FAIL] ${exp.load_case} 求解失败：${got.error}`);
    fails++;
    continue;
  }
  check('L' + n, 'deflection_mm', got.responses.deflection_mm, exp.responses.deflection_mm);
  check('L' + n, 'member_stress_MPa', got.responses.member_stress_MPa, exp.responses.member_stress_MPa);
  for (const ec of exp.criteria || []) {
    const gc = (got.criteria || []).find((c) => c.id === ec.id);
    if (!gc) { fails++; rows.push({ case: 'L' + n, metric: ec.id, expected: 'present', got: 'missing', ok: false }); continue; }
    check('L' + n, ec.id + ' ratio', gc.ratio, ec.ratio);
    check('L' + n, ec.id + ' pass', gc.pass ? 1 : 0, ec.pass ? 1 : 0, 'bool');
  }
}

/* 2b. C-3 截面阶梯：同一控制工况，仅换截面 */
const seq = readJson('data/result/c3_iteration_sequence.json');
for (const row of seq.section_ladder || []) {
  const got = solve(seq.load_case, row.section);
  const c3 = (got.criteria || []).find((c) => c.id === 'C-3') || {};
  check(row.section, 'C-3 ratio', c3.ratio, row.ratio);
  check(row.section, 'C-3 pass', c3.pass ? 1 : 0, row.pass ? 1 : 0, 'bool');
}

/* 2c. 统一网格（v2）：生成器 44/155 网格直接交给包内内核复算 */
const meshDoc = readJson('data/model/generated_mesh.json');
const genSolve = (loadCase) => Engine.solve({
  schema_version: '1.0', solver: 'formula', case_id: 'offline-gen-' + loadCase,
  load_case: loadCase, material: { value_kind: 'reference' },
  structure: meshDoc.solver,
  criteria_config: { gamma_m: df.gamma_m, euler_mu: df.euler_mu },
});
for (const n of [1, 2, 3]) {
  const exp = readJson(`data/result/gen_result_level${n}.json`);
  const got = genSolve(exp.load_case);
  if (got.error) {
    console.error(`[FAIL] 统一网格 ${exp.load_case} 求解失败：${got.error}`);
    fails++;
    continue;
  }
  check('G' + n, 'deflection_mm', got.responses.deflection_mm, exp.responses.deflection_mm);
  check('G' + n, 'member_stress_MPa', got.responses.member_stress_MPa, exp.responses.member_stress_MPa);
  for (const ec of exp.criteria || []) {
    const gc = (got.criteria || []).find((c) => c.id === ec.id);
    if (!gc) { fails++; rows.push({ case: 'G' + n, metric: ec.id, expected: 'present', got: 'missing', ok: false }); continue; }
    check('G' + n, ec.id + ' ratio', gc.ratio, ec.ratio);
    check('G' + n, ec.id + ' pass', gc.pass ? 1 : 0, ec.pass ? 1 : 0, 'bool');
  }
}

/* 2d. v3（完成构造：横担锥杆/拉杆 + 横隔斜杆，44/173，3x3） */
const mesh3 = readJson('data/model/generated_mesh_v3.json');
const gen3Solve = (loadCase) => Engine.solve({
  schema_version: '1.0', solver: 'formula', case_id: 'offline-gen3-' + loadCase,
  load_case: loadCase, material: { value_kind: 'reference' },
  structure: mesh3.solver,
  criteria_config: { gamma_m: df.gamma_m, euler_mu: df.euler_mu },
});
for (const n of [1, 2, 3]) {
  const exp = readJson(`data/result/gen3_result_level${n}.json`);
  const got = gen3Solve(exp.load_case);
  if (got.error) {
    console.error(`[FAIL] v3 网格 ${exp.load_case} 求解失败：${got.error}`);
    fails++;
    continue;
  }
  check('H' + n, 'deflection_mm', got.responses.deflection_mm, exp.responses.deflection_mm);
  check('H' + n, 'member_stress_MPa', got.responses.member_stress_MPa, exp.responses.member_stress_MPa);
  for (const ec of exp.criteria || []) {
    const gc = (got.criteria || []).find((c) => c.id === ec.id);
    if (!gc) { fails++; rows.push({ case: 'H' + n, metric: ec.id, expected: 'present', got: 'missing', ok: false }); continue; }
    check('H' + n, ec.id + ' ratio', gc.ratio, ec.ratio);
    check('H' + n, ec.id + ' pass', gc.pass ? 1 : 0, ec.pass ? 1 : 0, 'bool');
  }
}

/* 2e. 赛题包络内混合截面（3x3 控制压杆 / 6x1 受拉杆 / 2x2 其余，44/173） */
const meshMat = readJson('data/model/generated_mesh_v3_mat.json');
const genMatSolve = (loadCase) => Engine.solve({
  schema_version: '1.0', solver: 'formula', case_id: 'offline-genmat-' + loadCase,
  load_case: loadCase, material: { value_kind: 'reference' },
  structure: meshMat.solver,
  criteria_config: { gamma_m: df.gamma_m, euler_mu: df.euler_mu },
});
for (const n of [1, 2, 3]) {
  const exp = readJson(`data/result/gen4_result_level${n}.json`);
  const got = genMatSolve(exp.load_case);
  if (got.error) {
    console.error(`[FAIL] 混合截面 ${exp.load_case} 求解失败：${got.error}`);
    fails++;
    continue;
  }
  check('M' + n, 'deflection_mm', got.responses.deflection_mm, exp.responses.deflection_mm);
  check('M' + n, 'member_stress_MPa', got.responses.member_stress_MPa, exp.responses.member_stress_MPa);
  for (const ec of exp.criteria || []) {
    const gc = (got.criteria || []).find((c) => c.id === ec.id);
    if (!gc) { fails++; rows.push({ case: 'M' + n, metric: ec.id, expected: 'present', got: 'missing', ok: false }); continue; }
    check('M' + n, ec.id + ' ratio', gc.ratio, ec.ratio);
    check('M' + n, ec.id + ' pass', gc.pass ? 1 : 0, ec.pass ? 1 : 0, 'bool');
  }
}

/* ---------- 3. 打印核对表 ---------- */
console.log('\n[1/5] 旧模板 18/56 · 三工况 + 六判据（仅对照，冻结组 v1）');
console.log('-'.repeat(78));
const printRows = (list) => {
  for (const r of list) {
    console.log(
      `${r.ok ? 'PASS' : 'FAIL'}  ${r.case.padEnd(16)} ${r.metric.padEnd(20)} 期望 ${r.expected.padStart(10)}  实算 ${r.got.padStart(10)}`
    );
  }
};
printRows(rows.filter((r) => /^L\d$/.test(r.case)));
console.log('\n[2/5] 旧模板 · C-3 截面阶梯（控制工况 ' + seq.load_case + '）');
console.log('-'.repeat(78));
printRows(rows.filter((r) => !/^[LGHM]\d$/.test(r.case)));
console.log('\n[3/5] 统一网格 v2 ' + meshDoc.counts.nodes + '/' + meshDoc.counts.bars +
  ' · 三工况 + 六判据（44/155，2x2，历史快照，冻结组 v2）');
console.log('-'.repeat(78));
printRows(rows.filter((r) => /^G\d$/.test(r.case)));
console.log('\n[4/5] 统一网格 v3 ' + mesh3.counts.nodes + '/' + mesh3.counts.bars +
  ' · 三工况 + 六判据（44/173，3x3，全 3x3 超用量，仅对照）');
console.log('-'.repeat(78));
printRows(rows.filter((r) => /^H\d$/.test(r.case)));
console.log('\n[5/5] 混合截面 ' + meshMat.counts.nodes + '/' + meshMat.counts.bars +
  ' · 三工况 + 六判据（3x3 控制压杆 / 6x1 受拉 / 2x2 其余，赛题用量内）');
console.log('-'.repeat(78));
printRows(rows.filter((r) => /^M\d$/.test(r.case)));

/* ---------- 4. 结论 ---------- */
console.log('\n' + '='.repeat(78));
if (fails === 0) {
  console.log(`[OK] 共 ${rows.length} 项核对全部通过（容差 5e-4 + 1e-5 相对）。`);
  console.log('     结论：本包内 JSON 与包内内核的复算结果一致，数字可离线复现。');
  console.log('='.repeat(78));
  process.exit(0);
} else {
  console.log(`[FAIL] ${fails} / ${rows.length} 项不通过。若你改过 data/ 或 kernel/，请用原始包重新解压。`);
  console.log('='.repeat(78));
  process.exit(1);
}
