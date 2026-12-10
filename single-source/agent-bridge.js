/* =====================================================================
 * single-source/agent-bridge.js — 增量注入层（不改动任何既有 DOM / 逻辑）
 * ---------------------------------------------------------------------
 * · 只在第 ① 步「要求解读」页注入一张输出卡片；其余三页只保留
 *   window.TowerAgent 能力，不注入任何界面元素 → UI 形态保持不变。
 * · 卡片内容只有两块：计算书分析结果、通用范式；再加一条强约束证据。
 * · 形状与取值与变化成对呈现，但界面不显式标注任何字母缩写；
 *   名称项由 AI 以内置赛题自行归纳，不要求逐项列出。
 * · 所有数值来自 NODE 强约束层实算，本文件只做渲染，不做计算兜底。
 * ===================================================================== */
(function () {
  'use strict';
  var A = window.TowerAgent;
  if (!A) return;

  var fname = (location.pathname.split('/').pop() || 'index.html').toLowerCase();
  if (!/^index\.html$/.test(fname) && fname !== '') return;   /* 只在解读页注入卡片 */

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmt(v) {
    if (v == null) return '—';
    if (Array.isArray(v)) return v.map(fmt).join(' · ');
    if (typeof v === 'object') { try { return JSON.stringify(v); } catch { return '[对象]'; } }
    var s = String(v);
    return s.length > 90 ? s.slice(0, 88) + '…' : s;
  }
  function el(tag, cls, html) { var e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }

  function injectStyle() {
    if (document.getElementById('agAgentStyle')) return;
    var css = [
      '.ag-card{background:var(--surface,#f4efe3);border:1px solid var(--line,var(--line));border-radius:var(--fw-radius,12px);',
      'box-shadow:var(--fw-shadow,0 1px 2px rgba(16,24,40,.05));margin:18px 0;font-family:var(--fw-sans,sans-serif);color:var(--ink,var(--ink))}',
      '.ag-h{display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:15px 20px;border-bottom:1px solid var(--line,var(--line))}',
      '.ag-h h2{margin:0;font-size:17px;font-weight:750;letter-spacing:.2px}',
      '.ag-badge{font-size:11px;font-weight:700;color:var(--brand,var(--brand));background:var(--brandSoft,var(--brandSurface));',
      'border:1px solid var(--brandLine,var(--brandLineSoft));padding:4px 10px;border-radius:999px;white-space:nowrap}',
      '.ag-badge.dim{color:var(--ink3,var(--ink3));background:var(--surface2,var(--surface2));border-color:var(--line,var(--line))}',
      '.ag-desc{padding:11px 20px 0;color:var(--ink2,var(--ink2));font-size:12.8px;line-height:1.75}',
      '.ag-actions{display:flex;align-items:center;gap:9px;flex-wrap:wrap;padding:12px 20px 14px}',
      '.ag-btn{border:1px solid var(--brand,var(--brand));background:var(--brand,var(--brand));color:var(--bg,#f5f6f8);border-radius:9px;',
      'padding:8px 15px;font-size:12.5px;font-weight:650;cursor:pointer;font-family:inherit;transition:.16s}',
      '.ag-btn:hover{background:var(--brand2,var(--brandDeep))}',
      '.ag-btn.ghost{background:var(--surface,#f4efe3);color:var(--brand,var(--brand));border-color:var(--brandLine,var(--brandLineSoft))}',
      '.ag-btn.ghost:hover{background:var(--brandSoft,var(--brandSurface))}',
      '.ag-btn:disabled{opacity:.55;cursor:default}',
      '.ag-status{font-size:12px;color:var(--ink3,var(--ink3));margin-left:auto}',
      '.ag-status.ok{color:var(--ok,var(--ok))}.ag-status.err{color:var(--bad,var(--bad))}',
      '.ag-file{position:absolute;width:1px;height:1px;opacity:0;pointer-events:none}',
      '.ag-cols{display:grid;grid-template-columns:1fr 1fr;border-top:1px solid var(--line,var(--line))}',
      '@media(max-width:920px){.ag-cols{grid-template-columns:1fr}}',
      '.ag-col{padding:15px 20px 17px;min-width:0}',
      '.ag-col+.ag-col{border-left:1px solid var(--line,var(--line))}',
      '@media(max-width:920px){.ag-col+.ag-col{border-left:0;border-top:1px solid var(--line,var(--line))}}',
      '.ag-col h3{margin:0 0 10px;font-size:13.5px;font-weight:750;color:var(--ink,var(--ink))}',
      '.ag-col h3 span{font-size:11px;font-weight:650;color:var(--ink3,var(--ink3));margin-left:6px}',
      '.ag-metrics{display:flex;gap:7px;flex-wrap:wrap;margin-bottom:10px}',
      '.ag-chip{font-size:11.5px;font-weight:650;color:var(--ink2,var(--ink2));background:var(--surface2,var(--surface2));',
      'border:1px solid var(--line,var(--line));padding:4px 9px;border-radius:999px;white-space:nowrap}',
      '.ag-chip b{color:var(--brand,var(--brand));font-family:var(--fw-mono,monospace)}',
      '.ag-chip.pass{color:var(--ok,var(--ok));background:var(--okSoft,var(--okSurface));border-color:var(--okBorder)}',
      '.ag-chip.fail{color:var(--bad,var(--bad));background:var(--badSoft,var(--badSurface));border-color:var(--badBorder)}',
      '.ag-line{font-size:12.4px;color:var(--ink2,var(--ink2));line-height:1.72;margin:0 0 9px}',
      '.ag-list{max-height:238px;overflow:auto;border:1px solid var(--line,var(--line));border-radius:9px;background:var(--surface2,var(--surface2))}',
      '.ag-row{display:flex;align-items:baseline;justify-content:space-between;gap:10px;padding:6px 10px;',
      'border-bottom:1px dashed var(--line,var(--line));font-size:12px}',
      '.ag-row:last-child{border-bottom:0}',
      '.ag-row .n{color:var(--ink,var(--ink));font-weight:620;flex:1;min-width:0}',
      '.ag-row .v{color:var(--brand,var(--brand));font-family:var(--fw-mono,monospace);font-size:11.5px;text-align:right;max-width:52%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.ag-row .d{color:var(--ink3,var(--ink3));font-size:10.5px;flex:none}',
      '.ag-row.miss .v{color:var(--ink3,var(--ink3))}',
      '.ag-group{margin-bottom:9px;border:1px solid var(--line,var(--line));border-radius:9px;overflow:hidden}',
      '.ag-group h4{margin:0;padding:7px 10px;font-size:12px;font-weight:720;background:var(--brandSoft,var(--brandSurface));color:var(--brand,var(--brand))}',
      '.ag-group p{margin:0;padding:6px 10px;font-size:11.5px;color:var(--ink2,var(--ink2));line-height:1.6}',
      '.ag-foot{padding:11px 20px;border-top:1px solid var(--line,var(--line));color:var(--ink3,var(--ink3));font-size:11.5px;line-height:1.7}',
      '.ag-foot b{color:var(--ink2,var(--ink2));font-weight:650}',
    ].join('');
    var st = document.createElement('style'); st.id = 'agAgentStyle'; st.textContent = css;
    document.head.appendChild(st);
  }

  function mainWrap() {
    var w = null;
    document.querySelectorAll('.wrap').forEach(function (x) { if (x.querySelector('.card')) w = x; });
    return w;
  }

  function buildCard() {
    var c = el('div', 'ag-card'); c.id = 'agConsole';
    c.innerHTML =
      '<div class="ag-h"><h2>计算书分析 · 通用范式</h2>' +
      '<span class="ag-badge">NODE 强约束层</span>' +
      '<span class="ag-badge dim" id="agMode">模型在 Supabase 后端</span></div>' +
      '<div class="ag-desc">模型本体在 Supabase 后端解读赛题与抽取计算书；应用整体是壳子，' +
      '以内置赛题为示例输入由 AI 自行归纳通用输电塔建模赛题的考虑范式，' +
      '上传的计算书由本地 NODE 内核独立复算，模型的任何判断都必须经复算后才进入结论。' +
      '名称项集合基本稳定、名头可变；取值随赛题变化，界面不要求逐项列出。</div>' +
      '<div class="ag-actions">' +
      '<button class="ag-btn" id="agBuiltin" type="button">分析内置赛题</button>' +
      '<button class="ag-btn ghost" id="agUpload" type="button">上传计算书</button>' +
      '<button class="ag-btn ghost" id="agParadigm" type="button">只看通用范式</button>' +
      '<input class="ag-file" id="agFile" type="file" accept=".pdf,.doc,.docx,.txt,.md,.dxf">' +
      '<span class="ag-status" id="agStatus">准备就绪</span></div>' +
      '<div class="ag-cols">' +
      '<div class="ag-col" id="agAnalysis"><h3>① 计算书分析结果 <span>NODE 复算</span></h3>' +
      '<div class="ag-line">点击「分析内置赛题」或上传计算书，结果由本地内核生成。</div></div>' +
      '<div class="ag-col" id="agParadigmBox"><h3>② 通用范式 <span>形状 / 取值与变化</span></h3>' +
      '<div class="ag-line">以内置赛题为示例归纳；分组名称项稳定，取值随赛题变化。</div></div>' +
      '</div>' +
      '<div class="ag-foot" id="agFoot"><b>强约束证据：</b>等待 NODE 真实函数链执行…</div>';
    return c;
  }

  function setStatus(msg, cls) {
    var s = document.getElementById('agStatus'); if (!s) return;
    s.textContent = msg; s.className = 'ag-status' + (cls ? ' ' + cls : '');
  }
  function busy(on) {
    ['agBuiltin', 'agUpload', 'agParadigm'].forEach(function (id) {
      var b = document.getElementById(id); if (b) b.disabled = !!on;
    });
  }

  function renderParadigm(p) {
    var host = document.getElementById('agParadigmBox'); if (!host || !p) return;
    var groups = p.shape || [];
    var total = groups.reduce(function (a, g) { return a + (g.slots || []).length; }, 0);
    var mode = { deterministic_baseline: 'Node 冻结真源自动归纳', model_unavailable_deterministic_baseline: '模型未接入 · Node 自动归纳', llm_induced_verified: 'AI 自行归纳 · 已与 Node 骨架对齐', model_failed_deterministic_baseline: '模型调用失败 · Node 自动归纳' }[p.induction_mode] || p.induction_mode;
    var html = '<h3>② 通用范式 <span>形状 / 取值与变化</span></h3>' +
      '<div class="ag-metrics">' +
      '<span class="ag-chip">分组 <b>' + groups.length + '</b></span>' +
      '<span class="ag-chip">名称项 <b>' + total + '</b></span>' +
      '<span class="ag-chip">归纳 <b>' + esc(mode) + '</b></span></div>' +
      '<div class="ag-line">' + esc(p.note || '') + '</div>';
    if (p.llm_summary) html += '<div class="ag-line"><b>归纳摘要：</b>' + esc(p.llm_summary) + '</div>';
    if (p.reconcile) html += '<div class="ag-line">模型归纳项 ' + esc(p.reconcile.llm_items) + ' 个，映射 ' + esc(p.reconcile.mapped) + ' 个，候选 ' + esc(p.reconcile.candidates) + ' 个，骨架补回 ' + esc(p.reconcile.retained_from_baseline) + ' 个。</div>';
    groups.forEach(function (g) {
      html += '<div class="ag-group"><h4>' + esc(g.label) + ' · ' + (g.slots || []).length + ' 项</h4>';
      if (g.note) html += '<p>' + esc(g.note) + '</p>';
      (g.slots || []).forEach(function (s) {
        var v = p.values && p.values[s.id] ? p.values[s.id] : null;
        var observed = v && v.observed != null ? v.observed : s.observed;
        html += '<div class="ag-row"><span class="n">' + esc(s.label) + '</span>' +
          '<span class="d">' + esc(s.dimension) + (s.unit && s.unit !== '—' ? ' / ' + esc(s.unit) : '') + '</span>' +
          '<span class="v" title="' + esc(fmt(observed)) + '">' + esc(fmt(observed)) + '</span></div>';
      });
      html += '</div>';
    });
    host.innerHTML = html;
  }

  function renderAnalysis(r) {
    var host = document.getElementById('agAnalysis'); if (!host) return;
    var a = r.analysis || {}, c = r.constraints || {};
    var cov = a.coverage || {};
    var crit = c.criteria || [];
    var pass = crit.filter(function (x) { return x.pass; }).length;
    var ca = a.cloud_analysis || {}, rd = ca.requirement_read || {}, de = ca.document_extract || {};
    var cloudLine = '';
    if (rd.ok || de.ok || de.code) {
      cloudLine = '<b>模型分析：</b>';
      if (rd.ok) cloudLine += '赛题解读 ' + esc(rd.constraint_count == null ? '—' : rd.constraint_count) + ' 条约束 / ' + esc(rd.verdict_count || 0) + ' 条判据' + (rd.cached ? '（命中缓存）' : '');
      if (rd.ok && de.ok) cloudLine += ' · ';
      if (de.ok) cloudLine += '计算书识别 ' + esc(de.doc_type || '—') + ' / 原文依据 ' + esc(de.evidence_count || 0) + ' 条 / 候选主张 ' + esc(de.claim_items || 0) + ' 项';
      else cloudLine += '计算书抽取本次未就绪（' + esc(de.code || '—') + '），未产生候选主张；结论仍由 NODE 内核实算';
      if (de.summary) cloudLine += '；' + esc(String(de.summary).slice(0, 84));
    }
    var html = '<h3>① 计算书分析结果 <span>NODE 复算</span></h3>' +
      '<div class="ag-metrics">' +
      '<span class="ag-chip">来源 <b>' + esc((a.source && a.source.type) || '—') + '</b></span>' +
      '<span class="ag-chip">名称项命中 <b>' + esc(cov.matched) + '/' + esc(cov.total) + '</b></span>' +
      '<span class="ag-chip">覆盖率 <b>' + esc(cov.percent) + '%</b></span>' +
      '<span class="ag-chip ' + (pass === crit.length ? 'pass' : 'fail') + '">六判据 <b>' + pass + '/' + crit.length + '</b></span>' +
      '<span class="ag-chip">几何 <b>' + esc((c.geometry && c.geometry.counts && c.geometry.counts.nodes) || '—') + ' 节点</b></span></div>' +
      '<div class="ag-line">' + esc(a.one_liner || '') + '</div>' +
      (cloudLine ? '<div class="ag-line">' + cloudLine + '</div>' : '') +
      '<div class="ag-line">' + esc(a.verdict_note || '') + '</div>';
    var slots = a.slots || [];
    var rank = { structured: 0, extracted: 1, text_match: 2 };
    var withValue = slots.filter(function (s) { return s.input_value != null; })
      .sort(function (x, y) { return (rank[x.value_source] == null ? 3 : rank[x.value_source]) - (rank[y.value_source] == null ? 3 : rank[y.value_source]); })
      .slice(0, 14);
    if (withValue.length) {
      html += '<div class="ag-list">';
      withValue.forEach(function (s) {
        var tag = s.value_source === 'text_match' ? '文本线索 · 待复算'
          : s.deviation === 'same' ? '与内置示例一致'
            : s.deviation === 'changed' ? '取值随赛题变化' : s.dimension;
        html += '<div class="ag-row' + (s.value_source === 'text_match' ? ' miss' : '') + '"><span class="n">' + esc(s.label) + '</span>' +
          '<span class="d">' + esc(tag) + '</span>' +
          '<span class="v">' + esc(fmt(s.input_value)) + (s.unit && s.unit !== '—' ? ' ' + esc(s.unit) : '') + '</span></div>';
      });
      html += '</div>';
      html += '<div class="ag-line" style="margin-top:7px">名称项取值仅为比对线索；最终数值结论一律以 NODE 内核实算为准。</div>';
    }
    if (a.gaps && a.gaps.length) html += '<div class="ag-line" style="margin-top:8px">未在本文件命中的名称项 ' + a.gaps.length + ' 项（只标注缺失，不填 0、不猜值）：' + esc(a.gaps.slice(0, 10).join('、')) + (a.gaps.length > 10 ? ' …' : '') + '</div>';
    html += '<div class="ag-line" style="margin-top:8px"><b>NODE 复算：</b>挠度 ' + esc(fmt(c.responses && c.responses.deflection_mm)) + ' mm · 最大杆件应力 ' + esc(fmt(c.responses && c.responses.member_stress_MPa)) + ' MPa · 结构总质量 ' + esc(fmt(c.geometry && c.geometry.material && c.geometry.material.total_mass_g)) + ' g</div>';
    if (crit.length) {
      html += '<div class="ag-metrics">' + crit.map(function (x) {
        return '<span class="ag-chip ' + (x.pass ? 'pass' : 'fail') + '">' + esc(x.id) + ' <b>' + (x.pass ? '通过' : '未通过') + '</b></span>';
      }).join('') + '</div>';
    }
    host.innerHTML = html;
  }

  function renderFoot(r) {
    var f = document.getElementById('agFoot'); if (!f) return;
    var c = r.constraints || {};
    var rej = (c.input_rejections || []).length;
    f.innerHTML = '<b>强约束证据：</b>' + esc(c.method || 'NODE 真实计算') +
      ' · 三级工况实算 · ' + esc((c.gates || []).length) + ' 条校验门 · 输入契约门拦截 ' + rej + ' 项越界抽取值' +
      (rej ? '（已回退冻结值后再求解）' : '') +
      ' · ' + (((c.claim_verification && c.claim_verification.total) || 0) > 0
        ? '模型声明核对 ' + esc(c.claim_verification.total) + ' 项'
        : '本次无模型主张（云端抽取未就绪，结论仍由 NODE 实算）') +
      ' · 耗时 ' + esc(r.elapsed_ms) + ' ms' +
      '<br><b>能力状态：</b>模型在 ' + esc((r.capabilities && r.capabilities.model_location) || '—') +
      ' · ' + esc((r.capabilities && r.capabilities.cloud_model && r.capabilities.cloud_model.binding) || '—') +
      ' · 图片解析 ' + esc((r.capabilities && r.capabilities.vision && r.capabilities.vision.binding) || '—') +
      ' · 模型声明被复算纠正 ' + esc((c.claim_verification && c.claim_verification.corrected && c.claim_verification.corrected.length) || 0) + ' 项' +
      (function () {
        var av = r.anchor_verification;
        if (!av || !av.summary) return '';
        var s = av.summary;
        return ' · 源锚定校验 命中 ' + s.anchored + '/' + s.total + '（对不上 ' + s.rejected + ' · 未找到 ' + s.not_found + ' · 裸填拒 ' + s.orphan + '）';
      })() +
      (function () {
        var rl = r.analysis && r.analysis.cloud_analysis && r.analysis.cloud_analysis.repair_loop;
        if (!rl) return ' · 单轮核对（闭环未启用）';
        return ' · 验证驱动闭环 ' + esc(rl.final_round) + ' 轮'
          + (rl.converged ? '（已收敛）' : '（未收敛，差异如实保留，以实算为准）')
          + ' · 逐轮纠正 ' + esc((rl.rounds || []).map(function (q) { return q.corrected; }).join('/')) + ' 项';
      })() +
      ' · ' + esc((r.agent && r.agent.trace || []).map(function (t) { return t.tool; }).join(' → ')) +
      '<br><b>LLM 编排：</b>' +
      (function () {
        var p = r.paradigm || {};
        var mode = { deterministic_baseline: 'Node 冻结真源自动归纳', model_unavailable_deterministic_baseline: '模型未接入 · Node 自动归纳', llm_induced_verified: 'AI 归纳 · 已与 Node 骨架对齐', model_failed_deterministic_baseline: '模型调用失败 · Node 自动归纳', llm_replanned: 'LLM 执行中重规划', llm_planned: 'LLM 规划' }[p.induction_mode] || p.induction_mode || '—';
        var plan = (r.agent && r.agent.plan) || {};
        var repl = plan.replanned ? ' · 执行中重规划（' + esc(plan.model || 'LLM') + '）' : '';
        return '范式归纳 ' + esc(mode) + repl + ' · ' + esc((r.agent && r.agent.orchestration) || '计划 → 工具 → 观察 → 复算 → 收敛');
      })() +
      (function () {
        var g = c.anchor_gate;
        if (!g) return '';
        var n = (g.not_trusted || []).length;
        return ' · 源锚定门 ' + (n ? n + ' 条 not_trusted 已剔除出结论' : '全部主张带锚点，无剔除');
      })();
    var m = document.getElementById('agMode');
    if (m && r.capabilities && r.capabilities.cloud_model) {
      m.textContent = r.capabilities.cloud_model.configured ? '模型在 Supabase 后端' : '模型暂不可用 · NODE 自动归纳';
    }
  }

  function showError(msg) {
    setStatus('失败 · ' + msg, 'err');
    var host = document.getElementById('agAnalysis');
    if (host) host.innerHTML = '<h3>① 计算书分析结果</h3><div class="ag-line" style="color:var(--bad)">' + esc(msg) + '</div>';
  }

  function run(payload, label) {
    busy(true); setStatus('NODE 正在执行真实函数链：' + label + ' …');
    A.analyze(payload).then(function (res) {
      busy(false);
      if (!res.ok || !res.data || res.data.ok === false) { showError((res.data && res.data.error) || res.error || ('HTTP ' + res.status)); return; }
      var r = res.data;
      renderAnalysis(r); renderParadigm(r.paradigm); renderFoot(r);
      setStatus('已完成 · ' + res.ms + ' ms · NODE 强约束层实算', 'ok');
    }).catch(function (e) { busy(false); showError(e.message); });
  }

  function onlyParadigm() {
    busy(true); setStatus('正在读取通用范式 …');
    A.paradigm().then(function (res) {
      busy(false);
      if (!res.ok || !res.data || res.data.ok === false) { showError((res.data && res.data.error) || res.error || '读取失败'); return; }
      renderParadigm(res.data);
      setStatus('通用范式已生成 · ' + res.ms + ' ms', 'ok');
    }).catch(function (e) { busy(false); showError(e.message); });
  }

  function bind(c) {
    var b = document.getElementById('agBuiltin'); if (b) b.onclick = function () { run({ use_builtin: true }, '内置赛题'); };
    var u = document.getElementById('agUpload'), f = document.getElementById('agFile');
    if (u && f) {
      u.onclick = function () { f.click(); };
      f.onchange = function () {
        var file = f.files && f.files[0]; if (!file) return;
        setStatus('正在读取文件（解析在 NODE 侧完成）…');
        A.fileToBase64(file).then(function (b64) {
          run({ filename: file.name, base64: b64 }, file.name);
        }).catch(function (e) { showError(e.message); });
        f.value = '';
      };
    }
    var p = document.getElementById('agParadigm'); if (p) p.onclick = onlyParadigm;
  }

  function init() {
    if (document.getElementById('agConsole')) return;
    var w = mainWrap(); if (!w) return;
    injectStyle();
    var c = buildCard();
    /* 紧跟首屏工作台之后，关键信息不沉底；不改动任何原有节点 */
    var wb = document.getElementById('fwWorkbench');
    if (wb && wb.nextSibling) w.insertBefore(c, wb.nextSibling);
    else w.appendChild(c);
    bind(c);
    /* 默认即以内置赛题为示例输出完整结果，应用打开即可看到分析结论 + 通用范式 */
    setTimeout(function () { run({ use_builtin: true }, '内置赛题'); }, 120);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { setTimeout(init, 60); });
  else setTimeout(init, 60);
})();
