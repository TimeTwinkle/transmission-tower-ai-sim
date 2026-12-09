/* server/verify/uncertainty.js — 不确定性量化（UQ）验证套件：蒙特卡洛传播 + Morris 筛选 + 可靠指标 β。
 *
 * 原则（深度版）：
 *   - 一切输入分布均为工程假定（未经实物标定），证据等级 UNCALIBRATED；
 *     β/分位数只反映"假定分布下的模型响应"，不代表实物可靠度——报告中逐条标注。
 *   - 输出全部为区间/分带（分位数带、Wilson 置信带、FORM 点估计+MC 交叉），禁止二值判定。
 *   - 全部随机数由确定性种子（xorshift32 + Box-Muller）产生，可复现。
 *
 * 验证链：
 *   U0 β 估计器验证：解析正态极限状态 g=R−S，β_exact=(μR−μS)/√(σR²+σS²)；
 *      MC（Wilson CI）与 FORM（HL-RF）双估计器对照解析值；
 *   U1 线性传播验证：单杆 δ=FL/(EA) 过产品内核，MC 均值/标准差 vs δ 法一阶传播解析式；
 *   U2 产品模型（预设塔 level2 荷载）：MC 响应分位带 + Morris μ*筛选（vs 物理灵敏度排序）+
 *      三个极限状态（强度/使用/稳定筛查）的 β 分带 + FORM/MC 估计器交叉。
 * 结果写 server/verify/results/uncertainty-latest.json；硬门不过退出码 1。
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { SECTIONS, G_MS2, MATERIAL_REFERENCE, FIXED_ENVELOPE } = require('../core/schema');

const E_MEAN = MATERIAL_REFERENCE.E_GPa;      // 6.0 GPa（未标定参考值）
const I_MIN = SECTIONS['3x3'].I_min_mm4;      // 6.75 mm⁴
const A_MM2 = SECTIONS['3x3'].A_mm2;
const KG_LEFT = 4, KG_RIGHT = 2;              // level2_6kg_asym
const hashOf = (x) => crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex').slice(0, 16);

/* ---------------- 随机数与统计（确定性种子） ---------------- */
function makeRng(seed) {
  let s = (seed >>> 0) || 1;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}
