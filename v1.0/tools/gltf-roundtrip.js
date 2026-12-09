/* =====================================================================
 * tools/gltf-roundtrip.js — GLB 往返 100% 无损验收（B · 门禁）
 * ---------------------------------------------------------------------
 * 验收链（全过才 PASS）：
 *   1. 二进制结构：魔数/glTF2/总长/块类型/bufferView 越界/索引范围
 *   2. 无损往返：export → import，extras.schema 与规范化输入深度相等
 *   3. 元信息透传：version/case_id/material/load_cases
 *   4. mesh 级 extras：杆/节点实例计数 + picking 字段（idx/n1/n2/section_id）
 *   5. 损坏拒收：魔数翻转 / 非 tower GLB（无 extras.schema）
 *   6. 色带：bandOfRatio(0.5/0.8/1.5) → 0/1/2；默认全 0
 *   7. 上限模型（400 节点 / 1200 杆）可导出可往返
 * 用法：node tools/gltf-roundtrip.js
 * ===================================================================== */
'use strict';
const shared = require('../shared/gltf-export.js');
const ap = require('../shared/apply-patch.js');

let fails = 0;
function ok(name, cond, extra) {
  if (cond) console.log('  [PASS] ' + name);
  else { fails++; console.log('  [FAIL] ' + name + (extra ? ' → ' + extra : '')); }
}
function deepEq(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

/* ---------- 规范化（与导出器 extras.schema 的归一规则一致） ---------- */
function canon(s) {
  return {
    nodes: (s.nodes || []).map(n => ({
      id: String(n.id), x: Number(n.x), y: Number(n.y), z: Number(n.z),
      ...(n.fixed ? { fixed: true } : {}),
    })),
    bars: (s.bars || []).map(b => ({
      id: String(b.id), n1: String(b.n1), n2: String(b.n2), section: b.section,
      ...(b.group != null ? { group: String(b.group) } : {}),
      ...(b.mu != null && Number.isFinite(Number(b.mu)) ? { mu: Number(b.mu) } : {}),
    })),
    fixed_nodes: (s.fixed_nodes || []).map(String).sort(),
    load_nodes: (s.load_nodes || []).map(l => (l && typeof l === 'object' ? { id: String(l.id) } : String(l))),
  };
}

/* ---------- 夹具：三层格构 + patch 变换（加杆/建点/挪点/换截面/删杆） ---------- */
function fixture() {
  const nodes = [], bars = [];
  const levels = [
    { z: 0, w: 100, ids: ['n1', 'n2', 'n3', 'n4'] },
    { z: 200, w: 85, ids: ['n5', 'n6', 'n7', 'n8'] },
    { z: 400, w: 70, ids: ['n9', 'n10', 'n11', 'n12'] },
    { z: 600, w: 50, ids: ['n13', 'n14', 'n15', 'n16'] },
  ];
  let bi = 0;
  levels.forEach((lv, li) => {
    lv.ids.forEach((id, i) => {
      const xs = [1, -1, -1, 1], ys = [1, 1, -1, -1];
      nodes.push({ id, x: xs[i] * lv.w, y: ys[i] * lv.w * 0.6, z: lv.z, ...(li === 0 ? { fixed: true } : {}) });
    });
    if (li < levels.length - 1) {
      const up = levels[li + 1];
      for (let i = 0; i < 4; i++) {
        bars.push({ id: 'b' + (++bi), n1: lv.ids[i], n2: up.ids[i], section: '3x3', group: 'leg' });
        bars.push({ id: 'b' + (++bi), n1: lv.ids[i], n2: up.ids[(i + 1) % 4], section: '2x2', group: 'diag' });
        bars.push({ id: 'b' + (++bi), n1: up.ids[i], n2: up.ids[(i + 1) % 4], section: '6x1', group: 'ring' });
      }
    } else {
      for (let i = 0; i < 4; i++)
        bars.push({ id: 'b' + (++bi), n1: lv.ids[i], n2: lv.ids[(i + 1) % 4], section: 'box_5x5x0.4', group: 'top' });
    }
  });
  bars.push({ id: 'b' + (++bi), n1: 'n13', n2: 'n16', section: 'box_6x6x0.5', group: 'brace', mu: 0.9 });
  bars.push({ id: 'b' + (++bi), n1: 'n14', n2: 'n15', section: 'box_6x6x0.5', group: 'brace' });
  const base = {
    nodes, bars,
    fixed_nodes: ['n1', 'n2', 'n3', 'n4'],
    load_nodes: [{ id: 'n13' }, { id: 'n15' }],
  };
  /* 施加一个合法 patch：顶部加斜撑（建点）、挪挂点、换截面、删一根斜杆 */
  const patched = ap.applyPatch(base, {
    ops: [
      { op: 'add_bar', id: 'bx1', n1: 'n16', n2: 'nT', section: '2x2', group: 'tip',
        create_nodes: [{ id: 'nT', x: 0, y: 0, z: 650 }] },
      { op: 'move_node', id: 'nT', x: 0, y: 5, z: 650 },
      { op: 'set_section', id: 'bx1', section: '3x3' },
      { op: 'remove_bar', id: 'b' + (bi - 1) },
    ],
  });
  if (!patched.ok) throw new Error('fixture patch 未通过：' + JSON.stringify(patched.rejections));
  return patched.schema;
}

/* ---------- 1. 二进制结构 ---------- */
console.log('== 1. 二进制结构 ==');
{
  const schema = fixture();
  const bytes = shared.exportTowerGlb(schema, { version: 7, case_id: 'RT', material: { E_GPa: 6 }, load_cases: ['level1_4kg_sym'] });
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  ok('魔数 glTF', dv.getUint32(0, true) === 0x46546C67);
  ok('版本 2', dv.getUint32(4, true) === 2);
  ok('总长一致', dv.getUint32(8, true) === bytes.length);
  const jl = dv.getUint32(12, true);
  ok('首块 JSON', dv.getUint32(16, true) === 0x46546E4F);
  ok('JSON 4 字节对齐', jl % 4 === 0);
  const off = 20 + jl;
  ok('次块 BIN', dv.getUint32(off + 4, true) === 0x004E4942);
  const g = JSON.parse(Buffer.from(bytes.subarray(20, 20 + jl)).toString('utf8').replace(/\0/g, ''));
  const binLen = dv.getUint32(off, true);
  let bvOk = true;
  g.bufferViews.forEach(bv => { if (bv.byteOffset + bv.byteLength > binLen) bvOk = false; });
  ok('bufferView 不越界', bvOk);
  ok('buffer byteLength 不截断', g.buffers[0].byteLength > 0 && g.buffers[0].byteLength <= binLen);
  let accOk = true;
  g.accessors.forEach(a => {
    const bv = g.bufferViews[a.bufferView];
    if (!bv || bv.byteLength < (a.byteOffset || 0) + Math.ceil(a.count * (a.type === 'VEC3' ? 12 : 2))) accOk = false;
  });
  ok('accessor 计数合理', accOk);
}

/* ---------- 2. 无损往返 ---------- */
console.log('== 2. 无损往返 ==');
{
  const schema = fixture();
  const bytes = shared.exportTowerGlb(schema, { version: 7, case_id: 'RT', material: { E_GPa: 6 }, load_cases: ['level1_4kg_sym'] });
  const back = shared.importTowerGlb(bytes);
  ok('import ok', back.ok, back.error);
  ok('extras.schema 深度相等', deepEq(canon(back.schema), canon(schema)),
    back.ok ? 'nodes ' + back.schema.nodes.length + '/bars ' + back.schema.bars.length : '');
  ok('数值逐点相等（坐标/固定点/截面）',
    deepEq(back.schema && back.schema.nodes, canon(schema).nodes) &&
    deepEq(back.schema && back.schema.bars, canon(schema).bars));
}

/* ---------- 3. 元信息透传 ---------- */
console.log('== 3. 元信息 ==');
{
  const meta = { version: 42, case_id: 'CASE-X', material: { E_GPa: 6, tensile_MPa: 60 }, load_cases: ['level1_4kg_sym', 'level2_6kg_asym'] };
  const bytes = shared.exportTowerGlb(fixture(), meta);
  const back = shared.importTowerGlb(bytes);
  ok('version 透传', back.meta.version === 42);
  ok('case_id 透传', back.meta.case_id === 'CASE-X');
  ok('material 透传', deepEq(back.meta.material, meta.material));
  ok('load_cases 透传', deepEq(back.meta.load_cases, meta.load_cases));
}

/* ---------- 4. mesh 级 extras（Babylon picking 依赖） ---------- */
console.log('== 4. 实例级 extras ==');
{
  const schema = fixture();
  const bytes = shared.exportTowerGlb(schema, {});
  const back = shared.importTowerGlb(bytes);
  ok('节点实例数', back.stat.meshes === back.stat.nodes + back.stat.bars, 'meshes=' + back.stat.meshes);
  const g = JSON.parse(Buffer.from(bytes.subarray(20, 20 + new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(12, true))).toString('utf8'));
  const barPrims = g.meshes.filter(m => m.name.startsWith('bar-'));
  const nPrims = g.meshes.filter(m => m.name.startsWith('node-'));
  const b0 = barPrims[0].primitives[0].extras;
  ok('杆 extras 字段', b0 && b0.kind === 'bar' && b0.n1 && b0.n2 && b0.section_id != null && b0.idx != null);
  const node0 = nPrims[0].primitives[0].extras;
  ok('节点 extras 字段', node0 && node0.kind === 'node' && node0.id != null && node0.idx != null && node0.fixed === true);
  /* 每根杆实例的 n1/n2 都在节点表 */
  const ids = new Set(g.extras.schema.nodes.map(n => n.id));
  ok('杆端点全部可查', barPrims.every(m => ids.has(m.primitives[0].extras.n1) && ids.has(m.primitives[0].extras.n2)));
}

/* ---------- 5. 损坏拒收 ---------- */
console.log('== 5. 损坏拒收 ==');
{
  const schema = fixture();
  const bytes = shared.exportTowerGlb(schema, {});
  const broken = shared.exportTowerGlb(schema, {});
  broken[0] = 0xFF;
  ok('魔数翻转拒收', shared.importTowerGlb(broken).ok === false);
  const short = new Uint8Array([0x67, 0x6c]);
  ok('过短拒收', shared.importTowerGlb(short).ok === false);
  /* 非 tower GLB（无 extras.schema） */
  const foreign = shared.exportTowerGlb(schema, {});
  const fDv = new DataView(foreign.buffer, foreign.byteOffset, foreign.byteLength);
  const fjl = fDv.getUint32(12, true);
  const g = JSON.parse(Buffer.from(foreign.subarray(20, 20 + fjl)).toString('utf8'));
  delete g.extras.schema;
  const foreignBytes = shared._internal.writeGlb(JSON.stringify(g), new Uint8Array(4));
  ok('非 tower 产物拒收', shared.importTowerGlb(foreignBytes).ok === false);
}

/* ---------- 6. 色带 ---------- */
console.log('== 6. 色带 ==');
{
  ok('R=0.5 → 蓝', shared.bandOfRatio(0.5) === 0);
  ok('R=0.8 → 绿', shared.bandOfRatio(0.8) === 1);
  ok('R=1.0 → 绿（临界含边界）', shared.bandOfRatio(1.0) === 1);
  ok('R=1.5 → 红', shared.bandOfRatio(1.5) === 2);
  ok('R=null → 蓝（无复算默认）', shared.bandOfRatio(null) === 0);
}

/* ---------- 7. 上限模型（400 节点 / 1200 杆） ---------- */
console.log('== 7. 上限模型 ==');
{
  const nodes = [], bars = [];
  for (let i = 0; i < 400; i++) nodes.push({ id: 'n' + i, x: (i % 20) * 10, y: Math.floor(i / 20) * 10, z: i % 7, ...(i < 3 ? { fixed: true } : {}) });
  for (let i = 0; i < 400; i++) bars.push({ id: 'b' + i, n1: 'n' + i, n2: 'n' + ((i + 1) % 400), section: i % 2 ? '2x2' : '3x3' });
  for (let i = 400; i < 1200; i++) bars.push({ id: 'b' + i, n1: 'n' + (i % 400), n2: 'n' + ((i * 7 + 3) % 400), section: '6x1' });
  const t0 = Date.now();
  const bytes = shared.exportTowerGlb({ nodes, bars, fixed_nodes: ['n0', 'n1', 'n2'], load_nodes: [{ id: 'n399' }] }, {});
  const back = shared.importTowerGlb(bytes);
  ok('400/1200 导出可往返', back.ok && back.stat.bars === 1200 && back.stat.nodes === 400, (Date.now() - t0) + 'ms, ' + bytes.length + 'B');
}

console.log(fails ? '\n[RESULT] FAIL（' + fails + ' 项不过）' : '\n[RESULT] PASS · GLB 往返 100% 无损验收全过');
process.exit(fails ? 1 : 0);
