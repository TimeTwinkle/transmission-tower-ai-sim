/* tools/acceptance-extract-real.cjs — 真实赛题文件全链路验收（T4 验收：A 真件全链路 + B 识别层稳定性）
 * ---------------------------------------------------------------------
 * 用法：node tools/acceptance-extract-real.cjs [原pdf路径] [原docx路径]
 * 缺省路径 = 参考包 C:/Users/TimeTwinkle/Downloads/输电塔_完整交付包_20261128_1796353791005888604/01_前端真源_pub_当前线上版本/pub/
 *
 * 验收内容：
 *   ① original.pdf：提取内嵌 JPEG（DCTDecode 流）→ 本地 /api/parse/extract-vision（≤6 图，前端同款限制）
 *   ② original.docx：提取内嵌图 + 正文（zip 复刻 understand.js 前端逻辑）→ 同路由
 *   ③ 评估：design_init 命中项 / 铁律2 合规（无坐标表→model 空）/ deterministic_fixups 旗 / boundary
 *   ④ design_init → deriveDesignVars + towerGen.planTower → 画布可灌入性（节点/杆件数 + checks）
 */
'use strict';
const fs = require('fs');
const zlib = require('zlib');
const path = require('path');

const PKG = 'C:/Users/TimeTwinkle/Downloads/输电塔_完整交付包_20261128_1796353791005888604/01_前端真源_pub_当前线上版本/pub';
const PDF = process.argv[2] ? path.resolve(process.argv[2]) : path.join(PKG, 'original.pdf');
const DOCX = process.argv[3] ? path.resolve(process.argv[3]) : path.join(PKG, 'original.docx');
const API = process.env.ACCEPTANCE_API || 'http://127.0.0.1:8899';

/* ---------- PDF 内嵌 JPEG 提取（DCTDecode 流，字节直取） ---------- */
function pdfEmbeddedJpegs(buf) {
  const s = buf.toString('latin1');
  const out = [];
  let pos = 0;
  for (;;) {
    const si = s.indexOf('stream\n', pos);
    if (si < 0) break;
    const headerEnd = si + 7;
    const di = s.lastIndexOf('>>', headerEnd, headerEnd);
    const region = di >= 0 && di < headerEnd ? s.slice(Math.max(0, di - 400), headerEnd) : s.slice(Math.max(0, headerEnd - 400), headerEnd);
    if (/DCTDecode/.test(region)) {
      const ei = s.indexOf('endstream', headerEnd);
      if (ei < 0) break;
      let data = buf.subarray(headerEnd, ei);
      if (data[0] !== 0xFF || data[1] !== 0xD8) { pos = headerEnd; continue; }
      const markerEnd = data.length > 4 && data[data.length - 2] === 0xD9 ? data.length - 2 : data.length;
      data = data.subarray(0, markerEnd >= 2 ? markerEnd : data.length);
      /* 扫描 PDF 的 DCTDecode 流常被截断（缺 FF D9 结束标记），上游解码器会报 truncated → 补齐 */
      if (data.length < 4 || data[data.length - 2] !== 0xFF || data[data.length - 1] !== 0xD9) data = Buffer.concat([data, Buffer.from([0xFF, 0xD9])]);
      out.push({ label: 'original.pdf·内嵌图' + (out.length + 1), base64: data.toString('base64'), size: data.length });
    }
    pos = headerEnd;
  }
  return out;
}

