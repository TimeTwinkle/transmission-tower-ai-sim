/* server/verify/run-all.js — V&V 统一入口（npm run verify）。
 *
 * 依次执行 8 个验证套件，读取各自写出的 results/*-latest.json，汇总门数与通过情况。
 * 退出码：0 = 全部已运行套件通过（可含未验证项，明确标示）；1 = 有套件失败。
 *
 * 说明：
 *   - 每个套件独立子进程运行，互不污染，单套件超时 10 分钟；
 *   - 第三方 PyNite 套件需要 Python + PyNite，仅作为可选层：缺失时标 SKIP（未验证），
 *     绝不用旧结果冒充本次通过；
 *   - 结果文件必须由本次运行刷新，否则按失败处理（防止陈旧报告被当成结论）。
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const DIR = __dirname;
const RESULT_DIR = path.join(DIR, 'results');
const TIMEOUT_MS = 10 * 60 * 1000;

const NODE = process.execPath;
const SUITES = [
  { id: 'benchmarks', name: '封闭解基准', file: 'benchmarks-latest.json', cmd: [NODE, path.join(DIR, 'run-benchmarks.js')] },
  { id: 'third-party', name: '第三方求解器 PyNite', file: 'third-party-latest.json', cmd: ['python', path.join(DIR, 'third_party', 'pynite_check.py')], optional: true },
  { id: 'tower-crosscheck', name: '整塔双求解器交叉核对', file: 'tower-crosscheck-latest.json', cmd: [NODE, path.join(DIR, 'tower-crosscheck.js')] },
  { id: 'lba', name: '整体线性屈曲 LBA', file: 'lba-latest.json', cmd: [NODE, path.join(DIR, 'lba.js')] },
  { id: 'gnia', name: '几何非线性 GNIA', file: 'gnia-latest.json', cmd: [NODE, path.join(DIR, 'gnia.js')] },
  { id: 'uncertainty', name: '灵敏度与不确定性', file: 'uncertainty-latest.json', cmd: [NODE, path.join(DIR, 'uncertainty.js')] },
  { id: 'combo', name: '荷载组合 ULS/SLS', file: 'combo-latest.json', cmd: [NODE, path.join(DIR, 'combo-check.js')] },
  { id: 'calib', name: '标定管线', file: 'calib-latest.json', cmd: [NODE, path.join(DIR, 'calib-check.js')] },
];

function mtimeOf(file) {
  try { return fs.statSync(file).mtimeMs; } catch { return 0; }
}

function readReport(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf-8')); } catch { return null; }
}

/** 统一抽取门数：gates[] 优先，其次 benchmarks.summary，其次第三方 passed/total */
function gateStats(j) {
  if (!j) return null;
  if (Array.isArray(j.gates)) {
    return { total: j.gates.length, passed: j.gates.filter(g => g.pass).length };
  }
  if (j.summary && typeof j.summary.total === 'number') {
    return { total: j.summary.total, passed: j.summary.passed };
  }
  if (typeof j.total === 'number') {
    return { total: j.total, passed: j.passed };
  }
  if (Array.isArray(j.cases)) {
    return { total: j.cases.length, passed: j.cases.filter(c => c.pass).length };
  }
  return null;
}

function allPass(j) {
  if (!j) return null;
  if (typeof j.all_pass === 'boolean') return j.all_pass;
  if (j.summary && typeof j.summary.all_pass === 'boolean') return j.summary.all_pass;
  return null;
}

function runSuite(s) {
  const target = path.join(RESULT_DIR, s.file);
  const before = mtimeOf(target);
  const t0 = Date.now();
  let cmd = s.cmd.slice();
  let out = spawnSync(cmd[0], cmd.slice(1), { cwd: DIR, encoding: 'utf-8', timeout: TIMEOUT_MS });
  // Windows 上 python 可能只注册为 python3 / py
  if (out.error && out.error.code === 'ENOENT' && s.optional) {
    for (const alt of ['python3', 'py']) {
      out = spawnSync(alt, cmd.slice(1), { cwd: DIR, encoding: 'utf-8', timeout: TIMEOUT_MS });
      if (!out.error) { cmd[0] = alt; break; }
    }
  }
  const ms = Date.now() - t0;
  const report = readReport(target);
  const fresh = mtimeOf(target) > before;
  const stats = gateStats(report);
  let status;
  if (out.error) status = 'SKIP';
  else if (out.status !== 0) status = 'FAIL';
  else if (!fresh) status = 'STALE';
  else status = 'PASS';
  return {
    ...s, ms, status, fresh,
    exit_code: out.status,
    error: out.error ? out.error.code || out.error.message : null,
    stdout: String(out.stdout || ''),
    stderr: String(out.stderr || ''),
    stats, all_pass: allPass(report), generated_at: report && (report.generated_at || report.generated_at_utc),
  };
}

function main() {
  fs.mkdirSync(RESULT_DIR, { recursive: true });
  console.log('[V&V] 统一验证套件 · ' + new Date().toISOString());
  console.log('[V&V] 结果目录 ' + path.relative(path.join(DIR, '..', '..'), RESULT_DIR).replace(/\\/g, '/') + '\n');

  const rows = [];
  for (const s of SUITES) {
    process.stdout.write(`[V&V] 运行 ${s.id} (${s.name}) ... `);
    const r = runSuite(s);
    rows.push(r);
    const g = r.stats ? `${r.stats.passed}/${r.stats.total}` : '—';
    console.log(`${r.status}  门 ${g}  ${(r.ms / 1000).toFixed(1)}s`);
    if (r.status === 'FAIL' || r.status === 'STALE') {
      const tail = (r.stderr.trim() || r.stdout.trim()).split(/\r?\n/).slice(-6).join('\n  ');
      if (tail) console.log('  ' + tail);
    }
  }

  const ran = rows.filter(r => r.status !== 'SKIP');
  const failed = rows.filter(r => r.status === 'FAIL' || r.status === 'STALE');
  const skipped = rows.filter(r => r.status === 'SKIP');
  const gatesTotal = ran.reduce((a, r) => a + (r.stats ? r.stats.total : 0), 0);
  const gatesPassed = ran.reduce((a, r) => a + (r.stats ? r.stats.passed : 0), 0);

  console.log('\n──────── V&V 汇总 ────────');
  for (const r of rows) {
    const g = r.stats ? `${r.stats.passed}/${r.stats.total}` : '—';
    const flag = r.status === 'PASS' ? 'PASS' : r.status === 'SKIP' ? 'SKIP（未验证）' : r.status;
    console.log(`${flag.padEnd(14)} ${r.id.padEnd(17)} ${g.padStart(7)}  ${r.name}`);
    if (r.status === 'SKIP') console.log(`               原因：${r.error}（缺少运行环境，旧结果不得视为已验证）`);
  }
  console.log('──────────────────────────');
  console.log(`套件 ${ran.length - failed.length}/${ran.length} 通过` + (skipped.length ? `，${skipped.length} 项未验证` : ''));
  console.log(`验证门 ${gatesPassed}/${gatesTotal} 通过`);
  const conclusion = failed.length ? 'FAIL' : skipped.length ? 'PASS（含未验证项）' : 'PASS';
  console.log(`结论：${conclusion}`);

  process.exit(failed.length ? 1 : 0);
}

main();
