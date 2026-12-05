/* 用 @napi-rs/canvas + pdfjs-dist 在 Node 侧把 PDF 逐页渲染成 PNG。
 * 用途：离线核对图纸页、给像素测量算法做基准、生成审阅截图。
 * 用法：node scripts/render-pdf.mjs <pdf> [scale=2] [outDir=.tmp/pdf-pages] */
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createCanvas, DOMMatrix, ImageData, Path2D } from '@napi-rs/canvas';

/* pdfjs 在 Node 下需要这几个 DOM 原语 */
globalThis.DOMMatrix ??= DOMMatrix;
globalThis.ImageData ??= ImageData;
globalThis.Path2D ??= Path2D;

const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');

const file = process.argv[2];
if (!file) {
  console.error('用法: node scripts/render-pdf.mjs <pdf> [scale] [outDir]');
  process.exit(2);
}
const scale = Number(process.argv[3] || 2);
const outDir = process.argv[4] || '.tmp/pdf-pages';
mkdirSync(outDir, { recursive: true });

class NodeCanvasFactory {
  create(width, height) {
    const canvas = createCanvas(Math.max(1, Math.ceil(width)), Math.max(1, Math.ceil(height)));
    return { canvas, context: canvas.getContext('2d') };
  }
  reset(cc, width, height) {
    cc.canvas.width = Math.max(1, Math.ceil(width));
    cc.canvas.height = Math.max(1, Math.ceil(height));
  }
  destroy(cc) {
    cc.canvas.width = 0;
    cc.canvas.height = 0;
  }
  /* pdfjs v6 新增：不透明上下文（用于无 alpha 的位图渲染） */
  getNoAlphaContext(canvas) {
    return canvas.getContext('2d', { alpha: false });
  }
}

const data = new Uint8Array(readFileSync(file));
const doc = await pdfjs.getDocument({
  data,
  verbosity: 0,
  isEvalSupported: false,
  CanvasFactory: NodeCanvasFactory,
}).promise;

const out = [];
for (let i = 1; i <= doc.numPages; i += 1) {
  const page = await doc.getPage(i);
  const viewport = page.getViewport({ scale });
  const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
  const ctx = canvas.getContext('2d');
  await page.render({ canvasContext: ctx, viewport, canvas }).promise;

  const content = await page.getTextContent();
  const text = content.items.map((it) => ('str' in it ? it.str : '')).join(' ').replace(/\s+/g, ' ').trim();

  const name = `page-${String(i).padStart(2, '0')}.png`;
  const buf = canvas.toBuffer('image/png');
  writeFileSync(path.join(outDir, name), buf);
  out.push({
    page: i,
    file: path.join(outDir, name),
    w: canvas.width,
    h: canvas.height,
    kb: Math.round(buf.length / 1024),
    textLen: text.length,
  });

  /* 及时释放位图 */
  canvas.width = 0;
  canvas.height = 0;
  page.cleanup();
}

/* pdfjs v6 的销毁入口在 loadingTask 上；页数须在销毁前取，销毁后 numPages 不可用 */
const totalPages = doc.numPages;
if (typeof doc.cleanup === 'function') await doc.cleanup();
if (doc.loadingTask && typeof doc.loadingTask.destroy === 'function') await doc.loadingTask.destroy();
console.log(JSON.stringify({
  file,
  scale,
  pages: totalPages,
  outDir,
  rendered: out,
  totalKB: out.reduce((s, x) => s + x.kb, 0),
}, null, 2));
