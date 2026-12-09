/* =====================================================================
 * server/agent/llm-adapter.js — 统一 LLM 切换通道
 * ---------------------------------------------------------------------
 * 目标：把 Supabase 云端 LLM（tower-read / tower-extract）和
 *       OpenAI 兼容自研模型（model-provider.registerProvider / env）
 *       封装成同一个调用入口，优先级可配置，降级链明确。
 *
 * 优先级（默认）：
 *   1. Supabase 云端 LLM（兜底内核，密钥由云端 system_config 持有）
 *   2. OpenAI 兼容注入模型（计算方自研，通过 registerProvider 或
 *      LLM_BASE_URL / LLM_MODEL env 注入，密钥本地持有）
 *
 * 切换方式：
 *   · 环境变量 TOWER_LLM_PRIORITY：
 *       'cloud-first'（默认）→ 先走 Supabase，失败再走本地
 *       'local-first'        → 先走本地，失败再走 Supabase
 *       'cloud-only'         → 只走 Supabase（禁用本地兜底）
 *       'local-only'         → 只走本地（禁用云端）
 *   · 调用方传 { prefer: 'cloud' | 'local' | 'auto' } 单次覆盖
 *
 * 对外接口（service.js 调用）：
 *   readRequirement(text, opts?)  → Supabase / local 赛题解读
 *   extractDocument(text, fn, opts?) → Supabase / local 计算书抽取
 *   toClaimItems(data)            → 与 supabase-llm.js 相同，保持兼容
 *   toInduced(data, model)        → 与 supabase-llm.js 相同，保持兼容
 *   capabilities()                → 返回当前优先级 + 各通道配置状态
 * ===================================================================== */
'use strict';
const path = require('node:path');
const ROOT = path.resolve(__dirname, '../..');

const supabaseLlm = require(path.join(ROOT, 'server', 'agent', 'supabase-llm.js'));
const modelProvider = require(path.join(ROOT, 'server', 'agent', 'model-provider.js'));
const defaultLlm = require(path.join(ROOT, 'server', 'agent', 'default-llm.js'));
const env = require(path.join(ROOT, 'server', 'agent', 'env.js'));

const PRIORITY_KEY = 'TOWER_LLM_PRIORITY';
const PRIORITY_DEFAULT = 'auto';

/* 自动判档（本地复现不先等云端 90s 超时）：
 * ① 显式托管部署（TOWER_HOSTED=1）→ cloud-first
 * ② 没配本地模型 → cloud-first（云端是唯一可用通道）
 * ③ 配了本地模型（LLM_BASE_URL/LLM_MODEL 或 registerProvider）→ local-first
 * 不能用"有没有 SUPABASE_SECRET_KEY"判断，本地开发者也会填它做服务端代理。
 */
function autoPriority() {
  let hosted = false;
  try { hosted = String(env.str('TOWER_HOSTED', '') || '') === '1'; } catch (_) { hosted = false; }
  if (hosted) return 'cloud-first';
  try { if (!modelProvider.configured()) return 'cloud-first'; } catch (_) { return 'cloud-first'; }
  return 'local-first';
}

function getPriority() {
  const raw = String(env.str(PRIORITY_KEY, '') || '').toLowerCase();
  if (['cloud-first', 'local-first', 'cloud-only', 'local-only'].includes(raw)) return raw;
  return autoPriority();
}

/**
 * 判断某个 LLM 通道当前是否可用
 * @returns {{cloud: boolean, local: boolean}}
 */
function channelStatus() {
  const local = modelProvider.configured();
  // cloud 通道同步探测：supabase-bridge 是否已初始化（adapter.config 是否存在）
  let cloud = false;
  try {
    const bridge = require(path.join(ROOT, 'server', 'supabase-bridge.js'));
    cloud = !!(bridge.adapter && bridge.adapter.config && bridge.adapter.config.ref);
  } catch (_) {}
  return { cloud, local };
}

