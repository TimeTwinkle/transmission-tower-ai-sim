/* shim.js — 离线内核桥：拦截所有 /api/* fetch，就地用 window.Engine 回答。
 * 让原始前端页面零改动即可在纯静态托管下运行。
 */
(function(){
  'use strict';
  const E = window.Engine;
  if(!E){ console.error('[shim] Engine 未加载'); return; }

  const jsonResponse = (data,status) => new Response(JSON.stringify(data), {
    status: status||200, headers: {'Content-Type':'application/json; charset=utf-8'}
  });

  async function route(url, init){
    const u = new URL(url, location.href);
    let p = u.pathname;
    try { p = decodeURIComponent(p); } catch(e){}
    p = p.trim();
    const method = (init && init.method || 'GET').toUpperCase();
    let body = {};
    if(init && init.body){
      try { body = JSON.parse(init.body); } catch(e){ body = {}; }
    }

    // GET
    if(method === 'GET'){
      if(p === '/api/health' || p.endsWith('/api/health')) return jsonResponse(E.health());
      if(p === '/api/schema' || p.endsWith('/api/schema')) return jsonResponse(E.schema());
      if(p === '/api/product' || p.endsWith('/api/product')) return jsonResponse({ product:{}, terms:{}, criteria_labels:{} });
      if(p === '/api/baseline' || p.endsWith('/api/baseline')) return jsonResponse(E.baseline());
      if(p === '/api/template/tower' || p.endsWith('/api/template/tower')) return jsonResponse(E.templateTower());
      if(p === '/api/requirement/builtin' || p.endsWith('/api/requirement/builtin')) return jsonResponse(E.builtin());
      if(p === '/api/py/engines' || p.endsWith('/api/py/engines')) return jsonResponse({ engines:[
        {id:'FormulaEngine',available:true,note:'内置公式内核，浏览器端零依赖'},
        {id:'PyNite',available:false,note:'需独立后端'},
        {id:'MIDAS',available:false,note:'使用端授权，非内置'}] });
    }

    // POST
    if(method === 'POST'){
      if(p === '/api/requirement/read' || p.endsWith('/api/requirement/read')){
        if(!body.text || !body.text.trim()) return jsonResponse({ok:false,error:'要求文本为空'},400);
        return jsonResponse(E.readRequirement(body.text, body.name));
      }
      if(p === '/api/intake/extract' || p.endsWith('/api/intake/extract')){
        return jsonResponse(E.intakeExtract(body.filename, body.base64));
      }
      if(p === '/api/parse/cad' || p.endsWith('/api/parse/cad')){
        return jsonResponse(E.parseCad(body.text, body.filename));
      }
      if(p === '/api/parse/design-book' || p.endsWith('/api/parse/design-book')){
        return jsonResponse(E.parseDesignBook(body.text, body.filename));
      }
      if(p === '/api/design/simulate' || p.endsWith('/api/design/simulate')){
        const r = E.simulateCanvas(body);
        return jsonResponse(r, r.ok ? 200 : 400);
      }
      if(p === '/api/solve' || p.endsWith('/api/solve')){
        const r = E.solve(body);
        return jsonResponse(r, r.error ? 400 : 200);
      }
      if(p === '/api/solve/all' || p.endsWith('/api/solve/all')){
        return jsonResponse(E.solveAll(body));
      }
    }

    return jsonResponse({error:'未知 API（离线内核）',path:p},404);
  }

  const origFetch = window.fetch.bind(window);
  window.fetch = function(input, init){
    try {
      const url = (typeof input === 'string') ? input : (input && input.url);
      if(url && (url.indexOf('/api/') !== -1)) return route(url, init);
    } catch(e){}
    return origFetch(input, init);
  };
  window.__OFFLINE_ENGINE__ = true;
})();