/* ---------- DOCX（ZIP）内嵌图 + 正文（复刻 understand.js 前端逻辑） ---------- */
function zipEntries(u8, prefix) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let eocd = -1;
  for (let i = u8.length - 22; i >= 0 && i > u8.length - 22 - 65557; i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return [];
  const n = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const out = [];
  for (let k = 0; k < n; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
    const fnLen = dv.getUint16(p + 28, true), exLen = dv.getUint16(p + 30, true), cmLen = dv.getUint16(p + 32, true);
    const lho = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(u8.subarray(p + 46, p + 46 + fnLen));
    if (name.indexOf(prefix) === 0) {
      const lfn = dv.getUint16(lho + 26, true), lex = dv.getUint16(lho + 28, true);
      const ds = lho + 30 + lfn + lex;
      out.push({ name, method, csize, data: u8.subarray(ds, ds + csize) });
    }
    p += 46 + fnLen + exLen + cmLen;
  }
  return out;
}
function docxImages(buf) {
  const u8 = new Uint8Array(buf);
  const entries = zipEntries(u8, 'word/media/');
  return entries
    .filter((e) => /\.(png|jpe?g|webp|gif)$/i.test(e.name) && e.csize > 100 && e.csize < 4 * 1024 * 1024)
    .slice(0, 8)
    .map((e) => {
      let d = e.data;
      if (e.method === 8) { try { d = zlib.inflateRawSync(d); } catch { d = null; } }
      if (!d) return null;
      return { label: 'original.docx·' + e.name.split('/').pop(), base64: Buffer.from(d).toString('base64'), mime: /\.(png|jpe?g|webp|gif)$/i.test(e.name) ? 'image/' + e.name.split('.').pop().replace('jpg', 'jpeg') : 'image/png', size: d.length };
    })
    .filter(Boolean);
}
function docxText(buf) {
  const u8 = new Uint8Array(buf);
  const entries = zipEntries(u8, 'word/document.xml');
  if (!entries.length) return '';
  let d = entries[0].data;
  if (entries[0].method === 8) d = zlib.inflateRawSync(d);
  const xml = Buffer.from(d).toString('utf8');
  const paras = xml.split(/<\/w:p>/);
  return paras
    .map((p) => (p.match(/<w:t[^>]*>([^<]*)<\/w:t>/g) || []).map((m) => m.replace(/<[^>]+>/g, '')).join(''))
    .filter((s) => s.trim())
    .join('\n');
}

/* ---------- 验收评估 ---------- */
const EXPECT = { tower_height_mm: 600, base_width_mm: 200, top_width_mm: 50, arm_total_mm: 500, arm_bottom_mm: 400, section_id: '2x2', E_GPa: 6, density_g_cm3: 0.8, tensile_MPa: 60, compressive_MPa: 30, screw_count: 8 };
function evalExtracted(ex) {
  const hit = [], miss = [];
  Object.keys(EXPECT).forEach((k) => {
    if (ex[k] != null && String(ex[k]).trim() !== '') hit.push(k + '=' + ex[k]);
    else miss.push(k);
  });
  return { hit, miss, coverage: hit.length / Object.keys(EXPECT).length };
}

async function postExtract(label, body) {
  const t0 = Date.now();
  const r = await fetch(API + '/api/parse/extract-vision', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const j = await r.json();
  const ms = ((Date.now() - t0) / 1000).toFixed(1);
  console.log('\n================ ' + label + ' ================');
  console.log('HTTP', r.status, '| ok:', j.ok, '| 耗时', ms + 's | L1:', JSON.stringify(j.extract_context || null));
  if (!j.ok) { console.log('FAIL:', j.code, j.error, '\nhint:', j.hint); return null; }
  const ex = j.extracted || {};
  const ev = evalExtracted(ex);
  console.log('design_init 命中 ' + ev.hit.length + '/' + Object.keys(EXPECT).length + '（' + Math.round(ev.coverage * 100) + '%）：' + ev.hit.join(' '));
  if (ev.miss.length) console.log('  缺：' + ev.miss.join('、'));
  const m = j.data && j.data.model;
  const modelOk = !(m && ((m.nodes || []).length || (m.bars || []).length));
  console.log('铁律2（无坐标表→model 空）：' + (modelOk ? 'PASS' : 'FAIL（nodes=' + ((m || {}).nodes || []).length + '）'));
  console.log('deterministic_fixups：', (j.deterministic_fixups || []).length ? j.deterministic_fixups.join(' | ') : '无');
  console.log('boundary：', String((j.data && j.data.boundary) || '').slice(0, 160));
  return ex;
}

function towerGenFrom(ex) {
  const ROOT = path.resolve(__dirname, '..');
  const { deriveDesignVars } = require(path.join(ROOT, 'server', 'param', 'derive-design.js'));
  const { planTower } = require(path.join(ROOT, 'server', 'design', 'towerGen.js'));
  const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);
  const p = {
    tower_height: num(ex.tower_height_mm), base_width: num(ex.base_width_mm), top_width: num(ex.top_width_mm),
    cross_arm_length: num(ex.arm_total_mm), cross_arm_elevation: num(ex.arm_bottom_mm),
  };
  const derive = (p.tower_height != null || p.top_width != null || p.cross_arm_length != null) ? deriveDesignVars(p, null) : null;
  const REF = (() => { try { const g = require(path.join(ROOT, 'server', 'data', 'reference', 'geometry_rules.json')); return g; } catch { return null; } })();
  const ref = REF && REF.derived ? REF : null;
  const env = REF && REF.envelope ? REF.envelope : {};
  const q = {
    height: p.tower_height || env.tower_height_mm || 600,
    base: p.base_width || (env.base_mm || [])[0] || 200,
    top: p.top_width || (env.top_mm || [])[0] || 50,
    arm: (derive && derive.derived.arm && derive.derived.arm.value > 0) ? derive.derived.arm.value : (ref ? ref.derived.arm_overhang_mm : 40),
    layers: derive && derive.derived.levels ? derive.derived.levels.value : (ref ? ref.derived.layers : 12),
    bay: derive && derive.derived.bay ? derive.derived.bay.value : (ref ? ref.derived.bay : 1),
    section: ex.section_id || '2x2', screw: ex.screw_count || 8,
  };
  const res = planTower(q);
  return { q, res, derive };
}