/**
 * 统一赛题解读入口
 * @param {string} text  赛题文本
 * @param {object} [opts]
 * @param {'cloud'|'local'|'auto'} [opts.prefer]  单次覆盖优先级
 * @returns {Promise<{ok: boolean, source: string, provider: string, data: object, [key: string]: any}>}
 */
async function readRequirement(text, opts) {
  const prefer = opts && opts.prefer;
  const st = channelStatus();

  // 本地实现：通过 modelProvider.chat 模拟赛题解读（仅提取结构化字段）
  async function localRead(t) {
    if (!st.local) return { ok: false, code: 'LOCAL_NOT_CONFIGURED', error: 'OpenAI 兼容通道未配置' };
    const r = await modelProvider.chat([
      { role: 'system', content: '你是结构工程赛题解读助手。从输入文本中提取：gate（是否合格赛题）、brief（摘要）、constraints.dims（六维约束：geometry/material/load/connector/process/other），输出 JSON。' },
      { role: 'user', content: String(t || '').slice(0, 8000) },
    ], { response_format: { type: 'json_object' }, timeout_ms: 30000 });
    if (!r.ok) return r;
    let parsed = null;
    try { parsed = JSON.parse(r.content || '{}'); } catch { parsed = { raw: r.content }; }
    return { ok: true, source: 'local', provider: 'model-provider', model: r.model, data: parsed };
  }

  const order = resolveOrder(prefer, st, 'cloud-first');

  if (order.includes('cloud') && st.cloud) {
    const cr = await supabaseLlm.readRequirement(text);
    if (cr.ok) return { ok: true, source: 'cloud', provider: 'supabase/' + supabaseLlm.FN_READ, model: cr.model, data: cr.data };
    if (order.length === 1) return cr;
    // 降级到 local
    if (st.local && order.includes('local')) return localRead(text);
    return cr;
  }

  if (st.local) return localRead(text);
  return { ok: false, code: 'NO_CHANNEL', error: '云端和 OpenAI 兼容通道均不可用' };
}

/**
 * 统一计算书抽取入口
 * @param {string} text  计算书文本
 * @param {string} filename
 * @param {object} [opts]
 * @returns {Promise<{ok: boolean, source: string, provider: string, data: object, [key: string]: any}>}
 */
async function extractDocument(text, filename, opts) {
  const prefer = opts && opts.prefer;
  const st = channelStatus();

  async function localExtract(t, fn) {
    if (!st.local) return { ok: false, code: 'LOCAL_NOT_CONFIGURED', error: 'OpenAI 兼容通道未配置' };
    const r = await modelProvider.chat([
      { role: 'system', content: '你是计算书结构化抽取助手。从输入计算书中提取：doc_type（文档类型）、design_basis（设计依据）、material（材料参数）、model（模型参数）、reported_results（作者自报结果）、evidence（证据列表），输出 JSON。' },
      { role: 'user', content: String(t || '').slice(0, 8000) },
    ], { response_format: { type: 'json_object' }, timeout_ms: 30000 });
    if (!r.ok) return r;
    let parsed = null;
    try { parsed = JSON.parse(r.content || '{}'); } catch { parsed = { raw: r.content }; }
    return { ok: true, source: 'local', provider: 'model-provider', model: r.model, data: parsed, filename: fn };
  }

  const order = resolveOrder(prefer, st, 'cloud-first');

  if (order.includes('cloud') && st.cloud) {
    const cr = await supabaseLlm.extractDocument(text, filename);
    if (cr.ok) return { ok: true, source: 'cloud', provider: 'supabase/' + supabaseLlm.FN_EXTRACT, model: cr.model, data: cr.data, filename };
    if (order.length === 1) return cr;
    if (st.local && order.includes('local')) return localExtract(text, filename);
    return cr;
  }

  if (st.local) return localExtract(text, filename);
  return { ok: false, code: 'NO_CHANNEL', error: '云端和 OpenAI 兼容通道均不可用' };
}

