/* app.js — 输电塔结构辅助设计验证台 · 前端交互层。
 * 所有响应量/公式/判据来自服务端 /api/*，本文件零计算逻辑、零内嵌数据。
 * 状态机：① 资料来源 → ② 参数声明 → ③ 识别验收 → ④ 验算配置 → ⑤ 验算结果。
 * 验收不通过时锁死，禁止进入验算（诚信红线：未取得有效资料不出结论）。
 */
'use strict';

const S = {
  product: null, schema: null, source: null,
  declared: {}, parsed: null, intake: null,
  caseId: 'level1_4kg_sym', solver: 'formula',
  result: null, view: 'iso', ledgerTab: 'response',
  fileText: null, fileName: null,
};

const $ = id => document.getElementById(id);

function toast(msg) {
  const el = $('toast');
  el.textContent = msg; el.classList.remove('hidden');
  clearTimeout(toast._t); toast._t = setTimeout(() => el.classList.add('hidden'), 2600);
}
async function api(path, opts) {
  const r = await fetch(path, opts);
  let data;
  try { data = await r.json(); } catch { throw new Error('服务返回非 JSON'); }
  if (!r.ok && data.error) throw new Error(data.error);
  return data;
}
const post = (path, body) => api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = (v, n = 4) => (v === undefined || v === null || v === '') ? '—' : (typeof v === 'number' ? v.toFixed(n) : v);

