/* server/data/calibrate.js — 原始数据仓与标定管线入口。
 *
 * 铁律：不伪造数据。
 *   - 本模块只对【用户实际上传的】载荷-位移 CSV 做拟合与参数分布统计；
 *   - 未上传数据的参数一律返回 calibrated:false / evidence:'UNCALIBRATED'（未确认）；
 *   - 验证用合成数据（server/verify/calib-check.js）只调纯函数 fitSpecimen/fitElasticSlope，
 *     绝不写入数据仓。
 *
 * CSV 约定（UTF-8，逗号分隔，首行表头）：
 *   specimen_id, load_N, disp_mm        （同一试件多行=一条曲线）
 * 元数据 meta（入库时随附）：{ L_mm, A_mm2, to_failure, label, source }
 *   - L_mm/A_mm2：试件几何（标距/截面），用于 k→E 换算：E = k·L/A；
 *   - to_failure：曲线是否拉至破坏（true 时峰值应力可作强度样本，否则只报下限）。
 *
 * 输出参数分布（calibrate() 聚合全部入库记录）：
 *   E_GPa      —— 弹性段刚度 k=ΔP/Δδ（最小二乘过全部点，r² 报告拟合质量）→ E=k·L/A；
 *   tensile_MPa —— 峰值应力 P_max/A（仅 to_failure 记录；未破坏记录不产生强度样本）。
 * 每条记录带溯源：文件 sha256、保存时间、试件数、点数、拟合方法。
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const DATA_ROOT = process.env.TOWER_DATA_DIR || __dirname; // 部署运行时指向 ${TMPDIR:-/tmp}/tower-data（可写、非持久）
const DATA_DIR = path.join(DATA_ROOT, 'raw');
const CAL_DIR = path.join(DATA_ROOT, 'calibrated');
const RECORDS = path.join(CAL_DIR, 'records.json');

/* ---------------- CSV 解析 ---------------- */
function parseCurveCsv(text) {
  if (typeof text !== 'string' || !text.trim()) throw new Error('CSV 内容为空');
  const lines = text.split(/\r?\n/).map(s => s.trim()).filter(s => s && !s.startsWith('#'));
  if (lines.length < 2) throw new Error('CSV 至少需要表头 + 1 行数据');
  const header = lines[0].split(',').map(s => s.trim().toLowerCase());
  const iSpec = header.indexOf('specimen_id');
  const iLoad = header.indexOf('load_n');
  const iDisp = header.indexOf('disp_mm');
  if (iLoad < 0 || iDisp < 0) throw new Error('CSV 表头必须包含 load_N 与 disp_mm 列（可含 specimen_id）');
  const specimens = new Map();
  for (let li = 1; li < lines.length; li++) {
    const cells = lines[li].split(',').map(s => s.trim());
    const load = Number(cells[iLoad]), disp = Number(cells[iDisp]);
    if (!Number.isFinite(load) || !Number.isFinite(disp))
      throw new Error(`第 ${li + 1} 行 load_N/disp_mm 非数值: "${lines[li]}"`);
    const id = iSpec >= 0 ? (cells[iSpec] || 'default') : 'default';
    if (!specimens.has(id)) specimens.set(id, []);
    specimens.get(id).push({ load_N: load, disp_mm: disp });
  }
  for (const [id, pts] of specimens) {
    if (pts.length < 3) throw new Error(`试件 ${id} 数据点 <3，不足以拟合弹性刚度`);
  }
  return { specimens };
}

