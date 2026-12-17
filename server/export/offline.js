/* offline.js — 离线证据包（数据驱动 · 从案例注册表当前案例打包）
 * ---------------------------------------------------------------------
 * 2026-12-18 重写：旧实现依赖已归档的 data/param/criteria_frozen*.json（必 409）。
 * 新实现直接打包注册表里的当前案例（values / load_cases / derived_params / 原文文本）+
 * 参考材料/判据 + 同一份计算内核 + 零依赖 rerun.js，断网可复算并与包内快照逐项比对。
 * 换案例只换 caseId 参数，不改本文件。
 * ===================================================================== */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { buildZip } = require('./zip.js');

const ROOT = path.resolve(__dirname, '..', '..');
const DATA = path.join(ROOT, 'server', 'data');

function readJson(file, dflt) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return dflt; }
}
function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }
function num(v, n = 4) { return v == null || v === '' || !Number.isFinite(Number(v)) ? '—' : Number(v).toFixed(n); }

/* 与 rerun.js 完全同一份计算请求体（打包时算 expected 用同一构造，保证可复现） */
function buildSolveBody(caseValues, loadCase, materialRef, criteriaDoc) {
  const df = (criteriaDoc && criteriaDoc.design_factors) || {};
  const as = (criteriaDoc && criteriaDoc.assumptions) || {};
  const dv = caseValues.design_values || {};
  const r = materialRef.reference || {};
  return {
    schema_version: '1.0',
    case_id: 'offline-rerun',
    solver: 'formula',
    structure: { preset: 'transmission_tower', design_variables: dv },
    material: {
      E_GPa: r.E_GPa, tensile_MPa: r.tensile_MPa, compressive_MPa: r.compressive_MPa,
      density_g_cm3: r.density_g_cm3, value_kind: 'reference', system: r.system || 'bamboo_custom',
    },
    criteria_config: {
      gamma_m: df.gamma_m, euler_mu: df.euler_mu, gamma_R: df.gamma_m,
      screw_count: dv.screw_count, screws_per_foot: dv.screw_count,
      screw_pullout_N: as.screw_pullout_N, overturn_FS_min: df.fs_overturn_req,
      deflection_ratio_den: df.deflection_ratio_den,
      glue_shear_MPa: as.glue_shear_MPa, glue_area_mm2: as.glue_area_mm2,
      criteria: [],
    },
    custom_loads: { kg_left: loadCase.kg_left, kg_right: loadCase.kg_right, hold_s: loadCase.hold_s || 10, label: loadCase.label || loadCase.case_id },
  };
}

function loadKernelInNode(kernelPath) {
  const prev = global.window;
  const sandbox = {};
  global.window = sandbox;
  try {
    delete require.cache[require.resolve(kernelPath)];
    require(kernelPath);
  } finally {
    if (prev === undefined) delete global.window;
    else global.window = prev;
  }
  if (!sandbox.Engine || typeof sandbox.Engine.solve !== 'function') throw new Error('内核加载失败：未导出 Engine.solve');
  return sandbox.Engine;
}

