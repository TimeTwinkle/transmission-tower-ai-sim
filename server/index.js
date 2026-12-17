/* server/index.js — 输电塔计算服务（Node 端唯一计算真身 + 静态托管）。
 *
 * 计算内核：server/kernel/engine.js（core/*.py 的 Node 移植，直接刚度法 / 判据 / 解析 / 解读）。
 * 所有响应量都在本进程内算出，前端只发 fetch、只呈现，没有任何浏览器端计算兜底。
 *
 * API
 *  GET  /api/health              服务/内核状态 + 真实调用计数（前端态势灯的数据源）
 *  GET  /api/schema              常量、截面库、工况、判据与假定
 *  GET  /api/product             产品定位/术语口径
 *  GET  /api/baseline            内置基线参数（未实测，仅预览）
 *  GET  /api/template/tower      内置输电塔最小模板（节点/杆件/支座）
 *  GET  /api/requirement/builtin 内置赛题原文
 *  POST /api/requirement/read    {text,name} → 要求解读（约束/判据/关系/结论门）
 *  POST /api/solve               单工况求解（预设塔或通用杆系）
 *  POST /api/solve/all           多工况求解
 *  POST /api/design/simulate     画布模型 → 空间刚架位移/内力/反力
 *  POST /api/intake/extract      {filename,base64} → 纯文本（docx/txt/md/dxf）
 *  POST /api/parse/cad           DXF 文本 → 节点/杆件/标注
 *  POST /api/parse/design-book   计算书文本 → 逐项抽取 + 证据行
 *  GET  /api/verify/results      V&V 验证套件结果汇总（门/证据等级，读 verify/results/*-latest.json）
 *  GET  /api/combo               ULS/SLS 荷载组合（实时计算，带全链路证据标注）
 *  GET  /api/data/status         标定数据仓状态（未收数据 → 未确认，绝不编造）
 *  POST /api/data/ingest         {csv,meta} → 载荷-位移 CSV 入库 + 拟合分布（溯源 sha256）
 *  GET  /api/evidence/frozen     冻结证据链（param/result/evidence 三层 JSON）
 *  GET  /api/evidence/package.zip 离线证据包（三层 JSON + 内核 + rerun.js + README）
 *  GET  /api/agent/capabilities    Agent / 模型 / 图片解析能力状态（只回显状态，不回显密钥）
 *  GET  /api/agent/paradigm        以内置赛题为示例归纳的通用输电塔建模赛题范式
 *  POST /api/agent/analyze        计算书分析 + 通用范式 + NODE 强约束证据
 *  POST /api/agent/induce          以给定样本归纳范式
 *  其它                          public/ 静态资源
 */
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { URL } = require('node:url');
const supaBridge = require('./supabase-bridge.js');   /* Supabase 接管：与前端集中模块同一份源码 */
const agentService = require('./agent/service.js');   /* Agent AI / NODE 强约束层：Node 侧唯一真身 */
const audit = require('./audit.js');                 /* 请求审计 + 内核指纹（监管兜底：每个 /api/* 留痕，可自证"真调过"） */
const caseValues = require('./core/case-values.js');  /* 案例取值（reference 只放定义） */
const builtinCase = require('./core/builtin-case.js'); /* 内置案例兼容壳（唯一数据源 = case-registry 扫描 server/data/cases/*） */
const caseRegistry = require('./core/case-registry.js'); /* 案例注册表：扫描 server/data/cases/*，新增案例不改常量 */
const structureTypes = require('./core/structure-types.js'); /* 结构类型配置：几何/约束 schema/判据集合/单位按 type 选取 */
const loadcases = require('./core/loadcases.js');    /* 工况单一真源（数据驱动 · 不写死 3 段） */
const stabilityLib = require('./core/stability.js'); /* 稳定系数曲线库（按赛题选择 · 不写死） */

const ROOT = path.resolve(__dirname, '..');
/* 静态目录：优先 PUBLIC_DIR；否则 public/ 存在时用 public/（云托管打包布局），
 * 再否则用 web-v05/dist（唯一 UI，SPA 需配 SPA_FALLBACK=1）。
 * 2026-12-16 移出工作空间：single-source/ 已移至 ../transmission-tower-out/（归档参照，不再托管）。 */
const PUBLIC = path.resolve(process.env.PUBLIC_DIR
  || (fs.existsSync(path.join(ROOT, 'public')) ? path.join(ROOT, 'public')
    : path.join(ROOT, 'web-v05', 'dist')));
if (!fs.existsSync(PUBLIC)) {
  console.warn('[tower] 静态目录不存在：' + PUBLIC + '（/api/* 仍可用；页面会 404）');
}
const PORT = Number(process.env.PORT || 8000);
const HOST = process.env.HOST || '0.0.0.0';
const STARTED_AT = Date.now();

/* ---------- 计算内核加载 ----------
 * 内核打包产物以 window.Engine 导出（浏览器/Node 同构）；这里给一个临时 window 注入点，
 * 加载后立刻还原，后续所有计算都发生在本进程。 */
function loadKernel() {
  const prev = global.window;
  const sandbox = {};
  global.window = sandbox;
  try {
    require('./kernel/engine.js');
  } finally {
    if (prev === undefined) delete global.window;
    else global.window = prev;
  }
  const k = sandbox.Engine;
  if (!k || typeof k.solve !== 'function' || typeof k.simulateCanvas !== 'function') {
    throw new Error('计算内核加载失败：kernel/engine.js 未导出预期接口');
  }
  return k;
}
const kernel = loadKernel();
agentService.setKernel(kernel);   /* Agent 层共用同一份真实内核，避免重复加载 / 缓存导致拿不到 Engine */
const { listInstances, instancesBase } = require('./intake/instance-store.js');
/* 卡片类接口共用：请求体 → { instance_id, facts }；实例不存在返回 404 描述，缺参返回 null */
function resolveFactsInput(b) {
  if (b.instance_id) {
    const instanceId = String(b.instance_id);
    const consPath = path.join(instancesBase(ROOT), instanceId, 'constraints.json');
    if (!fs.existsSync(consPath)) return { status: 404, error: '实例不存在：' + instanceId };
    return { instance_id: instanceId, facts: JSON.parse(fs.readFileSync(consPath, 'utf8')).facts || {} };
  }
  if (b.facts && typeof b.facts === 'object') return { instance_id: null, facts: b.facts };
  return null;
}
const terms = require('./kernel/terms.js');
/* 任务台账：实例仓库的唯一读取口。只报"仓库里真实存在的东西"，不推断建模/交付状态。 */
function readJsonSafe(p, dflt) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (_) { return dflt; }
}
function listInstanceRows() {
  return listInstances(ROOT).map((it) => {
    const src = readJsonSafe(path.join(it.dir, 'source.json'), {});
    const cons = readJsonSafe(path.join(it.dir, 'constraints.json'), {});
    const facts = cons.facts || {};
    const keys = Object.keys(facts);
    const withValue = keys.filter((k) => {
      const f = facts[k] || {};
      return f.present !== false && f.value != null && f.value !== '';
    });
    const cls = cons.classification || {};
    return {
      instance_id: it.instance_id,
      created_at: src.created_at || cons.created_at || it.created_at,
      filename: src.original_filename || null,
      bytes: src.bytes != null ? src.bytes : null,
      read_method: src.read_method || null,
      read_quality: src.read_quality != null ? src.read_quality : null,
      is_constraint_doc: typeof cls.is_constraint_doc === 'boolean' ? cls.is_constraint_doc : null,
      keyword_hits: Array.isArray(cls.hits) ? cls.hits.length : null,
      keyword_total: cls.total_keywords != null ? cls.total_keywords : null,
      facts_total: keys.length,
      facts_with_value: withValue.length,
      unresolved: Array.isArray(cons.unresolved) ? cons.unresolved.length : 0,
    };
  }).sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
}
const { parseDxf } = require('./parse/cad.js');
const { parseDesignBook } = require('./parse/designBook.js');
const { mapToModel } = require('./parse/mapper.js');
const ocr = require('./intake/ocr.js');
const { extractDocxText } = require('./intake/office.js');
const { extractPdfText } = require('./intake/pdf.js');
const { extractDocText } = require('./intake/doc.js');
const design = require('./design/review.js');
const designCommit = require('./design/commit.js');
const { runCombinations } = require('./design/combo.js');
const calib = require('./data/calibrate.js');
const { buildOfflinePackage } = require('./export/offline.js');
const { buildTrace } = require('./kernel/trace.js');
const { checkTopology, classifyIssues } = require('./kernel/topology.js');   /* D4 网格体检（求解前门禁） */
const { identifyBoundary } = require('./kernel/boundary.js');               /* D3 支座/挂点识别（边界缺失时建议） */
const { onSolveFail } = require('./kernel/fallback.js');                    /* E3 失败降级话术（不静默改值） */
const domainJudge = require('./kernel/domain.js');                          /* D1 第1层域判定（无 LLM · 字段库驱动） */
const { renderCalcBook } = require('./report/calcBook.js');
const { buildCalcBookDocx } = require('./report/docx.js');
const { planTower } = require('./design/towerGen.js');
const { presetOverhangFromTopEdge } = require('./design/from-fields.js');
const fieldLibrary = require('./param/field-library.js');   /* 全参量底座：字段定义唯一真源 */
const paramProfiles = require('./param/profiles.js');       /* 五入口 profile：共用底座，差异只在范围与必需集 */
const { deriveDesignVars } = require('./param/derive-design.js');  /* 设计变量反推：不空想 */
const kvEngine = require('./param/kv-engine.js');          /* 35 字段 KV 四档引擎（无 LLM · 三层分组展示数据源） */
const materialSuggest = require('./agent/material-suggest.js'); /* 用材建议 K/V 分工 producer */

/* ---------- 图件 SVG：把 planTower 的真实几何做正交投影 ----------
 * front 看 -y（正视图）、side 看 -x（侧视图）、iso 等测（30°）。
 * 输出独立 SVG（含图框与标题栏），可直接插入计算书。
 */
