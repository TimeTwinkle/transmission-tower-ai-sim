/* towerGen.js — 把设计台左侧“生成三维格构塔”的黑箱摊开。
 *
 * 规则直接来自 site-v2/design.html 的 genTower()（L985-L1029）：
 *   分层 L×bay、四角点、逐层收分、每层横杆、每分区 X 双斜、横担在倒数第二层、仅底层固定。
 * 在此基础上补了塔高/底宽/收分三个参数（旧代码固定 600/200/50），并输出逐步节点/杆件。
 * 该模块只负责“几何生成”，不参与 v1-frozen 的求解结论。
 */
'use strict';

const RULES = [
  { id: 'R1', title: '分层与标高', code: 'design.html L985-L993', text: '总层数 = 塔层数 L × 每面分格 bay；第 i 层标高 z_i = H·i/(L·bay)，共 L·bay+1 个标高。' },
  { id: 'R2', title: '收分与四角点', code: 'design.html L993-L998', text: '第 i 层半宽 b_i = 底半宽 + (顶半宽−底半宽)·i/层数；每层 4 个角点 (−b,−b)、(b,−b)、(b,b)、(−b,b)。' },
  { id: 'R3', title: '节点编号', code: 'design.html L996', text: '按“层序 → 角点顺时针”顺序编号：底层 4 个为 1–4，每上升一层追加 4 个；横担 4 个节点最后追加。' },
  { id: 'R4', title: '主材（柱）', code: 'design.html L1007', text: '相邻两层同角点相连，每个分区 4 根主材。' },
  { id: 'R5', title: '斜材（X 撑）', code: 'design.html L1006-L1010', text: '每个分区、每个面同时连两根对角（X 形），即每分区 8 根斜材；旧代码没有单斜/跨层选项。' },
  { id: 'R6', title: '横隔（环）', code: 'design.html L1001-L1003', text: '每个标高层沿 4 个角点闭合一圈，共 4 根横杆。' },
  { id: 'R7', title: '横担与挂点', code: 'design.html L1013-L1026', text: '横担固定在倒数第二层（z_{层数−1}）：左右各一个中点与一个端部挂点，端部 x=±(顶半宽+悬挑)，共 4 个节点、7 根杆。' },
  { id: 'R8', title: '支座', code: 'design.html L996', text: '仅底层 4 个角点设为固定支座；其余节点自由。' },
  { id: 'R9', title: '截面分配与求解接口', code: 'towerGen v1.2 / solver', text: '每根杆显式写 section_id（默认 2x2 竹条）；输出 preset=generic 的节点表、杆件表、fixed_nodes、load_nodes（右挂点、左挂点顺序），求解内核直接吃这张表。' },
];

const HARDCODED = [
  { item: '塔高 600 / 底半宽 100 / 顶半宽 25', where: 'design.html L989', impact: '旧版三个参数写死；本轮 v1.1 已改为可输入，默认仍为这组值。' },
  { item: '横担固定在倒数第二层', where: 'design.html L1014（rows[rows.length-2]）', impact: '不能放到任意层；层数变化时横担跟着移动，但始终是倒数第二层。' },
  { item: '横担中点外移 8 mm', where: 'design.html L1019/L1021', impact: '中点固定偏出 8 mm，不随塔宽或悬挑比例变化。' },
  { item: '每面每个分区固定 X 双斜', where: 'design.html L1006-L1010', impact: '没有单斜、交叉斜、跨层斜的选择；斜材数量恒为 8×分区数。' },
  { item: '每层闭合横隔', where: 'design.html L1001-L1003', impact: '每层 4 根横杆，不能隔层布置或取消。' },
  { item: '每层固定 4 个角点', where: 'design.html L995', impact: '只有正方形四角截面，没有三角/六边形/矩形长短边。' },
  { item: '仅底层 4 点固定', where: 'design.html L996', impact: '不能设置滑动支座、多高固定或部分约束。' },
  { item: '画布本地 genTower 不写截面', where: 'design.html addEdge L969-L972', impact: '本地画布只存节点对；服务端生成器 v1.2 已逐杆写 section_id，但仍是“一个 section 参数全塔统一”，没有按主材/斜材分档。' },
  { item: '横担 7 根杆固定', where: 'design.html L1024-L1026', impact: '每侧只有 3 根（两根根杆+一根挑杆）+1 根中点横杆，不能加吊杆/下弦。' },
  { item: '滑块范围 3–18 层 / 1–3 分格 / 40–180 悬挑', where: 'design.html L440-L442', impact: '超出范围不能在界面生成。' },
  { item: '无节点去重与碰撞检查', where: 'genTower 全段', impact: '悬挑过大或分格过密时，横担可能穿过塔身，生成器不会拦截。' },
];

