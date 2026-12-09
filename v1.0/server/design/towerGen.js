/* towerGen.js — 把设计台左侧“生成三维格构塔”的黑箱摊开。
 *
 * 规则直接来自 site-v2/design.html 的 genTower()（L986-L1031）：
 *   分层 L×bay、四角点、逐层收分、每层横杆、每分区 X 双斜、横担在倒数第二层、仅底层固定。
 * 在此之上补了塔高/底宽/收分三个参数（旧代码固定 600/200/50），并输出逐步节点/杆件。
 *
 * 拓扑版本（同一套生成规则，逐级补构造）：
 *   v1  原画布：44 节点 / 155 杆。横担只有“根杆 + 中点—端部”单根悬臂。
 *   v2  +横担锥杆 4 根（端部→同层同侧两角，水平面内三角化）+ 拉杆 4 根（端部→下方第二层同侧两角）。
 *       锥杆承水平力与扭转、把横担端部在平面内锁成三角形；拉杆有竖向分量，把挂点竖向荷载
 *       以轴拉方式直接吊到塔身，横担不再靠单根悬臂受弯。
 *   v3  +每层 1 根水平斜杆（偶数层 0–2、奇数层 1–3），把闭合横隔变成三角形隔板，提高抗扭与抗侧。
 * 该模块只负责“几何生成”，不参与 v1-frozen 的求解结论。
 */
'use strict';

const TOPOLOGIES = {
  v1: { id: 'v1', label: 'v1 原画布（无横担支撑）', cone: false, tie: false, ringBrace: false },
  v2: { id: 'v2', label: 'v2 横担补锥杆 + 拉杆', cone: true, tie: true, ringBrace: false },
  v3: { id: 'v3', label: 'v3 横担支撑 + 逐层横隔斜杆', cone: true, tie: true, ringBrace: true },
};

/* 赛题材料包络：original.docx 表1「竹材规格及用量上限」。
 * 原文：参赛队使用的材料仅限于组委会提供的材料。
 * 竹杆 930×2×2.0 / 930×3×3.0 / 930×6×1.0 各 10 根；竹皮 1250×430×0.20 / 0.35 各 1 张；502 胶 4 瓶。
 * 箱形/圆管不在表内——只能作为建模假定，不能当可行方案。 */
const SECTION_LIMITS = {
  '2x2': { label: '竹杆 930×2×2.0', stock_mm: 930, count: 10, A_mm2: 4, kind: 'rod' },
  '3x3': { label: '竹杆 930×3×3.0', stock_mm: 930, count: 10, A_mm2: 9, kind: 'rod' },
  '6x1': { label: '竹杆 930×6×1.0', stock_mm: 930, count: 10, A_mm2: 6, kind: 'rod' },
  bark_single: { label: '竹皮 1250×430×0.20', stock_mm: 1250, count: 1, A_mm2: 4, kind: 'sheet', sheet_area_mm2: 1250 * 430, strip_width_mm: 20 },
  bark_double: { label: '竹皮 1250×430×0.35', stock_mm: 1250, count: 1, A_mm2: 7, kind: 'sheet', sheet_area_mm2: 1250 * 430, strip_width_mm: 20 },
};
const NOT_PROVIDED = ['box_5x5x0.4', 'box_6x6x0.5', 'box_10x10x1', 'tube_10x1'];
const DENSITY_G_MM3 = 0.0008; // 0.8 g/cm³

/* 把若干段短料排进定尺原材：first-fit decreasing，得到实际要开几根（含锯口/端头损耗）。 */
function packRoots(lengths, stock, kerf = 2) {
  const items = lengths.map((x) => x + kerf).sort((a, b) => b - a);
  const bins = [];
  for (const it of items) {
    let placed = false;
    for (let i = 0; i < bins.length; i++) if (bins[i] + it <= stock) { bins[i] += it; placed = true; break; }
    if (!placed) bins.push(it);
  }
  return { roots: bins.length, capacity_mm: bins.length * stock, used_mm: bins.reduce((a, b) => a + b, 0), kerf };
}

function sectionOf(b) { return String(b.section_id || b.section || '2x2'); }