const RERUN_TEMPLATE = `/* rerun.js — 离线重跑核对脚本（零依赖，Node >= 18；断网可跑）
 * 1) 按 manifest.json 校验每个文件 SHA-256
 * 2) 用包内 kernel/engine.js 对 case/load_cases.json 逐工况复算
 * 3) 与 manifest.json#expected 逐项比对（相对容差 1e-6）
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = __dirname;
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

function loadKernel() {
  const prev = global.window;
  const sandbox = {};
  global.window = sandbox;
  try { require(path.join(ROOT, 'kernel', 'engine.js')); }
  finally { if (prev === undefined) delete global.window; else global.window = prev; }
  if (!sandbox.Engine || typeof sandbox.Engine.solve !== 'function') throw new Error('内核加载失败');
  return sandbox.Engine;
}

function buildSolveBody(caseValues, loadCase, materialRef, criteriaDoc) {
  const df = (criteriaDoc && criteriaDoc.design_factors) || {};
  const as = (criteriaDoc && criteriaDoc.assumptions) || {};
  const dv = caseValues.design_values || {};
  const r = materialRef.reference || {};
  return {
    schema_version: '1.0', case_id: 'offline-rerun', solver: 'formula',
    structure: { preset: 'transmission_tower', design_variables: dv },
    material: { E_GPa: r.E_GPa, tensile_MPa: r.tensile_MPa, compressive_MPa: r.compressive_MPa, density_g_cm3: r.density_g_cm3, value_kind: 'reference', system: r.system || 'bamboo_custom' },
    criteria_config: {
      gamma_m: df.gamma_m, euler_mu: df.euler_mu, gamma_R: df.gamma_m,
      screw_count: dv.screw_count, screws_per_foot: dv.screw_count,
      screw_pullout_N: as.screw_pullout_N, overturn_FS_min: df.fs_overturn_req,
      deflection_ratio_den: df.deflection_ratio_den,
      glue_shear_MPa: as.glue_shear_MPa, glue_area_mm2: as.glue_area_mm2,
      criteria: [],
    },
    custom_loads: { kg_left: loadCase.kg_left, kg_right: loadCase.kg_right, hold_s: loadCase.hold_s || 10, label: loadCase.label || loadCase.case_id },
  };
}

(function main() {
  const manifest = readJson('manifest.json');
  let ok = true;
  /* 1) 完整性 */
  for (const e of manifest.entries) {
    const p = path.join(ROOT, e.name);
    if (!fs.existsSync(p)) { console.log('[FAIL] 缺文件 ' + e.name); ok = false; continue; }
    const buf = fs.readFileSync(p);
    if (buf.length !== e.bytes || sha(buf) !== e.sha256) { console.log('[FAIL] SHA-256 不一致 ' + e.name); ok = false; }
  }
  if (ok) console.log('[OK] 文件完整性 ' + manifest.entries.length + ' 个');
  /* 2) 复算 */
  const Engine = loadKernel();
  const values = readJson('case/values.json');
  const loads = readJson('case/load_cases.json').load_cases || [];
  const mat = readJson('reference/materials.json');
  const crit = readJson('reference/criteria.json');
  const expected = manifest.expected || {};
  const eq = (a, b, rel = 1e-6, abs = 1e-9) => {
    if (a == null && b == null) return true;
    if (a == null || b == null || !Number.isFinite(Number(a)) || !Number.isFinite(Number(b))) return false;
    const x = Number(a), y = Number(b);
    return Math.abs(x - y) <= Math.max(abs, rel * Math.max(Math.abs(x), Math.abs(y)));
  };
  let checks = 0;
  for (const lc of loads) {
    const key = lc.case_id || ('level' + lc.level);
    const r = Engine.solve(buildSolveBody(values, lc, mat, crit));
    const exp = expected[key];
    if (r.error) { console.log('[FAIL] ' + key + ' 求解失败：' + r.error); ok = false; continue; }
    const defl = r.responses && r.responses.deflection_mm;
    const stress = r.responses && r.responses.member_stress_MPa;
    const rowOk = exp && eq(defl, exp.deflection_mm) && eq(stress, exp.member_stress_MPa);
    checks += 2;
    console.log((rowOk ? '[OK] ' : '[FAIL] ') + key + ' 位移 ' + (defl == null ? '—' : Number(defl).toFixed(4)) + ' mm · 应力 ' + (stress == null ? '—' : Number(stress).toFixed(4)) + ' MPa');
    if (!rowOk) ok = false;
    for (const c of (r.criteria || [])) {
      const ec = exp && exp.criteria && exp.criteria[c.id];
      const same = ec ? eq(c.ratio, ec.ratio, 1e-6) : true;
      checks += 1;
      if (!same) { console.log('[FAIL] ' + key + ' ' + c.id + ' ratio ' + c.ratio + ' ≠ ' + ec.ratio); ok = false; }
    }
  }
  console.log(ok ? ('[OK] 全部通过（' + checks + ' 项核对）') : '[FAIL] 存在不一致项');
  process.exit(ok ? 0 : 1);
})();
`;

