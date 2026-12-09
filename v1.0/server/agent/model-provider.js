/* =====================================================================
 * server/agent/model-provider.js — 通用模型能力接口（当前不绑定具体实现）
 * ---------------------------------------------------------------------
 * 设计目标：模型由「计算方」自行研发并导入其 OpenAI 接口。
 *   · 本模块只认 OpenAI-compatible 的 /chat/completions 契约，
 *     不内置、不假定、不硬编码任何厂商 / 模型 / 权重 / 密钥。
 *   · 计算方有两种接入方式（都不需要改本应用其它代码）：
 *       ① 在本地 .env 填 LLM_BASE_URL / LLM_MODEL / LLM_API_KEY；
 *       ② 在进程内 registerProvider('自研模型', impl) 注入自研实现。
 *   · 未配置 / 未注入时显式返回 MODEL_NOT_CONFIGURED，绝不伪造模型输出。
 *     此时 Agent 仍会执行完整的 Node 真实函数链（确定性基线），
 *     归纳结果标注 induction_mode='deterministic_baseline'。
 *
 * 这是「应用整体是壳子、NODE 计算作为强约束层」的第一层：
 * 模型只提供归纳与措辞，任何数值结论都必须经 server/agent/constraint.js
 * 用真实力学内核复算后才能进入最终输出。
 * ===================================================================== */
'use strict';
const { str, int } = require('./env.js');
const defaultLlm = require('./default-llm.js');

const VERSION = '2026-11-29.2';

/* 外部注入的自研实现：name → async (payload, ctx) => OpenAI-shaped response */
const PROVIDERS = Object.create(null);
let ACTIVE_PROVIDER = null;

function registerProvider(name, impl) {
  if (!name || typeof impl !== 'function') throw new Error('registerProvider 需要 (name, async impl)');
  PROVIDERS[String(name)] = impl;
  ACTIVE_PROVIDER = String(name);
  return { ok: true, registered: String(name) };
}
function unregisterProvider(name) {
  if (name && PROVIDERS[name]) delete PROVIDERS[name];
  if (ACTIVE_PROVIDER === name) ACTIVE_PROVIDER = null;
}

function cfg() {
  return {
    base_url: str('LLM_BASE_URL', '').replace(/\/+$/, ''),
    model: str('LLM_MODEL', ''),
    vision_model: str('LLM_VISION_MODEL', ''),   /* 可选：多模态图片通道专用模型；缺省用 LLM_MODEL（模型自身支持图片即可） */
    api_key: str('LLM_API_KEY', ''),
    timeout_ms: int('LLM_TIMEOUT_MS', 30000),
    max_tokens: int('LLM_MAX_TOKENS', 4096),
    temperature: Number(str('LLM_TEMPERATURE', '0.2')) || 0.2,
  };
}

function configured() {
  if (ACTIVE_PROVIDER && PROVIDERS[ACTIVE_PROVIDER]) return true;
  if (cfg().base_url && cfg().model) return true;
  /* 静态模式：本地非对称密文解包；dynamic 模式：只要启用且网关端点存在就算"可配置"（实际可达性在 chat 时在线检测） */
  if (defaultLlm.enabled() && defaultLlm.mode() === 'dynamic') return !!defaultLlm.gatewayBase();
  return !!defaultLlm.unpackedStatic();
}

/** 生效中的模型来源：注入 > 用户 .env > 默认 LLM 解包 > 无（同步快速判断，不在线检测） */
function activeSource() {
  if (ACTIVE_PROVIDER && PROVIDERS[ACTIVE_PROVIDER]) return 'injected-provider';
  const c = cfg();
  if (c.base_url && c.model) return 'env-openai-compatible';
  if (defaultLlm.enabled() && defaultLlm.mode() === 'dynamic') return defaultLlm.gatewayBase() ? 'default-llm-gateway' : 'none';
  if (defaultLlm.unpackedStatic()) return 'default-llm';
  return 'none';
}