/**
 * 计算书抽取 · 图片通道（本地 OpenAI 兼容模型，多模态）
 * 契约与云端 tower-extract 同源：shared/extract-vision-prompt.js 的
 * buildSystemPrompt(ctx)（L0 通用契约 + L1 赛题上下文）+ VISION_RULES。
 * @param {string} text        计算书文字层（可为空串，纯图也允许）
 * @param {Array}  images      [{base64, label?, mime?}]
 * @param {string} filename
 * @param {object} [ctx]       L1 赛题上下文（server/param/extract-context.js#buildExtractContext 的产物；缺省 = 纯 L0 通用契约）
 * @returns {Promise<{ok: boolean, source?, provider?, model?, data?, code?, error?}>}
 */
async function extractVisionDocument(text, images, filename, ctx) {
  const st = channelStatus();
  if (!st.local) {
    return { ok: false, code: 'LOCAL_NOT_CONFIGURED',
      error: '本地图片识别通道未就绪：.env 未配 LLM_BASE_URL/LLM_MODEL，且默认 LLM 网关未启用（TOWER_DEFAULT_LLM=1 + 可访问的 Supabase）' };
  }
  const EVP = require(path.join(ROOT, 'shared', 'extract-vision-prompt.js'));
  const c = modelProvider.cfg();
  const visionModel = c.vision_model || c.model || '';
  const list = Array.isArray(images) ? images : [];
  /* 上游模型网关硬限 4 张/请求（实测 6 张 → 400 "Image count 6 exceeds limit 4"）：
     超限截断并如实标注 images_capped，不静默丢弃 */
  const MAX_IMAGES = 4;
  const capped = list.length > MAX_IMAGES;
  const sent = capped ? list.slice(0, MAX_IMAGES) : list;
  const parts = [];
  if (text) parts.push({ type: 'text', text: '计算书文字部分：\n' + String(text).slice(0, 120000) + '\n\n' });
  sent.forEach((im, i) => {
    const mime = (im && im.mime) || 'image/jpeg';
    const b64 = String((im && im.base64) || '');
    if (!b64) return;
    parts.push({ type: 'text', text: '【图 ' + (i + 1) + ((im && im.label) ? '：' + im.label : '') + '】' });
    parts.push({ type: 'image_url', image_url: { url: 'data:' + mime + ';base64,' + b64, detail: 'high' } });
  });
  parts.push({ type: 'text', text: '请从上述文字与图片中抽取结构化数据。' });
  const r = await modelProvider.chat([
    { role: 'system', content: EVP.buildSystemPrompt(ctx) + EVP.VISION_RULES },
    { role: 'user', content: parts.length ? parts : '（无素材）' },
  ], {
    model: visionModel,
    /* 多模态 content 数组下不强制 response_format（部分兼容端对 vision+json_object 组合返回 400），
       提示词已锁死"只输出 JSON 对象本身"，解析侧兼容 ```json 围栏 */
    max_tokens: 8192,
    timeout_ms: 110000,
  });
  if (!r.ok) {
    /* 不静默降级：把失败原因如实带 hint 回前端，不笼统说"没配 LLM"。
       动态斜撑模式（TOWER_DEFAULT_LLM=1 + dynamic）下网关 401 = 缺 TOWER_DEFAULT_VK（部署注入的门票），
       不是缺 .env 的 LLM_BASE_URL——文案必须区分。 */
    let hint;
    if (r.status === 401 && /GATEWAY_AUTH|VK/i.test(String(r.error || ''))) {
      hint = '默认 LLM 网关已可达但鉴权失败：需在部署环境注入 TOWER_DEFAULT_VK（= Supabase system_config.llm_gateway_key），或在 .env 配 LLM_BASE_URL / LLM_MODEL（可选 LLM_VISION_MODEL）走自有模型';
    } else if (defaultLlm.enabled() && defaultLlm.mode() === 'dynamic'
      && ['MODEL_UNREACHABLE', 'MODEL_TIMEOUT', 'MODEL_UNAVAILABLE'].includes(r.code)) {
      hint = '默认 LLM 网关（Supabase llm-gateway）暂不可达/不可用：检查网络或部署环境是否已注入 TOWER_DEFAULT_VK；也可在 .env 配 LLM_BASE_URL / LLM_MODEL（可选 LLM_VISION_MODEL）走自有模型';
    } else if (r.status >= 400 && r.status < 500) {
      hint = '上游模型拒绝请求（HTTP ' + r.status + '）：' + String(r.error || '').slice(0, 160) + '——这是请求内容/参数问题（如图片数、模型名、上下文超限），不是本地 LLM 未配置';
    } else if (/Image count|BadRequestError|exceeds limit|truncated/i.test(String(r.error || ''))) {
      /* 网关把上游 4xx 透传包装成 502：按错误文本识别为"请求内容问题"，不再指向 .env 配置 */
      hint = '上游模型拒绝请求（网关透传）：' + String(r.error || '').slice(0, 200) + '——常见原因：图片数超模型硬限（4 张/请求）、图片解码失败（JPEG 截断）、模型不支持多模态。不是本地 LLM 未配置。';
    } else {
      hint = '本地 LLM 通道调用失败（' + r.code + '）：可换 .env 的 LLM_BASE_URL / LLM_MODEL（可选 LLM_VISION_MODEL），或部署环境注入 TOWER_DEFAULT_VK 走默认网关';
    }
    return { ok: false, code: r.code, error: r.error, hint, provider: r.provider || 'model-provider' };
  }
  let parsed = null;
  try {
    let s = String(r.content || '').trim();
    if (s.startsWith('```')) s = s.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    parsed = JSON.parse(s);
  } catch { parsed = { raw: r.content }; }
  return { ok: true, source: 'local', provider: 'model-provider', model: r.model, data: parsed, image_count: sent.length, images_capped: capped || undefined, filename };
}

