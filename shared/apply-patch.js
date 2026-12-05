/* =====================================================================
 * shared/apply-patch.js — 设计台 patch 应用 + 拓扑体检（双后端单一真源）
 * ---------------------------------------------------------------------
 * 零依赖、零 IO、零网络、零 DOM。同一份文件跑在两个环境：
 *   · Node 侧：require('../shared/apply-patch.js')（/api/design/commit）
 *   · 云端侧：supabase/functions/tower-commit/ 里 `import './apply-patch.js'`
 *     （deploy 时把本文件拷入函数目录，物理同源；Deno ESM 下文件尾部
 *     把 API 挂到 globalThis.__TOWER_APPLY_PATCH__）
 *
 * 契约：
 *   schema  = { nodes:[{id,x,y,z,fixed?}], bars:[{id,n1,n2,section,group?,mu?}],
 *               fixed_nodes:[id], load_nodes:[{id}|id] }   （mm 坐标 · generic 画布模型）
 *   patch   = { ops:[ {op:'add_bar'|'remove_bar'|'move_node'|'set_section'|'add_node'|'remove_node'|'no_op', ...} ] }
 *
 *   applyPatch(schema, patch)
 *     → { ok, schema, applied, rejections }
 *       · 全部 op 合法才整体应用（原 schema 不被改动）；任一 op 非法 →
 *         ok=false + rejections（定位到 op 序号与原因），schema 原样返回。
 *       · add_bar：n1/n2 必须已存在（或用 create_nodes 现场建点）；
 *         n1≠n2；section 必须是非空字符串（是否属于截面库由复算层判定）。
 *       · remove_bar：杆必须存在。
 *       · move_node：点必须存在；x/y/z 必须有限；fixed 可选布尔（改柱脚标记）。
 *       · set_section：杆必须存在；section 必须是非空字符串。
 *       · add_node：坐标必须有限；id 缺省按 nN 自动编；显式 id 不得与既有节点重复。
 *       · remove_node：节点必须存在；级联删除所有以它为端点的杆（拓扑体检随后把关悬空/不连通）。
 *       · no_op：恒通过（schema-only 提交，如 F 键柱脚；模型不变，允许仅落版本）。
 *
 *   topologyCheck(nodes, bars, opts) — D4 拓扑体检（与 server/kernel/topology.js
 *     及 tower-solve /topology 同源语义：悬空/不连通/固定点<3/三点共线），
 *     输出形状一致，双后端 verdict 必须逐字对齐。
 *
 *   上限守卫：节点 ≤ 400、杆 ≤ 1200（与 tower-solve MAX 一致），超限拒。
 * ===================================================================== */
'use strict';

const MAX_NODES = 400;
const MAX_BARS = 1200;
const VERSION = '2026-12-03.3';

const isFiniteNum = (v) => typeof v === 'number' && Number.isFinite(v);

function normLoadIds(load_nodes) {
  return (Array.isArray(load_nodes) ? load_nodes : [])
    .map(l => (l && typeof l === 'object' ? String(l.id != null ? l.id : '') : String(l)))
    .filter(Boolean);
}

function cloneSchema(schema) {
  const s = schema && typeof schema === 'object' ? schema : {};
  return {
    nodes: (Array.isArray(s.nodes) ? s.nodes : []).map(n => Object.assign({}, n)),
    bars: (Array.isArray(s.bars) ? s.bars : []).map(b => Object.assign({}, b)),
    fixed_nodes: (Array.isArray(s.fixed_nodes) ? s.fixed_nodes : []).map(String),
    load_nodes: (Array.isArray(s.load_nodes) ? s.load_nodes : []).map(l => (l && typeof l === 'object' ? { id: String(l.id != null ? l.id : '') } : String(l))),
  };
}

/**
 * 应用 patch。先全量校验，任一 op 非法 → 整体拒（schema 原样返回）。
 * 成功时返回新 schema（纯新对象，不改动入参）。
 */
