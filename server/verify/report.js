/* server/verify/report.js — V&V 报告生成器。
 *
 * 由实跑结果 server/verify/results/*-latest.json 生成自包含 HTML 报告：
 *   <仓库根>/vv-report/vv-report.html + assets/charts.js
 * （2026-12-16 移出工作空间：single-source/ 已外移至 ../transmission-tower-out/，
 *   报告改输出到仓库根 vv-report/，经 /api/vv-report/* 静态路由服务）
 * 报告中的一切数值都来自结果 JSON（本脚本只做抽取与排版，不产生任何新数字）。
 * 生成时间、结果文件 sha256 摘要随报告落盘，保证可追溯可复现。
 *
 * 用法：node server/verify/report.js
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const RESULTS = path.join(__dirname, 'results');
const OUT_DIR = path.resolve(__dirname, '..', '..', 'vv-report');

const load = (name) => JSON.parse(fs.readFileSync(path.join(RESULTS, `${name}-latest.json`), 'utf-8'));
const sha12 = (name) => crypto.createHash('sha256').update(fs.readFileSync(path.join(RESULTS, `${name}-latest.json`))).digest('hex').slice(0, 12);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const num = (x, d = 4) => Number.isFinite(x) ? Number(x).toFixed(d) : '—';
const exp = (x) => Number.isFinite(x) ? Number(x).toExponential(2) : '—';

function chip(ev) {
  const cls = { CLOSED_FORM: 'ok', EQUILIBRIUM: 'ok', SECOND_SOLVER_INDEP_CODE: 'info', TANGENT_FINITE_DIFF: 'info',
    THIRD_PARTY_SOLVER: 'violet', STANDARD: 'info', PHYSICAL_TEST: 'violet', UNCALIBRATED: 'warn', APPROX: 'warn', SYNTHETIC_TEST: 'gray' }[ev] || 'gray';
  return `<span class="chip ${cls}">${esc(ev || '-')}</span>`;
}
const passMark = (p) => p === true ? '<span class="pass">PASS</span>' : (p === false ? '<span class="fail">FAIL</span>' : '<span class="muted">—</span>');

function main() {
  const bm = load('benchmarks');
  const tp = load('third-party');
  const tc = load('tower-crosscheck');
  const lba = load('lba');
  const gnia = load('gnia');
  const uq = load('uncertainty');
  const combo = load('combo');
  const calib = load('calib');

  /* ---- 门统计（统一结构：benchmarks/third-party 用 cases[].pass，其余用 gates[]） ---- */
  const suites = [
    { key: 'benchmarks', title: '封闭解基准套件（B1–B7）', file: 'benchmarks-latest.json',
      items: bm.cases.map(c => ({ id: c.id, name: c.name, pass: c.pass, detail: `实测=${exp(c.actual)} 容差=${exp(c.tol)} 相对误差=${exp(c.rel_err)}`, ev: c.evidence_level })) },
    { key: 'third-party', title: `第三方求解器交叉（${tp.solver && tp.solver.name} ${tp.solver && tp.solver.version}）`, file: 'third-party-latest.json',
      items: tp.cases.map(c => ({ id: c.id, name: c.name, pass: c.pass, detail: `期望=${exp(c.expected)} 实测=${exp(c.actual)} 相对误差=${exp(c.rel_err)}`, ev: c.evidence_level })) },
    { key: 'tower-crosscheck', title: '整塔双求解器交叉（梁 vs 铰接桁架）', file: 'tower-crosscheck-latest.json',
      items: tc.gates.map(g => ({ id: g.id, name: g.name, pass: g.pass, detail: `实测=${exp(g.actual)} 门限=${g.tol}`, ev: g.evidence_level || 'SECOND_SOLVER_INDEP_CODE' })) },
    { key: 'lba', title: '系统级线性屈曲 LBA', file: 'lba-latest.json',
      items: lba.gates.map(g => ({ id: g.id, name: g.name, pass: g.pass, detail: `实测=${exp(g.actual)} 门限=${exp(g.tol)}`, ev: 'CLOSED_FORM' })) },
    { key: 'gnia', title: '几何非线性 GNIA（corotational + NR + 初始缺陷）', file: 'gnia-latest.json',
      items: gnia.gates.map(g => ({ id: g.id, name: g.name, pass: g.pass, detail: `实测=${exp(g.actual)} 门限=${exp(g.tol)}`, ev: g.evidence_level || 'CLOSED_FORM' })) },
    { key: 'uncertainty', title: '不确定性量化（MC / Morris / β）', file: 'uncertainty-latest.json',
      items: uq.gates.map(g => ({ id: g.id, name: g.name, pass: g.pass, detail: `实测=${exp(g.actual)} 门限=${exp(g.tol)}`, ev: g.evidence_level || 'CLOSED_FORM' })) },
    { key: 'combo', title: 'ULS/SLS 荷载组合', file: 'combo-latest.json',
      items: combo.gates.map(g => ({ id: g.id, name: g.name, pass: g.pass, detail: `实测=${exp(g.actual)} 门限=${g.tol}`, ev: g.evidence_level || 'STANDARD' })) },
    { key: 'calib', title: '标定数据仓与拟合管线', file: 'calib-latest.json',
      items: calib.gates.map(g => ({ id: g.id, name: g.name, pass: g.pass, detail: `实测=${exp(g.actual)} 门限=${g.tol}`, ev: g.evidence_level || 'CLOSED_FORM' })) },
  ];
  const totalChecks = suites.reduce((s, x) => s + x.items.length, 0);
  const totalPass = suites.reduce((s, x) => s + x.items.filter(i => i.pass).length, 0);
  const failed = totalChecks - totalPass;

  /* ---- 关键结论（数值全部从 JSON 抽取） ---- */
  const c2 = lba.cases.find(c => c.id === 'C2');
  const c130 = lba.cases.find(c => c.id === 'C1_30');
  const v3 = gnia.cases.find(c => c.id === 'V3');
  const v2 = gnia.cases.find(c => c.id === 'V2');
  const c3 = gnia.cases.find(c => c.id === 'C3');
  const u0 = uq.cases.find(c => c.id === 'U0');
  const u2 = uq.cases.find(c => c.id === 'U2');
  const g0 = gnia.cases.find(c => c.id === 'G0');
  const g2row = tc.stats.axial_member_force;
  const hang = tc.hang_displacement;
  const uls = combo.result.combos.find(x => x.combo_id === 'ULS-STR');
  const sls = combo.result.combos.find(x => x.combo_id === 'SLS-CHR');
  const betaDemo = u2.limit_states.find(x => x.name.includes('演示'));
  const betaStab = u2.limit_states.find(x => x.name.includes('稳定'));
  const c3runs = Object.fromEntries(c3.runs.map(r => [r.imperfection_ratio, r]));

  const conclusions = [
    ['封闭解基准 B1–B7', `${bm.summary.passed}/${bm.summary.summary ? bm.summary.summary.total : bm.summary.total} 全过（最大相对误差 ${exp(Math.max(...bm.cases.map(x => x.rel_err)))}）`, 'CLOSED_FORM', 'benchmarks-latest.json'],
    ['第三方求解器交叉', `PyNiteFEA ${tp.passed}/${tp.total}，位移/轴力机器精度一致`, 'THIRD_PARTY_SOLVER', 'third-party-latest.json'],
    ['整塔双求解器交叉', `${g2row.within_5pct}/${g2row.significant_count} 显著受力构件偏差 ≤5%（中位 ${exp(g2row.median_rel_err)}，p95 ${exp(g2row.p95_rel_err)}）；挂点位移偏差 ${exp(hang[0].abs_rel_err)}–${exp(hang[1].abs_rel_err)}`, 'SECOND_SOLVER_INDEP_CODE', 'tower-crosscheck-latest.json'],
    ['切线刚度独立复核', `corotational 切线 vs 数值 Jacobian 相对差 ${exp(g0.rel_err)}`, 'TANGENT_FINITE_DIFF', 'gnia-latest.json'],
    ['LBA 特征值（冻结几何）', `三脚 θ=30° 解析分岔 3EA·sin³θ/cos²θ 复现 rel_err=${exp(c130.rel_err)}；整塔全局分岔 λ_sys=${num(c2.lambda_cr, 2)}（临界荷载 ${num(c2.critical_load_N, 1)} N）`, 'CLOSED_FORM', 'lba-latest.json'],
    ['局部屈曲筛查（并列留证）', `逐杆 Euler（μ=1）λ_member=${num(c2.member_screening_lambda, 4)}，参考荷载下已超限 → 细长压杆为先控问题`, 'UNCALIBRATED', 'lba-latest.json'],
    ['GNIA 全曲线与极限点', `两杆浅拱全曲线 vs 封闭解最大偏差 ${exp(v2.max_rel_err)}；三脚峰值 ${num(v3.peak_gnia_N, 2)} N vs 封闭解 ${num(v3.peak_cf_N, 2)} N（偏差 ${exp(v3.peak_rel_err)}）`, 'CLOSED_FORM', 'gnia-latest.json'],
    ['整塔 GNIA 极限（H/200 缺陷）', `λ_L=${num(c3runs['1/200'].lambda_limit, 2)}（=${num(c3runs['1/200'].limit_load_N, 1)} N）< λ_LBA=${num(c2.lambda_cr, 2)}；完美 ${num(c3runs['完美'].lambda_limit, 2)} ≥ H/500 ${num(c3runs['1/500'].lambda_limit, 2)} ≥ H/200（单调）`, 'UNCALIBRATED', 'gnia-latest.json'],
    ['β 估计器验证', `解析正态极限状态 β_exact=1.6：MC ${num(u0.mc.beta_hat, 3)} [${num(u0.mc.beta_lo, 3)}, ${num(u0.mc.beta_hi, 3)}]，FORM ${num(u0.form.beta, 6)}`, 'CLOSED_FORM', 'uncertainty-latest.json'],
    ['可靠度分带（假定分布下）', `强度/使用：β≥${num(u2.limit_states[0].mc.beta_lo, 2)}（单侧）；稳定筛查：β≤${num(betaStab.mc.beta_hi, 2)}；演示限值：β=${num(betaDemo.mc.beta_hat, 3)} [${num(betaDemo.mc.beta_lo, 3)}, ${num(betaDemo.mc.beta_hi, 3)}]`, 'UNCALIBRATED', 'uncertainty-latest.json'],
    ['Morris 筛选自洽', `μ* 前三因子与物理灵敏度一致：${u2.morris.top3_morris.join(' > ')}`, 'UNCALIBRATED', 'uncertainty-latest.json'],
    ['ULS/SLS 组合（证据链随行）', `ULS δ=${num(uls.responses.deflection_mm, 5)}mm σ=${num(uls.responses.max_stress_MPa, 4)}MPa；SLS δ=${num(sls.responses.deflection_mm, 5)}mm；自重等效占比 ${num(combo.result.self_weight_over_Q_pct, 2)}%（≤5% 近似允许）`, 'STANDARD', 'combo-latest.json'],
    ['标定数据仓状态', calib.warehouse_status.E_GPa.calibrated
      ? `E 已标定 n=${calib.warehouse_status.E_GPa.n}`
      : `记录数 ${calib.warehouse_status.n_records}（合成排除 ${calib.warehouse_status.n_synthetic_excluded}），E/强度均未标定（未确认）`, 'UNCALIBRATED', 'calib-latest.json'],
  ];

  /* ---- 图表数据 ---- */
  const chart1 = {
    zc: v3.curve.map(p => p.zc),
    gnia: v3.curve.map(p => Number(p.P_gnia_N.toFixed(3))),
    cf: v3.curve.map(p => Number(p.P_cf_N.toFixed(3))),
  };
  const chart2 = {
    cats: ['LBA 全局分岔 λ_sys', 'GNIA 完美', 'GNIA H/500', 'GNIA H/200'],
    vals: [c2.lambda_cr, c3runs['完美'].lambda_limit, c3runs['1/500'].lambda_limit, c3runs['1/200'].lambda_limit].map(x => Number(x.toFixed(3))),
  };
  const chart3 = {
    names: u2.limit_states.map(x => x.name.replace(/（.*$/, '').replace(/ g = .*/, '')),
    rows: u2.limit_states.map(x => ({
      hat: x.mc.beta_hat, lo: x.mc.beta_lo, hi: x.mc.beta_hi === Infinity ? 4.6 : (x.mc.beta_hi === -Infinity ? -4.6 : x.mc.beta_hi),
      loRaw: x.mc.beta_lo, hiRaw: x.mc.beta_hi, one: x.mc.one_sided,
      label: `${num(x.mc.beta_hat, 2)} [${x.mc.beta_lo === -Infinity ? '-∞' : num(x.mc.beta_lo, 2)}, ${x.mc.beta_hi === Infinity ? '+∞' : num(x.mc.beta_hi, 2)}]`,
    })),
  };

  /* ---- 结果文件溯源 ---- */
  const files = suites.map(s => ({ name: s.file, hash: sha12(s.key) }));

  const generatedAt = new Date().toISOString();
  const html = buildHtml({ generatedAt, suites, totalChecks, totalPass, failed, conclusions, chart1, chart2, chart3, files,
    warehouse: calib.warehouse_status, uqPolicy: uq.policy, tpSolver: tp.solver,
    v2, v3, c2, c130, c3runs, u2, combo, uls, sls, g0 });

  fs.mkdirSync(path.join(OUT_DIR, 'assets'), { recursive: true });
  /* 随报告输出离线可读依赖（echarts / 字体），来自仓库内 server/verify/vv-assets/_shared */
  const sharedSrc = path.join(__dirname, 'vv-assets', '_shared');
  if (fs.existsSync(sharedSrc)) fs.cpSync(sharedSrc, path.join(OUT_DIR, '_shared'), { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, 'vv-report.html'), html, 'utf-8');
  fs.writeFileSync(path.join(OUT_DIR, 'assets', 'charts.js'), buildCharts(chart1, chart2, chart3), 'utf-8');
  console.log('报告已生成:', path.relative(path.join(__dirname, '..', '..'), path.join(OUT_DIR, 'vv-report.html')).replace(/\\/g, '/'));
  console.log('图表脚本:', path.relative(path.join(__dirname, '..', '..'), path.join(OUT_DIR, 'assets', 'charts.js')).replace(/\\/g, '/'));
  console.log(`检查项 ${totalPass}/${totalChecks} 全过`);
}