/** 实际用于调用的凭据（异步）：注入/用户 env 优先；都没有才落默认 LLM。
 * dynamic 模式：在线检测网关，可达才返回（api_key 留空，发请求时由 Authorization 注入 VK），不可达返回 null → 主链走规则基线。 */
async function effectiveCfg() {
  const c = cfg();
  if ((c.base_url && c.model) || (ACTIVE_PROVIDER && PROVIDERS[ACTIVE_PROVIDER])) return c;
  const d = await defaultLlm.unpacked();
  return d ? { base_url: d.base_url, model: d.model, api_key: d.api_key,
    timeout_ms: c.timeout_ms, max_tokens: c.max_tokens, temperature: c.temperature,
    _source: d.dynamic ? 'default-llm-gateway' : 'default-llm', dynamic: !!d.dynamic } : c;
}

/** 对外能力描述：只回显「是否配置 / 接口形态」，绝不回显密钥真值。 */
function capabilities() {
  const c = cfg();
  const injected = !!(ACTIVE_PROVIDER && PROVIDERS[ACTIVE_PROVIDER]);
  return {
    ok: true,
    kind: 'openai-compatible-chat-completions',
    version: VERSION,
    configured: configured(),
    binding: injected ? 'injected-provider' : activeSource(),
    injected_provider: injected ? ACTIVE_PROVIDER : null,
    base_url: c.base_url ? c.base_url : '<not configured>',
    model: c.model ? c.model : '<not configured>',
    vision_model: c.vision_model ? c.vision_model : ('缺省同 model（模型需自身支持多模态）'),
    api_key_loaded: !!c.api_key,
    default_llm: defaultLlm.capabilities(),
    timeout_ms: c.timeout_ms,
    max_tokens: c.max_tokens,
    supports: ['chat', 'json_object', 'tool_calls'],
    binding_contract: {
      endpoint: '{base_url}/chat/completions',
      request: { model: 'string', messages: '[{role,content}]', tools: 'optional', response_format: 'optional' },
      response: { choices: '[{message:{content,tool_calls}}]', usage: 'optional' },
      inject: 'registerProvider(name, async (payload, ctx) => OpenAI-shaped response)',
    },
    note: '模型由计算方自行研发并导入其 OpenAI 接口；当前不绑定具体实现。未配置时不伪造输出，Node 真实函数链照常执行。',
  };
}

function endpoint(c) { return c.base_url + '/chat/completions'; }

function timeoutSignal(ms) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms);
  return { signal: ac.signal, cancel: () => clearTimeout(t) };
}

/**
 * 统一调用入口。
 * @param {Array} messages  [{role:'system'|'user'|'assistant'|'tool', content:string}]
 * @param {Object} opts     {tools, tool_choice, response_format, temperature, max_tokens, timeout_ms}
 * @returns {Promise<{ok, content, tool_calls, raw, usage, provider, model}|{ok:false, code, error}>}
 */