/* 按赛题表1逐项核对：单件能否由 930 原材切出、每类根数/张数是否超、质量多少。 */
function materialCheck(bars, nodes, sectionMap) {
  const by = {};
  const nmap = {};
  const list = Array.isArray(nodes) ? nodes : Object.entries(nodes || {}).map(([id, n]) => ({ id, ...n }));
  list.forEach((n) => { nmap[String(n.id)] = n; });
  for (const b of bars) {
    const a = nmap[String(b.a != null ? b.a : b.n1)], c = nmap[String(b.b != null ? b.b : b.n2)];
    if (!a || !c) continue;
    const L = Math.hypot(c.x - a.x, c.y - a.y, c.z - a.z);
    const sid = sectionOf(b);
    (by[sid] = by[sid] || []).push({ id: b.id, group: b.group, L });
  }
  const rows = [];
  let mass = 0;
  const notProvided = [];
  for (const sid of Object.keys(by)) {
    const list = by[sid];
    const lim = SECTION_LIMITS[sid];
    const totalL = list.reduce((s, x) => s + x.L, 0);
    const maxL = Math.max(...list.map((x) => x.L));
    if (!lim) {
      notProvided.push(sid);
      rows.push({
        section: sid, label: '赛题未发放（仅建模假定）', allowed: false,
        count: list.length, total_length_mm: +totalL.toFixed(2), max_piece_mm: +maxL.toFixed(2),
        limit_mm: null, roots_needed: null, roots_limit: null, mass_g: null,
        over_piece: null, over_total: null, over_roots: null, pass: false,
        note: 'original.docx 表1 只列 2×2 / 3×3 / 6×1 竹杆与 0.20/0.35 竹皮；该截面不在允许材料内。',
      });
      continue;
    }
    const pack = lim.kind === 'rod'
      ? packRoots(list.map((x) => x.L), lim.stock_mm)
      : { roots: totalL <= (lim.sheet_area_mm2 / lim.strip_width_mm) ? 1 : Math.ceil(totalL / (lim.sheet_area_mm2 / lim.strip_width_mm)), capacity_mm: lim.sheet_area_mm2 / lim.strip_width_mm, used_mm: totalL };
    const limitMm = lim.kind === 'rod' ? lim.stock_mm * lim.count : (lim.sheet_area_mm2 / lim.strip_width_mm) * lim.count;
    const overPiece = maxL > lim.stock_mm;
    const overTotal = totalL > limitMm;
    const overRoots = pack.roots > lim.count;
    const m = totalL * lim.A_mm2 * DENSITY_G_MM3;
    mass += m;
    rows.push({
      section: sid, label: lim.label, allowed: true,
      count: list.length, total_length_mm: +totalL.toFixed(2), max_piece_mm: +maxL.toFixed(2),
      limit_mm: +limitMm.toFixed(2), roots_needed: pack.roots, roots_limit: lim.count,
      capacity_mm: +pack.capacity_mm.toFixed(2), waste_mm: +(pack.capacity_mm - totalL).toFixed(2),
      mass_g: +m.toFixed(2), over_piece: overPiece, over_total: overTotal, over_roots: overRoots,
      pass: !(overPiece || overTotal || overRoots),
      note: lim.kind === 'rod'
        ? `${lim.count} 根 × ${lim.stock_mm} mm = ${limitMm} mm；实际排料 ${pack.roots} 根（锯口按 ${pack.kerf} mm/刀计）。`
        : `${lim.count} 张，按 20mm 宽折算可切 ${(limitMm / 1000).toFixed(1)} m；本方案用 ${(totalL / 1000).toFixed(2)} m。`,
    });
  }
  const usedSections = Object.keys(by);
  const overSections = rows.filter((r) => !r.pass).map((r) => r.section);
  return {
    source: 'original.docx 表1 竹材规格及用量上限',
    note: '用量上限是"每类材料的根数/张数"，不是总质量上限；质量按密度 0.8 g/cm³ 折算，螺丝另计 1 g/颗。',
    rows, used_sections: usedSections, not_provided: notProvided,
    over_sections: overSections,
    total_mass_g: +mass.toFixed(2),
    screw_count: sectionMap && sectionMap.screw_count != null ? sectionMap.screw_count : null,
    pass: notProvided.length === 0 && overSections.length === 0,
  };
}