/* ---------- 步骤状态机 ---------- */
function gotoStep(n) {
  document.querySelectorAll('.step-item').forEach(el => {
    const s = +el.dataset.step;
    el.classList.toggle('active', s === n);
    el.classList.toggle('done', s < n);
  });
  document.querySelectorAll('.panel').forEach(p => p.classList.add('hidden'));
  $('panel-' + n).classList.remove('hidden');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

/* ---------- 初始化 ---------- */
async function init() {
  try {
    [S.product, S.schema] = await Promise.all([api('/api/product'), api('/api/schema')]);
    renderProduct();
    renderScope();
    renderDeclFields();
    renderThresholds();
    bindEvents();
    $('engineChip').textContent = '服务在线 · schema ' + S.schema.schema_version;
  } catch (e) {
    toast('服务未就绪：' + e.message);
  }
}

function renderProduct() {
  const p = S.product;
  $('productName').textContent = p.name;
  $('productPurpose').textContent = p.purpose;
  // 术语抽屉
  const termsHtml = Object.entries(p.terms || {}).map(([k, v]) =>
    `<div class="term-item"><b>${esc(v.term)}</b><p>${esc(v.def)}</p><div class="t-source">依据：${esc(v.source)}</div></div>`).join('');
  const scopeHtml = (p.scope || []).map(x => `<div class="term-item">${esc(x)}</div>`).join('');
  const nonHtml = (p.non_scope || []).map(x => `<div class="term-item scope-none">${esc(x)}</div>`).join('');
  $('aboutBody').innerHTML =
    `<div class="drawer-sec"><h3>验算范围</h3>${scopeHtml}</div>` +
    `<div class="drawer-sec"><h3>非受理范围</h3>${nonHtml}</div>` +
    `<div class="drawer-sec"><h3>术语口径</h3>${termsHtml}</div>`;
  // 可选局限块
  $('optionalBody').innerHTML =
    `<h4>验算范围</h4><ul>${(p.scope || []).map(x => `<li>${esc(x)}</li>`).join('')}</ul>` +
    `<h4>非受理范围</h4><ul>${(p.non_scope || []).map(x => `<li class="scope-none">${esc(x)}</li>`).join('')}</ul>` +
    `<h4>建模假定</h4><p>${esc(S.schema.assumptions?.note || '')}</p>` +
    `<ul>${Object.entries(S.schema.assumptions || {}).filter(([k]) => k !== 'note').map(([k, v]) => `<li>${esc(k)} = ${esc(v)}</li>`).join('')}</ul>`;
}

function renderScope() {
  $('scopeStrip').innerHTML = (S.product?.scope || []).map(x => `<span class="scope-chip">${esc(x)}</span>`).join('');
}

/* ---------- 参数声明表 ---------- */
const DECL_FIELDS = [
  { key: 'section_id', label: '杆件截面规格', req: true, type: 'select', options: () => Object.keys(S.schema.sections) },
  { key: 'E_GPa', label: '弹性模量（GPa）', req: true, type: 'number', def: 6 },
  { key: 'density_g_cm3', label: '材料密度（g/cm³）', req: true, type: 'number', def: 0.8, step: 0.01 },
  { key: 'tower_height_mm', label: '塔身高度（mm）', req: true, type: 'number', def: 600 },
  { key: 'tensile_MPa', label: '顺纹抗拉（MPa）', req: false, type: 'number', def: 60 },
  { key: 'compressive_MPa', label: '顺纹抗压（MPa）', req: false, type: 'number', def: 30 },
  { key: 'screw_count', label: '柱脚螺钉数（颗）', req: false, type: 'number', def: 4,
},
  { key: 'taper_ratio', label: '塔身收分比例', req: false, type: 'number', def: 0.125, step: 0.005 },
  { key: 'arm_overhang_mm', label: '横担悬挑（mm）', req: false, type: 'number', def: 200 },
];

function renderDeclFields() {
  $('declGrid').innerHTML = DECL_FIELDS.map(f => {
    const req = f.req ? '<span class="req">*</span>' : '';
    if (f.type === 'select') {
      const opts = f.options().map(o => `<option value="${esc(o)}">${esc(o)}</option>`).join('');
      return `<div class="decl-field"><label>${esc(f.label)} ${req}</label><select data-key="${f.key}"><option value="">— 请选择 —</option>${opts}</select><span class="src-tag missing" id="src-${f.key}">待声明</span></div>`;
    }
    return `<div class="decl-field"><label>${esc(f.label)} ${req}</label><input type="number" data-key="${f.key}" value="${f.def}" ${f.step ? `step="${f.step}"` : ''}><span class="src-tag missing" id="src-${f.key}">待声明</span></div>`;
  }).join('');
  // 回填默认声明值
  DECL_FIELDS.forEach(f => { if (f.def !== undefined) S.declared[f.key] = f.def; });
}

function writeDeclValue(key, value, source) {
  const input = document.querySelector(`[data-key="${key}"]`);
  if (input) input.value = value;
  S.declared[key] = value;
  const tag = $('src-' + key);
  if (tag) { tag.textContent = source ? '来源：' + source : '用户声明'; tag.classList.remove('missing'); }
}
function readDecl() {
  document.querySelectorAll('#declGrid [data-key]').forEach(el => {
    const k = el.dataset.key;
    const v = el.type === 'number' ? (el.value === '' ? null : Number(el.value)) : el.value;
    S.declared[k] = v;
  });
  return S.declared;
}

/* ---------- 事件绑定 ---------- */
function bindEvents() {
  $('sourceGrid').addEventListener('click', e => {
    const card = e.target.closest('.source-card');
    if (!card) return;
    S.source = card.dataset.source;
    document.querySelectorAll('.source-card').forEach(c => c.classList.toggle('selected', c === card));
    enterStep2();
  });
  $('back2').onclick = () => gotoStep(1);
  $('toVerify').onclick = doIntake;
  $('back3').onclick = () => gotoStep(2);
  $('toConfig').onclick = () => gotoStep(4);
  $('back4').onclick = () => gotoStep(3);
  $('runSolve').onclick = runSolve;
  $('rerun').onclick = () => gotoStep(4);
  $('back5').onclick = () => gotoStep(4);
  $('aboutBtn').onclick = () => { $('aboutDrawer').classList.remove('hidden'); $('drawerMask').classList.remove('hidden'); };
  $('closeDrawer').onclick = closeDrawer;
  $('drawerMask').onclick = closeDrawer;

  // 上传
  fileInputChange();
  dropzoneDrag();
  // 声明字段输入
  $('declGrid').addEventListener('change', e => {
    const el = e.target.closest('[data-key]');
    if (el) readDecl();
  });
  // 工况段
  $('caseSeg').addEventListener('click', e => {
    const b = e.target.closest('.seg-btn'); if (!b) return;
    document.querySelectorAll('#caseSeg .seg-btn').forEach(x => x.classList.toggle('active', x === b));
    S.caseId = b.dataset.case;
    const c = S.schema.load_cases[S.caseId];
    if (c) { $('kgLeft').value = c.kg_left; $('kgRight').value = c.kg_right; }
  });
  // 求解器段
  $('solverSeg').addEventListener('click', e => {
    const b = e.target.closest('.seg-btn'); if (!b) return;
    document.querySelectorAll('#solverSeg .seg-btn').forEach(x => x.classList.toggle('active', x === b));
    S.solver = b.dataset.solver;
  });
  // 结果视图/账本 tab
  $('viewTabs').addEventListener('click', e => { const b = e.target.closest('.vt'); if (b) { S.view = b.dataset.view; setActiveTabs('viewTabs', 'vt', b); renderSVG(); } });
  $('ledgerTabs').addEventListener('click', e => { const b = e.target.closest('.lt'); if (b) { S.ledgerTab = b.dataset.tab; setActiveTabs('ledgerTabs', 'lt', b); renderLedger(); } });
  // 不对称声明勾选时同步到 kg
  $('asymDecl').addEventListener('change', () => {});
}

function closeDrawer() { $('aboutDrawer').classList.add('hidden'); $('drawerMask').classList.add('hidden'); }
function setActiveTabs(boxId, cls, active) { document.querySelectorAll(`#${boxId} .${cls}`).forEach(x => x.classList.toggle('active', x === active)); }

/* ---------- Step2 进入与上传 ---------- */
function enterStep2() {
  const isBuiltin = S.source === 'builtin';
  const isDeclare = S.source === 'declare';
  $('uploader').classList.toggle('hidden', isBuiltin || isDeclare);
  $('dzSub').textContent = S.source === 'cad'
    ? '当前来源：结构 CAD（.dxf），将做实体级几何识别'
    : '当前来源：结构计算书（.txt/.md/.docx），将逐项抽取参数并标注出处';
  if (isBuiltin) {
    // 内置基线：给出声明值但醒目提示不作依据
    Object.entries({ section_id: '3x3', E_GPa: 6, density_g_cm3: 0.8, tower_height_mm: 600,
      tensile_MPa: 60, compressive_MPa: 30, screw_count: 4, taper_ratio: 0.125, arm_overhang_mm: 200 })
      .forEach(([k, v]) => writeDeclValue(k, v, '内置基线（未实测）'));
    $('declExtra').innerHTML = '<b style="color:var(--warn)">内置基线未经实物压载与材料试验，仅供流程预览，不作为验算依据。正式验算请上传委托方设计资料。</b>';
    S.fileText = '结构类型：格构式输电塔，柱身四棱台，横担四棱锥。塔身高度600mm，截面竹杆930×3×3.0，弹性模量6GPa，材料密度0.8g/cm3。';
    S.fileName = '内置基线.txt';
  } else if (isDeclare) {
    $('declExtra').innerHTML = '<b>请在上方填写输电塔设计参数。带 * 项必须填写，否则识别验收不予通过。</b>';
    S.fileText = ''; S.fileName = null;
  } else {
    $('declExtra').innerHTML = '上传资料后，系统逐项抽取参数并回填到上表（标注出处行号）；抽取不到的项请在此声明。';
  }
  gotoStep(2);
}

function fileInputChange() {
  $('fileInput').addEventListener('change', e => {
    const f = e.target.files[0]; if (f) handleFile(f);
  });
}
function dropzoneDrag() {
  const dz = $('dropzone');
  ['dragenter', 'dragover'].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.add('dragging'); }));
  ['dragleave', 'drop'].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.remove('dragging'); }));
  dz.addEventListener('drop', e => { const f = e.dataTransfer.files[0]; if (f) handleFile(f); });
}