function applyPatch(schema, patch) {
  const base = cloneSchema(schema);
  const rejections = [];
  const ops = !!(patch && Array.isArray(patch.ops)) ? patch.ops : null;
  if (ops === null) {
    return { ok: false, schema: base, applied: [], rejections: [{ op: -1, reason: 'patch.ops 必须是数组' }] };
  }
  if (!ops.length) {
    return { ok: false, schema: base, applied: [], rejections: [{ op: -1, reason: 'patch.ops 为空（无操作可提交）' }] };
  }

  /* —— 预检（在草稿副本上进行，任何一步失败即整体拒）—— */
  const draft = cloneSchema(base);
  const ids = new Set(draft.nodes.map(n => String(n.id)));
  const seenNode = new Set();
  draft.nodes.forEach(n => seenNode.add(String(n.id)));
  if (seenNode.size !== draft.nodes.length)
    rejections.push({ op: -1, reason: 'schema.nodes 存在重复 id' });
  const barIds = new Set(draft.bars.map(b => String(b.id)));
  const seenBar = new Set();
  draft.bars.forEach(b => {
    const k = String(b.id);
    if (seenBar.has(k)) { rejections.push({ op: -1, reason: 'schema.bars 存在重复 id ' + k }); return; }
    seenBar.add(k);
  });
  if (draft.nodes.length > MAX_NODES)
    rejections.push({ op: -1, reason: '节点 ' + draft.nodes.length + ' 超过上限 ' + MAX_NODES });
  if (draft.bars.length > MAX_BARS)
    rejections.push({ op: -1, reason: '杆 ' + draft.bars.length + ' 超过上限 ' + MAX_BARS });
  /* 既有杆的端点必须都挂在节点表上（orphan bar 直接拒，不拖到求解器） */
  draft.bars.forEach(b => {
    if (!ids.has(String(b.n1)) || !ids.has(String(b.n2)))
      rejections.push({ op: -1, reason: '杆 ' + b.id + ' 端点 n1=' + b.n1 + '/n2=' + b.n2 + ' 不在节点表' });
  });

  if (!rejections.length) {
    let nextNodeNum = 0;
    draft.nodes.forEach(n => { const m = /^n(\d+)$/.exec(String(n.id)); if (m) nextNodeNum = Math.max(nextNodeNum, Number(m[1]) + 1); });
    let nextBarNum = 0;
    draft.bars.forEach(b => { const m = /^b(\d+)$/.exec(String(b.id)); if (m) nextBarNum = Math.max(nextBarNum, Number(m[1]) + 1); });

    ops.forEach((o, i) => {
      const bad = (reason) => rejections.push({ op: i, op: o && o.op, reason });
      if (!o || typeof o !== 'object' || !o.op) { bad('op 必须是含 op 字段的对象'); return; }
      switch (o.op) {
        case 'add_bar': {
          if (!o.n1 || !o.n2) { bad('add_bar 需 n1/n2'); return; }
          if (String(o.n1) === String(o.n2)) { bad('add_bar 两端点相同（' + o.n1 + '），零长杆无意义'); return; }
          if (typeof o.section !== 'string' || !o.section.trim()) { bad('add_bar 需 section（截面 id 非空字符串）'); return; }
          /* 允许用 create_nodes 现场建缺失端点 */
          const created = [];
          [o.n1, o.n2].forEach((nid) => {
            const key = String(nid);
            if (ids.has(key)) return;
            const cn = Array.isArray(o.create_nodes) ? o.create_nodes.find(c => String(c && c.id) === key) : null;
            if (!cn) { bad('add_bar 端点 ' + key + ' 不存在且未提供 create_nodes'); return; }
            if (ids.has(key)) return;
            if (!isFiniteNum(Number(cn.x)) || !isFiniteNum(Number(cn.y)) || !isFiniteNum(Number(cn.z))) { bad('create_nodes ' + key + ' 坐标必须为有限数值'); return; }
            draft.nodes.push({ id: key, x: Number(cn.x), y: Number(cn.y), z: Number(cn.z), ...(cn.fixed ? { fixed: true } : {}) });
            ids.add(key);
            created.push(key);
          });
          if (rejections.length && rejections[rejections.length - 1].op === i) return; /* 该 op 已记过拒因 */
          const bid = o.id != null ? String(o.id) : 'b' + (nextBarNum++);
          if (barIds.has(bid)) { bad('add_bar 生成的杆 id ' + bid + ' 已存在'); return; }
          barIds.add(bid);
          draft.bars.push(Object.assign({ id: bid, n1: String(o.n1), n2: String(o.n2), section: o.section.trim() },
            o.group ? { group: String(o.group) } : {}));
          return;
        }
        case 'remove_bar': {
          if (o.id == null) { bad('remove_bar 需 id'); return; }
          const key = String(o.id);
          if (!barIds.has(key)) { bad('remove_bar：杆 ' + key + ' 不存在'); return; }
          barIds.delete(key);
          draft.bars = draft.bars.filter(b => String(b.id) !== key);
          return;
        }
        case 'move_node': {
          if (o.id == null) { bad('move_node 需 id'); return; }
          const key = String(o.id);
          if (!ids.has(key)) { bad('move_node：节点 ' + key + ' 不存在'); return; }
          if (!isFiniteNum(Number(o.x)) || !isFiniteNum(Number(o.y)) || !isFiniteNum(Number(o.z))) { bad('move_node ' + key + ' 坐标必须为有限数值'); return; }
          const n = draft.nodes.find(x => String(x.id) === key);
          n.x = Number(o.x); n.y = Number(o.y); n.z = Number(o.z);
          if (o.fixed !== undefined) {
            if (typeof o.fixed !== 'boolean') { bad('move_node ' + key + ' 的 fixed 必须为布尔'); return; }
            n.fixed = !!o.fixed;   /* 保留显式 false：与"未声明 fixed"区分（见下方三态对齐） */
          }
          return;
        }
        case 'set_section': {
          if (o.id == null) { bad('set_section 需 id（杆 id）'); return; }
          if (typeof o.section !== 'string' || !o.section.trim()) { bad('set_section 需 section（截面 id 非空字符串）'); return; }
          const key = String(o.id);
          if (!barIds.has(key)) { bad('set_section：杆 ' + key + ' 不存在'); return; }
          const b = draft.bars.find(x => String(x.id) === key);
          b.section = o.section.trim();
          return;
        }
        case 'add_node': {
          if (!isFiniteNum(Number(o.x)) || !isFiniteNum(Number(o.y)) || !isFiniteNum(Number(o.z))) { bad('add_node 坐标必须为有限数值'); return; }
          const nid = o.id != null ? String(o.id) : 'n' + (nextNodeNum++);
          if (ids.has(nid)) { bad('add_node 节点 ' + nid + ' 已存在'); return; }
          draft.nodes.push({ id: nid, x: Number(o.x), y: Number(o.y), z: Number(o.z), ...(o.fixed === true ? { fixed: true } : o.fixed === false ? { fixed: false } : {}) });
          ids.add(nid);
          return;
        }
        case 'remove_node': {
          if (o.id == null) { bad('remove_node 需 id'); return; }
          const key = String(o.id);
          if (!ids.has(key)) { bad('remove_node：节点 ' + key + ' 不存在'); return; }
          ids.delete(key);
          draft.nodes = draft.nodes.filter(n => String(n.id) !== key);
          /* 级联删除所有以该点为端点的杆 */
          draft.bars = draft.bars.filter(b => {
            if (String(b.n1) === key || String(b.n2) === key) { barIds.delete(String(b.id)); return false; }
            return true;
          });
          return;
        }
        case 'no_op': {
          /* schema-only 提交（如设计台 F 键柱脚：fixed_nodes 在 schema 层，非可逆 op）。
             不改动模型；使 ops 非空从而允许"只落版本"的提交（配合请求里的 schema）。 */
          return;
        }
        default:
          bad('未知 op 类型 ' + String(o.op) + '（支持 add_bar/remove_bar/move_node/set_section/add_node/remove_node/no_op）');
      }
    });
  }

  if (rejections.length) return { ok: false, schema: base, applied: [], rejections };
  /* 成功：整理输出（fixed_nodes 与 nodes[].fixed 三态对齐 · load_nodes 过滤失效 id）
     缺省 fixed 的节点不改动 fixed_nodes —— 设计台只在 fixed_nodes 里声明柱脚，
     nodes[] 故意不带 fixed；若把"缺省"当"取消"，会把固定点全部清空导致拓扑误拒。 */
  const fixedSet = new Set(draft.fixed_nodes.map(String));
  draft.nodes.forEach(n => {
    if (n.fixed === true) fixedSet.add(String(n.id));
    else if (n.fixed === false) fixedSet.delete(String(n.id));
  });
  draft.fixed_nodes = Array.from(fixedSet).filter(id => ids.has(id));   /* remove_node 后清除已删节点的柱脚声明 */
  draft.load_nodes = normLoadIds(draft.load_nodes).filter(id => ids.has(id))
    .map(id => { const orig = (base.load_nodes || []).find(l => String(l && (typeof l === 'object' ? l.id : l)) === id); return orig && typeof orig === 'object' ? { id } : id; });
  return { ok: true, schema: draft, applied: ops.map((_, i) => i), rejections: [] };
}