/* ---------------- 纯拟合函数（合成数据验证只用这两，不碰数据仓） ---------------- */
/** 最小二乘刚度 k=ΔP/Δδ（过全部点，含截距拟合以吸收位移零偏），返回 k(N/mm)、r²、截距 */
function fitElasticSlope(points) {
  const n = points.length;
  let sx = 0, sy = 0, sxx = 0, sxy = 0, syy = 0;
  for (const p of points) {
    sx += p.disp_mm; sy += p.load_N;
    sxx += p.disp_mm * p.disp_mm; sxy += p.disp_mm * p.load_N; syy += p.load_N * p.load_N;
  }
  const denom = n * sxx - sx * sx;
  if (Math.abs(denom) < 1e-12) throw new Error('位移无变化，无法拟合刚度');
  const k = (n * sxy - sx * sy) / denom;
  const b = (sy - k * sx) / n;
  const ssTot = syy - sy * sy / n;
  const ssRes = points.reduce((s, p) => s + (p.load_N - (k * p.disp_mm + b)) ** 2, 0);
  const r2 = ssTot < 1e-12 ? 1 : 1 - ssRes / ssTot;
  return { k_N_per_mm: k, intercept_N: b, r2, n_points: n };
}
/** 单试件拟合：几何 → E，峰值 → 强度样本（仅 to_failure） */
function fitSpecimen(points, geo, meta = {}) {
  const fit = fitElasticSlope(points);
  const E_MPa = fit.k_N_per_mm * geo.L_mm / geo.A_mm2;
  const peakLoad = Math.max(...points.map(p => p.load_N));
  const peakStress = peakLoad / geo.A_mm2;
  return {
    ...fit, E_MPa, E_GPa: E_MPa / 1000,
    peak_load_N: peakLoad, peak_stress_MPa: peakStress,
    strength_sample_MPa: meta.to_failure ? peakStress : null,
    strength_note: meta.to_failure ? '曲线至破坏，峰值应力作强度样本' : '未声明破坏（to_failure≠true），峰值应力仅为下限，不产生强度样本',
  };
}

/* ---------------- 数据仓 ---------------- */
function loadRecords() {
  try { return JSON.parse(fs.readFileSync(RECORDS, 'utf-8')); }
  catch { return []; }
}
function saveRecords(records) {
  fs.mkdirSync(CAL_DIR, { recursive: true });
  fs.writeFileSync(RECORDS, JSON.stringify(records, null, 2));
}

/** 入库：保存原始 CSV + 拟合记录。opts.dir 供验证沙箱使用（不污染真实仓） */
function ingest(csvText, meta, opts = {}) {
  const dataDir = opts.dataDir || DATA_DIR;
  const recordsPath = opts.recordsPath || RECORDS;
  const geo = { L_mm: Number(meta && meta.L_mm), A_mm2: Number(meta && meta.A_mm2) };
  if (!(geo.L_mm > 0) || !(geo.A_mm2 > 0)) throw new Error('meta 必须提供正数 L_mm 与 A_mm2');
  const { specimens } = parseCurveCsv(csvText);
  const fileHash = crypto.createHash('sha256').update(csvText).digest('hex');
  const savedAt = new Date().toISOString();
  fs.mkdirSync(dataDir, { recursive: true });
  const savedPath = path.join(dataDir, `${fileHash.slice(0, 16)}.csv`);
  fs.writeFileSync(savedPath, csvText, 'utf-8');
  const fits = [];
  for (const [id, pts] of specimens) {
    fits.push({ specimen_id: id, ...fitSpecimen(pts, geo, meta), n_points: pts.length });
  }
  let records;
  try { records = JSON.parse(fs.readFileSync(recordsPath, 'utf-8')); }
  catch { records = []; }
  // 合成/测试来源绝不充当试验数据：只读作诊断，聚合时排除出物理分布
  const evidence = (meta && (meta.synthetic === true || meta.source === 'e2e' || meta.source === 'calib-check'))
    ? 'SYNTHETIC_TEST' : 'PHYSICAL_TEST';
  records.push({
    file_hash: fileHash, saved_at_utc: savedAt, saved_path: path.basename(savedPath),
    meta: { ...meta, L_mm: geo.L_mm, A_mm2: geo.A_mm2 },
    specimens: fits, evidence,
  });
  fs.mkdirSync(path.dirname(recordsPath), { recursive: true });
  fs.writeFileSync(recordsPath, JSON.stringify(records, null, 2));
  return { file_hash: fileHash, saved_path: savedPath, saved_at_utc: savedAt, evidence, specimens: fits };
}

/** 聚合入库记录 → 参数分布。物理分布只统计 evidence==='PHYSICAL_TEST' 的记录；
 *  合成/测试记录（SYNTHETIC_TEST）单列诊断统计，绝不进入物理分布（无数据参数返回未标定状态，绝不编造） */