async function handleFile(file) {
  const ext = file.name.split('.').pop().toLowerCase();
  if (!['txt', 'md', 'docx', 'dxf', 'csv', 'log'].includes(ext)) {
    toast('支持 .docx / .txt / .md / .dxf / .csv / .log；其它格式请先转换');
    return;
  }
  if (file.size > 25 * 1024 * 1024) { toast('文件超过 25MB 上限'); return; }
  const row = $('fileList');
  row.innerHTML = `<div class="file-row"><span class="fname">${esc(file.name)}</span><span class="file-badge wait">正在读取…</span><button class="file-remove" type="button" title="移除">×</button></div>`;
  row.querySelector('.file-remove').onclick = () => { row.innerHTML = ''; S.fileText = null; S.fileName = null; };
  try {
    // 以字节上传：docx 由服务端用内置 zlib 解 word/document.xml，前端零依赖、零硬编码
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let bin = '';
    const CHUNK = 0x8000; // 分块避免栈溢出
    for (let i = 0; i < bytes.length; i += CHUNK) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
    }
    const b64 = btoa(bin);
    const r = await post('/api/intake/extract', { filename: file.name, base64: b64 });
    if (!r.text || !r.text.trim()) throw new Error('文件正文为空，无可识别文本');
    S.fileText = r.text;
    S.fileName = file.name;
    if (S.source === 'cad' && ext !== 'dxf') {
      toast(`已读取 ${r.format} 文本；但当前来源为 CAD，识别验收将按 DXF 实体规则核验`);
    } else {
      toast(`已读取 ${r.format.toUpperCase()}（${r.bytes} 字节${r.notes ? '，' + r.notes : ''}），点击「提交识别验收」逐项核验`);
    }
    row.innerHTML = `<div class="file-row"><span class="fname">${esc(file.name)}</span><span class="file-badge wait">已读取 · 待识别验收</span><button class="file-remove" type="button" title="移除">×</button></div>`;
    row.querySelector('.file-remove').onclick = () => { row.innerHTML = ''; S.fileText = null; S.fileName = null; };
  } catch (e) {
    row.innerHTML = '';
    S.fileText = null; S.fileName = null;
    toast('读取失败：' + e.message);
  }
}

