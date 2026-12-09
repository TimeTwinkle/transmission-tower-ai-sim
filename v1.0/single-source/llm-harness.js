/* =====================================================================
 * single-source/llm-harness.js — 前端 LLM harness（三段 + tool-loop，零框架）
 * ---------------------------------------------------------------------
 * 目的：把「模型接入」从纯壳子升级到前端可用的三段（对齐 Node 侧 deepagent.js /
 *       model-provider.js / llm-adapter.js 的能力形态），业务据此真调 LLM。
 *
 * 三段（对应 Node 侧同名能力，浏览器化、零第三方依赖）：
 *   段1 配模型  setModel({base_url,model,api_key,...})  OpenAI 兼容 /chat/completions
 *                支持两种 provider：'openai'（前端自填直连）；密钥可存 localStorage（可选）
 *   段2 harness createLoop({system,tools,plan,maxSteps,verifier})
 *                plan(模型列 todos，否则本地既定顺序) → 逐个 act(本地工具) → observe(trace)
 *                → verifier(兜底强约束) → 收敛。全程留 trace。
 *   段3 调用    chat(messages,opts)  断云/超时/非JSON 一律 {ok:false,code}，绝不伪造输出
 *
 * 红线（以完成任务为前提 · 路由/通道切换绝不卡任务）：
 *   · 模型只负责「选哪个工具、怎么措辞」；数值一律由 tools（本地内核/规则基线）算出。
 *   · 未配模型 / 模型断云 / 超时 / 输出非 JSON → 自动回落本地既定 plan + 规则基线，
 *     并在结果上打 induction_mode 标签（llm_planned / deterministic_baseline / model_failed_deterministic_baseline），
 *     任务照常跑完，不静默、不断链。
 *   · tools 里可注册「云端 tower-* 工具」（经 supabase-adapter sbPost），实现 H 型并行：
 *     LLM 编排走前端模型，工具执行走本地内核 + 可选云端，任一路断都有兜底。
 * ===================================================================== */
