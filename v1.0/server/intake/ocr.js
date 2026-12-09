/* ocr.js — 扫描件 PDF 的本地 OCR 兜底（tesseract.js，纯 Node，无需系统安装）。
 * 适用：original.pdf 这类"每页是一张 JPEG 扫描图、文字层为零"的文件。
 * 做法：从 PDF 字节流中提取内嵌 JPEG（DCTDecode），逐张送 tesseract 识别（chi_sim+eng）。
 * 局限：不解析矢量化文字（由原 pdf.js 抽取负责）；识别率取决于扫描清晰度；耗时约 2–4s/页。
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

/** 从 PDF 缓冲区中提取内嵌 JPEG（FFD8 ... FFD9），过滤过小的缩略图 */
function extractJpegsFromPdf(buf) {
  const out = [];
  const SOI = Buffer.from([0xff, 0xd8, 0xff]);
  const EOI = Buffer.from([0xff, 0xd9]);
  let i = 0;
  while (i < buf.length - 3) {
    const s = buf.indexOf(SOI, i);
    if (s < 0) break;
    let e = buf.indexOf(EOI, s + 3);
    while (e > 0) {
      // JPEG 内部可能有 FFD9 出现在熵编码外，尝试下一个
      const seg = buf.subarray(s, e + 2);
      if (seg.length > 8192) break;
      e = buf.indexOf(EOI, e + 2);
    }
    if (e < 0) break;
    const seg = buf.subarray(s, e + 2);
    if (seg.length > 8192) out.push(seg);
    i = e + 2;
  }
  return out;
}

let workerPromise = null;
/** 本地 langPath：仓库内自带的 tessdata（避免运行时拉取 CDN，支持离线复现） */
function localLangPath() {
  const p = path.join(__dirname, 'tessdata');
  try { if (fs.existsSync(path.join(p, 'chi_sim.traineddata.gz'))) return p; } catch (_) {}
  return null;
}
async function getWorker(lang) {
  if (workerPromise) return workerPromise;
  const { createWorker } = require('tesseract.js');
  const langPath = localLangPath();
  workerPromise = createWorker(lang, 1, {
    cachePath: path.join(os.tmpdir(), 'tess-cache'),
    ...(langPath ? { langPath } : {}),
    // 防止 worker 内部异常冒泡成未捕获异常导致进程退出
    errorHandler: (e) => { console.error('[ocr] worker error:', e && e.message ? e.message : e); },
  });
  return workerPromise;
}

/**
 * 对扫描件 PDF 做 OCR。
 * @param {Buffer} pdfBuffer
 * @param {{maxPages?:number, lang?:string}} opts
 */
async function ocrPdf(pdfBuffer, opts) {
  const o = opts || {};
  const lang = o.lang || 'chi_sim+eng';
  const maxPages = o.maxPages || 12;
  const started = Date.now();
  const jpegs = extractJpegsFromPdf(pdfBuffer).slice(0, maxPages);
  if (!jpegs.length) {
    return { engine: 'tesseract.js', status: 'no_embedded_images', pages: [], elapsed_ms: Date.now() - started };
  }
  const worker = await getWorker(lang);
  const pages = [];
  let consolidated = '';
  for (let i = 0; i < jpegs.length; i++) {
    const { data } = await worker.recognize(jpegs[i]);
    const text = (data && data.text ? data.text : '').replace(/[ \t]+/g, ' ').trim();
    pages.push({ index: i + 1, text_len: text.length, confidence: data && data.confidence != null ? Math.round(data.confidence) : null, text });
    consolidated += `\n\n===== 第 ${i + 1} 页 =====\n${text}`;
  }
  return {
    engine: 'tesseract.js',
    lang,
    status: 'ok',
    page_count: pages.length,
    pages,
    consolidated_text: consolidated.trim(),
    total_chars: pages.reduce((s, p) => s + p.text_len, 0),
    elapsed_ms: Date.now() - started,
    note: '本地 OCR（tesseract.js chi_sim+eng），无外部 API、无密钥；识别结果仍属"机器识别草稿"，须人工核对后才可进入计算。',
  };
}

/** 判断缓冲区是否为可直接 OCR 的图片（PNG / JPEG） */
function detectImageKind(buf) {
  if (!buf || buf.length < 4) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  return null;
}

/** 对单张图片（PNG/JPEG）做 OCR，返回结构与 ocrPdf 一致（pages 单页） */
async function ocrImage(imageBuffer, opts) {
  const o = opts || {};
  const lang = o.lang || 'chi_sim+eng';
  const started = Date.now();
  const worker = await getWorker(lang);
  const { data } = await worker.recognize(imageBuffer);
  const text = (data && data.text ? data.text : '').replace(/[ \t]+/g, ' ').trim();
  const page = {
    index: 1, text_len: text.length,
    confidence: data && data.confidence != null ? Math.round(data.confidence) : null,
    text,
  };
  return {
    engine: 'tesseract.js', lang, status: 'ok',
    page_count: 1, pages: [page], consolidated_text: text, total_chars: text.length,
    elapsed_ms: Date.now() - started,
    note: '本地 OCR（tesseract.js chi_sim+eng）识别单张图片；识别结果属"机器识别草稿"，须人工核对后才可进入计算。',
  };
}

/** 探测 OCR 是否可用（tesseract.js 是否已安装） */
function ocrAvailable() {
  try { require.resolve('tesseract.js'); return true; } catch { return false; }
}

module.exports = { ocrPdf, ocrImage, detectImageKind, extractJpegsFromPdf, ocrAvailable };