function buildFigureSvg(plan, view, q) {
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const src = plan.solver || plan.model || {};   // planTower 把同一张网放在 solver / model 下
  const nodes = src.nodes || plan.nodes || [];
  const bars = src.bars || plan.bars || [];
  const fixed = new Set(((src.fixed_nodes || plan.fixed_nodes) || []).map(String));
  const C30 = Math.cos(Math.PI / 6), S30 = Math.sin(Math.PI / 6);
  const pr = (n) => {
    const x = Number(n.x) || 0, y = Number(n.y) || 0, z = Number(n.z) || 0;
    if (view === 'side') return { x: y, y: -z };
    if (view === 'iso') return { x: (x - y) * C30, y: -z + (x + y) * S30 };
    return { x, y: -z };
  };
  const P = new Map(nodes.map((n) => [String(n.id), pr(n)]));
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of P.values()) {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
  }
  if (!Number.isFinite(minX)) { minX = maxX = minY = maxY = 0; }

  const W = view === 'iso' ? 1000 : 780, H = 1100, M = 56, TB = 132;
  const spanX = Math.max(1e-6, maxX - minX), spanY = Math.max(1e-6, maxY - minY);
  const sc = Math.min((W - 2 * M) / spanX, (H - TB - 2 * M) / spanY);
  const ox = M + ((W - 2 * M) - spanX * sc) / 2 - minX * sc;
  const oy = M - minY * sc;
  const X = (v) => ox + v * sc;
  const Y = (v) => oy + v * sc;

  const lines = [];
  for (const b of bars) {
    const a = P.get(String(b.n1)), c = P.get(String(b.n2));
    if (!a || !c) continue;
    lines.push(`<line x1="${X(a.x).toFixed(2)}" y1="${Y(a.y).toFixed(2)}" x2="${X(c.x).toFixed(2)}" y2="${Y(c.y).toFixed(2)}" />`);
  }
  const dots = [];
  for (const n of nodes) {
    const p = P.get(String(n.id));
    if (!p) continue;
    if (fixed.has(String(n.id))) {
      dots.push(`<rect x="${(X(p.x) - 3).toFixed(2)}" y="${(Y(p.y) - 3).toFixed(2)}" width="6" height="6" class="fx" />`);
    } else {
      dots.push(`<circle cx="${X(p.x).toFixed(2)}" cy="${Y(p.y).toFixed(2)}" r="2.6" />`);
    }
  }
  const groundY = Y(0).toFixed(2);
  const viewName = view === 'side' ? '侧视图' : view === 'iso' ? '轴测图' : '正视图';
  const counts = plan.counts || {};
  const params = [
    `塔高 ${q.height || 600} mm`, `底宽 ${q.base || 200} mm`, `顶宽 ${q.top || 50} mm`,
    `横担 ${q.arm || 500} mm`, `层数 ${counts.layers || q.layers || '-'}`,
  ].join(' · ');
  const scaleNote = '1:' + Math.max(1, Math.round(1000 / sc));

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <style>
    .bar{stroke:#24313f;stroke-width:1.15;fill:none}
    circle{fill:#ffffff;stroke:#0b4f8a;stroke-width:1.1}
    .fx{fill:#0b4f8a;stroke:none}
    text{font-family:"Microsoft YaHei",SimSun,sans-serif;fill:#24313f}
  </style>
  <rect x="8" y="8" width="${W - 16}" height="${H - 16}" fill="#ffffff" stroke="#24313f" stroke-width="1.2"/>
  <line x1="${M}" y1="${groundY}" x2="${W - M}" y2="${groundY}" stroke="#7b8797" stroke-width="1" stroke-dasharray="6 4"/>
  <text x="${M}" y="${Number(groundY) + 16}" font-size="10" fill="#7b8797">地面 ±0（单位 mm）</text>
  <g class="bar">${lines.join('')}</g>
  <g>${dots.join('')}</g>
  <g font-size="12">
    <text x="20" y="34" font-size="15" font-weight="bold">输电塔结构 ${viewName}</text>
    <text x="20" y="54" font-size="11">${esc(params)}</text>
    <text x="20" y="70" font-size="11">节点 ${counts.nodes || nodes.length} · 杆件 ${counts.bars || bars.length} · 柱脚 ${fixed.size}</text>
  </g>
  <g transform="translate(8,${H - TB})">
    <rect x="0" y="0" width="${W - 16}" height="${TB - 8}" fill="#f7f9fc" stroke="#24313f" stroke-width="1"/>
    <text x="12" y="20" font-size="11" font-weight="bold">图名：输电塔结构 ${viewName}</text>
    <text x="12" y="38" font-size="10">投影方式：${view === 'iso' ? '等测投影（30°）' : view === 'side' ? '正交投影 · 沿 X 向' : '正交投影 · 沿 Y 向'}</text>
    <text x="12" y="56" font-size="10">比例：${scaleNote}（按 A3 纵向图幅示意）　单位：mm</text>
    <text x="12" y="74" font-size="10">几何来源：server/design/towerGen.js planTower（与求解同一份模型）</text>
    <text x="12" y="92" font-size="10">生成时间：${new Date().toISOString().slice(0, 19).replace('T', ' ')}</text>
    <text x="12" y="110" font-size="9" fill="#7b8797">说明：节点按真实坐标投影；柱脚以实心方块标注；虚线为地面标高。</text>
  </g>
</svg>`;
}

/** 兼容两种入参：{structure:{nodes,bars,...}} 或 {model:{...}}（直接是模型） */
function pickModel(b) {
  const cand = (b && (b.structure || b.model)) || null;
  if (cand && Array.isArray(cand.nodes) && Array.isArray(cand.bars)) return cand;
  return null;
}

/** 内置模板（数字 id / edges / feet）→ 审阅用通用模型 */
function templateToModel(t) {
  const nodes = t.nodes.map(n => ({ id: 'n' + n.id, x: n.x, y: n.y, z: n.z }));
  const bars = t.edges.map(e => ({
    id: 'b' + e.id, n1: 'n' + e.a, n2: 'n' + e.b,
    section: '3x3', group: e.group || 'template',
  }));
  const fixed = t.feet.map(id => 'n' + id);
  const byX = t.nodes.slice().sort((a, b) => Math.abs(b.x) - Math.abs(a.x)).slice(0, 2);
  const load_nodes = byX.map(n => ({ id: 'n' + n.id }));
  return { nodes, bars, fixed_nodes: fixed, load_nodes };
}

/* ---------- 真实调用计数（/api/health 对外可见） ---------- */
const stats = {
  requests: 0, solves: 0, simulations: 0, reads: 0, reviews: 0,
  parses: 0, extracts: 0, last_compute_ms: 0, last_compute_at: null,
};
function mark(kind, ms) {
  stats[kind] = (stats[kind] || 0) + 1;
  stats.last_compute_ms = Math.round(ms * 100) / 100;
  stats.last_compute_at = new Date().toISOString();
}
function timed(kind, fn) {
  const t0 = process.hrtime.bigint();
  try { return fn(); }
  finally { mark(kind, Number(process.hrtime.bigint() - t0) / 1e6); }
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon', '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.woff2': 'font/woff2', '.map': 'application/json; charset=utf-8',
};

function send(res, code, body, type = 'application/json; charset=utf-8', headOnly) {
  const buf = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(code, {
    'Content-Type': type,
    'Content-Length': Buffer.byteLength(buf),
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,HEAD,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store',
  });
  /* 审计留痕：JSON 响应体（<1MB 才保留，控制内存）交给 handler 的 finish 钩子算 sha */
  if (!headOnly && type === 'application/json; charset=utf-8' && typeof buf === 'string' && buf.length < 1e6) {
    res.__resText = buf;
  }
  res.end(headOnly ? undefined : buf);
}
const sendJson = (res, code, obj, headOnly) => send(res, code, withProvenance(res, code, JSON.stringify(obj), headOnly), 'application/json; charset=utf-8', headOnly);

/* 计算类端点统一带 provenance：结果可回溯到"哪一版内核算的、何时算的、哪个通道"。
 * 这是 UI /console 与用户自验"真算 vs 预置"的依据，缺失即审计断链。 */
const COMPUTE_PATHS = new Set([
  '/api/solve', '/api/solve/all',
  '/api/design/simulate', '/api/design/simulate/all',
  '/api/template/tower', '/api/combo',
  '/api/kernel/calc-book', '/api/verify/composite',
  '/api/material/suggest',
  '/api/design/review', '/api/design/auto', '/api/design/sweep',
  '/api/parse/pick-section', '/api/generator/plan', '/api/cards/oneclick',
]);
function withProvenance(res, code, json, headOnly) {
  if (code === 200 && !headOnly && res && res.__apiPath && COMPUTE_PATHS.has(res.__apiPath)) {
    try {
      const o = JSON.parse(json);
      if (o && typeof o === 'object' && !Array.isArray(o)) {
        o.provenance = {
          kernel_sha: audit.kernelFingerprint(),
          kernel_file: 'server/kernel/engine.js',
          computed_at: new Date().toISOString(),
          channel: 'node-local',
          service: 'tower-node-kernel',
        };
        return JSON.stringify(o);
      }
    } catch (_) { /* 非对象响应不改 */ }
  }
  return json;
}

const csvCell = (v) => {
  if (v == null) return '';
  const s = String(v);
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};
/** 计算书矩阵/向量导出（CSV）。返回二维数组；未知矩阵返回 null。 */
function matrixCsv(t, m) {
  const idxMat = (M, label) => {
    const out = [['i', 'j', label]];
    (M || []).forEach((row, i) => Array.from(row, (v, j) => out.push([i, j, v])));
    return out;
  };
  switch (m) {
    case 'K': return idxMat(t.assembly.K, 'K');
    case 'Kff': return idxMat(t.constraints.Kff, 'Kff');
    case 'kloc': return idxMat(t.element_b055 && t.element_b055.kloc, 'kloc_b055');
    case 'kg': return idxMat(t.element_b055 && t.element_b055.kg, 'kg_b055');
    case 'T': return idxMat(t.element_b055 && t.element_b055.T, 'T_b055');
    case 'u': return [['dof', 'u_mm'], ...t.system.u.map((v, i) => [i, v])];
    case 'F': return [['dof', 'F_N'], ...t.system.F.map((v, i) => [i, v])];
    case 'nodes': return [['id', 'x', 'y', 'z', 'ux', 'uy', 'uz', 'mag', 'fixed'],
      ...t.model.nodes.map((n) => [n.id, n.x, n.y, n.z, n.ux, n.uy, n.uz, n.mag, n.fixed])];
    case 'members': return [['id', 'group', 'L_mm', 'N_N', 'stress_MPa'],
      ...t.members.map((x) => [x.id, x.group, x.L_mm, x.N_N, x.stress_MPa])];
    case 'c3': return [['id', 'group', 'L_mm', 'A_mm2', 'I_min_mm4', 'r_mm', 'lambda', 'sigma_cr_MPa', 'N_N', 'sigma_MPa', 'ratio'],
      ...t.c3.all.map((x) => [x.id, x.group, x.L_mm, x.A_mm2, x.I_min_mm4, x.r_mm, x.lambda, x.sigma_cr_MPa, x.N_N, x.sigma_MPa, x.ratio])];
    default: return null;
  }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', c => {
      size += c.length;
      if (size > 30 * 1024 * 1024) { reject(new Error('请求体过大（>30MB）')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        req.__rawText = raw;   /* 审计留痕：请求体原文（finish 钩子算 req_sha 用） */
        resolve(raw ? JSON.parse(raw) : {});
      } catch { reject(new Error('请求体不是合法 JSON')); }
    });
    req.on('error', reject);
  });
}

/* SPA 回退：PUBLIC_DIR 指向 Vite 构建包（web-v05/dist，当前唯一 UI）时，
 * 深链接（/design、/console…）在磁盘上没有对应文件，需回退到 index.html。
 * 显式设 SPA_FALLBACK=0 可关闭（多页 HTML 场景，如指向旧版 single-source 归档）。 */
const SPA_FALLBACK = process.env.SPA_FALLBACK !== '0';

function serveStatic(res, pathname, headOnly, base = PUBLIC) {
  let rel = pathname;
  try { rel = decodeURIComponent(pathname); } catch { /* 保留原样 */ }
  if (rel === '/' || rel === '') rel = '/index.html';
  const file = path.join(base, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
  if (!file.startsWith(base)) return sendJson(res, 403, { error: '禁止访问' }, headOnly);
  const notFound = () => sendJson(res, 404, { error: '未找到资源', path: pathname }, headOnly);
  const spaIndex = () => {
    fs.readFile(path.join(base, 'index.html'), (e, data) => {
      if (e) return notFound();
      send(res, 200, data, MIME['.html'], headOnly);
    });
  };
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) {
      /* 只对「无扩展名的前端路由」回退，静态资源缺失仍返回 404 */
      if (SPA_FALLBACK && !path.extname(file)) return spaIndex();
      return notFound();
    }
    if (st.size > 30 * 1024 * 1024) return sendJson(res, 413, { error: '静态资源超过 30MB' }, headOnly);
    fs.readFile(file, (e2, data) => {
      if (e2) return notFound();
      send(res, 200, data, MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', headOnly);
    });
  });
}

function health() {
  return {
    ok: true,
    service: 'tower-node-kernel',
    runtime: `node ${process.version}`,
    schema_version: kernel.SCHEMA_VERSION,
    solvers: ['formula', 'surrogate', 'midas'],
    kernel: {
      module: 'server/kernel/engine.js',
      compute: 'server-side',
      note: 'core/*.py 的 Node 移植：直接刚度法、判据、DXF/计算书解析、要求解读全部在服务端执行',
      python_online: false,
      python_note: '云端运行时只提供 Node；Python 内核仅作离线数值对照，不参与线上计算',
    },
    features: {
      solve: true, solve_all: true, simulate: true, simulate_levels: true, template: true,
      requirement_read: true, intake_pdf: true, intake_doc: true, intake_docx: true, intake_dxf: true,
      parse_cad: true, parse_design_book: true,
      review: true, auto_design: true, threshold_sweep: true,
      agent_capabilities: true, agent_analyze: true, agent_paradigm: true,
      strong_constraint_layer: true,
    },
    stats: {
      ...stats,
      uptime_s: Math.round((Date.now() - STARTED_AT) / 1000),
      started_at: new Date(STARTED_AT).toISOString(),
    },
    midas: { status: 'not_configured', note: 'MIDAS 需端侧授权，未内置；本服务不伪造该通道' },
  };
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const p = u.pathname;
  const headOnly = req.method === 'HEAD';
  stats.requests++;
  res.__apiPath = p;   /* 供 withProvenance 识别计算端点 */

  /* 审计：每个请求完成时留痕（时间/方法/路径/状态/耗时/请求体sha/响应体sha/内核指纹） */
  const t0 = Date.now();
  res.on('finish', () => {
    audit.record({
      method: req.method,
      path: p + (u.search || ''),
      status: res.statusCode,
      ms: Date.now() - t0,
      req_sha: req.__rawText ? audit.sha256Text(req.__rawText) : null,
      res_sha: res.__resText ? audit.sha256Text(res.__resText) : null,
      res_bytes: res.__resText ? Buffer.byteLength(res.__resText) : null,
    });
  });

  if (req.method === 'OPTIONS') return send(res, 204, '');

  try {
    /* ---- Supabase 双端接管：Node 范式下的服务端代理 ----
     * 与 single-source/supabase-adapter.js 同一份源码（toV2 / 路由 / 规范化 / 探测一致）；
     * 服务端敏感密钥只在本进程内存，绝不下发浏览器。 */
    if (p.indexOf('/api/supabase/') === 0) {
      const sbBody = (req.method === 'POST') ? await readBody(req) : {};
      const sbOut = await supaBridge.handle(req.method, p, sbBody);
      if (sbOut) return sendJson(res, sbOut.code, sbOut.body, headOnly);
      return sendJson(res, 404, { error: '未知 Supabase 代理端点', path: p }, headOnly);
    }

    /* ---- Agent AI / NODE 强约束层 ----
     * 模型与图片解析只留接口、不绑定实现；分析、归纳、求解、判据全部在本进程
     * 由真实 Node 函数执行，前端只 fetch + 呈现。强约束层保证模型结论必须复算。 */
    if (p.indexOf('/api/agent/') === 0) {
      const agBody = (req.method === 'POST') ? await readBody(req) : {};
      const agOut = await agentService.handle(req.method, p, agBody);
      if (agOut) return sendJson(res, agOut.code, agOut.body, headOnly);
      return sendJson(res, 404, { error: '未知 Agent 端点', path: p }, headOnly);
    }

    if (p === '/api/health' && (req.method === 'GET' || headOnly))
      return sendJson(res, 200, health(), headOnly);

    /* 审计监管：请求留痕查询（UI /console 与用户自验"真调过"的数据源） */
    if (p === '/api/audit' && (req.method === 'GET' || headOnly)) {
      const lim = Math.min(Number(u.searchParams.get('limit')) || 50, 500);
      return sendJson(res, 200, { ok: true, summary: audit.summary(), records: audit.recent(lim) }, headOnly);
    }

    /* V&V 报告静态服务：仓库根 vv-report/（server/verify/report.js 的输出），白名单 + 防穿越 */
    if (p.indexOf('/api/vv-report/') === 0) {
      let rel = p.slice('/api/vv-report/'.length).replace(/^\/+/, '');
      try { rel = decodeURIComponent(rel); } catch { /* 保留原样 */ }
      if (rel === '' ) rel = 'vv-report.html';
      rel = path.normalize(rel).replace(/^(\.\.[/\\])+/, '');
      const file = path.join(ROOT, 'vv-report', rel);
      if (!file.startsWith(path.join(ROOT, 'vv-report'))) return sendJson(res, 403, { error: '禁止访问' }, headOnly);
      const mime = file.endsWith('.js') ? 'application/javascript; charset=utf-8' : 'text/html; charset=utf-8';
      const isDownload = u.searchParams.get('download') === '1';
      fs.readFile(file, (e, data) => {
        if (e) return sendJson(res, 404, { error: 'V&V 报告不存在，先跑 node server/verify/report.js', path: p }, headOnly);
        res.writeHead(200, {
          'Content-Type': mime,
          'Content-Length': data.length,
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'no-store',
          ...(isDownload ? { 'Content-Disposition': `attachment; filename="${path.basename(file)}"` } : {}),
        });
        res.end(headOnly ? undefined : data);
      });
      return;
    }

    if (p === '/api/schema' && (req.method === 'GET' || headOnly))
      return sendJson(res, 200, kernel.schema(), headOnly);

    /* ---------- 数据驱动元信息（前端不写死赛事名 / 单位 / 判据名 / 截面 / 结构类型） ----------
     * GET /api/meta → { cases[], structure_types[], units, criteria[], sections[], default_type, default_case_id } */
    if (p === '/api/meta' && (req.method === 'GET' || headOnly)) {
      const m = structureTypes.meta(ROOT);
      const cases = caseRegistry.listCases(ROOT).map((c) => ({
        id: c.id, name: c.name, description: c.desc,
        contest: c.contest, contest_label: c.contest_label,
        structure_type: c.structure_type, structure_type_label: c.structure_type_label,
        structure_type_supported: c.structure_type_supported,
        source_dir: c.source_dir,
        has_text: !!(caseRegistry.getCaseText(c.id, ROOT) && caseRegistry.getCaseText(c.id, ROOT).text),
        load_cases: c.load_cases,
        design_values: c.design_values,
      }));
      return sendJson(res, 200, {
        ok: true,
        ...m,
        cases,
        default_case_id: cases[0] ? cases[0].id : null,
        computed_on: 'server',
      }, headOnly);
    }

    /* ---------- 结构类型清单（配置骨架：tower / bridge / building） ---------- */
    if (p === '/api/structure-types' && (req.method === 'GET' || headOnly)) {
      const l = structureTypes.load(ROOT);
      return sendJson(res, 200, {
        ok: true,
        default_type: l.defaultId,
        types: l.types.map((t) => structureTypes.summary(t)),
        note: '新增结构类型只需在 server/data/reference/structure-types.json 加条目；config_only 类型前端明示未接生成器',
      }, headOnly);
    }

    if (p === '/api/product' && (req.method === 'GET' || headOnly))
      return sendJson(res, 200, { ...terms.PRODUCT, terms: terms.TERMS, criteria_labels: terms.CRITERIA_LABELS }, headOnly);

    if (p === '/api/baseline' && (req.method === 'GET' || headOnly)) {
      const b = kernel.baseline();
      b.baseline_notice = '本基线未经实物压载与材料试验，仅用于界面预览与流程走通；不作为验算依据或复现证据。';
      return sendJson(res, 200, b, headOnly);
    }

    if (p === '/api/template/tower' && (req.method === 'GET' || headOnly)) {
      const t = timed('solves', () => kernel.templateTower());
      return sendJson(res, 200, { ...t, computed_on: 'server', elapsed_ms: stats.last_compute_ms }, headOnly);
    }

    if (p === '/api/requirement/builtin' && (req.method === 'GET' || headOnly)) {
      const c = builtinCase.getCase(builtinCase.CASE_ID, ROOT);
      const txt = builtinCase.getCaseText(builtinCase.CASE_ID, ROOT);
      if (txt && txt.text) {
        return sendJson(res, 200, {
          ok: true, name: c ? c.name : builtinCase.CASE_NAME, text: txt.text,
          source: 'server/data/cases/' + builtinCase.CASE_ID + '/original.docx',
        }, headOnly);
      }
      const b = kernel.builtin();
      return sendJson(res, 200, { ...b, source: 'server/builtin' }, headOnly);
    }

    /* ---------- 内置案例（注册表：扫描 server/data/cases/*，新增案例只加目录 + case.json） ----------
     *  GET /api/builtin-cases           → [registered cases]
     *  GET /api/builtin-cases/:id/text  → 赛题原文纯文本 */
    if (p === '/api/builtin-cases' && (req.method === 'GET' || headOnly)) {
      const cases = caseRegistry.listCases(ROOT);
      return sendJson(res, 200, {
        ok: true, cases,
        source: 'server/data/cases/*（注册表扫描）',
        source_note: '案例注册表：每目录 case.json + values.json / load_cases.json / derived_params.json / 原文',
      }, headOnly);
    }
    if (/^\/api\/builtin-cases\/([^/]+)\/text$/.test(p) && (req.method === 'GET' || headOnly)) {
      const id = p.split('/')[3];
      const c = caseRegistry.getCase(id, ROOT);
      const t = caseRegistry.getCaseText(id, ROOT);
      if (!c || !t || !t.text) return sendJson(res, 404, { ok: false, error: 'case not found: ' + id });
      return sendJson(res, 200, { ok: true, id: c.id, name: c.name, text_length: t.text.length, text: t.text, notes: t.notes }, headOnly);
    }

    /* 内置案例判据口径与分级合格性（数据驱动 · 内核实算）：
     * GET /api/builtin-cases/:id/criteria-check?section=3x3
     * 用该案例的几何/材料/判据配置/三工况逐级实算，返回：
     *   ① 每级最大位移/应力 + 六判据（含不可判定缺失项）② C-3 控制杆明细与保守度拆分
     *   ③ 口径公式/出处/保守系数（reference/stability_curves.json + criteria.json）
     *   ④ 敏感性（μ / γ_R 改动后重算，仅作口径解释）⑤ 数据与原文核对记录（values.json#verification） */
    {
      const m = /^\/api\/builtin-cases\/([^/]+)\/criteria-check$/.exec(p);
      if (m && (req.method === 'GET' || headOnly)) {
        const id = decodeURIComponent(m[1]);
        const c = caseRegistry.getCase(id, ROOT);
        if (!c) return sendJson(res, 404, { ok: false, error: 'case not found: ' + id });
        const u = new URL(req.url, 'http://local');
        const secDoc = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'reference', 'sections.json'), 'utf8'));
        const secIds = (secDoc.sections || []).map((s) => s.id);
        const sectionId = u.searchParams.get('section') || (c.design_values && c.design_values.section_id) || secIds[0] || '2x2';
        if (secIds.length && !secIds.includes(sectionId)) {
          return sendJson(res, 400, { ok: false, error: '未知截面：' + sectionId, sections: secIds });
        }
        const critDoc = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'reference', 'criteria.json'), 'utf8'));
        const stabDoc = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'reference', 'stability_curves.json'), 'utf8'));
        const c3Def = (critDoc.criteria || []).find((x) => x.id === 'C-3') || {};
        const caseCfg = (c.criteria_config && typeof c.criteria_config === 'object') ? c.criteria_config : {};
        const stabCfg = (caseCfg.stability && typeof caseCfg.stability === 'object')
          ? caseCfg.stability
          : { system: 'bamboo_custom', method: 'lambda_c' };
        const system = stabCfg.system || 'bamboo_custom';
        const stabResolved = stabilityLib.resolve({ system, curve: stabCfg.curve }) || null;
        const sysDoc = (stabDoc.systems || {})[system] || {};
        const baseCfg = Object.assign({
          gamma_m: 1.5, gamma_R: 1.5, euler_mu: 1.0,
          stability: Object.assign({ system, method: 'lambda_c' }, stabResolved || {}),
        }, caseCfg, { stability: Object.assign({ system, method: 'lambda_c' }, stabResolved || {}, stabCfg) });
        const mat = {
          E_GPa: c.material.E_GPa, density_g_cm3: c.material.density_g_cm3,
          tensile_MPa: c.material.tensile_MPa, compressive_MPa: c.material.compressive_MPa,
          poisson_ratio: c.material.poisson_ratio,
          value_kind: c.material.value_kind || 'reference',
        };
        const layers = c.design_values.levels || 3;
        const plan = planTower({
          height: c.geom.tower_height_mm, base: c.geom.base_width_mm, top: c.geom.top_width_mm,
          arm: c.design_values.arm_overhang_mm, layers, bay: 1,
          section: sectionId, screw: c.design_values.screw_count, topology: 'v3',
        });
        const loads = (c.load_cases || []).slice().sort((a, b) => Number(a.level) - Number(b.level));
        const solveOne = (cfg, lc, planOverride) => {
          const r = kernel.solve({
            schema_version: '1.0', solver: 'formula', case_id: 'criteria-check-' + c.id,
            load_case: 'custom',
            custom_loads: { kg_left: lc.kg_left, kg_right: lc.kg_right, hold_s: lc.hold_s != null ? lc.hold_s : 10, label: lc.label || '' },
            material: mat, criteria_config: cfg, structure: (planOverride || plan).solver,
          });
          if (!r || r.error) return { error: (r && r.error) || '求解失败' };
          return r;
        };
        const c3Of = (r) => {
          const c3 = (r.criteria || []).find((x) => x.id === 'C-3');
          if (!c3) return null;
          const t = c3.inputs_trace || {};
          const rEuler = (t.stress_MPa != null && t.sigma_cr_MPa > 0) ? t.stress_MPa / t.sigma_cr_MPa : null;
          return {
            ratio: c3.ratio, pass: c3.pass == null ? null : c3.pass,
            bar_id: t.id != null ? String(t.id) : null, L_mm: t.L_mm, section_id: t.section_id,
            A_mm2: t.A, I_min_mm4: t.I_min, N_N: t.N_N,
            lambda: t.lambda, lambda_c: t.lambda_c, lambda_n: t.lambda_n, phi: t.phi,
            sigma_MPa: t.stress_MPa, sigma_cr_MPa: t.sigma_cr_MPa,
            f_k_MPa: t.f_k_MPa, f_cd_MPa: t.f_cd_MPa, E_MPa: t.E_MPa, mu: t.mu,
            r_stability: t.r_stability, r_yield: t.r_yield, r_euler: rEuler,
            governing: t.governing, stability_method: t.stability_method,
          };
        };
        const levels = [];
        for (const lc of loads) {
          const r = solveOne(baseCfg, lc);
          if (r.error) { levels.push({ level: lc.level, case_id: lc.case_id, label: lc.label, error: r.error }); continue; }
          /* 最大位移/应力与界面同源：走 simulateCanvas（max node |u| / max |σ|），
           * 不用 solve.responses.deflection_mm（那是挂点挠度），避免口径表与右栏数字不一致 */
          const simR = kernel.simulateCanvas({
            schema_version: '1.0', case_id: 'criteria-check-' + c.id, solver: 'formula',
            structure: plan.solver, material: mat, criteria_config: baseCfg,
            custom_loads: { kg_left: lc.kg_left, kg_right: lc.kg_right, hold_s: lc.hold_s != null ? lc.hold_s : 10, label: lc.label || '' },
          });
          const criteria = (r.criteria || []).map((x) => ({
            id: x.id, name: x.name, ratio: x.ratio, pass: x.pass == null ? null : x.pass,
            undecidable: x.undecidable === true, missing_inputs: x.missing_inputs || [],
          }));
          const decided = criteria.filter((x) => x.pass === true || x.pass === false);
          const nFail = decided.filter((x) => x.pass === false).length;
          levels.push({
            level: lc.level, case_id: lc.case_id, label: lc.label,
            kg_left: lc.kg_left, kg_right: lc.kg_right,
            max_disp_mm: simR && simR.ok ? simR.max_disp_mm : (r.responses ? r.responses.deflection_mm : null),
            max_stress_MPa: simR && simR.ok ? simR.max_stress_MPa : (r.responses ? r.responses.member_stress_MPa : null),
            hang_disp_mm: r.responses ? r.responses.deflection_mm : null,
            verdict: nFail > 0 ? 'fail' : (decided.length ? 'pass' : 'undecidable'),
            criteria, c3: c3Of(r),
          });
        }
        const firstC3 = levels.map((x) => x.c3).find(Boolean) || null;
        const sensDefs = [
          { key: 'current', label: '当前口径（μ=1.0 两端铰支，γ_R=1.5）', patch: {} },
          { key: 'mu_half', label: '若端部有支撑/嵌固（μ=0.5），其余不变', patch: { euler_mu: 0.5 } },
          { key: 'no_gamma', label: '若按赛题表2参考强度不折减（γ_R=1.0），其余不变', patch: { gamma_R: 1.0 } },
          { key: 'both', label: '两项都放开（μ=0.5，γ_R=1.0）', patch: { euler_mu: 0.5, gamma_R: 1.0 } },
        ];
        const sensitivity = sensDefs.map((sd) => {
          const cfg = Object.assign({}, baseCfg, sd.patch);
          return {
            key: sd.key, label: sd.label, euler_mu: cfg.euler_mu, gamma_R: cfg.gamma_R,
            levels: loads.map((lc) => {
              const r = solveOne(cfg, lc);
              const c3 = r.error ? null : c3Of(r);
              return { level: lc.level, ratio: c3 ? c3.ratio : null, pass: c3 ? c3.pass : null, r_euler: c3 ? c3.r_euler : null };
            }),
          };
        });
        /* 改进建议（不改口径阈值）：按同一 criteria_config，用内核逐级实算候选截面 */
        let improvement = null;
        try {
          const c3Levels = levels.filter((lv) => lv && lv.c3 && Number.isFinite(lv.c3.ratio));
          const gov = c3Levels.reduce((a, b) => (!a || b.c3.ratio > a.c3.ratio ? b : a), null);
          if (gov && gov.c3.ratio > 1) {
            const govC3 = gov.c3;
            const lv2 = levels.find((x) => Number(x.level) === 2 && x.c3) || gov;
            const Icur = Number(govC3.I_min_mm4);
            const ratioGov = Number(govC3.ratio);
            const ratioL2 = Number(lv2.c3.ratio);
            const Lcur = Number(govC3.L_mm);
            const lamCur = Number(govC3.lambda);
            const lamC = Number(govC3.lambda_c);
            const sigma = Number(govC3.sigma_MPa);
            const fcd = Number(govC3.f_cd_MPa);
            const muCur = Number(govC3.mu != null ? govC3.mu : (baseCfg.euler_mu != null ? baseCfg.euler_mu : 1));
            const requiredI = Icur > 0 ? Icur * ratioGov : null;
            const requiredI_L2 = Icur > 0 ? Icur * ratioL2 : null;
            let muReq = null, LeffReq = null;
            if (lamCur > 0 && lamC > 0 && sigma > 0 && fcd > 0 && muCur > 0) {
              /* 同一 λc 法下 ratio 随 μ 单调递增，反求 ratio=1 的 μ 与无支撑长度 */
              const ratioAtMu = (mu) => {
                const lam = lamCur * (mu / muCur);
                const phi = lam <= lamC
                  ? 1 - (1 / 3) * Math.pow(lam / lamC, 4)
                  : (() => { const x = lamC / lam; return x * x * (1 - (1 / 3) * Math.pow(x, 4)); })();
                return phi > 0 ? sigma / (phi * fcd) : Infinity;
              };
              let lo = 0.001, hi = muCur;
              if (ratioAtMu(lo) <= 1) {
                for (let k = 0; k < 48; k++) {
                  const mid = (lo + hi) / 2;
                  if (ratioAtMu(mid) > 1) hi = mid; else lo = mid;
                }
                muReq = (lo + hi) / 2;
                LeffReq = Lcur * (muReq / muCur);
              }
            }
            const secAll = (secDoc.sections || [])
              .map((s) => ({
                section_id: s.id, I_min_mm4: Number(s.I_min_mm4), A_mm2: Number(s.A_mm2),
                provided: !(secDoc.not_provided || []).includes(s.id),
                family: s.family || null, source: s.source || '', source_kind: s.source_kind || null,
              }))
              .filter((s) => s.section_id && Number.isFinite(s.I_min_mm4) && s.I_min_mm4 > 0);
            const evalSection = (sec) => {
              const p = planTower({
                height: c.geom.tower_height_mm, base: c.geom.base_width_mm, top: c.geom.top_width_mm,
                arm: c.design_values.arm_overhang_mm, layers, bay: 1,
                section: sec.section_id, screw: c.design_values.screw_count, topology: 'v3',
              });
              const lvs = loads.map((lc) => {
                const r = solveOne(baseCfg, lc, p);
                if (r.error) return { level: lc.level, label: lc.label, error: r.error, ratio: null, pass: null, verdict: 'fail' };
                const c3 = c3Of(r);
                const cs = (r.criteria || []);
                const decided = cs.filter((x) => x.pass === true || x.pass === false);
                const nFail = decided.filter((x) => x.pass === false).length;
                return {
                  level: lc.level, label: lc.label,
                  ratio: c3 ? c3.ratio : null,
                  pass: c3 ? c3.pass : null,
                  verdict: nFail > 0 ? 'fail' : (decided.length ? 'pass' : 'undecidable'),
                  c3: c3 ? {
                    bar_id: c3.bar_id, L_mm: c3.L_mm, lambda: c3.lambda, lambda_c: c3.lambda_c,
                    sigma_MPa: c3.sigma_MPa, sigma_cr_MPa: c3.sigma_cr_MPa, phi: c3.phi,
                  } : null,
                };
              });
              const ratios = lvs.map((x) => x.ratio).filter((v) => Number.isFinite(v));
              const maxRatio = ratios.length ? Math.max(...ratios) : null;
              const allPass = lvs.every((x) => x.verdict !== 'fail');
              return {
                section_id: sec.section_id, I_min_mm4: sec.I_min_mm4, A_mm2: sec.A_mm2,
                provided: sec.provided, family: sec.family, source: sec.source, source_kind: sec.source_kind,
                levels: lvs, max_ratio: maxRatio, all_pass: allPass,
                shortfall: maxRatio != null && maxRatio > 1 ? maxRatio - 1 : 0,
              };
            };
            /* 候选：比当前更强且接近/超过所需 I 的截面，由弱到强逐档实算，命中第一档全过即停 */
            const requiredFloor = requiredI != null ? requiredI * 0.8 : Icur;
            let cands = secAll
              .filter((s) => s.I_min_mm4 >= Math.max(Icur, requiredFloor) && s.section_id !== sectionId)
              .sort((a, b) => a.I_min_mm4 - b.I_min_mm4);
            if (!cands.length) {
              cands = secAll.slice().sort((a, b) => b.I_min_mm4 - a.I_min_mm4).slice(0, 3);
            }
            const evaluated = [];
            let recommended = null;
            for (const sec of cands) {
              const ev = evalSection(sec);
              evaluated.push(ev);
              if (ev.all_pass) { recommended = ev; break; }
            }
            if (!recommended && evaluated.length) {
              recommended = evaluated.slice().sort((a, b) => {
                const ar = a.max_ratio == null ? Infinity : a.max_ratio;
                const br = b.max_ratio == null ? Infinity : b.max_ratio;
                return ar - br;
              })[0];
            }
            /* 赛题发放截面中的最强档（若当前不是它，补算一次，用于如实说明“发放截面内无解”） */
            const providedBest = secAll.filter((s) => s.provided).sort((a, b) => b.I_min_mm4 - a.I_min_mm4)[0] || null;
            let providedBestEval = null;
            if (providedBest) {
              if (providedBest.section_id === sectionId) {
                providedBestEval = {
                  section_id: sectionId, I_min_mm4: providedBest.I_min_mm4, A_mm2: providedBest.A_mm2,
                  provided: true, family: providedBest.family, source: providedBest.source, source_kind: providedBest.source_kind,
                  levels: levels.map((lv) => ({ level: lv.level, label: lv.label, ratio: lv.c3 ? lv.c3.ratio : null, pass: lv.c3 ? lv.c3.pass : null, verdict: lv.verdict })),
                  max_ratio: ratioGov, all_pass: levels.every((lv) => lv.verdict !== 'fail'),
                  shortfall: ratioGov > 1 ? ratioGov - 1 : 0,
                };
              } else {
                providedBestEval = evalSection(providedBest);
              }
            }
            improvement = {
              governing_level: { level: gov.level, label: gov.label, ratio: gov.c3.ratio, c3: gov.c3 },
              level2: { level: lv2.level, label: lv2.label, ratio: lv2.c3.ratio, c3: lv2.c3 },
              current_section: sectionId,
              required: {
                I_min_mm4: requiredI, I_min_mm4_L2: requiredI_L2,
                L_eff_max_mm: LeffReq, mu_max: muReq,
                current_I_min_mm4: Icur, current_L_mm: Lcur,
                current_lambda: lamCur, lambda_c: lamC, current_mu: muCur,
                gamma_R: baseCfg.gamma_R,
              },
              candidates: evaluated,
              recommended,
              provided_best: providedBestEval,
              note: '口径不变（γ_R / μ / 稳定曲线保持当前值）；仅改截面或计算长度参数后由内核逐级重算。',
            };
          }
        } catch (_) { /* 建议失败不阻塞口径说明 */ }

        /* 挂点间距（从生成的模型 load_nodes 实测，用于数据核对） */
        let hangSpan = null;
        try {
          const ln = (plan.solver.load_nodes || []).map((x) => (typeof x === 'object' && x ? x.id : x));
          const nodes = plan.solver.nodes || [];
          const pts = ln.map((nid) => nodes.find((n) => String(n.id) === String(nid))).filter(Boolean);
          if (pts.length >= 2) hangSpan = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y, pts[0].z - pts[1].z);
        } catch (_) { /* 不影响主结果 */ }
        return sendJson(res, 200, {
          ok: true, case_id: c.id, case_name: c.name, section_id: sectionId,
          model: {
            nodes: (plan.solver.nodes || []).length, bars: (plan.solver.bars || []).length,
            layers, height_mm: c.geom.tower_height_mm, base_mm: c.geom.base_width_mm,
            top_mm: c.geom.top_width_mm, arm_total_mm: c.geom.arm_total_mm,
            hang_span_mm: hangSpan, topology: plan.topology && plan.topology.id,
          },
          criteria_config: baseCfg,
          criteria_config_source: caseCfg.source || 'case:values.json#criteria_config',
          basis: {
            criterion_id: 'C-3', criterion_name: '压杆稳定（双控）',
            method: firstC3 ? firstC3.stability_method : (stabResolved && stabResolved.system ? 'lambda_c:' + system : null),
            system, system_name: sysDoc.name || system,
            formula: stabDoc.formula || null,
            source: sysDoc.source || '',
            caution: sysDoc.caution || '',
            conservatism: sysDoc.conservatism || '',
            conservative_factors: sysDoc.conservative_factors || [],
            criterion_source: c3Def.source || '',
            criterion_threshold: c3Def.threshold || null,
            values: firstC3 ? {
              E_MPa: firstC3.E_MPa, f_k_MPa: firstC3.f_k_MPa, f_cd_MPa: firstC3.f_cd_MPa,
              gamma_R: baseCfg.gamma_R, mu: baseCfg.euler_mu, lambda_c: firstC3.lambda_c,
            } : null,
          },
          levels, sensitivity, improvement,
          data_check: c.verification || null,
        }, headOnly);
      }
    }

    /* ---------- 第1层域判定（D1 · 无 LLM · 字段库驱动 · 结构化可导出） ----------
     * POST { text, filename?, profile? } → { verdict, score, coverage(35 核心字段逐条), alias_hits, ... }
     * ?download=1 → 作为 JSON 文件下载（domain-judge-<时间戳>.json，页面可结构化展示） */
    if (p === '/api/domain/judge' && req.method === 'POST') {
      const b = await readBody(req);
      const text = String(b.text || '');
      if (!text.trim()) return sendJson(res, 400, { ok: false, error: '文本为空' });
      const r = domainJudge.judge(text, { profile: b.profile });
      if (!r.ok) return sendJson(res, 400, { ok: false, error: r.error });
      const out = {
        ok: true, computed_on: 'server',
        filename: b.filename || null,
        chars: text.length,
        ...r,
        provenance: { version: domainJudge.VERSION, driver: 'server/param/field-library.js · 全参量底座', profile: r.coverage.profile },
      };
      const u = new URL(req.url, 'http://local');
      if (u.searchParams.get('download') === '1') {
        const fname = 'domain-judge-' + Date.now() + '.json';
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': 'attachment; filename="' + fname + '"',
        });
        return res.end(JSON.stringify(out, null, 2));
      }
      return sendJson(res, 200, out);
    }

    /* ---------- 35 字段 KV 四档（无 LLM · 确定性 · 三层分组展示数据源 · 后端算好前端只渲染） ----------
     * POST { text?, profile?, l1?, l2? } → { profile, total, tier_count, l3{sha256}, groups[] }
     *   四档：L1 原文提取 / L2 反推(可选传) / L3 标准名小库(sha256 锁) / L4 缺·需人工
     *   字段集 = requiredFor(profile)（动态·"35 是保底非上限"）；判规数值红线：crit.* 不作判据 */
    if (p === '/api/param/kv' && req.method === 'POST') {
      const b = await readBody(req);
      const profileId = b.profile || 't2_upload';
      const r = kvEngine.build(profileId, { text: b.text, l1: b.l1, l2: b.l2 });
      if (!r.ok) return sendJson(res, 400, { ok: false, error: r.error });
      const out = { ...r, computed_on: 'server', provenance: { driver: 'server/param/kv-engine.js', field_base: 'server/param/field-library.js', l3_driver: 'server/data/reference/l3-defaults.json', l3_sha256: r.l3.sha256 } };
      return sendJson(res, 200, out);
    }

    if (p === '/api/py/engines' && (req.method === 'GET' || headOnly)) {
      return sendJson(res, 200, {
        engines: [
          { id: 'FormulaEngine', kind: 'node', available: true, runs_on: 'server', note: '直接刚度法空间刚架/桁架，线上真实计算' },
          { id: 'CanvasSpaceFrame', kind: 'node', available: true, runs_on: 'server', note: '画布节点/杆件 → 位移/内力/反力' },
          { id: 'PythonCore', kind: 'python', available: false, runs_on: 'offline', note: '云端只提供 Node 运行时；Python 内核用于离线数值对照' },
          { id: 'MIDAS', kind: 'commercial', available: false, runs_on: 'external', note: '需外部授权，不伪造' },
        ],
      }, headOnly);
    }

    if (p === '/api/requirement/read' && req.method === 'POST') {
      const b = await readBody(req);
      const text = typeof b.text === 'string' ? b.text.trim() : '';
      if (!text) return sendJson(res, 400, { error: '要求文本为空' });
      if (text.length > 200000) return sendJson(res, 400, { error: '要求文本超过 20 万字上限' });
      const r = timed('reads', () => kernel.readRequirement(text, b.name || '未命名要求'));
      return sendJson(res, 200, { ok: true, ...r, computed_on: 'server', elapsed_ms: stats.last_compute_ms });
    }

    /* D4 求解前体检（分级 · 提案 A）：只对 generic 结构（画布/CAD/计算书来的网）做；
     * 预设塔（preset=transmission_tower）由内核自行生成合规网格，不在此拦截。
     * 硬错 → 拦 400（E3 话术 · 不静默改值）；软问题 → 照算但响应带 warning。 */
    const topologyGate = (params) => {
      const s = (params && params.structure) || {};
      if (s.preset !== 'generic' || !Array.isArray(s.nodes) || !s.nodes.length) return null;
      const fixed = Array.isArray(s.fixed_nodes) ? s.fixed_nodes.map(String) : [];
      const loads = Array.isArray(s.load_nodes)
        ? s.load_nodes.map(x => String((x && x.id != null) ? x.id : x)).filter(x => x !== 'undefined' && x !== 'null') : [];
      const t = checkTopology(s.nodes, s.bars || [], { fixed_nodes: fixed, load_nodes: loads });
      const sev = classifyIssues(t.issues);
      const out = { ok: t.ok, blocked: sev.blocked, hard: sev.hard, soft: sev.soft, counts: t.counts, note: t.note };
      if (!fixed.length) {
        const b = identifyBoundary(s.nodes, s.bars || [], {});
        out.boundary_suggestion = { fixed_nodes: b.fixed_nodes, load_nodes: b.load_nodes, confidence: b.confidence, note: b.note };
      }
      return out;
    };

    if (p === '/api/solve' && req.method === 'POST') {
      const params = await readBody(req);
      const gate = topologyGate(params);
      if (gate && gate.blocked) {
        const fb = onSolveFail({ code: 'topology', detail: gate.hard.map(i => i.msg).join('；') });
        return sendJson(res, 400, { ok: false, error: fb.user_hint, detail: fb.detail, topology: gate, computed_on: 'server' });
      }
      const r = timed('solves', () => kernel.solve(params));
      const resp = { ...r, computed_on: 'server', elapsed_ms: stats.last_compute_ms };
      if (gate && !gate.blocked && !r.error) {
        if (gate.soft.length) resp.topology_warning = { note: '模型体检：' + gate.soft.length + ' 项软问题（可算 · 结果需人工复核）', issues: gate.soft };
        if (gate.boundary_suggestion) resp.boundary_suggestion = gate.boundary_suggestion;
      }
      return sendJson(res, r.error ? 400 : 200, resp);
    }

    if (p === '/api/solve/all' && req.method === 'POST') {
      const params = await readBody(req);
      const gate = topologyGate(params);
      if (gate && gate.blocked) {
        const fb = onSolveFail({ code: 'topology', detail: gate.hard.map(i => i.msg).join('；') });
        return sendJson(res, 400, { ok: false, error: fb.user_hint, detail: fb.detail, topology: gate, computed_on: 'server' });
      }
      const r = timed('solves', () => kernel.solveAll(params));
      const resp = { ok: true, cases: r, computed_on: 'server', elapsed_ms: stats.last_compute_ms };
      if (gate && gate.soft.length) resp.topology_warning = { note: '模型体检：' + gate.soft.length + ' 项软问题（可算 · 结果需人工复核）', issues: gate.soft };
      if (gate && gate.boundary_suggestion) resp.boundary_suggestion = gate.boundary_suggestion;
      return sendJson(res, 200, resp);
    }

    /* ---------- 用材建议 K/V 分工（#86⚑3 · K 由 Node 实算边界 / V 由 LLM 参考·可降级 / 复合确认） ----------
     * POST { structure, material, criteria_config, load_case, solver, case_id }
     *   返回 { binding, k{section_ladder,passing,best,arm_lever}, v{section,refonly}, confirmed, redline }
     *   LLM 参考层本端点暂不接（V 回落 node_default=最轻且通过截面）；判定只认 K 边界 + 实算 */
    if (p === '/api/material/suggest' && req.method === 'POST') {
      const b = await readBody(req);
      const kernelSections = (kernel._internals && kernel._internals.schema && kernel._internals.schema.SECTIONS)
        || require('./core/schema.js').SECTIONS;
      const gate = topologyGate(b);
      if (gate && gate.blocked) {
        const fb = onSolveFail({ code: 'topology', detail: gate.hard.map(i => i.msg).join('；') });
        return sendJson(res, 400, { ok: false, error: fb.user_hint, detail: fb.detail, topology: gate, computed_on: 'server' });
      }
      const r = materialSuggest.suggest(b, { solve: kernel.solve, sections: kernelSections });
      if (!r.ok) return sendJson(res, 400, { ok: false, error: r.error, detail: r.detail });
      return sendJson(res, 200, { ok: true, ...r, llm_v: '未接（回落 node_default）', provenance: { driver: 'server/agent/material-suggest.js', sections: 'kernel._internals.schema.SECTIONS' } });
    }

    if (p === '/api/design/simulate/all' && req.method === 'POST') {
      const params = await readBody(req);
      const r = timed('simulations', () => kernel.simulateLevels(params));
      return sendJson(res, r.ok ? 200 : 400, { ...r, computed_on: 'server', elapsed_ms: stats.last_compute_ms });
    }

    if (p === '/api/design/simulate' && req.method === 'POST') {
      const params = await readBody(req);
      const r = timed('simulations', () => kernel.simulateCanvas(params));
      return sendJson(res, r.ok ? 200 : 400, { ...r, computed_on: 'server', elapsed_ms: stats.last_compute_ms });
    }

    /* ---------- 复核校验线（R1 · 原文主张 vs 独立复算 → 比对报告） ----------
     * body: { text?|claims?, structure?{preset,nodes,bars,fixed_nodes,load_nodes,design_variables},
     *         material?, section_spec?, load_cases?, case_id? }
     * 主张来源：显式 claims（LLM 提取结果）或 text（规则提取 parseDesignBook · 无 LLM 也能跑）
     * 复算：内核 × 各工况（loadcases 数据驱动）；D4 体检门禁同 /api/solve；
     * 比对：verify/composite.js（数值一致性 2% 容差 + 约束判定三态 · §16.3） */
    if (p === '/api/verify/composite' && req.method === 'POST') {
      const b = await readBody(req);
      const composite = require('./verify/composite.js');
      /* 1) 主张：显式优先；没有就用规则提取（不猜：提取不出 → 空主张，如实报） */
      let claims = Array.isArray(b.claims) ? b.claims : null;
      let claim_source = claims ? 'explicit' : null;
      if (!claims && b.text && String(b.text).trim()) {
        try {
          const db = parseDesignBook(String(b.text), b.filename || 'upload');
          const found = db.extracted || {};
          claims = Object.keys(found).map(k => ({ key: k, value: found[k], quote: (db.evidence && db.evidence[k] && db.evidence[k].text) || null }));
          claim_source = 'rule_parseDesignBook';
        } catch (e) { claims = []; claim_source = 'rule_failed'; }
      }
      if (!claims) { claims = []; claim_source = 'none'; }
      /* 2) D4 体检门禁（generic 画布） */
      const gate = topologyGate(b);
      if (gate && gate.blocked) {
        const fb = onSolveFail({ code: 'topology', detail: gate.hard.map(i => i.msg).join('；') });
        return sendJson(res, 400, { ok: false, error: fb.user_hint, detail: fb.detail, topology: gate, computed_on: 'server' });
      }
      /* 3) 独立复算：工况 = 声明段数（loadcases 数据驱动 · 缺省全部） */
      const lcSel = loadcases.normalizeList(b.load_cases);
      if (!lcSel.ok) return sendJson(res, 400, { ok: false, error: '无合法工况', rejected: lcSel.rejected });
      const body = Object.assign({}, b, { case_id: b.case_id || 'COMPOSITE-' + Date.now() });
      if (b.load_cases) body.load_cases = lcSel.cases;
      const results = {};
      let kernelError = null;
      for (const lc of lcSel.cases) {
        const payload = Object.assign({}, body, { load_case: lc });
        const r = timed('solves', () => kernel.solve(payload));
        if (r && r.error) { kernelError = { load_case: lc, error: r.error }; break; }
        results[lc] = r;
      }
      if (kernelError) {
        const fb = onSolveFail({ code: 'unknown', detail: kernelError.error });
        return sendJson(res, 400, { ok: false, error: '复核复算失败：' + kernelError.error, hint: fb.user_hint, load_case: kernelError.load_case, computed_on: 'server' });
      }
      /* 4) 比对报告（G4） */
      const computed = composite.aggregateCases(results);
      const report = composite.runComposite({ claims, case_id: body.case_id }, computed);
      return sendJson(res, 200, {
        ok: true, computed_on: 'server', elapsed_ms: stats.last_compute_ms,
        claim_source, claim_count: claims.length,
        cases: Object.keys(results),
        report,
        topology: gate || null,
        provenance: { version: composite.VERSION, kernel: 'server/kernel/engine.js · 直接刚度法', loadcases_meta: loadcases.source() },
      });
    }

    /* 任务台账：GET /api/instances —— 只列仓库里真实存在的实例及其可核验字段 */
    if (p === '/api/instances' && req.method === 'GET') {
      try {
        const rows = listInstanceRows();
        return sendJson(res, 200, { ok: true, count: rows.length, instances: rows, computed_on: 'server' });
      } catch (e) {
        return sendJson(res, 500, { ok: false, error: '台账读取失败：' + e.message });
      }
    }

    if (p === '/api/intake/extract' && req.method === 'POST') {
      const b = await readBody(req);
      const filename = String(b.filename || 'upload');
      const ext = filename.split('.').pop().toLowerCase();
      if (!b.base64) return sendJson(res, 400, { error: '缺少文件内容' });
      let buf;
      try { buf = Buffer.from(b.base64, 'base64'); } catch { return sendJson(res, 400, { error: '文件内容编码无效' }); }
      if (!buf.length) return sendJson(res, 400, { error: '文件为空' });
      if (buf.length > 25 * 1024 * 1024) return sendJson(res, 400, { error: '文件超过 25MB 上限' });
      return timed('extracts', () => {
        try {
          if (ext === 'doc') {
            const r = extractDocText(buf, filename);
            return sendJson(res, 200, { filename, format: r.format, text: r.text, notes: r.notes, bytes: buf.length, computed_on: 'server' });
          }
          if (['txt', 'md', 'dxf', 'csv', 'log'].includes(ext)) {
            let text = buf.toString('utf8');
            if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
            return sendJson(res, 200, { filename, format: ext, text, notes: '', bytes: buf.length, computed_on: 'server' });
          }
          const docReader = require('./intake/document-reader.js');
          const r = docReader.textStep(buf, filename);
          if (!r) return sendJson(res, 400, { error: `暂不支持 .${ext}；请上传 .pdf / .doc / .docx / .txt / .md / .dxf` });
          return sendJson(res, 200, { filename, bytes: buf.length, ...r, computed_on: 'server' });
        } catch (e) {
          return sendJson(res, 400, { error: '文件解析失败：' + e.message });
        }
      });
    }

    /* 文档读取统一入口（函数约束引导）：文字层 → OCR → VLM，输出固定契约 + 相关性判定 */
    if (p === '/api/intake/read-document' && req.method === 'POST') {
      const b = await readBody(req);
      const filename = String(b.filename || 'upload');
      if (!b.base64) return sendJson(res, 400, { error: '缺少文件内容' });
      let buf;
      try { buf = Buffer.from(b.base64, 'base64'); } catch { return sendJson(res, 400, { error: '文件内容编码无效' }); }
      if (!buf.length) return sendJson(res, 400, { error: '文件为空' });
      if (buf.length > 25 * 1024 * 1024) return sendJson(res, 400, { error: '文件超过 25MB 上限' });
      try {
        const { readDocument } = require('./intake/document-reader.js');
        const { classifyConstraintDoc } = require('./intake/doc-classifier.js');
        const { createInstance } = require('./intake/instance-store.js');
        const r = await readDocument({ buffer: buf, filename, mode: b.mode || 'auto', maxPages: b.maxPages || 6 });
        const classification = classifyConstraintDoc(r.text || '', { rootDir: ROOT });
        /* 扫描件文字层差、但已抽到 facts 的，仍判为约束文档（事实优先于文字质量） */
        const factCount = b.facts && typeof b.facts === 'object' ? Object.keys(b.facts).length : 0;
        if (factCount > 0 && !classification.is_constraint_doc) {
          classification.is_constraint_doc = true;
          classification.fact_override = factCount;
          classification.note += `；已抽字段 ${factCount} 项，补判为约束文档`;
        }
        /* 业务生成物：每次走一遍都落一个带编号的实例，文件名不写死 */
        const instance = createInstance({ rootDir: ROOT, filename, buffer: buf, readResult: r, classification, facts: b.facts || {}, unresolved: b.unresolved || [] });
        return sendJson(res, r.ok ? 200 : 422, { ...r, classification, instance, computed_on: 'server' });
      } catch (e) {
        return sendJson(res, 400, { error: '文档读取失败：' + e.message });
      }
    }

    /* 约束卡片装配：实例 facts + 元定义 + 装配矩阵 → 按 show_when 出卡，推荐值标档位 */
    if (p === '/api/cards/build' && req.method === 'POST') {
      const b = await readBody(req);
      try {
        const input = resolveFactsInput(b);
        if (!input) return sendJson(res, 400, { ok: false, error: '缺少 instance_id 或 facts' });
        if (input.status) return sendJson(res, input.status, { ok: false, error: input.error });
        const { buildCards } = require('./cards/build-cards.js');
        const stId = b.structure_type || (b.case_id && caseRegistry.getCase(String(b.case_id), ROOT) ? caseRegistry.getCase(String(b.case_id), ROOT).structure_type : undefined);
        const r = buildCards({ facts: input.facts }, { rootDir: ROOT, values: b.values, contest: b.contest, structure_type: stId });
        return sendJson(res, 200, { ...r, instance_id: input.instance_id, computed_on: 'server' });
      } catch (e) {
        return sendJson(res, 500, { ok: false, error: '卡片装配失败：' + e.message });
      }
    }

    /* 一键预填 + 生成 + 加载：卡片 → 设计参数 → towerGen 三维结构 → 内核实算（solve:false 时只生成） */
    if (p === '/api/cards/oneclick' && req.method === 'POST') {
      const b = await readBody(req);
      try {
        const input = resolveFactsInput(b);
        if (!input) return sendJson(res, 400, { ok: false, error: '缺少 instance_id 或 facts' });
        if (input.status) return sendJson(res, input.status, { ok: false, error: input.error });
        const { oneClick } = require('./cards/to-model.js');
        const caseObj = b.case_id ? caseRegistry.getCase(String(b.case_id), ROOT) : null;
        const stId = b.structure_type || (caseObj ? caseObj.structure_type : undefined);
        const r = oneClick({ facts: input.facts }, {
          rootDir: ROOT,
          values: b.values,
          contest: b.contest,
          structure_type: stId,
          topology: b.topology,
          criteria_config: caseObj ? caseObj.criteria_config : undefined,
          solve: b.solve !== false,
          kernel,
        });
        return sendJson(res, 200, { ...r, instance_id: input.instance_id, computed_on: 'server' });
      } catch (e) {
        return sendJson(res, 500, { ok: false, error: '一键生成失败：' + e.message });
      }
    }

    /* ---------- 第二条上传路径：约束文档 → 抽出约束 → 落到参数与判据 ----------
     * POST { filename, base64, mode? } 或 { text, filename }
     * 分步返回 steps[]：① 读文档（文字层→OCR→VLM）② 相关性分类 ③ 抽约束/参数/判据
     * 任一步失败返回 422 + { ok:false, step, error, ... }，明确卡在哪一步，不静默降级 */
    if (p === '/api/constraints/extract' && req.method === 'POST') {
      const b = await readBody(req);
      const steps = [];
      const filename = String(b.filename || 'constraint-doc');
      let text = typeof b.text === 'string' ? b.text : '';
      let readInfo = null;
      if (!text.trim()) {
        if (!b.base64) return sendJson(res, 400, { ok: false, step: 'input', error: '缺少文件内容（base64）或文本（text）' });
        let buf;
        try { buf = Buffer.from(b.base64, 'base64'); } catch { return sendJson(res, 400, { ok: false, step: 'input', error: '文件内容编码无效' }); }
        if (!buf.length) return sendJson(res, 400, { ok: false, step: 'input', error: '文件为空' });
        if (buf.length > 25 * 1024 * 1024) return sendJson(res, 400, { ok: false, step: 'input', error: '文件超过 25MB 上限' });
        try {
          const { readDocument } = require('./intake/document-reader.js');
          const r = await readDocument({ buffer: buf, filename, mode: b.mode || 'auto', maxPages: b.maxPages || 6 });
          readInfo = { method: r.method, quality: r.quality, evidence: r.evidence, pages: r.pages, format: r.format, ok: r.ok };
          steps.push({ step: 'read', label: '读取文档', status: r.ok ? 'done' : 'failed', method: r.method, chars: (r.text || '').length, quality: r.quality, evidence: r.evidence });
          if (!r.ok || !(r.text || '').trim()) {
            return sendJson(res, 422, {
              ok: false, step: 'read',
              error: `卡在「读取文档」：${filename} 未读出可用文字（方法 ${r.method}，${(r.text || '').length} 字）`,
              hint: '扫描件需 OCR / VLM 通道；若为图片型 PDF 请确认 OCR 可用或上传可复制文字的文档',
              steps, read: readInfo,
            });
          }
          text = r.text;
          /* 读取成功也落实例仓库（业务生成物） */
          try {
            const { createInstance } = require('./intake/instance-store.js');
            readInfo.instance_pending = true;
          } catch (_) { /* 实例仓库失败不阻塞抽取，下面记录 */ }
        } catch (e) {
          steps.push({ step: 'read', label: '读取文档', status: 'failed', error: e.message });
          return sendJson(res, 422, { ok: false, step: 'read', error: '卡在「读取文档」：' + e.message, steps });
        }
      } else {
        steps.push({ step: 'read', label: '读取文档', status: 'done', method: 'text', chars: text.length });
      }

      const { classifyConstraintDoc } = require('./intake/doc-classifier.js');
      const classification = classifyConstraintDoc(text, { rootDir: ROOT });
      steps.push({ step: 'classify', label: '约束文档相关性', status: classification.is_constraint_doc ? 'done' : 'failed', score: classification.score, hits: classification.hits, note: classification.note });
      if (!classification.is_constraint_doc) {
        return sendJson(res, 422, {
          ok: false, step: 'classify',
          error: `卡在「约束文档相关性」：命中 ${classification.hits.length}/${classification.total_keywords}（相似度 ${classification.score}，阈值 ${classification.threshold}），不像约束文档`,
          classification, steps,
        });
      }

      try {
        const { extractFromText } = require('./param/constraint-extract.js');
        const ex = extractFromText(text, { filename });
        steps.push({ step: 'extract', label: '抽出约束与参数', status: ex.ok ? 'done' : 'failed', fields_count: ex.fields_count, constraints: ex.constraints.length, criteria: ex.criteria.length });
        if (!ex.ok) {
          return sendJson(res, 422, { ok: false, step: 'extract', error: '卡在「抽出约束与参数」：未识别到任何约束或参数（字段库别名 0 命中）', steps, classification });
        }
        /* 落实例仓库（同一套编号规则；facts 用抽到的参数供卡片装配） */
        let instance = null;
        try {
          const { createInstance } = require('./intake/instance-store.js');
          const facts = {};
          const pv = ex.params.vars || {};
          if (pv.tower_height_mm != null) facts.tower_height_mm = { present: true, value: pv.tower_height_mm };
          if (pv.base_width_mm != null) facts.base_width_mm = { present: true, value: pv.base_width_mm };
          if (pv.top_width_mm != null) facts.top_width_mm = { present: true, value: pv.top_width_mm };
          if (pv.arm_overhang_mm != null) facts.arm_overhang_mm = { present: true, value: pv.arm_overhang_mm };
          if (pv.section_id) facts.section_id = { present: true, value: pv.section_id };
          if (pv.screw_count != null) facts.screw_count = { present: true, value: pv.screw_count };
          const pm = ex.params.material || {};
          for (const k of ['E_GPa', 'density_g_cm3', 'tensile_MPa', 'compressive_MPa']) if (pm[k] != null) facts[k] = { present: true, value: pm[k] };
          if (b.base64) {
            const buf = Buffer.from(b.base64, 'base64');
            instance = createInstance({ rootDir: ROOT, filename, buffer: buf, readResult: readInfo || { method: 'text', quality: { total: text.length } }, classification, facts, unresolved: ex.unresolved });
          }
        } catch (e) { instance = { ok: false, error: e.message }; }
        steps.push({ step: 'instance', label: '落实例仓库', status: instance && instance.ok ? 'done' : 'skipped', instance_id: instance && instance.instance_id || null, error: instance && instance.error });
        return sendJson(res, 200, {
          ok: true, filename, steps, classification, instance_id: instance && instance.instance_id || null,
          ...ex, computed_on: 'server',
          provenance: { driver: 'server/param/constraint-extract.js', steps: steps.map((s) => s.step + ':' + s.status), instance_id: instance && instance.instance_id || null },
        });
      } catch (e) {
        steps.push({ step: 'extract', label: '抽出约束与参数', status: 'failed', error: e.message });
        return sendJson(res, 500, { ok: false, step: 'extract', error: '卡在「抽出约束与参数」：' + e.message, steps, classification });
      }
    }

    if (p === '/api/parse/cad' && req.method === 'POST') {
      const b = await readBody(req);
      if (typeof b.text !== 'string' || !b.text.trim()) return sendJson(res, 400, { error: 'DXF 文本为空' });
      const r = timed('parses', () => parseDxf(b.text, b.filename));
      return sendJson(res, 200, { ...r, computed_on: 'server', elapsed_ms: stats.last_compute_ms });
    }

    if (p === '/api/parse/design-book' && req.method === 'POST') {
      const b = await readBody(req);
      if (typeof b.text !== 'string' || !b.text.trim()) return sendJson(res, 400, { error: '计算书文本为空' });
      const r = timed('parses', () => parseDesignBook(b.text, b.filename));
      return sendJson(res, 200, { ...r, computed_on: 'server', elapsed_ms: stats.last_compute_ms });
    }

    /* 计算书图片通道（本地 LLM 多模态）：前端 pdf.js 渲染 / DOCX 内嵌图 → 本地 .env 配的模型
       契约与云端 tower-extract 同源（shared/extract-vision-prompt.js）；未配模型时 503 明确报错，不静默 */
    if (p === '/api/parse/extract-vision' && req.method === 'POST') {
      const llmAdapter = require('./agent/llm-adapter.js');
      const b = await readBody(req);
      const images = Array.isArray(b.image_base64s) ? b.image_base64s : [];
      const text = typeof b.text === 'string' ? b.text : '';
      if (!text.trim() && !images.length) return sendJson(res, 400, { error: 'text 与 image_base64s 均为空' });
      /* L1 赛题上下文（分层提示词）：前一阶段成果 reference + cases 动态组装，换赛题只换数据不动提示词 */
      const extractCtx = require('./param/extract-context.js').buildExtractContext(ROOT);
      const r = await llmAdapter.extractVisionDocument(text, images, b.filename, extractCtx);
      if (!r.ok) return sendJson(res, r.code === 'LOCAL_NOT_CONFIGURED' ? 503 : 502,
        { ok: false, code: r.code, error: r.error, hint: r.hint || '本地 LLM 通道不可用：部署环境注入 TOWER_DEFAULT_VK（默认网关）或在 .env 配 LLM_BASE_URL / LLM_MODEL（可选 LLM_VISION_MODEL）' });
      /* 与云端 adapter 响应同形：extracted（扁平，供 /api/parse/map-to-model 回填）+ model（逐杆几何，供画布直灌）
         字段名与云端 tower-extract / supabase-adapter.js 逐字对齐：tower_height_mm / base_width_mm / top_width_mm / arm_total_mm / arm_bottom_mm / taper_ratio / section_id / screw_count / E_GPa / density_g_cm3 / tensile_MPa / compressive_MPa
         数值确定性兜底：shared/extract-vision-prompt.js deterministicFixups（taper_ratio 三要素齐备时以公式值为准） */
      const EVP = require(path.join(ROOT, 'shared', 'extract-vision-prompt.js'));
      const d = r.data || {};
      const fixNotes = [];
      EVP.deterministicFixups(d, fixNotes, extractCtx);
      const di = d.design_init || {};
      const topW = di.top_width_mm != null ? Number(di.top_width_mm) : null;
      /* 悬挑统一为 towerGen 顶面边缘口径：优先原文悬挑，其次由总长/挂点距反推 */
      const armOH = di.arm_overhang_mm != null
        ? Number(di.arm_overhang_mm)
        : (di.arm_total_mm != null && topW != null ? +((Number(di.arm_total_mm) - topW) / 2).toFixed(4) : null);
      const armTotal = di.arm_total_mm != null
        ? di.arm_total_mm
        : (armOH != null && topW != null ? +(topW + 2 * armOH).toFixed(4) : (armOH != null ? +(armOH * 2).toFixed(4) : null));
      const extracted = {
        tower_height_mm: di.tower_height_mm,
        base_width_mm: di.base_width_mm,
        top_width_mm: di.top_width_mm,
        taper_ratio: di.taper_ratio,
        arm_overhang_mm: armOH,
        arm_total_mm: armTotal,
        hang_distance_mm: di.hang_distance_mm,
        arm_bottom_mm: di.arm_bottom_mm != null ? di.arm_bottom_mm : di.arm_height_mm,
        section_id: di.section_id,
        screw_count: di.screw_count,
        load_cases: Array.isArray(d.load_cases) ? d.load_cases : null,
        E_GPa: d.material && d.material.E_GPa,
        density_g_cm3: d.material && d.material.density_g_cm3,
        tensile_MPa: d.material && d.material.tensile_MPa,
        compressive_MPa: d.material && d.material.compressive_MPa,
      };
      return sendJson(res, 200, {
        ok: true, source: 'local', llm_model: r.model, image_count: r.image_count != null ? r.image_count : images.length,
        images_capped: r.images_capped, extracted,
        model: (d.model && (d.model.nodes || d.model.bars)) ? d.model : null,
        data: d, computed_on: 'server',
        deterministic_fixups: fixNotes.length ? fixNotes : undefined,
        extract_context: extractCtx ? { case_id: extractCtx.case_id || null, material_system: extractCtx.material_system || null, section_count: (extractCtx.sections || []).length, precomputed_count: (extractCtx.precomputed || []).length } : null,
      });
    }

    /* 截面实算选择（T6 第二阶段）：目录序候选 × 三工况六判据 × 表1用量 → 确定性选择（不静默兜底） */
    if (p === '/api/parse/pick-section' && req.method === 'POST') {
      const b = await readBody(req);
      const extracted = b.extracted && typeof b.extracted === 'object' ? b.extracted : {};
      if (!Object.keys(extracted).length) return sendJson(res, 400, { error: '缺少 extracted（LLM 抽取出的 design_init/material 字段）' });
      try {
        const sp = require('./design/section-pick.js').getInstance(kernel);
        const r = sp.pick(extracted, b.ctx && typeof b.ctx === 'object' ? b.ctx : null);
        return sendJson(res, 200, Object.assign({ ok: r.ok, computed_on: 'server' }, r));
      } catch (e) {
        return sendJson(res, 502, { ok: false, code: 'SECTION_PICK_FAILED', error: String((e && e.message) || e) });
      }
    }

    /* 扫描件 OCR：tesseract.js 本地识别（无外部 API/密钥），识别结果为草稿须人工核对 */
    if (p === '/api/intake/ocr' && req.method === 'POST') {
      const b = await readBody(req);
      if (!ocr.ocrAvailable()) return sendJson(res, 503, { error: 'OCR 引擎未安装（tesseract.js）', hint: 'npm i tesseract.js' });
      /* 未提供扫描件时如实回能力状态（不是伪造 OCR 结果），供控制台卡片做能力探针 */
      if (!b.base64) {
        return sendJson(res, 200, {
          ok: true, status: 'no_input', ocr_available: true,
          note: '未提供扫描件（base64）；OCR 引擎可用，提供 PDF / 图片后执行识别',
          computed_on: 'server',
        });
      }
      try {
        const buf = Buffer.from(b.base64, 'base64');
        const docReader = require('./intake/document-reader.js');
        const r = await docReader.ocrStep(buf, { maxPages: b.maxPages || 12, lang: b.lang || 'chi_sim+eng' });
        return sendJson(res, 200, { ok: true, filename: b.filename || 'upload.pdf', ...r, computed_on: 'server' });
      } catch (e) {
        return sendJson(res, 500, { error: 'OCR 失败：' + e.message });
      }
    }

    /* 计算书 → 内核映射层：抽取结果直接转成可喂给 /api/solve 的请求体，缺失字段如实标注 */    if (p === '/api/parse/map-to-model' && req.method === 'POST') {
      const b = await readBody(req);
      const extracted = b.extracted || (typeof b.text === 'string' && b.text.trim()
        ? parseDesignBook(b.text, b.filename).extracted : null);
      if (!extracted) return sendJson(res, 400, { error: '缺少 extracted 或 text' });
      const mapped = mapToModel(extracted, { load_case: b.load_case });
      return sendJson(res, 200, { ok: true, ...mapped, computed_on: 'server' });
    }

    /* ---------- 构件级审阅 / 辅助设计 / 阈值扫描 ---------- */
    if (p === '/api/design/review' && req.method === 'POST') {
      const b = await readBody(req);
      const model = pickModel(b);
      if (!model) return sendJson(res, 400, { error: '缺少结构模型（structure.nodes / model.nodes）' });
      try {
        const ev = timed('reviews', () => design.evaluate(kernel, model, b.options || b));
        if (!ev.ok) return sendJson(res, 422, { ok: false, error: ev.error, detail: ev.detail });
        const suggestions = design.buildSuggestions(kernel, ev, { ...(b.options || {}), ...b });
        return sendJson(res, 200, {
          ok: true,
          summary: {
            max_u: ev.max_u, control_case: ev.control_case,
            max_disp_mm: ev.max_disp_mm, allow_disp_mm: ev.allow_disp_mm,
            max_stress_MPa: ev.max_stress_MPa,
            deflection_ratio: ev.system.deflection.ratio,
            uplift_ratio: ev.system.uplift.ratio,
            stats: ev.stats,
          },
          system: ev.system,
          bars: ev.bars,
          suggestions,
          bands: design.BANDS,
          cases: ev.cases,
          computed_on: 'server', elapsed_ms: stats.last_compute_ms,
        });
      } catch (e) {
        return sendJson(res, 400, { ok: false, error: '审阅失败：' + e.message });
      }
    }

    if (p === '/api/design/apply' && req.method === 'POST') {
      const b = await readBody(req);
      const model = pickModel(b);
      if (!model || !b.action) return sendJson(res, 400, { error: '缺少模型或 action' });
      try {
        const ev0 = design.evaluate(kernel, model, b.options || b);
        if (!ev0.ok) return sendJson(res, 422, { ok: false, error: ev0.error });
        const ap = design.applyAction(design.normalizeModel(model), b.action);
        if (!ap.ok) return sendJson(res, 400, { ok: false, error: ap.error });
        const ev1 = design.evaluate(kernel, ap.model, b.options || b);
        if (!ev1.ok) return sendJson(res, 422, { ok: false, error: '应用该动作后求解失败：' + ev1.error, model: ap.model });
        return sendJson(res, 200, {
          ok: true, action: b.action, model: ap.model,
          before: { max_u: ev0.max_u, max_disp_mm: ev0.max_disp_mm, mass_g: ev0.stats.mass_g, max_stress_MPa: ev0.max_stress_MPa },
          after: { max_u: ev1.max_u, max_disp_mm: ev1.max_disp_mm, mass_g: ev1.stats.mass_g, max_stress_MPa: ev1.max_stress_MPa },
          bars: ev1.bars, summary: { deflection_ratio: ev1.system.deflection.ratio, uplift_ratio: ev1.system.uplift.ratio },
          computed_on: 'server', elapsed_ms: stats.last_compute_ms,
        });
      } catch (e) {
        return sendJson(res, 400, { ok: false, error: '应用失败：' + e.message });
      }
    }

    if (p === '/api/design/auto' && req.method === 'POST') {
      const b = await readBody(req);
      let model = pickModel(b);
      let seeded = false;
      if (!model) {
        const t = kernel.templateTower();
        model = templateToModel(t);
        seeded = true;
      }
      try {
        const r = timed('reviews', () => design.autoDesign(kernel, model, b.options || b));
        if (!r.ok) return sendJson(res, 422, { ok: false, error: r.error });
        return sendJson(res, 200, {
          ok: true, seeded_from_template: seeded, iterations: r.iterations,
          log: r.log, verdict: r.verdict, metrics: r.metrics,
          model: r.model,
          bars: r.eval.bars,
          summary: {
            max_u: r.eval.max_u, max_disp_mm: r.eval.max_disp_mm, allow_disp_mm: r.eval.allow_disp_mm,
            deflection_ratio: r.eval.system.deflection.ratio, uplift_ratio: r.eval.system.uplift.ratio,
            stats: r.eval.stats,
          },
          computed_on: 'server', elapsed_ms: stats.last_compute_ms,
        });
      } catch (e) {
        return sendJson(res, 400, { ok: false, error: '辅助设计失败：' + e.message });
      }
    }

    if (p === '/api/design/sweep' && req.method === 'POST') {
      const b = await readBody(req);
      const model = pickModel(b);
      if (!model) return sendJson(res, 400, { error: '缺少结构模型' });
      try {
        const r = timed('reviews', () => design.thresholdSweep(kernel, model, b.options || b));
        return sendJson(res, 200, { ...r, computed_on: 'server', elapsed_ms: stats.last_compute_ms });
      } catch (e) {
        return sendJson(res, 400, { ok: false, error: '扫描失败：' + e.message });
      }
    }

    /* ---------- 设计台 commit 闭环（E · 3D 编辑层后端 · 双后端同源） ----------
     * POST { schema, patch, version, material?, criteria_config?, load_cases?, case_id? }
     *   applyPatch(shared 单一真源) → 拓扑体检 F → kernel.simulateLevels（六判据）
     *   → verdict rejected（patch/拓扑/求解失败 · 版本不动）| committed（版本+1 · GLB 三档色带落盘）
     * GET /api/design/commit → 版本仓状态（本地 seq / 云端 seq / 补传清单） */
    if (p === '/api/design/commit' && req.method === 'POST') {
      const b = await readBody(req);
      const r = await designCommit.commit(b, kernel);
      return sendJson(res, r.status, r.body);
    }
    if (p === '/api/design/commit' && req.method === 'GET') {
      const r = await designCommit.versionsInfo();
      return sendJson(res, 200, r);
    }
    /* 版本 GLB 下载：commit 已把 v<N>.glb 落盘到 tower_versions/，这里按版本号取回（GLTF 2.0 二进制） */
    if (p === '/api/design/commit/glb' && (req.method === 'GET' || headOnly)) {
      const u = new URL(req.url, 'http://local');
      const v = Number(u.searchParams.get('version'));
      if (!Number.isFinite(v) || v <= 0) return sendJson(res, 400, { ok: false, error: 'version 必填（正整数）' });
      const g = require('./design/gltf-export.js');
      const file = path.join(g.VER_DIR, 'v' + v + '.glb');
      if (!fs.existsSync(file)) return sendJson(res, 404, { ok: false, error: '版本不存在：v' + v });
      const buf = fs.readFileSync(file);
      res.writeHead(200, {
        'Content-Type': 'model/gltf-binary',
        'Content-Length': buf.length,
        'Content-Disposition': `attachment; filename="tower-v${v}.glb"`,
        'Cache-Control': 'no-store',
      });
      return res.end(headOnly ? undefined : buf);
    }

    /* ---------- V&V 证据链 / 荷载组合 / 标定数据仓（深度版） ---------- */
    if (p === '/api/verify/results' && (req.method === 'GET' || headOnly)) {
      const dir = path.join(__dirname, 'verify', 'results');
      const names = ['benchmarks', 'third-party', 'tower-crosscheck', 'lba', 'gnia', 'uncertainty', 'combo', 'calib'];
      const suites = {};
      for (const f of names) {
        try {
          const j = JSON.parse(fs.readFileSync(path.join(dir, `${f}-latest.json`), 'utf-8'));
          suites[f] = {
            generated_at: j.generated_at || j.generated_at_utc || null,
            all_pass: typeof j.all_pass === 'boolean' ? j.all_pass : (j.summary ? j.summary.all_pass : null),
            gates: (j.gates || (j.cases || []).map(c => ({ id: c.id, name: c.name, pass: c.pass, tol: c.tol, actual: c.actual, evidence_level: c.evidence_level })))
              .map(g => ({ id: g.id, name: g.name, pass: g.pass, tol: g.tol, actual: g.actual, evidence_level: g.evidence_level || null })),
            summary: j.summary || j.stats || j.policy || j.method || null,
          };
        } catch {
          suites[f] = { error: '结果文件缺失（套件未运行）' };
        }
      }
      return sendJson(res, 200, {
        generated_from: 'server/verify/results/*-latest.json',
        policy: '每项结论带证据等级；未运行/未通过不得当作已验证；区间/分带呈现，禁止二值判定；合成数据绝不充当试验数据',
        evidence_legend: {
          CLOSED_FORM: '解析封闭解（材料力学/梁理论/平衡/统计恒等式）',
          EQUILIBRIUM: '整体平衡弱检验',
          SECOND_SOLVER_INDEP_CODE: '同语言独立代码路径第二求解器',
          THIRD_PARTY_SOLVER: '第三方独立求解器（PyNiteFEA）',
          TANGENT_FINITE_DIFF: '切线矩阵 vs 数值 Jacobian 复核',
          PHYSICAL_TEST: '实物试验数据（仅数据仓实收记录，合成数据除外）',
          STANDARD: '规范条款引用（分项系数/组合式）',
          UNCALIBRATED: '未标定建模假定（不得作设计依据）',
          APPROX: '建模近似（已量化误差量级）',
        },
        suites,
      }, headOnly);
    }

    /* 冻结证据链：按 data/ 分层读回实跑产物（前端不计算，与 JSON 完全一致）
     * 分层：param/（参数）· result/（实算结果）· evidence/（验证证据）· raw/（原始 CSV）· calibrated/（标定产物） */
    if (p === '/api/evidence/frozen' && (req.method === 'GET' || headOnly)) {
      /* 旧冻结结果已归档到 server/data/archive/2026-11-30/，不再作为运行依赖。
       * 端点保留形状（页面据此渲染空态），真正数据等本次运行产生后由 run 层提供。 */
      return sendJson(res, 200, {
        ok: true,
        archived: true,
        frozen_group: null,
        layers: {},
        canonical: null,
        _provenance: {
          kind: 'archived', available: false, generated_at_utc: null, kernel_sha256: null,
          note: '旧冻结结果已归档，不再作为运行依赖；当前无运行结果时页面保持空态',
        },
      }, headOnly);
    }
    /* 旧实现（读取 data/param|result|evidence）已停用，保留在本文件外：见 data/archive/2026-11-30/ */
    if (false) {
      const dirs = { param: path.join(__dirname, 'data', 'param'), result: path.join(__dirname, 'data', 'result'), evidence: path.join(__dirname, 'data', 'evidence') };
      const groups = {
        param: { criteria_frozen: 'criteria_frozen.json' },
        result: {
          result_level1: 'result_level1.json', result_level2: 'result_level2.json', result_level3: 'result_level3.json',
          threshold_scan: 'threshold_scan.json', truss_frame_deviation: 'truss_frame_deviation.json',
          boundary_intervals: 'boundary_intervals.json', c3_critical: 'c3_critical.json',
          c3_iteration_sequence: 'c3_iteration_sequence.json',
        },
        evidence: {
          independent_benchmarks: 'independent_benchmarks.json', ai_error_timeline: 'ai_error_timeline.json',
          limitation_chapter: 'limitation_chapter.json', evidence_snapshot: 'evidence_snapshot.json',
          upload_chain_probe: 'upload_chain_probe.json',
        },
      };
      const out = { frozen_group: null, layers: {}, layer_meta: {} };
      for (const [layer, map] of Object.entries(groups)) {
        const layerOut = {};
        for (const [k, f] of Object.entries(map)) {
          try { layerOut[k] = JSON.parse(fs.readFileSync(path.join(dirs[layer], f), 'utf-8')); }
          catch { layerOut[k] = { error: '缺失：' + f }; }
        }
        out.layers[layer] = layerOut;
      }
      out.frozen_group = out.layers.param.criteria_frozen?.version || null;
      // 统一网格：v3（完成构造，44/173，3x3）为当前冻结组；v2（44/155，2x2）保留作历史对照
      const readJson = (rel) => { try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'data', rel), 'utf-8')); } catch { return null; } };
      const gp = readJson('param/criteria_frozen_genmesh.json');
      const gp3 = readJson('param/criteria_frozen_genmesh_v3.json');
      const gpm = readJson('param/criteria_frozen_genmesh_v3_mat.json');
      const iter = readJson('result/gen_iteration.json');
      const matj = readJson('result/gen_material.json');
      /* 结果来源：以下全部是冻结脚本生成的归档资产，不是本次会话运行的结果 */
      const prov = {
        kind: 'archived', collected_at: new Date().toISOString(), files: [],
        envelope: null, kernel_sha256: null, generated_at_utc: null,
        note: '归档资产：由冻结脚本在服务端生成，非本次会话运行',
      };
      for (const [layer, map] of Object.entries(groups)) {
        for (const [k, f] of Object.entries(map)) {
          const j = out.layers[layer][k] || {};
          let mtime = null;
          try { mtime = fs.statSync(path.join(dirs[layer], f)).mtime.toISOString(); } catch {}
          prov.files.push({
            layer, key: k, file: f, mtime,
            generated_at_utc: j.generated_at_utc || j.computed_at_utc || null,
            kernel_sha256: j.kernel_sha256 || null,
            version: j.version || null,
          });
        }
      }
      prov.kernel_sha256 = (iter && iter.kernel_sha256) || null;
      prov.envelope = (iter && iter.envelope) || null;
      prov.generated_at_utc = (out.layers.result.result_level2 && out.layers.result.result_level2.computed_at_utc) || null;
      out._provenance = prov;
      if (gpm) {
        out.frozen_group = gpm.version;
        out.canonical = {
          frozen_group: gpm.version,
          mesh: gpm.mesh,
          note: gpm.note,
          change_reason: gpm.change_reason,
          material_usage: gpm.material_usage,
          material_limits_source: gpm.material_limits_source,
          section_policy: gpm.section_policy,
          param: { criteria_frozen_genmesh_v3_mat: gpm },
          result: {
            gen4_result_level1: readJson('result/gen4_result_level1.json'),
            gen4_result_level2: readJson('result/gen4_result_level2.json'),
            gen4_result_level3: readJson('result/gen4_result_level3.json'),
          },
          material: matj,
          iteration: iter,
        };
        if (gp3) {
          out.legacy_v3_uniform = {
            version: gp3.version, mesh: gp3.mesh,
            note: 'v3 全塔统一 3x3：六判据全通过，但需 23 根 930 原材，超赛题每类 10 根上限。仅作对照。',
            material_usage: gp3.material_usage || null,
            result: {
              gen3_result_level1: readJson('result/gen3_result_level1.json'),
              gen3_result_level2: readJson('result/gen3_result_level2.json'),
              gen3_result_level3: readJson('result/gen3_result_level3.json'),
            },
          };
        }
        if (gp) {
          out.legacy_genmesh = {
            version: gp.version, mesh: gp.mesh, note: 'v2（44/155，2x2）历史快照，仅作对照',
            result: {
              gen_result_level1: readJson('result/gen_result_level1.json'),
              gen_result_level2: readJson('result/gen_result_level2.json'),
              gen_result_level3: readJson('result/gen_result_level3.json'),
            },
          };
        }
      } else if (gp3) {
        out.frozen_group = gp3.version;
        out.canonical = {
          frozen_group: gp3.version,
          mesh: gp3.mesh,
          note: gp3.note,
          change_reason: gp3.change_reason,
          param: { criteria_frozen_genmesh_v3: gp3 },
          result: {
            gen3_result_level1: readJson('result/gen3_result_level1.json'),
            gen3_result_level2: readJson('result/gen3_result_level2.json'),
            gen3_result_level3: readJson('result/gen3_result_level3.json'),
          },
          iteration: iter,
        };
        if (gp) {
          out.legacy_genmesh = {
            version: gp.version, mesh: gp.mesh, note: 'v2（44/155，2x2）历史快照，仅作对照',
            result: {
              gen_result_level1: readJson('result/gen_result_level1.json'),
              gen_result_level2: readJson('result/gen_result_level2.json'),
              gen_result_level3: readJson('result/gen_result_level3.json'),
            },
          };
        }
      } else if (gp) {
        out.frozen_group = gp.version;
        out.canonical = {
          frozen_group: gp.version,
          mesh: gp.mesh,
          note: gp.note,
          change_reason: gp.change_reason,
          param: { criteria_frozen_genmesh: gp },
          result: {
            gen_result_level1: readJson('result/gen_result_level1.json'),
            gen_result_level2: readJson('result/gen_result_level2.json'),
            gen_result_level3: readJson('result/gen_result_level3.json'),
          },
        };
      }
      out.layer_meta = {
        param: { path: 'server/data/param', producer: '冻结脚本 /api/evidence/frozen GET', consumer: 'design.html / api/solve' },
        result: { path: 'server/data/result', producer: '三工况 solve / 阈值扫描 / 边界区间', consumer: 'design.html 核心发现区' },
        evidence: { path: 'server/data/evidence', producer: 'V&V / 独立基准 / AI 出错档案', consumer: 'vv-report / submission bundle' },
      };
      return sendJson(res, 200, out, headOnly);
    }

    /* 离线证据包：三层 JSON + 计算内核 + 离线重跑脚本 + README 打成 zip。
     * 评委断网、服务器关闭时可解压后 node rerun.js 自行复算并核对数字。 */
    if (p === '/api/evidence/package.zip' && (req.method === 'GET' || headOnly)) {
      const u = new URL(req.url, 'http://local');
      const caseId = u.searchParams.get('case') || null;
      let zip;
      try {
        zip = buildOfflinePackage(caseId);
      } catch (e) {
        return sendJson(res, 500, { ok: false, error: '离线证据包生成失败：' + e.message });
      }
      const fname = 'tower-evidence-offline-' + String(caseId || 'case').replace(/[^\w.-]/g, '') + '.zip';
      res.writeHead(200, {
        'Content-Type': 'application/zip',
        'Content-Length': zip.length,
        'Content-Disposition': `attachment; filename="${fname}"`,
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*',
      });
      return res.end(headOnly ? undefined : zip);
    }

    /* ---------- 格构塔生成器解剖 ---------- */
    if (p === '/api/generator/plan' && (req.method === 'GET' || headOnly)) {
      const u = new URL(req.url, 'http://local');
      const q = {};
      for (const k of ['layers', 'bay', 'arm', 'height', 'base', 'top', 'section', 'screw', 'topology', 'section_map']) {
        const v = u.searchParams.get(k);
        if (v != null) q[k] = v;
      }
      try {
        return sendJson(res, 200, { ok: true, ...planTower(q) }, headOnly);
      } catch (e) {
        return sendJson(res, 500, { ok: false, error: '生成计划失败：' + e.message });
      }
    }

    /* 选型迭代矩阵：拓扑 × 截面 × 三工况的真实求解结果（离线包同一份 JSON） */
    if (p === '/api/generator/iteration' && (req.method === 'GET' || headOnly)) {
      /* 旧选型矩阵（44/173 那批）已归档，不再返回。页面据 matrix=[] 渲染空态。 */
      return sendJson(res, 200, {
        ok: true,
        archived: true,
        matrix: [],
        conclusion: { note: '旧选型迭代矩阵已归档（参数为 9 层 / arm100，与原文不符）；请在本次运行后重新生成' },
        _provenance: {
          kind: 'archived', available: false, generated_at_utc: null, kernel_sha256: null, envelope: null,
          note: '归档资产：已移出运行路径，不再作为当前结论',
        },
      }, headOnly);
    }

    /* ---------- 结构计算书 / 内核解剖 ---------- */
    const CALC_CASES = loadcases.getCaseIds();   /* 数据驱动：读 reference/loadcases.json · 不写死 3 段 */
    const GEN_KEYS = ['layers', 'bay', 'arm', 'height', 'base', 'top', 'section', 'screw', 'topology', 'section_map', 'focus'];
    const genQuery = (u) => {
      const q = {};
      for (const k of GEN_KEYS) {
        const v = u.searchParams.get(k);
        if (v != null) q[k] = v;
      }
      return q;
    };
    const meshOf = (u) => (u.searchParams.get('mesh') === 'generated' ? 'generated' : 'template');
    /* 内置赛题用例输入（2026-12-01）：数值零内置后，计算书回放必须显式带上
     * "该赛题自己的"材料与判据参数（读 reference 文件，不写在代码里）。
     * 口径：material.value_kind=reference + γ_R 折减；参数来源标注 builtin_case。 */
    const builtinCaseInputs = (sel) => {
      const matDoc = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'reference', 'materials.json'), 'utf8'));
      const critDoc = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'reference', 'criteria.json'), 'utf8'));
      const r = matDoc.reference || {};
      const df = critDoc.design_factors || {};
      const as = critDoc.assumptions || {};
      const system = (sel && sel.system) || r.system || 'bamboo_custom';
      const stab = stabilityLib.resolve({ system, curve: sel && sel.curve });
      return {
        material: {
          E_GPa: r.E_GPa, tensile_MPa: r.tensile_MPa, compressive_MPa: r.compressive_MPa,
          density_g_cm3: r.density_g_cm3, value_kind: 'reference', system,
        },
        criteria_config: Object.assign({
          gamma_R: df.gamma_m, euler_mu: df.euler_mu,
          screw_pullout_N: as.screw_pullout_N,
          overturn_FS_min: df.fs_overturn_req,
          deflection_ratio_den: df.deflection_ratio_den,
          glue_shear_MPa: as.glue_shear_MPa, glue_area_mm2: as.glue_area_mm2,
        }, stab ? { stability: stab } : {}),
        _source: 'reference/materials.json + criteria.json + stability_curves.json（内置赛题用例值）',
        _stability: stab ? { system: stab.system, curve: stab.curve, status: stab.status } : { system, status: 'euler_upper_bound' },
      };
    };
    const calcBookParams = (caseId, mesh, q, sel) => {
      const bi = builtinCaseInputs(sel);
      if (mesh === 'generated') {
        // 画布生成器输出的同一张网：节点/杆件/截面/支座/挂点全部由生成器给。
        // 未指定截面时默认用赛题包络内的混合截面最小方案（gen_material.json）；想复现"全 3x3 超用量"请显式带 section=3x3。
        const qq = Object.assign({}, q || {});
        if (!qq.section && !qq.section_map) {
          try {
            const mj = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'result', 'gen_material.json'), 'utf8'));
            qq.topology = qq.topology || 'v3';
            qq.section = '2x2';
            qq.section_map = mj.section_map;
          } catch (e) { /* 没生成混合方案时退回 planTower 默认 */ }
        }
        const plan = planTower(qq);
        return {
          schema_version: '1.0', case_id: 'CB-GEN-' + caseId, solver: 'formula',
          load_case: caseId, material: bi.material, criteria_config: bi.criteria_config,
          structure: plan.solver,
          focus_bar: (qq && qq.focus) || undefined,
        };
      }
      const cv = caseValues.load();
      const dv = Object.assign({ tower_height_mm: cv.envelope.tower_height_mm }, cv.design_values);
      /* 旧模板 preset 通道的悬挑从「横担高处塔身表面」起算，与 towerGen 顶面边缘口径差
         (bodyHalf − topHalf)。这里显式换算：225 − 50 + 25 = 200，避免挂点 550。模板仅作历史对照。 */
      if (dv.arm_overhang_mm != null) {
        dv.arm_overhang_mm = presetOverhangFromTopEdge({
          armTop: dv.arm_overhang_mm,
          topWidth: (cv.envelope.top_mm || [])[0],
          baseWidth: (cv.envelope.base_mm || [])[0],
          taper: dv.taper_ratio,
          armZ: cv.envelope.arm_bottom_mm,
        });
      }
      return {
        schema_version: '1.0', case_id: 'CB-' + caseId, solver: 'formula',
        load_case: caseId, material: bi.material, criteria_config: bi.criteria_config,
        structure: { preset: 'transmission_tower', design_variables: dv },
      };
    };
    if (p === '/api/kernel/calc-book' && (req.method === 'GET' || headOnly)) {
      const u = new URL(req.url, 'http://local');
      const c = u.searchParams.get('case');
      if (!c) {
        const f = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'reference', 'criteria.json'), 'utf8'));
        const cv = caseValues.load();
        return sendJson(res, 200, {
          ok: true, frozen_group: f.version, cases: CALC_CASES,
          design_variables: cv.design_values,
          meshes: {
            generated: '画布生成器网格（拓扑与截面由请求参数决定，默认值来自 reference/geometry_rules.json 的反推设计变量）',
            template: '旧模板（仅作对照，已归档，不再作为运行依赖）',
          },
          solver: 'formula', note: 'GET ?case=<id>&mesh=generated 返回该工况逐步追踪；.html / .csv 为导出',
          stability_systems: stabilityLib.systems(),   /* 可选稳定曲线（按赛题/材料体系选择） */
        }, headOnly);
      }
      if (!CALC_CASES.includes(c)) return sendJson(res, 400, { ok: false, error: '未知工况，可选：' + CALC_CASES.join(', ') });
      try {
        const mesh = meshOf(u), q = genQuery(u);
        const sel = { system: u.searchParams.get('system') || undefined, curve: u.searchParams.get('curve') || undefined };
        const t = timed('calcbook', () => buildTrace(calcBookParams(c, mesh, q, sel), kernel));
        return sendJson(res, 200, { ok: true, ...t }, headOnly);
      } catch (e) {
        return sendJson(res, 500, { ok: false, error: '计算书生成失败：' + e.message, details: e.details || null });
      }
    }
    if (p === '/api/kernel/calc-book.html' && (req.method === 'GET' || headOnly)) {
      const u = new URL(req.url, 'http://local');
      const c = u.searchParams.get('case') || 'level2_6kg_asym';
      if (!CALC_CASES.includes(c)) return sendJson(res, 400, { ok: false, error: '未知工况' });
      try {
        const mesh = meshOf(u), q = genQuery(u);
        const sel = { system: u.searchParams.get('system') || undefined, curve: u.searchParams.get('curve') || undefined };
        const t = buildTrace(calcBookParams(c, mesh, q, sel), kernel);
        const html = renderCalcBook(t);
        const dispo = u.searchParams.get('download') === '1'
          ? `attachment; filename="calc-book-${mesh}-${c}.html"` : 'inline';
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Disposition': dispo, 'Cache-Control': 'no-store' });
        return res.end(headOnly ? undefined : html);
      } catch (e) {
        return sendJson(res, 500, { ok: false, error: '计算书导出失败：' + e.message });
      }
    }
    /* 计算书 Word（.docx）：八段正文 + 图件证据（内核模型自动投影 + 赛题原件侧视图） */
    if (p === '/api/kernel/calc-book.docx' && (req.method === 'GET' || headOnly)) {
      const u = new URL(req.url, 'http://local');
      const c = u.searchParams.get('case') || 'level2_6kg_asym';
      if (!CALC_CASES.includes(c)) return sendJson(res, 400, { ok: false, error: '未知工况' });
      try {
        const mesh = meshOf(u), q = genQuery(u);
        const sel = { system: u.searchParams.get('system') || undefined, curve: u.searchParams.get('curve') || undefined };
        const t = buildTrace(calcBookParams(c, mesh, q, sel), kernel);
        const builtin = kernel.builtin ? kernel.builtin() : null;
        /* 内置赛题的抽取证据：来自 cases/hehai-2026-tower/values.json 的原文引用 */
        let evidence = null;
        try {
          const v = JSON.parse(fs.readFileSync(path.join(ROOT, 'server/data/cases/hehai-2026-tower/values.json'), 'utf8'));
          evidence = (v.constraints || []).map((x) => ({
            field: x.key,
            value: x.value == null ? '—' : `${x.value}${x.unit ? ' ' + x.unit : ''}`,
            source: x.op ? `赛题原文 ${x.op}` : '赛题原文',
            raw: x.quote || '',
          }));
        } catch (_) { /* 无案例取值文件时不出证据表，不编造 */ }
        const images = [];
        const page6 = path.join(ROOT, 'server/data/cases/hehai-2026-tower/pages-page-06.png');
        if (fs.existsSync(page6)) images.push({ label: '赛题原件第 6 页 · 正投影侧视图', note: '仅作原文对照；结构投影见上图', path: page6 });
        const docx = buildCalcBookDocx(t, {
          title: '输电塔结构计算书',
          requirement: builtin ? builtin.text : null,
          evidence,
          images,
          load_cases: loadcases.getCases(),
          load_case: c,
        });
        res.writeHead(200, {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          'Content-Disposition': `attachment; filename="${docx.fileName}"`,
          'Content-Length': docx.buffer.length,
          'Cache-Control': 'no-store',
        });
        return res.end(headOnly ? undefined : docx.buffer);
      } catch (e) {
        return sendJson(res, 500, { ok: false, error: '计算书 Word 导出失败：' + e.message, details: e.details || null });
      }
    }
    if (p === '/api/kernel/calc-book.csv' && (req.method === 'GET' || headOnly)) {
      const u = new URL(req.url, 'http://local');
      const c = u.searchParams.get('case') || 'level2_6kg_asym';
      const m = u.searchParams.get('matrix') || 'K';
      if (!CALC_CASES.includes(c)) return sendJson(res, 400, { ok: false, error: '未知工况' });
      try {
        const mesh = meshOf(u), q = genQuery(u);
        const sel = { system: u.searchParams.get('system') || undefined, curve: u.searchParams.get('curve') || undefined };
        const t = buildTrace(calcBookParams(c, mesh, q, sel), kernel);
        const rows = matrixCsv(t, m);
        if (!rows) return sendJson(res, 400, { ok: false, error: '未知矩阵：' + m });
        const csv = '\ufeff' + rows.map((r) => r.map(csvCell).join(',')).join('\n');
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="calc-${c}-${m}.csv"`,
          'Cache-Control': 'no-store',
        });
        return res.end(headOnly ? undefined : csv);
      } catch (e) {
        return sendJson(res, 500, { ok: false, error: 'CSV 导出失败：' + e.message });
      }
    }

    /* ---------- 画布版计算书（POST · 任意几何 → 结论性计算书） ----------
     * 请求体与 /api/solve 同形：structure{nodes,bars,fixed_nodes,load_nodes} / material /
     * section_spec / load_case / criteria_config（load_nodes 为 [{id}] 对象数组）。
     * 内核 buildTrace 对非预设结构走 buildGenericModel；渲染复用 calcBook（含六判据结论表）。
     * ?format=json 返回逐步追踪数据；默认返回自包含 HTML（可打印/存 PDF）。 */
    if (p === '/api/kernel/calc-book' && req.method === 'POST') {
      const params = await readBody(req);
      const gate = topologyGate(params);
      if (gate && gate.blocked) {
        const fb = onSolveFail({ code: 'topology', detail: gate.hard.map(i => i.msg).join('；') });
        return sendJson(res, 400, { ok: false, error: fb.user_hint, detail: fb.detail, topology: gate, computed_on: 'server' });
      }
      try {
        const t = timed('calcbook', () => buildTrace(params, kernel));
        if (gate) t.topology = gate;   /* 提案 B：体检结论写进计算书（「0 模型健康检查」节） */
        const u = new URL(req.url, 'http://local');
        if (u.searchParams.get('format') === 'json')
          return sendJson(res, 200, { ok: true, source: 'canvas', ...t, computed_on: 'server', elapsed_ms: stats.last_compute_ms });
        const html = renderCalcBook(t);
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Disposition': u.searchParams.get('download') === '1'
            ? 'attachment; filename="calc-book-canvas.html"' : 'inline',
          'Cache-Control': 'no-store',
        });
        return res.end(html);
      } catch (e) {
        return sendJson(res, 400, {
          ok: false,
          error: '画布计算书生成失败：' + e.message,
          details: e.details || null,
        });
      }
    }

    /* 画布/任意结构 → Word 计算书（POST）：请求体同 /api/kernel/calc-book；
       可附 requirement / evidence / images(dataUrl) / load_cases / title / fileName */
    if (p === '/api/report/docx' && req.method === 'POST') {
      const b = await readBody(req);
      const gate = topologyGate(b);
      if (gate && gate.blocked) {
        const fb = onSolveFail({ code: 'topology', detail: gate.hard.map(i => i.msg).join('；') });
        return sendJson(res, 400, { ok: false, error: fb.user_hint, detail: fb.detail, topology: gate, computed_on: 'server' });
      }
      try {
        const { requirement, evidence, images, load_cases, title, fileName, ...solveParams } = b;
        const safeImages = (Array.isArray(images) ? images : [])
          .filter((im) => im && im.dataUrl)
          .map((im) => ({ label: im.label, note: im.note, dataUrl: im.dataUrl }));
        const t = buildTrace(solveParams, kernel);
        const docx = buildCalcBookDocx(t, {
          title, requirement, evidence, images: safeImages, load_cases,
          load_case: solveParams.load_case, fileName,
        });
        res.writeHead(200, {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          'Content-Disposition': `attachment; filename="${docx.fileName}"`,
          'Content-Length': docx.buffer.length,
          'Cache-Control': 'no-store',
        });
        return res.end(docx.buffer);
      } catch (e) {
        return sendJson(res, 400, { ok: false, error: '计算书 Word 生成失败：' + e.message, details: e.details || null });
      }
    }

    /* ---------- 图件导出：正视图 / 侧视图 / 轴测 SVG ----------
     * 由服务端按真实几何（planTower）做正交投影生成矢量图，不是画布截图；
     * 便于直接插入计算书，也保证与求解用的是同一份几何。 */
    if (p === '/api/figure/svg' && (req.method === 'GET' || headOnly)) {
      const u = new URL(req.url, 'http://local');
      const view = String(u.searchParams.get('view') || 'front').toLowerCase();
      if (!['front', 'side', 'iso'].includes(view))
        return sendJson(res, 400, { ok: false, error: 'view 必须为 front / side / iso' });
      try {
        const q = genQuery(u);
        const plan = planTower(q);
        const svg = buildFigureSvg(plan, view, q);
        const dispo = u.searchParams.get('download') === '0'
          ? 'inline'
          : `attachment; filename="tower-${view}-${(plan.counts && plan.counts.layers) || 'x'}layers.svg"`;
        res.writeHead(200, {
          'Content-Type': 'image/svg+xml; charset=utf-8',
          'Content-Disposition': dispo,
          'Cache-Control': 'no-store',
        });
        return res.end(headOnly ? undefined : svg);
      } catch (e) {
        return sendJson(res, 500, { ok: false, error: '图件导出失败：' + e.message });
      }
    }

    /* ---- 全参量底座（只读）----
     * 字段库 / 入口 profile / 案例推导参数。前端不许再写死字段与数值，一律走这三个端点。 */
    if (p === '/api/param/profiles' && (req.method === 'GET' || headOnly)) {
      const issues = paramProfiles.validate();
      return sendJson(res, 200, {
        ok: issues.length === 0,
        packs: Object.keys(paramProfiles.PACKS).map((k) => ({
          id: k, label: paramProfiles.PACKS[k].label, dims: paramProfiles.PACKS[k].dims,
        })),
        profiles: paramProfiles.allSummaries(),
        issues,
      }, headOnly);
    }

    if (p === '/api/param/library' && (req.method === 'GET' || headOnly)) {
      const u = new URL(req.url, 'http://local');
      const pid = String(u.searchParams.get('profile') || '').trim();
      try {
        const fields = pid ? paramProfiles.fieldsFor(pid) : fieldLibrary.all();
        const reqIds = new Set((pid ? paramProfiles.requiredFor(pid) : fieldLibrary.all().filter((f) => f.required)).map((f) => f.id));
        return sendJson(res, 200, {
          ok: true,
          profile: pid || null,
          stats: fieldLibrary.stats(),
          fields: fields.map((f) => ({
            id: f.id, name_cn: f.name_cn, dim: f.dim, unit: f.unit, units: f.units,
            required: reqIds.has(f.id), computable: f.computable,
            class: fieldLibrary.classify(f), hard_range: f.hard_range,
            aliases: f.aliases, evidence: f.evidence,
          })),
        }, headOnly);
      } catch (e) {
        return sendJson(res, 400, { ok: false, error: '字段库读取失败：' + e.message });
      }
    }

    if (p === '/api/case/derived' && (req.method === 'GET' || headOnly)) {
      const u = new URL(req.url, 'http://local');
      const defCase = caseRegistry.getCase(null, ROOT);
      const id = String(u.searchParams.get('case') || (defCase && defCase.id) || '').replace(/[^\w.-]/g, '');
      const file = path.join(__dirname, 'data', 'cases', id, 'derived_params.json');
      try {
        if (!fs.existsSync(file)) return sendJson(res, 404, { ok: false, error: '该案例尚无推导参数：' + id });
        const j = JSON.parse(fs.readFileSync(file, 'utf-8'));
        /* 设计变量一律由原文约束反推，反推不出来的明说，不给默认值 */
        const v = {};
        for (const p of (j.params || [])) if (p && p.value != null) v[p.field_id] = p.value;
        const caseIn = {
          tower_height: v['geom.tower_height'],
          base_width: v['geom.base_width'],
          top_width: v['geom.top_width'],
          cross_arm_length: v['geom.cross_arm_length'],
          cross_arm_elevation: v['geom.cross_arm_elevation'],
          hanging_point_spacing: v['geom.hanging_point_spacing'],
        };
        const cur = {};
        for (const k of ['layers', 'bay', 'arm', 'section']) {
          const raw = u.searchParams.get(k);
          if (raw != null && raw !== '') cur[k] = (k === 'section') ? raw : Number(raw);
        }
        j.design_vars = deriveDesignVars(caseIn, Object.keys(cur).length ? cur : null);
        return sendJson(res, 200, Object.assign({ ok: true }, j), headOnly);
      } catch (e) {
        return sendJson(res, 500, { ok: false, error: '案例参数读取失败：' + e.message });
      }
    }

    if (p === '/api/combo' && (req.method === 'GET' || headOnly)) {
      try {
        const r = timed('combos', () => runCombinations(kernel, {}));
        return sendJson(res, 200, { ok: true, computed_on: 'server', ...r }, headOnly);
      } catch (e) {
        return sendJson(res, 400, { ok: false, error: '组合计算失败：' + e.message });
      }
    }

    if (p === '/api/data/status' && (req.method === 'GET' || headOnly)) {
      return sendJson(res, 200, { ok: true, ...calib.status() }, headOnly);
    }

    if (p === '/api/data/ingest' && req.method === 'POST') {
      const b = await readBody(req);
      if (typeof b.csv !== 'string' || !b.csv.trim())
        return sendJson(res, 400, { ok: false, error: '缺少 csv 文本（需含表头 specimen_id,load_N,disp_mm）' });
      try {
        const r = timed('extracts', () => calib.ingest(b.csv, b.meta || {}));
        return sendJson(res, 200, { ok: true, ...r, status: calib.status() });
      } catch (e) {
        return sendJson(res, 400, { ok: false, error: '入库失败：' + e.message });
      }
    }

    /* 旧版页面由设计工具导出，引用了编辑器注入脚本；本地无此文件，返回空脚本避免 404 噪声。
     * 该脚本只用于编辑器定位节点，不影响页面自身逻辑。 */
    if (p === '/page/page_comm/inject.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end('/* legacy page-editor inject stub (local review only) */\n');
    }
    if (p === '/favicon.ico') {
      res.writeHead(204, { 'Cache-Control': 'public, max-age=86400' });
      return res.end();
    }

    if (p.startsWith('/api/')) return sendJson(res, 404, { error: '未知 API', path: p });

    /* 旧版对照：/legacy/ 指向仓库根目录替换前的三页（只读白名单，防止读到 server/ 等目录）。
     * 新版仍在 /，两版共用同一后端 API，便于逐页对照。 */
    if (p.startsWith('/legacy/')) {
      const rel0 = p.slice('/legacy'.length);
      const rel = (rel0 === '/' || rel0 === '') ? '/index.html' : rel0;
      const allowed = /^\/(index|design|reader)\.html$/.test(rel)
        || /^\/pages\/page-\d{2}\.png$/.test(rel)
        || /^\/(engine\.js|shim\.js)$/.test(rel)
        || /^\/(original\.pdf|original\.docx)$/.test(rel);
      if (!allowed) return sendJson(res, 403, { error: '旧版对照仅开放三页与赛题原件', path: p });
      return serveStatic(res, rel, headOnly, ROOT);
    }

    return serveStatic(res, p, headOnly);
  } catch (e) {
    return sendJson(res, 400, { error: e.message });
  }
});