(function (G) {
  'use strict';
  var MODEL_KEY = 'llm_harness_model_v1';
  var VERSION = '2026-12-02.1';

  /* ---------- 段1 配模型 ---------- */
  function loadModel() {
    try { var s = G.localStorage.getItem(MODEL_KEY); return s ? JSON.parse(s) : null; } catch (e) { return null; }
  }
  var MODEL = Object.assign({
    provider: 'server',         // 默认「服务端 LLM 代理」：走 /api/agent/llm，密钥只在服务端，前端不持密钥
    base_url: '',               // 仅 provider==='openai'（自研本地直连，有密钥暴露面）时使用
    model: '',
    api_key: '',               // 仅 openai 直连用；server 模式忽略前端 api_key（安全）
    timeout_ms: 30000,
    max_tokens: 4096,
    temperature: 0.2,
  }, loadModel() || {});

  function setModel(cfg, opts) {
    cfg = cfg || {};
    MODEL = Object.assign(MODEL, cfg);
    // 密钥默认只在内存；opts.persistKey 才落 localStorage（避免明文长期存盘）
    if (opts && opts.persistKey) {
      try {
        var store = loadModel() || {};
        store.base_url = MODEL.base_url; store.model = MODEL.model; store.provider = MODEL.provider;
        store.timeout_ms = MODEL.timeout_ms; store.max_tokens = MODEL.max_tokens; store.temperature = MODEL.temperature;
        if (MODEL.api_key) store.api_key = MODEL.api_key;
        G.localStorage.setItem(MODEL_KEY, JSON.stringify(store));
      } catch (e) {}
    }
    return { ok: true, configured: isConfigured() };
  }
  function isConfigured() {
    if (MODEL.provider === 'server') return true; // 服务端代理恒可用（服务端决定是否真有模型）
    return MODEL.provider === 'openai' && !!MODEL.base_url && !!MODEL.model;
  }

  /* ---------- 段3 LLM 调用（OpenAI 兼容，支持 tools / response_format） ---------- */
  function timeoutSignal(ms) {
    var ac = new G.AbortController();
    var t = setTimeout(function () { ac.abort(); }, ms);
    return { signal: ac.signal, cancel: function () { clearTimeout(t); } };
  }
  async function chat(messages, opts) {
    opts = opts || {};
    if (!Array.isArray(messages) || !messages.length) return { ok: false, code: 'EMPTY_MESSAGES', error: 'messages 为空' };
    if (!isConfigured()) return { ok: false, code: 'MODEL_NOT_CONFIGURED', error: '模型未配置' };
    /* 默认服务端代理（provider==='server'）：LLM 请求发到自家 /api/agent/llm（Node 侧持密钥 + 重试），
       前端不持有/发送 LLM 密钥，消除浏览器直连 LLM 的密钥暴露面。 */
    if (MODEL.provider === 'server') {
      var toS = timeoutSignal(opts.timeout_ms || MODEL.timeout_ms);
      try {
        var bodyS = { messages: messages,
          temperature: opts.temperature != null ? opts.temperature : MODEL.temperature,
          max_tokens: opts.max_tokens || MODEL.max_tokens,
          timeout_ms: opts.timeout_ms || MODEL.timeout_ms, retries: opts.retries };
        if (opts.tools) bodyS.tools = opts.tools;
        if (opts.tool_choice) bodyS.tool_choice = opts.tool_choice;
        if (opts.response_format) bodyS.response_format = opts.response_format;
        var resS = await G.fetch('/api/agent/llm', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(bodyS), signal: toS.signal });
        var rjS = await resS.json().catch(function () { return {}; });
        if (!resS.ok) return { ok: false, code: 'LLM_PROXY_HTTP_' + resS.status, error: (rjS && rjS.error) || ('HTTP ' + resS.status) };
        return rjS; // 服务端 modelProvider.chat 返回（ok/content/tool_calls/code）
      } catch (eS) {
        var abS = eS && (eS.name === 'AbortError' || /abort/i.test(String(eS.message || '')));
        return { ok: false, code: abS ? 'MODEL_TIMEOUT' : 'MODEL_UNREACHABLE', error: String(eS.message || eS) };
      } finally { toS.cancel(); }
    }
    /* provider==='openai'：前端自研本地直连（密钥暴露面已知，仅限本地场景） */
    var payload = {
      model: MODEL.model,
      messages: messages,
      temperature: opts.temperature != null ? opts.temperature : MODEL.temperature,
      max_tokens: opts.max_tokens || MODEL.max_tokens,
    };
    if (opts.tools) payload.tools = opts.tools;
    if (opts.tool_choice) payload.tool_choice = opts.tool_choice;
    if (opts.response_format) payload.response_format = opts.response_format;
    var headers = { 'Content-Type': 'application/json' };
    if (MODEL.api_key) headers['Authorization'] = 'Bearer ' + MODEL.api_key;
    var to = timeoutSignal(opts.timeout_ms || MODEL.timeout_ms);
    try {
      var url = String(MODEL.base_url).replace(/\/+$/, '');
      if (!/\/chat\/completions$/.test(url)) url += '/chat/completions';
      var res = await G.fetch(url, { method: 'POST', headers: headers, body: JSON.stringify(payload), signal: to.signal });
      var text = await res.text();
      var raw = null; try { raw = JSON.parse(text); } catch (e) { raw = { parse_error: text.slice(0, 400) }; }
      if (!res.ok) return { ok: false, code: 'MODEL_HTTP_' + res.status, error: (raw && raw.error && raw.error.message) || text.slice(0, 300) };
      var msg = (raw.choices && raw.choices[0] && raw.choices[0].message) || {};
      return {
        ok: true,
        content: typeof msg.content === 'string' ? msg.content : (msg.content == null ? '' : JSON.stringify(msg.content)),
        tool_calls: Array.isArray(msg.tool_calls) ? msg.tool_calls : [],
        raw: raw, usage: raw.usage || null, model: raw.model || MODEL.model,
      };
    } catch (e) {
      var aborted = e && (e.name === 'AbortError' || /abort/i.test(String(e.message || '')));
      return { ok: false, code: aborted ? 'MODEL_TIMEOUT' : 'MODEL_UNREACHABLE', error: String(e.message || e) };
    } finally { to.cancel(); }
  }

  /* ---------- 段2 harness：plan → act → observe → verify → 收敛 ---------- */
  function nowMs(a) { try { return Math.round(Number((G.performance && performance.now ? performance.now() : Date.now()) - a) ); } catch (e) { return 0; } }
  function start() { try { return (G.performance && performance.now) ? performance.now() : Date.now(); } catch (e) { return 0; } }

  function summarize(name, out) {
    if (!out || typeof out !== 'object') return String(out || '').slice(0, 160);
    return name + ' → ' + Object.keys(out).slice(0, 8).join(',');
  }

  /**
   * 创建 harness。
   * @param opt {system, tools:{name:{description,run:async(args,workspace)}}, plan:[工具名], maxSteps, verifier:(workspace)=>res}
   * 兜底：模型不可用/断云 → 用 plan（本地既定顺序）执行 tools + verifier，任务必达。
   */
  function createLoop(opt) {
    opt = opt || {};
    var system = opt.system || '';
    var tools = opt.tools || {};
    var verifier = typeof opt.verifier === 'function' ? opt.verifier : null;
    var defaultPlan = Array.isArray(opt.plan) ? opt.plan.slice() : Object.keys(tools);
    var maxSteps = opt.maxSteps || 10;

    /** 计划：模型可用则让它列 todos；否则本地既定顺序（不伪造）。 */
    async function plan(goal, context) {
      if (isConfigured()) {
        var names = Object.keys(tools);
        var r = await chat([
          { role: 'system', content: system },
          { role: 'user', content: '目标：' + goal + '\n可用工具（只能从中选）：' + names.join(', ') +
            '\n请输出严格 JSON：{"todos":["工具名",...],"reason":"一句话"}。只输出 JSON。\n上下文：' + JSON.stringify(context || {}).slice(0, 4000) },
        ], { response_format: { type: 'json_object' }, temperature: 0, timeout_ms: 20000 });
        if (r.ok) {
          try {
            var j = JSON.parse(r.content);
            var todos = (j.todos || []).map(String).filter(function (n) { return tools[n]; });
            if (todos.length) return { todos: todos, source: 'model', reason: j.reason || '', model: r.model };
          } catch (e) { /* 落到默认计划 */ }
        }
      }
      return { todos: defaultPlan.slice(0, maxSteps), source: 'node_default', reason: '模型未配置/断云/未返回合法计划，按本地既定顺序执行真实工具链', model: null };
    }

    async function act(name, args, workspace, step) {
      if (!tools[name]) return { step: step, tool: name, ok: false, error: '未注册的工具' };
      try {
        var out = await tools[name].run(args || {}, workspace);
        return { step: step, tool: name, ok: out && out.ok !== false, ms: 0, summary: summarize(name, out), error: out && out.error ? out.error : null };
      } catch (e) {
        return { step: step, tool: name, ok: false, error: e && e.message ? e.message : String(e) };
      }
    }

    /** 主循环：任一 tool 失败不静默吞掉（记 trace 继续），最终由 verifier 兜底判定。 */
    async function run(input) {
      input = input || {};
      var goal = input.goal || '分析计算书并归纳通用输电塔建模范式';
      var workspace = Object.create(null);
      var t0 = start();
      var p = await plan(goal, input.context);
      var trace = [];
      var todos = p.todos.slice(0, maxSteps);
      for (var i = 0; i < todos.length; i++) {
        var name = todos[i];
        var rec = await act(name, Object.assign({}, input.args || {}, { workspace: workspace, goal: goal, step: i + 1 }), workspace, i + 1);
        trace.push(rec);
        workspace['__t_' + name] = rec;
      }
      var verification = null;
      if (verifier) {
        try { verification = await verifier(workspace); } catch (e) { verification = { ok: false, error: e.message }; }
        trace.push({ step: todos.length + 1, tool: 'verify', ok: verification && verification.ok !== false, summary: '兜底校验' });
      }
      var ok = verification ? verification.ok !== false : trace.every(function (x) { return x.ok; });
      var mode = !ok && p.source === 'node_default' ? 'model_failed_deterministic_baseline'
        : (p.source === 'model' ? 'llm_planned' : 'deterministic_baseline');
      return {
        ok: ok, goal: goal,
        plan: { todos: todos, source: p.source, reason: p.reason, model: p.model },
        trace: trace, workspace: workspace, verification: verification,
        induction_mode: mode,
        elapsed_ms: nowMs(t0),
        orchestration: 'plan → act(本地真实工具) → observe → verify(兜底) → 收敛（前端 harness，零依赖）',
      };
    }

    return { VERSION: VERSION, system: system, tools: tools, plan: plan, run: run, maxSteps: maxSteps };
  }

  function capabilities() {
    return {
      ok: true, module: 'llm-harness', version: VERSION,
      configured: isConfigured(),
      provider: MODEL.provider,
      base_url: MODEL.base_url || '<not configured>',
      model: MODEL.model || '<not configured>',
      api_key_loaded: !!MODEL.api_key,
      note: '未配置时 createLoop 自动回落本地既定 plan + 规则基线并打标，任务照常完成；数值以工具（本地内核）为准。',
    };
  }

  var LlmHarness = { VERSION: VERSION, setModel: setModel, isConfigured: isConfigured, chat: chat, createLoop: createLoop, capabilities: capabilities };
  G.LlmHarness = LlmHarness;
  if (typeof module !== 'undefined' && module.exports) module.exports = LlmHarness;
})(typeof globalThis !== 'undefined' ? globalThis : this);
