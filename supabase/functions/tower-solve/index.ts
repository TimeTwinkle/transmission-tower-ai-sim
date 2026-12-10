// tower-solve — 输电塔计算内核（Supabase Edge Function / Deno）
// 内核以独立 core.mjs 相对 import，公式只在服务端，前端零计算公式。
// 交接要点：本版本不再内联 base64，彻底绕开 atob 解码失败（旧版根因）。
import { solve, solveAll, simulateCanvas, simulateLevels } from './core.mjs';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
};
const json = (d, s = 200) => new Response(JSON.stringify(d), {
  status: s, headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' },
});
const MAX_NODES = 400, MAX_BARS = 1200;
function guard(p) {
  const s = (p && p.structure) || {};
  const n = (s.nodes || []).length, b = (s.bars || []).length;
  if (n > MAX_NODES) return '模型节点 ' + n + ' 超过上限 ' + MAX_NODES + '，请简化后重试';
  if (b > MAX_BARS)  return '模型杆件 ' + b + ' 超过上限 ' + MAX_BARS + '，请简化后重试';
  return null;
}

/* ============ D3 支座/边界识别（与 server/kernel/boundary.js 同源逻辑）============ */
const ROLE_KW = {
  load: ['挂点','悬挂','荷载','载荷','挂','导挂','hang','load','hanger','conductor'],
  fixed: ['柱脚','支座','基础','底座','脚','柱','脚部','锚固','foot','foundation','support','fixed','base'],
};
function roleFromLabel(label) {
  const s = String(label == null ? '' : label).toLowerCase();
  if (!s) return null;
  if (ROLE_KW.load.some(k => s.includes(k))) return 'load';
  if (ROLE_KW.fixed.some(k => s.includes(k))) return 'fixed';
  return null;
}
function identifyBoundary(nodes, bars, opts) {
  opts = opts || {};
  const out = { ok: false, fixed_nodes: [], load_nodes: [], basis: {}, confidence: 'manual', needs_manual: true, note: '' };
  if (Array.isArray(opts.fixed_nodes) && opts.fixed_nodes.length) {
    out.fixed_nodes = opts.fixed_nodes.map(String);
    out.fixed_nodes.forEach(id => { out.basis['fixed:' + id] = 'explicit'; });
  }
  if (Array.isArray(opts.load_nodes) && opts.load_nodes.length) {
    out.load_nodes = opts.load_nodes.map(String);
    out.load_nodes.forEach(id => { out.basis['load:' + id] = 'explicit'; });
  }
  if (out.fixed_nodes.length && out.load_nodes.length) {
    out.ok = true; out.confidence = 'explicit'; out.needs_manual = false; out.note = '柱脚/挂点由调用方显式指定。';
    return out;
  }
  const anns = Array.isArray(opts.annotations) ? opts.annotations : [];
  let af = [], al = [];
  anns.forEach(a => {
    const label = a.layer != null ? a.layer : (a.text != null ? a.text : null);
    const role = roleFromLabel(label);
    if (!role || a.node_id == null) return;
    const id = String(a.node_id);
    if (role === 'fixed') { if (!af.includes(id)) af.push(id); out.basis['fixed:' + id] = '标注：' + String(label); }
    if (role === 'load') { if (!al.includes(id)) al.push(id); out.basis['load:' + id] = '标注：' + String(label); }
  });
  if (!out.fixed_nodes.length && af.length) out.fixed_nodes = af;
  if (!out.load_nodes.length && al.length) out.load_nodes = al;
  if (out.fixed_nodes.length && out.load_nodes.length) {
    out.ok = true; out.confidence = 'annotated'; out.needs_manual = false; out.note = '柱脚/挂点由标注识别。';
    return out;
  }
  const N = Array.isArray(nodes) ? nodes : [];
  if (N.length >= 2) {
    let minZ = Infinity; N.forEach(n => { const z = Number(n.z); if (Number.isFinite(z) && z < minZ) minZ = z; });
    const fixed = N.filter(n => Math.abs(Number(n.z) - minZ) < 1e-3).map(n => String(n.id));
    const sorted = [...N].sort((a, b) => Math.abs(Number(b.x)) - Math.abs(Number(a.x)));
    const load = sorted.slice(0, 2).map(n => String(n.id));
    if (!out.fixed_nodes.length) out.fixed_nodes = fixed;
    if (!out.load_nodes.length) out.load_nodes = load;
    out.fixed_nodes.forEach(id => { if (!out.basis['fixed:' + id]) out.basis['fixed:' + id] = '几何规则：最低层'; });
    out.load_nodes.forEach(id => { if (!out.basis['load:' + id]) out.basis['load:' + id] = '几何规则：最外伸'; });
    if (out.fixed_nodes.length && out.load_nodes.length) {
      out.ok = true; out.confidence = 'geometric'; out.needs_manual = true;
      out.note = '按几何规则推断（最低层=柱脚·最外伸=挂点）。请人工确认。';
      return out;
    }
  }
  out.note = '无法识别柱脚/挂点。请手动指定。';
  return out;
}

