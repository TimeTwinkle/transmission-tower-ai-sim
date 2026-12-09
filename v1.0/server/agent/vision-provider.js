/* =====================================================================
 * server/agent/vision-provider.js — 图片解析能力接口（预留，当前不绑定实现）
 * ---------------------------------------------------------------------
 * 目标：预留较强的图片解析能力。当前模型并非多模态，因此
 *   · 不把「读图」等同于 OCR；OCR 只是最低档兜底（ocr_only），
 *     且明确标注它不是向量化解析。
 *   · 目标能力是「近似可向量化解析图片」：把计算书页面转成
 *     版面块 / 表格 / 几何图元 / 数值槽位 + 稠密向量，
 *     再交给 Node 强约束层与范式形状做对齐、复算。
 *   · 计算方接入方式：registerVisionProvider(name, impl) 注入自研实现，
 *     或在 .env 填 VISION_* 指向其 OpenAI-compatible 视觉/向量服务。
 *   · 未配置时显式返回 VISION_NOT_CONFIGURED，不伪造解析结果。
 *
 * 输出契约（无论哪种实现都一致）：
 *   {
 *     ok, mode: 'vectorized'|'ocr_only',
 *     modality: 'non-multimodal'|'multimodal',
 *     blocks:[{type,bbox,text}],
 *     tables:[{header,rows,cells}],
 *     geometry:[{kind,points,labels}],
 *     numeric_slots:[{label,value,unit,bbox,evidence}],
 *     embedding: number[]|null, embedding_dim:number|null,
 *     source, notes[]
 *   }
 * ===================================================================== */
'use strict';
const { str, int } = require('./env.js');

const VERSION = '2026-11-29.1';
const VISION_PROVIDERS = Object.create(null);
let ACTIVE = null;

function registerVisionProvider(name, impl) {
  if (!name || typeof impl !== 'function') throw new Error('registerVisionProvider 需要 (name, async impl)');
  VISION_PROVIDERS[String(name)] = impl;
  ACTIVE = String(name);
  return { ok: true, registered: String(name) };
}

function cfg() {
  return {
    base_url: str('VISION_BASE_URL', '').replace(/\/+$/, ''),
    model: str('VISION_MODEL', ''),
    api_key: str('VISION_API_KEY', ''),
    embed_dim: int('VISION_EMBED_DIM', 768),
    timeout_ms: int('VISION_TIMEOUT_MS', 30000),
    provider_name: str('VISION_PROVIDER', ''),
  };
}

function configured() {
  if (ACTIVE && VISION_PROVIDERS[ACTIVE]) return true;
  const c = cfg();
  return !!(c.base_url && c.model);
}

function capabilities() {
  const c = cfg();
  const injected = !!(ACTIVE && VISION_PROVIDERS[ACTIVE]);
  return {
    ok: true,
    kind: 'image-to-structured-vector',
    version: VERSION,
    configured: configured(),
    binding: injected ? 'injected-provider' : (configured() ? 'env-vision-service' : 'none'),
    injected_provider: injected ? ACTIVE : null,
    base_url: c.base_url ? c.base_url : '<not configured>',
    model: c.model ? c.model : '<not configured>',
    api_key_loaded: !!c.api_key,
    embedding_dim: c.embed_dim,
    modality: 'non-multimodal',
    beyond_ocr: true,
    pipeline: [
      'page raster → layout blocks（标题/正文/表格/图注/图元）',
      'table structure recovery（表头 + 单元格 + 数值单位）',
      'geometry primitives（线段/标注/尺寸线 → 图元与标签）',
      'numeric slots（名称项 → 数值 + 单位 + 证据框）',
      'vectorization（稠密向量，供跨页/跨赛题对齐）',
      '→ 交给 Node 强约束层复算，绝不直接采信读图数值',
    ],
    fallback: {
      mode: 'ocr_only',
      available: ocrAvailable(),
      note: 'OCR 仅产出文字层，不产出向量与结构化图元；明确标注为最低档兜底，不等同目标能力。',
    },
    contract: {
      analyze_input: '{base64, mime, filename, hint?}',
      analyze_output: ['blocks', 'tables', 'geometry', 'numeric_slots', 'embedding', 'embedding_dim'],
      inject: 'registerVisionProvider(name, async (input, ctx) => contract-shaped result)',
    },
    note: '当前模型并非多模态；能力按「近似可向量化解析图片」预留，计算方导入自研实现后自动启用。',
  };
}

