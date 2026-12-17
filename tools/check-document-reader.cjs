/* check-document-reader.cjs — 文档读取统一契约 + 约束文档分类回归
 * 覆盖：
 *   1. 中南第 5 届 PDF（有文字层）→ method=text、判为约束文档
 *   2. 河海 2026 DOCX（正文可用）→ method=text、判为约束文档
 *   3. 全国 2019 扫描件（无文字层）→ needs_review=true（不跑 VLM，保持回归快）
 * 运行：node tools/check-document-reader.cjs
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { readDocument } = require('../server/intake/document-reader.js');
const { classifyConstraintDoc } = require('../server/intake/doc-classifier.js');

const ROOT = path.join(__dirname, '..');
let pass = 0;
let fail = 0;
function check(name, cond, detail) {
  if (cond) { pass += 1; console.log('PASS', name); }
  else { fail += 1; console.log('FAIL', name, detail == null ? '' : detail); }
}
function read(rel) {
  const p = path.join(ROOT, rel);
  if (!fs.existsSync(p)) throw new Error('缺少样本文件: ' + rel);
  return fs.readFileSync(p);
}

(async () => {
  /* 1. 中南赛题：文字层可用 */
  const z = await readDocument({ buffer: read('server/data/cases/_external-contests/zhongnan-5th.pdf'), filename: 'zhongnan-5th.pdf', mode: 'text' });
  check('中南赛题 读取成功', z.ok === true, JSON.stringify(z.evidence));
  check('中南赛题 method=text', z.method === 'text', z.method);
  check('中南赛题 needs_review=false', z.needs_review === false, JSON.stringify(z.quality));
  const cz = classifyConstraintDoc(z.text, { rootDir: ROOT });
  check('中南赛题 判为约束文档', cz.is_constraint_doc === true, cz.note);

  /* 2. 河海 DOCX：正文可用 */
  const d = await readDocument({ buffer: read('server/data/cases/hehai-2026-tower/original.docx'), filename: 'original.docx', mode: 'text' });
  check('河海 DOCX 读取成功', d.ok === true, JSON.stringify(d.evidence));
  check('河海 DOCX method=text', d.method === 'text', d.method);
  const cd = classifyConstraintDoc(d.text, { rootDir: ROOT });
  check('河海 DOCX 判为约束文档', cd.is_constraint_doc === true, cd.note);

  /* 3. 扫描件：文字层不可用 → 标记需复核 */
  const n = await readDocument({ buffer: read('server/data/cases/_external-contests/nscs-2019.pdf'), filename: 'nscs-2019.pdf', mode: 'text' });
  check('扫描件 标记需复核', n.needs_review === true, JSON.stringify(n.quality));

  /* 4. 反例：无关文本不应被判为约束文档 */
  const neg = classifyConstraintDoc('本文介绍咖啡豆的烘焙曲线与风味轮，与结构工程无关。', { rootDir: ROOT });
  check('无关文本 判为非约束文档', neg.is_constraint_doc === false, neg.note);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.log('FATAL', e.message);
  process.exit(1);
});