/**
 * 解析实际执行顺序（最多返回 2 条）
 * @returns {Array<'cloud'|'local'>}
 */
function resolveOrder(prefer, st, globalPriority) {
  const p = prefer || globalPriority;
  if (p === 'cloud-only')  return st.cloud ? ['cloud'] : [];
  if (p === 'local-only')  return st.local ? ['local'] : [];
  if (p === 'local-first') return st.local ? (st.cloud ? ['local', 'cloud'] : ['local']) : (st.cloud ? ['cloud'] : []);
  // cloud-first（默认）
  return st.cloud ? (st.local ? ['cloud', 'local'] : ['cloud']) : (st.local ? ['local'] : []);
}

/* 直接重新导出，保持 service.js 现有调用兼容 */
function toClaimItems(data)  { return supabaseLlm.toClaimItems(data); }
function toInduced(data, m)  { return supabaseLlm.toInduced(data, m); }

function capabilities() {
  const st = channelStatus();
  return {
    ok: true,
    module: 'llm-adapter',
    version: '1.0',
    priority: getPriority(),
    channels: {
      cloud: {
        available: st.cloud,
        provider: 'supabase-edge',
        functions: [supabaseLlm.FN_READ, supabaseLlm.FN_EXTRACT],
        key_source: '云端 system_config（llm_api_base / llm_api_key / llm_model）',
      },
      local: {
        available: st.local,
        provider: 'openai-compatible',
        binding: modelProvider.configured() ? modelProvider.capabilities().binding : 'none',
        key_source: 'env（LLM_BASE_URL / LLM_API_KEY / LLM_MODEL）或 registerProvider 注入',
      },
    },
    priority_env: PRIORITY_KEY,
    note: 'cloud-first 默认；TOWER_LLM_PRIORITY 可切换；opts.prefer 单次覆盖',
  };
}

module.exports = {
  VERSION: '1.0',
  getPriority,
  channelStatus,
  capabilities,
  readRequirement,
  extractDocument,
  extractVisionDocument,
  toClaimItems,
  toInduced,
};
