/* document-reader.js — 文档读取统一入口（函数约束引导）
 * 契约：任何文件 → { ok, method, text, pages, quality, evidence, needs_review }
 * 链路：文字层 → OCR → VLM。每层结果都进 evidence，不静默降级：
 *   - 文字层可用（中文占比达标）→ method=text
 *   - 文字层不可用 → OCR；OCR 仍不可用且配了 VLM → method=vlm
 *   - VLM 未配置时如实记录 VLM_NOT_CONFIGURED，不伪造结果
 * 环境无关：只依赖 server/intake/* 与 fetch，Node 18+ 可直接跑。
 */
'use strict';
const { extractPdfText } = require('./pdf.js');
const { extractDocxText } = require('./office.js');
const { ocrPdf, ocrImage, detectImageKind, extractJpegsFromPdf } = require('./ocr.js');

const CJK_MIN_RATIO = 0.15;
const MIN_CHARS = 40;

function quality(text) {
  const s = String(text || '');
  const total = s.replace(/\s/g, '').length;
  const cjk = (s.match(/[\u4e00-\u9fa5]/g) || []).length;
  const cjkRatio = total ? +(cjk / total).toFixed(3) : 0;
  return { total, cjk, cjkRatio, usable: total >= MIN_CHARS && cjkRatio >= CJK_MIN_RATIO };
}

function formatOf(filename) {
  const ext = String(filename || '').split('.').pop().toLowerCase();
  if (ext === 'pdf') return 'pdf';
  if (ext === 'docx') return 'docx';
  if (['png', 'jpg', 'jpeg', 'webp', 'bmp'].includes(ext)) return 'image';
  if (['txt', 'md', 'csv', 'log', 'dxf'].includes(ext)) return 'text';
  return ext || 'unknown';
}

function textLayer(buffer, filename, format) {
  if (format === 'pdf') {
    const r = extractPdfText(buffer, filename);
    return { text: r.text || '', pages: r.pages || null, text_layer: !!r.text_layer, readable_ratio: r.readable_ratio };
  }
  if (format === 'docx') {
    const r = extractDocxText(buffer, filename);
    return { text: r.text || '', pages: null, text_layer: true, readable_ratio: 1 };
  }
  if (format === 'text') {
    return { text: buffer.toString('utf8').replace(/^\uFEFF/, ''), pages: null, text_layer: true, readable_ratio: 1 };
  }
  return { text: '', pages: null, text_layer: false, readable_ratio: 0 };
}

/* VLM 视觉转录：走云端 llm-gateway（OpenAI 兼容），把 PDF 内嵌页图逐张送模型。
 * 网关地址与 VK 一律从环境变量读，不硬编码密钥；未配置则返回 NOT_CONFIGURED。 */
async function vlmTranscribe(buffer, opts) {
  const gw = process.env.TOWER_VLM_GATEWAY || '';
  const vk = process.env.TOWER_DEFAULT_VK || '';
  if (!gw || !vk) return { ok: false, code: 'VLM_NOT_CONFIGURED' };
  const jpegs = extractJpegsFromPdf(buffer).slice(0, (opts && opts.maxPages) || 6);
  if (!jpegs.length) return { ok: false, code: 'NO_EMBEDDED_IMAGES' };
  const prompt = (opts && opts.prompt) || '请逐字转录这张结构竞赛赛题图片中的全部文字，保留数字和单位；图纸部分请转录图上的标注、尺寸、文字。不要解释、不要总结，只输出转录内容。';
  let text = '';
  let used = 0;
  for (const j of jpegs) {
    const b64 = 'data:image/jpeg;base64,' + j.toString('base64');
    const body = {
      model: 'default',
      messages: [{ role: 'user', content: [
        { type: 'text', text: prompt },
        { type: 'image_url', image_url: { url: b64 } },
      ] }],
      temperature: 0,
      max_tokens: 2000,
    };
    try {
      const res = await fetch(gw, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + vk },
        body: JSON.stringify(body),
      });
      if (!res.ok) continue;
      const jr = await res.json().catch(() => null);
      const c = jr && jr.choices && jr.choices[0] && jr.choices[0].message && jr.choices[0].message.content;
      if (c) { text += '\n' + c; used += 1; }
    } catch (_) { /* 单页失败不阻断其余页 */ }
  }
  return { ok: !!text.trim(), text: text.trim(), pages: used, total_pages: jpegs.length };
}

