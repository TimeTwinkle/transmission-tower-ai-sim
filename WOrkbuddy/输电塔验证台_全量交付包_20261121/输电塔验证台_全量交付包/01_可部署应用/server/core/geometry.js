/* geometry.js — 参数化杆系建模。
 * ① 输电塔预设：由设计变量生成四棱台柱身+四棱锥横担（移植自 core/geometry.py）。
 * ② 通用杆系：直接接受外部声明的 nodes/bars（CAD 或计算书解析结果）。
 * 纯函数，零 IO/DOM。
 */
'use strict';
const { FIXED_ENVELOPE, SECTIONS } = require('./schema');

function halfWidth(z, taper) {
  return FIXED_ENVELOPE.base_mm[0] / 2.0 - taper * z;
}

function round(x, n = 4) { const p = 10 ** n; return Math.round(x * p) / p; }

/** 生成输电塔模型 */
function buildTowerModel(dv, mat) {
  const taper = Number(dv.taper_ratio);
  const overhang = Number(dv.arm_overhang_mm);
  const armH = Number(dv.arm_height_mm);
  const section = dv.section_id;
  const screws = parseInt(dv.screw_count, 10);
  const density = Number((mat || {}).density_g_cm3 || 0.8);

  const H = FIXED_ENVELOPE.tower_height_mm;      // 600
  const armZ = FIXED_ENVELOPE.arm_bottom_mm;     // 400
  const zLayers = [0.0, 200.0, armZ, Number(H)];
  const cornerXY = [[1, 1], [1, -1], [-1, -1], [-1, 1]];

  const nodes = {};
  const bars = [];
  let barSeq = 0;

  function addBar(n1, n2, group) {
    const p = nodes[n1], q = nodes[n2];
    const L = Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z);
    bars.push({ id: `b${String(barSeq).padStart(3, '0')}`, n1, n2, group,
                L_mm: round(L, 4), section_id: section });
    barSeq++;
  }

  // 柱身四棱台：4 层 × 4 角
  zLayers.forEach((z, zi) => {
    const a = halfWidth(z, taper);
    cornerXY.forEach(([sx, sy], ci) => {
      nodes[`n${zi}_${ci}`] = { x: round(sx * a), y: round(sy * a), z: round(z) };
    });
  });
  const feet = Array.from({ length: 4 }, (_, ci) => `n0_${ci}`);

  // 竖杆
  for (let zi = 0; zi < zLayers.length - 1; zi++)
    for (let ci = 0; ci < 4; ci++) addBar(`n${zi}_${ci}`, `n${zi + 1}_${ci}`, 'column');

  // 水平环杆
  for (let zi = 0; zi < zLayers.length; zi++)
    for (let ci = 0; ci < 4; ci++) addBar(`n${zi}_${ci}`, `n${zi}_${(ci + 1) % 4}`, 'ring');

  // 斜撑：第一段交叉 X，其余单斜
  for (let zi = 0; zi < zLayers.length - 1; zi++) {
    for (let ci = 0; ci < 4; ci++) {
      const nj = (ci + 1) % 4;
      addBar(`n${zi}_${ci}`, `n${zi + 1}_${nj}`, 'brace');
      if (zi === 0) addBar(`n${zi}_${nj}`, `n${zi + 1}_${ci}`, 'brace_x');
    }
  }

  // 横担四棱锥
  const hangX = halfWidth(armZ, taper) + overhang;
  const ziArm = zLayers.indexOf(armZ);
  const rootIds = Array.from({ length: 4 }, (_, ci) => `n${ziArm}_${ci}`);
  const hangs = {};
  const arms = {};
  for (const [side, sign] of [['right', 1], ['left', -1]]) {
    const hid = `hang_${side}`;
    nodes[hid] = { x: round(sign * hangX), y: 0, z: round(armZ) };
    hangs[side] = hid;
    for (const rid of rootIds) addBar(rid, hid, 'arm_cone');
    const zi200 = zLayers.indexOf(200.0);
    const lowerIds = sign > 0 ? [`n${zi200}_0`, `n${zi200}_1`] : [`n${zi200}_2`, `n${zi200}_3`];
    for (const lid of lowerIds) addBar(lid, hid, 'arm_tie');
    arms[side] = { root: rootIds, hang: hid, lower: lowerIds };
  }

  const totalLen = bars.reduce((s, b) => s + b.L_mm, 0);
  const A = SECTIONS[section].A_mm2;
  const massG = totalLen * A / 1000.0 * density + screws * 1.0;
  const centerDist = round(2 * hangX, 3);
  const envelopeHangOk = Math.abs(centerDist - FIXED_ENVELOPE.hang_distance_mm) <= FIXED_ENVELOPE.hang_tol_mm;
  const topHalf = halfWidth(H, taper);
  const envelopeTopOk = topHalf <= FIXED_ENVELOPE.top_mm[0] / 2.0 + 1e-6;

  const metrics = {
    n_nodes: Object.keys(nodes).length, n_bars: bars.length,
    total_length_mm: round(totalLen, 2), mass_g: round(massG, 3),
    hang_center_distance_mm: centerDist, envelope_hang_ok: envelopeHangOk,
    envelope_top_ok: envelopeTopOk, top_half_mm: round(topHalf, 3),
    section_area_mm2: A,
    form_note: '横担四棱锥/柱身四棱台口径（markdown_17）；v1.0 96杆/36节点/139g 待按新形式复核',
  };
  return { nodes, bars, hangs, feet, arms, metrics };
}

/** 通用杆系：把外部声明的数组格式转成本内核结构 */
function buildGenericModel(st) {
  const nodes = {};
  for (const n of st.nodes) nodes[n.id] = { x: n.x, y: n.y, z: n.z };
  const bars = st.bars.map((b, i) => ({
    id: b.id || `g${String(i).padStart(3, '0')}`,
    n1: b.n1, n2: b.n2, group: b.group || 'generic',
    L_mm: round(Math.hypot(nodes[b.n2].x - nodes[b.n1].x,
                           nodes[b.n2].y - nodes[b.n1].y,
                           nodes[b.n2].z - nodes[b.n1].z), 4),
    section_id: b.section,
  }));
  const loadNodes = st.load_nodes;
  const hangs = {};
  loadNodes.forEach((ln, i) => { hangs[`L${i}`] = ln.id; });
  const totalLen = bars.reduce((s, b) => s + b.L_mm, 0);
  const firstSec = bars[0].section_id;
  const A = SECTIONS[firstSec].A_mm2;
  return {
    nodes, bars, hangs, feet: st.fixed_nodes, arms: {},
    loadNodes,
    metrics: {
      n_nodes: Object.keys(nodes).length, n_bars: bars.length,
      total_length_mm: round(totalLen, 2),
      mass_g: round(totalLen * A / 1000.0 * Number((st.material || {}).density_g_cm3 || 0.8), 3),
      section_area_mm2: A,
      form_note: '通用杆系（用户声明或 CAD/计算书解析）；截面取首杆，逐杆截面见 bars',
    },
  };
}

module.exports = { halfWidth, buildTowerModel, buildGenericModel };
