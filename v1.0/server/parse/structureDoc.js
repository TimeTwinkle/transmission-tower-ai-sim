/* structureDoc.js — 计算书文本 → 结构几何 + 判据条款 + 失败阶段。
 *
 * 三种结果，绝不混用：
 *   document_table  —— 文档里有节点表与杆件表，按表重建；
 *   document_params —— 无表，但有塔高/底宽/顶宽/分层/横担，按参数生成；
 *   no_structure    —— 两者都没有，明确报失败阶段与该补什么，绝不回退固定 18 节点模板。
 *
 * 判据同时给出原文引用（第 N 段）与来源标记；原文没有的条款标 builtin（冻结阈值组）。
 */
'use strict';
const path = require('node:path');
const fs = require('node:fs');
const { SECTIONS } = require('../core/schema');

const BUILTIN_FILE = path.join(__dirname, '..', 'data', 'param', 'criteria_frozen.json');

const CRIT_NAMES = {
  'C-1': '柱脚锚固抗拔', 'C-2': '杆件强度', 'C-3': '压杆弹性失稳',
  'C-4': '整体抗倾覆', 'C-5': '横担挂点挠度', 'C-6': '胶接节点剪切',
};
const CRIT_KEY = {
  'C-1': /抗拔|锚固|螺钉|柱脚/u,
  'C-2': /强度|抗拉|抗压|应力/u,
  'C-3': /稳定|失稳|长细比|Euler|欧拉/u,
  'C-4': /倾覆|抗倾/u,
  'C-5': /挠度|位移|变形/u,
  'C-6': /胶接|胶层|剪切|抗剪/u,
};

const num = (s) => {
  const m = String(s == null ? '' : s).replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : null;
};
const mm = (v, unit) => (v == null ? null : unit && /^m$/i.test(unit) ? v * 1000 : v);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

function splitCells(line) {
  let s = String(line).trim();
  if (s.includes('|')) return s.split('|').map((x) => x.trim()).filter((x) => x !== '');
  if (s.includes('\t')) return s.split('\t').map((x) => x.trim()).filter(Boolean);
  if (s.includes('，') || s.includes(',')) return s.split(/[，,]/).map((x) => x.trim()).filter(Boolean);
  return s.split(/\s+/).filter(Boolean);
}

function sectionIdOf(text) {
  const t = String(text || '');
  const map = [
    ['3x3', /(?:^|[^\d])3\s*[x×*]\s*3(?:[^\d]|$)|930\s*[x×]\s*3/i],
    ['2x2', /(?:^|[^\d])2\s*[x×*]\s*2(?:[^\d]|$)|930\s*[x×]\s*2/i],
    ['6x1', /(?:^|[^\d])6\s*[x×*]\s*1(?:[^\d]|$)/],
    ['bark_double', /双层竹皮|竹皮.{0,6}0\.?35/i],
    ['bark_single', /单层竹皮|竹皮.{0,6}0\.?2/i],
  ];
  for (const [sid, re] of map) if (re.test(t)) return sid;
  return null;
}

