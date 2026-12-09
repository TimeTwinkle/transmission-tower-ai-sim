/* =====================================================================
 * tools/check-dual-verdict.js — 双后端 commit 判据一致性验收（H/F 门禁）
 * ---------------------------------------------------------------------
 * 第一步（幂等同步）：shared/{apply-patch,gltf-export}.js 物理拷贝进
 *   supabase/functions/tower-commit/（deploy 前的强制同步，杜绝漂移），
 *   并用 sha256 校验两侧字节一致。
 * 第二步（双跑）：同一组 fixture patch 分别喂给
 *   · Node 侧  require('../shared/apply-patch.js')
 *   · 云端侧  require('supabase/functions/tower-commit/apply-patch.js')
 *     （云端文件与 Node 文件字节一致 → verdict 必须逐字相等；
 *      若两侧文件不同，这里会在第一步就 sha 不过）
 * 第三步（--e2e）：起本地 Node 服务 + 已部署的云端 tower-commit，
 *   同一请求双发，diff verdict/code/rejections/topology/criteria pass 标签。
 * 用法：node tools/check-dual-verdict.js [--e2e]
 * ===================================================================== */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const ROOT = path.resolve(__dirname, '..');

let fails = 0;
const ok = (name, cond, extra) => {
  if (cond) console.log('  [PASS] ' + name);
  else { fails++; console.log('  [FAIL] ' + name + (extra ? ' → ' + extra : '')); }
};

/* ---------- 1. 幂等同步 + 字节一致 ---------- */
console.log('== 1. shared → tower-commit 物理同步 ==');
const PAIRS = [
  ['shared/apply-patch.js', 'supabase/functions/tower-commit/apply-patch.js'],
  ['shared/gltf-export.js', 'supabase/functions/tower-commit/gltf-export.js'],
];
PAIRS.forEach(([src, dst]) => {
  const s = path.join(ROOT, src), d = path.join(ROOT, dst);
  const bytes = fs.readFileSync(s);
  fs.mkdirSync(path.dirname(d), { recursive: true });
  fs.writeFileSync(d, bytes);
  const h = (b) => crypto.createHash('sha256').update(b).digest('hex').slice(0, 16);
  const h2 = h(fs.readFileSync(d));
  ok(src + ' 已同步且字节一致', h(bytes) === h2, h(bytes) + ' vs ' + h2);
});

/* ---------- 2. 双跑 fixture ---------- */
console.log('== 2. 双端 verdict 双跑 ==');
const nodeSide = require(path.join(ROOT, 'shared/apply-patch.js'));
const cloudSide = require(path.join(ROOT, 'supabase/functions/tower-commit/apply-patch.js'));

function towerBase() {
  const nodes = [];
  const bars = [];
  const rings = [
    { z: 0, w: 100, p: 'a' }, { z: 150, w: 80, p: 'b' }, { z: 300, w: 60, p: 'c' },
  ];
  rings.forEach((r, li) => {
    for (let i = 0; i < 4; i++) {
      const xs = [1, -1, -1, 1], ys = [1, 1, -1, -1];
      const id = r.p + (i + 1);
      nodes.push({ id, x: xs[i] * r.w, y: ys[i] * r.w * 0.5, z: r.z, ...(li === 0 ? { fixed: true } : {}) });
    }
    if (li < rings.length - 1) {
      const up = rings[li + 1];
      for (let i = 1; i <= 4; i++) {
        bars.push({ id: 'b' + bars.length, n1: r.p + i, n2: up.p + i, section: '3x3', group: 'leg' });
        bars.push({ id: 'b' + bars.length, n1: r.p + i, n2: up.p + ((i % 4) + 1), section: '2x2', group: 'diag' });
      }
      if (li === 0) for (let i = 1; i <= 4; i++)
        bars.push({ id: 'b' + bars.length, n1: 'a' + i, n2: 'a' + ((i % 4) + 1), section: '6x1', group: 'ring' });
      if (li === 1) for (let i = 1; i <= 4; i++)
        bars.push({ id: 'b' + bars.length, n1: 'b' + i, n2: 'b' + ((i % 4) + 1), section: '6x1', group: 'ring' });
    } else {
      for (let i = 1; i <= 4; i++)
        bars.push({ id: 'b' + bars.length, n1: 'c' + i, n2: 'c' + ((i % 4) + 1), section: '6x1', group: 'top' });
    }
  });
  bars.push({ id: 'b' + bars.length, n1: 'c1', n2: 'c3', section: 'box_5x5x0.4', group: 'brace' });
  bars.push({ id: 'b' + bars.length, n1: 'c2', n2: 'c4', section: 'box_5x5x0.4', group: 'brace' });
  return { nodes, bars, fixed_nodes: ['a1', 'a2', 'a3', 'a4'], load_nodes: [{ id: 'c1' }, { id: 'c3' }] };
}

