/* =====================================================================
 * shared/gltf-export.js — 输电塔模型 ↔ glTF/GLB（纯 JS · 双环境单一真源）
 * ---------------------------------------------------------------------
 * 零依赖（无任何 import/require 内置模块）、零 IO。同一份文件：
 *   · Node 侧：require('../shared/gltf-export.js')（server/design/gltf-export.js 薄壳）
 *   · 云端侧：supabase/functions/tower-commit/ 本地 import（deploy 打包整个目录）
 *
 * 几何约定：
 *   · 单位：glTF 缓冲区按米（mm/1000）；extras 里全部保留原始 mm 数值 → 无损往返。
 *   · 杆 = 单位圆柱实例（glTF node transform：平移+旋转+缩放），节点 = 单位球实例。
 *   · 顶点数据极省：整模型只有「单位圆柱 + 单位球」两份几何，
 *     N+M 个 glTF node 各自带 transform 复用同一批 bufferView。
 *   · 着色：PBR 三档色带（蓝 R<0.6 / 绿 0.6≤R≤1.0 / 红 R>1.0，按杆应力比），
 *     无复算结果时全部默认蓝色带。双面渲染，绕序无影响。
 *
 * 无损往返契约（tools/gltf-roundtrip.js 验收）：
 *   exportTowerGlb(schema, meta) → Uint8Array(GLB)
 *   importTowerGlb(bytes) → { ok, schema, meta, stat }
 *   importTowerGlb(exportTowerGlb(s)).schema 与 normalizeSchema(s) 深度相等
 *   （extras.schema 为无损真源；杆/节点 mesh 级 extras 供 Babylon picking）。
 * ===================================================================== */
'use strict';

const GLB_MAGIC = 0x46546C67;      /* 'glTF' */
const CHUNK_JSON = 0x46546E4F;     /* 'JSON' */
const CHUNK_BIN = 0x004E4942;      /* 'BIN\0' */
const API_VERSION = '1';

/* PBR 三档色带 + 节点灰 */
const BAND_COLORS = [
  [0.30, 0.58, 0.95, 1.0],   /* 0 蓝：R<0.6 余量充足 */
  [0.32, 0.78, 0.42, 1.0],   /* 1 绿：0.6≤R≤1.0 临界 */
  [0.92, 0.28, 0.22, 1.0],   /* 2 红：R>1.0 超限 */
];
const NODE_COLOR = [0.82, 0.85, 0.90, 1.0];