function clampParams(q) {
  const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
  const p = {
    layers: Math.round(num(q.layers, 9)),
    bay: Math.round(num(q.bay, 1)),
    arm: num(q.arm, 100),
    height: num(q.height, 600),
    base: num(q.base, 200),
    top: num(q.top, 50),
    section: String(q.section || '2x2'),
    screw: Math.round(num(q.screw, 6)),
  };
  const notes = [];
  if (!/^(2x2|3x3|6x1|bark_single|bark_double)$/.test(p.section)) {
    notes.push(`section=${p.section} 不在已登记截面，回落 2x2`);
    p.section = '2x2';
  }
  if (p.screw < 0) { notes.push('screw 调为 0'); p.screw = 0; }
  if (p.screw > 8) { notes.push('screw 调为 8'); p.screw = 8; }
  const fix = (key, min, max) => {
    if (p[key] < min) { notes.push(`${key} 由 ${p[key]} 调为下限 ${min}`); p[key] = min; }
    if (p[key] > max) { notes.push(`${key} 由 ${p[key]} 调为上限 ${max}`); p[key] = max; }
  };
  fix('layers', 2, 24); fix('bay', 1, 4); fix('arm', 0, 300);
  fix('height', 300, 2000); fix('base', 100, 800);
  p.top = Math.min(Math.max(p.top, 20), p.base * 0.9);
  p.taper = 1 - p.top / p.base;
  return { p, notes };
}

