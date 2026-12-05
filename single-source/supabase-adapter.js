/* =====================================================================
 * supabase-adapter.js — 集中式 Supabase 适配模块（唯一真源 · 前端/Node 同构）
 * ---------------------------------------------------------------------
 * 背景：资料库「输电塔」文件夹下由云端端迭代完成的 Supabase 前端逻辑，
 *       过去散落在 index/design/generator/reader 四页各自的内联副本里，
 *       导致「修一处不等于全修好 / 本地与线上三端行为分叉」。
 *       本模块把这些函数集中到一处，四页由 tools/sync-supabase-module.js
 *       内联同步；Node 端由 server/supabase-bridge.js 直接 require 同一份源码。
 *
 * 迁移自资料站已验证成果：
 *   · v2 数据驱动契约：schema_version 2.0 / structure.preset / criteria 外部注入
 *   · toV2()：design_variables→design_basis、臂长补全、判据六条注入、material/loads 补全
 *   · v22 normalizeCriteria()：顶层 criteria[] ↔ criteria_config.criteria[] 双向兼容
 *   · tower-read v8：结果主键铺顶层 + constraints.dims 规范化 {items,count}
 *   · tower-intake 文件分类：文本直读 / 文档整文件通道 / 图片逐页通道（DXF 不再误进 OCR）
 *   · tower-parse-cad 直连、tower-extract 规则+LLM 合并兜底、map-to-model 完整契约
 *   · 探测误报修复：8s 超时 + 900ms 后重试一次，连续两次失败才判定真断连
 *
 * 密钥分层（强制）：
 *   · 前端公开密钥（publishable / legacy anon）可写在本模块、可入库，受网关/RLS 约束；
 *     当前 tower-* Edge Functions 为 --no-verify-jwt 零密钥直调，默认不发送任何密钥。
 *   · 服务端敏感密钥（sb_secret_* / service_role）严禁写入本文件、严禁下发浏览器、
 *     严禁入库；仅由 server/supabase-bridge.js 从本地 .env 读取。
 *
 * 版本：2026-11-29.1
 * ===================================================================== */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory(root);
  else root.TowerSupabase = factory(root);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (G) {
  'use strict';

  var isBrowser = (typeof window !== 'undefined') && (typeof document !== 'undefined');
  var VERSION = '2026-11-29.1';

  /* ---------- 1. 配置：密钥分层 ---------- */
  var CFG = {
    project: 'personal-workbench',
    ref: 'rivhytrowwwdmdylghvn',
    region: 'ap-southeast-1',
    url: 'https://rivhytrowwwdmdylghvn.supabase.co',
    functionsBase: 'https://rivhytrowwwdmdylghvn.supabase.co/functions/v1/',
    /* 前端可用公开密钥：受网关 / RLS 约束，可安全出现在前端与仓库中 */
    publishableKey: 'sb_publishable_au6DRoQxHG_U4jlsXB_egA_gF7oenLU',
    /* legacy anon（sbp_ 格式）被 GitHub secret scanning 判定为
     * 「Supabase Personal Access Token」，Push Protection 会拒绝含它的提交。
     * 因此真实值严禁写入任何入库文件 / 前端源码，只由运行环境从本地 .env 注入。 */
    anonKey: '',
    /* 服务端敏感密钥：永远不在此赋值；由 Node 侧 setSecretKey() 从 .env 注入 */
    secretKey: null,
    expectVersion: 'data-driven-v2',
    probeTimeoutMs: 8000,
    probeRetryDelayMs: 900
  };

  function base() {
    var ov = (isBrowser && G.__SUPABASE_URL__) ? G.__SUPABASE_URL__ : (G.__SUPABASE_URL__ || null);
    return String(ov || CFG.functionsBase).replace(/\/+$/, '') + '/';
  }
  function setSecretKey(k) { CFG.secretKey = k || null; }   /* 仅 Node 侧调用 */
  function setAnonKey(k) { if (k) CFG.anonKey = String(k); } /* 从本地 .env / 宿主页面注入，不写死源码 */
  function setFunctionsBase(u) { if (u) CFG.functionsBase = String(u); }

  /* 认证头：默认 none（零密钥直调）；publishable / anon 为前端公开密钥；
   * server 仅在 Node 进程内使用 secretKey，绝不下发浏览器。
   * ⚠ 实测（2026-11-29）：Supabase 网关要求 apikey 与 Authorization 的 sb_ key 一致，
   *   给不同值会返回 401 {"message":"Conflicting API keys"}。
   *   因此统一只发 apikey 头，不混搭 Bearer，零密钥直调与服务端密钥均可 200。 */
  function authHeaders(mode, extra) {
    var h = { 'Content-Type': 'application/json' };
    if (mode === 'publishable') h['apikey'] = CFG.publishableKey;
    else if (mode === 'anon') h['apikey'] = CFG.anonKey;
    else if (mode === 'server' && CFG.secretKey) h['apikey'] = CFG.secretKey;
    if (extra) Object.keys(extra).forEach(function (k) { h[k] = extra[k]; });
    return h;
  }

  /* ---------- 2. v2 契约常量与 toV2() ---------- */
  var V2_SECTIONS = {
    '2x2': { b_mm: 2, h_mm: 2, A_mm2: 4, I_min_mm4: 1.333333 },
    '3x3': { b_mm: 3, h_mm: 3, A_mm2: 9, I_min_mm4: 6.75 },
    '6x1': { b_mm: 6, h_mm: 1, A_mm2: 6, I_min_mm4: 0.5 },
    bark_single: { b_mm: 20, h_mm: 0.2, A_mm2: 4, I_min_mm4: 0.013333 },
    bark_double: { b_mm: 20, h_mm: 0.35, A_mm2: 7, I_min_mm4: 0.071458 }
  };
  var LOAD_KG = {
    level1_4kg_sym: { kg_left: 2, kg_right: 2, hold_s: 10 },
    level2_6kg_asym: { kg_left: 4, kg_right: 2, hold_s: 10 },
    level3_12kg_sym: { kg_left: 6, kg_right: 6, hold_s: 10 }
  };
  /* v22 默认判据：线上内核零硬编码，判据必须由外部注入；这里仅作缺省注入，
   * 明确 source=llm / conclusive=false（未标定，不作结论），且允许任意条数覆盖。 */
  var DEFAULT_CRITERIA = [
    { id: 'C-1', name: '柱脚脱开', limit: 100, unit: 'N', pass: true, source: 'llm' },
    { id: 'C-2', name: '强度超限', limit: 60, unit: 'MPa', pass: true, source: 'llm' },
    { id: 'C-3', name: '压杆失稳', limit: 150, unit: '', pass: true, source: 'llm' },
    { id: 'C-4', name: '整体倾覆', limit: 1.5, unit: 'FS', pass: true, source: 'llm' },
    { id: 'C-5', name: '横担挠度', limit: 250, unit: '1/n', pass: true, source: 'llm' },
    { id: 'C-6', name: '胶接不足', limit: 2, unit: 'MPa', pass: true, source: 'llm' }
  ];

  function clone(o) { return JSON.parse(JSON.stringify(o == null ? {} : o)); }

  /* v22 判据兼容层：顶层 criteria[] (id/name/limit/unit/pass/source)
   * ↔ 内核原生 criteria_config.criteria[] (id/mechanism/capacity)。
   * 双向补齐，保证线上 core.mjs 与本地 Node 内核都能吃同一份 payload。 */
  function withCriteriaCompat(q0) {
    var q = q0;
    var top = Array.isArray(q.criteria) ? q.criteria : null;
    var cc = q.criteria_config || {};
    var nativeArr = Array.isArray(cc.criteria) ? cc.criteria : null;
    /* 只有原生判据（criteria_config.criteria）→ 提升为顶层 v22 格式 */
    if ((!top || !top.length) && nativeArr && nativeArr.length) {
      q.criteria = nativeArr.map(function (c, i) {
        return {
          id: c.id || ('C-' + (i + 1)), name: c.mechanism || c.name || c.id,
          mechanism: c.mechanism || c.name || c.id,
          capacity: c.capacity != null ? c.capacity : c.limit,
          limit: c.capacity != null ? c.capacity : c.limit,
          unit: c.unit, pass: c.pass, source: c.source || 'llm'
        };
      });
      top = q.criteria;
    }
    /* 实测 2026-11-29：线上 tower-solve/solve 直接校验顶层
     * criteria[i].mechanism / criteria[i].capacity，缺失返回 HTTP 400
     * 「mechanism 非法 / capacity 必填（阈值输入注入）」。
     * 统一把原生字段回填顶层；前端惯用的 name/limit/pass/source 一并保留。 */
    if (top && top.length) {
      top.forEach(function (c, i) {
        var n = nativeArr && nativeArr[i];
        if (c.mechanism == null || c.mechanism === '') c.mechanism = (n && n.mechanism) || c.name || c.id || 'generic';
        if (c.capacity == null) c.capacity = (n && n.capacity != null) ? n.capacity : (c.limit != null ? c.limit : 0);
      });
    }
    /* ⚠ 实测：云端一旦检测到 criteria_config.criteria 数组，就走原生契约校验分支，
     *   同一份顶层判据会从 200 变成 400（对照组：删除该数组 → 200；保留 → 400）。
     *   v22 起判据统一走顶层 criteria[]，因此这里删除该数组，
     *   但保留 criteria_config 其它字段（gamma_m / euler_mu / screw_count 等）供前端覆盖使用。 */
    if (cc.criteria) delete cc.criteria;
    if (Object.keys(cc).length) q.criteria_config = cc;
    else if (q.criteria_config) delete q.criteria_config;
    return q;
  }

  function toV2(p) {
    var q = clone(p);
    q.schema_version = '2.0';
    var st = q.structure || {};
    if (!st.preset) st.preset = q.preset || 'transmission_tower';
    if (st.design_variables && !st.design_basis) {
      var dv = clone(st.design_variables);
      if (dv.arm_total_mm == null) dv.arm_total_mm = 500;
      if (dv.arm_bottom_mm == null) dv.arm_bottom_mm = 400;
      st.design_basis = dv;
    } else if (st.design_basis) {
      if (st.design_basis.arm_total_mm == null) st.design_basis.arm_total_mm = 500;
      if (st.design_basis.arm_bottom_mm == null) st.design_basis.arm_bottom_mm = 400;
    }
    q.structure = st;
    var cc = q.criteria_config || {};
    if (!Array.isArray(q.criteria) || !q.criteria.length) {
      q.criteria = clone(DEFAULT_CRITERIA);
      if (cc.gamma_m != null) q.criteria[3].limit = cc.gamma_m;
      if (cc.euler_mu != null) q.criteria[2].mu = cc.euler_mu;
      if (cc.screw_count != null) q.criteria[0].screw_count = cc.screw_count;
    }
    var mat = q.material || {};
    if (!mat.poisson_ratio) mat.poisson_ratio = 0.3;
    if (!mat.E_GPa) mat.E_GPa = 6;
    if (!mat.density_g_cm3) mat.density_g_cm3 = 0.8;
    if (!mat.sections) mat.sections = clone(V2_SECTIONS);
    q.material = mat;
    if (!q.custom_loads) q.custom_loads = clone(LOAD_KG[q.load_case] || LOAD_KG.level2_6kg_asym);
    if (!q.case_id) q.case_id = 'tower3d_' + Date.now();
    if (!q.solver) q.solver = 'formula';
    return withCriteriaCompat(q);
  }

  /* ---------- 3. 结果规范化（tower-read v8 / tower-intake / solve） ---------- */
  function normalizeReadResult(d) {
    if (!d || typeof d !== 'object') return { ok: false, error: '解读返回为空' };
    var out = {}, k;
    for (k in d) if (Object.prototype.hasOwnProperty.call(d, k)) out[k] = d[k];
    var src = (d.data && typeof d.data === 'object') ? d.data : d;
    ['gate', 'brief', 'constraints', 'verdicts', 'boundary', 'design_init'].forEach(function (key) {
      if (out[key] == null && src[key] != null) out[key] = src[key];
    });
    /* dims.<维度> 裸数组 → {items,count}，匹配前端 dims[维度].items 读取方式 */
    if (out.constraints && out.constraints.dims && typeof out.constraints.dims === 'object') {
      var dims = out.constraints.dims;
      Object.keys(dims).forEach(function (key) {
        var v = dims[key];
        if (Array.isArray(v)) dims[key] = { items: v, count: v.length };
        else if (!v || !Array.isArray(v.items)) dims[key] = { items: [], count: 0 };
      });
      if (out.constraints.count == null) {
        var n = 0;
        Object.keys(dims).forEach(function (key) { n += (dims[key].items || []).length; });
        out.constraints.count = n;
      }
      if (out.gate && out.gate.constraints == null) out.gate.constraints = out.constraints.count;
    }
    if (out.gate && out.gate.verdicts == null && Array.isArray(out.verdicts)) out.gate.verdicts = out.verdicts.length;
    if (!Array.isArray(out.verdicts)) out.verdicts = [];
    if (!out.brief) out.brief = { one_liner: '', goals: [], is_task: true };
    if (!out.gate) out.gate = { verdict: 'partial', note: '服务端返回结构不完整，已做防御性兜底' };
    out.ok = d.ok !== false;
    out.mode = out.mode || (out.source === 'llm' ? 'live' : 'unknown');
    return out;
  }

  function normalizeIntake(d) {
    if (!d || typeof d !== 'object') return { ok: false, error: '抽取返回为空' };
    var out = {}, k;
    for (k in d) if (Object.prototype.hasOwnProperty.call(d, k)) out[k] = d[k];
    if (!out.text) {
      var parts = [];
      ['text_results', 'results', 'image_results'].forEach(function (key) {
        (Array.isArray(d[key]) ? d[key] : []).forEach(function (r) { if (r && r.text) parts.push(String(r.text)); });
      });
      out.text = parts.join('\n');
    }
    out.ok = d.ok !== false;
    return out;
  }

  function normalizeSolveResult(d) {
    if (!d || typeof d !== 'object') return { ok: false, error: '求解返回为空' };
    var out = {}, k;
    for (k in d) if (Object.prototype.hasOwnProperty.call(d, k)) out[k] = d[k];
    /* 判据条数任意、ID 任意：只做标注，不写死 6 行、不把 conclusive=false 渲染成通过 */
    var arr = Array.isArray(out.criteria) ? out.criteria : (out.criteria_config && Array.isArray(out.criteria_config.criteria) ? out.criteria_config.criteria : null);
    if (arr) {
      out.criteria_count = arr.length;
      out.criteria_conclusive = (out.meta && out.meta.conclusive !== false) && (out.conclusive !== false);
      arr.forEach(function (c) { if (c && c.pass == null) c.pass = null; });
    }
    out.ok = d.ok !== false;
    return out;
  }

  /* LLM 嵌套输出（tower-extract）→ 前端扁平契约：
   *   material.* / design_init.* 提升到顶层（前端读 exd.E_GPa / exd.tower_height_mm）；
   *   model / reported_results / evidence / unresolved / boundary / doc_type / summary 原样保留；
   *   evidence 数组转 {field:{raw,line,value}} 对象（design.html 按字段名读证据行，value 为 2026-12-02 起新增）。 */
  function flattenLlmExtract(d) {
    if (!d || typeof d !== 'object') return {};
    var out = {};
    for (var k in d) if (Object.prototype.hasOwnProperty.call(d, k)) out[k] = d[k];
    ['design_init', 'material'].forEach(function (g) {
      var o = d[g];
      if (o && typeof o === 'object') Object.keys(o).forEach(function (f) {
        if (out[f] == null && o[f] != null) out[f] = o[f];
      });
    });
    if (Array.isArray(out.evidence)) {
      var emap = {};
      out.evidence.forEach(function (e) { if (e && e.field != null) emap[e.field] = { raw: e.raw, line: e.line, value: e.value == null ? null : e.value }; });
      out.evidence = emap;
    }
    return out;
  }

  /* ---------- 4. 文件分类与整文件通道（契约修复报告） ---------- */
  var TEXT_EXT = ['dxf', 'txt', 'md', 'csv', 'log', 'json', 'xml', 'mct', 'dat'];
  var IMG_EXT = ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif', 'tif', 'tiff'];
  var DOC_EXT = ['pdf', 'doc', 'docx', 'ppt', 'pptx', 'xls', 'xlsx'];
  function classifyFile(name) {
    var ext = String(name || '').split('.').pop().toLowerCase();
    if (TEXT_EXT.indexOf(ext) >= 0) return 'text';
    if (IMG_EXT.indexOf(ext) >= 0) return 'image';
    if (DOC_EXT.indexOf(ext) >= 0) return 'document';
    return 'unknown';
  }
  function decodeBase64Utf8(b64) {
    if (!b64) return '';
    try {
      var s = String(b64).replace(/^data:[^,]+,/, '');
      var bin = (typeof atob === 'function') ? atob(s) : Buffer.from(s, 'base64').toString('binary');
      var bytes = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      if (typeof TextDecoder !== 'undefined') return new TextDecoder('utf-8').decode(bytes);
      return Buffer.from(bytes).toString('utf8');
    } catch (e) { return ''; }
  }
  var INTAKE_Q = '逐页输出全部文字与数字，保留数值与单位';

  /* ---------- 5. Edge Function 调用 ---------- */
  function sbGet(fn, opts) {
    opts = opts || {};
    var ctl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    var t = ctl ? setTimeout(function () { ctl.abort(); }, opts.timeout || 15000) : null;
    var f = (typeof fetch === 'function') ? fetch : (G.fetch);
    return f(base() + fn, { method: 'GET', headers: authHeaders(opts.auth), cache: 'no-store', signal: ctl ? ctl.signal : undefined })
      .then(function (r) {
        if (t) clearTimeout(t);
        return r.text().then(function (txt) {
          var d; try { d = JSON.parse(txt); } catch (e) { throw new Error('后端响应非 JSON: ' + txt.slice(0, 120)); }
          if (!r.ok) throw new Error((d && d.error) || ('HTTP ' + r.status));
          return d;
        });
      }).catch(function (e) { if (t) clearTimeout(t); throw e; });
  }
  function sbPost(fn, body, opts) {
    opts = opts || {};
    var ctl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    var t = ctl ? setTimeout(function () { ctl.abort(); }, opts.timeout || 30000) : null;
    var f = (typeof fetch === 'function') ? fetch : (G.fetch);
    return f(base() + fn, { method: 'POST', headers: authHeaders(opts.auth), body: JSON.stringify(body || {}), signal: ctl ? ctl.signal : undefined })
      .then(function (r) {
        if (t) clearTimeout(t);
        return r.text().then(function (txt) {
          var d; try { d = JSON.parse(txt); } catch (e) { throw new Error('后端响应非 JSON: ' + txt.slice(0, 120)); }
          if (!r.ok) throw new Error((d && d.error) || ('HTTP ' + r.status));
          return d;
        });
      }).catch(function (e) { if (t) clearTimeout(t); throw e; });
  }

  /* ---------- 6. 统一路由：保持 Node /api/* 契约不变 ----------
   * 前端（supabase 模式）与 Node 服务端代理共用这一份路由，杜绝三端分叉。 */
  var BUILTIN_TEXT = '';
  function setBuiltinText(t) { BUILTIN_TEXT = t || ''; }

  function supaRoute(p, method, body, opts) {
    opts = opts || {};
    p = String(p || '');
    try { p = decodeURIComponent(p); } catch (e) { }
    p = p.trim();
    body = body || {};
    var auth = opts.auth || null;

    if (method === 'GET') {
      if (/\/api\/health$/.test(p)) {
        return sbGet('tower-solve/health', { auth: auth }).then(function (d) {
          return {
            ok: d.ok !== false, version: d.version, expect_version: CFG.expectVersion,
            core: d.core, engine: d.engine || 'supabase', service: 'single-source',
            note: '单一真源 + Supabase 后端（集中式适配模块 ' + VERSION + '）',
            stats: d.stats || { solves: 0, simulations: 0, last_compute_ms: 0 },
            runtime: 'supabase', kernel: { module: 'supabase/tower-solve' },
            zero_hardcode: d.zero_hardcode, project: CFG.ref, region: CFG.region
          };
        });
      }
      if (/\/api\/requirement\/builtin$/.test(p)) return Promise.resolve({ ok: true, text: BUILTIN_TEXT });
      if (/\/api\/template\/tower$/.test(p)) return Promise.resolve({
        ok: true, nodes: [], edges: [], source: 'supabase-param-build',
        note: '内置写死模板已废弃；请在来源选择后按设计依据参数化建塔。'
      });
      if (/\/api\/verify\/results$/.test(p)) return Promise.resolve({ ok: true, policy: '云端模式（仅 Node 内核提供完整 V&V）', suites: {}, items: [] });
      if (/\/api\/data\/status$/.test(p)) return Promise.resolve({ ok: true, calibrated: false });
      if (/\/api\/schema$/.test(p)) return Promise.resolve({ ok: true, criteria_defs: [], env_defs: [], note: '完整判据库仅 Node 内核提供' });
      if (/\/api\/evidence\/frozen$/.test(p)) return Promise.resolve({
        ok: true, frozen_group: '云端模式 · 无冻结数据', layers: {}, canonical: null,
        note: '冻结证据链仅在 Node 内核提供；切到 Node 后端查看真实数值'
      });
      if (/\/api\/generator\/plan$/.test(p)) return Promise.resolve({ ok: true, steps: [], meta: {}, note: '建塔过程回放仅 Node 内核提供' });
      if (/\/api\/generator\/iteration$/.test(p)) return Promise.resolve({ ok: true, matrix: [], note: '选型迭代矩阵仅 Node 内核提供' });
      if (/\/api\/kernel\/calc-book/.test(p)) return Promise.resolve({
        ok: true, ok2: true, html: '<div class="empty">计算书仅 Node 内核提供</div>', note: '计算书仅 Node 内核提供'
      });
      /* 设计台版本仓状态（云端半边：seq + bucket GLB 清单） */
      if (/^\/api\/design\/commit$/.test(p)) {
        return Promise.all([
          sbGet('tower-commit/seq', { auth: auth }),
          sbGet('tower-commit/versions', { auth: auth })
        ]).then(function (rs) {
          var seq = (rs[0] && Number(rs[0].seq)) || 0;
          var files = (rs[1] && rs[1].files) || [];
          return {
            ok: true, computed_on: 'supabase',
            local: { seq: seq, entries: files.map(function (f) { return { file: f, cloud_synced: true }; }) },
            cloud: { ok: true, seq: seq, reachable: true },
            pending_sync: 0,
            note: '云端模式：版本仓由 system_config.tower_version_seq + bucket tower-revs 管理'
          };
        });
      }
      return Promise.resolve({ ok: true, empty: true, path: p, note: 'Supabase 后端无此 GET 接口（已静默降级）' });
    }

    if (method === 'POST') {
      /* 要求解读：tower-read v8 结果规范化 */
      if (/\/api\/requirement\/read$/.test(p)) {
        if (!body.text || !String(body.text).trim()) return Promise.resolve({ ok: false, error: '要求文本为空' });
        return sbPost('tower-read', { text: body.text, name: body.name }, { auth: auth }).then(normalizeReadResult);
      }
      /* 导入抽取：按文件类型分通道，DXF/文本绝不进 OCR */
      if (/\/api\/intake\/extract$/.test(p)) {
        return intakeExtract(body, auth);
      }
      /* CAD：直连 tower-parse-cad（纯解析、零密钥） */
      if (/\/api\/parse\/cad$/.test(p)) {
        return sbPost('tower-parse-cad', { text: body.text, filename: body.filename, file_base64: body.file_base64 || body.base64 }, { auth: auth });
      }
      /* 计算书：tower-extract LLM 嵌套输出 → 展平到前端扁平契约 + 透传 model 供画布渲染 */
      if (/\/api\/parse\/design-book$/.test(p)) {
        return sbPost('tower-extract', { text: body.text, filename: body.filename, file_base64: body.file_base64 || body.base64 }, { auth: auth })
          .then(function (d) {
            if (d && d.data) {
              var flat = flattenLlmExtract(d.data);
              return {
                ok: true,
                extracted: flat,
                evidence: flat.evidence || {},
                structure_classification: flat.structure_classification ||
                  (flat.doc_type ? { is_tower: flat.doc_type === 'tower_design_calc', confidence: flat.doc_type === 'tower_design_calc' ? 0.9 : 0 } : {}),
                /* LLM 抽到逐杆几何（model.nodes/bars）→ 透传给前端灌画布；画布内容 = 计算书内容 */
                model: (d.data.model && (d.data.model.nodes || d.data.model.bars)) ? d.data.model : null,
                note: d.note || ''
              };
            }
            return d;
          });
      }
      /* 计算书图片通道：tower-extract 多模态（text + image_base64s ≤6 张），
         契约与本地 /api/parse/extract-vision 同源（shared/extract-vision-prompt.js） */
      if (/\/api\/parse\/extract-vision$/.test(p)) {
        return sbPost('tower-extract', {
          text: body.text || '',
          image_base64s: Array.isArray(body.image_base64s) ? body.image_base64s : [],
          filename: body.filename || ''
        }, { auth: auth })
          .then(function (d) {
            if (d && d.ok && d.data) {
              var flat = flattenLlmExtract(d.data);
              return {
                ok: true,
                source: 'cloud',
                model: (d.data.model && (d.data.model.nodes || d.data.model.bars)) ? d.data.model : null,
                data: d.data,   /* 原始 LLM parsed（evidence/unresolved/boundary/design_init/material），供理解层面板 */
                extracted: flat,
                evidence: flat.evidence || {},
                image_count: d.image_count || 0,
                note: '图片识别 · 坐标为推断值，需人工核对'
              };
            }
            return d;
          });
      }
      /* 映射到模型：构造完整契约（覆盖率/来源/缺项），不再只回 mapped */
      if (/\/api\/parse\/map-to-model$/.test(p)) {
        var ex = body.extracted || {};
        /* 字段名对齐 Node mapper.js KERNEL_FIELD（tower_height_mm / arm_total_mm / arm_bottom_mm / section_id / E_GPa / density_g_cm3 / tensile_MPa / compressive_MPa / screw_count）
           + sources 结构对齐 applyMapped 期望的 {field: {value, source}}（与 Node /api/parse/map-to-model 契约一致） */
        var req = ['tower_height_mm', 'arm_total_mm', 'arm_bottom_mm', 'section_id', 'E_GPa', 'density_g_cm3', 'tensile_MPa', 'compressive_MPa', 'screw_count'];
        var missing = req.filter(function (k) { return ex[k] == null; });
        var sources = {};
        Object.keys(ex).forEach(function (k) {
          if (ex[k] != null) sources[k] = { value: ex[k], source: 'extracted' };
        });
        var labels = { tower_height_mm: '塔高', arm_total_mm: '横担总长', arm_bottom_mm: '横担距地', section_id: '截面', E_GPa: '弹性模量', density_g_cm3: '密度', tensile_MPa: '抗拉', compressive_MPa: '抗压', screw_count: '螺钉数' };
        var missingLabeled = missing.map(function (k) { return { key: k, label: labels[k] || k, used_default: null }; });
        return Promise.resolve({
          ok: true, mapped: ex, sources: sources,
          coverage: { total: req.length, hit: req.length - missing.length, ratio: req.length ? (req.length - missing.length) / req.length : 0 },
          missing: missingLabeled, request: body.request || {}
        });
      }
      if (/\/api\/intake\/ocr$/.test(p)) return Promise.resolve({ ok: false, error: '扫描件 OCR 仅 Node 内核提供；该按钮已置灰，请切到 Node 后端使用' });
      /* 求解 / 仿真：统一 toV2 + 判据兼容层 */
      if (/\/api\/design\/simulate(\/all)?$/.test(p)) return sbPost('tower-solve/simulate', toV2(body), { auth: auth }).then(normalizeSolveResult);
      if (/\/api\/solve$/.test(p)) return sbPost('tower-solve/solve', toV2(body), { auth: auth }).then(normalizeSolveResult);
      if (/\/api\/solve\/all$/.test(p)) return sbPost('tower-solve/solve-all', toV2(body), { auth: auth }).then(normalizeSolveResult);
      /* 设计台 commit 闭环（2026-12-03 · 双后端同构）：本地 Node /api/design/commit ≡ 云端 tower-commit
       * （shared/apply-patch.js 单一真源 + 拓扑体检 + tower-solve/simulate-all 六判据 + GLB 双落版本仓）。
       * 请求体 {schema,patch,version,material?,criteria_config?,load_cases?,case_id?} 两端同形，直接透传。 */
      if (/^\/api\/design\/commit$/.test(p)) return sbPost('tower-commit', body, { auth: auth });
      if (/\/api\/design\/(review|apply|auto|sweep)$/.test(p))
        return Promise.resolve({ ok: false, error: '审阅/应用/自动设计/扫描仅 Node 内核提供；该按钮已置灰，请切到 Node 后端' });
      if (/\/api\/data\/ingest$/.test(p)) return Promise.resolve({ ok: false, error: '数据标定仅 Node 内核提供；该按钮已置灰，请切到 Node 后端' });
      return Promise.resolve({ ok: false, error: 'Supabase 后端无此 POST 接口（该操作需 Node 内核）', path: p });
    }
    return Promise.resolve({ ok: false, error: '不支持的方法', method: method });
  }

  function intakeExtract(body, auth) {
    var name = body.filename || body.name || 'upload';
    var b64 = body.base64 || body.file_base64 || '';
    var kind = classifyFile(name);
    /* 已经是新契约（pages[]）→ 原样转发 */
    if (Array.isArray(body.pages) && body.pages.length) {
      return sbPost('tower-intake', {
        pages: body.pages, question: body.question || INTAKE_Q, concurrency: body.concurrency || 8
      }, { auth: auth }).then(normalizeIntake);
    }
    /* 已有抽取好的文本 → 直接返回，不产生任何网络调用 */
    if (body.text && !b64) return Promise.resolve({
      ok: true, text: String(body.text), text_results: [{ label: name, text: String(body.text) }],
      image_results: [], mode: 'local-text'
    });
    /* 纯文本 / DXF：浏览器端直读，绝不进 OCR */
    if (kind === 'text' && b64) {
      var txt = decodeBase64Utf8(b64);
      return Promise.resolve({
        ok: true, text: txt, text_results: [{ label: name, text: txt }], image_results: [],
        mode: 'local-text', note: 'DXF/文本走浏览器直读，未调用视觉模型 OCR'
      });
    }
    /* 图片：逐页通道 */
    if (kind === 'image' && b64) {
      return sbPost('tower-intake', {
        pages: [{ label: name, image_base64: b64 }], question: body.question || INTAKE_Q, concurrency: 8
      }, { auth: auth }).then(normalizeIntake);
    }
    /* PDF/DOCX/PPTX 及未知类型：整文件通道（后端 pdfjs/fflate 抽文本层） */
    if (!b64) return Promise.resolve({ ok: false, error: '缺少 pages 或文件内容' });
    return sbPost('tower-intake', {
      file_base64: b64, filename: name, question: body.question || INTAKE_Q, concurrency: body.concurrency || 8
    }, { auth: auth }).then(normalizeIntake);
  }

  /* ---------- 7. health 探测：8s + 重试一次（消除跨境抖动误报） ---------- */
  function probeHealth(opts) {
    opts = opts || {};
    var timeout = opts.timeout || CFG.probeTimeoutMs;
    var delay = opts.retryDelay != null ? opts.retryDelay : CFG.probeRetryDelayMs;
    function once(ms) {
      var ctl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      var t = ctl ? setTimeout(function () { ctl.abort(); }, ms) : null;
      var f = (typeof fetch === 'function') ? fetch : G.fetch;
      return f(base() + 'tower-solve/health', { method: 'GET', cache: 'no-store', signal: ctl ? ctl.signal : undefined })
        .then(function (r) {
          if (t) clearTimeout(t);
          if (!r.ok) throw new Error('HTTP ' + r.status);
          return r.json();
        }).then(function (d) {
          if (!(d && d.ok !== false)) throw new Error('health 返回 ok=false');
          return d;
        }).catch(function (e) { if (t) clearTimeout(t); throw e; });
    }
    function wait(ms) { return new Promise(function (res) { setTimeout(res, ms); }); }
    return once(timeout).then(function (d) {
      return { ok: true, data: d, retried: false, timeout_ms: timeout };
    }).catch(function (e1) {
      return wait(delay).then(function () { return once(timeout); }).then(function (d) {
        return { ok: true, data: d, retried: true, timeout_ms: timeout };
      }).catch(function (e2) {
        var msg = (e2 && e2.name === 'AbortError') ? ('超时 ' + timeout + 'ms（已重试）')
          : (((e2 && e2.message) || '网络不可达') + '（已重试）');
        return { ok: false, error: msg, retried: true, timeout_ms: timeout };
      });
    });
  }

  /* ---------- 8. 浏览器自举：接管 fetch + 二次探测消误报 ---------- */
  function mkResp(d) {
    var payload = JSON.stringify(d == null ? {} : d);
    if (typeof Response !== 'undefined') return new Response(payload, { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
    return { ok: true, status: 200, json: function () { return Promise.resolve(d); }, text: function () { return Promise.resolve(payload); } };
  }
  function installFetchInterceptor() {
    if (!isBrowser || typeof G.fetch !== 'function') return false;
    if (G.__TOWER_SB_INSTALLED__) return true;
    var prev = G.fetch;
    G.__TOWER_PREV_FETCH__ = prev;
    G.fetch = function (input, init) {
      var url = (typeof input === 'string') ? input : (input && input.url);
      if (url && url.indexOf('/api/') !== -1 && G.__BACKEND__ === 'supabase') {
        var path = url, method = 'GET', body = {};
        try { path = new URL(url, location.href).pathname; } catch (e) { }
        method = ((init && init.method) || 'GET').toUpperCase();
        if (init && init.body) { try { body = JSON.parse(init.body); } catch (e) { body = {}; } }
        return supaRoute(path, method, body).then(mkResp).catch(function (e) {
          return mkResp({ ok: false, error: (e && e.message) ? e.message : String(e) });
        });
      }
      return prev.apply(this, arguments);
    };
    G.__TOWER_SB_INSTALLED__ = true;
    return true;
  }
  /* 原页面内联 backend.js 的探测是 3.5s 单次，跨境抖动会误报「云端未连通」。
   * 这里做二次校验（8s + 重试）：成功则纠正 ENV 并移除误报角标；
   * 连续两次失败才保留角标并标注「已重试」。不覆盖 __PROBE_ENV__，零侵入。 */
  function installProbeGuard() {
    if (!isBrowser) return;
    setTimeout(function () {
      var env = G.__ENV__;
      if (!env || env.node) return;   // 本地有 Node 内核时无需云端兜底告警
      probeHealth().then(function (r) {
        if (r.ok) {
          env.supabase = true; env.supabaseError = ''; env.checked = true; env.retried = r.retried;
          var w = document.getElementById('sbProbeWarn');
          if (w && w.parentNode) w.parentNode.removeChild(w);
          var seg = document.getElementById('backendSeg');
          if (seg) {
            var b = seg.querySelector('button[data-backend="supabase"]');
            if (b) b.title = '☁ Supabase 云端（探测通过 · 8s 超时 + 重试一次）';
          }
        } else {
          env.supabase = false; env.checked = true; env.retried = true;
          env.supabaseError = r.error;
          var w2 = document.getElementById('sbProbeWarn');
          if (w2) w2.title = '☁ Supabase 探测两次均失败（' + r.error + '）· 仍可点击（兜底直连）';
        }
      });
    }, 3800);
  }

  /* ---------- 9. 导出 ---------- */
  var API = {
    VERSION: VERSION,
    config: CFG,
    base: base,
    setSecretKey: setSecretKey, setAnonKey: setAnonKey,
    setFunctionsBase: setFunctionsBase,
    setBuiltinText: setBuiltinText,
    authHeaders: authHeaders,
    V2_SECTIONS: V2_SECTIONS, LOAD_KG: LOAD_KG, DEFAULT_CRITERIA: DEFAULT_CRITERIA,
    toV2: toV2, withCriteriaCompat: withCriteriaCompat,
    normalizeReadResult: normalizeReadResult, normalizeIntake: normalizeIntake, normalizeSolveResult: normalizeSolveResult,
    flattenLlmExtract: flattenLlmExtract,
    classifyFile: classifyFile, decodeBase64Utf8: decodeBase64Utf8,
    sbGet: sbGet, sbPost: sbPost, supaRoute: supaRoute, intakeExtract: intakeExtract,
    probeHealth: probeHealth,
    installFetchInterceptor: installFetchInterceptor, installProbeGuard: installProbeGuard
  };

  if (isBrowser) {
    G.TowerSupabase = API;
    if (G.__BUILTIN_TEXT__) setBuiltinText(G.__BUILTIN_TEXT__);
    if (G.__SUPABASE_ANON_KEY__) setAnonKey(G.__SUPABASE_ANON_KEY__);
    installFetchInterceptor();
    installProbeGuard();
  }
  return API;
});