const RULES = [
  { id: 'R1', title: '分层与标高', code: 'design.html L993-L995', text: '总层数 = 塔层数 L × 每面分格 bay；第 i 层标高 z_i = H·i/(L·bay)，共 L·bay+1 个标高。' },
  { id: 'R2', title: '收分与四角点', code: 'design.html L993-L997', text: '第 i 层半宽 b_i = 底半宽 + (顶半宽−底半宽)·i/层数；每层 4 个角点 (−b,−b)、(b,−b)、(b,b)、(−b,b)。' },
  { id: 'R3', title: '节点编号', code: 'design.html L996', text: '按“层序 → 角点顺时针”顺序编号：底层 4 个为 1–4，每上升一层追加 4 个；横担 4 个节点最后追加。' },
  { id: 'R4', title: '主材（柱）', code: 'design.html L1007-L1008', text: '相邻两层同角点相连，每个分区 4 根主材。' },
  { id: 'R5', title: '斜材（X 撑）', code: 'design.html L1009-L1011', text: '每个分区、每个面同时连两根对角（X 形），即每分区 8 根斜材；旧代码没有单斜/跨层选项。' },
  { id: 'R6', title: '横隔（环）', code: 'design.html L1002-L1004', text: '每个标高层沿 4 个角点闭合一圈，共 4 根横杆。' },
  { id: 'R7', title: '横担与挂点', code: 'design.html L1015-L1028', text: '横担固定在倒数第二层（z_{层数−1}）：左右各一个中点与一个端部挂点，端部 x=±(顶半宽+悬挑)，共 4 个节点、7 根杆。' },
  { id: 'R8', title: '支座', code: 'design.html L997', text: '仅底层 4 个角点设为固定支座；其余节点自由。' },
  { id: 'R9', title: '截面分配与求解接口', code: 'towerGen v1.3 / solver', text: '每根杆显式写 section_id（默认 2x2 竹条）；输出 preset=generic 的节点表、杆件表、fixed_nodes、load_nodes（右挂点、左挂点顺序），求解内核直接吃这张表。' },
  { id: 'R10', title: '横担锥杆（v2 起）', code: 'towerGen v1.3 arm_cone', text: '每个端部连到同层同侧的两个塔身角点（左端→N_ar0/N_ar3，右端→N_ar1/N_ar2），与两根根杆组成平面三角形。锥杆是水平杆，只承水平力与扭矩，不承担竖向荷载，作用是锁住横担平面内的转动。' },
  { id: 'R11', title: '横担拉杆（v2 起）', code: 'towerGen v1.3 arm_tie', text: '每个端部斜拉到上方顶层同侧的两个角点。挂点下压时端部下沉、拉杆变长，杆内为轴拉；横担根杆由“悬臂受弯”变成“吊点受拉”，这是 C-2/C-5 能收敛的关键。若把拉杆改连到下方，杆就变成受压斜撑，细长压杆会先屈曲——这正是按受力重新设计、不照抄模板的理由。' },
  { id: 'R12', title: '横隔斜杆（v3 起）', code: 'towerGen v1.3 ring_brace', text: '每个标高层追加 1 根水平斜杆：偶数层连角点 0–2，奇数层连 1–3。闭合横隔由四边形变成两个三角形，隔板自身可传剪力，提高整体抗扭与抗侧。' },
  { id: 'R13', title: '材料用量上限（赛题表1）', code: 'original.docx 表1', text: '竹杆 930×2×2.0 / 930×3×3.0 / 930×6×1.0 各 10 根；竹皮 1250×430×0.20 / 0.35 各 1 张；502 胶 4 瓶；自攻螺钉 ≤8 颗。原文：参赛队使用的材料仅限于组委会提供的材料——箱形/圆管不在表内，不能当可行方案。' },
];