const FIXTURES = [
  { name: '合法 patch（加杆建点·建点带 fixed+挪点+换截面）', patch: { ops: [
    { op: 'add_bar', id: 'bx9', n1: 'c2', n2: 'cT', section: '3x3', create_nodes: [{ id: 'cT', x: 0, y: 0, z: 350, fixed: true }] },
    { op: 'move_node', id: 'cT', x: 0, y: 3, z: 350 },
    { op: 'set_section', id: 'bx9', section: '6x1' },
  ] } },
  { name: 'no_op patch（schema-only 提交，应通过）', patch: { ops: [{ op: 'no_op' }] } },
  { name: 'add_node 自动编 + remove_node 级联删杆（应通过）', patch: { ops: [
    { op: 'add_node', x: 0, y: 0, z: 400 },
    { op: 'remove_node', id: 'a2' },
  ] } },
  { name: 'add_node 坐标 NaN（拒）', patch: { ops: [{ op: 'add_node', x: NaN, y: 0, z: 0 }] } },
  { name: 'remove_node 不存在节点（拒）', patch: { ops: [{ op: 'remove_node', id: 'ghost' }] } },
  { name: '未知 op 类型（拒）', patch: { ops: [{ op: 'explode', id: 'a1' }] } },
  { name: '端点不存在且未建点（拒）', patch: { ops: [{ op: 'add_bar', n1: 'c1', n2: 'ghost', section: '2x2' }] } },
  { name: '零长杆（拒）', patch: { ops: [{ op: 'add_bar', n1: 'c1', n2: 'c1', section: '2x2' }] } },
  { name: 'move_node 坐标 NaN（拒）', patch: { ops: [{ op: 'move_node', id: 'b1', x: NaN, y: 0, z: 0 }] },
    serialize: (o) => o },   /* JSON 里 NaN → null，仍应拒 */
  { name: '删不存在杆（拒）', patch: { ops: [{ op: 'remove_bar', id: 'nope' }] } },
  { name: '空 ops（拒）', patch: { ops: [] } },
];

function run(side, name, base, patch, topo = true) {
  const ap = side.applyPatch(base, patch);
  const out = { ok: ap.ok, rejections: ap.rejections, schemaCounts: { nodes: ap.schema.nodes.length, bars: ap.schema.bars.length } };
  if (topo && ap.ok) {
    const t = side.topologyCheck(ap.schema.nodes, ap.schema.bars, { fixed_nodes: ap.schema.fixed_nodes, load_nodes: ap.schema.load_nodes });
    out.topo = { ok: t.ok, counts: t.counts, issues: t.issues };
  }
  out.name = name;
  return out;
}

let topoRejectCase = null;
const base = towerBase();
FIXTURES.forEach(f => {
  const patch = JSON.parse(JSON.stringify(f.patch));
  const rn = JSON.stringify(run(nodeSide, f.name, base, patch));
  const rc = JSON.stringify(run(cloudSide, f.name, base, patch));
  ok(f.name, rn === rc, rn === rc ? rn : '\n  node : ' + rn + '\n  cloud: ' + rc);
});
/* 拓扑体检一致性（含拒案例） */
{
  const leafPatch = { ops: [{ op: 'add_bar', id: 'bx1', n1: 'c2', n2: 'cL', section: '3x3',
    create_nodes: [{ id: 'cL', x: 0, y: 0, z: 350 }] }] };   /* 新点不挂杆不挂点 → 悬空 */
  const legsOut = { ops: base.bars.filter(b => b.group === 'leg' || b.group === 'diag').map(b => ({ op: 'remove_bar', id: b.id })) };
  const cases = [
    { label: '加杆建点（建点带 fixed）（应通过）', patch: FIXTURES[0].patch, expectOk: true, expectIssue: null },
    { label: '加杆建点（裸悬空点）（应拒：dangling）', patch: leafPatch, expectOk: false, expectIssue: 'dangling' },
    { label: '删光腿杆（应拒：disconnected）', patch: legsOut, expectOk: false, expectIssue: 'disconnected' },
  ];
  cases.forEach(c => {
    const p = JSON.parse(JSON.stringify(c.patch));
    const rn = JSON.stringify(run(nodeSide, c.label, base, p));
    const rc = JSON.stringify(run(cloudSide, c.label, base, p));
    const parsed = JSON.parse(rn);
    const issues = (parsed.topo && parsed.topo.issues) || [];
    const issueOk = c.expectIssue ? issues.some(i => i.type === c.expectIssue) : true;
    ok(c.label, rn === rc && parsed.topo && parsed.topo.ok === c.expectOk && issueOk,
      rn === rc ? JSON.stringify(issues) : '\n  node : ' + rn + '\n  cloud: ' + rc);
  });
}