/* ---------- 节点表 ---------- */
function parseNodeTable(lines) {
  const headerRe = /节点|结点/;
  for (let i = 0; i < lines.length; i++) {
    const cells = splitCells(lines[i]);
    if (!headerRe.test(lines[i])) continue;
    const joined = cells.join(' ');
    const hasXYZ = /(^|\s)[xX](\(|$|\s)/.test(joined) && /(^|\s)[yY](\(|$|\s)/.test(joined) && /(^|\s)[zZ](\(|$|\s)/.test(joined);
    if (!hasXYZ) continue;
    const nodes = [];
    for (let j = i + 1; j < Math.min(lines.length, i + 1 + 400); j++) {
      const c = splitCells(lines[j]);
      if (c.length < 4) break;
      if (/节点|杆件|单元|截面/.test(lines[j])) break;
      const id = c[0].replace(/[^\w-]/g, '');
      const x = num(c[1]), y = num(c[2]), z = num(c[3]);
      if (!id || x == null || y == null || z == null) break;
      nodes.push({ id, x, y, z });
    }
    if (nodes.length >= 3) return { nodes, header_line: i + 1, rows: nodes.length };
  }
  // 无表头：连续三行以上 "N1 0 0 0"
  for (let i = 0; i < lines.length; i++) {
    const nodes = [];
    for (let j = i; j < Math.min(lines.length, i + 400); j++) {
      const c = splitCells(lines[j]);
      if (c.length < 4) break;
      const id = c[0].replace(/[^\w-]/g, '');
      const x = num(c[1]), y = num(c[2]), z = num(c[3]);
      if (!id || x == null || y == null || z == null) break;
      nodes.push({ id, x, y, z });
    }
    if (nodes.length >= 3) return { nodes, header_line: null, rows: nodes.length };
  }
  return null;
}

/* ---------- 杆件表 ---------- */
function parseBarTable(lines, nodeIds) {
  const headerRe = /杆件|单元|构件/;
  const refRe = /起点|终点|节点\s*i|节点\s*j|n1|n2/i;
  for (let i = 0; i < lines.length; i++) {
    if (!headerRe.test(lines[i])) continue;
    const cells = splitCells(lines[i]);
    const joined = cells.join(' ');
    if (!(refRe.test(joined) || cells.length >= 4)) continue;
    const bars = [];
    for (let j = i + 1; j < Math.min(lines.length, i + 1 + 600); j++) {
      const c = splitCells(lines[j]);
      if (c.length < 3) break;
      if (/节点表|截面表|材料表/.test(lines[j])) break;
      const id = c[0].replace(/[^\w-]/g, '');
      const n1 = c[1].replace(/[^\w-]/g, '');
      const n2 = c[2].replace(/[^\w-]/g, '');
      if (!id || !n1 || !n2) break;
      if (nodeIds && (!nodeIds.has(n1) || !nodeIds.has(n2))) {
        // 表里出现未定义节点：停止，交给失败阶段说明
        if (bars.length === 0) return { bars: [], invalid: { row: j + 1, n1, n2, line: lines[j].slice(0, 80) } };
        break;
      }
      const secCell = c[3] || '';
      bars.push({
        id, n1, n2,
        section: sectionIdOf(secCell) || sectionIdOf(lines[j]) || null,
        section_text: secCell || null,
        group: /斜|撑/.test(secCell) ? '斜撑' : /横担/.test(secCell) ? '横担' : '杆件',
      });
    }
    if (bars.length >= 1) return { bars, header_line: i + 1, rows: bars.length };
  }
  return null;
}

/* ---------- 几何参数 ---------- */
function parseParams(text, lines) {
  const p = {};
  const src = {};
  const take = (key, re, conv) => {
    const m = text.match(re);
    if (!m) return;
    const v = conv ? conv(m) : num(m[1] || m[2]);
    if (v != null && Number.isFinite(v)) {
      p[key] = v;
      const idx = lines.findIndex((l) => re.test(l));
      src[key] = { line: idx >= 0 ? idx + 1 : null, text: idx >= 0 ? lines[idx].slice(0, 120) : '' };
    }
  };
  take('tower_height_mm', /塔\s*高[^\d]{0,10}([\d.]+)\s*(mm|m)?/i, (m) => mm(num(m[1]), m[2]));
  take('base_width_mm', /底\s*[宽边][^\d]{0,10}([\d.]+)\s*(mm|m)?|底盘[^\d]{0,10}([\d.]+)\s*(mm|m)?/i, (m) => mm(num(m[1] || m[2]), m[2] || m[4]));
  take('top_width_mm', /顶\s*[宽边][^\d]{0,10}([\d.]+)\s*(mm|m)?/i, (m) => mm(num(m[1]), m[2]));
  take('arm_total_mm', /横担(?:总长|长度|全长|悬挑)?[^\d]{0,10}([\d.]+)\s*(mm|m)?/i, (m) => mm(num(m[1]), m[2]));
  take('layers', /(?:分\s*层|层\s*数)[^\d]{0,8}(\d+)|(\d+)\s*层/i, (m) => num(m[1] || m[2]));
  take('layer_height_mm', /层\s*高[^\d]{0,8}([\d.]+)\s*(mm|m)?/i, (m) => mm(num(m[1]), m[2]));

  if (!p.layers && p.tower_height_mm && p.layer_height_mm) {
    p.layers = clamp(Math.round(p.tower_height_mm / p.layer_height_mm), 1, 40);
    src.layers = { derived: true, text: `由塔高/层高推得 ${p.layers} 层` };
  }
  if (p.layers && !p.layer_height_mm && p.tower_height_mm) {
    p.layer_height_mm = p.tower_height_mm / p.layers;
    src.layer_height_mm = { derived: true, text: `由塔高/层数推得 ${p.layer_height_mm.toFixed(2)} mm` };
  }

  // 截面分配：柱 / 斜撑 / 环 / 横担
  const sec = { column: null, diagonal: null, ring: null, arm: null };
  for (const line of lines) {
    const sid = sectionIdOf(line);
    if (!sid) continue;
    if (/柱|立杆|主材/.test(line) && !sec.column) sec.column = sid;
    if (/斜|撑/.test(line) && !sec.diagonal) sec.diagonal = sid;
    if (/环|横杆|水平/.test(line) && !sec.ring) sec.ring = sid;
    if (/横担/.test(line) && !sec.arm) sec.arm = sid;
  }
  return { params: p, sources: src, sections: sec };
}

/* ---------- 参数化生成塔架 ---------- */
function generateTower(p, sec) {
  const L = clamp(Math.round(p.layers), 2, 40);
  const H = p.tower_height_mm;
  const B = p.base_width_mm;
  const T = p.top_width_mm;
  const arm = p.arm_total_mm || 0;
  const nodes = [];
  const bars = [];
  const col = sec.column || '3x3';
  const dia = sec.diagonal || '2x2';
  const ring = sec.ring || '2x2';
  const armSec = sec.arm || col;
  const halfAt = (k) => (B / 2) + ((T / 2) - (B / 2)) * (k / L);
  const corners = (h) => [[-h, -h], [h, -h], [h, h], [-h, h]];
  for (let k = 0; k <= L; k++) {
    const z = (H * k) / L;
    corners(halfAt(k)).forEach(([x, y], i) => nodes.push({ id: `L${k}_C${i}`, x, y, z }));
  }
  for (let k = 0; k < L; k++) {
    for (let i = 0; i < 4; i++) {
      bars.push({ id: `COL_${k}_${i}`, n1: `L${k}_C${i}`, n2: `L${k + 1}_C${i}`, group: '柱', section: col });
    }
  }
  for (let k = 0; k <= L; k++) {
    for (let i = 0; i < 4; i++) {
      bars.push({ id: `RING_${k}_${i}`, n1: `L${k}_C${i}`, n2: `L${k}_C${(i + 1) % 4}`, group: '环', section: ring });
    }
  }
  for (let k = 0; k < L; k++) {
    for (let i = 0; i < 4; i++) {
      bars.push({ id: `DIA_${k}_${i}`, n1: `L${k}_C${i}`, n2: `L${k + 1}_C${(i + 1) % 4}`, group: '斜撑', section: dia });
    }
  }
  const hTop = halfAt(L);
  const zTip = H;
  if (arm > 0) {
    nodes.push({ id: 'ARM_R', x: hTop + arm / 2, y: 0, z: zTip });
    nodes.push({ id: 'ARM_L', x: -(hTop + arm / 2), y: 0, z: zTip });
    bars.push({ id: 'ARM_R_0', n1: `L${L}_C1`, n2: 'ARM_R', group: '横担', section: armSec });
    bars.push({ id: 'ARM_R_1', n1: `L${L}_C2`, n2: 'ARM_R', group: '横担', section: armSec });
    bars.push({ id: 'ARM_L_0', n1: `L${L}_C0`, n2: 'ARM_L', group: '横担', section: armSec });
    bars.push({ id: 'ARM_L_1', n1: `L${L}_C3`, n2: 'ARM_L', group: '横担', section: armSec });
  }
  const feet = nodes.filter((n) => Math.abs(n.z) < 1e-9).map((n) => n.id);
  return {
    nodes, bars, feet,
    meta: {
      source: 'document_params',
      tower_height_mm: H, base_width_mm: B, top_width_mm: T,
      layers: L, layer_height_mm: H / L, arm_total_mm: arm,
      node_count: nodes.length, bar_count: bars.length,
      sections: { column: col, diagonal: dia, ring: ring, arm: armSec },
    },
  };
}

/* ---------- 判据条款 ---------- */
function parseCriteria(text, lines) {
  let frozen = null;
  try { frozen = JSON.parse(fs.readFileSync(BUILTIN_FILE, 'utf8')); } catch { /* ignore */ }
  const frozenMap = {};
  ((frozen && frozen.criteria_frozen) || []).forEach((c) => { frozenMap[c.id] = c; });
  const items = [];
  for (const id of Object.keys(CRIT_NAMES)) {
    let hit = null;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!CRIT_KEY[id].test(line)) continue;
      if (!/[≤≥<>]=?|不超过|不大于|不小于|小于|大于|\/\s*250|MPa|\bN\b|倍|mm/i.test(line)) continue;
      hit = { line: i + 1, quote: line.slice(0, 220) };
      break;
    }
    const fc = frozenMap[id] || {};
    if (hit) {
      items.push({
        id, name: CRIT_NAMES[id], source: 'document',
        quote: hit.quote, location: `第 ${hit.line} 段`,
        threshold_text: fc.threshold_formula || '',
        note: '原文条款；阈值是否与本版冻结组一致需人工确认，求解仍使用 v1-frozen 阈值',
      });
    } else {
      items.push({
        id, name: CRIT_NAMES[id], source: 'builtin',
        quote: fc.note || '未在原文中找到明确条款',
        location: '内置库 · v1-frozen',
        threshold_text: fc.threshold_formula || '',
        note: '来自内置冻结阈值组，不是本文件解析结果',
      });
    }
  }
  const docCount = items.filter((x) => x.source === 'document').length;
  return { items, doc_count: docCount, builtin_count: items.length - docCount };
}

/* ---------- 主入口 ---------- */
function parseStructureDoc(text, filename) {
  const raw = String(text || '');
  const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const nodeT = parseNodeTable(lines);
  const nodeIds = nodeT ? new Set(nodeT.nodes.map((n) => n.id)) : null;
  const barT = nodeIds ? parseBarTable(lines, nodeIds) : parseBarTable(lines, null);
  const pp = parseParams(raw, lines);
  const criteria = parseCriteria(raw, lines);

  const stages = [
    { key: 'text', label: '文字层', ok: raw.trim().length > 0, detail: `${raw.trim().length} 字` },
    { key: 'node_table', label: '节点表', ok: !!nodeT, detail: nodeT ? `${nodeT.rows} 行（表头第 ${nodeT.header_line || '—'} 段）` : '未找到 ID/X/Y/Z 节点表' },
    { key: 'bar_table', label: '杆件表', ok: !!(barT && barT.bars && barT.bars.length), detail: barT && barT.bars ? `${barT.rows} 行` : (barT && barT.invalid ? `第 ${barT.invalid.row} 段引用未定义节点 ${barT.invalid.n1}/${barT.invalid.n2}` : '未找到 单元/起点/终点 杆件表') },
    { key: 'geometry_params', label: '几何参数', ok: ['tower_height_mm', 'base_width_mm', 'top_width_mm'].every((k) => pp.params[k] != null), detail: Object.keys(pp.params).length ? Object.entries(pp.params).map(([k, v]) => `${k}=${Number(v.toFixed(2))}`).join(' · ') : '未找到塔高/底宽/顶宽' },
    { key: 'layers', label: '分层', ok: pp.params.layers != null, detail: pp.params.layers ? `${pp.params.layers} 层 · 层高 ${Number((pp.params.layer_height_mm || 0).toFixed(2))} mm` : '未找到分层数或层高' },
    { key: 'criteria', label: '判据条款', ok: criteria.doc_count > 0, detail: `原文命中 ${criteria.doc_count}/6，其余 ${criteria.builtin_count} 条来自内置库` },
  ];

  let geometry = null;
  let verdict = 'no_structure';
  let failure = null;

  if (nodeT && barT && barT.bars && barT.bars.length) {
    const nodes = nodeT.nodes;
    const zMin = Math.min(...nodes.map((n) => n.z));
    const feet = nodes.filter((n) => Math.abs(n.z - zMin) < 1e-6).map((n) => n.id);
    geometry = {
      nodes,
      bars: barT.bars.map((b) => ({ ...b, section: b.section || '3x3' })),
      feet,
      meta: {
        source: 'document_table', node_count: nodes.length, bar_count: barT.bars.length,
        tower_height_mm: Math.max(...nodes.map((n) => n.z)) - zMin,
        base_width_mm: Math.max(...nodes.map((n) => n.x)) - Math.min(...nodes.map((n) => n.x)),
        top_width_mm: null, layers: null, arm_total_mm: null,
        note: '按文档节点表/杆件表重建；截面取表内标注，未标注者标 3x3 并须人工确认',
      },
    };
    verdict = 'document_table';
  } else if (pp.params.tower_height_mm && pp.params.base_width_mm && pp.params.top_width_mm && pp.params.layers) {
    geometry = generateTower(pp.params, pp.sections);
    verdict = 'document_params';
  } else {
    const onlyGeneral = /工程概况|项目概况|编制说明|通知|竞赛|参赛|报名/u.test(raw) && !nodeT && !(barT && barT.bars && barT.bars.length);
    failure = {
      code: nodeT ? 'NO_BAR_TABLE' : (barT && barT.invalid ? 'INVALID_BAR_TABLE' : (onlyGeneral ? 'ONLY_GENERAL_INFO' : 'NO_STRUCTURE_INFO')),
      stage: '结构几何',
      detail: nodeT
        ? '找到节点表，但没有可用的杆件表（单元/起点/终点）'
        : (barT && barT.invalid
          ? `杆件表引用了未定义节点：第 ${barT.invalid.row} 段 ${barT.invalid.n1}/${barT.invalid.n2}`
          : (onlyGeneral ? '文件只有工程概况/通知类文字，没有节点表、杆件表，也没有塔高/底宽/顶宽/分层参数' : '没有节点表、杆件表，也没有足够的几何参数')),
      missing: [
        !nodeT && '节点表（ID / X / Y / Z，单位 mm）',
        !(barT && barT.bars) && '杆件表（单元 / 起点 / 终点 / 截面）',
        !pp.params.tower_height_mm && '塔高',
        !pp.params.base_width_mm && '底宽',
        !pp.params.top_width_mm && '顶宽',
        !pp.params.layers && '分层数或层高',
      ].filter(Boolean),
      how_to_fix: [
        '在计算书中补一张节点表：列 ID、X(mm)、Y(mm)、Z(mm)，至少 3 个节点',
        '再补一张杆件表：列 单元、起点、终点、截面（截面须为 2×2 / 3×3 / 6×1 / 竹皮之一）',
        '或者不列表，至少写清：塔高、底宽、顶宽、分层数（或层高）、横担长度',
        '若只有工程概况，请提供含结构图/杆件表的设计说明页；本系统不会用固定模板顶替',
      ],
    };
  }

  return {
    parser: 'structure_doc',
    source_file: filename || null,
    verdict,
    geometry,
    params: pp.params,
    param_sources: pp.sources,
    sections: pp.sections,
    criteria,
    stages,
    failure,
    note: geometry
      ? (verdict === 'document_table'
        ? `按文档表格重建：${geometry.nodes.length} 节点 / ${geometry.bars.length} 杆件（不再使用固定模板）`
        : `按文档参数生成：${geometry.nodes.length} 节点 / ${geometry.bars.length} 杆件，塔高 ${geometry.meta.tower_height_mm} mm，底宽 ${geometry.meta.base_width_mm} mm`)
      : `未重建几何：${failure ? failure.detail : '缺少结构信息'}`,
    disclaimer: '几何只来自本文件的表格或参数；缺失项显式列为缺口，不填默认模板。判据原文引用按段落号给出，未命中的标为内置库。',
  };
}

module.exports = { parseStructureDoc, parseNodeTable, parseBarTable, parseParams, generateTower, parseCriteria };