const HARDCODED = [
  { item: '塔高 600 / 底半宽 100 / 顶半宽 25', where: 'design.html L990', impact: '旧版三个参数写死；服务端生成器已改为可输入，默认仍为这组值。设计台画布仍固定 600/200/50。' },
  { item: '横担固定在倒数第二层', where: 'design.html L1015（rows[rows.length-2]）', impact: '不能放到任意层；层数变化时横担跟着移动，但始终是倒数第二层。' },
  { item: '横担中点外移 8 mm', where: 'design.html L1023-L1024', impact: '中点固定偏出 8 mm，不随塔宽或悬挑比例变化。' },
  { item: '拉杆落点固定在“顶层同侧两角”', where: 'towerGen v1.3（rows[rows.length-1]）', impact: '只给每侧两根对称拉杆；拉杆倾角不随参数自动优化，也不会自动改连下方（连下方就变成受压斜撑）。' },
  { item: '横隔斜杆方向按层奇偶固定', where: 'towerGen v1.3（i%2 ? 1–3 : 0–2）', impact: '每层只有 1 根、方向按奇偶交替；没有按受力方向自动选择，也没有双层交叉。' },
  { item: '每面每个分区固定 X 双斜', where: 'design.html L1009-L1011', impact: '没有单斜、交叉斜、跨层斜的选择；斜材数量恒为 8×分区数。' },
  { item: '每层固定 4 个角点', where: 'design.html L995', impact: '只有正方形四角截面，没有三角/六边形/矩形长短边。' },
  { item: '仅底层 4 点固定', where: 'design.html L997', impact: '不能设置滑动支座、多高固定或部分约束。' },
  { item: '画布本地 genTower 不写截面', where: 'design.html addEdge L970-L973', impact: '本地画布只存节点对；服务端生成器逐杆写 section_id，但仍是“一个 section 参数全塔统一”，没有按主材/斜材/横担分档。' },
  { item: '横担 v1 只有 7 根杆', where: 'design.html L1026-L1028', impact: '每侧只有 2 根根杆 + 1 根挑杆，加 1 根中点横杆；无锥杆/拉杆时端部是单根悬臂。v2 起补 8 根。' },
  { item: '滑块范围 3–18 层 / 1–3 分格 / 40–180 悬挑', where: 'design.html L441-L443', impact: '超出范围不能在界面生成。' },
  { item: '无节点去重与碰撞检查', where: 'genTower 全段', impact: '悬挑过大或分格过密时，横担可能穿过塔身，生成器不会拦截。' },
];

/* 默认值不写死：一律取标准引用文件 reference/geometry_rules.json（由原文约束反推生成）。
 * 文件缺失时用同一套公式从 schema 包络现算，仍然不出现手填常数。 */
const REF_DEFAULTS = (function () {
  try {
    const g = require('../data/reference/geometry_rules.json');
    const e = g.envelope || {};
    return {
      layers: g.derived.layers, bay: g.derived.bay, arm: g.derived.arm_overhang_mm,
      height: e.tower_height_mm, base: (e.base_mm || [])[0], top: (e.top_mm || [])[0],
      section: '2x2', screw: e.screw_max,
      source: 'reference/geometry_rules.json',
    };
  } catch (err) {
    const { FIXED_ENVELOPE: E } = require('../core/schema.js');
    const n = Math.round(E.tower_height_mm / (E.tower_height_mm - E.arm_bottom_mm));
    return {
      layers: n, bay: n <= 18 ? 1 : 2, arm: (E.arm_total_mm - E.top_mm[0]) / 2,
      height: E.tower_height_mm, base: E.base_mm[0], top: E.top_mm[0],
      section: '2x2', screw: E.screw_max,
      source: 'schema 公式现算（reference 缺失）',
    };
  }
})();

