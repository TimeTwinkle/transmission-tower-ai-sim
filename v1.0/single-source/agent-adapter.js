/* =====================================================================
 * single-source/agent-adapter.js — 前端集中能力模块（UMD 同构）
 * ---------------------------------------------------------------------
 * 与上轮 supabase-adapter.js 同一套做法：浏览器挂 window.TowerAgent，
 * Node 可 require。四页由 tools/sync-agent-module.js 幂等内联同一份。
 *
 * 职责边界（应用整体是壳子）：
 *   · 本模块只负责发起 /api/agent/* 与规范化返回，不做任何计算、归纳、
 *     判据判定或数值兜底；这些都由 server/agent/service.js 的 NODE 强约束层执行。
 *   · 模型 / 图片解析能力只留接口，密钥不下发浏览器；本模块不持有任何密钥。
 *   · 「Node 范式」下直发同源 /api/*；「Supabase 范式」下这些端点属于
 *     Node-only，显式给出切换提示，不静默失败、不假装算过。
 * ===================================================================== */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory(root);
  else root.TowerAgent = factory(root);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (G) {
  'use strict';

  var VERSION = '2026-11-29.1';

  /* 与 server/agent/service.js 的 handle() 端点一一对应（同步脚本会校验） */
  var API = {
    capabilities: '/api/agent/capabilities',
    paradigm: '/api/agent/paradigm',
    analyze: '/api/agent/analyze',
    induce: '/api/agent/induce'
  };

  function backend() { return (G && G.__BACKEND__) || 'node'; }

  function nodeRequired() {
    return { ok: false, code: 'NODE_REQUIRED', error: '该分析由本地 NODE 强约束层执行，请切换到 Node 内核后再试' };
  }

  function request(path, opts) {
    opts = opts || {};
    if (path.indexOf('/api/agent/') === 0 && backend() === 'supabase') {
      return Promise.resolve(Object.assign(nodeRequired(), { ms: 0, data: null }));
    }
    var init = { method: opts.method || 'GET' };
    if (opts.body) {
      init.method = 'POST';
      init.headers = { 'Content-Type': 'application/json' };
      init.body = JSON.stringify(opts.body);
    }
    var f = (G && G.fetch) ? G.fetch : (typeof fetch !== 'undefined' ? fetch : null);
    if (!f) return Promise.resolve({ ok: false, code: 'NO_FETCH', error: '当前环境无 fetch', ms: 0, data: null });
    var t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    return f(path, init).then(function (res) {
      return res.text().then(function (txt) {
        var d = null;
        try { d = JSON.parse(txt); } catch { d = { parse_error: txt.slice(0, 300) }; }
        return { ok: res.ok && d && d.ok !== false, status: res.status, data: d, ms: Math.round(((typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now()) - t0), error: (d && d.error) || null };
      });
    }).catch(function (e) {
      return { ok: false, code: 'NETWORK', error: e.message, ms: 0, data: null };
    });
  }

  function capabilities() { return request(API.capabilities); }
  function paradigm() { return request(API.paradigm); }
  function analyze(payload) { return request(API.analyze, { method: 'POST', body: payload || {} }); }
  function induce(payload) { return request(API.induce, { method: 'POST', body: payload || {} }); }

  /* 文件 → base64（浏览器端只做编码，不做解析；解析在 Node 侧完成） */
  function fileToBase64(file) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () {
        var s = String(fr.result || '');
        var i = s.indexOf(',');
        resolve(i >= 0 ? s.slice(i + 1) : s);
      };
      fr.onerror = function () { reject(new Error('文件读取失败')); };
      fr.readAsDataURL(file);
    });
  }

  return {
    VERSION: VERSION, API: API, backend: backend, request: request,
    capabilities: capabilities, paradigm: paradigm, analyze: analyze, induce: induce,
    fileToBase64: fileToBase64,
    note: '前端只发起调用与呈现；计算、归纳、判据复算全部由 NODE 强约束层执行。'
  };
});
