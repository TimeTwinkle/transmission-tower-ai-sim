/* topology.js — 网格健全性检查（D4 · §19.14 P0）
 * ---------------------------------------------------------------------
 * 定位：画布生成后、内核实算前，校验"结构能不能立起来"。
 *       悬空杆 / 连通性断裂 / 固定约束不足（奇异性）→ 直接刚度法会崩或出垃圾。
 *
 * 检查项：
 *   1. dangling     悬空杆：某杆一端节点只连这一根杆且非挂点
 *   2. disconnected 连通性：主体（柱脚连通块）外的孤立子图
 *   3. singular     奇异性：固定节点不足约束 6 个刚体自由度（3D）
 *   4. rigid_mode   刚体模态：固定点共线/共面（约束不足以消除平移/转动）
 *
 * 零 IO/网络/DOM。纯函数，可单测、可在 Node/Supabase 两环境跑（同源逻辑）。
 * 适配 Supabase：拷进 tower-solve/index.ts 作 /topology 子路由。
 * =================================================================== */
'use strict';

const VERSION = '2026-11-30.1';

/**
 * 检查网格拓扑健全性。
 * @param {Array} nodes  [{id, x, y, z}]
 * @param {Array} bars   [{id, n1, n2}]
 * @param {Object} [opts]
 * @param {Array} [opts.fixed_nodes] 固定节点（缺则按 nodes[].fixed 推）
 * @param {Array} [opts.load_nodes]  挂点（有荷载 · 不算悬空）
 * @returns {{ok:boolean, issues:Array<{type,node_id?,bar_id?,msg}>,
 *            counts:{nodes,bars,components,fixed},
 *            singular:boolean, dangling:[], disconnected:[], note:string}}
 */
function checkTopology(nodes, bars, opts) {
  opts = opts || {};
  const N = Array.isArray(nodes) ? nodes : [];
  const B = Array.isArray(bars) ? bars : [];
  const out = { ok: true, issues: [], counts: { nodes: N.length, bars: B.length, components: 0, fixed: 0 },
    singular: false, dangling: [], disconnected: [], note: '' };

  if (N.length < 2) {
    out.ok = false; out.issues.push({ type: 'empty', msg: '节点不足 2 个，无法构成结构' });
    out.note = '节点不足，结构不成立。';
    return out;
  }

  const idSet = new Set(N.map(n => String(n.id)));
  const fixedSet = new Set((Array.isArray(opts.fixed_nodes) ? opts.fixed_nodes
    : N.filter(n => n.fixed).map(n => String(n.id))).map(String));
  const loadSet = new Set((Array.isArray(opts.load_nodes) ? opts.load_nodes : []).map(String));
  out.counts.fixed = fixedSet.size;

  // 邻接表（仅统计连进主体的杆 · 端点不在节点表里的杆剔除并记 issue）
  const adj = {};
  N.forEach(n => { adj[String(n.id)] = []; });
  const barDangling = [];
  B.forEach(b => {
    const a = String(b.n1), c = String(b.n2);
    if (!idSet.has(a) || !idSet.has(c)) {
      barDangling.push({ bar_id: b.id, msg: '杆 ' + b.id + ' 端点 ' + (idSet.has(a) ? c : a) + ' 不在节点表' });
      return;
    }
    adj[a].push(c); adj[c].push(a);
  });
  barDangling.forEach(d => { out.ok = false; out.issues.push({ type: 'orphan_bar', bar_id: d.bar_id, msg: d.msg }); });

  // 1. 悬空杆：节点度数=1 且非挂点且非固定（挂点有荷载· 固定有约束· 都合法）
  N.forEach(n => {
    const id = String(n.id);
    const deg = adj[id] ? adj[id].length : 0;
    if (deg === 1 && !loadSet.has(id) && !fixedSet.has(id)) {
      out.dangling.push(id);
      out.ok = false;
      out.issues.push({ type: 'dangling', node_id: id, msg: '节点 ' + id + ' 悬空（仅 1 杆相连 · 非挂点非固定）' });
    }
  });

  // 2. 连通性：BFS 算连通块数 + 主体（含固定点的最小块）外的孤立块
  const visited = {};
  const components = [];
  N.forEach(n => {
    const root = String(n.id);
    if (visited[root]) return;
    const comp = []; const q = [root]; visited[root] = true;
    while (q.length) {
      const u = q.shift(); comp.push(u);
      (adj[u] || []).forEach(v => { if (!visited[v]) { visited[v] = true; q.push(v); } });
    }
    components.push(comp);
  });
  out.counts.components = components.length;
  if (components.length > 1) {
    // 主体 = 含固定点的块（多个含固定点则取最大）；其余为孤立子图
    const withFixed = components.filter(c => c.some(id => fixedSet.has(id)));
    const main = withFixed.length ? withFixed.reduce((a, b) => (a.length >= b.length ? a : b)) : components[0];
    components.forEach(c => {
      if (c === main) return;
      c.forEach(id => { out.disconnected.push(id); out.ok = false; });
      out.issues.push({ type: 'disconnected', node_id: c[0], msg: '孤立子图（' + c.length + ' 节点 · 未连进主体）' });
    });
  }

  // 3+4. 奇异性：3D 刚体 6 自由度，需 ≥3 个不共线固定点（一般化：≥4 不共面更稳）
  const fixedNodes = N.filter(n => fixedSet.has(String(n.id)));
  if (fixedNodes.length < 3) {
    out.singular = true; out.ok = false;
    out.issues.push({ type: 'singular', msg: '固定点仅 ' + fixedNodes.length + ' 个（3D 需 ≥3 不共线），刚度矩阵奇异' });
  } else if (fixedNodes.length === 3 && collinear3d(fixedNodes.map(n => [Number(n.x), Number(n.y), Number(n.z)]))) {
    out.singular = true; out.ok = false;
    out.issues.push({ type: 'rigid_mode', msg: '3 个固定点共线，无法约束转动（刚体模态）' });
  }
  if (fixedNodes.length === 0 && N.length > 0) {
    out.singular = true;
    out.note = '无固定点：结构自由，求解无意义。请指定柱脚。';
  }

  if (out.ok) out.note = '拓扑健全：' + out.counts.nodes + ' 节点 / ' + out.counts.bars + ' 杆 · ' + out.counts.components + ' 连通块 · ' + out.counts.fixed + ' 固定点。';
  else out.note = '发现问题 ' + out.issues.length + ' 项，需修复后再求解。';
  return out;
}