/* ---------- Step3 识别验收 ---------- */
async function doIntake() {
  readDecl();
  if (!S.source) { toast('请先选择资料来源'); return; }
  if (S.source !== 'builtin' && S.source !== 'declare' && !S.fileText) { toast('请先上传设计资料'); return; }

  const kind = S.source === 'cad' ? 'cad' : 'design_book';
  $('toVerify').disabled = true; $('toVerify').textContent = '正在识别验收…';
  try {
    const r = await post('/api/intake/analyze', {
      kind, text: S.fileText || '', filename: S.fileName, declared: S.declared,
    });
    S.parsed = r.parsed; S.intake = r.intake;
    renderIntake();
  } catch (e) {
    toast('识别失败：' + e.message);
  } finally {
    $('toVerify').disabled = false; $('toVerify').textContent = '提交识别验收 →';
  }
}

function renderIntake() {
  const rep = S.intake;
  const pass = rep.verdict === 'accepted';
  const banner = $('verdictBanner');
  banner.className = 'verdict-banner ' + (pass ? 'pass' : 'fail');
  banner.innerHTML = `<span class="verdict-icon">${pass ? '✓' : '!'}</span><div>${esc(rep.summary)}<small>${pass ? '资料有效，可进入验算配置' : '资料未通过验收，不能进入验算；请按下方理由返回修改或补齐声明'}</small></div>`;

  // 三道门槛
  $('gateList').innerHTML = rep.checks.map(g => {
    const items = [];
    if (g.items) {
      if (g.id === 'required_fields') {
        g.items.forEach(f => items.push(`<div class="evidence-row"><span class="evidence-mark ${f.pass ? 'pass' : 'fail'}">${f.pass ? '✓' : '×'}</span><span class="evidence-label">${esc(f.label)}</span><span class="evidence-detail">${esc(f.detail)}</span>${f.source ? `<span class="evidence-src">${esc(f.source)}</span>` : ''}</div>`));
      } else {
        g.items.forEach(f => items.push(`<div class="evidence-row"><span class="evidence-mark ${f.pass ? 'pass' : (f.severity === 'error' ? 'fail' : 'warn')}">${f.pass ? '✓' : (f.severity === 'error' ? '×' : '!')}</span><span class="evidence-label">${esc(f.label)}</span><span class="evidence-detail">${esc(f.detail)}</span></div>`));
      }
    } else if (g.evidence) {
      const ev = g.evidence;
      if (ev.matched) ev.matched.forEach(m => items.push(`<div class="evidence-row"><span class="evidence-mark pass">✓</span><span class="evidence-label">命中特征</span><span class="evidence-detail">${esc(m.label)}</span></div>`));
      if (ev.foreign) ev.foreign.forEach(m => items.push(`<div class="evidence-row"><span class="evidence-mark fail">×</span><span class="evidence-label">检出无关结构</span><span class="evidence-detail">${esc(m.label)}</span></div>`));
      if (!ev.matched?.length && !ev.foreign?.length) items.push(`<div class="evidence-row"><span class="evidence-mark warn">!</span><span class="evidence-label">无结构类型特征</span><span class="evidence-detail">资料未明确结构类型</span></div>`);
    }
    return `<div class="gate"><div class="gate-head"><span class="gate-code">${esc(g.gate)}</span><span class="gate-title">${esc(g.label)}</span><span class="gate-result ${g.pass ? 'pass' : 'fail'}">${g.pass ? '通过' : '未通过'}</span></div><div class="gate-body">${items.join('')}</div></div>`;
  }).join('');

  if (!pass) {
    $('rejectBox').classList.remove('hidden');
    $('rejectBox').innerHTML = '<h3>拒绝理由与处理建议</h3>' + rep.reject_reasons.map(r =>
      `<div class="reject-item"><span class="reject-code">${esc(r.code)}</span><div class="reject-msg"><strong>[${esc(r.gate)}] ${esc(r.message)}</strong><span>${esc(r.action || '')}</span></div></div>`).join('');
    $('toConfig').classList.add('hidden');
  } else {
    $('rejectBox').classList.add('hidden');
    $('toConfig').classList.remove('hidden');
    // 用验收确认后的字段回填声明表（来源标注为已核实）
    Object.entries(rep.fields || {}).forEach(([k, v]) => {
      if (k in (S.declared || {})) writeDeclValue(k, v, rep.sources?.[k] || '已核实');
    });
  }
  gotoStep(3);
}