/* ============ D4 拓扑体检（与 server/kernel/topology.js · tower-solve /topology 同源） ============ */

function collinear3d(pts) {
  if (pts.length < 3) return true;
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (u, v) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const mag = (u) => Math.hypot(u[0], u[1], u[2]);
  const p0 = pts[0], p1 = pts[1], p2 = pts[2];
  const ab = sub(p1, p0), ac = sub(p2, p0), c = cross(ab, ac);
  const denom = mag(ab) * mag(ac);
  if (denom < 1e-9) return true;
  return mag(c) / denom < 1e-3;
}

/**
 * @param {Array} nodes [{id,x,y,z,fixed?}]
 * @param {Array} bars  [{id,n1,n2}]
 * @param {Object} [opts] { fixed_nodes:[id], load_nodes:[id] }
 * @returns {{ok,issues,counts,singular,dangling,disconnected,note}}
 */
function topologyCheck(nodes, bars, opts) {
  opts = opts || {};
  const N = Array.isArray(nodes) ? nodes : [];
  const B = Array.isArray(bars) ? bars : [];
  const out = { ok: true, issues: [], counts: { nodes: N.length, bars: B.length, components: 0, fixed: 0 },
    singular: false, dangling: [], disconnected: [], note: '' };
  if (N.length < 2) { out.ok = false; out.issues.push({ type: 'empty', msg: '节点不足 2 个，无法构成结构' }); out.note = '节点不足，结构不成立。'; return out; }

  const idSet = new Set(N.map(n => String(n.id)));
  const fixedSet = new Set((Array.isArray(opts.fixed_nodes) && opts.fixed_nodes.length
    ? opts.fixed_nodes
    : N.filter(n => n.fixed).map(n => String(n.id))).map(String));
  const loadSet = new Set(normLoadIds(opts.load_nodes));
  out.counts.fixed = fixedSet.size;

  const adj = {};
  N.forEach(n => { adj[String(n.id)] = []; });
  B.forEach(b => {
    const a = String(b.n1), c = String(b.n2);
    if (!idSet.has(a) || !idSet.has(c)) {
      out.ok = false;
      out.issues.push({ type: 'orphan_bar', bar_id: b.id, msg: '杆 ' + b.id + ' 端点不在节点表' });
      return;
    }
    adj[a].push(c); adj[c].push(a);
  });

  N.forEach(n => {
    const id = String(n.id);
    const deg = (adj[id] || []).length;
    if (deg === 1 && !loadSet.has(id) && !fixedSet.has(id)) {
      out.dangling.push(id); out.ok = false;
      out.issues.push({ type: 'dangling', node_id: id, msg: '节点 ' + id + ' 悬空（只连 1 根杆且非挂点/柱脚）' });
    }
  });

  const visited = {};
  const components = [];
  N.forEach(n => {
    const root = String(n.id);
    if (visited[root]) return;
    const comp = [];
    const q = [root];
    visited[root] = true;
    while (q.length) {
      const u = q.shift();
      comp.push(u);
      (adj[u] || []).forEach(v => { if (!visited[v]) { visited[v] = true; q.push(v); } });
    }
    components.push(comp);
  });
  out.counts.components = components.length;
  if (components.length > 1) {
    const withFixed = components.filter(c => c.some(id => fixedSet.has(id)));
    const main = withFixed.length ? withFixed.reduce((a, b) => (a.length >= b.length ? a : b)) : components[0];
    components.forEach(c => {
      if (c === main) return;
      c.forEach(id => out.disconnected.push(id));
      out.ok = false;
      out.issues.push({ type: 'disconnected', node_id: c[0], msg: '孤立子图（' + c.length + ' 节点）' });
    });
  }

  const fixedNodes = N.filter(n => fixedSet.has(String(n.id)));
  if (fixedNodes.length < 3) {
    out.singular = true; out.ok = false;
    out.issues.push({ type: 'singular', msg: '固定点仅 ' + fixedNodes.length + ' 个（3D 需 ≥3 不共线），刚度矩阵奇异' });
  } else if (fixedNodes.length === 3 &&
    collinear3d(fixedNodes.map(n => [Number(n.x) || 0, Number(n.y) || 0, Number(n.z) || 0]))) {
    out.singular = true; out.ok = false;
    out.issues.push({ type: 'rigid_mode', msg: '3 固定点共线，无法约束转动' });
  }

  out.note = out.ok ? '拓扑体检通过。' : '发现 ' + out.issues.length + ' 项拓扑问题。';
  return out;
}

/* ============ 双环境导出（Node CJS / Deno ESM global） ============ */
const API = { VERSION, MAX_NODES, MAX_BARS, applyPatch, topologyCheck, cloneSchema };
if (typeof module !== 'undefined' && module.exports) module.exports = API;
else if (typeof globalThis !== 'undefined') globalThis.__TOWER_APPLY_PATCH__ = API;