/* ============ D4 网格健全性检查（与 server/kernel/topology.js 同源逻辑）============ */
function collinear3d(p) {
  if (p.length < 3) return true;
  const sub = (a, b) => [a[0]-b[0], a[1]-b[1], a[2]-b[2]];
  const cross = (u, v) => [u[1]*v[2]-u[2]*v[1], u[2]*v[0]-u[0]*v[2], u[0]*v[1]-u[1]*v[0]];
  const mag = u => Math.hypot(u[0], u[1], u[2]);
  const ab = sub(p[1], p[0]), ac = sub(p[2], p[0]), c = cross(ab, ac);
  const denom = mag(ab) * mag(ac);
  if (denom < 1e-9) return true;
  return mag(c) / denom < 1e-3;
}
function checkTopology(nodes, bars, opts) {
  opts = opts || {};
  const N = Array.isArray(nodes) ? nodes : [];
  const B = Array.isArray(bars) ? bars : [];
  const out = { ok: true, issues: [], counts: { nodes: N.length, bars: B.length, components: 0, fixed: 0 }, singular: false, dangling: [], disconnected: [], note: '' };
  if (N.length < 2) { out.ok = false; out.issues.push({ type: 'empty', msg: '节点不足 2 个' }); out.note = '节点不足。'; return out; }
  const idSet = new Set(N.map(n => String(n.id)));
  const fixedSet = new Set((Array.isArray(opts.fixed_nodes) ? opts.fixed_nodes : N.filter(n => n.fixed).map(n => String(n.id))).map(String));
  const loadSet = new Set((Array.isArray(opts.load_nodes) ? opts.load_nodes : []).map(String));
  out.counts.fixed = fixedSet.size;
  const adj = {}; N.forEach(n => { adj[String(n.id)] = []; });
  B.forEach(b => {
    const a = String(b.n1), c = String(b.n2);
    if (!idSet.has(a) || !idSet.has(c)) { out.ok = false; out.issues.push({ type: 'orphan_bar', bar_id: b.id, msg: '杆 ' + b.id + ' 端点不在节点表' }); return; }
    adj[a].push(c); adj[c].push(a);
  });
  N.forEach(n => {
    const id = String(n.id), deg = adj[id] ? adj[id].length : 0;
    if (deg === 1 && !loadSet.has(id) && !fixedSet.has(id)) { out.dangling.push(id); out.ok = false; out.issues.push({ type: 'dangling', node_id: id, msg: '节点 ' + id + ' 悬空' }); }
  });
  const visited = {}; const components = [];
  N.forEach(n => {
    const root = String(n.id);
    if (visited[root]) return;
    const comp = []; const q = [root]; visited[root] = true;
    while (q.length) { const u = q.shift(); comp.push(u); (adj[u] || []).forEach(v => { if (!visited[v]) { visited[v] = true; q.push(v); } }); }
    components.push(comp);
  });
  out.counts.components = components.length;
  if (components.length > 1) {
    const withFixed = components.filter(c => c.some(id => fixedSet.has(id)));
    const main = withFixed.length ? withFixed.reduce((a, b) => (a.length >= b.length ? a : b)) : components[0];
    components.forEach(c => { if (c === main) return; c.forEach(id => { out.disconnected.push(id); out.ok = false; }); out.issues.push({ type: 'disconnected', node_id: c[0], msg: '孤立子图（' + c.length + ' 节点）' }); });
  }
  const fixedNodes = N.filter(n => fixedSet.has(String(n.id)));
  if (fixedNodes.length < 3) { out.singular = true; out.ok = false; out.issues.push({ type: 'singular', msg: '固定点仅 ' + fixedNodes.length + ' 个（3D 需 ≥3 不共线），刚度矩阵奇异' }); }
  else if (fixedNodes.length === 3 && collinear3d(fixedNodes.map(n => [Number(n.x), Number(n.y), Number(n.z)]))) { out.singular = true; out.ok = false; out.issues.push({ type: 'rigid_mode', msg: '3 固定点共线，无法约束转动' }); }
  out.note = out.ok ? '拓扑健全。' : '发现 ' + out.issues.length + ' 项问题。';
  return out;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  let path = new URL(req.url).pathname.split('/').pop() || 'health';
  try {
    if (req.method === 'GET') {
      if (path === 'health') return json({ ok: true, service: 'tower-solve', engine: 'deno', max_nodes: MAX_NODES, core: true, version: 'multifile-v2' });
      if (path === 'schema') return json({ ok: true, load_cases: ['level1_4kg_sym','level2_6kg_asym','level3_12kg_sym'] });
      return json({ error: 'unknown path', path }, 404);
    }
    if (req.method === 'POST') {
      const body = await req.json();
      // D3 支座/边界识别
      if (path === 'boundary') {
        const s = (body.structure || {});
        const r = identifyBoundary(s.nodes, s.bars, {
          fixed_nodes: s.fixed_nodes, load_nodes: s.load_nodes,
          annotations: (body.annotations || s.annotations || []),
        });
        return json(r, 200);
      }
      // D4 网格健全性检查
      if (path === 'topology') {
        const s = (body.structure || {});
        const r = checkTopology(s.nodes, s.bars, { fixed_nodes: s.fixed_nodes, load_nodes: s.load_nodes });
        return json(r, 200);
      }
      const bad = guard(body); if (bad) return json({ ok: false, error: bad }, 400);
      if (path === 'simulate')  { const r = simulateCanvas(body); return json(r, r.ok ? 200 : 400); }
      if (path === 'simulate-all') { const r = simulateLevels(body); return json(r, r.ok ? 200 : 400); }
      if (path === 'solve')     { const r = solve(body); return json(r, r.error ? 400 : 200); }
      if (path === 'solve-all') return json(solveAll(body));
      return json({ error: 'unknown path', path }, 404);
    }
    return json({ error: 'method not allowed' }, 405);
  } catch (e) {
    return json({ ok: false, error: String((e && e.message) || e) }, 500);
  }
});