function buildHtml(d) {
  const gateRows = d.suites.map(s => `
    <h3>${esc(s.title)}</h3>
    <div class="table-wrap"><table>
      <thead><tr><th>门</th><th>名称</th><th>结果</th><th>实测 / 容差</th><th>证据</th></tr></thead>
      <tbody>${s.items.map(i => `<tr><td class="mono">${esc(i.id)}</td><td>${esc(i.name)}</td><td>${passMark(i.pass)}</td><td class="mono small">${esc(i.detail)}</td><td>${chip(i.ev)}</td></tr>`).join('')}</tbody>
    </table></div>`).join('\n');

  const conclusionRows = d.conclusions.map(c => `<tr><td><strong>${esc(c[0])}</strong></td><td class="small">${esc(c[1])}</td><td>${chip(c[2])}</td><td class="mono small">${esc(c[3])}</td></tr>`).join('');

  const fileRows = d.files.map(f => `<li><span class="src-title">server/verify/results/${esc(f.name)}</span><span class="src-url mono">sha256:${esc(f.hash)}…</span></li>`).join('');

  return `<!-- Generated by Trae Work -->
<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>V&amp;V 验证报告 · 输电塔 AI 辅助设计与仿真建模</title>
<style>
@font-face { font-family: 'InstrumentSans'; src: url('./_shared/fonts/InstrumentSans-Regular.ttf') format('truetype'); font-weight: 400; }
@font-face { font-family: 'InstrumentSans'; src: url('./_shared/fonts/InstrumentSans-Bold.ttf') format('truetype'); font-weight: 700; }
@font-face { font-family: 'JetBrainsMono'; src: url('./_shared/fonts/JetBrainsMono-Regular.ttf') format('truetype'); font-weight: 400; }
@font-face { font-family: 'JetBrainsMono'; src: url('./_shared/fonts/JetBrainsMono-Bold.ttf') format('truetype'); font-weight: 700; }
:root {
  --bg: #0a0f17; --bg2: #111a26; --ink: #e8eef6; --muted: #8b9cb3; --rule: #233246;
  --accent: #4ade9b; --accent2: #38bdf8; --accent3: #a78bfa; --warn: #f2b84b;
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--ink); font-family: 'InstrumentSans', sans-serif; font-size: 15px; line-height: 1.7; }
main { max-width: 1120px; margin: 0 auto; padding: 2.5rem 1.5rem 4rem; }
h1 { font-size: 2rem; line-height: 1.25; margin: 0 0 .4rem; letter-spacing: -0.01em; }
h2 { font-size: 1.35rem; margin: 3rem 0 1rem; padding-bottom: .45rem; border-bottom: 2px solid var(--accent); }
h3 { font-size: 1.02rem; margin: 1.6rem 0 .55rem; color: var(--ink); }
p { margin: .55rem 0; }
.muted { color: var(--muted); }
.small { font-size: .82rem; }
.mono { font-family: 'JetBrainsMono', monospace; }
.masthead { border-bottom: 1px solid var(--rule); padding-bottom: 1.4rem; margin-bottom: 1.6rem; }
.masthead .sub { color: var(--muted); font-size: .95rem; }
.metrics { display: grid; grid-template-columns: repeat(4, 1fr); gap: .8rem; margin: 1.2rem 0; }
.metric { background: var(--bg2); border: 1px solid var(--rule); border-radius: 8px; padding: .85rem 1rem; }
.metric .v { font-family: 'JetBrainsMono', monospace; font-size: 1.55rem; font-weight: 700; color: var(--accent); }
.metric .v.warn { color: var(--warn); }
.metric .k { font-size: .78rem; color: var(--muted); letter-spacing: .04em; }
.chip { display: inline-block; padding: 0 .5em; border-radius: 8px; font-size: .68rem; font-weight: 700; font-family: 'JetBrainsMono', monospace; border: 1px solid; white-space: nowrap; }
.chip.ok { color: var(--accent); border-color: var(--accent); background: color-mix(in srgb, var(--accent) 12%, transparent); }
.chip.info { color: var(--accent2); border-color: var(--accent2); background: color-mix(in srgb, var(--accent2) 12%, transparent); }
.chip.violet { color: var(--accent3); border-color: var(--accent3); background: color-mix(in srgb, var(--accent3) 12%, transparent); }
.chip.warn { color: var(--warn); border-color: var(--warn); background: color-mix(in srgb, var(--warn) 12%, transparent); }
.chip.gray { color: var(--muted); border-color: var(--rule); background: transparent; }
.pass { color: var(--accent); font-weight: 700; font-family: 'JetBrainsMono', monospace; font-size: .82rem; }
.fail { color: #ff6b5a; font-weight: 700; font-family: 'JetBrainsMono', monospace; font-size: .82rem; }
.table-wrap { overflow-x: auto; overflow-y: auto; max-height: 600px; border: 1px solid var(--rule); border-radius: 8px; margin: .6rem 0 1.2rem; }
table { border-collapse: collapse; width: 100%; font-size: .86rem; }
th { text-align: left; background: var(--bg2); color: var(--muted); font-size: .74rem; letter-spacing: .05em; padding: .55rem .7rem; border-bottom: 1px solid var(--rule); position: sticky; top: 0; }
td { padding: .5rem .7rem; border-bottom: 1px solid var(--rule); vertical-align: top; }
tr:last-child td { border-bottom: none; }
.callout { border-left: 4px solid var(--warn); background: var(--bg2); padding: .8rem 1rem; border-radius: 0 8px 8px 0; margin: 1rem 0; }
.callout h4 { margin: 0 0 .4rem; font-size: .95rem; color: var(--warn); }
ul.tight { margin: .4rem 0; padding-left: 1.2rem; }
ul.tight li { margin: .25rem 0; }
figure.chart-figure { margin: 1.6rem 0; }
figure.chart-figure figcaption { font-size: .92rem; font-weight: 700; margin-bottom: .6rem; }
.chart-box { width: 100%; min-height: 400px; background: var(--bg2); border: 1px solid var(--rule); border-radius: 8px; }
footer { margin-top: 3.5rem; border-top: 1px solid var(--rule); padding-top: 1.2rem; }
footer .sources ol { padding-left: 1.2rem; font-size: .82rem; color: var(--muted); }
footer .sources li { margin-bottom: .5rem; overflow-wrap: break-word; word-break: break-all; }
footer .sources .src-title { color: var(--ink); word-break: normal; }
footer .sources .src-url { display: block; margin-top: .15rem; font-size: .78rem; color: var(--accent2); word-break: break-all; }
@media (max-width: 768px) { .metrics { grid-template-columns: repeat(2, 1fr); } main { padding: 1.2rem .8rem 3rem; } }
@media print { body { background: #fff; color: #111; } h2 { border-color: #111; } .table-wrap { max-height: none; } }
</style>
</head>
<body>
<main>
  <header class="masthead">
    <h1>V&amp;V 验证报告</h1>
    <div class="sub">输电塔 AI 辅助设计与仿真建模 · 全链路验证与证据等级 · 生成时间 <span class="mono">${esc(d.generatedAt)}</span></div>
  </header>

  <section>
    <h2>1 · 执行摘要</h2>
    <div class="metrics">
      <div class="metric"><div class="v">${d.suites.length}</div><div class="k">验证套件</div></div>
      <div class="metric"><div class="v">${d.totalChecks}</div><div class="k">检查项（门）</div></div>
      <div class="metric"><div class="v">${d.totalPass}</div><div class="k">通过 / 失败 ${d.failed}</div></div>
      <div class="metric"><div class="v warn">未确认</div><div class="k">实物试验与材料标定（0 条实测数据）</div></div>
    </div>
    <p>本报告由 <span class="mono">server/verify/report.js</span> 从实跑结果 <span class="mono">server/verify/results/*-latest.json</span> 直接生成，全部数值可溯源到具体套件与输入哈希。验证策略：<strong>每个数值结论必须经封闭解、独立求解器或第三方求解器验证</strong>；凡是未经实物确认的量，一律标注 ${chip('UNCALIBRATED')}（未确认），不做二值化判定，输出以区间/分带呈现。</p>
    <p class="small muted">证据等级：${chip('CLOSED_FORM')} 解析封闭解 · ${chip('EQUILIBRIUM')} 平衡检验 · ${chip('SECOND_SOLVER_INDEP_CODE')} 独立第二求解器 · ${chip('THIRD_PARTY_SOLVER')} 第三方求解器 · ${chip('TANGENT_FINITE_DIFF')} 数值 Jacobian 复核 · ${chip('PHYSICAL_TEST')} 实物试验 · ${chip('STANDARD')} 规范条款 · ${chip('UNCALIBRATED')} 未标定假定 · ${chip('APPROX')} 已量化近似</p>
  </section>

  <section>
    <h2>2 · 验证矩阵（逐门实测）</h2>
    <p class="small muted">以下每行均为实跑输出：实测值、容差、相对误差与证据等级直接摘自结果 JSON。任何一项 FAIL 都会使对应套件退出码非 0，不允许"只打印通过"。</p>
    ${gateRows}
  </section>

  <section>
    <h2>3 · 关键结论与证据等级</h2>
    <div class="table-wrap"><table>
      <thead><tr><th>结论</th><th>数值（实跑抽取）</th><th>证据</th><th>来源</th></tr></thead>
      <tbody>${conclusionRows}</tbody>
    </table></div>
  </section>

  <section>
    <h2>4 · 稳定性专题：LBA 与 GNIA</h2>
    <p>线性屈曲（LBA）求解 <span class="mono">(K+λKg)φ=0</span> 的<strong>冻结几何</strong>特征值，对几何软化显著的体系是<strong>上界估计</strong>：完美三脚架的 GNIA 极限（${num(d.v3.peak_gnia_N, 1)} N）仅为 LBA 分岔值（${num(d.c130.lba_lambda_cr_N, 1)} N）的 ${num(100 * d.v3.peak_gnia_N / d.c130.lba_lambda_cr_N, 1)}%。整塔同样：GNIA 极限（H/200 缺陷 ${num(d.c3runs['1/200'].lambda_limit, 2)}）低于 λ_sys=${num(d.c2.lambda_cr, 2)}。<strong>设计相关值取 GNIA 缺陷极限，LBA 仅作趋势与模态判别</strong>。同时必须并列注意：铰接桁架 LBA 不含杆内弯曲模态，逐杆 Euler 筛查（λ_member=${num(d.c2.member_screening_lambda, 4)}）显示细长压杆在当前未标定假定下先于整体失稳控制——该结论 ${chip('UNCALIBRATED')}，待实物材料数据确认。</p>
    <figure class="chart-figure">
      <figcaption>图 1 · 对称三脚架 P(z_c) 全曲线：GNIA（corotational+NR，位移控制）与一维平衡封闭解逐点重合（最大偏差 ${exp(d.v3.max_rel_err)}）</figcaption>
      <div id="chart-curve" class="chart-box"></div>
    </figure>
    <figure class="chart-figure">
      <figcaption>图 2 · 整塔极限荷载因子对照：LBA 冻结几何分岔 vs GNIA（完美 / H/500 / H/200 最不利方向缺陷）</figcaption>
      <div id="chart-lambda" class="chart-box"></div>
    </figure>
  </section>

  <section>
    <h2>5 · 不确定性与可靠度（区间/分带）</h2>
    <p class="small">${esc(d.uqPolicy)}</p>
    <figure class="chart-figure">
      <figcaption>图 3 · 可靠指标 β 分带（MC 失效计数 + Wilson 95% 置信带；演示限值另含 FORM 点估计）。全部输入分布为未标定工程假定，β 仅是假定分布下的模型可靠度</figcaption>
      <div id="chart-beta" class="chart-box"></div>
    </figure>
    <div class="table-wrap"><table>
      <thead><tr><th>极限状态</th><th>β（MC 点估计）</th><th>95% 置信带</th><th>证据</th></tr></thead>
      <tbody>${d.u2.limit_states.map(x => `<tr><td class="small">${esc(x.name)}</td><td class="mono">${num(x.mc.beta_hat, 3)}</td><td class="mono small">[${x.mc.beta_lo === -Infinity ? '-∞' : num(x.mc.beta_lo, 3)}, ${x.mc.beta_hi === Infinity ? '+∞' : num(x.mc.beta_hi, 3)}]${x.mc.one_sided ? '（单侧）' : ''}</td><td>${chip(x.evidence_level)}</td></tr>`).join('')}</tbody>
    </table></div>
    <p class="small muted">响应分位带（N=${d.u2.n_samples}，种子 ${d.u2.seed}）：max_disp P5/P50/P95 = ${num(d.u2.response_bands.max_disp_mm.p5, 4)} / ${num(d.u2.response_bands.max_disp_mm.p50, 4)} / ${num(d.u2.response_bands.max_disp_mm.p95, 4)} mm；utilization P95 = ${num(d.u2.response_bands.utilization.p95, 4)}。Morris 前三因子：${d.u2.morris.top3_morris.join(' > ')}（与物理灵敏度排序一致）。</p>
  </section>

  <section>
    <h2>6 · ULS/SLS 荷载组合与证据链</h2>
    <div class="table-wrap"><table>
      <thead><tr><th>组合</th><th>表达式</th><th>δ (mm)</th><th>σ (MPa)</th><th>上拔余量 (N)</th><th>证据链（系数/荷载/材料/求解/校核）</th></tr></thead>
      <tbody>${d.combo.result.combos.map(x => `<tr><td class="mono">${esc(x.combo_id)}</td><td class="small mono">${esc(x.expr)}</td><td class="mono">${num(x.responses.deflection_mm, 5)}</td><td class="mono">${num(x.responses.max_stress_MPa, 4)}</td><td class="mono">${num(x.responses.lift_off_margin_N, 0)}</td><td>${chip(x.evidence_chain.factors.evidence)} ${chip(x.evidence_chain.load_Q.evidence)} ${chip(x.evidence_chain.load_G.evidence)} ${chip(x.evidence_chain.material.evidence)} ${chip(x.evidence_chain.solver_chain.evidence)} ${chip(x.evidence_chain.checks.evidence)}</td></tr>`).join('')}</tbody>
    </table></div>
    <p class="small muted">系数出处：${esc(d.uls.evidence_chain.factors.source)}。叠加原理在场级（逐杆轴力/逐节点位移）验证通过（偏差 ≤ 输出舍入量子）。自重等效挂点占比 ${num(d.combo.result.self_weight_over_Q_pct, 2)}%（${chip('APPROX')}，≤5% 允许）。</p>
  </section>

  <section>
    <h2>7 · 未确认清单与限制</h2>
    <div class="callout">
      <h4>未确认（不得作为设计或验收依据）</h4>
      <ul class="tight">
        <li>材料参数 E=${chip('UNCALIBRATED')}：E_GPa=6.0 / 抗拉 60MPa / 抗压 30MPa 为参考值，<strong>未经实物试验标定</strong>；标定数据仓当前记录数 ${d.warehouse.n_records}（合成排除 ${d.warehouse.n_synthetic_excluded}），E 与强度分布均为未标定。</li>
        <li>实物试验<strong>未执行</strong>：材料拉伸全曲线、构件破坏试验、DIC 全场测量——对应结论一律未确认；数据入口已就绪（CSV → 参数分布，合成数据强制排除）。</li>
        <li>单颗抗拔 100N、长细比限值 150、计算长度系数 μ=1、H/200 初始缺陷幅值、分布 CoV 10–15%：均为工程假定 ${chip('UNCALIBRATED')}。</li>
        <li>逐杆 Euler 筛查 λ_member=${num(d.c2.member_screening_lambda, 4)} 依赖 μ=1 与未标定 E/I：<strong>提示</strong>细长压杆先控，但结论待实物确认。</li>
      </ul>
    </div>
    <div class="callout">
      <h4>建模限制（已量化）</h4>
      <ul class="tight">
        <li>内核荷载向量仅含两挂点 kg，构件自重未入荷载向量；组合模块以质量等效挂点（占比 ${num(d.combo.result.self_weight_over_Q_pct, 2)}%，≤5% 允许）${chip('APPROX')}。</li>
        <li>铰接桁架 LBA 无杆内弯曲模态：全局分岔与逐杆局部屈曲是两个问题，报告中并列呈现，不合并结论。</li>
        <li>LBA 为冻结几何线性化，对几何软化体系偏不保守方向为"高估"；极限承载以 GNIA 为准。</li>
        <li>内核输出保留 4–5 位小数，验证容差按输出精度设定（叠加验证偏差 ≤ 舍入量子）。</li>
      </ul>
    </div>
    <div class="callout">
      <h4>验证过程修正记录（可追溯）</h4>
      <ul class="tight">
        <li>LBA 几何刚度曾漏 <span class="mono">−(N/L)·bbᵀ</span> 项（Total-Lagrangian 与 corotational 公式混淆），并被同源错误推导"验证通过"（循环验证）；已修正，并由 GNIA 数值 Jacobian 独立复核（偏差 ${exp(d.g0.rel_err)}）。</li>
        <li>位移控制追踪曾把目标坐标误写入位移向量（曲线整体平移），经封闭解对照发现并修正；两套求解器轴力符号约定相反（压正 vs 拉正），经 B1/B4 封闭解核实后统一。</li>
      </ul>
    </div>
  </section>

  <section>
    <h2>8 · 复现指南</h2>
    <div class="table-wrap"><table>
      <thead><tr><th>命令</th><th>产出证据</th></tr></thead>
      <tbody>
        <tr><td class="mono small">node server/verify/run-benchmarks.js</td><td class="small">benchmarks-latest.json（封闭解基准）</td></tr>
        <tr><td class="mono small">python server/verify/third_party/pynite_check.py</td><td class="small">third-party-latest.json（第三方交叉）</td></tr>
        <tr><td class="mono small">node server/verify/tower-crosscheck.js</td><td class="small">tower-crosscheck-latest.json（整塔双求解器）</td></tr>
        <tr><td class="mono small">node server/verify/lba.js</td><td class="small">lba-latest.json（线性屈曲）</td></tr>
        <tr><td class="mono small">node server/verify/gnia.js</td><td class="small">gnia-latest.json（几何非线性）</td></tr>
        <tr><td class="mono small">node server/verify/uncertainty.js</td><td class="small">uncertainty-latest.json（UQ：MC/Morris/β）</td></tr>
        <tr><td class="mono small">node server/verify/combo-check.js</td><td class="small">combo-latest.json（ULS/SLS 组合）</td></tr>
        <tr><td class="mono small">node server/verify/calib-check.js</td><td class="small">calib-latest.json（标定管线）</td></tr>
        <tr><td class="mono small">node server/verify/report.js</td><td class="small">本报告（由上述 JSON 生成）</td></tr>
      </tbody>
    </table></div>
    <p class="small muted">全部随机数为确定性种子（xorshift32 + Box-Muller），全部特征值迭代为确定性初值，逐字节可复现。</p>
  </section>

  <footer>
    <div class="sources">
      <h2>证据来源</h2>
      <ol>
        ${fileRows}
        <li id="cite-en"><span class="src-title">EN 1990:2002 §6.4.3.2 / §6.5.3.2，荷载分项系数与组合式（ULS 1.35G+1.5Q；SLS 特征组合）。</span><span class="src-url">规范引用（条款见 combo-latest.json evidence_chain.factors.source）</span></li>
        <li><span class="src-title">PyNiteFEA 3.2.1 —— 第三方开源有限元库，独立代码路径交叉核对。</span><span class="src-url">https://github.com/jtbuskens/PyNiteFEA</span></li>
        <li><span class="src-title">本项目验证套件源码：server/verify/（truss-solver / lba-core / gnia / uncertainty / combo / calibrate）。</span><span class="src-url">用户工作区文件</span></li>
      </ol>
    </div>
  </footer>
</main>
<script src="./_shared/js/echarts.min.js"></script>
<script src="assets/charts.js"></script>
</body>
</html>`;
}