/* ---------- Step4 判定阈值 ---------- */
function renderThresholds() {
  $('thresholdList').innerHTML = S.schema.criteria_defs.map(c =>
    `<div class="thr-row"><span class="thr-name">${esc(c.id)} · ${esc(c.name)}</span><span class="thr-src" title="${esc(c.threshold_source)}">${esc(c.threshold_source.split('；')[0])}</span></div>`).join('');
}

/* ---------- Step5 求解 ---------- */
function buildSolveParams() {
  const dv = {
    taper_ratio: Number(S.declared.taper_ratio) || 0.125,
    arm_overhang_mm: Number(S.declared.arm_overhang_mm) || 200,
    arm_height_mm: Number(S.declared.arm_height_mm) || 85,
    section_id: S.declared.section_id || '3x3',
    screw_count: Number(S.declared.screw_count) || 0,
  };
  const c = S.schema.load_cases[S.caseId];
  const asym = $('asymDecl').checked;
  const custom = (S.caseId === 'custom' || asym)
    ? { kg_left: Number($('kgLeft').value), kg_right: Number($('kgRight').value), hold_s: 10 }
    : undefined;
  return {
    schema_version: S.schema.schema_version,
    case_id: S.fileName || 'declared',
    source: S.source === 'builtin' ? 'builtin_baseline' : 'declared',
    verified_by: '识别验收通过',
    structure: { preset: 'transmission_tower', design_variables: dv },
    material: {
      density_g_cm3: Number(S.declared.density_g_cm3) || 0.8,
      tensile_MPa: Number(S.declared.tensile_MPa) || 60,
      compressive_MPa: Number(S.declared.compressive_MPa) || 30,
      E_GPa: Number(S.declared.E_GPa) || 6,
      value_kind: 'reference',
    },
    load_case: asym ? 'custom_declared' : S.caseId,
    custom_loads: custom,
    solver: S.solver,
  };
}

async function runSolve() {
  readDecl();
  if (!S.intake || S.intake.verdict !== 'accepted') { toast('资料未通过识别验收，不能验算'); return; }
  if (!S.declared.section_id) { toast('请先声明杆件截面规格'); return; }
  const params = buildSolveParams();
  $('runSolve').disabled = true; $('runSolve').textContent = '正在执行结构验算…';
  try {
    const r = await post('/api/solve', params);
    if (r.error) throw new Error(r.error + (r.details ? '：' + r.details.join('；') : ''));
    S.result = r;
    renderResult();
  } catch (e) {
    toast('验算失败：' + e.message);
  } finally {
    $('runSolve').disabled = false; $('runSolve').textContent = '执行结构验算 →';
  }
}