/* ---------- 单位几何（圆柱：半径1 高1 沿+Z · 8 段；球：半径1 · 6×8 段） ---------- */
function unitCylinder(seg) {
  seg = seg || 8;
  const pos = [], nor = [], idx = [];
  for (let i = 0; i <= seg; i++) {
    const a = (i / seg) * Math.PI * 2;
    const cx = Math.cos(a), cy = Math.sin(a);
    pos.push(cx, cy, -0.5, cx, cy, 0.5);
    nor.push(cx, cy, 0, cx, cy, 0);
  }
  for (let i = 0; i < seg; i++) {
    const a0 = i * 2, a1 = a0 + 1, b0 = a0 + 2, b1 = a0 + 3;
    idx.push(a0, b0, a1, a1, b0, b1);
  }
  for (const zSign of [0.5, -0.5]) {           /* 顶/底盖（扇形） */
    const cIdx = pos.length / 3;
    pos.push(0, 0, zSign); nor.push(0, 0, zSign);
    for (let i = 0; i < seg; i++) {
      pos.push(Math.cos((i / seg) * Math.PI * 2), Math.sin((i / seg) * Math.PI * 2), zSign);
      nor.push(0, 0, zSign);
      idx.push(cIdx, cIdx + 1 + i, cIdx + ((i - 1 + seg) % seg) + 1);
    }
  }
  return { pos, nor, idx };
}
function unitSphere(lat, lon) {
  lat = lat || 6; lon = lon || 8;
  const pos = [], nor = [], idx = [];
  for (let i = 0; i <= lat; i++) {
    const phi = (i / lat) * Math.PI;
    for (let j = 0; j <= lon; j++) {
      const th = (j / lon) * Math.PI * 2;
      const x = Math.sin(phi) * Math.cos(th), y = Math.sin(phi) * Math.sin(th), z = Math.cos(phi);
      pos.push(x, y, z); nor.push(x, y, z);
    }
  }
  const row = lon + 1;
  for (let i = 0; i < lat; i++) {
    for (let j = 0; j < lon; j++) {
      const a = i * row + j, b = a + row;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  return { pos, nor, idx };
}

/* ---------- GLB 容器（little-endian · JSON 尾补 0x20 · BIN 尾补 0x00） ---------- */
function writeGlb(jsonStr, bin) {
  const enc = new TextEncoder();
  const jsonBytes = enc.encode(jsonStr);
  const jsonPad = (4 - (jsonBytes.length % 4)) % 4;
  const binPad = (4 - (bin.length % 4)) % 4;
  const total = 12 + 8 + jsonBytes.length + jsonPad + 8 + bin.length + binPad;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  let o = 0;
  dv.setUint32(o, GLB_MAGIC, true); o += 4;
  dv.setUint32(o, 2, true); o += 4;
  dv.setUint32(o, total, true); o += 4;
  dv.setUint32(o, jsonBytes.length + jsonPad, true); o += 4;
  dv.setUint32(o, CHUNK_JSON, true); o += 4;
  out.set(jsonBytes, o); o += jsonBytes.length;
  for (let i = 0; i < jsonPad; i++) out[o + i] = 0x20; o += jsonPad;
  dv.setUint32(o, bin.length + binPad, true); o += 4;
  dv.setUint32(o, CHUNK_BIN, true); o += 4;
  out.set(bin, o); o += bin.length;
  for (let i = 0; i < binPad; i++) out[o + i] = 0x00;
  return out;
}
function readGlb(bytes) {
  const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (u.length < 20) return { ok: false, error: 'GLB 过短（<' + 20 + ' 字节）' };
  const dv = new DataView(u.buffer, u.byteOffset, u.byteLength);
  if (dv.getUint32(0, true) !== GLB_MAGIC) return { ok: false, error: '魔数非 glTF' };
  const version = dv.getUint32(4, true);
  if (version !== 2) return { ok: false, error: 'glTF 版本 ' + version + '（需 2）' };
  const total = dv.getUint32(8, true);
  if (total > u.length) return { ok: false, error: 'GLB 总长不符' };
  let off = 12;
  const jsonLen = dv.getUint32(off, true); off += 4;
  if (dv.getUint32(off, true) !== CHUNK_JSON) return { ok: false, error: '首块非 JSON' };
  off += 4;
  if (off + jsonLen > u.length) return { ok: false, error: 'JSON 块越界' };
  let json;
  try {
    /* JSON 尾部的 0x20 填充是合法空白，直接解析 */
    json = JSON.parse(new TextDecoder().decode(u.subarray(off, off + jsonLen)));
  } catch (e) { return { ok: false, error: 'JSON 块解析失败：' + e.message }; }
  off += jsonLen + ((4 - (jsonLen % 4)) % 4);
  let bin = null;
  if (off + 8 <= u.length) {
    const binLen = dv.getUint32(off, true); off += 4;
    if (dv.getUint32(off, true) !== CHUNK_BIN) return { ok: false, error: '次块非 BIN' };
    off += 4;
    bin = u.subarray(off, off + binLen);
  }
  return { ok: true, json, bin };
}

/* ---------- 几何实例参数 ---------- */
function quatAlignZ(dir) {
  /* +Z → dir 的旋转四元数 [x,y,z,w]。dir 已归一。 */
  const d = dir[0] * 0 + dir[1] * 0 + dir[2];   /* dot((0,0,1), dir) = dir.z */
  if (d > 0.999999) return [0, 0, 0, 1];
  if (d < -0.999999) {
    const ax = Math.abs(dir[0]) > 0.9 ? [0, 1, 0] : [1, 0, 0];   /* 与 z 最不共线的轴 */
    const h = Math.hypot(ax[0], ax[1]);
    const s = Math.sqrt(2 * (1 - d));
    return [ax[0] / h * s, ax[1] / h * s, 0, Math.sqrt(Math.max(0, 1 - s * s))];
  }
  const cx = dir[2], cy = -dir[1], cz = dir[0];   /* cross((0,0,1), dir) */
  const s = Math.sqrt(2 * (1 + d));
  const inv = 1 / s;
  return [cx * inv, cy * inv, cz * inv, s * 0.5];
}

function sectionWidthMm(sectionSpecs, sectionId) {
  const s = sectionSpecs && sectionSpecs[sectionId];
  if (!s) return 3;   /* 未知截面按 3mm 显示（不影响 extras 无损） */
  if (s.family === 'tube' || s.shape === 'tube') return s.b_mm || s.d_mm || 3;
  if (s.w_mm) return s.w_mm;
  const b = s.b_mm || 3, h = s.h_mm != null ? s.h_mm : b;
  return Math.max(b, h);
}

/**
 * 导出 GLB。
 * @param {Object} schema {nodes,bars,fixed_nodes,load_nodes}（mm 坐标）
 * @param {Object} [meta] {version, case_id, material, criteria_config, load_cases, exported_at}
 * @param {Object} [opts] {
 *   bandOf: barId => 0|1|2,     应力比色带（缺省全 0）
 *   sectionSpecs: {section_id:{b_mm,h_mm,t_mm,w_mm,family}},  显示宽度查表
 *   nodeScale: minScaleM       节点球最小半径（米）
 * }
 * @returns {Uint8Array}
 */
function exportTowerGlb(schema, meta, opts) {
  opts = opts || {};
  meta = meta || {};
  const s = schema && typeof schema === 'object' ? schema : {};
  const nodes = Array.isArray(s.nodes) ? s.nodes : [];
  const bars = Array.isArray(s.bars) ? s.bars : [];
  const bandOf = opts.bandOf || (() => 0);

  const cyl = unitCylinder(8);
  const sph = unitSphere(6, 8);

  /* ---- 二进制布局：[float32: cyl.pos | cyl.nor | sph.pos | sph.nor][uint16: cyl.idx | sph.idx] ---- */
  const floats = [];
  const int16 = [];
  function chunkGeom(g) {
    const posOff = floats.length * 4;
    for (let i = 0; i < g.pos.length; i++) floats.push(g.pos[i]);
    for (let i = 0; i < g.nor.length; i++) floats.push(g.nor[i]);
    const idxBase = int16.length;
    for (let i = 0; i < g.idx.length; i++) int16.push(g.idx[i]);
    const nV = g.pos.length / 3;
    const minC = [Infinity, Infinity, Infinity], maxC = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < g.pos.length; i += 3)
      for (let k = 0; k < 3; k++) {
        if (g.pos[i + k] < minC[k]) minC[k] = g.pos[i + k];
        if (g.pos[i + k] > maxC[k]) maxC[k] = g.pos[i + k];
      }
    return { posOff, idxBase, nV, nI: g.idx.length, min: minC, max: maxC };
  }
  const c = chunkGeom(cyl);
  const h = chunkGeom(sph);
  const floatBytes = floats.length * 4;
  const bin = new Uint8Array(floatBytes + int16.length * 2);
  const f32 = new DataView(bin.buffer);
  for (let i = 0; i < floats.length; i++) f32.setFloat32(i * 4, floats[i], true);
  const i16 = new Uint16Array(bin.buffer, floatBytes, int16.length);
  for (let i = 0; i < int16.length; i++) i16[i] = int16[i];
  const idxByteOff = (v) => floatBytes + v.idxBase * 2;

  /* ---- glTF JSON ---- */
  const bufferViews = [
    { buffer: 0, byteOffset: 0, byteLength: c.nV * 12, target: 34962 },                                   /* cyl pos */
    { buffer: 0, byteOffset: c.posOff + c.nV * 12, byteLength: c.nV * 12, target: 34962 },                 /* cyl nor */
    { buffer: 0, byteOffset: idxByteOff(c), byteLength: c.nI * 2, target: 34963 },                        /* cyl idx */
    { buffer: 0, byteOffset: h.posOff, byteLength: h.nV * 12, target: 34962 },                             /* sph pos */
    { buffer: 0, byteOffset: h.posOff + h.nV * 12, byteLength: h.nV * 12, target: 34962 },                 /* sph nor */
    { buffer: 0, byteOffset: idxByteOff(h), byteLength: h.nI * 2, target: 34963 },                         /* sph idx */
  ];
  /* accessors 0..2 = 圆柱 pos/nor/idx；3..5 = 球 pos/nor/idx */
  const accessors = [
    { bufferView: 0, componentType: 5126, count: c.nV, type: 'VEC3', min: c.min, max: c.max },
    { bufferView: 1, componentType: 5126, count: c.nV, type: 'VEC3' },
    { bufferView: 2, componentType: 5123, count: c.nI, type: 'SCALAR' },
    { bufferView: 3, componentType: 5126, count: h.nV, type: 'VEC3', min: h.min, max: h.max },
    { bufferView: 4, componentType: 5126, count: h.nV, type: 'VEC3' },
    { bufferView: 5, componentType: 5123, count: h.nI, type: 'SCALAR' },
  ];
  const pbr = (col) => ({ pbrMetallicRoughness: { baseColorFactor: col, metallicFactor: 0.1, roughnessFactor: 0.7 }, doubleSided: true });
  const materials = [
    { name: 'bar-band-0', ...pbr(BAND_COLORS[0]) },
    { name: 'bar-band-1', ...pbr(BAND_COLORS[1]) },
    { name: 'bar-band-2', ...pbr(BAND_COLORS[2]) },
    { name: 'node', ...pbr(NODE_COLOR) },
  ];

  const nodeById = new Map(nodes.map((n) => [String(n.id), n]));
  const loadSet = new Set((Array.isArray(s.load_nodes) ? s.load_nodes : []).map(l => String(l && (typeof l === 'object' ? l.id : l))));
  const fixedSet = new Set((Array.isArray(s.fixed_nodes) ? s.fixed_nodes : []).map(String));
  nodes.forEach(n => { if (n.fixed) fixedSet.add(String(n.id)); });

  const N = nodes.length, M = bars.length;
  const meshes = [], glNodes = [], childIdx = [];

  /* 节点球：glTF node 0..N-1（mesh 同序） */
  const nodeScaleM = opts.nodeScale != null ? Number(opts.nodeScale) : 0.004;
  nodes.forEach((n, i) => {
    const key = String(n.id);
    let w = Math.max(nodeScaleM, 0.003);
    bars.forEach(b => {
      if (String(b.n1) === key || String(b.n2) === key)
        w = Math.max(w, sectionWidthMm(opts.sectionSpecs, b.section) / 1000 * 1.6);
    });
    meshes.push({
      name: 'node-' + key,
      primitives: [{
        attributes: { POSITION: 3, NORMAL: 4 },
        indices: 5,
        material: 3,
        mode: 4,
        extras: { kind: 'node', idx: i, id: key, fixed: fixedSet.has(key), load: loadSet.has(key) },
      }],
    });
    glNodes.push({
      name: 'node-' + key,
      mesh: i,
      translation: [(Number(n.x) || 0) / 1000, (Number(n.y) || 0) / 1000, (Number(n.z) || 0) / 1000],
      scale: [w, w, w],
      extras: {
        kind: 'node', idx: i, id: key,
        x_mm: Number(n.x), y_mm: Number(n.y), z_mm: Number(n.z),
        fixed: fixedSet.has(key),
      },
    });
    childIdx.push(i);
  });

  /* 杆圆柱：glTF node N..N+M-1 */
  bars.forEach((b, i) => {
    const a = nodeById.get(String(b.n1)), c2 = nodeById.get(String(b.n2));
    const band = Math.min(2, Math.max(0, Number(bandOf(String(b.id))) || 0));
    const meshIdx = N + i;
    const w = Math.max(0.001, sectionWidthMm(opts.sectionSpecs, b.section) / 1000);
    let tr = [0, 0, 1], rot = [0, 0, 0, 1], len = 0.001;
    if (a && c2) {
      const ax = (Number(a.x) || 0) / 1000, ay = (Number(a.y) || 0) / 1000, az = (Number(a.z) || 0) / 1000;
      const bx = (Number(c2.x) || 0) / 1000, by = (Number(c2.y) || 0) / 1000, bz = (Number(c2.z) || 0) / 1000;
      const dx = bx - ax, dy = by - ay, dz = bz - az;
      const L = Math.hypot(dx, dy, dz);
      if (L > 1e-6) {
        len = L;
        tr = [ax, ay, az];
        rot = quatAlignZ([dx / L, dy / L, dz / L]);
      }
    }
    const bx = {
      kind: 'bar', idx: i,
      id: b.id != null ? String(b.id) : null,
      n1: String(b.n1), n2: String(b.n2),
      section_id: b.section,
    };
    if (b.group != null) bx.group = String(b.group);
    meshes.push({
      name: 'bar-' + (b.id != null ? b.id : i),
      primitives: [{
        attributes: { POSITION: 0, NORMAL: 1 },
        indices: 2,
        material: band,
        mode: 4,
        extras: bx,
      }],
    });
    glNodes.push({
      name: 'bar-' + (b.id != null ? b.id : i),
      mesh: meshIdx,
      translation: tr,
      rotation: rot,
      scale: [w, w, len],
      extras: bx,
    });
    childIdx.push(meshIdx);
  });

  /* 根节点（children 指向全部实例，索引在 push 前算好，不受自身追加影响） */
  glNodes.push({ name: 'tower-root', children: childIdx });
  const rootIdx = glNodes.length - 1;

  const gltf = {
    asset: { version: '2.0', generator: 'tower-gltf-export v' + API_VERSION + '（shared/gltf-export.js）' },
    scene: 0,
    scenes: [{ name: 'tower', nodes: [rootIdx] }],
    nodes: glNodes,
    meshes,
    materials,
    accessors,
    bufferViews,
    buffers: [{ byteLength: bin.length }],
    extras: {
      kind: 'tower-model',
      format: 'tower-glb',
      unit: 'mm',
      api_version: API_VERSION,
      exported_at: (typeof meta.exported_at === 'string' && meta.exported_at) || null,
      meta: {
        version: meta.version != null ? meta.version : null,
        case_id: meta.case_id != null ? String(meta.case_id) : null,
      },
      /* 无损真源：完整 schema + 求解上下文（往返 100% 以 extras.schema 为准） */
      schema: {
        nodes: nodes.map(n => ({
          id: String(n.id), x: Number(n.x), y: Number(n.y), z: Number(n.z),
          ...(n.fixed ? { fixed: true } : {}),
        })),
        bars: bars.map(b => ({
          id: String(b.id), n1: String(b.n1), n2: String(b.n2), section: b.section,
          ...(b.group != null ? { group: String(b.group) } : {}),
          ...(b.mu != null && Number.isFinite(Number(b.mu)) ? { mu: Number(b.mu) } : {}),
        })),
        fixed_nodes: Array.from(fixedSet),
        load_nodes: (Array.isArray(s.load_nodes) ? s.load_nodes : [])
          .map(l => (l && typeof l === 'object' ? { id: String(l.id) } : String(l))),
      },
      context: {
        material: meta.material || null,
        criteria_config: meta.criteria_config || null,
        load_cases: meta.load_cases || null,
      },
    },
  };

  return writeGlb(JSON.stringify(gltf), bin);
}

/* ---------- 导入 ---------- */
function importTowerGlb(bytes) {
  const r = readGlb(bytes);
  if (!r.ok) return r;
  const g = r.json || {};
  const ext = g.extras || {};
  if (!ext.schema) return { ok: false, error: '缺少 extras.schema（非 tower-glb 产物），拒绝导入' };
  const schema = ext.schema;
  if (!Array.isArray(schema.nodes) || !Array.isArray(schema.bars))
    return { ok: false, error: 'extras.schema 结构不完整' };
  const ids = new Set(schema.nodes.map(n => String(n.id)));
  for (const b of schema.bars)
    if (!ids.has(String(b.n1)) || !ids.has(String(b.n2)))
      return { ok: false, error: '杆 ' + b.id + ' 端点不在节点表（GLB 损坏）' };
  const meshNodes = (g.nodes || []).filter(n => n.mesh != null);
  return {
    ok: true, schema,
    stat: {
      glb_bytes: bytes.length,
      nodes: schema.nodes.length,
      bars: schema.bars.length,
      meshes: meshNodes.length,
      materials: (g.materials || []).length,
      unit: ext.unit || 'mm',
    },
    meta: {
      version: ext.meta && ext.meta.version != null ? ext.meta.version : null,
      case_id: ext.meta && ext.meta.case_id != null ? ext.meta.case_id : null,
      exported_at: ext.exported_at,
      material: (ext.context && ext.context.material) || null,
      criteria_config: (ext.context && ext.context.criteria_config) || null,
      load_cases: (ext.context && ext.context.load_cases) || null,
    },
  };
}

/* ---------- 应力比 → 色带（复算结果回喂导出/编辑器共用） ---------- */
function bandOfRatio(ratio) {
  if (ratio == null || !Number.isFinite(Number(ratio))) return 0;
  const r = Number(ratio);
  if (r > 1.0) return 2;
  if (r >= 0.6) return 1;
  return 0;
}

const API = {
  VERSION: API_VERSION, BAND_COLORS, NODE_COLOR,
  exportTowerGlb, importTowerGlb, bandOfRatio,
  _internal: { unitCylinder, unitSphere, writeGlb, readGlb, quatAlignZ, sectionWidthMm },
};
if (typeof module !== 'undefined' && module.exports) module.exports = API;
else if (typeof globalThis !== 'undefined') globalThis.__TOWER_GLB__ = API;
