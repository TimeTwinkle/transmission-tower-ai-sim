/* cad.js — DXF 文本解析 → 节点/杆件结构草稿。
 * 支持 LINE / LWPOLYLINE 实体，提取端点合并为节点、线段为杆。
 * 不做"猜工程含义"，只做几何提取；材料/截面/荷载由用户声明。
 * 纯函数。
 */
'use strict';

/** 极简 DXF 组码解析：返回 entities 数组 [{type, pairs:[[code,value],...]}] */
function parseDxfPairs(text) {
  const lines = String(text || '').split(/\r?\n/);
  const entities = [];
  let cur = null;
  for (let i = 0; i < lines.length - 1; i += 2) {
    const code = lines[i].trim();
    const value = (lines[i + 1] || '').trim();
    if (code === '0') {
      if (cur) entities.push(cur);
      cur = { type: value, pairs: [] };
    } else if (cur) {
      cur.pairs.push([code, value]);
    }
  }
  if (cur) entities.push(cur);
  return entities;
}

function pairGet(pairs, code, defaultValue) {
  const p = pairs.find(x => x[0] === String(code));
  return p ? p[1] : defaultValue;
}

/** 从 DXF 提取节点与杆件，并顺带抽出图层、文字与标注（只做几何/注记提取，不猜工程含义） */
function parseDxf(text, filename) {
  const ents = parseDxfPairs(text);
  const nodes = {};
  const bars = [];
  const warnings = [];
  const layers = new Set();
  const texts = [];
  const dims = [];
  let nodeSeq = 0, barSeq = 0;

  function nodeKey(x, y, z) {
    const k = `${x.toFixed(2)},${y.toFixed(2)},${z.toFixed(2)}`;
    if (!nodes[k]) { const id = `n${nodeSeq++}`; nodes[k] = { id, x, y, z }; }
    return nodes[k].id;
  }

  let inEntities = false;
  let drawingEntities = 0;
  for (const e of ents) {
    if (e.type === 'SECTION') {
      const name = pairGet(e.pairs, 2, '');
      inEntities = (name === 'ENTITIES');
      continue;
    }
    if (e.type === 'ENDSEC') { inEntities = false; continue; }
    if (!inEntities) continue;
    drawingEntities++;
    const layer = pairGet(e.pairs, 8, '0');
    layers.add(layer);
    const x = Number(pairGet(e.pairs, 10, NaN));
    const y = Number(pairGet(e.pairs, 20, NaN));
    const z = Number(pairGet(e.pairs, 30, 0));
    if (e.type === 'LINE') {
      const x1 = Number(pairGet(e.pairs, 10, 0)), y1 = Number(pairGet(e.pairs, 20, 0)), z1 = Number(pairGet(e.pairs, 30, 0));
      const x2 = Number(pairGet(e.pairs, 11, 0)), y2 = Number(pairGet(e.pairs, 21, 0)), z2 = Number(pairGet(e.pairs, 31, 0));
      if ([x1, y1, z1, x2, y2, z2].every(Number.isFinite)) {
        const a = nodeKey(x1, y1, z1), b = nodeKey(x2, y2, z2);
        if (a !== b) bars.push({ id: `g${barSeq++}`, n1: a, n2: b, group: 'cad_line', section: null, layer });
      }
    } else if (e.type === 'LWPOLYLINE') {
      const pts = [];
      let vx = null;
      for (const [code, val] of e.pairs) {
        if (code === '10') vx = Number(val);
        else if (code === '20' && vx !== null) { pts.push([vx, Number(val), 0]); vx = null; }
      }
      for (let i = 0; i < pts.length - 1; i++) {
        const a = nodeKey(...pts[i]), b = nodeKey(...pts[i + 1]);
        if (a !== b) bars.push({ id: `g${barSeq++}`, n1: a, n2: b, group: 'cad_poly', section: null, layer });
      }
    } else if (e.type === 'TEXT' || e.type === 'MTEXT') {
      const t = String(pairGet(e.pairs, 1, '') || '').replace(/\\P/g, ' ').replace(/[{}]/g, '').trim();
      if (t) texts.push({ text: t, x: Number.isFinite(x) ? x : null, y: Number.isFinite(y) ? y : null, z, layer });
    } else if (e.type === 'DIMENSION') {
      const override = String(pairGet(e.pairs, 1, '') || '').replace(/[{}]/g, '').trim();
      const measured = Number(pairGet(e.pairs, 42, NaN));
      const label = override || (Number.isFinite(measured) ? String(Math.round(measured * 100) / 100) : '');
      dims.push({ text: label, measured: Number.isFinite(measured) ? measured : null,
        x: Number.isFinite(x) ? x : null, y: Number.isFinite(y) ? y : null, z, layer });
    }
  }

  const nodeList = Object.values(nodes);
  if (!nodeList.length) warnings.push('未从 DXF 提取到任何节点（可能仅含图元/标注，或需 ENTITIES 段）');
  if (bars.length && bars.every(b => !b.section)) warnings.push('DXF 不含截面信息，须在参数声明中为杆件指定 section');
  if (texts.length) warnings.push(`已提取 ${texts.length} 条文字注记，仅供对照，不作为尺寸声明`);
  if (dims.length) warnings.push(`已提取 ${dims.length} 条标注，须人工核对后录入参数`);

  const structure = {
    preset: 'generic',
    nodes: nodeList,
    bars: bars.map(b => ({ ...b, section: b.section || '3x3' })),
    fixed_nodes: [], load_nodes: [],
  };
  return {
    parser: 'dxf_text',
    source_file: filename || null,
    structure,
    geometry: structure,                       // 前端画布直接吃的几何别名
    annotations: { texts, dims },
    stats: { entities: drawingEntities, nodes: nodeList.length, bars: bars.length, layers: layers.size,
      texts: texts.length, dims: dims.length },
    warnings,
    notes: warnings,
    note: warnings.length ? warnings.join('；') : 'DXF 几何提取完成；截面、材料、固定与加载点未从 CAD 推断',
    disclaimer: 'CAD 几何提取为草稿；固定约束、加载点、材料/截面须由用户声明；默认截面 3x3 仅占位，须核对',
  };
}

module.exports = { parseDxf, parseDxfPairs };