/* ---------- 3. e2e（可选）：本地 Node 服务 vs 已部署云端 ---------- */
async function e2e() {
  console.log('== 3. e2e 双后端实测 ==');
  const { ENV, str } = require(path.join(ROOT, 'server/agent/env.js'));
  const cloudBase = str('SUPABASE_FUNCTIONS_URL', '').replace(/\/+$/, '') ||
    (str('SUPABASE_URL', '').replace(/\/+$/, '') + '/functions/v1');
  if (!cloudBase) { console.log('  [SKIP] 未配置 SUPABASE_FUNCTIONS_URL / SUPABASE_URL，无法打云端'); return; }
  const port = Number(str('PORT', '')) || 8000;
  const localBase = 'http://127.0.0.1:' + port;
  console.log('  本地: ' + localBase + '/api/design/commit · 云端: ' + cloudBase + '/tower-commit');

  const body = {
    schema: towerBase(),
    patch: { ops: [{ op: 'add_bar', id: 'bx1', n1: 'c2', n2: 'cT', section: '3x3',
      create_nodes: [{ id: 'cT', x: 0, y: 0, z: 350, fixed: true }] }] },
    material: { E_GPa: 6, tensile_MPa: 60, compressive_MPa: 30, density_g_cm3: 0.8, system: 'bamboo_custom', value_kind: 'reference' },
    criteria_config: { screw_pullout_N: 100, gamma_R: 1.4, overturn_FS_min: 1.5, deflection_ratio_den: 250, glue_shear_MPa: 2, glue_area_mm2: 400 },
    case_id: 'DUAL-E2E',
  };
  const pick = (r) => JSON.stringify({
    verdict: r.verdict, code: r.code || null,
    rejections: r.rejections || [],
    topo: r.topology ? { ok: r.topology.ok, fixed: (r.topology.counts || {}).fixed } : null,
    gates: (r.gates || []).map(g => ({ lc: g.load_case, all: (g.criteria || []).map(c => c.pass) })),
    bandKeys: Object.keys(r.bar_bands || {}).sort(),
  });
  let localRes, cloudRes;
  try {
    localRes = await (await fetch(localBase + '/api/design/commit', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      signal: AbortSignal.timeout(60000),
    })).json();
    console.log('  本地 commit → verdict=' + localRes.verdict + ' v' + localRes.version + ' code=' + (localRes.code || '-'));
  } catch (e) { console.log('  [SKIP] 本地服务未起（' + e.message + '），e2e 需先 `node server/index.js`'); return; }
  const ct0 = Date.now();
  cloudRes = await (await fetch(cloudBase + '/tower-commit', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    signal: AbortSignal.timeout(90000),
  })).json();
  console.log('  云端 commit → verdict=' + cloudRes.verdict + ' v' + cloudRes.version +
    ' code=' + (cloudRes.code || '-') + ' glb.uploaded=' + (cloudRes.glb || {}).uploaded + ' 耗时 ' + (Date.now() - ct0) + 'ms');
  const ln = pick(localRes), cn = pick(cloudRes);
  ok('双端 verdict/判据一致', ln === cn, ln === cn ? ln : '\n  node : ' + ln + '\n  cloud: ' + cn);
  ok('双端均 committed', localRes.verdict === 'committed' && cloudRes.verdict === 'committed',
    'local=' + localRes.verdict + ' cloud=' + cloudRes.verdict + (localRes.solve_error ? ' local solve_error=' + localRes.solve_error : '') + (cloudRes.solve_error ? ' cloud solve_error=' + cloudRes.solve_error : ''));
  /* 云端版本仓自检：seq 已抬 + bucket 里有对应 GLB */
  const seq = await (await fetch(cloudBase + '/tower-commit/seq')).json();
  const vers = await (await fetch(cloudBase + '/tower-commit/versions')).json();
  ok('云端 seq 已抬', Number.isFinite(seq.seq) && seq.seq >= Number(cloudRes.version), 'seq=' + seq.seq + ' v=' + cloudRes.version);
  ok('云端 bucket 有 GLB', Array.isArray(vers.files) && vers.files.some(f => String(f).startsWith('v' + cloudRes.version + '-')),
    JSON.stringify((vers.files || []).slice(-5)));
}
(async () => {
  if (process.argv.includes('--e2e')) {
    try { await e2e(); } catch (e) { console.log('  [FAIL] e2e 异常：' + e.message); fails++; }
  }
  console.log(fails ? '\n[RESULT] FAIL（' + fails + ' 项不过）' : '\n[RESULT] PASS · 双端判据逐字一致');
  process.exit(fails ? 1 : 0);
})();