/* OCR 最低档兜底是否可用（沿用项目既有 tesseract.js，零外部密钥） */
function ocrAvailable() {
  try { return require('../intake/ocr.js').ocrAvailable(); } catch { return false; }
}

async function ocrFallback(input) {
  if (!ocrAvailable()) return null;
  const ocr = require('../intake/ocr.js');
  try {
    const buf = Buffer.from(String(input.base64 || ''), 'base64');
    const r = await ocr.ocrPdf(buf, { maxPages: 12, lang: 'chi_sim+eng' });
    const text = (r && (r.text || (r.pages || []).map(p => p.text).join('\n'))) || '';
    return {
      ok: true, mode: 'ocr_only', modality: 'non-multimodal',
      blocks: text ? [{ type: 'text', bbox: null, text: text.slice(0, 200000) }] : [],
      tables: [], geometry: [], numeric_slots: [],
      embedding: null, embedding_dim: null,
      source: 'tesseract.js (local ocr fallback)',
      notes: ['OCR 只产出文字层；无向量、无表格结构、无几何图元。', '读出的任何数值必须再经 Node 强约束层复算，不得直接采信。'],
    };
  } catch (e) {
    return { ok: false, mode: 'ocr_only', error: e.message };
  }
}

/**
 * 统一图片解析入口。
 * @param {Object} input {base64, mime, filename, hint}
 */
async function analyze(input) {
  input = input || {};
  if (!input.base64) return { ok: false, code: 'EMPTY_IMAGE', error: '缺少 base64 图片内容' };

  if (ACTIVE && VISION_PROVIDERS[ACTIVE]) {
    try {
      const r = await VISION_PROVIDERS[ACTIVE](input, { cfg: cfg(), version: VERSION });
      return coerce(r, ACTIVE);
    } catch (e) {
      return { ok: false, code: 'VISION_PROVIDER_ERROR', error: e.message, provider: ACTIVE };
    }
  }

  const c = cfg();
  if (c.base_url && c.model) {
    /* OpenAI-compatible 视觉/向量服务：计算方自行研发并按契约部署 */
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), c.timeout_ms);
    try {
      const headers = { 'Content-Type': 'application/json' };
      if (c.api_key) headers['Authorization'] = 'Bearer ' + c.api_key;
      const res = await fetch(c.base_url.replace(/\/+$/, '') + '/analyze', {
        method: 'POST', headers,
        body: JSON.stringify({ model: c.model, base64: input.base64, mime: input.mime || 'image/png', filename: input.filename || 'upload', hint: input.hint || '', embed_dim: c.embed_dim }),
        signal: ac.signal,
      });
      const raw = await res.json();
      if (!res.ok) return { ok: false, code: 'VISION_HTTP_' + res.status, error: (raw && raw.error) || 'vision service error' };
      return coerce(raw, 'env-vision-service');
    } catch (e) {
      return { ok: false, code: 'VISION_UNREACHABLE', error: e.message };
    } finally { clearTimeout(t); }
  }

  /* 未配置：先尝试最低档 OCR 兜底（明确标注非向量化），否则显式未配置 */
  const fb = await ocrFallback(input);
  if (fb && fb.ok) return fb;
  return {
    ok: false, code: 'VISION_NOT_CONFIGURED',
    error: '图片解析能力未接入（当前模型并非多模态）；请 registerVisionProvider 或配置 VISION_* 指向自研服务',
    capability: capabilities(),
  };
}

function coerce(r, provider) {
  if (!r || typeof r !== 'object') return { ok: false, code: 'VISION_BAD_RESULT', error: 'provider 返回非对象' };
  return {
    ok: r.ok !== false,
    mode: r.mode || 'vectorized',
    modality: r.modality || 'non-multimodal',
    blocks: Array.isArray(r.blocks) ? r.blocks : [],
    tables: Array.isArray(r.tables) ? r.tables : [],
    geometry: Array.isArray(r.geometry) ? r.geometry : [],
    numeric_slots: Array.isArray(r.numeric_slots) ? r.numeric_slots : [],
    embedding: Array.isArray(r.embedding) ? r.embedding : null,
    embedding_dim: Array.isArray(r.embedding) ? r.embedding.length : (r.embedding_dim || null),
    source: r.source || provider,
    notes: Array.isArray(r.notes) ? r.notes : [],
    provider: provider,
  };
}

module.exports = {
  VERSION, cfg, configured, capabilities, analyze,
  registerVisionProvider, providers: VISION_PROVIDERS,
  ocrAvailable, ocrFallback, coerce,
};
