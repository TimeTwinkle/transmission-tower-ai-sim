'use strict';
/* =====================================================================
 * tools/anchor-stats.js — 源锚定校验批量统计（R3：LLM evidence 可信度）
 * ---------------------------------------------------------------------
 * 用法：
 *   node tools/anchor-stats.js <样本目录或文件...> [--limit N]
 * 样本：目录内 .txt/.md 计算书文本（逐份走 /api/agent/analyze 全链云端抽取）。
 * 产出：控制台汇总表 + server/data/evidence/anchor_stats_<ts>.json（证据工件）。
 * 判读：
 *   · not_found 率   = LLM 编造/改写原文片段占比（越高 LLM evidence 越不可信）
 *   · rejected 率    = 片段真在但值对不上（LLM 张冠李戴）
 *   · anchored 率    = 可直接采信率
 * 样本量 < 10 时只记录，不下"可信阈值"结论。
 * ===================================================================== */
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.resolve(__dirname, '..');

const args = process.argv.slice(2);
const limitIdx = args.indexOf('--limit');
const limit = limitIdx >= 0 ? Number(args[limitIdx + 1]) : 0;
const inputs = args.filter((a, i) => a !== '--limit' && i < args.length && !(limitIdx >= 0 && (i === limitIdx || i === limitIdx + 1)));
if (!inputs.length) {
  console.log('用法：node tools/anchor-stats.js <样本目录或文件...> [--limit N]');
  process.exit(1);
}

/* 收集样本文件 */
const files = [];
inputs.forEach((p) => {
  const abs = path.resolve(p);
  const st = fs.statSync(abs);
  if (st.isDirectory()) {
    fs.readdirSync(abs).forEach((f) => {
      const fp = path.join(abs, f);
      if (/\.(txt|md)$/i.test(f) && fs.statSync(fp).isFile()) files.push(fp);
    });
  } else if (/\.(txt|md)$/i.test(abs)) files.push(abs);
});
if (limit > 0) files.length = Math.min(files.length, limit);
if (!files.length) { console.error('没有 .txt/.md 样本'); process.exit(1); }

const service = require(path.join(ROOT, 'server', 'agent', 'service.js'));

(async () => {
  const rows = [];
  for (const f of files) {
    const text = fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '');
    const name = path.basename(f);
    process.stdout.write('· ' + name + ' (' + text.length + ' 字) … ');
    const r = await service.analyze({ text, filename: name, repair_loop: false });
    if (!r.ok) { console.log('失败：' + (r.error || '未知')); rows.push({ file: name, error: r.error || 'analyze 失败' }); continue; }
    const av = r.anchor_verification || { claims: [], summary: { total: 0, anchored: 0, rejected: 0, not_found: 0, orphan: 0 } };
    const gate = (r.constraints && r.constraints.anchor_gate) || {};
    rows.push({
      file: name,
      chars: text.length,
      summary: av.summary,
      not_trusted: (gate.not_trusted || []).map((c) => ({ id: c.id, status: c.status, value: c.value })),
      anchored_samples: av.claims.filter((c) => c.status === 'anchored').slice(0, 3).map((c) => ({ id: c.id, value: c.value, snippet: c.anchor && c.anchor.snippet })),
      induction_mode: r.paradigm && r.paradigm.induction_mode,
    });
    const s = av.summary;
    console.log('total=' + s.total + ' anchored=' + s.anchored + ' rejected=' + s.rejected + ' not_found=' + s.not_found + ' orphan=' + s.orphan);
  }

  /* 汇总 */
  const tot = { total: 0, anchored: 0, rejected: 0, not_found: 0, orphan: 0 };
  rows.forEach((r) => { if (r.summary) Object.keys(tot).forEach((k) => { tot[k] += r.summary[k] || 0; }); });
  const pct = (n, d) => (d ? (100 * n / d).toFixed(1) + '%' : '—');
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const report = {
    generated_at: ts,
    sample_count: rows.length,
    sample_files: rows.map((r) => r.file),
    per_sample: rows,
    totals: tot,
    rates: { anchored: pct(tot.anchored, tot.total), rejected: pct(tot.rejected, tot.total), not_found: pct(tot.not_found, tot.total), orphan: pct(tot.orphan, tot.total) },
    note: '样本量 < 10 时仅记录，不下可信阈值结论；not_found 高 = LLM 编造片段；rejected 高 = 张冠李戴。',
  };
  const outDir = path.join(ROOT, 'server', 'data', 'evidence');
  fs.mkdirSync(outDir, { recursive: true });
  const out = path.join(outDir, 'anchor_stats_' + ts + '.json');
  fs.writeFileSync(out, JSON.stringify(report, null, 2), 'utf8');

  console.log('\n==== 汇总（' + rows.length + ' 份样本）====');
  console.log('主张合计 ' + tot.total + ' · anchored ' + tot.anchored + ' (' + report.rates.anchored + ') · rejected ' + tot.rejected + ' (' + report.rates.rejected + ') · not_found ' + tot.not_found + ' (' + report.rates.not_found + ') · orphan ' + tot.orphan + ' (' + report.rates.orphan + ')');
  if (rows.length < 10) console.log('⚠ 样本量 ' + rows.length + ' < 10：只记录，不下可信阈值结论。');
  console.log('报告已写：' + out);
  process.exit(0);
})().catch((e) => { console.error('FATAL', e); process.exit(2); });
