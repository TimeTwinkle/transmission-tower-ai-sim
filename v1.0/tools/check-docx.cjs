/* check-docx.cjs — 计算书 Word（.docx）回归
 * 覆盖：GET 内置案例导出、八段标题、C-1..C-6、两处图件、ZIP 结构、数值与 trace 一致；
 *       POST 任意结构导出；空请求体 400。
 * 运行：node tools/check-docx.cjs（需 8899 服务运行）
 */
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('node:zlib');
const { planTower } = require('../server/design/towerGen.js');
const loadcases = require('../server/core/loadcases.js');

const BASE = process.env.BASE || 'http://127.0.0.1:8899';
const ROOT = path.join(__dirname, '..');
let pass = 0;
let fail = 0;
function check(name, cond, detail) {
  if (cond) { pass += 1; console.log('PASS', name); }
  else { fail += 1; console.log('FAIL', name, detail == null ? '' : detail); }
}

function unzip(buf) {
  const out = {};
  let off = 0;
  while (off + 30 <= buf.length && buf.readUInt32LE(off) === 0x04034b50) {
    const method = buf.readUInt16LE(off + 8);
    const compSize = buf.readUInt32LE(off + 18);
    const nameLen = buf.readUInt16LE(off + 26);
    const extraLen = buf.readUInt16LE(off + 28);
    const name = buf.slice(off + 30, off + 30 + nameLen).toString('ascii');
    const start = off + 30 + nameLen + extraLen;
    const data = buf.slice(start, start + compSize);
    out[name] = method === 8 ? zlib.inflateRawSync(data) : data;
    off = start + compSize;
  }
  return out;
}

const HEADINGS = ['〇、任务要求', '一、设计参数', '二、荷载组合', '三、抽取证据', '三·图', '四、结构模型', '五、求解结果', '六、判据逐条验算', '七、材料用量核对'];

(async () => {
  const getUrl = BASE + '/api/kernel/calc-book.docx?case=level1_4kg_sym&mesh=generated';
  const res = await fetch(getUrl);
  check('GET docx 200', res.status === 200, res.status);
  check('Content-Type 为 Word', /wordprocessingml\.document/.test(res.headers.get('content-type') || ''), res.headers.get('content-type'));
  check('Content-Disposition 为附件', /attachment; filename=.*\.docx/.test(res.headers.get('content-disposition') || ''), res.headers.get('content-disposition'));
  const buf = Buffer.from(await res.arrayBuffer());
  check('docx 文件 > 30KB', buf.length > 30 * 1024, buf.length);
  check('ZIP magic PK', buf.slice(0, 4).toString('hex') === '504b0304', buf.slice(0, 4).toString('hex'));

  const entries = unzip(buf);
  const names = Object.keys(entries);
  for (const must of ['[Content_Types].xml', '_rels/.rels', 'word/document.xml', 'word/styles.xml', 'word/_rels/document.xml.rels']) {
    check('包含 ' + must, names.includes(must));
  }
  check('至少 2 张图片', names.filter((n) => /^word\/media\/image\d+\.png$/.test(n)).length >= 2, names.filter((n) => /media/.test(n)).join(','));
  check('图片为 PNG', entries['word/media/image1.png'].slice(0, 8).toString('hex') === '89504e470d0a1a0a');

  const xml = entries['word/document.xml'].toString('utf8');
  for (const h of HEADINGS) check('八段标题：' + h, xml.includes(h));
  for (const c of ['C-1', 'C-2', 'C-3', 'C-4', 'C-5', 'C-6']) check('判据 ' + c, xml.includes(c));
  check('图片关系引用 ≥2', (xml.match(/r:embed=/g) || []).length >= 2, (xml.match(/r:embed=/g) || []).length);
  check('表格数量 ≥8', (xml.match(/<w:tbl>/g) || []).length >= 8, (xml.match(/<w:tbl>/g) || []).length);
  check('材料规格表存在', xml.includes('竹杆 930×2×2.0') || xml.includes('竹杆 930×3×3.0'), 'material label');

  /* 数值与 trace 一致 */
  const t = await fetch(BASE + '/api/kernel/calc-book?case=level1_4kg_sym&mesh=generated&format=json').then((r) => r.json());
  const disp = String(Number(Number(t.responses.deflection_mm).toFixed(6)));
  check('位移数值与 trace 一致（' + disp + '）', xml.includes(disp), disp);
  check('结构计数与 trace 一致', xml.includes(`节点 ${t.model.nodes.length} · 杆件 ${t.model.bars.length}`), `节点 ${t.model.nodes.length} · 杆件 ${t.model.bars.length}`);

  const outDir = path.join(ROOT, '.tmp/check-docx');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'calc-book-get.docx'), buf);

  /* POST 任意结构 */
  const plan = planTower({ height: 600, base: 200, top: 50, arm: 225, layers: 3, bay: 1, section: '2x2', screw: 8, topology: 'v3' });
  const body = {
    schema_version: '1.0', solver: 'formula', case_id: 'docx-post', load_case: 'level1_4kg_sym',
    material: { E_GPa: 6, tensile_MPa: 60, compressive_MPa: 30, density_g_cm3: 0.8 },
    criteria_config: {
      gamma_R: 1.5, euler_mu: 1, overturn_FS_min: 1.5, deflection_ratio_den: 250,
      screw_count: 8, screws_per_foot: 8, stability: { system: 'bamboo_custom', method: 'lambda_c' },
    },
    structure: plan.solver,
    requirement: 'POST 测试：塔高 600 mm，横担挂点 500 mm。',
    load_cases: loadcases.getCases(),
    title: 'POST 测试计算书',
  };
  const pr = await fetch(BASE + '/api/report/docx', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  check('POST docx 200', pr.status === 200, pr.status);
  const pbuf = Buffer.from(await pr.arrayBuffer());
  check('POST docx ZIP', pbuf.slice(0, 4).toString('hex') === '504b0304');
  const pxml = unzip(pbuf)['word/document.xml'].toString('utf8');
  check('POST docx 八段齐全', HEADINGS.every((h) => pxml.includes(h)));
  check('POST docx 标题生效', pxml.includes('POST 测试计算书'));
  check('POST docx 任务要求生效', pxml.includes('POST 测试：塔高 600 mm'));
  fs.writeFileSync(path.join(outDir, 'calc-book-post.docx'), pbuf);

  const er = await fetch(BASE + '/api/report/docx', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  check('POST 空请求体 400', er.status === 400, er.status);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('FATAL', e && e.stack || e.message); process.exit(1); });