if (require.main === module) {
  server.listen(PORT, HOST, () => {
    const shownHost = (HOST === '0.0.0.0' || HOST === '::') ? '127.0.0.1' : HOST;
    console.log(`[tower] Node 计算服务启动 http://${shownHost}:${PORT}`);
    console.log('[tower] 唯一入口：工作台 / （三路径卡：上传计算书 / 内置案例 / 从零设计）· 控制台 /console · 原件 /reader · 校验 /vv-report');
    console.log(`[tower] 静态目录 ${PUBLIC}`);
    console.log('[tower] API: /api/health /api/schema /api/solve /api/design/simulate /api/parse/* /api/requirement/*');
    console.log('[tower] Supabase 接管: /api/supabase/{config,health,probe,invoke,solve,route} · 模块 ' + supaBridge.VERSION + ' · 服务端敏感密钥 ' + (supaBridge.secretLoaded ? '已从 .env 载入（不下发浏览器）' : '未配置（走公开直调）'));
    console.log('[tower] Agent / NODE 强约束层: /api/agent/{capabilities,paradigm,analyze,induce} · 模块 ' + agentService.VERSION + ' · 模型接口 ' + (agentService.modelProvider.configured() ? '已接入' : '预留未绑定') + ' · 图片解析接口 ' + (agentService.visionProvider.configured() ? '已接入' : '预留未绑定'));
  });
}

module.exports = { server };