(async () => {
  if (!fs.existsSync(PDF) || !fs.existsSync(DOCX)) { console.error('FAIL: 文件不存在 ' + PDF + ' / ' + DOCX); process.exit(1); }
  const pdfImgs = pdfEmbeddedJpegs(fs.readFileSync(PDF));
  pdfImgs.sort((a, b) => b.size - a.size); // 大图在前（标注更清晰）
  const pdfSlice = pdfImgs.slice(0, 6).map((i) => ({ label: i.label, base64: i.base64, mime: 'image/jpeg' }));
  const docx = fs.readFileSync(DOCX);
  const dImgs = docxImages(docx).map((i) => ({ label: i.label, base64: i.base64, mime: i.mime }));
  const dText = docxText(docx);
  console.log('素材：pdf 内嵌 JPEG ' + pdfImgs.length + ' 张（送 ' + pdfSlice.length + ' 张，前端同款上限）；docx 内嵌图 ' + dImgs.length + ' 张 + 正文 ' + dText.length + ' 字');

  const exPdf = await postExtract('① original.pdf（纯图通道，40–70DPI 扫描）', { text: '', image_base64s: pdfSlice, filename: 'original.pdf' });
  const exDocx = await postExtract('② original.docx（图 + 正文）', { text: dText, image_base64s: dImgs, filename: 'original.docx' });
  /* ③ 混流：PDF 扫描件（图纸）+ DOCX 正文 —— 模拟"同批赛题文件一起喂"，验证图文互补 */
  const exMixed = await postExtract('③ 混流（pdf 4 图 + docx 正文）', { text: dText, image_base64s: pdfImgs.slice(0, 4).map((i) => ({ label: i.label, base64: i.base64, mime: 'image/jpeg' })), filename: 'original.pdf+docx' });

  for (const [name, ex] of [['pdf', exPdf], ['docx', exDocx], ['mixed', exMixed]]) {
    if (!ex) continue;
    console.log('\n================ ④ ' + name + ' → towerGen 画布灌入性 ================');
    try {
      const { q, res, derive } = towerGenFrom(ex);
      console.log('towerGen 参数:', JSON.stringify(q));
      console.log('derive notes:', derive.notes.length ? derive.notes.join('；') : '无');
      const c = res.counts || {};
      console.log('planTower：节点 ' + (c.nodes || '—') + '，杆件 ' + (c.bars || '—') + '，层间 ' + (c.levels || '—'));
      const checks = res.checks || [];
      checks.forEach((k) => console.log('  check[' + (k.pass ? 'PASS' : 'FAIL') + '] ' + k.name + '：实际 ' + k.actual + (k.actual !== k.expect ? ' ≠ 期望 ' + k.expect : '')));
      console.log('checks 全过：' + (checks.length && checks.every((k) => k.pass)));
      (res.adjusted || []).forEach((n) => console.log('  adjusted:', n));
      if (res.material) {
        const mc = res.material;
        console.log('  材料核对：' + JSON.stringify(mc.ok != null ? { ok: mc.ok, note: mc.note } : mc).slice(0, 160));
      }
      if (res.solver) console.log('  solver 网：' + res.solver.nodes.length + ' 节点 / ' + res.solver.bars.length + ' 杆 / fixed ' + res.solver.fixed_nodes.join(',') + ' / load ' + res.solver.load_nodes.map((x) => x.id).join(','));
    } catch (e) {
      console.log('FAIL:', e.message);
    }
  }
  console.log('\n验收完毕。');
})().catch((e) => { console.error('ABORT:', e); process.exit(1); });