function buildOfflinePackage(caseId) {
  const registry = require('../core/case-registry.js');
  const c = registry.getCase(caseId || null, ROOT);
  if (!c) throw new Error('案例不存在：' + String(caseId || '(registry empty)'));
  const dir = path.join(DATA, 'cases', c.id);
  const valuesPath = path.join(dir, (c.files && c.files.values) || 'values.json');
  const loadsPath = path.join(dir, (c.files && c.files.load_cases) || 'load_cases.json');
  const derivedPath = path.join(dir, (c.files && c.files.derived_params) || 'derived_params.json');
  const valuesBuf = fs.readFileSync(valuesPath);
  const loadsBuf = fs.readFileSync(loadsPath);
  const derivedBuf = fs.existsSync(derivedPath) ? fs.readFileSync(derivedPath) : Buffer.from('{}\n', 'utf8');
  const matBuf = fs.readFileSync(path.join(DATA, 'reference', 'materials.json'));
  const critBuf = fs.readFileSync(path.join(DATA, 'reference', 'criteria.json'));
  const kernelBuf = fs.readFileSync(path.join(ROOT, 'server', 'kernel', 'engine.js'));

  const values = JSON.parse(valuesBuf.toString('utf8'));
  const loads = JSON.parse(loadsBuf.toString('utf8')).load_cases || [];
  const matRef = JSON.parse(matBuf.toString('utf8'));
  const critDoc = JSON.parse(critBuf.toString('utf8'));

  /* 打包时用同一份内核实算 expected，供 rerun.js 逐项比对 */
  const Engine = loadKernelInNode(path.join(ROOT, 'server', 'kernel', 'engine.js'));
  const expected = {};
  for (const lc of loads) {
    const key = lc.case_id || ('level' + lc.level);
    const r = Engine.solve(buildSolveBody(values, lc, matRef, critDoc));
    if (r && r.error) throw new Error('打包复算失败（' + key + '）：' + r.error);
    expected[key] = {
      label: lc.label || key,
      kg_left: lc.kg_left, kg_right: lc.kg_right,
      deflection_mm: r.responses ? r.responses.deflection_mm : null,
      member_stress_MPa: r.responses ? r.responses.member_stress_MPa : null,
      criteria: Object.fromEntries((r.criteria || []).map((x) => [x.id, { ratio: x.ratio, pass: x.pass, name: x.name || '' }])),
    };
  }

  const entries = [];
  const add = (name, data) => {
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
    entries.push({ name, data: buf, bytes: buf.length, sha256: sha256(buf) });
  };
  add('case/values.json', valuesBuf);
  add('case/load_cases.json', loadsBuf);
  add('case/derived_params.json', derivedBuf);
  add('reference/materials.json', matBuf);
  add('reference/criteria.json', critBuf);
  add('kernel/engine.js', kernelBuf);
  add('rerun.js', RERUN_TEMPLATE);

  const rowLines = Object.entries(expected).map(([k, v]) =>
    `| ${k} | ${v.label} | ${num(v.deflection_mm)} | ${num(v.member_stress_MPa)} | ${(v.criteria['C-3'] || {}).ratio != null ? num(v.criteria['C-3'].ratio) : '—'} |`).join('\n');
  const readme = `# ${c.name} · 离线证据包

- 案例：\`${c.id}\`（结构类型 ${c.structure_type_label || c.structure_type}）
- 数据源：\`server/data/cases/${c.id}/\`（values / load_cases / derived_params）
- 生成时间（UTC）：${new Date().toISOString()}
- 唯一依赖：Node.js ≥ 18（不需要 npm install，不需要联网）

## 30 秒上手

\`\`\`
node rerun.js
\`\`\`

最后一行 \`[OK] 全部通过\` 表示：包内文件 SHA-256 一致，且用包内内核（与线上 \`/api/solve\` 同一份代码）
按 \`case/values.json\` + \`case/load_cases.json\` + \`reference/*\` 逐工况复算的数字与 \`manifest.json#expected\` 逐项一致。

## 包内工况结果（打包时实算快照）

| 工况 key | 说明 | 位移 mm | 最大应力 MPa | C-3 比值 |
|---|---|---|---|---|
${rowLines}

## 包内文件

| 路径 | 内容 |
|---|---|
| \`case/values.json\` | 案例包络 / 约束 / 设计取值 |
| \`case/load_cases.json\` | 案例荷载工况 |
| \`case/derived_params.json\` | 反推参数 |
| \`reference/materials.json\` | 材料参考值 |
| \`reference/criteria.json\` | 判据定义与分项系数 |
| \`kernel/engine.js\` | 计算内核（直接刚度法 + 判据） |
| \`rerun.js\` | 离线重跑核对脚本 |
| \`manifest.json\` | 每个文件的 SHA-256 / 字节数 + 期望结果快照 |

## 局限

参考材料值与判据示例系数未做构件级试验标定；数值反映结构趋势，不构成验算结论。
`;
  add('README.md', readme);

  const manifest = {
    package: 'tower-evidence-offline',
    version: '2.0-data-driven',
    case_id: c.id,
    case_name: c.name,
    structure_type: c.structure_type,
    generated_at_utc: new Date().toISOString(),
    node_requirement: '>=18',
    how_to_run: 'node rerun.js',
    expected,
    entries: entries.map((e) => ({ name: e.name, bytes: e.bytes, sha256: e.sha256 })),
  };
  return buildZip(entries.concat([{ name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8') }]));
}

module.exports = { buildOfflinePackage };
