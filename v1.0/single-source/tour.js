/* tour.js — v3 §4.6 引导层（真点击驱动 · 无"下一步/跳过"）
 * ────────────────────────────────────────────────────────────────
 * 形态：聚光灯挖洞 + 呼吸脉冲 + 气泡。
 *       气泡只说"这一步该点什么"，不放「下一步 / 跳过」——
 *       前进唯一方式 = 你真正点中那个按钮，它自己触发跳转 / 出结果 / 换页。
 * 触发：选完身份（入口门写 tower3d_path_v1 / tower3d_flow.path）后，在工作流页自动播；
 *       顶栏「重播引导」可重播。
 * 跨页：主线横跨 解读(index) → 设计(design)。你点了触发换页的按钮，页面跳过去后
 *       自动从目标页对应步继续（步序存 tower_tour_i）。
 * 无障碍：系统"减少动态效果"时停脉冲，只留静态描边。
 * 增量：不改原页面业务 DOM，只叠加聚光灯层与气泡。
 * =================================================================== */
(function () {
  'use strict';
  var DOC = document, G = window;
  var DONE_KEY = 'tower3d_tour_done_v1';
  var I_KEY = 'tower_tour_i';

  /* 主线：每步 = { 所在页, 标题, 该点什么, 目标选择器, 点击后 }
   * then：none=同页继续；design=该点击会让页面跳到设计台（点击后新页续播） */
  var STEPS = [
    { p: 'index',  t: '开始解读',    act: '点「开始解读」',          sel: ['#runBtn'],               then: 'none' },
    { p: 'index',  t: '解读结论',    act: '结论与硬约束已出，点「进入设计画布」', sel: ['#goDesign', 'a[href*="design.html"]'], then: 'design' },
    { p: 'design', t: '导入计算书',  act: '点「导入计算书」或「模板」生成画布', sel: ['button[id*=import]', '#oldSecImport', '.mini'], then: 'none' },
    { p: 'design', t: '看右侧属性',  act: '点画布里的节点 / 杆件',    sel: ['canvas'],                 then: 'none' },
    { p: 'design', t: '换工况重算',  act: '演示已自动算出结果；点「求解并验算」可换工况 / 重新验算', sel: ['#solveBtn'], then: 'none' },
    { p: 'design', t: '看判据',      act: '右栏顶部六判据，超限行标红', sel: ['#corePanel', '.panel.inspect'], then: 'none' },
    { p: 'design', t: '切视图 / 云图', act: '点 轴测/正视/侧视/俯视 或拖放大滑杆', sel: ['.viewtabs', '#tbAmp'], then: 'none' },
    { p: 'design', t: '导出图件',    act: '点「导出 · 正视图 SVG」',  sel: ['#figCard', 'button'],      then: 'none' }
  ];
  var N = STEPS.length;

  /* 页面识别：index / design 参与主线导览；generator / reader 只显示顶部导览条 */
  var FN = (location.pathname.split('/').pop() || 'index.html').toLowerCase();
  var PAGE = /^design\.html/.test(FN) ? 'design'
    : (/^generator\.html/.test(FN) ? 'generator'
      : (/^reader\.html/.test(FN) ? 'reader' : 'index'));

  /* 演示体系判定：只有 path=demo 自动播导览（2026-12-01 拍板：真实使用 upload/zero/composite 不参与光标引导；
     旧值 demo_import 兼容归 demo）。唯一状态源 tower3d_flow.path（兼容旧键 tower3d_path_v1） */
  function flowObj() { try { return JSON.parse(G.localStorage.getItem('tower3d_flow') || '{}') || {}; } catch (e) { return {}; } }
  function isDemoPath() {
    var s = flowObj();
    if (s.path) return s.path === 'demo' || s.path === 'demo_import';
    try { var v = G.localStorage.getItem('tower3d_path_v1') || ''; return v === 'demo' || v === 'demo_import'; } catch (e) {}
    return false;
  }

  var reduced = false;
  try { reduced = G.matchMedia && G.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) {}

  var overlay = null, bubble = null, idx = 0, armed = false;
  function el(tag, cls) { var e = DOC.createElement(tag); if (cls) e.className = cls; return e; }

  function injectStyle() {
    if (DOC.getElementById('tourCss')) return;
    var s = el('style'); s.id = 'tourCss';
    s.textContent = [
      /* 引出式引导（2026-12-01 用户拍板）：不再用暗色遮罩挖洞——遮罩盖住导航没法用；
         目标元素只描边 + 呼吸光晕，气泡引线到目标旁，全页（含顶栏/步骤条）保持可点。 */
      '#tourOverlay{position:fixed;inset:0;z-index:9998;pointer-events:none;overflow:hidden}',
      '#tourOverlay .spot{position:absolute;border:2px solid var(--brand,#2e4133);border-radius:8px;box-shadow:0 0 0 4px color-mix(in srgb,var(--brand,#2e4133) 20%,transparent);pointer-events:none}',
      '#tourOverlay.pulse .spot{animation:tourPulse 1.6s infinite}',
      '@keyframes tourPulse{0%,100%{box-shadow:0 0 0 4px color-mix(in srgb,var(--brand,#2e4133) 20%,transparent)}50%{box-shadow:0 0 0 10px color-mix(in srgb,var(--brand,#2e4133) 8%,transparent)}}',
      '#tourBubble{position:fixed;z-index:9999;max-width:280px;background:var(--surface,#f4efe3);border:1px solid var(--line2,#b6ac8e);border-radius:10px;padding:11px 13px;color:var(--ink,#23271e);font-size:12px;line-height:1.55;box-shadow:0 8px 28px rgba(32,38,34,.16)}',
      '#tourBubble .tt{font-weight:800;color:var(--ink,#23271e);margin-bottom:3px;display:flex;align-items:center;gap:8px}',
      '#tourBubble .tt .no{font-family:monospace;font-size:10px;color:var(--ink3,#5a5e4e)}',
      '#tourBubble .act{color:var(--accent,#a6422a);font-weight:700;margin-top:3px}',
      /* 演示导览条：顶部常驻「演示数据 + 演示导览 n/8」+ 重播 / 退出演示 */
      '#tourBar{display:flex;align-items:center;gap:7px;flex:none;margin-left:0;padding:3px 5px 3px 4px;' +
        'border:1px solid var(--line2,#b6ac8e);border-radius:20px;background:var(--surface,#f4efe3);font-size:11px;color:var(--ink2,#3e4233);white-space:nowrap}',
      '#tourBar.float{position:fixed;top:52px;left:50%;transform:translateX(-50%);z-index:9996;' +
        'margin:0;box-shadow:0 6px 20px rgba(32,38,34,.14)}',
      '#tourBar .tb-badge{background:var(--accentSoft,#eed9c6);color:var(--accent,#a6422a);border-radius:10px;padding:1px 8px;font-weight:800}',
      '#tourBar .tb-txt{color:var(--ink3,#5a5e4e)}',
      '#tourBar b{color:var(--brand,#2e4133);font-family:monospace;font-weight:800}',
      '#tourBar button{background:transparent;border:1px solid var(--line2,#b6ac8e);color:var(--ink2,#3e4233);border-radius:12px;' +
        'padding:1px 9px;font-size:11px;cursor:pointer}',
      '#tourBar button:hover{border-color:var(--brand,#2e4133);color:var(--brand,#2e4133)}'
    ].join('\n');
    DOC.head.appendChild(s);
  }

  function findTarget(step) {
    if (!step || !step.sel) return null;
    for (var i = 0; i < step.sel.length; i++) {
      var found = DOC.querySelectorAll(step.sel[i]);
      for (var j = 0; j < found.length; j++) {
        var r = found[j].getBoundingClientRect();
        if (r.width > 4 && r.height > 4 && found[j].offsetParent) return found[j];
      }
    }
    return null;
  }

  function positionSpot(target) {
    var sp = overlay.querySelector('.spot'); if (!sp) return;
    if (!target || target === DOC.body) { sp.style.display = 'none'; return; }
    var r = target.getBoundingClientRect();
    sp.style.display = 'block';
    sp.style.left = (r.left - 4) + 'px'; sp.style.top = (r.top - 4) + 'px';
    sp.style.width = (r.width + 8) + 'px'; sp.style.height = (r.height + 8) + 'px';
  }
  function positionBubble(target) {
    if (!bubble) return;
    /* 引出式：气泡避开顶栏+步骤条（~100px）与浮动导览条，落在目标下方，不遮导航 */
    var top = 100, left = 16;
    if (target && target !== DOC.body) {
      var r = target.getBoundingClientRect();
      top = Math.min(Math.max(r.bottom + 12, 100), window.innerHeight - 140);
      left = Math.max(16, Math.min(r.left, window.innerWidth - 300));
    }
    bubble.style.top = top + 'px'; bubble.style.left = left + 'px';
  }
  function place(target) {
    if (target && target !== DOC.body) {
      target.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'center' });
      setTimeout(function () { positionSpot(target); positionBubble(target); }, reduced ? 0 : 260);
      positionSpot(target); positionBubble(target);
    } else positionBubble(null);
  }

  function saveIdx() { try { G.localStorage.setItem(I_KEY, String(idx)); } catch (e) {} }
  function loadIdx() { var v = 0; try { v = Number(G.localStorage.getItem(I_KEY)) || 0; } catch (e) {} return Math.min(Math.max(0, v), N - 1); }

  /* 导览条进度同步：未看完显示 n/8，看完显示已完成 */
  function syncBar() {
    var no = DOC.getElementById('tourBarNo'); if (!no) return;
    var done = false; try { done = G.localStorage.getItem(DONE_KEY) === '1'; } catch (e) {}
    if (done) { no.textContent = '已完成 ' + N + ' / ' + N; return; }
    var i = 0; try { i = Number(G.localStorage.getItem(I_KEY)); } catch (e) {}
    if (!isFinite(i) || i < 0) i = 0; if (i > N - 1) i = N - 1;
    no.textContent = (i + 1) + ' / ' + N;
  }

  /* 演示导览条：仅在演示体系（path=demo）出现，四页常驻，挂在主区标题栏右侧。 */
  function addTourBar() {
    if (DOC.getElementById('tourBar') || !isDemoPath()) return;
    injectStyle();
    var bar = el('div'); bar.id = 'tourBar';
    bar.innerHTML = '<span class="tb-badge">演示数据</span>' +
      '<span class="tb-txt">演示导览 <b id="tourBarNo">— / ' + N + '</b></span>' +
      '<button type="button" id="tourBarReplay">↻ 重播</button>' +
      '<button type="button" id="tourBarExit">退出演示</button>';
    /* 挂在主区标题栏右侧（顶栏右侧工具区很挤，窄视口会遮挡按钮）；
       没有工作台外壳时退回顶部居中浮条 */
    var host = DOC.querySelector('.wb-mh-r') || DOC.querySelector('.wb-main-hd');
    if (host) { host.insertBefore(bar, host.firstChild); } else { bar.classList.add('float'); DOC.body.appendChild(bar); }
    DOC.getElementById('tourBarReplay').onclick = function () { start(0); };
    DOC.getElementById('tourBarExit').onclick = function () { G.Tour.exit(); };
    syncBar();
  }

  /* 退出演示：清掉体系偏好与流程状态，回到入口门重新选 */
  function exitDemo() {
    try {
      ['tower3d_mode_v1', 'tower3d_path_v1', 'tower3d_gate_shown_v1', 'tower3d_flow',
        I_KEY, DONE_KEY, 'tower_tour_go'].forEach(function (k) {
        G.localStorage.removeItem(k);
      });
    } catch (e) {}
    G.location.href = './index.html';
  }

  function render() {
    var step = STEPS[idx];
    if (!step) { teardown(false); return; }
    var target = findTarget(step);
    if (!target) {
      /* 目标可能还没渲染出来（如异步解读完成前 #goDesign 藏在 hidden 里），1.5s 后重试 */
      if (!render._retry) render._retry = setTimeout(function () {
        render._retry = null;
        var t2 = findTarget(STEPS[idx]);
        if (t2 && t2 !== DOC.body) { place(t2); positionSpot(t2); positionBubble(t2); overlay.classList.toggle('pulse', !reduced); }
      }, 1500);
      target = null;
    }
    overlay.classList.toggle('pulse', !reduced && target && target !== DOC.body);
    var hint = (step.then && step.then !== 'none')
      ? '<div style="margin-top:4px;font-size:10.5px;color:#8aa0c0">点了会自动跳到「三维设计台」继续</div>'
      : '';
    bubble.innerHTML =
      '<div class="tt"><span class="no">' + (idx + 1) + ' / ' + N + '</span> ' + step.t + '</div>' +
      '<div>' + (step.act || step.t) + '</div>' + hint;
    if (target && target !== DOC.body) place(target); else positionBubble(null);
    syncBar();
  }

  /* 监听"真点击目标"：命中当前步目标 → 该步完成。
   * 同页步：idx++ 续播；换页步：记跨页标志，页面跳过去后新页从对应步续播 */
  function onDocClick(e) {
    if (!armed || e.defaultPrevented) return;
    var step = STEPS[idx]; if (!step) return;
    var hit = step.sel.some(function (sel) { return e.target && e.target.closest(sel); });
    if (!hit) return;
    var next = idx + 1;
    if (next >= N) { teardown(true); return; }
    idx = next; saveIdx();
    if (step.then && step.then !== 'none') {
      /* 点击触发跳转：新页加载后按 idx 续播 */
      try { G.localStorage.setItem('tower_tour_go', '1'); } catch (err) {}
    } else {
      render();
    }
  }

  function teardown(markDone) {
    if (overlay) overlay.remove();
    if (bubble) bubble.remove();
    overlay = bubble = null; armed = false;
    try { DOC.removeEventListener('click', onDocClick, true); } catch (e) {}
    if (markDone) try { G.localStorage.setItem(DONE_KEY, '1'); } catch (e) {}
    try { G.localStorage.removeItem(I_KEY); G.localStorage.removeItem('tower_tour_go'); } catch (e) {}
    /* 注意：演示导览条不属于聚光灯层，退出引导后仍保留（可重播 / 退出演示） */
    syncBar();
  }

  function start(fromIdx) {
    if (overlay) return;
    if (PAGE !== 'index' && PAGE !== 'design') return;   /* 生成器 / 原件页只留顶部导览条 */
    injectStyle();
    overlay = el('div'); overlay.id = 'tourOverlay'; DOC.body.appendChild(overlay);
    var sp = el('div', 'spot'); overlay.appendChild(sp);
    bubble = el('div'); bubble.id = 'tourBubble'; DOC.body.appendChild(bubble);
    idx = (fromIdx != null ? fromIdx : loadIdx());
    while (idx < N && STEPS[idx].p !== PAGE) idx++;
    if (idx >= N) { overlay.remove(); bubble.remove(); overlay = bubble = null; idx = N - 1; return; }
    armed = true;
    DOC.addEventListener('click', onDocClick, true);
    window.addEventListener('resize', function () { if (bubble) { var t = findTarget(STEPS[idx]); positionSpot(t); positionBubble(t); } }, { passive: true });
    saveIdx();
    render();
  }

  function addReplayBtn() {
    /* 演示体系已有顶部导览条（重播 / 退出），不再叠一颗浮动按钮 */
    if (DOC.getElementById('tourReplay') || isDemoPath()) return;
    var b = el('button'); b.id = 'tourReplay'; b.textContent = '◷ 重播引导';
    b.style.cssText = 'position:fixed;right:14px;bottom:34px;z-index:9997;background:var(--surface);color:var(--ink2);border:1px solid var(--line2);border-radius:20px;padding:5px 12px;font-size:11px;cursor:pointer';
    b.onclick = function () { start(0); };
    DOC.body.appendChild(b);
  }

  function init() {
    addTourBar();
    addReplayBtn();

    /* 跨页续播：点了"进入设计画布"后，新页从对应步继续 */
    var go = false; try { go = G.localStorage.getItem('tower_tour_go') === '1'; } catch (e) {}
    if (go) {
      try { G.localStorage.removeItem('tower_tour_go'); } catch (e) {}
      if (PAGE === 'index' || PAGE === 'design') { setTimeout(function () { start(loadIdx()); }, 400); }
      return;
    }

    /* 入口门（wb-mode-gate）正在显示 → 不播引导，等用户选完路径再决定 */
    if (DOC.querySelector('.wb-mode-gate')) return;

    var done = false; try { done = G.localStorage.getItem(DONE_KEY) === '1'; } catch (e) {}
    /* 演示体系 = 导览模式：进入解读页自动开播；看完后只留导览条，不再打扰。
       设计台不自动重播（避免从解读页跳过来时又被重新拉回第一步）。 */
    if (isDemoPath() && !done && PAGE === 'index') {
      setTimeout(function () { start(0); }, 700);
    }
  }

  G.Tour = {
    start: function () { start(0); },
    replay: function () { start(0); },
    exit: function () { exitDemo(); },   /* 退出演示：清状态回入口门 */
    bar: function () { addTourBar(); syncBar(); }
  };
  if (DOC.readyState === 'loading') DOC.addEventListener('DOMContentLoaded', init); else init();
})();