async function chat(messages, opts) {
  opts = opts || {};
  if (!Array.isArray(messages) || !messages.length) return { ok: false, code: 'EMPTY_MESSAGES', error: 'messages 为空' };
  if (!configured()) return { ok: false, code: 'MODEL_NOT_CONFIGURED', error: '模型能力接口未配置（LLM_BASE_URL / LLM_MODEL，或 registerProvider）' };

  const c = await effectiveCfg();
  if (!c || !(c.base_url && c.model)) {
    /* dynamic 模式下网关不可达 / static 模式无解包：默认通道退场，不伪造 */
    return { ok: false, code: 'MODEL_UNAVAILABLE', error: '默认 LLM 通道不可用（网关未通过在线检测或未配静态资产），主链走规则基线' };
  }
  const payload = {
    model: opts.model || c.model,
    messages: messages,
    temperature: opts.temperature != null ? opts.temperature : c.temperature,
    max_tokens: opts.max_tokens || c.max_tokens,
  };
  if (opts.tools) payload.tools = opts.tools;
  if (opts.tool_choice) payload.tool_choice = opts.tool_choice;
  if (opts.response_format) payload.response_format = opts.response_format;

  const injected = ACTIVE_PROVIDER && PROVIDERS[ACTIVE_PROVIDER];
  if (injected) {
    try {
      const raw = await PROVIDERS[ACTIVE_PROVIDER](payload, { cfg: c, version: VERSION });
      return normalize(raw, ACTIVE_PROVIDER, c.model);
    } catch (e) {
      return { ok: false, code: 'PROVIDER_ERROR', error: e.message, provider: ACTIVE_PROVIDER };
    }
  }

  const headers = { 'Content-Type': 'application/json' };
  /* dynamic 模式（default-llm-gateway）：api_key 留空，VK 由环境变量 TOWER_DEFAULT_VK 注入
   * （密钥不落仓库/本地文件，部署时注入）；静态模式用解包出的 api_key。 */
  const keyForAuth = c.api_key || (c.dynamic ? str('TOWER_DEFAULT_VK', '') : '');
  if (keyForAuth) headers['Authorization'] = 'Bearer ' + keyForAuth;
  const provName = c._source === 'default-llm-gateway' ? 'default-llm-gateway'
    : (c._source === 'default-llm' ? 'default-llm' : 'env-openai-compatible');
  /* 失败重试 + 指数退避（官方 SDK 默认能力，此处自补）：
   * 可重试 = 网络不可达 / 超时 / 5xx / 429（限流）；4xx（除 429）是请求本身问题，不重试。
   * retries 默认 2；退避 500ms·1000ms… + 随机抖动，避免惊群。 */
  const retries = Math.max(0, Number(opts.retries != null ? opts.retries : 2));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const isRetryable = (status) => status == null || status === 429 || status >= 500;
  let last = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const to = timeoutSignal(opts.timeout_ms || c.timeout_ms);
    try {
      const res = await fetch(endpoint(c), { method: 'POST', headers, body: JSON.stringify(payload), signal: to.signal });
      const text = await res.text();
      let raw = null;
      try { raw = JSON.parse(text); } catch { raw = { parse_error: text.slice(0, 500) }; }
      to.cancel();
      if (!res.ok) {
        last = { ok: false, code: 'MODEL_HTTP_' + res.status, status: res.status,
          error: (raw && raw.error && raw.error.message) || text.slice(0, 300), provider: provName, model: c.model };
        if (!isRetryable(res.status) || attempt === retries) return last;
      } else {
        return normalize(raw, provName, c.model);
      }
    } catch (e) {
      to.cancel();
      const aborted = e && (e.name === 'AbortError' || /abort/i.test(String(e.message || '')));
      last = { ok: false, code: aborted ? 'MODEL_TIMEOUT' : 'MODEL_UNREACHABLE', error: e.message,
        provider: provName, model: c.model, status: null };
      if (attempt === retries) return last;
    }
    await sleep(500 * Math.pow(2, attempt) + Math.floor(Math.random() * 250));
  }
  return last || { ok: false, code: 'MODEL_ERROR', error: 'LLM 调用失败' };
}

function normalize(raw, provider, model) {
  const msg = raw && raw.choices && raw.choices[0] && raw.choices[0].message ? raw.choices[0].message : {};
  let tool_calls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
  return {
    ok: true,
    content: typeof msg.content === 'string' ? msg.content : (msg.content == null ? '' : JSON.stringify(msg.content)),
    tool_calls: tool_calls,
    raw: raw,
    usage: raw && raw.usage ? raw.usage : null,
    provider: provider,
    model: (raw && raw.model) || model,
  };
}

module.exports = {
  VERSION, cfg, configured, capabilities, chat,
  registerProvider, unregisterProvider, providers: PROVIDERS,
  activeSource, effectiveCfg,
};
