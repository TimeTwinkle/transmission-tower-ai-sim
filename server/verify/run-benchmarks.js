/* CLI: node server/verify/run-benchmarks.js —— 全项 fail 则退出码 1，供 CI/回归调用 */
'use strict';
const { runBenchmarks } = require('./benchmarks');
const r = runBenchmarks();
for (const c of r.cases) {
  console.log(`${c.pass ? 'PASS' : 'FAIL'}  ${c.id}  ${c.name}  expected=${c.expected} actual=${c.actual} rel_err=${c.rel_err.toExponential(2)} tol=${c.tol} [${c.evidence_level}]`);
}
console.log(`\n${r.summary.passed}/${r.summary.total} passed · all_pass=${r.summary.all_pass}`);
console.log('报告: server/verify/results/benchmarks-latest.json');
process.exit(r.summary.all_pass ? 0 : 1);