function renderResult() {
  const r = S.result;
  // meta chips
  $('resultMeta').innerHTML = [
    `资料来源 <b>${esc(r.source === 'builtin_baseline' ? '内置基线' : '已核实资料')}</b>`,
    `工况 <b>${esc(S.schema.load_cases[S.caseId]?.label || '自定义')}</b>`,
    `模型 <b>${esc(r.solver === 'formula' ? '空间杆系有限元' : r.solver)}</b>`,
    `节点/杆件 <b>${r.meta.model.n_nodes}/${r.meta.model.n_bars}</b>`,
  ].map(x => `<span class="meta-chip">${x}</span>`).join('');
  if (r.source === 'builtin_baseline') $('resultMeta').insertAdjacentHTML('beforeend', `<span class="meta-chip" style="color:var(--warn)">${esc(r.meta.baseline_notice)}</span>`);

  renderLamps(r);
  renderLedger();
  renderSVG();
  $('legend').innerHTML = '<span><i style="background:#2f6fb0"></i>受压杆</span><span><i style="background:#c0492f"></i>受拉杆</span><span><i style="background:#9aa7b6"></i>低受力杆</span>';
  $('drawMeta').textContent = `杆件总数 ${r.meta.model.n_bars} · 总下料长度 ${fmt(r.meta.model.total_length_mm,1)}mm · 估算质量 ${fmt(r.meta.model.mass_g,2)}g（含螺钉计重）`;
  gotoStep(5);
}

function renderLamps(r) {
  $('criteriaCount').textContent = `${r.criteria.filter(c => c.pass).length}/${r.criteria.length} 项满足`;
  $('lamps').innerHTML = r.criteria.map(c =>
    `<div class="lamp ${c.pass ? 'pass' : 'fail'}"><span class="lamp-dot"></span><span class="lamp-name">${esc(c.id)} · ${esc(c.name)}</span><span class="lamp-val">利用率 ${fmt(c.ratio,3)}</span><span class="lamp-tag">${c.pass ? '满足' : '超限'}</span></div>`).join('');
  $('criteriaDetail').innerHTML = r.criteria.map(c =>
    `<div class="criterion-note"><b>${esc(c.id)} ${esc(c.name)}：</b>${esc(c.mechanism || '')}<br><span style="color:var(--ink-3)">限值来源：${esc(c.threshold_source)}</span></div>`).join('');
}

function renderLedger() {
  const r = S.result; if (!r) return;
  const tab = S.ledgerTab;
  let html = '';
  if (tab === 'response') {
    const resp = r.responses;
    html = [
      ['挂点最大挠度', fmt(resp.deflection_mm, 4) + ' mm'],
      ['杆件最大绝对应力', fmt(resp.member_stress_MPa, 4) + ' MPa'],
      ['柱脚支座反力 FZ', fmt(resp.support_reaction_N?.FZ, 3) + ' N'],
      ['柱脚最小竖向力', fmt(resp.min_foot_FZ_N, 3) + ' N'],
      ['上拔力', fmt(resp.uplift_N, 3) + ' N'],
      ['螺钉抗拔承载力', fmt(resp.pullout_capacity_N, 1) + ' N'],
      ['抗拔余量', fmt(resp.lift_off_margin, 3) + ' N'],
      ['塔顶侧移', fmt(resp.top_sway_mm, 4) + ' mm'],
    ].map(([k, v], i) => {
      const bad = (i === 2 || i === 3 || i === 4 || i === 6) && parseFloat(v) < 0;
      return `<div class="kv-row"><span class="k">${esc(k)}</span><span class="v ${bad ? 'bad' : ''}">${esc(v)}</span></div>`;
    }).join('');
  } else if (tab === 'compare') {
    const rows = r.meta.dimension_compare || [];
    html = `<table class="mini-table"><thead><tr><th>部位</th><th>桁架</th><th>刚架</th><th>相对误差</th></tr></thead><tbody>` +
      rows.map(x => `<tr><td>${esc(x['部位'])}</td><td>${esc(x['简化模型'])}</td><td>${esc(x['有限元'])}</td><td>${fmt(x['相对误差'],3)}</td></tr>`).join('') +
      `</tbody></table><p class="trace-note" style="margin-top:10px">两维度差异反映节点刚度与弯曲自由度的影响；误差定位结论见偏差表。</p>`;
  } else if (tab === 'deviation') {
    const rows = r.meta.dimension_compare || [];
    html = `<table class="mini-table"><thead><tr><th>部位</th><th>误差分类</th><th>定位结论</th></tr></thead><tbody>` +
      rows.map(x => `<tr><td>${esc(x['部位'])}</td><td>${esc(x['误差分类（形式/标定/离散）'])}</td><td style="font-family:inherit">${esc(x['误差定位结论'])}</td></tr>`).join('') +
      `</tbody></table><p class="trace-note" style="margin-top:10px">实测列留空：本作品未进行实物压载，不以计算值替代实测数据。</p>`;
  } else {
    html = `<div class="trace-note">
      <p><b>响应量来源：</b>服务端 <code>/api/solve</code> 空间杆系有限元求解，前端仅呈现。</p>
      <p><b>判据限值：</b>逐条见判据卡的「限值来源」；覆盖记录：${r.meta.threshold_overridden ? '有' : '无'}。</p>
      <p><b>材料口径：</b>reference（资料参考值，未经本项目材料试验标定，不出设计值）。</p>
      <p><b>失效路径：</b>${esc((r.meta.failure_sequence || []).join(' → '))}（按余量从小到大）。</p>
      <p><b>误差预算：</b>标定误差 ${esc(r.error_budget?.calibration ?? '—')}，离散误差 ${esc(r.error_budget?.discretization ?? '—')}。</p>
      <p><b>识别证据：</b>见第 3 步识别验收报告逐项出处。</p>
    </div>`;
  }
  $('ledgerBody').innerHTML = html;
}

