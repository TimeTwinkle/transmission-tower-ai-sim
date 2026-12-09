/* png.js — 零依赖 PNG 编码 + 塔架侧视投影（计算书图件证据）
 * 只用 node:zlib 与 zip.crc32，不引入 canvas / sharp 等原生依赖。
 */
'use strict';
const zlib = require('node:zlib');
const { crc32 } = require('../export/zip.js');

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([t, data])) >>> 0, 0);
  return Buffer.concat([len, t, data, crcBuf]);
}

/** RGB 像素缓冲 → PNG（8bit truecolor） */
function encodePng(width, height, rgb) {
  const stride = width * 3;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0; /* filter: none */
    rgb.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;   /* bit depth */
  ihdr[9] = 2;   /* color type: truecolor */
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([PNG_SIG, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

function pngSize(buf) {
  if (!buf || buf.length < 24 || !buf.slice(0, 8).equals(PNG_SIG)) return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

const GROUP_COLOR = {
  column: [143, 160, 182],
  ring: [184, 196, 212],
  brace: [102, 120, 143],
  brace_x: [102, 120, 143],
  ring_brace: [154, 167, 184],
  arm: [232, 163, 61],
  arm_cone: [56, 189, 248],
  arm_tie: [125, 211, 252],
};

/** 侧视投影（x–z 平面）：柱脚绿、挂点红、杆件按 group 着色 */
function renderTowerProjection(model, opts) {
  opts = opts || {};
  const W = opts.width || 900;
  const H = opts.height || 1200;
  const rgb = Buffer.alloc(W * H * 3, 255);
  const nodes = (model && model.nodes) || [];
  const bars = (model && model.bars) || [];
  if (!nodes.length) return encodePng(W, H, rgb);

  const xs = nodes.map((n) => Number(n.x));
  const zs = nodes.map((n) => Number(n.z));
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minZ = Math.min(...zs), maxZ = Math.max(...zs);
  const pad = 64;
  const sx = maxX > minX ? (W - pad * 2) / (maxX - minX) : 1;
  const sz = maxZ > minZ ? (H - pad * 2) / (maxZ - minZ) : 1;
  const scale = Math.min(sx, sz);
  const usedW = (maxX - minX) * scale;
  const usedH = (maxZ - minZ) * scale;
  const ox = (W - usedW) / 2;
  const oy = (H - usedH) / 2;
  const px = (x) => Math.round(ox + (x - minX) * scale);
  const py = (z) => Math.round(H - oy - (z - minZ) * scale);

  const set = (x, y, c) => {
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    const i = (y * W + x) * 3;
    rgb[i] = c[0]; rgb[i + 1] = c[1]; rgb[i + 2] = c[2];
  };
  const line = (x0, y0, x1, y1, c, thick) => {
    const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0);
    const sX = x0 < x1 ? 1 : -1, sY = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    let x = x0, y = y0;
    const t = thick || 1;
    for (;;) {
      for (let oy2 = 0; oy2 < t; oy2 += 1) for (let ox2 = 0; ox2 < t; ox2 += 1) set(x + ox2, y + oy2, c);
      if (x === x1 && y === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x += sX; }
      if (e2 <= dx) { err += dx; y += sY; }
    }
  };
  const square = (x, y, size, c) => {
    const s = size || 2;
    for (let dy = -s; dy <= s; dy += 1) for (let dx = -s; dx <= s; dx += 1) set(x + dx, y + dy, c);
  };

  const byId = {};
  for (const n of nodes) byId[String(n.id)] = n;

  /* 地面线 */
  if (Math.abs(minZ) < 1e-6) {
    const gy = py(0);
    line(Math.round(ox - 24), gy, Math.round(ox + usedW + 24), gy, [209, 213, 219], 1);
  }

  for (const b of bars) {
    const a = byId[String(b.n1 != null ? b.n1 : b.a)];
    const c = byId[String(b.n2 != null ? b.n2 : b.b)];
    if (!a || !c) continue;
    const col = GROUP_COLOR[b.group] || [120, 132, 148];
    const thick = b.group === 'column' || b.group === 'arm' ? 2 : 1;
    line(px(a.x), py(a.z), px(c.x), py(c.z), col, thick);
  }

  const fixed = new Set((opts.fixed_nodes || []).map(String));
  const loads = new Set((opts.load_nodes || []).map((x) => String(x.id != null ? x.id : x)));
  for (const n of nodes) {
    const id = String(n.id);
    if (fixed.has(id)) square(px(n.x), py(n.z), 4, [16, 185, 129]);
    else if (loads.has(id)) square(px(n.x), py(n.z), 4, [239, 68, 68]);
    else square(px(n.x), py(n.z), 2, [51, 65, 85]);
  }

  return encodePng(W, H, rgb);
}

module.exports = { encodePng, pngSize, renderTowerProjection, PNG_SIG };