function makeRandn(seed) {
  const u = makeRng(seed);
  return () => {
    let a = u(); if (a < 1e-12) a = 1e-12;
    const b = u();
    return Math.sqrt(-2 * Math.log(a)) * Math.cos(2 * Math.PI * b);
  };
}
/** 截断正态：|z|≤4（避免 Morris 网格端点 z≈±7 产生负荷载/负强度等非物理值；对 MC 分布影响 <1e-4） */
const clipZ = (z) => Math.max(-4, Math.min(4, z));
/** 标准正态 CDF（A&S 7.1.26 erf 近似，|ε|≤1.5e-7） */
function Phi(z) {
  const x = z / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * Math.abs(x));
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return z >= 0 ? 0.5 * (1 + y) : 0.5 * (1 - y);
}
/** 标准正态分位函数（Acklam 有理逼近，|err|<1.15e-9） */
function PhiInv(p) {
  const pc = Math.min(1 - 1e-12, Math.max(1e-12, p));
  const a = [-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02, 1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00];
  const b = [-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02, 6.680131188771972e+01, -1.328068155288572e+01];
  const c = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e+00, -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00];
  const d = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e+00, 3.754408661907416e+00];
  const pl = 0.02425;
  if (pc < pl) {
    const q = Math.sqrt(-2 * Math.log(pc));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (pc > 1 - pl) {
    const q = Math.sqrt(-2 * Math.log(1 - pc));
    return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  const q = pc - 0.5, r = q * q;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}
/** Wilson 二项比例置信区间（默认 95%） */
function wilsonCI(k, n, z = 1.959964) {
  if (n === 0) return [0, 1];
  const p = k / n, z2 = z * z;
  const denom = 1 + z2 / n;
  const center = (p + z2 / (2 * n)) / denom;
  const half = (z / denom) * Math.sqrt(p * (1 - p) / n + z2 / (4 * n * n));
  return [Math.max(0, center - half), Math.min(1, center + half)];
}
function quantile(sortedAsc, p) {
  const n = sortedAsc.length;
  const idx = p * (n - 1);
  const lo = Math.floor(idx), hi = Math.ceil(idx);
  return sortedAsc[lo] + (sortedAsc[hi] - sortedAsc[lo]) * (idx - lo);
}
function meanStd(arr) {
  const m = arr.reduce((s, x) => s + x, 0) / arr.length;
  const v = arr.reduce((s, x) => s + (x - m) ** 2, 0) / (arr.length - 1);
  return { mean: m, std: Math.sqrt(v) };
}
/** 失效计数 → β 区间（p_f 的 Wilson CI 反演；k=0 或 k=N 时为单侧带，开侧以 ±Infinity 表示，JSON 中呈 null） */
function betaBand(k, n) {
  const [plo, phi] = wilsonCI(k, n);
  return {
    beta_hat: -PhiInv(k === 0 ? 0.5 / n : k === n ? 1 - 0.5 / n : k / n),
    beta_lo: phi >= 1 ? -Infinity : -PhiInv(phi),
    beta_hi: plo <= 0 ? Infinity : -PhiInv(plo),
    one_sided: k === 0 || k === n,
    p_f: k / n, p_f_ci: [plo, phi],
  };
}

/* ---------------- FORM（HL-RF） ---------------- */
function formHLRF(g, mu, sigma, opts = {}) {
  const k = mu.length;
  const gx = (u) => g(mu.map((m, i) => m + sigma[i] * u[i]));
  const h = opts.fdStep || 1e-4;
  let u = new Array(k).fill(0), beta = 0;
  const maxIter = opts.maxIter || 100;
  for (let iter = 0; iter < maxIter; iter++) {
    const g0 = gx(u);
    const grad = [];
    for (let i = 0; i < k; i++) {
      const up = u.slice(); up[i] += h;
      const um = u.slice(); um[i] -= h;
      grad.push((gx(up) - gx(um)) / (2 * h));
    }
    const gn = Math.sqrt(grad.reduce((s, x) => s + x * x, 0));
    if (!(gn > 0)) return { ok: false, reason: '梯度为零/NaN', beta, iterations: iter };
    const alpha = grad.map(x => x / gn);
    const alphaDotU = alpha.reduce((s, a, i) => s + a * u[i], 0);
    const betaNew = alphaDotU - g0 / gn;
    u = alpha.map(a => a * betaNew);
    if (Math.abs(betaNew - beta) < (opts.tol || 1e-9)) {
      // 约定 β = −Φ⁻¹(P_f)：迭代坐标沿 +∇g 方向，失效域在 −∇g 侧
      // → P_f ≈ Φ(betaNew)，β = −betaNew（均值点失效时 β 为负，符合约定）
      return { ok: true, beta: -betaNew, p_f_form: Phi(betaNew), iterations: iter + 1, alpha: alpha.map(x => Number(x.toFixed(6))) };
    }
    beta = betaNew;
  }
  return { ok: false, reason: '未收敛', beta: -beta, iterations: maxIter };
}

/* ---------------- Morris 基本效应筛选 ---------------- */
/** response: (z[] 标准正态分数) → 标量；factors 仅用于维度 */
function morrisScreening(response, k, opts) {
  const { r, p, seed } = opts;
  const delta = 1 / (p - 1);
  const rng = makeRng(seed);
  const EEs = Array.from({ length: k }, () => []);
  for (let t = 0; t < r; t++) {
    const order = [...Array(k).keys()];
    for (let i = k - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
    const signs = Array.from({ length: k }, () => (rng() < 0.5 ? 1 : -1));
    const v = signs.map((s) => {
      const lv = Math.floor(rng() * (p - 1)); // 0..p-2
      return s > 0 ? lv * delta : (lv + 1) * delta;
    });
    const zOf = (vv) => vv.map(x => clipZ(PhiInv(x)));
    let rPrev = response(zOf(v));
    for (const idx of order) {
      const v2 = v.slice();
      v2[idx] += signs[idx] * delta;
      const r2 = response(zOf(v2));
      EEs[idx].push((r2 - rPrev) / delta);
      v[idx] = v2[idx];
      rPrev = r2;
    }
  }
  return Array.from({ length: k }, (_, i) => {
    const ee = EEs[i];
    const { mean, std } = meanStd(ee);
    return { factor_index: i, mu_star: ee.reduce((s, x) => s + Math.abs(x), 0) / ee.length, mu: mean, sigma: std, n_effects: ee.length };
  });
}

/* ---------------- 产品内核封装 ---------------- */
let _kernel = null;
function loadKernel() {
  if (_kernel) return _kernel; // require 缓存：engine.js 只在首次 require 时执行
  const prev = global.window;
  const sandbox = {};
  global.window = sandbox;
  try { require('../kernel/engine.js'); }
  finally { if (prev === undefined) delete global.window; else global.window = prev; }
  if (!sandbox.Engine || typeof sandbox.Engine.simulateCanvas !== 'function') throw new Error('内核加载失败');
  _kernel = sandbox.Engine;
  return _kernel;
}

function towerResponse(kernel, x) {
  // x = { E_GPa, s_left, s_right, f_tensile, f_compressive }（全部未标定假定参数）
  const r = kernel.simulateCanvas({
    schema_version: '1.0', solver: 'formula', case_id: 'uq', load_case: 'custom',
    custom_loads: { kg_left: KG_LEFT * x.s_left, kg_right: KG_RIGHT * x.s_right },
    source: 'verification',
    material: { E_GPa: x.E_GPa, density_g_cm3: MATERIAL_REFERENCE.density_g_cm3,
      tensile_MPa: x.f_tensile, compressive_MPa: x.f_compressive },
    structure: { preset: 'transmission_tower', design_variables: {
      taper_ratio: 0.15, arm_overhang_mm: 200, arm_height_mm: 85, section_id: '3x3', screw_count: 4 } },
  });
  if (!r.ok) throw new Error('内核求解失败: ' + r.error);
  let maxStress = 0, util = 0, lamMin = Infinity;
  const E_MPa = x.E_GPa * 1000;
  for (const b of r.bars) {
    const s = Math.abs(b.stress_MPa);
    if (s > maxStress) maxStress = s;
    const cap = b.N_N > 0 ? x.f_compressive : x.f_tensile; // 内核约定：N_N>0 受压
    if (s / cap > util) util = s / cap;
    if (b.N_N > 1e-9) { // 压杆 Euler 筛查（μ=1）
      const ncr = Math.PI ** 2 * E_MPa * I_MIN / b.L_mm ** 2;
      const lam = ncr / b.N_N;
      if (lam < lamMin) lamMin = lam;
    }
  }
  return { max_disp_mm: r.max_disp_mm, max_stress_MPa: maxStress, utilization: util, lambda_screen: lamMin };
}

/* ================= main ================= */
function main() {
  const gates = [];
  const cases = [];

  /* ---------- U0 β 估计器验证（解析正态极限状态） ---------- */
  {
    const muR = 100, sdR = 15, muS = 60, sdS = 20;
    const betaExact = (muR - muS) / Math.hypot(sdR, sdS); // 1.6
    const pExact = Phi(-betaExact);
    const randn = makeRandn(20240517);
    const N = 20000;
    let kFail = 0;
    for (let i = 0; i < N; i++) {
      const R = muR + sdR * randn(), S = muS + sdS * randn();
      if (R - S < 0) kFail++;
    }
    const band = betaBand(kFail, N);
    const form = formHLRF((x) => x[0] - x[1], [muR, muS], [sdR, sdS]);
    const pInCI = pExact >= band.p_f_ci[0] && pExact <= band.p_f_ci[1];
    const betaInBand = betaExact >= band.beta_lo && betaExact <= band.beta_hi;
    const errMc = Math.abs(band.beta_hat - betaExact);
    const errForm = Math.abs(form.beta - betaExact);
    gates.push({ id: 'G_U0_beta_estimators', name: 'U0 β 估计器 vs 解析值（MC+Wilson 区间、FORM）', tol: 0.15, actual: errMc,
      pass: errMc <= 0.15 && betaInBand && pInCI && errForm <= 1e-6,
      rationale: '线性正态极限状态有精确 β；MC 点估计与 FORM 必须复现，且解析值落入置信带',
      evidence_level: 'CLOSED_FORM' });
    cases.push({ id: 'U0', name: 'β 估计器验证（g=R−S，R~N(100,15)，S~N(60,20)）',
      beta_exact: betaExact, p_f_exact: pExact,
      mc: { n: N, failures: kFail, ...band }, form: { beta: form.beta, iterations: form.iterations, ok: form.ok },
      seed: 20240517 });
  }

  /* ---------- U1 线性传播验证（单杆过产品内核） ---------- */
  {
    const kernel = loadKernel();
    const L = 300, A = A_MM2;
    const covF = 0.15, covE = 0.10;
    const solve = (kg, E_GPa) => {
      const r = kernel.simulateCanvas({
        schema_version: '1.0', solver: 'formula', case_id: 'u1', load_case: 'custom',
        custom_loads: { kg_left: 0, kg_right: kg }, source: 'verification',
        material: { E_GPa, density_g_cm3: MATERIAL_REFERENCE.density_g_cm3,
          tensile_MPa: MATERIAL_REFERENCE.tensile_MPa, compressive_MPa: MATERIAL_REFERENCE.compressive_MPa },
        structure: { preset: 'generic', nodes: [{ id: 'n1', x: 0, y: 0, z: 0 }, { id: 'n2', x: 0, y: 0, z: L }],
          bars: [{ id: 'b1', n1: 'n1', n2: 'n2', section: '3x3' }], fixed_nodes: ['n1'], load_nodes: [{ id: 'n2' }] },
      });
      return Math.abs(r.nodes.find(n => n.id === 'n2').uz);
    };
    const randn = makeRandn(777);
    const N = 1000;
    const samples = [];
    for (let i = 0; i < N; i++) {
      const kg = 1 + covF * clipZ(randn());
      const E = E_MEAN + covE * E_MEAN * clipZ(randn());
      samples.push(solve(kg, E));
    }
    const { mean, std } = meanStd(samples);
    const deltaMean = (1 * G_MS2 * L) / (E_MEAN * 1000 * A); // 一阶：δ=FL/(EA) 于均值点
    const deltaRelStd = Math.hypot(covF, covE);              // 一阶：√(CoV_F²+CoV_E²)
    const meanErr = Math.abs(mean - deltaMean) / deltaMean;
    const relStd = std / mean;
    const stdErr = Math.abs(relStd - deltaRelStd);
    gates.push({ id: 'G_U1_linear_propagation', name: 'U1 MC 线性传播 vs δ 法解析式（均值≤3%，相对标准差≤0.015）', tol: 0.03, actual: meanErr,
      pass: meanErr <= 0.03 && stdErr <= 0.015,
      rationale: 'δ=FL/(EA) 一阶传播有解析均值/变异性；1/E 非线性仅带来 ~CoV_E² 的二阶偏差',
      evidence_level: 'CLOSED_FORM' });
    cases.push({ id: 'U1', name: '单杆 δ=FL/(EA) 蒙特卡洛传播（过产品内核）',
      input: { L_mm: L, A_mm2: A, cov_load: covF, cov_E: covE, n: N, seed: 777 },
      mc: { mean_mm: mean, std_mm: std, rel_std: relStd },
      delta_method: { mean_mm: deltaMean, rel_std: deltaRelStd },
      mean_rel_err: meanErr, rel_std_abs_err: stdErr });
  }

  /* ---------- U2 产品模型：MC 分位带 + Morris + β 分带 ---------- */
  {
    const kernel = loadKernel();
    const factors = [
      { name: 'E_GPa', mu: E_MEAN, sigma: 0.10 * E_MEAN },
      { name: 'load_scale_left', mu: 1, sigma: 0.15 },
      { name: 'load_scale_right', mu: 1, sigma: 0.15 },
      { name: 'f_tensile_MPa', mu: MATERIAL_REFERENCE.tensile_MPa, sigma: 0.15 * MATERIAL_REFERENCE.tensile_MPa },
      { name: 'f_compressive_MPa', mu: MATERIAL_REFERENCE.compressive_MPa, sigma: 0.15 * MATERIAL_REFERENCE.compressive_MPa },
    ];
    const xOf = (z) => ({
      E_GPa: factors[0].mu + factors[0].sigma * clipZ(z[0]),
      s_left: factors[1].mu + factors[1].sigma * clipZ(z[1]),
      s_right: factors[2].mu + factors[2].sigma * clipZ(z[2]),
      f_tensile: factors[3].mu + factors[3].sigma * clipZ(z[3]),
      f_compressive: factors[4].mu + factors[4].sigma * clipZ(z[4]),
    });
    const response = (z) => towerResponse(kernel, xOf(z)); // z：标准正态分数数组（4σ 截断）

    // 确定性均值点解
    const det = response([0, 0, 0, 0, 0]);

    // —— 蒙特卡洛传播 ——
    const randn = makeRandn(424242);
    const N = 2000;
    const disp = [], stress = [], util = [], lam = [];
    let failS = 0, failU = 0, failStab = 0, failDemo = 0;
    for (let i = 0; i < N; i++) {
      const R = response([randn(), randn(), randn(), randn(), randn()]);
      disp.push(R.max_disp_mm); stress.push(R.max_stress_MPa); util.push(R.utilization); lam.push(R.lambda_screen);
      if (1 - R.utilization < 0) failS++;
      if (3.0 - R.max_disp_mm < 0) failU++; // δ_allow = H/200 = 3mm（未标定假定）
      if (R.lambda_screen - 1 < 0) failStab++;
      if (0.75 - R.max_disp_mm < 0) failDemo++; // 演示限值（构造中等 β，用于估计器交叉验证）
    }
    const band = (arr) => {
      const s = [...arr].sort((a, b) => a - b);
      return { p5: quantile(s, 0.05), p25: quantile(s, 0.25), p50: quantile(s, 0.5), p75: quantile(s, 0.75), p95: quantile(s, 0.95),
        mean: meanStd(arr).mean, std: meanStd(arr).std };
    };
    const bands = { max_disp_mm: band(disp), max_stress_MPa: band(stress), utilization: band(util), lambda_screen: band(lam) };

    // 均值一致性（max 算子凸性偏差小：候选杆内力高度相关）
    const meanErr = Math.abs(bands.max_stress_MPa.mean - det.max_stress_MPa) / det.max_stress_MPa;

    // —— Morris 筛选（响应：max_disp） ——
    const morrisRaw = morrisScreening((z) => response(z).max_disp_mm, factors.length, { r: 10, p: 4, seed: 90210 });
    const morris = morrisRaw.map(m => ({ ...m, factor: factors[m.factor_index].name }));
    // 物理灵敏度参照：|∂R/∂x_i|·σ_i（中心差分，h=0.01σ）
    const fdEffects = factors.map((f, i) => {
      const h = 0.01;
      const vp = [0, 0, 0, 0, 0]; vp[i] = h;
      const vm = [0, 0, 0, 0, 0]; vm[i] = -h;
      const rp = response(vp).max_disp_mm, rm = response(vm).max_disp_mm;
      return { factor: f.name, fd_effect: Math.abs(rp - rm) / (2 * h) }; // 即 |∂R/∂x_i|·σ_i
    });
    const topMorris = [...morris].sort((a, b) => b.mu_star - a.mu_star).slice(0, 3).map(x => x.factor).sort();
    const topFd = [...fdEffects].sort((a, b) => b.fd_effect - a.fd_effect).slice(0, 3).map(x => x.factor).sort();
    const rankMatch = JSON.stringify(topMorris) === JSON.stringify(topFd);

    // —— β：MC 分带 + FORM（演示限值与使用限值） ——
    const betaS = betaBand(failS, N), betaU = betaBand(failU, N), betaStab = betaBand(failStab, N), betaDemo = betaBand(failDemo, N);
    const formDemo = formHLRF((xx) => 0.75 - response(xx).max_disp_mm, [0, 0, 0, 0, 0], [1, 1, 1, 1, 1],
      { fdStep: 0.01, tol: 1e-5 }); // 内核输出 round 至 5 位小数，差分步长须远大于舍入量子
    const formInBand = formDemo.ok && formDemo.beta >= betaDemo.beta_lo && formDemo.beta <= betaDemo.beta_hi;

    gates.push({ id: 'G_U2a_mean_consistency', name: 'U2 MC 均值 vs 均值点确定性解（≤5%）', tol: 0.05, actual: meanErr,
      pass: meanErr <= 0.05, rationale: '对称输入下 max 应力的 MC 均值应回到确定性解（max 算子凸性偏差受杆间强相关抑制）',
      evidence_level: 'UNCALIBRATED' });
    gates.push({ id: 'G_U2b_morris_rank', name: 'U2 Morris μ* 前三因子 = 物理灵敏度（|∂R/∂x|·σ）前三因子', tol: 0, actual: rankMatch ? 0 : 1,
      pass: rankMatch, rationale: 'max_disp 对荷载尺度/弹模近线性，两种灵敏度度量的排序必须一致（筛选算法自洽）',
      evidence_level: 'UNCALIBRATED' });
    gates.push({ id: 'G_U2c_form_vs_mc', name: 'U2 FORM β（演示限值）落入 MC β 置信带', tol: 0, actual: formInBand ? 0 : 1,
      pass: formInBand, rationale: '两套独立 β 估计器（一次二阶矩 vs 直接抽样）在同一极限状态上必须自洽',
      evidence_level: 'UNCALIBRATED' });
    const bandsOrdered = bands.max_disp_mm.p5 < bands.max_disp_mm.p50 && bands.max_disp_mm.p50 < bands.max_disp_mm.p95
      && bands.utilization.p5 < bands.utilization.p95 && [betaS, betaU, betaStab, betaDemo].every(b => b.beta_lo <= b.beta_hat && b.beta_hat <= b.beta_hi);
    gates.push({ id: 'G_U2d_bands_ordered', name: 'U2 全部分位带/置信带有序且包络点估计（结构性自检）', tol: 0, actual: bandsOrdered ? 0 : 1,
      pass: bandsOrdered, rationale: '输出必须为区间/分带且内部自洽（分位数单调、点估计在带内）',
      evidence_level: 'UNCALIBRATED' });

    cases.push({
      id: 'U2', name: '预设塔 level2 荷载 UQ（全部输入分布为未标定工程假定）',
      input_hash: hashOf({ factors, KG_LEFT, KG_RIGHT }),
      n_samples: N, seed: 424242,
      deterministic_at_mean: det,
      response_bands: bands,
      morris: { response: 'max_disp_mm', r: 10, p: 4, seed: 90210, effects: morris, fd_reference: fdEffects,
        top3_morris: topMorris, top3_fd: topFd, rank_match: rankMatch },
      limit_states: [
        { name: '强度 g = 1 − utilization', mc: betaS, evidence_level: 'UNCALIBRATED' },
        { name: '使用 g = 3.0mm(H/200 未标定) − max_disp', mc: betaU, evidence_level: 'UNCALIBRATED' },
        { name: '稳定筛查 g = λ_Euler逐杆 − 1（μ=1，3x3 截面）', mc: betaStab, evidence_level: 'UNCALIBRATED' },
        { name: '演示限值 g = 0.75mm − max_disp（仅用于估计器交叉验证，非设计限值）', mc: betaDemo, form: formDemo, evidence_level: 'UNCALIBRATED' },
      ],
      notice: '所有分布参数（CoV 10%~15%）均为工程假定；β 为假定分布下的模型可靠度指标，不代表实物可靠度。实物数据入口见 /api/intake（任务 7）。',
    });
  }

  const allPass = gates.every(g => g.pass);
  const report = {
    suite: 'uncertainty_quantification',
    generated_at: new Date().toISOString(),
    node: process.version,
    policy: '区间/分带呈现（分位带、Wilson 置信带、FORM 点估计+MC 交叉），禁止二值判定；一切分布均未标定',
    method: {
      rng: 'xorshift32 + Box-Muller（确定性种子，可复现）',
      distributions: '截断正态 |z|≤4（防 Morris 网格端点产生负荷载/负强度；对分布影响 <1e-4）',
      mc_beta: '失效计数 + Wilson 95% CI 反演至 β 空间（k=0/N 时单侧带）',
      form: 'HL-RF 一次二阶矩（有限差分梯度）',
      morris: '基本效应法（r 轨迹 p 水平，分位变换处理任意分布）',
    },
    gates, cases, all_pass: allPass,
  };
  const dir = path.join(__dirname, 'results');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'uncertainty-latest.json'), JSON.stringify(report, null, 2));

  for (const g of gates) console.log((g.pass ? 'PASS ' : 'FAIL ') + `${g.id}  ${g.name}  actual=${Number(g.actual).toExponential(3)} tol=${g.tol}`);
  const u0 = cases.find(c => c.id === 'U0');
  console.log(`U0 β: 解析=${u0.beta_exact.toFixed(4)} MC=${u0.mc.beta_hat.toFixed(4)} [${u0.mc.beta_lo.toFixed(3)}, ${u0.mc.beta_hi.toFixed(3)}] FORM=${u0.form.beta.toFixed(6)}`);
  const u1 = cases.find(c => c.id === 'U1');
  console.log(`U1 δ: MC均值=${u1.mc.mean_mm.toFixed(6)} vs δ法=${u1.delta_method.mean_mm.toFixed(6)} mm | 相对std ${u1.mc.rel_std.toFixed(4)} vs ${u1.delta_method.rel_std.toFixed(4)}`);
  const u2 = cases.find(c => c.id === 'U2');
  const b = u2.response_bands;
  console.log(`U2 分位带: max_disp P5/P50/P95 = ${b.max_disp_mm.p5.toFixed(4)}/${b.max_disp_mm.p50.toFixed(4)}/${b.max_disp_mm.p95.toFixed(4)} mm | utilization P95 = ${b.utilization.p95.toFixed(4)}`);
  for (const ls of u2.limit_states) {
    const m = ls.mc;
    console.log(`  β[${ls.name}] = ${m.beta_hat.toFixed(3)} [${m.beta_lo.toFixed(3)}, ${m.beta_hi === Infinity ? '∞' : m.beta_hi.toFixed(3)}]${m.one_sided ? '（单侧）' : ''}`);
  }
  console.log('Morris top3:', u2.morris.top3_morris.join(' > '), '| FD top3:', u2.morris.top3_fd.join(' > '));
  console.log('报告:', 'server/verify/results/uncertainty-latest.json');
  process.exit(allPass ? 0 : 1);
}

main();