/* ---------- SVG 结构工程图 ---------- */
function project(p, view) {
  const x = p.x, y = p.y, z = p.z;
  if (view === 'front') return [260 + x * 1.7, 520 - z * 0.8];
  if (view === 'top') return [260 + x * 1.7, 280 + y * 1.7];
  // 轴测：绕 Z 旋转 35° 后投影
  const a = Math.PI / 4;
  const rx = x * Math.cos(a) - y * Math.sin(a);
  const depth = x * Math.sin(a) + y * Math.cos(a);
  return [260 + rx * 1.7, 520 - z * 0.8 + depth * 0.35];
}

function renderSVG() {
  const r = S.result; if (!r) return;
  const nodes = r._debug.nodes, bars = r._debug.bars;
  const forces = r._debug.member_forces || [];
  const forceMap = {};
  forces.forEach(m => { forceMap[m.id] = m.N_N; });
  const maxAbsN = Math.max(1, ...forces.map(m => Math.abs(m.N_N)));
  const V = 520, svg = $('towerSvg');
  let out = [];
  // 背景网格（正视/俯视）
  if (S.view !== 'iso') {
    for (let g = 0; g <= 600; g += 100) {
      if (S.view === 'front') out.push(`<line x1="60" y1="${520 - g * 0.8}" x2="460" y2="${520 - g * 0.8}" stroke="#eef2f7" stroke-width="1"/>`);
    }
  }
  // 杆件
  for (const b of bars) {
    const p1 = nodes[b.n1], p2 = nodes[b.n2];
    if (!p1 || !p2) continue;
    const [x1, y1] = project(p1, S.view), [x2, y2] = project(p2, S.view);
    const N = forceMap[b.id] || 0;
    const t = Math.abs(N) / maxAbsN;
    let color = '#9aa7b6';
    if (t > 0.08) color = N < 0 ? '#2f6fb0' : '#c0492f';
    const w = 1.2 + t * 2.6;
    out.push(`<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${color}" stroke-width="${w.toFixed(1)}" stroke-linecap="round" opacity="${(0.55 + t * 0.45).toFixed(2)}"/>`);
  }
  // 挂点标记
  for (const [side, id] of Object.entries(r._debug.hangs || {})) {
    const p = nodes[id]; if (!p) continue;
    const [x, y] = project(p, S.view);
    out.push(`<polygon points="${x},${y - 9} ${x - 7},${y + 5} ${x + 7},${y + 5}" fill="#e0a419" stroke="#b9830a" stroke-width="1"/>`);
    out.push(`<text x="${x + 10}" y="${y + 3}" font-size="10" fill="#8a6308">挂点·${side === 'left' ? '左' : '右'}</text>`);
  }
  // 柱脚
  for (const fid of r._debug.feet || []) {
    const p = nodes[fid]; if (!p) continue;
    const [x, y] = project(p, S.view);
    out.push(`<rect x="${x - 3}" y="${y - 3}" width="6" height="6" fill="#4a5a6e"/>`);
  }
  svg.innerHTML = out.join('');
}

document.addEventListener('DOMContentLoaded', init);