function clampParams(q) {
  const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
  const p = {
    layers: Math.round(num(q.layers, REF_DEFAULTS.layers)),
    bay: Math.round(num(q.bay, REF_DEFAULTS.bay)),
    arm: num(q.arm, REF_DEFAULTS.arm),
    height: num(q.height, REF_DEFAULTS.height),
    base: num(q.base, REF_DEFAULTS.base),
    top: num(q.top, REF_DEFAULTS.top),
    section: String(q.section || REF_DEFAULTS.section),
    screw: Math.round(num(q.screw, REF_DEFAULTS.screw)),
    topology: String(q.topology || 'v3').toLowerCase(),
  };
  const notes = [];
  const SEC_RE = /^(2x2|3x3|6x1|bark_single|bark_double|box_5x5x0\.4|box_6x6x0\.5|box_10x10x1|tube_10x1)$/;
  if (!SEC_RE.test(p.section)) {
    notes.push(`section=${p.section} 不在已登记截面，回落 2x2`);
    p.section = '2x2';
  }
  // 逐杆截面覆盖：{ "166":"3x3", ... }，用于按材料预算做混合截面方案
  p.section_map = {};
  if (q.section_map) {
    try {
      const raw = typeof q.section_map === 'string' ? JSON.parse(q.section_map) : q.section_map;
      for (const [id, sid] of Object.entries(raw || {})) {
        if (SEC_RE.test(String(sid))) p.section_map[String(id)] = String(sid);
        else notes.push(`section_map[${id}]=${sid} 非法，已忽略`);
      }
    } catch (e) {
      notes.push('section_map 解析失败，已忽略');
    }
  }
  if (!TOPOLOGIES[p.topology]) {
    notes.push(`topology=${p.topology} 未登记，回落 v3`);
    p.topology = 'v3';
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

/* 塔身逐层回检：主材连续性、X 斜材密度、横隔完整度。只统计已生成的杆，不猜。 */
function reviewBody(rows, bars, L, topo) {
  const byGroup = (g) => bars.filter((b) => b.group === g);
  const columns = byGroup('column');
  const braces = byGroup('brace').length + byGroup('brace_x').length;
  const rings = byGroup('ring');
  const ringBraces = byGroup('ring_brace');
  const item = [];
  item.push({
    item: '主材连续性', expect: `4 根/分区 × ${L} = ${4 * L}`,
    actual: `${columns.length} 根`, pass: columns.length === 4 * L,
    note: '每个角点在每个分区都有 1 根主材，四角通高不断。',
  });
  item.push({
    item: 'X 斜材密度', expect: `8 根/分区 × ${L} = ${8 * L}`,
    actual: `${braces} 根（每分区 ${(braces / Math.max(1, L)).toFixed(1)} 根）`,
    pass: braces === 8 * L,
    note: '每面每分区正反两根斜材（双斜满布），四面合计 8 根/分区。',
  });
  item.push({
    item: '横隔完整度', expect: `4 根/标高 × ${L + 1} = ${4 * (L + 1)}`,
    actual: `${rings.length} 根`, pass: rings.length === 4 * (L + 1),
    note: '每个标高层四角闭合一圈。',
  });
  item.push({
    item: '横隔斜杆（v3）', expect: topo.ringBrace ? `${L + 1} 根（每层 1 根）` : '0（v1/v2 未补）',
    actual: `${ringBraces.length} 根`,
    pass: topo.ringBrace ? ringBraces.length === L + 1 : ringBraces.length === 0,
    note: topo.ringBrace
      ? '奇数层连 1–3、偶数层连 0–2；闭合横隔变成三角隔板，可传剪力。'
      : 'v1/v2 的横隔只是四边形，自身不能传剪力，抗扭全部依赖塔身 X 斜材。',
  });
  item.push({
    item: '横担支撑', expect: topo.cone ? '4 锥杆 + 4 拉杆' : '0（v1 原画布）',
    actual: `${byGroup('arm_cone').length} 锥杆 + ${byGroup('arm_tie').length} 拉杆`,
    pass: topo.cone
      ? byGroup('arm_cone').length === 4 && byGroup('arm_tie').length === 4
      : byGroup('arm_cone').length === 0 && byGroup('arm_tie').length === 0,
    note: '锥杆锁平面内转动（承水平力/扭矩），拉杆吊住挂点竖向荷载（承轴拉）。',
  });
  return item;
}

function planTower(query) {
  const { p, notes } = clampParams(query || {});
  const topo = TOPOLOGIES[p.topology];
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
  const bar = (a, b, group) => {
    const id = ++seqE;
    return { id, a, b, group, section_id: p.section_map[String(id)] || p.section };
  };
  const ringBrace = (row, i) => (i % 2 === 0 ? bar(row[0].id, row[2].id, 'ring_brace') : bar(row[1].id, row[3].id, 'ring_brace'));

  /* 第 0 层：4 节点 + 4 根闭合横杆 +（v3）1 根隔板斜杆 */
  const rows = [];
  const row0 = addLevel(0);
  rows.push(row0);
  nodes.push(...row0);
  const ring0 = [];
  for (let k = 0; k < 4; k++) ring0.push(bar(row0[k].id, row0[(k + 1) % 4].id, 'ring'));
  const brace0 = topo.ringBrace ? [ringBrace(row0, 0)] : [];
  bars.push(...ring0, ...brace0);
  steps.push({
    i: 0, rule_ids: topo.ringBrace ? ['R2', 'R3', 'R6', 'R12'] : ['R2', 'R3', 'R6'],
    title: `第 1 个标高 z=0（底宽 ${p.base} mm）`,
    detail: `半宽 b0 = ${halfBase} mm；四角点 (−${halfBase},−${halfBase}) 到 (${halfBase},${halfBase})；闭合横杆 4 根${topo.ringBrace ? ' + 水平斜杆 1 根（0–2）' : ''}。`,
    new_nodes: row0, new_bars: [...ring0, ...brace0],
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
    if (topo.ringBrace) newBars.push(ringBrace(cur, i));                                    // R12
    rows.push(cur);
    nodes.push(...cur);
    bars.push(...newBars);
    steps.push({
      i: steps.length, rule_ids: topo.ringBrace ? ['R1', 'R2', 'R4', 'R5', 'R6', 'R12'] : ['R1', 'R2', 'R4', 'R5', 'R6'],
      title: `第 ${i + 1} 个标高 z=${zAt(i).toFixed(2)} mm（半宽 ${halfAt(i).toFixed(2)} mm）`,
      detail: `新增 4 节点；12 根“下层→本层”杆（每个角点：1 主材 + 1 正斜 + 1 反斜）；本层闭合横杆 4 根${topo.ringBrace ? ` + 水平斜杆 1 根（${i % 2 ? '1–3' : '0–2'}）` : ''}。`,
      new_nodes: cur, new_bars: newBars,
    });
  }

  /* 横担：倒数第二层，双侧，4 节点。基础 7 杆（旧代码），v2 起补锥杆/拉杆。
   * 编号顺序 tip→tip→mid→mid，与 design.html 完全同序。 */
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
    bar(lMid.id, rMid.id, 'arm_cross'),
  ];
  nodes.push(...armNodes);
  bars.push(...armBars);
  steps.push({
    i: steps.length, rule_ids: ['R7'], title: `横担根杆（倒数第二层 z=${zc.toFixed(2)} mm）`,
    detail: `左右各 1 个中点（外移 8 mm）与 1 个端部挂点（x=±${(halfTop + p.arm).toFixed(2)}）；4 节点 7 杆（含中点横杆）。此时端部仍是单根悬臂。`,
    new_nodes: armNodes, new_bars: armBars,
  });

  const supportBars = [];
  if (topo.cone) {
    supportBars.push(
      bar(lTip.id, ar[0].id, 'arm_cone'), bar(lTip.id, ar[3].id, 'arm_cone'),
      bar(rTip.id, ar[1].id, 'arm_cone'), bar(rTip.id, ar[2].id, 'arm_cone'),
    );
  }
  if (topo.tie) {
    const up = rows[rows.length - 1];
    supportBars.push(
      bar(lTip.id, up[0].id, 'arm_tie'), bar(lTip.id, up[3].id, 'arm_tie'),
      bar(rTip.id, up[1].id, 'arm_tie'), bar(rTip.id, up[2].id, 'arm_tie'),
    );
  }
  if (supportBars.length) {
    bars.push(...supportBars);
    const upLabel = `z=${rows[rows.length - 1][0].z.toFixed(2)} mm`;
    steps.push({
      i: steps.length, rule_ids: ['R10', 'R11'],
      title: `横担补支撑：锥杆 4 + 拉杆 4`,
      detail: `锥杆（水平，端部→同层同侧两角）锁住横担平面内转动，承水平力与扭矩；拉杆（斜向，端部→上方顶层 ${upLabel} 同侧两角）在挂点下压时受拉，把竖向荷载以轴拉直接吊到塔身，横担根杆从悬臂受弯改成两点吊挂。`,
      new_nodes: [], new_bars: supportBars,
    });
  }

  const feet = nodes.filter((n) => n.fixed).map((n) => n.id);
  const expectNodes = 4 * (L + 1) + 4;
  const expectBars = 16 * L + 11 + (topo.cone ? 4 : 0) + (topo.tie ? 4 : 0) + (topo.ringBrace ? L + 1 : 0);
  const zs = nodes.map((n) => n.z);
  const bottomXs = nodes.filter((n) => Math.abs(n.z) < 1e-9).map((n) => n.x);
  const topXs = nodes.filter((n) => Math.abs(n.z - H) < 1e-9).map((n) => n.x);
  const secSet = Array.from(new Set(bars.map((b) => b.section_id)));
  const checks = [
    { name: '节点数', formula: '4×(层数+1)+4', expect: expectNodes, actual: nodes.length, pass: expectNodes === nodes.length },
    { name: '杆件数', formula: `16×层数+11${topo.cone ? '+4' : ''}${topo.tie ? '+4' : ''}${topo.ringBrace ? '+(层数+1)' : ''}`, expect: expectBars, actual: bars.length, pass: expectBars === bars.length },
    { name: '塔高', formula: 'max(z)−min(z)', expect: H, actual: Math.max(...zs) - Math.min(...zs), pass: Math.abs(Math.max(...zs) - Math.min(...zs) - H) < 1e-6 },
    { name: '底宽', formula: '底层 max(x)−min(x)', expect: p.base, actual: Math.max(...bottomXs) - Math.min(...bottomXs), pass: Math.abs(Math.max(...bottomXs) - Math.min(...bottomXs) - p.base) < 1e-6 },
    { name: '顶宽', formula: '顶层 max(x)−min(x)', expect: p.top, actual: Math.max(...topXs) - Math.min(...topXs), pass: Math.abs(Math.max(...topXs) - Math.min(...topXs) - p.top) < 1e-6 },
    { name: '挂点跨度', formula: '2×(顶半宽+悬挑)', expect: 2 * (halfTop + p.arm), actual: rTip.x - lTip.x, pass: Math.abs(rTip.x - lTip.x - 2 * (halfTop + p.arm)) < 1e-6 },
    { name: '逐杆截面', formula: 'bars.every(section_id 已登记)', expect: '每杆都有截面', actual: secSet.join(' / '), pass: bars.every((b) => !!SECTION_LIMITS[b.section_id] || NOT_PROVIDED.includes(b.section_id)) },
  ];

  // 交给求解内核的同一张网：节点、杆件、逐杆截面、支座、挂点全部显式给出
  const solver = {
    preset: 'generic',
    topology: p.topology,
    nodes: nodes.map((n) => ({ id: String(n.id), x: n.x, y: n.y, z: n.z })),
    bars: bars.map((b) => ({ id: String(b.id), n1: String(b.a), n2: String(b.b), group: b.group, section: b.section_id })),
    fixed_nodes: feet.map(String),
    load_nodes: [{ id: String(rTip.id) }, { id: String(lTip.id) }], // 顺序=右、左，与内核 kg_right/kg_left 对齐
    design_variables: { screw_count: p.screw, section_id: p.section },
    section_id: p.section,
    section_map: p.section_map,
    meta: {
      mesh_kind: 'generated',
      topology: p.topology,
      nodes: nodes.length,
      bars: bars.length,
      levels: L,
      load_nodes: { right: String(rTip.id), left: String(lTip.id) },
      sections: secSet,
      note: '设计台生成器输出；求解内核直接使用本表，不再走 18 节点模板',
    },
  };

  return {
    version: 'gen-v1.4',
    topology: topo,
    params: { ...p, levels: L, layer_height_mm: H / L },
    adjusted: notes,
    rules: RULES,
    hardcoded: HARDCODED,
    steps,
    model: { nodes, bars, feet },
    solver,
    counts: { nodes: nodes.length, bars: bars.length, levels: L, feet: feet.length },
    checks,
    body_review: reviewBody(rows, bars, L, topo),
    material: materialCheck(bars, nodes, { screw_count: p.screw }),
    note: '规则取自设计台现行 genTower()；v1.4 增加 topology（v1/v2/v3）、逐杆截面 section_map 与赛题表1材料用量核对。',
  };
}

module.exports = { planTower, RULES, HARDCODED, TOPOLOGIES, SECTION_LIMITS, NOT_PROVIDED, materialCheck, packRoots };
