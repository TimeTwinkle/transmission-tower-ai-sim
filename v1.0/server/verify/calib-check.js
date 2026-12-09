/* server/verify/calib-check.js — 原始数据仓与标定管线验证。
 *
 * 硬门：
 *   G1 估计器回收：合成载荷-位移曲线（已知 E_true，带确定性噪声）→ fitSpecimen 回收 E ≤2%；
 *      —— 合成数据只过纯拟合函数，用于验证估计器本身，不构成试验数据；
 *   G2 空仓诚实性：无入库记录时一切参数必须 calibrated:false / UNCALIBRATED（不得编造）；
 *   G3 沙箱入库溯源：入库记录带 sha256/时间/拟合 r²，且真实数据仓不被验证运行污染；
 *   G4 坏输入显式拒绝：缺列/非数值 CSV 抛出明确错误（不得静默 NaN）；
 *   G5 破坏语义：to_failure≠true 的曲线不产生强度样本（不得凭未破坏曲线编造强度）。
 * 结果写 server/verify/results/calib-latest.json；硬门不过退出码 1。
 */
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseCurveCsv, fitSpecimen, fitElasticSlope, ingest, calibrate, status, DATA_DIR, CAL_DIR } = require('../data/calibrate');

function makeRng(seed) {
  let s = (seed >>> 0) || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

function main() {
  const gates = [];
  const cases = [];

  // —— 真实数据仓状态快照（G3 用：验证运行不得污染） ——
  const realRecords = path.join(CAL_DIR, 'records.json');
  const snapshot = () => {
    try { return fs.readFileSync(realRecords, 'utf-8'); }
    catch { return null; }
  };
  const before = snapshot();

  /* G1 估计器回收（合成数据，纯函数路径） */
  {
    const E_true_MPa = 6000, L = 300, A = 9;
    const k_true = E_true_MPa * A / L; // 180 N/mm
    const rng = makeRng(20240517);
    const points = [];
    for (let d = 0; d <= 0.30 + 1e-9; d += 0.02) {
      const noise = (rng() * 2 - 1) * 0.02; // ±2% 荷载噪声（确定性种子）
      points.push({ load_N: k_true * d * (1 + noise), disp_mm: Number(d.toFixed(6)) });
    }
    const fit = fitElasticSlope(points);
    const E_hat = fit.k_N_per_mm * L / A;
    const err = Math.abs(E_hat - E_true_MPa) / E_true_MPa;
    gates.push({ id: 'G1_estimator_recovery', name: '合成曲线回收 E_true=6000MPa（≤2%，含 ±2% 噪声）', tol: 0.02, actual: err,
      pass: err <= 0.02 && fit.r2 > 0.99,
      rationale: '验证最小二乘刚度→E 换算的估计器本身；合成数据仅过纯函数，不入库、不作为试验依据',
      evidence_level: 'CLOSED_FORM' });
    cases.push({ id: 'G1', name: '估计器回收（合成数据，声明非试验）', synthetic: true,
      E_true_MPa, k_true_N_per_mm: k_true, n_points: points.length, fit, E_hat_MPa: E_hat, rel_err: err });
  }

  /* G2 空仓诚实性 */
  {
    const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'calib-empty-'));
    const c = calibrate({ recordsPath: path.join(sandbox, 'records.json') });
    const honest = !c.params.E_GPa.calibrated && c.params.E_GPa.evidence === 'UNCALIBRATED'
      && !c.params.tensile_MPa.calibrated && c.params.tensile_MPa.evidence === 'UNCALIBRATED';
    gates.push({ id: 'G2_empty_honesty', name: '空仓时全部参数 calibrated:false / UNCALIBRATED（不编造）', tol: 0, actual: honest ? 0 : 1,
      pass: honest, rationale: '未确认就是未确认——无实物数据时禁止输出任何"已标定"结论',
      evidence_level: 'CLOSED_FORM' });
    cases.push({ id: 'G2', name: '空仓诚实性', params_at_empty: c.params });
  }

  /* G3 沙箱入库溯源 + 合成排除 + 真实仓不被污染 */
  {
    const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'calib-ingest-'));
    const csv = ['specimen_id,load_N,disp_mm'];
    const rng = makeRng(777);
    for (const sid of ['S1', 'S2', 'S3']) {
      for (let d = 0; d <= 0.30 + 1e-9; d += 0.02) {
        const noise = (rng() * 2 - 1) * 0.02;
        csv.push(`${sid},${(180 * d * (1 + noise)).toFixed(6)},${d.toFixed(6)}`);
      }
    }
    const rec = ingest(csv.join('\n'), { L_mm: 300, A_mm2: 9, to_failure: true, label: '合成校验', source: 'calib-check' },
      { dataDir: path.join(sandbox, 'raw'), recordsPath: path.join(sandbox, 'records.json') });
    const c = calibrate({ recordsPath: path.join(sandbox, 'records.json') });
    const provenanceOk = /^[0-9a-f]{64}$/.test(rec.file_hash) && !!rec.saved_at_utc
      && rec.specimens.length === 3 && rec.specimens.every(s => s.r2 > 0.99 && Number.isFinite(s.E_GPa));
    // 合成记录必须标 SYNTHETIC_TEST 且被排除出物理分布；诊断统计中仍可复算（管线数学验证）
    const tagged = rec.evidence === 'SYNTHETIC_TEST' && c.n_synthetic_excluded === 1;
    const excludedFromPhysical = !c.params.E_GPa.calibrated && !c.params.tensile_MPa.calibrated;
    const diagnosticOk = c.synthetic_diagnostic.E_GPa && c.synthetic_diagnostic.E_GPa.n === 3
      && Math.abs(c.synthetic_diagnostic.E_GPa.mean - 6) < 0.15;
    const after = snapshot();
    const untouched = before === after;
    gates.push({ id: 'G3_sandbox_provenance', name: '沙箱入库溯源完整（sha256/时间/r²）且合成记录标 SYNTHETIC_TEST', tol: 0,
      actual: provenanceOk && tagged ? 0 : 1, pass: provenanceOk && tagged,
      rationale: '标定结论必须可溯源到具体文件与拟合质量；合成数据必须显式标记',
      evidence_level: 'PHYSICAL_TEST' });
    gates.push({ id: 'G3b_synthetic_excluded', name: '合成记录被排除出物理分布（params 保持 UNCALIBRATED，诊断统计单列）', tol: 0,
      actual: excludedFromPhysical && diagnosticOk ? 0 : 1, pass: excludedFromPhysical && diagnosticOk,
      rationale: '合成数据绝不充当试验数据：物理分布只统计真实上传；诊断通道保留以验证拟合数学',
      evidence_level: 'CLOSED_FORM' });
    gates.push({ id: 'G3c_warehouse_untouched', name: '验证运行不污染真实数据仓（records.json 前后一致）', tol: 0, actual: untouched ? 0 : 1,
      pass: untouched, rationale: '验证沙箱与真实仓隔离',
      evidence_level: 'CLOSED_FORM' });
    cases.push({ id: 'G3', name: '沙箱入库溯源 + 合成排除（合成 CSV，仅入沙箱）', synthetic: true,
      file_hash: rec.file_hash, n_specimens: rec.specimens.length, record_evidence: rec.evidence,
      physical_params: c.params, synthetic_diagnostic: c.synthetic_diagnostic,
      real_warehouse_untouched: untouched });
  }

  /* G3d 物理路径闭环（沙箱）：非合成来源 → PHYSICAL_TEST → params 聚合出分布 */
  {
    const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'calib-phys-'));
    const csv = ['specimen_id,load_N,disp_mm'];
    const rng = makeRng(31415);
    for (const sid of ['P1', 'P2', 'P3']) {
      for (let d = 0; d <= 0.30 + 1e-9; d += 0.02) {
        const noise = (rng() * 2 - 1) * 0.02;
        csv.push(`${sid},${(180 * d * (1 + noise)).toFixed(6)},${d.toFixed(6)}`);
      }
    }
    const rec = ingest(csv.join('\n'), { L_mm: 300, A_mm2: 9, to_failure: true, label: '试验室演示', source: 'lab' },
      { dataDir: path.join(sandbox, 'raw'), recordsPath: path.join(sandbox, 'records.json') });
    const c = calibrate({ recordsPath: path.join(sandbox, 'records.json') });
    const ok = rec.evidence === 'PHYSICAL_TEST' && c.params.E_GPa.calibrated && c.params.E_GPa.n === 3
      && c.params.tensile_MPa.calibrated && Math.abs(c.params.E_GPa.mean - 6) < 0.15;
    gates.push({ id: 'G3d_physical_path', name: '物理路径闭环（沙箱）：非合成来源 → PHYSICAL_TEST → ≥2 试件聚合出分布', tol: 0, actual: ok ? 0 : 1,
      pass: ok, rationale: '真实上传的聚合路径必须闭环（同一 stats 代码路径，仅证据标签不同）',
      evidence_level: 'PHYSICAL_TEST' });
    cases.push({ id: 'G3d', name: '物理路径闭环（沙箱）', record_evidence: rec.evidence,
      params: { E_GPa: { mean: c.params.E_GPa.mean, n: c.params.E_GPa.n }, tensile_MPa: { mean: c.params.tensile_MPa.mean, n: c.params.tensile_MPa.n } } });
  }

  /* G4 坏输入显式拒绝 */
  {
    const errors = [];
    try { parseCurveCsv('load_N,disp_mm\n1,0.1\nabc,0.2'); } catch (e) { errors.push(e.message); }
    try { parseCurveCsv('foo,bar\n1,2'); } catch (e) { errors.push(e.message); }
    try { parseCurveCsv('specimen_id,load_N,disp_mm\nS1,1,0.1'); } catch (e) { errors.push(e.message); } // 点数 <3
    const ok = errors.length === 3 && errors.every(m => typeof m === 'string' && m.length > 0);
    gates.push({ id: 'G4_bad_input_rejected', name: '缺列/非数值/点数不足的 CSV 全部显式报错（无静默 NaN）', tol: 0, actual: ok ? 0 : 1,
      pass: ok, rationale: '坏数据必须被明确拒绝并给出原因，不得悄悄产生 NaN 拟合',
      evidence_level: 'CLOSED_FORM' });
    cases.push({ id: 'G4', name: '坏输入拒绝', error_messages: errors });
  }

  /* G5 破坏语义 */
  {
    const pts = [];
    for (let d = 0; d <= 0.3; d += 0.02) pts.push({ load_N: 180 * d, disp_mm: d });
    const noFail = fitSpecimen(pts, { L_mm: 300, A_mm2: 9 }, { to_failure: false });
    const withFail = fitSpecimen(pts, { L_mm: 300, A_mm2: 9 }, { to_failure: true });
    const ok = noFail.strength_sample_MPa === null && Number.isFinite(withFail.strength_sample_MPa);
    gates.push({ id: 'G5_failure_semantics', name: '未声明破坏的曲线不产生强度样本（to_failure≠true → null）', tol: 0, actual: ok ? 0 : 1,
      pass: ok, rationale: '峰值应力≠强度：未破坏试验只给下限，不得当强度样本使用',
      evidence_level: 'CLOSED_FORM' });
    cases.push({ id: 'G5', name: '破坏语义', no_failure: { peak_stress_MPa: noFail.peak_stress_MPa, strength_sample: noFail.strength_sample_MPa },
      with_failure: { peak_stress_MPa: withFail.peak_stress_MPa, strength_sample: withFail.strength_sample_MPa } });
  }

  const allPass = gates.every(g => g.pass);
  const report = {
    suite: 'calibration_pipeline',
    generated_at: new Date().toISOString(),
    node: process.version,
    policy: '只统计实际上传的试验数据；合成数据只验估计器、绝不入库；未上传参数保持 UNCALIBRATED',
    warehouse_status: status(),
    gates, cases, all_pass: allPass,
  };
  const dir = path.join(__dirname, 'results');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'calib-latest.json'), JSON.stringify(report, null, 2));

  for (const g of gates) console.log((g.pass ? 'PASS ' : 'FAIL ') + `${g.id}  ${g.name}  actual=${Number(g.actual).toExponential(3)} tol=${g.tol}`);
  const g1 = cases.find(c => c.id === 'G1');
  console.log(`G1 估计器回收: E_hat=${g1.E_hat_MPa.toFixed(2)}MPa vs E_true=${g1.E_true_MPa}（rel_err=${g1.rel_err.toExponential(2)}, r²=${g1.fit.r2.toFixed(6)}）`);
  const ws = report.warehouse_status;
  console.log(`真实仓状态: 记录数=${ws.n_records} | E_GPa=${ws.E_GPa.calibrated ? '已标定 n=' + ws.E_GPa.n : '未标定'} | tensile_MPa=${ws.tensile_MPa.calibrated ? '已标定 n=' + ws.tensile_MPa.n : '未标定'}`);
  console.log('报告:', 'server/verify/results/calib-latest.json');
  process.exit(allPass ? 0 : 1);
}

main();
