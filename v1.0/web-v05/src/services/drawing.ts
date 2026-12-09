/* 图纸像素测量：从 PDF 页栅格里分割「塔身（黄）+ 横担（绿）」色块，
 * 量出塔高/底宽/顶宽/横担总长/横担离地的像素值，再按已知塔高锚定成毫米。
 * 确定性算法，不依赖 LLM；测不出就返回 null，绝不编造。 */

export type DrawingMeasure = {
  page: number;
  score: number;
  pxW: number;
  pxH: number;
  px: { height: number; base: number; top: number; armSpan: number; armZ: number };
  mm: { height: number; base: number; top: number; armSpan: number; armZ: number } | null;
  ratios: { taper: number; topOverBase: number; armSpanOverBase: number; armZOverHeight: number };
  boxes: {
    yellow: { x0: number; y0: number; x1: number; y1: number };
    green: { x0: number; y0: number; x1: number; y1: number } | null;
  };
  anchor: 'extracted' | 'default' | 'none';
  anchorHeightMm: number | null;
  anchorBaseMm: number | null;
  /** 横向比例 / 纵向比例；两者差异 > 5% 说明图纸非等比例绘制 */
  scaleXY: { kx: number; ky: number; mismatch: number } | null;
};

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('图纸页加载失败'));
    img.src = url;
  });
}

export function imageToData(img: HTMLImageElement, maxW = 900): { data: ImageData; scale: number } {
  const scale = Math.min(1, maxW / img.naturalWidth);
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const ctx = cv.getContext('2d')!;
  ctx.drawImage(img, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h);
  /* 立即释放画布显存，12 页连续分析时避免资源耗尽 */
  cv.width = 0;
  cv.height = 0;
  return { data, scale };
}

function isYellow(r: number, g: number, b: number) {
  return r > 135 && g > 135 && b < 115 && Math.abs(r - g) < 80 && r + g > 2.4 * b;
}
function isGreen(r: number, g: number, b: number) {
  return g > 95 && g > r * 1.18 && g > b * 1.12 && r < 170;
}

type Comp = {
  count: number;
  x0: number; y0: number; x1: number; y1: number;
  rowMin: Map<number, number>;
  rowMax: Map<number, number>;
};

/** 单页测量：先做黄色连通域，只认「单个高瘦色块」（正投影侧视图）。
 * 三维透视图会同时出现两个塔体，连通域会分裂/并列，予以排除。 */
