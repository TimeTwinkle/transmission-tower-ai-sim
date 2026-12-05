/* ===================================================================
 * workbench.js — 工程师工作台外壳（浏览器端，四页幂等内联同一份）
 * ---------------------------------------------------------------------
 * 形态：顶栏 + 可开关 CAD 式工具栏 + 侧边栏逐级导航 + 单屏主工作区 + 状态栏
 * 契约：
 *   · 不删除、不改写任何业务 DOM；长卷内容只按视图显隐，事件绑定原样保留。
 *   · 不碰计算、不碰 /api/*、不碰密钥、不碰模型；纯视图层。
 *   · 沿用 flow.css 蓝白颜色层，不引入第二套配色。
 *   · 视图切换 = 导航树逐级展开。
 * 真源文件：single-source/workbench.js，四页由 tools/sync-workbench-module.js 幂等内联。
 * =================================================================== */
(function (G) {
  'use strict';
  if (G.__TOWER_WORKBENCH__) return;
  G.__TOWER_WORKBENCH__ = true;

  var DOC = document;
  var $ = function (s, r) { return (r || DOC).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || DOC).querySelectorAll(s)); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  }); };
  var el = function (tag, cls, html) {
    var n = DOC.createElement(tag);
    if (cls) n.className = cls;
    if (html != null) n.innerHTML = html;
    return n;
  };

  /* ---------------- 页面识别 ---------------- */
  var path = (G.location.pathname || '').split('/').pop().toLowerCase();
  if (!path || path === '/' || path === 'index.html') path = 'index';
  else if (path === 'design.html') path = 'design';
  else if (path === 'generator.html') path = 'generator';
  else if (path === 'reader.html') path = 'reader';
  else path = 'index';

  var STEPS = [
    { n: 1, t: '要求解读', href: './index.html' },
    { n: 2, t: '三维设计台', href: './design.html' },
    { n: 3, t: '生成器解剖', href: './generator.html' },
    { n: 4, t: '原件逐页', href: './reader.html' }
  ];
  var PAGE_NO = { index: 1, design: 2, generator: 3, reader: 4 }[path] || 1;

  /* ---------------- 各页导航树（一级 → 二级） ---------------- */
  var TREES = {
    index: [
      { id: 'home', ic: '⌂', t: '工作台总览', d: '先选使用方式，再进二级工具', leaves: [
        { v: 'input', t: '解读结论', d: '先看结论 / 硬约束 / 判据讲解，与输入同屏', sub: 'result', tag: '首屏' },
        { v: 'input', t: '解读结论', d: '结论 / 硬约束 / 判据讲解，与输入同屏', sub: 'result' }
      ] },
      { id: 'input', ic: '▤', t: '赛题与输入', d: '内置赛题、自定义要求、原件', leaves: [
        { v: 'input', t: '解读一份要求', d: '内置赛题 / 上传 / 粘贴 → 开始解读' },
        { v: 'source', t: '赛题原件', d: '河海土木〔2026〕26 号 · 12 页逐页', tag: 'PDF' }
      ] },
      { id: 'rule', ic: '✓', t: '判据与约束', d: '红线来源、假定、参数与工况', leaves: [
        { v: 'criteria', t: '判据库', d: '6 类判据的来源与建模假定' },
        { v: 'matrix', t: '参数与工况', d: '固定几何包络 / 截面库 / 三档荷载' }
      ] },
      { id: 'ai', ic: '◈', t: '智能分析', d: '计算书分析结果与通用范式（NODE 强约束）', leaves: [
        { v: 'analysis', t: '计算书分析结果', d: '模型解读 → NODE 复算校验', sub: 'analysis' },
        { v: 'analysis', t: '通用范式', d: '6 组稳定名称项 · 取值随赛题变化', sub: 'paradigm' },
        { v: 'analysis', t: '强约束证据', d: '纠正记录 / 复算链 / 判据门', sub: 'evidence' }
      ] }
    ],
    design: [
      { id: 'model', ic: '◫', t: '2D / 3D 画布', d: '双渲染底座 · 编辑 5 模式 · 视图 4 预设', subs: [
        { t: '编辑模式', d: 'V 选择 / N 画节点 / L 连杆 / D 删除 / A 加杆 / F 柱脚', leaves: [
          { v: 'canvas', t: '选择 / 旋转', d: 'V · 拖空白旋转 · 滚轮缩放', target: '#toolModeSec', tag: '默认' },
          { v: 'canvas', t: '画节点 N · 加杆 A', d: 'N 草图放点（绿）· A 点两点加杆 · 10mm 吸附', target: '#toolModeSec' },
          { v: 'canvas', t: '连杆 L · 删除 D / X', d: '连杆件 L · 删杆 Del · 删点 X（级联）', target: '#toolModeSec' },
          { v: 'canvas', t: '柱脚 F · 批量提交 ⚓', d: 'F 切换固定支座 · ⚓ / ⏎ 提交待办批次', target: '#fCommitBtn' }
        ] },
        { t: '视图与交互', d: '4 预设 + 旋转 / 缩放 / 平移', leaves: [
          { v: 'canvas', t: '视图 4 预设', d: '轴测 / 正视 / 侧视 / 俯视', target: '#viewTabs' },
          { v: 'canvas', t: '重置视图', d: '视角归位', target: '#fitBtn' },
          { v: 'canvas', t: '清空画布', d: '画布重置为空态', target: '#clearBtn' }
        ] }
      ] },
      { id: 'box', ic: '⚒', t: '工具箱', d: '导入 · 模板 · 生成 · 求解 · 撤销（每功能唯一入口）', subs: [
        { t: '资料入口', leaves: [
          { v: 'canvas', t: '导入计算书', d: 'PDF / DOC / DOCX 服务端抽取文字与参数', target: '#impCalcBtn' },
          { v: 'canvas', t: '导入 CAD', d: 'DXF 转可编辑节点与杆件', target: '#impCadBtn' },
          { v: 'canvas', t: '内置模板', d: '44 节点最小模板（示例）', target: '#tplBtn' }
        ] },
        { t: '生成与求解', leaves: [
          { v: 'canvas', t: '生成三维格构塔', d: '按 ③ 几何参数重建画布', target: '#genBtn' },
          { v: 'canvas', t: '求解并验算', d: '配置未完成时禁用 · 结果只写右栏', target: '#solveBtn' },
          { v: 'canvas', t: '撤销', d: '⌘Z 回退上一步画布状态', target: '#undoBtn' }
        ] }
      ] },
      { id: 'cfg', ic: '⚙', t: '左栏 · 参数配置', d: '材料 → 截面 → 几何 → 荷载，一级一级找', subs: [
        { t: '① 材料 · 3 体系', d: '竹 / 钢 / 自定义', leaves: [
          { v: 'canvas', t: '材料体系', d: 'E / ρ / 强度 / 稳定体系与曲线', target: '#cfgMat' },
          { v: 'canvas', t: '材料速查卡', d: '一键预填参数', target: '#matCard' }
        ] },
        { t: '② 截面 + ③ 几何', d: '几何 5 参', leaves: [
          { v: 'canvas', t: '截面形状 / 尺寸', d: '箱形 / 圆管 / 实心 / 竹皮', target: '#cfgSec' },
          { v: 'canvas', t: '几何参数 · 5 项', d: '塔高 / 底边 / 顶面 / 横担 / 层数', target: '#cfgGeo' }
        ] },
        { t: '④ 荷载 · 3 级', d: '工况芯片 + 容差', leaves: [
          { v: 'canvas', t: '荷载工况 3 级', d: 'L1 4kg 对称 / L2 6kg 非对称 / L3 12kg 对称', target: '#caseChips' },
          { v: 'canvas', t: '容差 / 螺钉上限', d: '挂点容差 mm · 螺钉颗数上限', target: '#cTol' }
        ] }
      ] },
      { id: 'tree', ic: '▤', t: '结构树 · 图件', d: '层 → 面 → 组 逐级探查（节点四态）', subs: [
        { t: '树与导出', leaves: [
          { v: 'canvas', t: '结构树', d: '层 → 面 → 组 · 点选居中 · 柱脚/挂点/草图/自由', target: '#streeCard' },
          { v: 'canvas', t: '图件导出', d: '正 / 侧 SVG · 计算书 HTML', target: '#figCard' }
        ] }
      ] },
      { id: 'check', ic: '✓', t: '右栏 · 校核与证据', d: '判据 / 后处理 / 证据面板', subs: [
        { t: '判据与后处理', leaves: [
          { v: 'canvas', t: '批量探索', d: '拓扑 × 截面 × 工况 组合串行求解', target: '#comboPanel' },
          { v: 'canvas', t: '评审调参 · 即时重算', d: '改一个数，六判据跟着变', target: '#paramPanel' },
          { v: 'canvas', t: '核心发现 C-3', d: 'Euler 压杆稳定复核', target: '#corePanel' },
          { v: 'canvas', t: '用材建议', d: 'K 实算 / V 参考 分工', target: '#matSugPanel' }
        ] },
        { t: '证据与复现', leaves: [
          { v: 'canvas', t: '结论面板', d: '结论 / 核心尺寸', target: '#conclusionPanel' },
          { v: 'canvas', t: '局限 / AI 工具链 / 复现', d: '证据面板组', target: '#limitPanel' }
        ] }
      ] },
      { id: 'sim', ic: '▦', t: '仿真后处理', d: '对标 MIDAS 的位移 / 内力结果', subs: [
        { t: '主区视图', leaves: [
          { v: 'sim', t: 'MIDAS 位移 / 内力', d: '提升为主工作区大画布', tag: '主区' },
          { v: 'canvas', t: '返回设计画布', d: '收起后处理' }
        ] }
      ] }
    ],
    generator: [
      { id: 'gen', ic: '⚙', t: '生成器解剖', d: '几何生成逻辑与参数来源', leaves: [
        { v: 'gen', t: '生成工作台', d: '默认视图' },
        { v: 'gen', t: '几何与拓扑', d: '聚焦几何生成区', target: '#geometry, .geometry, #geoPanel' },
        { v: 'gen', t: '求解与产物', d: '聚焦求解输出', target: '#solveBox, #output, .artifact' }
      ] }
    ],
    reader: [
      { id: 'doc', ic: '▤', t: '原件逐页', d: '赛题原文逐页对照', leaves: [
        { v: 'doc', t: '逐页阅读', d: '默认视图' },
        { v: 'doc', t: '原件下载', d: 'PDF / docx 全屏查看', target: '.docpanel, #docPanel' }
      ] }
    ]
  };
  /* 使用模式：demo = 内置示例（预填数据快速体验）/ real = 真实使用（用户自己导入）。
   * 两种模式都直接进，无强制门。demo 预填示例参数，real 让用户从零开始。 */
  var MODE_KEY = 'tower3d_mode_v1';
  var MODE = (function () {
    try { var v = G.localStorage.getItem(MODE_KEY); return (v === 'demo' || v === 'real') ? v : ''; } catch (e) { return ''; }
  })();
  var GATE_SHOWN_KEY = 'tower3d_gate_shown_v1';
  var THEME_KEY = 'tower3d_theme_v1';
  /* THEMES 数组已清空（多色主题切换机制暂停，token 真源统一走 flow.css） */
  var THEMES = [];
  var DEFAULT_THEME = null;

  /* 演示模式导航树：预填数据快速体验 */
  var TREES_DEMO = {
    index: [
      { id: 'demo-home', ic: '▣', t: '演示总览', d: '内置示例 · 快速浏览', leaves: [
        { v: 'input', t: '示例结论浏览', d: '内置赛题的解读结论（只读）', sub: 'result', tag: '首屏' },
        { v: 'input', t: '示例结论浏览', d: '内置赛题的解读结论（只读）', sub: 'result' }
      ] },
      { id: 'demo-doc', ic: '▤', t: '示例成果', d: '赛题原件 / 判据 / 参数工况（只读）', leaves: [
        { v: 'source', t: '赛题原件', d: '内置赛题原文 · 12 页逐页', tag: 'PDF' },
        { v: 'criteria', t: '判据库演示', d: '6 类判据的来源与建模假定' },
        { v: 'matrix', t: '参数与工况演示', d: '冻结几何包络 / 截面库 / 三档荷载' }
      ] },
      { id: 'demo-ai', ic: '◈', t: '范式与证据演示', d: '通用范式与强约束证据（只读）', leaves: [
        { v: 'analysis', t: '通用范式演示', d: '6 组稳定名称项 · 取值随赛题变化', sub: 'paradigm' },
        { v: 'analysis', t: '强约束证据演示', d: '复算链 / 判据门 / 纠正记录', sub: 'evidence' }
      ] }
    ],
    design: [
      { id: 'demo-model', ic: '◫', t: '设计台演示', d: '内置示例工作台（只读浏览）', subs: [
        { t: '画布', leaves: [
          { v: 'canvas', t: '主画布演示', d: '内置示例的建模结果', tag: '默认', target: '#wrap' },
          { v: 'canvas', t: '结构树演示', d: '层 → 面 → 组 浏览', target: '#streeCard' }
        ] }
      ] },
      { id: 'demo-sim', ic: '▦', t: '仿真演示', d: '内置示例的位移 / 内力结果（只读）', subs: [
        { t: '主区视图', leaves: [
          { v: 'sim', t: 'MIDAS 结果演示', d: '主区大画布浏览', tag: '主区' }
        ] }
      ] }
    ],
    generator: [
      { id: 'demo-gen', ic: '⚙', t: '生成器演示', d: '几何生成逻辑与过程回放（只读）', leaves: [
        { v: 'gen', t: '生成过程演示', d: '默认视图' }
      ] }
    ],
    reader: [
      { id: 'demo-doc', ic: '▤', t: '原件演示', d: '赛题原文逐页对照（只读）', leaves: [
        { v: 'doc', t: '逐页阅读', d: '默认视图' }
      ] }
    ]
  };

  var TREE = (MODE === 'demo' && TREES_DEMO[path]) ? TREES_DEMO[path] : (TREES[path] || TREES.index);
  /* 扁平化：把 subs 里的叶子摊平到 g.leaves（DOM 渲染只用 g.leaves，不再用 subs） */
  (function flattenTree() {
    [TREES, TREES_DEMO].forEach(function (T) {
      Object.keys(T).forEach(function (k) {
        T[k].forEach(function (g) {
          if (g.subs) {
            g.leaves = g.subs.map(function (su) { return (su.leaves || []); }).reduce(function (a, b) { return a.concat(b); }, []);
            delete g.subs;
          }
          if (!g.leaves || !g.leaves.length) g.leaves = [];
        });
      });
    });
  })();
  var PARTITION = (path === 'index');   // 长卷页启用视图分区；其余页保留原生三栏/文档布局
  /* 侧栏导航树：生成器 / 原件两份文档页 + 设计台（多级架构：画布/工具箱/参数/树/校核/快捷键）。 */
  var HAS_SIDE = (path === 'generator' || path === 'reader' || path === 'design');
  var DEFAULT_GROUP = TREE[0].id;
  var DEFAULT_VIEW = TREE[0].leaves[0].v;
  var TITLE = { index: '要求解读', design: '三维设计台', generator: '生成器解剖', reader: '原件逐页' }[path];

  /* ---------------- CAD 式工具栏分组 ---------------- */
  var RIBBON = (path === 'index') ? [
    { lab: '文件 / 输入', tools: [
      { ic: '▤', t: '内置赛题', act: 'click', id: 'optBuiltin' },
      { ic: '✎', t: '自定义要求', act: 'click', id: 'optMine' },
      { ic: '▶', t: '开始解读', act: 'click', id: 'runBtn' },
      { ic: '⇩', t: '导出结论', act: 'click', id: 'exportBtn' }
    ] },
    { lab: '视图 / 导航', tools: [
      { ic: '⌂', t: '总览', act: 'view', v: 'overview' },
      { ic: '✓', t: '判据库', act: 'view', v: 'criteria' },
      { ic: '▦', t: '参数工况', act: 'view', v: 'matrix' },
      { ic: '▤', t: '赛题原件', act: 'view', v: 'source' }
    ] },
    { lab: '智能分析', tools: [
      { ic: '◈', t: '分析内置赛题', act: 'click', id: 'agBuiltin' },
      { ic: '⇧', t: '上传计算书', act: 'click', id: 'agUpload' },
      { ic: '◇', t: '通用范式', act: 'view', v: 'analysis', sub: 'paradigm' },
      { ic: '⊘', t: '强约束证据', act: 'view', v: 'analysis', sub: 'evidence' }
    ] },
    { lab: '界面', tools: [
      { ic: '▤', t: '侧边栏', act: 'toggle', what: 'side' },
      { ic: '▭', t: '工具栏', act: 'toggle', what: 'ribbon' },
      { ic: '↺', t: '重载', act: 'reload' }
    ] }
  ] : [
    { lab: '流程', tools: STEPS.map(function (s) { return { ic: String(s.n), t: s.t, act: 'page', href: s.href }; }) },
    { lab: '工作区', tools: [
      { ic: '◫', t: '设计画布', act: 'view', v: 'canvas' },
      { ic: '▦', t: '后处理大图', act: 'view', v: 'sim' },
      { ic: '◧', t: '左栏', act: 'toggle', what: 'left' },
      { ic: '◨', t: '右栏', act: 'toggle', what: 'right' }
    ] },
    { lab: '界面', tools: [
      { ic: '▤', t: '侧边栏', act: 'toggle', what: 'side' },
      { ic: '▭', t: '工具栏', act: 'toggle', what: 'ribbon' },
      { ic: '↺', t: '重载', act: 'reload' }
    ] }
  ];

  var LS = {
    get: function (k, d) { try { var v = G.localStorage.getItem(k); return v == null ? d : v; } catch (e) { return d; } },
    set: function (k, v) { try { G.localStorage.setItem(k, v); } catch (e) {} }
  };
  /* 面板开关状态版本化：旧 key（wb_ribbon / wb_side）的残留会让新页面
     带着关闭状态打开——工具栏与侧栏全不见，正是"跑不通业务"的观感来源。
     旧 key 作废，新 key 默认全开；只有用户手动关过才记住。 */
  var KEY_SIDE = 'wb_panel_v2_side', KEY_STATUS = 'wb_panel_v2_status';
  var sideOn = LS.get(KEY_SIDE, '1') !== '0';
  try { G.localStorage.removeItem('wb_ribbon'); G.localStorage.removeItem('wb_side'); } catch (e) {}

  var shell, side, main, stage, crumb1, crumb2, mhTitle, mhDesc, statusEls = {};
  var mainWrap = null;              /* 主内容容器引用，避免二次选择器误判 */
  var simHome = null, simNext = null, simMounted = false;
  var curGroup = DEFAULT_GROUP, curView = DEFAULT_VIEW, curLeaf = null;

  /* ---------------- 视图分区：只打标记，不搬节点 ---------------- */
  function classify(node) {
    if (!node || node.nodeType !== 1) return 'overview';
    if (node.id === 'fwWorkbench' || node.querySelector('.fw-choice')) return 'mode';
    if (node.id === 'agConsole' || node.querySelector('#agAnalysis')) return 'analysis';
    if (node.id === 'criteria' || node.querySelector('#critList')) return 'criteria';
    if (node.id === 'matrix' || node.querySelector('#envTable')) return 'matrix';
    if (node.id === 'result' || node.querySelector('#verdictBox')) return 'input';
    if (node.querySelector('#docPanel')) return 'source';
    if (node.querySelector('#srcFrame') || node.querySelector('.entry') || node.querySelector('#runBtn')) return 'input';
    if (node.classList && node.classList.contains('foot')) return 'foot';
    return 'overview';
  }
  function partition(wrap) {
    $$(':scope > *', wrap).forEach(function (n) {
      if (n.nodeType !== 1 || n.tagName === 'SCRIPT' || n.tagName === 'STYLE') return;
      if (!n.getAttribute('data-wb-view')) n.setAttribute('data-wb-view', classify(n));
    });
  }
  function applyView(v) {
    curView = v;
    if (!PARTITION) return;
    var wrap = mainWrap || stage && stage.querySelector('.wrap');
    if (!wrap) return;
    $$(':scope > [data-wb-view]', wrap).forEach(function (n) {
      if (n.getAttribute('data-wb-view') === v) n.setAttribute('data-wb-active', '1');
      else n.removeAttribute('data-wb-active');
    });
    if (stage) stage.scrollTop = 0;
  }

  /* ---------------- MIDAS 后处理：借位提升到主工作区 ---------------- */
  function mountSim() {
    var p = $('.sim-panel');
    if (!p) { toast('本页没有仿真后处理面板'); return; }
    if (!simHome) { simHome = p.parentNode; simNext = p.nextSibling; }
    var host = $('#wbSimStage');
    if (!host) return;
    host.appendChild(p);
    DOC.body.classList.add('wb-sim');
    documentElementClass();
    simMounted = true;
    try { G.dispatchEvent(new Event('resize')); } catch (e) {}
  }
  function unmountSim() {
    if (!simMounted) return;
    var p = $('.sim-panel');
    if (p && simHome) {
      if (simNext && simNext.parentNode === simHome) simHome.insertBefore(p, simNext);
      else simHome.appendChild(p);
    }
    DOC.body.classList.remove('wb-sim');
    simMounted = false;
    try { G.dispatchEvent(new Event('resize')); } catch (e) {}
  }
  function documentElementClass() { /* 保留扩展位 */ }

  function toast(msg) {
    var host = $('#toastHost');
    if (!host) { host = el('div'); host.id = 'toastHost'; DOC.body.appendChild(host); }
    var t = el('div', 'toast', esc(msg)); host.appendChild(t);
    setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 2600);
  }

  /* ---------------- 构建顶栏 ---------------- */
  /* backend.js 动态创建 #backendSeg（Node / Supabase 双端切换），默认挂在旧顶栏里；
     工作台隐藏了旧顶栏，必须把它搬进工作台顶栏，否则双端切换入口不可见。
     事件委托绑在 document 上，移动节点不影响点击；ensureSeg() 按 id 复用，不会重复创建。 */
  var segAdopted = false;
  function adoptBackendSeg() {
    if (segAdopted) return true;
    var seg = $('#backendSeg'), host = $('.wb-top-actions');
    if (!seg || !host) return false;
    host.insertBefore(seg, host.firstChild);
    /* 同步搬移 sbProbeWarn（若已存在于 DOM 中）：角标可能挂在被 display:none 的 .topbar 里，
       搬移 seg 时须一并搬移，否则角标不可见。 */
    var badge = $('#sbProbeWarn');
    if (badge) {
      host.insertBefore(badge, seg.nextSibling);
    }
    segAdopted = true;
    return true;
  }

  function buildTop() {
    var top = el('div', 'wb-top');
    top.appendChild(el('div', 'wb-brand',
      '<span class="wb-mark">塔</span><span class="wb-txt"><b>输电塔 · 结构设计与仿真</b>' +
      '<small>Structural Design Workbench</small></span>'));

    var mainTop = el('div', 'wb-top-main');
    var crumb = el('div', 'wb-crumb');
    crumb1 = el('span', 'wb-c1', esc(TITLE));
    crumb2 = el('span', 'wb-c2', esc(TREE[0].leaves[0].t));
    crumb.appendChild(crumb1);
    crumb.appendChild(el('span', 'wb-sep', '›'));
    crumb.appendChild(crumb2);
    mainTop.appendChild(crumb);

    var steps = el('div', 'wb-steps');
    var demoTop = (flowPath() === 'demo' || flowPath() === 'demo_import');
    var uTop = 1;
    try { uTop = JSON.parse(G.localStorage.getItem('tower3d_flow') || '{}').unlocked || 1; } catch (err) {}
    STEPS.forEach(function (s) {
      var open = demoTop || s.n <= uTop;
      var cls = 'wb-step' + (s.n === PAGE_NO ? ' on' : (open ? ' done' : ' lock'));
      var a = el('a', cls, '<span class="wb-n">' + s.n + '</span><span class="wb-stx">' + esc(s.t) + '</span>');
      a.href = s.href; a.title = '第 ' + s.n + ' 步 · ' + esc(s.t);
      /* 锁定步骤点击只出顶部行内提示，不再全屏遮罩 */
      a.onclick = function (e) {
        var u = 1;
        try { u = JSON.parse(G.localStorage.getItem('tower3d_flow') || '{}').unlocked || 1; } catch (err) {}
        if (!(flowPath() === 'demo' || flowPath() === 'demo_import') && s.n > u) {
          e.preventDefault();
          if (G.Flow && G.Flow.gate) G.Flow.gate(s.n);
        }
      };
      steps.appendChild(a);
    });
    mainTop.appendChild(steps);
    top.appendChild(mainTop);

    var acts = el('div', 'wb-top-actions');
    /* 顶栏不再放静态「NODE 内核」状态灯：它与 backendSeg 的 on 按钮（⬢ Node 内核 / ☁ Supabase）
       语义重复，且 refreshStatus 从不刷新它，纯占位；当前后端以 backendSeg 高亮为准。 */
    /* 模式徽标：当前体系（演示 / 正式）；点击回到模式选择（打开工作台的第一件事） */
    var mBadge = el('button', 'wb-tbtn wb-mode-badge' + (MODE === 'demo' ? ' on' : ''),
      MODE === 'demo' ? '<span class="ic">▣</span>演示模式'
        : (MODE === 'real' ? '<span class="ic">◈</span>真实使用' : '<span class="ic">⌂</span>选择模式'));
    mBadge.type = 'button';
    mBadge.title = MODE
      ? '当前：' + (MODE === 'demo' ? '演示示例（内置数据快速体验）' : '真实使用（自行导入或填写）') + ' · 点击切换'
      : '选择使用方式 · 演示示例 / 真实使用';
    /* 重选入口：清掉模式偏好与统一流程状态，模式门才会重新弹出；
     * 同时清空画布产物（切换体系 = 重来）。 */
    mBadge.onclick = function () {
      try {
        G.localStorage.removeItem(MODE_KEY);
        G.localStorage.removeItem(PATH_KEY);
        G.localStorage.removeItem(GATE_SHOWN_KEY);
        G.localStorage.removeItem('tower3d_flow');
      } catch (e) {}
      location.reload();
    };
    acts.appendChild(mBadge);
    /* 主题色按钮 */
    var bT = el('button', 'wb-tbtn', '<span class="ic">◐</span>明暗');
    bT.id = 'wbThemeBtn';
    bT.type = 'button';
    bT.title = '切换浅色 / 深色模式';
    bT.onclick = function () { toggleThemeMode(); };
    acts.appendChild(bT);
    /* 顶栏只留一条：品牌 │ 步骤条 │ 后端 / 内核 / 帮助。
     * 原 CAD 工具栏（wb-ribbon）已删除，工具收进「更多工具」浮层。 */
    var bM = el('button', 'wb-tbtn', '<span class="ic">⋯</span>更多工具');
    bM.id = 'wbMoreBtn'; bM.type = 'button'; bM.title = '视图与工具（原工具栏）';
    bM.onclick = function () { openMorePanel(); };
    acts.appendChild(bM);
    var bH = el('button', 'wb-tbtn', '<span class="ic">?</span>帮助');
    bH.type = 'button'; bH.title = '重播引导 / 操作说明';
    bH.onclick = function () { if (G.Tour && G.Tour.replay) G.Tour.replay(); };
    acts.appendChild(bH);
    /* 侧栏开关只在有侧栏的两份文档页出现 */
    if (HAS_SIDE) {
      var bS = el('button', 'wb-tbtn' + (sideOn ? ' on' : ''), '<span class="ic">▤</span>侧栏');
      bS.type = 'button'; bS.title = '显示 / 隐藏侧边栏 (Ctrl+\\)';
      bS.onclick = function () { toggleSide(); };
      acts.appendChild(bS); statusEls.btnSide = bS;
    }
    top.appendChild(acts);
    return top;
  }

  /* ---------------- 更多工具浮层（替代原 CAD 工具栏） ---------------- */
  function openMorePanel() {
    var panel = DOC.getElementById('morePanel');
    if (!panel) {
      panel = el('div', 'wb-more-panel'); panel.id = 'morePanel';
      panel.innerHTML = RIBBON.map(function (grp) {
        return '<div class="mp-lab">' + esc(grp.lab) + '</div>' +
          grp.tools.map(function (t, i) {
            return '<button class="mp-btn" type="button" data-g="' + esc(grp.lab) + '" data-i="' + i + '">' +
              '<span class="ic">' + esc(t.ic) + '</span>' + esc(t.t) + '</button>';
          }).join('');
      }).join('');
      panel.querySelectorAll('.mp-btn').forEach(function (b) {
        b.onclick = function () {
          var grp = RIBBON.filter(function (g) { return g.lab === b.getAttribute('data-g'); })[0];
          var t = grp && grp.tools[Number(b.getAttribute('data-i'))];
          if (t) runTool(t);
          panel.style.display = 'none';
        };
      });
      DOC.body.appendChild(panel);
    }
    panel.style.display = 'grid';
    setTimeout(function () {
      function close(e) {
        if (panel && !panel.contains(e.target) && e.target.id !== 'wbMoreBtn') {
          panel.style.display = 'none'; DOC.removeEventListener('click', close, true);
        }
      }
      DOC.addEventListener('click', close, true);
    }, 0);
  }

  /* ---------------- 构建侧边栏（导航树 · 仅生成器 / 原件页） ---------------- */
  function buildSide() {
    var s = el('div', 'wb-side');
    s.appendChild(el('div', 'wb-side-hd', '<b>工作区导航</b><span>' + String(PAGE_NO).padStart(2, '0') + ' / 04</span>'));
    var tree = el('div', 'wb-tree');
    TREE.forEach(function (g, gi) {
      var box = el('div', 'wb-g' + (gi === 0 ? ' open on' : ''));
      box.id = 'wbG_' + g.id;
      var h = el('button', 'wb-g-h',
        '<span class="wb-gic">' + esc(g.ic) + '</span>' +
        '<span class="wb-gtx">' + esc(g.t) + '</span>' +
        '<span class="wb-gn">' + g.leaves.length + '</span>');
      h.type = 'button'; h.title = esc(g.d || g.t);
      h.onclick = function () { openGroup(g.id, true); };
      var body = el('div', 'wb-g-b');
      function leafBtn(lf, num) {
        var b = el('button', 'wb-leaf',
          '<span class="wb-ltx">' + esc(lf.t) + '</span>' +
          (lf.tag ? '<span class="wb-ltag">' + esc(lf.tag) + '</span>' : ''));
        b.type = 'button'; b.title = esc(lf.d || lf.t);
        b.onclick = function (ev) { ev.stopPropagation(); activate(g, lf, b); };
        return b;
      }
      var n = 0;
      g.leaves.forEach(function (lf) {
        var b = leafBtn(lf, (++n));
        if (gi === 0 && n === 1) b.classList.add('on');
        body.appendChild(b);
      });
      box.appendChild(h); box.appendChild(body);
      tree.appendChild(box);
    });
    s.appendChild(tree);
    s.appendChild(el('div', 'wb-side-ft',
      '<div class="wb-mini"><b>导航树：</b>一级分组 → 二级条目，点击切换主工作区视图。</div>'));
    side = s;
    return s;
  }

  function openGroup(id, fromClick) {
    curGroup = id;
    $$('.wb-g', shell).forEach(function (b) {
      var on = (b.id === 'wbG_' + id);
      b.classList.toggle('open', on);
      b.classList.toggle('on', on);
    });
    if (fromClick) {
      /* 点一级只展开层级，不擅自替用户决定二级 —— 层级是一级一级找的 */
      updateCrumb(null);
    }
  }

  /* ---------------- 主工作区 ---------------- */
  /* ---------------- 解读页顶部锚点目录（替代侧栏树） ---------------- */
  function buildAnchors() {
    var bar = el('div', 'wb-anchors'); bar.id = 'wbAnchors';
    TREE.forEach(function (g) {
      var box = el('div', 'an-g');
      box.appendChild(el('span', 'an-glab', esc(g.t)));
      g.leaves.forEach(function (lf) {
        var b = el('button', 'an-l' + (g === TREE[0] && lf === g.leaves[0] ? ' on' : ''), esc(lf.t));
        b.type = 'button'; b.title = esc(lf.d || lf.t);
        b.onclick = function () { activate(g, lf, b); };
        box.appendChild(b);
      });
      bar.appendChild(box);
    });
    return bar;
  }

  /* ---------------- 更多工具（CAD 工具栏收进左栏折叠区） ---------------- */
  function buildMoreTools() {
    var box = el('details', 'wb-more');
    box.innerHTML = '<summary>更多工具</summary>';
    var grid = el('div', 'wb-more-grid');
    RIBBON.forEach(function (grp) {
      grid.appendChild(el('div', 'wb-more-lab', esc(grp.lab)));
      grp.tools.forEach(function (t, i) {
        var b = el('button', 'wb-tool', esc(t.t));
        b.type = 'button'; b.title = esc(t.t);
        b.onclick = function () { runTool(t); };
        grid.appendChild(b);
      });
    });
    box.appendChild(grid);
    return box;
  }

  function buildMain() {
    var m = el('div', 'wb-main');
    var hd = el('div', 'wb-main-hd');
    var t = el('div', 'wb-mh-t');
    mhTitle = el('h2', '', esc(TREE[0].leaves[0].t));
    mhDesc = el('p', '', esc(TREE[0].leaves[0].d || TREE[0].d || ''));
    t.appendChild(mhTitle); t.appendChild(mhDesc); hd.appendChild(t);
    var right = el('div', 'wb-mh-r');
    var pathEl = el('div', 'wb-path', '01 / ' + String(TREE[0].leaves.length).padStart(2, '0'));
    right.appendChild(pathEl); statusEls.path = pathEl;
    var back = el('button', 'wb-tbtn', '<span class="ic">⌂</span>回到总览');
    back.type = 'button';
    back.onclick = function () { activate(TREE[0], TREE[0].leaves[0], null); };
    right.appendChild(back);
    hd.appendChild(right);
    m.appendChild(hd);
    /* 解读页：分区视图靠顶部锚点目录切换，不再占一列侧栏 */
    if (PARTITION) m.appendChild(buildAnchors());

    stage = el('div', 'wb-stage');
    stage.id = 'wbStage';
    /* 四页主容器不同：解读页 body>.wrap、设计台 body>.workspace、
       生成器 body>main.layout、原件页 body>.wrap。按页精确取，避免误抓
       .topbar 内部的 .wrap（那个只是顶栏内衬）。 */
    var MAIN_SEL = {
      index: 'body > .wrap',
      design: 'body > .workspace',
      generator: 'body > main.layout',
      reader: 'body > .wrap'
    }[path] || 'body > .wrap';
    var wraps = $$('.wrap, .workspace, main.layout');
    var wrap = $(MAIN_SEL)
      || wraps.filter(function (n) { return n.parentElement === DOC.body && n.querySelector('.card, .workspace, .docpanel, .entry, .panel'); })[0]
      || wraps.filter(function (n) { return n.parentElement === DOC.body; })[0]
      || wraps[0] || null;
    if (wrap) {
      /* 只搬运容器，子节点与脚本引用全部保留 */
      mainWrap = wrap;
      wrap.classList.add('wb-main-node');
      stage.appendChild(wrap);
      if (PARTITION) partition(wrap);
    } else {
      var fallback = el('div', 'wrap');
      $$('body > div, body > section, body > main').forEach(function (n) {
        if (n === shell || n.classList.contains('gate-mask') || n.id === 'toastHost') return;
        fallback.appendChild(n);
      });
      mainWrap = fallback;
      fallback.classList.add('wb-main-node');
      stage.appendChild(fallback);
      if (PARTITION) partition(fallback);
    }

    var simstage = el('div', 'wb-simstage');
    simstage.id = 'wbSimStage';
    simstage.appendChild(el('div', 'wb-simbar',
      '<b>仿真后处理 · 主工作区</b><span>对标 MIDAS 位移 / 内力结果 · 由右栏角落提升为一等公民</span>' +
      '<button class="wb-tbtn wb-simback" type="button">← 返回设计画布</button>'));
    $('.wb-simback', simstage).onclick = function () {
      activate(TREE[0], TREE[0].leaves[0], null);
    };
    stage.appendChild(simstage);
    m.appendChild(stage);
    main = m;
    return m;
  }

  /* ---------------- 状态栏（只留 内核 / 后端 / 视图 三项，可隐藏） ---------------- */
  function buildStatus() {
    var st = el('div', 'wb-status');
    function seg(html, cls) { var d = el('div', 'wb-sseg' + (cls ? ' ' + cls : ''), html); st.appendChild(d); return d; }
    statusEls.kernel = seg('<i></i>内核 <b id="wbSKernel">—</b>');
    statusEls.backend = seg('<b id="wbSBackend">NODE</b> · 计算服务');
    st.appendChild(el('div', 'wb-spacer'));
    statusEls.view = seg('视图 <b id="wbSView">—</b>');
    var fold = el('button', 'wb-sfold', LS.get(KEY_STATUS, '1') === '0' ? '▴' : '▾');
    fold.type = 'button'; fold.title = '收起 / 展开状态栏';
    fold.onclick = function () {
      var off = !shell.classList.contains('wb-status-off');
      shell.classList.toggle('wb-status-off', off);
      LS.set(KEY_STATUS, off ? '0' : '1');
      fold.textContent = off ? '▴' : '▾';
      try { G.dispatchEvent(new Event('resize')); } catch (e) {}
    };
    st.appendChild(fold);
    return st;
  }

  /* ---------------- 激活二级条目 ---------------- */
  function updateCrumb(leaf) {
    var g = TREE.filter(function (x) { return x.id === curGroup; })[0] || TREE[0];
    crumb1.textContent = g.t;
    crumb2.textContent = leaf ? (leaf.__sub ? leaf.__sub + ' · ' + leaf.t : leaf.t) : '选择二级条目';
    if (leaf) { mhTitle.textContent = leaf.t; mhDesc.textContent = leaf.d || g.d || ''; }
    else { mhTitle.textContent = g.t; mhDesc.textContent = g.d || '展开下方二级条目进入具体内容'; }
    var idx = 0;
    TREE.forEach(function (gg) { gg.leaves.forEach(function (ll) { idx++; if (leaf && ll === leaf) statusEls.path.textContent = gg.t + (ll.__sub ? ' › ' + ll.__sub : '') + ' › ' + ll.t; }); });
    if (!leaf) statusEls.path.textContent = 'L1 · ' + g.t;
    if (statusEls.view) {
      var vb = $('#wbSView'); if (vb) vb.textContent = leaf ? leaf.t : g.t;
    }
  }

  function activate(g, leaf, btn) {
    openGroup(g.id, false);
    $$('.wb-leaf, .wb-anchors .an-l', shell).forEach(function (b) { b.classList.remove('on'); });
    if (btn) btn.classList.add('on');
    curLeaf = leaf;
    updateCrumb(leaf);

    if (leaf.v === 'sim') { mountSim(); return; }
    unmountSim();
    applyView(leaf.v);

    /* analysis 视图内部再分一层：结果 / 范式 / 证据 */
    var ag = $('#agConsole');
    if (ag) {
      if (leaf.sub) ag.setAttribute('data-wb-sub', leaf.sub);
      else ag.removeAttribute('data-wb-sub');
    }
    setTimeout(function () {
      var anchor = null;
      if (leaf.sub === 'result') anchor = $('#result');
      else if (leaf.sub === 'analysis') anchor = $('#agAnalysis');
      else if (leaf.sub === 'paradigm') anchor = $('#agParadigmBox');
      else if (leaf.sub === 'evidence') anchor = $('#agFoot');
      else if (leaf.target) anchor = $(leaf.target);
      if (anchor && stage) {
        try { anchor.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) { anchor.scrollIntoView(); }
        anchor.classList.add('wb-focus');
        setTimeout(function () { anchor.classList.remove('wb-focus'); }, 1400);
      }
      if (leaf.tab) {
        $$('.fw-tab', DOC).forEach(function (t) {
          if (t.textContent.indexOf(leaf.tab) >= 0) t.click();
        });
      }
    }, 80);
  }

  /* ---------------- 工具动作 ---------------- */
  function runTool(t) {
    if (t.act === 'click') {
      var n = DOC.getElementById(t.id);
      if (n) {
        var head = $('.opt-h', n);
        (head || n).click();
        /* 工具栏入口同时把对应工作区带出来 */
        if (PARTITION && (t.id === 'optBuiltin' || t.id === 'optMine' || t.id === 'runBtn')) {
          locateLeaf('input', 0);
        }
        if (t.id === 'agBuiltin' || t.id === 'agUpload' || t.id === 'agParadigm') locateLeafByView('analysis');
      } else toast('当前页面没有「' + t.t + '」入口');
    } else if (t.act === 'view') {
      var g = null, lf = null;
      TREE.forEach(function (gg) { gg.leaves.forEach(function (ll) {
        if (!lf && ll.v === t.v && (!t.sub || ll.sub === t.sub)) { g = gg; lf = ll; }
      }); });
      if (!lf) TREE.forEach(function (gg) { gg.leaves.forEach(function (ll) { if (!lf && ll.v === t.v) { g = gg; lf = ll; } }); });
      if (lf) {
        var btn = findLeafBtn(g, lf);
        activate(g, lf, btn);
      }
    } else if (t.act === 'toggle') {
      if (t.what === 'ribbon') openMorePanel();
      else if (t.what === 'side') toggleSide();
      else toggleColumn(t.what);
    } else if (t.act === 'page') {
      G.location.href = t.href;
    } else if (t.act === 'reload') {
      G.location.reload();
    }
  }
  function findLeafBtn(g, lf) {
    var box = $('#wbG_' + g.id);
    if (box) {
      var idx = g.leaves.indexOf(lf);
      var b = $$('.wb-leaf', box)[idx];
      if (b) return b;
    }
    /* 无侧栏页：用顶部锚点按钮做高亮载体 */
    var anchors = $$('.wb-anchors .an-l');
    var flat = [];
    TREE.forEach(function (gg) { gg.leaves.forEach(function (ll) { flat.push(ll); }); });
    var at = flat.indexOf(lf);
    return at >= 0 ? (anchors[at] || null) : null;
  }
  function locateLeaf(gid, li) {
    var g = TREE.filter(function (x) { return x.id === gid; })[0];
    if (g && g.leaves[li]) activate(g, g.leaves[li], findLeafBtn(g, g.leaves[li]));
  }
  function locateLeafByView(v) {
    TREE.forEach(function (g) { g.leaves.forEach(function (lf) {
      if (lf.v === v && !lf.sub) activate(g, lf, findLeafBtn(g, lf));
    }); });
  }
  function toggleSide() {
    sideOn = !sideOn; LS.set(KEY_SIDE, sideOn ? '1' : '0');
    shell.classList.toggle('wb-side-off', !sideOn);
    if (statusEls.btnSide) statusEls.btnSide.classList.toggle('on', sideOn);
    try { G.dispatchEvent(new Event('resize')); } catch (e) {}
  }
  function toggleColumn(what) {
    var ws = $('.workspace');
    if (!ws) { toast('本页没有三栏工作区'); return; }
    /* 设计台两栏布局：左栏=参数浮层（ws-float-off 收拢为胶囊入口）/ 右栏=证据面板（ws-ev-rail 收拢为边缘细轨） */
    var cls = what === 'left' ? 'ws-float-off' : 'ws-ev-rail';
    ws.classList.toggle(cls);
    try { G.dispatchEvent(new Event('resize')); } catch (e) {}
  }

  /* ---------------- 状态栏轮询（只读，不触发任何计算） ---------------- */
  function refreshStatus() {
    var be = LS.get('tower3d_backend_manual', '');
    var chip = $('.fw-chip.path');
    var txt = chip ? chip.textContent : '';
    var label = /supabase/i.test(be) ? 'SUPABASE' : (/supabase/i.test(txt) ? 'SUPABASE' : 'NODE');
    var b = $('#wbSBackend'); if (b) b.textContent = label;
    if (statusEls.backend) {
      statusEls.backend.classList.toggle('ok', label === 'NODE');
      statusEls.backend.classList.toggle('warn', label !== 'NODE');
    }
    var k = $('#kernState'); var kb = $('#wbSKernel');
    if (kb) kb.textContent = k ? (k.textContent || '—').trim() : '—';
  }

  /* ---------------- 明暗模式：只切深浅，不提供装饰色板 ---------------- */
  function applyThemeMode(mode) {
    var dark = mode === 'dark';
    /* 切换瞬间禁用过渡，保证背景与文字同一帧完成翻转 */
    DOC.body.classList.add('wb-theme-switching');
    ['amber','slate','purple','moss','ember','rose','ice','graphite'].forEach(function (name) {
      DOC.body.classList.remove('wb-theme-' + name);
    });
    DOC.body.classList.toggle('wb-dark', dark);
    requestAnimationFrame(function () {
      requestAnimationFrame(function () { DOC.body.classList.remove('wb-theme-switching'); });
    });
    LS.set(THEME_KEY, dark ? 'dark' : 'light');
    var btn = DOC.getElementById('wbThemeBtn');
    if (btn) {
      btn.classList.toggle('on', dark);
      btn.title = dark ? '当前：深色模式（点击切到浅色）' : '当前：浅色模式（点击切到深色）';
    }
    DOC.dispatchEvent(new CustomEvent('tower-theme-change', { detail: { mode: dark ? 'dark' : 'light' } }));
  }
  function toggleThemeMode() {
    applyThemeMode(DOC.body.classList.contains('wb-dark') ? 'light' : 'dark');
  }
  function initTheme() {
    applyThemeMode(LS.get(THEME_KEY, 'light') === 'dark' ? 'dark' : 'light');
  }

  /* ---------------- 入口模式门（全屏 · 唯一入口 · 写入 tower3d_flow） ----------------
   * 这是四个页面唯一的分流点：选择结果直接写进 Flow 状态，
   * 后续步骤条只读 Flow，不再另存一套 path / gate_shown，避免「反复未解锁」。 */
  var PATH_KEY = 'tower3d_path_v1';
  function flowPath() {
    try { var s = JSON.parse(G.localStorage.getItem('tower3d_flow') || '{}'); return s.path || ''; } catch (e) { return ''; }
  }
  function showModeGate() {
    if (flowPath()) return;                 /* 已选过入口 → 不再拦 */
    var gate = el('div', 'wb-mode-gate',
      '<div class="wb-gate-box">' +
        '<h2>选择使用方式</h2>' +
        '<div class="wb-gate-sub">只需选一次 · 之后顶栏徽标可随时重选</div>' +
        '<div class="wb-gate-opts">' +
          '<div class="wb-gate-opt wb-gate-col">' +
            '<div class="wb-gopt-t">演示模式</div>' +
            '<div class="wb-gopt-d">内置竞赛案例 → 导入内置计算书，渐进体验</div>' +
            '<button class="wb-gate-item" type="button" data-mode="demo" data-path="demo">演示模式<small>内置案例 → 内置计算书 · 预填 + 自动求解</small></button>' +
          '</div>' +
          '<div class="wb-gate-opt wb-gate-col">' +
            '<div class="wb-gopt-t">真实使用</div>' +
            '<div class="wb-gopt-d">先上传赛题 → 再选 从零设计 / 复合计算</div>' +
            '<button class="wb-gate-item" type="button" data-mode="real" data-path="upload">真实使用<small>上传你的赛题 → 从零设计 / 复合计算</small></button>' +
          '</div>' +
        '</div>' +
        '<div class="wb-gate-note">入口写入统一流程状态 · 切换体系会清空当前画布</div>' +
      '</div>');
    DOC.body.appendChild(gate);
    gate.querySelectorAll('.wb-gate-item[data-mode]').forEach(function (btn) {
      btn.onclick = function () {
        var mode = btn.getAttribute('data-mode');
        var path = btn.getAttribute('data-path');
        try {
          LS.set(MODE_KEY, mode);
          LS.set(PATH_KEY, path);              /* 兼容旧键，唯一真源是 tower3d_flow */
          if (G.Flow && G.Flow.setPath) {
            G.Flow.setPath(path);
            G.Flow.unlock(mode === 'demo' ? 4 : 1);   /* 演示四页全解锁；真实从第 1 步开始 */
          }
        } catch (e) {}
        var q = [];
        if (mode === 'demo') q.push('mode=demo');
        if (path === 'upload') q.push('src=upload');
        G.location.href = './index.html' + (q.length ? '?' + q.join('&') : '');
      };
    });
  }

  /* ---------------- 快捷键 ---------------- */
  function bindKeys() {
    DOC.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'b' || e.key === 'B')) { e.preventDefault(); openMorePanel(); }
      else if ((e.ctrlKey || e.metaKey) && e.key === '\\') { e.preventDefault(); toggleSide(); }
      else if (e.altKey && /^[1-4]$/.test(e.key)) {
        e.preventDefault(); G.location.href = STEPS[Number(e.key) - 1].href;
      } else if (e.key === 'Escape' && simMounted) {
        activate(TREE[0], TREE[0].leaves[0], null);
      }
    });
  }

  /* ---------------- 启动 ----------------
   * 工作台外壳默认启用，业务 DOM 与脚本全部保留，只做视图显隐。
   * 用户可在工作台顶栏「侧边栏」按钮或工具栏手动收起。 */
  function init() {
    if ($('#wbShell')) return;
    initTheme();
    /* 先建工作台外壳，再显示模式门（模式门在 DOM 最上层） */
    var link = $('link[href*="workbench.css"]');
    if (!link) {
      link = el('link'); link.rel = 'stylesheet'; link.href = './workbench.css';
      DOC.head.appendChild(link);
    }
    DOC.documentElement.classList.add('wb-on');
    DOC.body.classList.add('wb-on', 'wb-shell-ribbon-on');

    shell = el('div'); shell.id = 'wbShell';
    if (!sideOn) shell.classList.add('wb-side-off');
    if (!HAS_SIDE) shell.classList.add('wb-noside');
    if (LS.get(KEY_STATUS, '1') === '0') shell.classList.add('wb-status-off');
    DOC.body.classList.toggle('wb-shell-ribbon-on', false);

    shell.appendChild(buildTop());
    /* 工具栏已删；侧栏只给生成器 / 原件两份文档页，并挂「更多工具」折叠区 */
    if (HAS_SIDE) {
      var sd = buildSide();
      sd.appendChild(buildMoreTools());
      shell.appendChild(sd);
    }
    shell.appendChild(buildMain());
    shell.appendChild(buildStatus());
    DOC.body.appendChild(shell);

    /* 设计台：把「更多工具」挂进左栏工具面板（没有侧栏时的左栏归属）。
     * 左栏由 flow-bridge 稍后构建，故轮询最多 6 秒等待挂载点。 */
    if (!HAS_SIDE) {
      var attachMore = function () {
        var host = $('.panel.tool .tools') || $('.panel.tool');
        if (!host || host.querySelector('.wb-more')) return false;
        host.appendChild(buildMoreTools());
        return true;
      };
      if (!attachMore()) {
        var tries = 0, iv = setInterval(function () {
          if (attachMore() || ++tries > 20) clearInterval(iv);
        }, 300);
      }
    }

    /* 外壳先交付，后续任何增量失败都不影响工作台已经成立 */
    G.TowerWorkbench = {
      shell: shell, stage: stage,
      go: function (group, leafIndex) { locateLeaf(group, leafIndex); },
      view: function (v) { locateLeafByView(v); },
      toggleSide: toggleSide,
      mountSim: mountSim, unmountSim: unmountSim,
      page: path
    };
    DOC.documentElement.setAttribute('data-wb-stage', 'shell');
    /* 体系标记：CSS 按它收拢入口（正式模式隐藏身份二选一，已在模式门选过） */
    DOC.body.classList.add(MODE ? ('wb-' + MODE) : 'wb-mode-none');

    /* 增量层独立容错：观察后续注入、激活视图、绑定交互 */
    try {
      if (PARTITION && mainWrap && G.MutationObserver) {
        var mo = new MutationObserver(function () {
          try { partition(mainWrap); applyView(curView); } catch (ignored) {}
        });
        mo.observe(mainWrap, { childList: true });
      }
      if (!adoptBackendSeg() && G.MutationObserver) {
        var segMo = new MutationObserver(function () {
          if (adoptBackendSeg()) segMo.disconnect();
        });
        segMo.observe(DOC.body, { childList: true, subtree: true });
      }
      applyView(DEFAULT_VIEW);
      updateCrumb(TREE[0].leaves[0]);
      bindKeys();
      refreshStatus();
      setInterval(refreshStatus, 2500);
      DOC.documentElement.setAttribute('data-wb-stage', 'ready');
      /* 模式门：仅在首次访问（未保存过偏好）时显示 */
      showModeGate();
    } catch (e3) {
      try { DOC.documentElement.setAttribute('data-wb-error', String(e3 && e3.message || e3)); } catch (ignored) {}
    }
  }

  /* 本脚本固定内联在 </body> 之前，DOM 已完整；同步建壳最可靠。 */
  try {
    DOC.documentElement.setAttribute('data-wb-boot', '1');
    init();
  } catch (e) {
    try { DOC.documentElement.setAttribute('data-wb-error', String(e && e.message || e)); } catch (e2) {}
    if (G.console && G.console.error) G.console.error('[TowerWorkbench] init failed:', e);
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