function planTower(query) {
  const { p, notes } = clampParams(query || {});
  const L = p.layers * p.bay;
  const H = p.height, halfBase = p.base / 2, halfTop = p.top / 2;
  const halfAt = (i) => halfBase + (halfTop - halfBase) * (i / L);
  const zAt = (i) => (H * i) / L;
  const nodes = [], bars = [], steps = [];
  let seqN = 0, seqE = 0;
  const corners = (b) => [[-b, -b], [b, -b], [b, b], [-b, b]];

  const addLevel = (i) => {
    const b = halfAt(i), z = zAt(i);
    return corners(b).map(([x, y]) => ({ id: ++seqN, x, y, z, fixed: i === 0 }));
  };
  const bar = (a, b, group) => ({ id: ++seqE, a, b, group, section_id: p.section });

  /* 第 0 层：4 节点 + 4 根闭合横杆 */
  const rows = [];
  const row0 = addLevel(0);
  rows.push(row0);
  nodes.push(...row0);
  const ring0 = [];
  for (let k = 0; k < 4; k++) ring0.push(bar(row0[k].id, row0[(k + 1) % 4].id, 'ring'));
  bars.push(...ring0);
  steps.push({
    i: 0, rule_ids: ['R2', 'R3', 'R6'], title: `第 1 个标高 z=0（底宽 ${p.base} mm）`,
    detail: `半宽 b0 = ${halfBase} mm；四角点 (−${halfBase},−${halfBase}) 到 (${halfBase},${halfBase})；闭合横杆 4 根。`,
    new_nodes: row0, new_bars: ring0,
  });

  /* 逐层推进：杆件编号与 genTower 完全一致——
   * 先进该层横杆，再进“本层→上层”的 主材/斜材（每个 k 依次 3 根）。 */
  for (let i = 1; i <= L; i++) {
    const prev = rows[i - 1];
    const cur = addLevel(i);
    const newBars = [];
    for (let k = 0; k < 4; k++) {                                                          // R4 + R5
      const j = (k + 1) % 4;
      newBars.push(bar(prev[k].id, cur[k].id, 'column'));
      newBars.push(bar(prev[k].id, cur[j].id, 'brace'));
      newBars.push(bar(prev[j].id, cur[k].id, 'brace_x'));
    }
    for (let k = 0; k < 4; k++) newBars.push(bar(cur[k].id, cur[(k + 1) % 4].id, 'ring')); // R6
    rows.push(cur);
    nodes.push(...cur);
    bars.push(...newBars);
    steps.push({
      i: steps.length, rule_ids: ['R1', 'R2', 'R4', 'R5', 'R6'],
      title: `第 ${i + 1} 个标高 z=${zAt(i).toFixed(2)} mm（半宽 ${halfAt(i).toFixed(2)} mm）`,
      detail: `新增 4 节点；12 根“下层→本层”杆（每个角点：1 主材 + 1 正斜 + 1 反斜）；本层闭合横杆 4 根。`,
      new_nodes: cur, new_bars: newBars,
    });
  }

  /* 横担：倒数第二层，双侧，4 节点 7 杆（旧代码用顶半宽 b1 定位；编号顺序 tip→tip→mid→mid） */
  const ar = rows[rows.length - 2];
  const zc = ar[0].z;
  const lTip = { id: ++seqN, x: -halfTop - p.arm, y: 0, z: zc, fixed: false };
  const rTip = { id: ++seqN, x: halfTop + p.arm, y: 0, z: zc, fixed: false };
  const lMid = { id: ++seqN, x: -halfTop - 8, y: 0, z: zc, fixed: false };
  const rMid = { id: ++seqN, x: halfTop + 8, y: 0, z: zc, fixed: false };
  const armNodes = [lMid, lTip, rMid, rTip];
  const armBars = [
    bar(ar[0].id, lMid.id, 'arm'), bar(ar[3].id, lMid.id, 'arm'), bar(lMid.id, lTip.id, 'arm'),
    bar(ar[1].id, rMid.id, 'arm'), bar(ar[2].id, rMid.id, 'arm'), bar(rMid.id, rTip.id, 'arm'),
    bar(lMid.id, rMid.id, 'arm_tie'),
  ];
  nodes.push(...armNodes);
  bars.push(...armBars);
  steps.push({
    i: steps.length, rule_ids: ['R7'], title: `横担（倒数第二层 z=${zc.toFixed(2)} mm）`,
    detail: `左右各 1 个中点（外移 8 mm）与 1 个端部挂点（x=±${(halfTop + p.arm).toFixed(2)}）；4 节点 7 杆。`,
    new_nodes: armNodes, new_bars: armBars,
  });

  const feet = nodes.filter((n) => n.fixed).map((n) => n.id);
  const expectNodes = 4 * (L + 1) + 4;
  const expectBars = 16 * L + 11;
  const zs = nodes.map((n) => n.z);
  const bottomXs = nodes.filter((n) => Math.abs(n.z) < 1e-9).map((n) => n.x);
  const topXs = nodes.filter((n) => Math.abs(n.z - H) < 1e-9).map((n) => n.x);
  const checks = [
    { name: '节点数', formula: '4×(层数+1)+4', expect: expectNodes, actual: nodes.length, pass: expectNodes === nodes.length },
    { name: '杆件数', formula: '16×层数+11', expect: expectBars, actual: bars.length, pass: expectBars === bars.length },
    { name: '塔高', formula: 'max(z)−min(z)', expect: H, actual: Math.max(...zs) - Math.min(...zs), pass: Math.abs(Math.max(...zs) - Math.min(...zs) - H) < 1e-6 },
    { name: '底宽', formula: '底层 max(x)−min(x)', expect: p.base, actual: Math.max(...bottomXs) - Math.min(...bottomXs), pass: Math.abs(Math.max(...bottomXs) - Math.min(...bottomXs) - p.base) < 1e-6 },
    { name: '顶宽', formula: '顶层 max(x)−min(x)', expect: p.top, actual: Math.max(...topXs) - Math.min(...topXs), pass: Math.abs(Math.max(...topXs) - Math.min(...topXs) - p.top) < 1e-6 },
    { name: '挂点跨度', formula: '2×(顶半宽+悬挑)', expect: 2 * (halfTop + p.arm), actual: rTip.x - lTip.x, pass: Math.abs(rTip.x - lTip.x - 2 * (halfTop + p.arm)) < 1e-6 },
    { name: '逐杆截面', formula: 'bars.every(section_id)', expect: `全部 ${p.section}`, actual: bars.every((b) => b.section_id === p.section) ? `全部 ${p.section}` : '存在缺失', pass: bars.every((b) => b.section_id === p.section) },
  ];

  // 交给求解内核的同一张网：节点、杆件、逐杆截面、支座、挂点全部显式给出
  const solver = {
    preset: 'generic',
    nodes: nodes.map((n) => ({ id: String(n.id), x: n.x, y: n.y, z: n.z })),
    bars: bars.map((b) => ({ id: String(b.id), n1: String(b.a), n2: String(b.b), group: b.group, section: b.section_id })),
    fixed_nodes: feet.map(String),
    load_nodes: [{ id: String(rTip.id) }, { id: String(lTip.id) }], // 顺序=右、左，与内核 kg_right/kg_left 对齐
    design_variables: { screw_count: p.screw, section_id: p.section },
    section_id: p.section,
    meta: {
      mesh_kind: 'generated',
      nodes: nodes.length,
      bars: bars.length,
      levels: L,
      load_nodes: { right: String(rTip.id), left: String(lTip.id) },
      sections: Array.from(new Set(bars.map((b) => b.section_id))),
      note: '设计台生成器输出；求解内核直接使用本表，不再走 18 节点模板',
    },
  };

  return {
    version: 'gen-v1.2',
    params: { ...p, levels: L, layer_height_mm: H / L },
    adjusted: notes,
    rules: RULES,
    hardcoded: HARDCODED,
    steps,
    model: { nodes, bars, feet },
    solver,
    counts: { nodes: nodes.length, bars: bars.length, levels: L, feet: feet.length },
    checks,
    note: '规则取自设计台现行 genTower()；v1.2 把逐杆截面、支座、挂点显式输出给求解内核，画布与求解共用同一张网。',
  };
}

module.exports = { planTower, RULES, HARDCODED };