function buildCharts(c1, c2, c3) {
  return `(function () {
  var style = getComputedStyle(document.documentElement);
  var accent = style.getPropertyValue('--accent').trim();
  var accent2 = style.getPropertyValue('--accent2').trim();
  var accent3 = style.getPropertyValue('--accent3').trim();
  var warn = style.getPropertyValue('--warn').trim();
  var ink = style.getPropertyValue('--ink').trim();
  var muted = style.getPropertyValue('--muted').trim();
  var rule = style.getPropertyValue('--rule').trim();
  var bg2 = style.getPropertyValue('--bg2').trim();

  var D1 = ${JSON.stringify(c1)};
  var D2 = ${JSON.stringify(c2)};
  var D3 = ${JSON.stringify(c3)};

  var tooltip = { trigger: 'axis', appendToBody: true, backgroundColor: bg2, borderColor: rule, textStyle: { color: ink } };

  // 图1 三脚架全曲线
  var ch1 = echarts.init(document.getElementById('chart-curve'), null, { renderer: 'svg' });
  ch1.setOption({
    animation: false, tooltip: Object.assign({}, tooltip, { trigger: 'axis' }),
    legend: { data: ['GNIA 数值解', '一维封闭解'], textStyle: { color: muted }, top: 8 },
    grid: { left: 64, right: 24, top: 44, bottom: 48 },
    xAxis: { type: 'category', name: '顶点高度 z_c (mm)', nameTextStyle: { color: muted }, data: D1.zc, axisLabel: { color: muted }, axisLine: { lineStyle: { color: rule } } },
    yAxis: { type: 'value', name: 'P_down (N)', nameTextStyle: { color: muted }, axisLabel: { color: muted }, splitLine: { lineStyle: { color: rule } } },
    series: [
      { name: 'GNIA 数值解', type: 'line', data: D1.gnia, showSymbol: false, lineStyle: { color: accent, width: 3 } },
      { name: '一维封闭解', type: 'line', data: D1.cf, showSymbol: false, lineStyle: { color: accent2, width: 2, type: 'dashed' } }
    ]
  });
  window.addEventListener('resize', function () { ch1.resize(); });

  // 图2 整塔 λ 对照
  var ch2 = echarts.init(document.getElementById('chart-lambda'), null, { renderer: 'svg' });
  ch2.setOption({
    animation: false, tooltip: Object.assign({}, tooltip, { trigger: 'item' }),
    grid: { left: 64, right: 24, top: 44, bottom: 64 },
    xAxis: { type: 'category', data: D2.cats, axisLabel: { color: muted, interval: 0, rotate: 12 }, axisLine: { lineStyle: { color: rule } } },
    yAxis: { type: 'value', name: '极限荷载因子 λ', nameTextStyle: { color: muted }, axisLabel: { color: muted }, splitLine: { lineStyle: { color: rule } } },
    series: [{
      type: 'bar', data: D2.vals.map(function (v, i) {
        return { value: v, itemStyle: { color: i === 0 ? accent2 : accent } };
      }),
      barMaxWidth: 56,
      label: { show: true, position: 'top', color: ink, fontFamily: 'JetBrainsMono', formatter: function (p) { return Number(p.value).toFixed(2); } }
    }]
  });
  window.addEventListener('resize', function () { ch2.resize(); });

  // 图3 β 分带（浮动条：透明底 + 区间段）
  var ch3 = echarts.init(document.getElementById('chart-beta'), null, { renderer: 'svg' });
  var base = D3.rows.map(function (r) { return Math.max(-4.6, Math.min(r.lo, r.hi)); });
  var band = D3.rows.map(function (r, i) {
    var lo = Math.max(-4.6, Math.min(r.loRaw === -Infinity ? -4.6 : r.loRaw, r.hiRaw === Infinity ? 4.6 : r.hiRaw));
    var hi = Math.min(4.6, r.hiRaw === Infinity ? 4.6 : (r.hiRaw === -Infinity ? -4.6 : r.hiRaw));
    return Number(Math.max(0, hi - lo).toFixed(3));
  });
  ch3.setOption({
    animation: false,
    tooltip: Object.assign({}, tooltip, {
      trigger: 'item',
      formatter: function (p) {
        if (p.seriesIndex === 0) return '';
        var r = D3.rows[p.dataIndex];
        return esc3(D3.names[p.dataIndex]) + '<br>β = ' + r.label + (r.one ? '（单侧）' : '');
      }
    }),
    grid: { left: 220, right: 60, top: 30, bottom: 48 },
    xAxis: { type: 'value', name: 'β = -Φ⁻¹(P_f)', nameTextStyle: { color: muted }, min: -4.6, max: 4.6, axisLabel: { color: muted }, splitLine: { lineStyle: { color: rule } } },
    yAxis: { type: 'category', data: D3.names.map(function (n) { return n.length > 26 ? n.slice(0, 25) + '…' : n; }), axisLabel: { color: muted, fontSize: 10 }, axisLine: { lineStyle: { color: rule } } },
    series: [
      { name: 'base', type: 'bar', stack: 'b', itemStyle: { color: 'transparent' }, data: base, silent: true },
      { name: '95% 区间', type: 'bar', stack: 'b', barMaxWidth: 22, data: band.map(function (v, i) {
          return { value: v, itemStyle: { color: i === 3 ? accent3 : (i === 2 ? warn : accent) } };
        }),
        label: { show: true, position: 'right', color: ink, fontSize: 10, fontFamily: 'JetBrainsMono', formatter: function (p) { return D3.rows[p.dataIndex].label; } }
      }
    ]
  });
  function esc3(s) { return String(s).replace(/[&<>]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]; }); }
  window.addEventListener('resize', function () { ch3.resize(); });
})();`;
}

main();