/**
 * 统一读取入口。
 * @param {{buffer:Buffer, filename:string, mode?:'auto'|'text'|'ocr'|'vlm', maxPages?:number}} input
 */
async function readDocument(input) {
  const t0 = Date.now();
  const filename = String((input && input.filename) || 'upload');
  const buffer = input && input.buffer;
  const format = formatOf(filename);
  const mode = (input && input.mode) || 'auto';
  const maxPages = (input && input.maxPages) || 6;
  const evidence = [];
  if (!buffer || !buffer.length) return { ok: false, error: '文件为空', filename, format, method: 'none', evidence };

  /* 1. 文字层 */
  const base = textLayer(buffer, filename, format);
  evidence.push({ method: 'text', chars: (base.text || '').length, text_layer: base.text_layer, readable_ratio: base.readable_ratio, pages: base.pages });
  let text = base.text || '';
  let method = 'text';

  /* 2. OCR：文字层不可用且是 pdf/图片 */
  if ((mode === 'auto' || mode === 'ocr') && !quality(text).usable && (format === 'pdf' || format === 'image')) {
    try {
      const o = await ocrPdf(buffer, { maxPages });
      if (o && o.status === 'ok') {
        evidence.push({ method: 'ocr', chars: o.total_chars, pages: o.page_count });
        if ((o.total_chars || 0) > text.length) { text = o.consolidated_text || text; method = 'ocr'; }
      } else {
        evidence.push({ method: 'ocr', status: (o && o.status) || 'unknown', chars: 0 });
      }
    } catch (e) { evidence.push({ method: 'ocr', error: e.message }); }
  }

  /* 3. VLM：OCR 仍不可用且配了网关 */
  if ((mode === 'auto' || mode === 'vlm') && !quality(text).usable && (format === 'pdf' || format === 'image')) {
    try {
      const v = await vlmTranscribe(buffer, { maxPages });
      if (v.ok) {
        evidence.push({ method: 'vlm', chars: v.text.length, pages: v.pages, total_pages: v.total_pages });
        if (v.text.length > text.length) { text = v.text; method = 'vlm'; }
      } else {
        evidence.push({ method: 'vlm', code: v.code || 'VLM_FAILED' });
      }
    } catch (e) { evidence.push({ method: 'vlm', error: e.message }); }
  }

  const q = quality(text);
  return {
    ok: q.total > 0,
    filename, format, method,
    text,
    pages: base.pages || null,
    quality: q,
    evidence,
    needs_review: method !== 'text' || !q.usable,
    elapsed_ms: Date.now() - t0,
  };
}

/* 薄壳步骤：给既有路由复用同一实现，避免每个入口重写一遍"文件 → 文字" */
function textStep(buffer, filename) {
  const format = formatOf(filename);
  if (format === 'pdf') return { format: 'pdf', ...extractPdfText(buffer, filename) };
  if (format === 'docx') { const r = extractDocxText(buffer, filename); return { format: 'docx', ...r }; }
  if (format === 'text') return { format: 'text', text: buffer.toString('utf8').replace(/^\uFEFF/, '') };
  return null;
}
function ocrStep(buffer, opts) {
  /* 独立图片（拍照/截图）直接 OCR；PDF 走内嵌 JPEG 提取 */
  if (detectImageKind(buffer)) return ocrImage(buffer, opts);
  return ocrPdf(buffer, opts);
}

module.exports = { readDocument, vlmTranscribe, textStep, ocrStep, quality, formatOf, CJK_MIN_RATIO };
