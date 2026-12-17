/* docx.js — 计算书 Word（.docx）生成（零依赖 OOXML + 现有 ZIP 写入器）
 *
 * 八段正文对齐 web-v05/src/services/report.ts，图件证据用内核模型自动投影 PNG：
 *   〇 任务要求 / 一 设计参数 / 二 荷载组合 / 三 抽取证据 / 三·图 图件证据
 *   四 结构模型 / 五 求解结果 / 六 判据逐条验算 / 七 材料用量核对 / 八 边界与可复现信息
 *
 * 原则：文档只排版，不计算；所有数值来自 buildTrace 的返回（t）。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { buildZip } = require('../export/zip.js');
const { renderTowerProjection, pngSize } = require('./png.js');
const { fmtDisp, fmtStress, fmtRatio, fmtLen, fmtForce, fmtMass, fmtMat } = require('./fmt.js');

const CM_TO_EMU = 360000;
const MAX_W_EMU = 15 * CM_TO_EMU;
const MAX_H_EMU = 18 * CM_TO_EMU;

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
}
function fmt(v, n) {
  if (v == null || v === '') return '—';
  if (typeof v === 'number' && Number.isFinite(v)) return String(Number(v.toFixed(n == null ? 4 : n)));
  return String(v);
}
function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/* ---------- OOXML 片段 ---------- */
function run(text, o) {
  o = o || {};
  const props = [];
  if (o.bold) props.push('<w:b/>');
  if (o.color) props.push(`<w:color w:val="${o.color}"/>`);
  props.push(`<w:sz w:val="${o.size || 19}"/>`);
  props.push('<w:rFonts w:ascii="Calibri" w:eastAsia="Microsoft YaHei" w:hAnsi="Calibri"/>');
  return `<w:r><w:rPr>${props.join('')}</w:rPr><w:t xml:space="preserve">${esc(text)}</w:t></w:r>`;
}
function p(text, o) {
  o = o || {};
  const pPr = [];
  if (o.align) pPr.push(`<w:jc w:val="${o.align}"/>`);
  pPr.push(`<w:spacing w:after="${o.after != null ? o.after : 90}" w:line="300" w:lineRule="auto"/>`);
  return `<w:p><w:pPr>${pPr.join('')}</w:pPr>${run(text, o)}</w:p>`;
}
function heading(text, level) {
  return `<w:p><w:pPr><w:spacing w:before="${level === 1 ? 260 : 200}" w:after="120"/><w:outlineLvl w:val="${level === 1 ? 0 : 1}"/></w:pPr>${run(text, { bold: true, size: level === 1 ? 30 : 24, color: '1F4E79' })}</w:p>`;
}
const BORDER = '<w:tblBorders><w:top w:val="single" w:sz="4" w:color="D9E2EC"/><w:left w:val="single" w:sz="4" w:color="D9E2EC"/><w:bottom w:val="single" w:sz="4" w:color="D9E2EC"/><w:right w:val="single" w:sz="4" w:color="D9E2EC"/><w:insideH w:val="single" w:sz="4" w:color="D9E2EC"/><w:insideV w:val="single" w:sz="4" w:color="D9E2EC"/></w:tblBorders>';
function table(rows, opts) {
  opts = opts || {};
  const head = opts.header !== false;
  const trs = rows.map((r, ri) => {
    const tcs = r.map((c) => {
      const isHead = head && ri === 0;
      return `<w:tc><w:tcPr><w:tcW w:w="0" w:type="auto"/></w:tcPr>${p(String(c == null ? '—' : c), { size: isHead ? 18 : 18, bold: isHead, color: isHead ? '1F4E79' : undefined, after: 0 })}</w:tc>`;
    }).join('');
    return `<w:tr>${tcs}</w:tr>`;
  }).join('');
  return `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblLayout w:type="autofit"/>${BORDER}<w:tblCellMar><w:top w:w="40" w:type="dxa"/><w:left w:w="90" w:type="dxa"/><w:bottom w:w="40" w:type="dxa"/><w:right w:w="90" w:type="dxa"/></w:tblCellMar></w:tblPr>${trs}</w:tbl>${p('', { after: 60 })}`;
}
function imageParagraph(relId, cx, cy, name, id) {
  return `<w:p><w:pPr><w:spacing w:after="120"/><w:jc w:val="center"/></w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="${esc(name)}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="${esc(name)}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${relId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
}

/* ---------- 取数 ---------- */
function designFacts(t) {
  const nodes = (t.model && t.model.nodes) || [];
  const bars = (t.model && t.model.bars) || [];
  const zs = nodes.map((n) => Number(n.z));
  const minZ = Math.min(...zs), maxZ = Math.max(...zs);
  const widthAt = (z) => {
    const row = nodes.filter((n) => Math.abs(Number(n.z) - z) < 1e-6);
    if (!row.length) return null;
    return Math.max(...row.map((n) => Number(n.x))) - Math.min(...row.map((n) => Number(n.x)));
  };
  const byId = {};
  for (const n of nodes) byId[String(n.id)] = n;
  const structure = (t.meta && t.meta.params && t.meta.params.structure) || {};
  const loadIds = (structure.load_nodes || []).map((x) => String(x.id != null ? x.id : x));
  const hangSpan = loadIds.length >= 2 && byId[loadIds[0]] && byId[loadIds[1]]
    ? Math.abs(Number(byId[loadIds[0]].x) - Number(byId[loadIds[1]].x)) : null;
  const levels = (structure.meta && structure.meta.levels) || Math.max(0, new Set(zs).size - 1);
  return {
    nodes, bars, minZ, maxZ,
    height: nodes.length ? maxZ - minZ : null,
    base: widthAt(minZ),
    top: widthAt(maxZ),
    hangSpan,
    levels,
    sections: (t.model && t.model.metrics && t.model.metrics.section_ids) || [],
    designVariables: structure.design_variables || {},
    fixedIds: (structure.fixed_nodes || []).map(String),
    loadIds,
    byId,
  };
}

function groupRows(bars) {
  const by = {};
  for (const b of bars) {
    const g = b.group || 'other';
    by[g] = by[g] || { count: 0, maxL: 0, sections: new Set() };
    by[g].count += 1;
    by[g].maxL = Math.max(by[g].maxL, Number(b.L_mm) || 0);
    by[g].sections.add(String(b.section_id || b.section || '—'));
  }
  const rows = [['杆件组', '根数', '最大杆长 mm', '截面']];
  for (const [g, v] of Object.entries(by)) rows.push([g, v.count, fmtLen(v.maxL), Array.from(v.sections).join(' / ')]);
  return rows;
}

function loadRows(t, opts) {
  const current = t.load_case;
  const rows = [['工况', '左侧 kg', '右侧 kg', '持荷 s', '总重 kg', '说明']];
  if (opts.load_cases && Object.keys(opts.load_cases).length) {
    for (const [id, c] of Object.entries(opts.load_cases)) {
      const left = num(c.kg_left) || 0, right = num(c.kg_right) || 0;
      rows.push([
        `${id === current ? '★ ' : ''}${c.label || id}`,
        left, right, num(c.hold_s) || '—', left + right,
        id === current ? '本计算书控制工况' : '参考工况',
      ]);
    }
    return rows;
  }
  const entries = (t.load && t.load.entries) || [];
  const left = entries.filter((e) => e.side === 'left').reduce((s, e) => s + (num(e.kg) || 0), 0);
  const right = entries.filter((e) => e.side === 'right').reduce((s, e) => s + (num(e.kg) || 0), 0);
  rows.push([
    (t.load && t.load.load_case_label) || current || '—',
    left, right, (t.load && t.load.hold_s) || '—', left + right, '当前工况',
  ]);
  return rows;
}

function criteriaRows(t) {
  const list = t.criteria_all || t.criteria_summary || [];
  const rows = [['编号', '判据', '公式', '计算值 R', '阈值 / 依据', '结论']];
  for (const c of list) {
    const verdict = c.undecidable || c.pass == null ? '不可判定' : (c.pass ? '通过' : '未通过');
    rows.push([
      c.id, c.name || '—', c.formula || '—',
      fmtRatio(c.ratio),
      c.threshold || '—', verdict,
    ]);
  }
  return rows;
}

/* ---------- 图片 ---------- */
function collectImages(t, opts) {
  const facts = designFacts(t);
  const out = [];
  const fixed = facts.fixedIds.length ? facts.fixedIds : facts.nodes.filter((n) => n.fixed).map((n) => String(n.id));
  const projection = renderTowerProjection(t.model, {
    width: 900, height: 1200,
    fixed_nodes: fixed,
    load_nodes: facts.loadIds,
  });
  out.push({ label: '结构投影（内核模型自动出图）', note: '侧视 x–z 投影 · 绿=柱脚 · 红=挂点', buffer: projection });
  for (const im of opts.images || []) {
    let buf = null;
    if (Buffer.isBuffer(im.buffer)) buf = im.buffer;
    else if (im.dataUrl) {
      const m = /^data:image\/png;base64,(.+)$/i.exec(String(im.dataUrl));
      if (m) buf = Buffer.from(m[1], 'base64');
    } else if (im.path) {
      try { buf = fs.readFileSync(im.path); } catch (_) { /* 缺图不阻断文档 */ }
    }
    if (buf && pngSize(buf)) out.push({ label: im.label || '图件', note: im.note || '', buffer: buf });
  }
  return out;
}

function imageDisplaySize(buf) {
  const size = pngSize(buf);
  if (!size) return { cx: MAX_W_EMU, cy: MAX_H_EMU };
  const scale = Math.min(MAX_W_EMU / size.width, MAX_H_EMU / size.height);
  return { cx: Math.round(size.width * scale), cy: Math.round(size.height * scale) };
}

/* ---------- 主构建 ---------- */
/**
 * @param {object} t buildTrace 返回
 * @param {object} [opts] { title, requirement, evidence, images, load_cases, load_case }
 * @returns {{buffer:Buffer, xml:string, fileName:string, stats:object}}
 */
function buildCalcBookDocx(t, opts) {
  opts = opts || {};
  if (!t || !t.model || !Array.isArray(t.model.nodes)) throw new Error('缺少可用的 trace.model');
  const facts = designFacts(t);
  const mat = (t.meta && t.meta.params && t.meta.params.material) || t.material || {};
  const images = collectImages(t, opts);
  const now = new Date();
  const title = opts.title || '输电塔结构计算书';
  const mesh = t.mesh || { label: '—', source: '—' };
  const body = [];

  body.push(p(title, { size: 40, bold: true, color: '1F4E79', after: 120 }));
  const loadLabel = (t.load && t.load.load_case_label) || t.load_case || '—';
  body.push(p(`工况：${loadLabel} · 结构：${mesh.label || '—'}`, { size: 20, color: '4B5563' }));
  body.push(p(`生成时间：${now.toLocaleString('zh-CN')} · 内核指纹：${String(t.kernel_sha256 || '').slice(0, 12)}…`, { size: 18, color: '8A94A6' }));
  body.push(p('说明：本文件由 Node 内核直接刚度法实算生成；材料为参考值、未做实物标定；判据缺输入时标「不可判定」，不按通过处理。', { size: 18, color: '8A94A6' }));

  /* 〇 任务要求 */
  body.push(heading('〇、任务要求', 1));
  const req = opts.requirement == null ? null : String(opts.requirement);
  if (req && req.trim()) {
    const text = req.length > 1800 ? req.slice(0, 1800) + ' …（原文过长，已截断，完整原文见赛题原件）' : req;
    for (const line of text.split(/\r?\n/)) if (line.trim()) body.push(p(line.trim(), { size: 19 }));
  } else {
    body.push(p('本次调用未传入任务要求原文；设计参数与判据仍按赛题实例/请求参数执行。', { size: 19, color: '8A94A6' }));
  }

  /* 一 设计参数 */
  body.push(heading('一、设计参数', 1));
  const dv = facts.designVariables;
  const designRows = [
    ['项目', '取值', '来源'],
    ['塔身高度 H', `${fmtLen(facts.height)} mm`, '结构模型反算（max z − min z）'],
    ['底面边长 B', `${fmtLen(facts.base)} mm`, '结构模型反算（底层 x 向宽度）'],
    ['顶面边长 T', `${fmtLen(facts.top)} mm`, '结构模型反算（顶层 x 向宽度）'],
    ['挂点中心距', `${fmtLen(facts.hangSpan)} mm`, '结构模型 load_nodes'],
    ['横担悬挑（顶面边缘）', facts.hangSpan != null && facts.top != null ? `${fmtLen((facts.hangSpan - facts.top) / 2)} mm` : '—', '(挂点中心距 − 顶宽) / 2'],
    ['塔身层数', facts.levels, 'towerGen 结构 meta'],
    ['杆件截面', facts.sections.join(' / ') || '—', '结构模型逐杆截面'],
    ['柱脚螺钉数', dv.screw_count != null ? dv.screw_count : '—', '请求参数 / 赛题声明'],
    ['弹性模量 E', `${fmtMat(mat.E_GPa)} GPa`, mat.value_kind || '参考值'],
    ['密度 ρ', `${fmtMat(mat.density_g_cm3)} g/cm³`, mat.value_kind || '参考值'],
    ['顺纹抗拉 ft', `${fmtMat(mat.tensile_MPa)} MPa`, mat.value_kind || '参考值'],
    ['顺纹抗压 fc', `${fmtMat(mat.compressive_MPa)} MPa`, mat.value_kind || '参考值'],
  ];
  body.push(table(designRows));

  /* 二 荷载组合 */
  body.push(heading('二、荷载组合', 1));
  body.push(table(loadRows(t, opts)));
  body.push(p('竖向荷载按 kg × 9.80665 换算为 N；左右挂点分别加载，工况由 reference/loadcases.json 或请求声明驱动。', { size: 18, color: '8A94A6' }));

  /* 三 抽取证据 */
  body.push(heading('三、抽取证据（原文 → 采用）', 1));
  const evidence = Array.isArray(opts.evidence) ? opts.evidence : [];
  if (evidence.length) {
    const rows = [['字段', '采用值', '来源', '原文 / 证据']];
    for (const e of evidence) {
      rows.push([e.field || e.label || '—', e.value == null ? '—' : e.value, e.source || '—', e.raw || e.quote || '—']);
    }
    body.push(table(rows));
  } else {
    body.push(p('本次调用未附抽取证据。若由计算书导入，调用方可通过 evidence 传入「字段 / 采用值 / 原文」逐条列示；未列示的字段不得当作已核实。', { size: 19, color: '8A94A6' }));
  }

  /* 三·图 图件证据 */
  body.push(heading('三·图 图件证据', 1));
  images.forEach((im, i) => {
    body.push(p(`图 ${i + 1}：${im.label}`, { size: 19, bold: true, after: 40 }));
    if (im.note) body.push(p(im.note, { size: 17, color: '8A94A6', after: 40 }));
    const { cx, cy } = imageDisplaySize(im.buffer);
    body.push(imageParagraph(`rIdImg${i + 1}`, cx, cy, `image${i + 1}.png`, i + 1));
  });

  /* 四 结构模型 */
  body.push(heading('四、结构模型', 1));
  body.push(p(`节点 ${facts.nodes.length} · 杆件 ${facts.bars.length} · 柱脚 ${facts.fixedIds.length || facts.nodes.filter((n) => n.fixed).length} · 挂点 ${facts.loadIds.length} · 自由度 ${(t.model && t.model.ndof) || '—'}`, { size: 19 }));
  body.push(table(groupRows(facts.bars)));
  const fixedDesc = (facts.fixedIds.length ? facts.fixedIds : facts.nodes.filter((n) => n.fixed).map((n) => String(n.id))).join('、') || '—';
  const loadDesc = facts.loadIds.map((id) => {
    const n = facts.byId[id];
    return n ? `${id} (${fmtLen(n.x)}, ${fmtLen(n.y)}, ${fmtLen(n.z)})` : id;
  }).join('；') || '—';
  body.push(p(`柱脚固定节点：${fixedDesc}`, { size: 18 }));
  body.push(p(`加载点（右、左顺序）：${loadDesc}`, { size: 18 }));

  /* 五 求解结果 */
  body.push(heading('五、求解结果', 1));
  const resp = t.responses || {};
  body.push(table([
    ['指标', '数值', '单位'],
    ['最大位移', fmtDisp(resp.deflection_mm), 'mm'],
    ['杆件最大应力', fmtStress(resp.member_stress_MPa), 'MPa'],
    ['顶部侧移', fmtDisp(resp.top_sway_mm), 'mm'],
    ['柱脚最小竖向反力', fmtForce(resp.min_foot_FZ_N), 'N'],
    ['柱脚上拔力', fmtForce(resp.uplift_N), 'N'],
  ]));
  const topMembers = (t.members || []).slice().sort((a, b) => Math.abs(Number(b.stress_MPa) || 0) - Math.abs(Number(a.stress_MPa) || 0)).slice(0, 12);
  if (topMembers.length) {
    body.push(p('杆件内力（按 |σ| 排序前 12 根）', { size: 19, bold: true }));
    const rows = [['杆件', '组', '长度 mm', '轴力 N', '剪力 N', '弯矩 N·mm', '应力 MPa']];
    for (const m of topMembers) rows.push([m.id, m.group, fmtLen(m.L_mm), fmtForce(m.N_N), fmtForce(m.V_N), fmtMass(m.M_Nmm), fmtStress(m.stress_MPa)]);
    body.push(table(rows));
  }
  if (facts.nodes.length) {
    body.push(p('节点位移（全部节点）', { size: 19, bold: true }));
    const rows = [['节点', 'x', 'y', 'z', 'ux', 'uy', 'uz', '|u|']];
    for (const n of facts.nodes) rows.push([n.id, fmtLen(n.x), fmtLen(n.y), fmtLen(n.z), fmtDisp(n.ux), fmtDisp(n.uy), fmtDisp(n.uz), fmtDisp(n.mag)]);
    body.push(table(rows));
  }

  /* 六 判据 */
  body.push(heading('六、判据逐条验算', 1));
  body.push(table(criteriaRows(t)));
  body.push(p('判定口径：R ≤ 1 通过、R > 1 未通过；缺输入时标「不可判定」，不按通过处理。', { size: 18, color: '8A94A6' }));

  /* 七 材料用量 */
  body.push(heading('七、材料用量核对', 1));
  const matRows = (t.material && t.material.rows) || [];
  if (matRows.length) {
    const rows = [['截面', '规格', '根数', '总长 mm', '单件最长 mm', '需原材 / 上限', '质量 g', '结论']];
    for (const r of matRows) {
      rows.push([
        r.section, r.label || '—', r.count, fmt(r.total_length_mm, 2), fmt(r.max_piece_mm, 2),
        `${r.roots_needed == null ? '—' : r.roots_needed} / ${r.roots_limit == null ? '—' : r.roots_limit}`,
        fmt(r.mass_g, 2),
        r.allowed === false ? '赛题未发放' : (r.pass ? '通过' : '超限'),
      ]);
    }
    body.push(table(rows));
    const totalMass = matRows.reduce((s, r) => s + (Number(r.mass_g) || 0), 0);
    body.push(p(`材料总质量（含杆件，不含螺丝）：${fmt(totalMass, 2)} g。${t.material && t.material.note ? '核对口径：' + t.material.note : ''}`, { size: 18 }));
  } else {
    body.push(p('本次 trace 未返回材料用量表。', { size: 19, color: '8A94A6' }));
  }

  /* 八 边界 */
  body.push(heading('八、边界与可复现信息', 1));
  body.push(p(`结构来源：${mesh.label || '—'}（${mesh.source || '—'}）`, { size: 18 }));
  body.push(p(`求解通道：solver=${t.solver || '—'} · 工况=${t.load_case || '—'} · 网格=${(t.mesh && t.mesh.kind) || '—'}`, { size: 18 }));
  body.push(p(`内核指纹（sha256）：${t.kernel_sha256 || '—'}`, { size: 18 }));
  body.push(p('材料为参考值/MODEL_ASSUMPTION，未经实物标定；C-1/C-6 等在缺抗拔力或胶接参数时保持「不可判定」。', { size: 18 }));
  body.push(p('结构投影由内核节点/杆件自动绘制，用于核对拓扑与挂点，不代表赛题原图；赛题原件图仅作对照。', { size: 18 }));
  body.push(p('复现：POST /api/kernel/calc-book（format=json）可返回本文件同源 trace；POST /api/report/docx 可重新生成本文件。', { size: 18, color: '8A94A6' }));

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${body.join('')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr></w:body></w:document>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:eastAsia="Microsoft YaHei" w:hAnsi="Calibri"/><w:sz w:val="19"/></w:rPr></w:rPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>`;

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`;

  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;

  const docRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>${images.map((im, i) => `<Relationship Id="rIdImg${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image${i + 1}.png"/>`).join('')}</Relationships>`;

  const entries = [
    { name: '[Content_Types].xml', data: contentTypes },
    { name: '_rels/.rels', data: rootRels },
    { name: 'word/document.xml', data: documentXml },
    { name: 'word/styles.xml', data: stylesXml },
    { name: 'word/_rels/document.xml.rels', data: docRels },
  ];
  images.forEach((im, i) => entries.push({ name: `word/media/image${i + 1}.png`, data: im.buffer }));

  const buffer = buildZip(entries, now);
  const base = String(opts.fileName || `calc-book-${(t.mesh && t.mesh.kind) || 'model'}-${t.load_case || 'case'}`)
    .replace(/[\\/:*?"<>|]/g, '_').slice(0, 80);
  return {
    buffer,
    xml: documentXml,
    fileName: base + '.docx',
    stats: { bytes: buffer.length, images: images.length, sections: 8, nodes: facts.nodes.length, bars: facts.bars.length },
  };
}

module.exports = { buildCalcBookDocx };