/* 3D 三点共线（叉积近零） */
function collinear3d(p) {
  if (p.length < 3) return true;
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (u, v) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const mag = (u) => Math.hypot(u[0], u[1], u[2]);
  const ab = sub(p[1], p[0]), ac = sub(p[2], p[0]);
  const c = cross(ab, ac);
  const denom = mag(ab) * mag(ac);
  if (denom < 1e-9) return true;
  return mag(c) / denom < 1e-3; // 夹角叉积占比 < 0.1° 视为共线
}

/* 严重度分级（提案 A · 分级不是一刀切）：
 *   hard —— 求解无意义/必崩：结构不成立（empty）、杆端点脱节（orphan_bar）、
 *           悬空（dangling）、连通断裂（disconnected）、奇异性（singular/rigid_mode）
 *   soft —— 可算但要人确认：暂无（未来如"固定点共面"降级、挂点重复等归 soft）
 * 分级原则：hard = "这个模型算出来的数不能信"；soft = "能算，但结果需人工复核"。 */
const SEVERITY = { empty: 'hard', orphan_bar: 'hard', dangling: 'hard', disconnected: 'hard', singular: 'hard', rigid_mode: 'hard' };

/**
 * 把 checkTopology 的 issues 分级。
 * @returns {{hard: Array, soft: Array, blocked: boolean}}
 */
function classifyIssues(issues) {
  const out = { hard: [], soft: [], blocked: false };
  (issues || []).forEach(i => {
    const sev = SEVERITY[i.type] || 'soft';
    if (sev === 'hard') { out.hard.push(i); out.blocked = true; }
    else out.soft.push(i);
  });
  return out;
}

module.exports = { VERSION, checkTopology, collinear3d, SEVERITY, classifyIssues };
