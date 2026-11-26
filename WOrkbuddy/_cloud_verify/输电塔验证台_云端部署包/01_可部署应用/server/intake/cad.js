/* cad.js — DXF 实体级几何识别（证据级，不猜工程含义）。
 *
 * 规则（对齐 MACA cad_model.py）：
 *   1. 解析 ENTITIES 段全部实体：LINE / LWPOLYLINE / TEXT / MTEXT / DIMENSION / CIRCLE；
 *   2. 按 1mm 容差合并节点；记录每个实体的 handle 与图层作为证据；
 *   3. 统计线/圆/文字/标注数量，供验收门判定工程图真实性；
 *   4. 截面/材料/约束/荷载一律不填默认值——留空由用户声明；
 *   5. 无杆件时显式警示，不返回"看似成功"的空模型。
 * 纯函数。
 */
'use strict';

function parsePairs(text) {
  const raw = String(text || '');
  const lines = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const pairs = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = lines[i].trim(), val = lines[i + 1].trim();
    if (code) pairs.push([code, val]);
  }
  return pairs;
}

function entitiesOf(pairs) {
  const ents = [];
  let cur = null;
  for (const [code, val] of pairs) {
    if (code === '0') {
      if (cur && cur.type) ents.push(cur);
      cur = { type: val.toUpperCase(), codes: {} };
    } else if (cur) {
      (cur.codes[code] ||= []).push(val);
    }
  }
  if (cur && cur.type) ents.push(cur);
  return ents;
}

function f(codes, ...keys) {
  for (const k of keys) {
    const v = codes[k];
    if (v && v.length) { const n = Number(v[0]); if (Number.isFinite(n)) return n; }
  }
  return null;
}
function s(codes, ...keys) { for (const k of keys) { const v = codes[k]; if (v && v.length) return v[0]; } return ''; }
function cleanMtext(t) { return String(t).replace(/\\[A-Za-z][^;]*;/g, '').replace(/\\P/g, ' ').replace(/[{}]/g, '').trim(); }

function parseDxf(text, filename) {
  const pairs = parsePairs(text);
  const allEnts = entitiesOf(pairs);
  // 只取 ENTITIES 段
  let inEntities = false;
  const ents = [];
  for (const e of allEnts) {
    if (e.type === 'SECTION') { inEntities = (s(e.codes, '2') === 'ENTITIES'); continue; }
    if (e.type === 'ENDSEC') { inEntities = false; continue; }
    if (inEntities) ents.push(e);
  }

  const nodes = {};
  const bars = [];
  const texts = [];
  const dims = [];
  const layers = {};
  const notes = [];
  let nodeSeq = 0, barSeq = 0;
  const TOL = 1.0;

  function nodeAt(x, y, z, handle) {
    const k = `${Math.round(x / TOL)},${Math.round(y / TOL)},${Math.round(z / TOL)}`;
    if (!nodes[k]) { const id = `n${String(nodeSeq++).padStart(3, '0')}`; nodes[k] = { id, x: +x.toFixed(3), y: +y.toFixed(3), z: +z.toFixed(3), handle }; }
    return nodes[k].id;
  }
  function addBar(a, b, layer, handle, kind) {
    if (a === b) return;
    const p = nodesByKey(a), q = nodesByKey(b);
    const L = Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z);
    bars.push({ id: `b${String(barSeq++).padStart(3, '0')}`, n1: a, n2: b,
                kind, layer, handle, length_mm: +L.toFixed(3), section: null });
  }
  const nodesByKey = id => Object.values(nodes).find(n => n.id === id);

  let lineN = 0, polyN = 0, circleN = 0;
  for (const e of ents) {
    const c = e.codes;
    const layer = s(c, '8') || '0';
    layers[layer] = (layers[layer] || 0) + 1;
    const handle = s(c, '5');

    if (e.type === 'LINE') {
      const x1 = f(c, '10'), y1 = f(c, '20'), z1 = f(c, '30');
      const x2 = f(c, '11'), y2 = f(c, '21'), z2 = f(c, '31');
      if ([x1, y1, z1, x2, y2, z2].every(v => v !== null)) {
        const a = nodeAt(x1, y1, z1, handle), b = nodeAt(x2, y2, z2, handle);
        addBar(a, b, layer, handle, 'line'); lineN++;
      }
    } else if (e.type === 'LWPOLYLINE') {
      const xs = (c['10'] || []).map(Number).filter(Number.isFinite);
      const ys = (c['20'] || []).map(Number).filter(Number.isFinite);
      for (let i = 0; i < Math.min(xs.length, ys.length) - 1; i++) {
        const a = nodeAt(xs[i], ys[i], 0, handle), b = nodeAt(xs[i + 1], ys[i + 1], 0, handle);
        addBar(a, b, layer, handle, 'polyline');
      }
      polyN++;
    } else if (e.type === 'TEXT' || e.type === 'MTEXT' || e.type === 'ATTRIB') {
      const t = cleanMtext(s(c, '1', '3'));
      if (t) texts.push({ text: t, layer, handle });
    } else if (e.type === 'DIMENSION') {
      dims.push({ measured: f(c, '42'), text: cleanMtext(s(c, '1')), layer, handle });
    } else if (e.type === 'CIRCLE' || e.type === 'ARC') {
      circleN++;
      notes.push(`${e.type} r=${f(c, '40')} layer=${layer}`);
    }
  }

  const nodeList = Object.values(nodes);
  const stats = { entities: ents.length, line: lineN, lwpolyline: polyN, circle_arc: circleN,
                  nodes: nodeList.length, bars: bars.length, texts: texts.length, dims: dims.length,
                  layers: Object.keys(layers).length };

  if (!bars.length) notes.push('未从 ENTITIES 段解析到杆件：DXF 可能仅含标注/图框，或构件为块引用(INSERT)/三维实体，需展开块定义后再识别。');
  if (bars.length && !texts.length && !dims.length) notes.push('未识别到文字或尺寸标注：无法从 CAD 判定结构类型与几何口径，须补充声明。');

  return {
    parser: 'dxf_entity_level',
    parser_version: '2.0',
    source_file: filename || null,
    geometry: { nodes: nodeList, bars },
    annotations: { texts, dims, layers },
    stats,
    notes,
    note: '实体级几何识别，逐实体保留图层与 handle 作为证据。截面/材料/约束/荷载未从 CAD 推断，须由用户声明；不以默认值填补。',
  };
}

module.exports = { parseDxf, parsePairs, entitiesOf };
