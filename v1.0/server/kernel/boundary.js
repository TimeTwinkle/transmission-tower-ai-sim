/* boundary.js — 支座/边界条件识别（D3 · §19.14 P0）
 * ---------------------------------------------------------------------
 * 定位：画布生成后、内核实算前，确定"哪些节点固定（柱脚）""哪些节点挂荷载（挂点）"。
 *       不指定边界 → 内核 K 矩阵自由 → 求解结果不可信。
 *
 * 输入来源（优先级 高 → 低）：
 *   1. 显式标注（CAD 图层名 / 文字标注 / 计算书声明）
 *   2. 几何规则（无标注时 · 输电塔惯例推断）
 *   3. 手填兜底（都判不出 → 返回需人工确认标记）
 *
 * 零 IO/网络/DOM。纯函数，可单测、可在 Node/Supabase 两环境跑（同源逻辑）。
 * 适配 Supabase：拷进 tower-solve/index.ts 作 /boundary 子路由（复用 nodes/bars）。
 * =================================================================== */
'use strict';

const VERSION = '2026-11-30.1';

/* 标注关键词（图层名 / 文字）→ 角色
 * 中英混排 · 大小写不敏感 · 命中任一即判该角色 */
const ROLE_KEYWORDS = {
  fixed: ['柱脚', '支座', '基础', '底座', '脚', '柱', '脚部', '锚固', 'foot', 'foundation', 'support', 'fixed', 'base'],
  load: ['挂点', '悬挂', '荷载', '载荷', '挂', '导挂', '挂点', 'hang', 'load', 'hanger', 'conductor'],
};

/* 角色判定：给一条标注（图层名或文字），命中 fixed/load 关键词返回该角色，否则 null */
function roleFromLabel(label) {
  const s = String(label == null ? '' : label).toLowerCase();
  if (!s) return null;
  if (ROLE_KEYWORDS.load.some(k => s.includes(k))) return 'load';
  if (ROLE_KEYWORDS.fixed.some(k => s.includes(k))) return 'fixed';
  return null;
}

/* 几何规则：输电塔惯例推断柱脚/挂点
 *   柱脚 = 最低层（z 最小）的角点（方形截面取该层 4 角，或全部最低层节点）
 *   挂点 = 横担外伸端（x 最外 或 标注 arm 的 tip 节点）
 * 规则只做"候选"，最终要几何自检（见 checkTopology 的奇异检查） */
function geometryHeuristic(nodes) {
  if (!Array.isArray(nodes) || nodes.length < 2) return { fixed: [], load: [] };
  let minZ = Infinity;
  nodes.forEach(n => { const z = Number(n.z); if (Number.isFinite(z) && z < minZ) minZ = z; });
  const EPS = 1e-3;
  const fixed = nodes.filter(n => Math.abs(Number(n.z) - minZ) < EPS).map(n => String(n.id));
  // 挂点候选：z 在"中上区"（arm 高度附近）且 |x| 最大（最外伸）的节点
  const sorted = [...nodes].sort((a, b) => Math.abs(Number(b.x)) - Math.abs(Number(a.x)));
  const load = sorted.slice(0, 2).map(n => String(n.id));
  return { fixed, load };
}

/**
 * 识别支座/挂点。
 * @param {Array} nodes  画布节点 [{id, x, y, z}]
 * @param {Array} bars   杆件 [{id, n1, n2, group, layer?}]
 * @param {Object} [opts]
 * @param {Array} [opts.annotations] CAD/计算书标注 [{layer?, text?, node_id?}]
 * @param {Array} [opts.fixed_nodes] 显式指定固定节点（优先级最高 · 直接采用）
 * @param {Array} [opts.load_nodes]  显式指定挂点（优先级最高 · 直接采用）
 * @returns {{ok:boolean, fixed_nodes:string[], load_nodes:string[], basis:Object<string,string>,
 *            confidence:'explicit'|'annotated'|'geometric'|'manual', needs_manual:boolean, note:string}}
 */
function identifyBoundary(nodes, bars, opts) {
  opts = opts || {};
  const out = { ok: false, fixed_nodes: [], load_nodes: [], basis: {}, confidence: 'manual', needs_manual: true, note: '' };

  // 0) 显式指定最高优先级：直接采用，标 explicit
  if (Array.isArray(opts.fixed_nodes) && opts.fixed_nodes.length) {
    out.fixed_nodes = opts.fixed_nodes.map(String);
    out.fixed_nodes.forEach(id => { out.basis['fixed:' + id] = 'explicit（调用方显式指定）'; });
  }
  if (Array.isArray(opts.load_nodes) && opts.load_nodes.length) {
    out.load_nodes = opts.load_nodes.map(String);
    out.load_nodes.forEach(id => { out.basis['load:' + id] = 'explicit（调用方显式指定）'; });
  }
  if (out.fixed_nodes.length && out.load_nodes.length) {
    out.ok = true; out.confidence = 'explicit'; out.needs_manual = false;
    out.note = '柱脚/挂点由调用方显式指定，直接采用。';
    return out;
  }

  // 1) 标注识别：图层名 / 文字命中角色关键词
  const anns = Array.isArray(opts.annotations) ? opts.annotations : [];
  let annotatedFixed = [], annotatedLoad = [];
  anns.forEach(a => {
    const label = a.layer != null ? a.layer : (a.text != null ? a.text : null);
    const role = roleFromLabel(label);
    if (!role || a.node_id == null) return;
    const id = String(a.node_id);
    if (role === 'fixed') { if (!annotatedFixed.includes(id)) annotatedFixed.push(id); out.basis['fixed:' + id] = '标注：' + String(label); }
    if (role === 'load') { if (!annotatedLoad.includes(id)) annotatedLoad.push(id); out.basis['load:' + id] = '标注：' + String(label); }
  });
  if (!out.fixed_nodes.length && annotatedFixed.length) out.fixed_nodes = annotatedFixed;
  if (!out.load_nodes.length && annotatedLoad.length) out.load_nodes = annotatedLoad;
  if (out.fixed_nodes.length && out.load_nodes.length) {
    out.ok = true; out.confidence = 'annotated'; out.needs_manual = false;
    out.note = '柱脚/挂点由标注（图层名/文字）识别。';
    return out;
  }

  // 2) 几何规则兜底：最低层 → 柱脚 · 最外伸 → 挂点
  const geo = geometryHeuristic(nodes);
  if (!out.fixed_nodes.length) out.fixed_nodes = geo.fixed;
  if (!out.load_nodes.length) out.load_nodes = geo.load;
  out.fixed_nodes.forEach(id => { if (!out.basis['fixed:' + id]) out.basis['fixed:' + id] = '几何规则：最低层节点（z 最小）'; });
  out.load_nodes.forEach(id => { if (!out.basis['load:' + id]) out.basis['load:' + id] = '几何规则：最外伸节点（|x| 最大）'; });

  if (out.fixed_nodes.length && out.load_nodes.length) {
    out.ok = true; out.confidence = 'geometric';
    out.needs_manual = true; // 几何推断须人工确认（输电塔惯例 · 非绝对）
    out.note = '无显式指定/标注，按几何规则推断（最低层=柱脚 · 最外伸=挂点）。请人工确认。';
    return out;
  }

  // 3) 判不出
  out.ok = false;
  out.note = '无法识别柱脚/挂点（节点不足或无依据）。请手动勾选。';
  return out;
}

module.exports = {
  VERSION, identifyBoundary, geometryHeuristic, roleFromLabel, ROLE_KEYWORDS,
};