export function analyzePage(
  data: ImageData,
  page: number,
  anchorHeightMm: number | null,
  anchorBaseMm: number | null = null
): DrawingMeasure | null {
  const { width: W, height: H, data: px } = data;
  const mask = new Uint8Array(W * H);
  for (let y = 0; y < H; y += 1) {
    const row = y * W * 4;
    for (let x = 0; x < W; x += 1) {
      const i = row + x * 4;
      if (isYellow(px[i], px[i + 1], px[i + 2])) mask[y * W + x] = 1;
    }
  }

  /* 连通域标记 */
  const seen = new Uint8Array(W * H);
  const stack = new Int32Array(W * H);
  const comps: Comp[] = [];
  for (let sy = 0; sy < H; sy += 1) {
    for (let sx = 0; sx < W; sx += 1) {
      const idx0 = sy * W + sx;
      if (!mask[idx0] || seen[idx0]) continue;
      let sp = 0;
      stack[sp++] = idx0;
      seen[idx0] = 1;
      const c: Comp = { count: 0, x0: W, y0: H, x1: -1, y1: -1, rowMin: new Map(), rowMax: new Map() };
      while (sp > 0) {
        const idx = stack[--sp];
        const y = (idx / W) | 0;
        const x = idx - y * W;
        c.count += 1;
        if (x < c.x0) c.x0 = x;
        if (x > c.x1) c.x1 = x;
        if (y < c.y0) c.y0 = y;
        if (y > c.y1) c.y1 = y;
        const mn = c.rowMin.get(y);
        if (mn === undefined || x < mn) c.rowMin.set(y, x);
        const mx = c.rowMax.get(y);
        if (mx === undefined || x > mx) c.rowMax.set(y, x);
        if (x > 0 && mask[idx - 1] && !seen[idx - 1]) { seen[idx - 1] = 1; stack[sp++] = idx - 1; }
        if (x < W - 1 && mask[idx + 1] && !seen[idx + 1]) { seen[idx + 1] = 1; stack[sp++] = idx + 1; }
        if (y > 0 && mask[idx - W] && !seen[idx - W]) { seen[idx - W] = 1; stack[sp++] = idx - W; }
        if (y < H - 1 && mask[idx + W] && !seen[idx + W]) { seen[idx + W] = 1; stack[sp++] = idx + W; }
      }
      comps.push(c);
    }
  }

  /* 只认高瘦塔体：aspect = 高/宽 >= 2（赛题 600/200 = 3） */
  const tall = comps
    .filter((c) => {
      const w = c.x1 - c.x0 + 1;
      const h = c.y1 - c.y0 + 1;
      return c.count >= 800 && h / Math.max(w, 1) >= 2;
    })
    .sort((a, b) => b.count - a.count)[0];
  if (!tall) return null;

  const heightPx = tall.y1 - tall.y0 + 1;
  const band = Math.max(2, Math.round(heightPx * 0.03));
  const widthAt = (from: number, to: number) => {
    let m = 0;
    for (let y = Math.max(tall.y0, from); y <= Math.min(tall.y1, to); y += 1) {
      const a = tall.rowMin.get(y);
      const b = tall.rowMax.get(y);
      if (a !== undefined && b !== undefined) m = Math.max(m, b - a + 1);
    }
    return m;
  };
  const basePx = widthAt(tall.y1 - band, tall.y1);
  const topPx = widthAt(tall.y0, tall.y0 + band);
  if (!basePx || !topPx) return null;
  /* 正投影侧视的梯形收分明显（赛题底/顶 = 4）；透视图透视压缩后接近 1，予以排除 */
  if (basePx / topPx < 1.8) return null;

  /* 绿色横担：只在塔体纵向范围 + 横向 3 倍宽度内统计，排除别处插图 */
  const tw = tall.x1 - tall.x0 + 1;
  const xLo = Math.max(0, tall.x0 - tw);
  const xHi = Math.min(W - 1, tall.x1 + tw);
  let gCount = 0;
  let gx0 = W, gx1 = -1, gy0 = H, gy1 = -1;
  for (let y = tall.y0; y <= tall.y1; y += 1) {
    const row = y * W * 4;
    for (let x = xLo; x <= xHi; x += 1) {
      const i = row + x * 4;
      if (isGreen(px[i], px[i + 1], px[i + 2])) {
        gCount += 1;
        if (x < gx0) gx0 = x;
        if (x > gx1) gx1 = x;
        if (y < gy0) gy0 = y;
        if (y > gy1) gy1 = y;
      }
    }
  }
  const hasGreen = gCount > 100 && gx1 > gx0;
  const armSpanPx = hasGreen ? gx1 - gx0 + 1 : 0;
  const armZPx = hasGreen ? tall.y1 - gy1 : 0;

  const ratios = {
    taper: 0,
    topOverBase: Number((topPx / basePx).toFixed(4)),
    armSpanOverBase: basePx > 0 ? Number((armSpanPx / basePx).toFixed(4)) : 0,
    armZOverHeight: Number((armZPx / heightPx).toFixed(4)),
  };

  const anchor: DrawingMeasure['anchor'] = anchorHeightMm ? 'extracted' : 'none';
  /* 分轴锚定：图纸常非等比例绘制，横向用底宽、纵向用塔高各自定标 */
  const ky = anchorHeightMm ? anchorHeightMm / heightPx : 0;
  const kx = anchorBaseMm ? anchorBaseMm / basePx : ky;
  const k = ky;
  const mm = anchorHeightMm
    ? {
        height: Math.round(heightPx * ky),
        base: Math.round(basePx * kx),
        top: Math.round(topPx * kx),
        armSpan: Math.round(armSpanPx * kx),
        armZ: Math.round(armZPx * ky),
      }
    : null;
  if (mm) ratios.taper = Number(((mm.base - mm.top) / (2 * mm.height)).toFixed(4));

  return {
    page,
    score: Math.round(tall.count * (basePx / topPx)),
    pxW: W,
    pxH: H,
    px: { height: heightPx, base: basePx, top: topPx, armSpan: armSpanPx, armZ: armZPx },
    mm,
    ratios,
    boxes: {
      yellow: { x0: tall.x0, y0: tall.y0, x1: tall.x1, y1: tall.y1 },
      green: hasGreen ? { x0: gx0, y0: gy0, x1: gx1, y1: gy1 } : null,
    },
    anchor,
    anchorHeightMm,
    anchorBaseMm,
    scaleXY: k ? { kx, ky, mismatch: Number(Math.abs(kx / ky - 1).toFixed(4)) } : null,
  };
}

/** 在所有页里挑「正投影结构图页」：高瘦黄块得分最高的一页 */
export async function findDrawingPage(
  pages: Array<{ no: number; url: string }>,
  anchorHeightMm: number | null,
  anchorBaseMm: number | null = null
): Promise<{ best: DrawingMeasure; preview: string; all: Array<{ page: number; score: number; ok: boolean }> } | null> {
  const all: Array<{ page: number; score: number; ok: boolean }> = [];
  let best: DrawingMeasure | null = null;
  let bestUrl = '';

  for (const p of pages) {
    const img = await loadImage(p.url);
    const { data } = imageToData(img);
    const m = analyzePage(data, p.no, anchorHeightMm, anchorBaseMm);
    all.push({ page: p.no, score: m ? m.score : 0, ok: !!m });
    if (m && (!best || m.score > best.score)) {
      best = m;
      bestUrl = p.url;
    }
  }
  if (!best) return null;
  return { best, preview: bestUrl, all };
}