function calibrate(opts = {}) {
  const recordsPath = opts.recordsPath || RECORDS;
  let records = [];
  try { records = JSON.parse(fs.readFileSync(recordsPath, 'utf-8')); }
  catch { records = []; }
  const eSamples = [], strengthSamples = [];
  const synthE = [], synthStrength = [];
  for (const rec of records) {
    const synthetic = rec.evidence === 'SYNTHETIC_TEST';
    for (const s of rec.specimens) {
      if (Number.isFinite(s.E_GPa)) (synthetic ? synthE : eSamples).push({ value: s.E_GPa, specimen: s.specimen_id, file: rec.file_hash.slice(0, 16) });
      if (Number.isFinite(s.strength_sample_MPa)) (synthetic ? synthStrength : strengthSamples).push({ value: s.strength_sample_MPa, specimen: s.specimen_id, file: rec.file_hash.slice(0, 16) });
    }
  }
  const stats = (samples) => {
    const vals = samples.map(s => s.value);
    const n = vals.length;
    const mean = vals.reduce((a, b) => a + b, 0) / n;
    const std = n > 1 ? Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)) : 0;
    return { n, mean, std, cov: mean !== 0 ? std / mean : null,
      min: Math.min(...vals), max: Math.max(...vals), samples };
  };
  const nSynthetic = records.filter(r => r.evidence === 'SYNTHETIC_TEST').length;
  return {
    generated_at_utc: new Date().toISOString(),
    n_records: records.length,
    n_synthetic_excluded: nSynthetic,
    params: {
      E_GPa: eSamples.length >= 2
        ? { calibrated: true, evidence: 'PHYSICAL_TEST', method: '每试件最小二乘刚度 k → E=k·L/A，跨试件统计', ...stats(eSamples) }
        : { calibrated: false, evidence: 'UNCALIBRATED', n_samples: eSamples.length,
            note: '有效物理试件 <2，无法给出分布；维持建模假定 E_GPa=6.0（未标定）' },
      tensile_MPa: strengthSamples.length >= 2
        ? { calibrated: true, evidence: 'PHYSICAL_TEST', method: '破坏曲线峰值应力 P_max/A 统计', ...stats(strengthSamples) }
        : { calibrated: false, evidence: 'UNCALIBRATED', n_samples: strengthSamples.length,
            note: '未收到 to_failure=true 的破坏试验数据；维持参考值 60MPa（未标定，不得作设计值）' },
    },
    synthetic_diagnostic: {
      note: '合成/测试记录（e2e、synthetic 标记）不构成试验依据，仅供管线诊断',
      n_records: nSynthetic,
      E_GPa: synthE.length ? stats(synthE) : null,
      tensile_MPa: synthStrength.length ? stats(synthStrength) : null,
    },
    records: records.map(r => ({ file_hash: r.file_hash, saved_at_utc: r.saved_at_utc, saved_path: r.saved_path,
      meta: r.meta, n_specimens: r.specimens.length, evidence: r.evidence })),
  };
}

/** 状态摘要（供 API/报告） */
function status(opts = {}) {
  const c = calibrate(opts);
  return {
    n_records: c.n_records,
    n_synthetic_excluded: c.n_synthetic_excluded,
    E_GPa: c.params.E_GPa.calibrated ? { calibrated: true, mean: c.params.E_GPa.mean, std: c.params.E_GPa.std, n: c.params.E_GPa.n }
      : { calibrated: false, note: c.params.E_GPa.note },
    tensile_MPa: c.params.tensile_MPa.calibrated ? { calibrated: true, mean: c.params.tensile_MPa.mean, std: c.params.tensile_MPa.std, n: c.params.tensile_MPa.n }
      : { calibrated: false, note: c.params.tensile_MPa.note },
    synthetic_diagnostic: c.synthetic_diagnostic,
    policy: '只统计实际上传的试验数据（SYNTHETIC_TEST 记录一律排除）；未上传参数保持 UNCALIBRATED（未确认）；合成数据永不充当试验数据；云端运行时数据仓位于临时目录（TOWER_DATA_DIR），重启/重新部署后清空',
  };
}

module.exports = { parseCurveCsv, fitElasticSlope, fitSpecimen, ingest, calibrate, status, DATA_DIR, CAL_DIR };
