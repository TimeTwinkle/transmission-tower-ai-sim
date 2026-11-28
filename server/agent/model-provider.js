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

const VERSION = '2026-11-29.1';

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
    api_key: str('LLM_API_KEY', ''),
    timeout_ms: int('LLM_TIMEOUT_MS', 30000),
    max_tokens: int('LLM_MAX_TOKENS', 4096),
    temperature: Number(str('LLM_TEMPERATURE', '0.2')) || 0.2,
  };
}

function configured() {
  if (ACTIVE_PROVIDER && PROVIDERS[ACTIVE_PROVIDER]) return true;
  const c = cfg();
  return !!(c.base_url && c.model);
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
    binding: injected ? 'injected-provider' : (configured() ? 'env-openai-compatible' : 'none'),
    injected_provider: injected ? ACTIVE_PROVIDER : null,
    base_url: c.base_url ? c.base_url : '<not configured>',
    model: c.model ? c.model : '<not configured>',
    api_key_loaded: !!c.api_key,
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

  const c = cfg();
  const payload = {
    model: c.model,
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
  if (c.api_key) headers['Authorization'] = 'Bearer ' + c.api_key;
  const to = timeoutSignal(opts.timeout_ms || c.timeout_ms);
  try {
    const res = await fetch(endpoint(c), { method: 'POST', headers, body: JSON.stringify(payload), signal: to.signal });
    const text = await res.text();
    let raw = null;
    try { raw = JSON.parse(text); } catch { raw = { parse_error: text.slice(0, 500) }; }
    if (!res.ok) {
      return { ok: false, code: 'MODEL_HTTP_' + res.status, error: (raw && raw.error && raw.error.message) || text.slice(0, 300), provider: 'env-openai-compatible', model: c.model };
    }
    return normalize(raw, 'env-openai-compatible', c.model);
  } catch (e) {
    const aborted = e && (e.name === 'AbortError' || /abort/i.test(e.message || ''));
    return { ok: false, code: aborted ? 'MODEL_TIMEOUT' : 'MODEL_UNREACHABLE', error: e.message, provider: 'env-openai-compatible', model: c.model };
  } finally { to.cancel(); }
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
};
