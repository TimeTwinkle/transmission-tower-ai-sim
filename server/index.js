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

const ROOT = path.resolve(__dirname, '..');
/* 静态目录：优先 PUBLIC_DIR；否则 public/ 存在时用 public/（云托管打包布局），
 * 再否则用 single-source/（整合后的唯一真源），最后退回旧 site-v2/ —— 保证 npm start 无需环境变量。 */
const PUBLIC = path.resolve(process.env.PUBLIC_DIR
  || (fs.existsSync(path.join(ROOT, 'public')) ? path.join(ROOT, 'public')
    : (fs.existsSync(path.join(ROOT, 'single-source')) ? path.join(ROOT, 'single-source')
      : path.join(ROOT, 'site-v2'))));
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
const terms = require('./kernel/terms.js');
const { parseDxf } = require('./parse/cad.js');
const { parseDesignBook } = require('./parse/designBook.js');
const { mapToModel } = require('./parse/mapper.js');
const ocr = require('./intake/ocr.js');
const { extractDocxText } = require('./intake/office.js');
const { extractPdfText } = require('./intake/pdf.js');
const { extractDocText } = require('./intake/doc.js');
const design = require('./design/review.js');
const { runCombinations } = require('./design/combo.js');
const calib = require('./data/calibrate.js');
const { buildOfflinePackage } = require('./export/offline.js');
const { buildTrace } = require('./kernel/trace.js');
const { renderCalcBook } = require('./report/calcBook.js');
const { planTower } = require('./design/towerGen.js');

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
  res.end(headOnly ? undefined : buf);
}
const sendJson = (res, code, obj, headOnly) => send(res, code, JSON.stringify(obj), 'application/json; charset=utf-8', headOnly);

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
        resolve(raw ? JSON.parse(raw) : {});
      } catch { reject(new Error('请求体不是合法 JSON')); }
    });
    req.on('error', reject);
  });
}

function serveStatic(res, pathname, headOnly, base = PUBLIC) {
  let rel = pathname;
  try { rel = decodeURIComponent(pathname); } catch { /* 保留原样 */ }
  if (rel === '/' || rel === '') rel = '/index.html';
  const file = path.join(base, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
  if (!file.startsWith(base)) return sendJson(res, 403, { error: '禁止访问' }, headOnly);
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return sendJson(res, 404, { error: '未找到资源', path: pathname }, headOnly);
    if (st.size > 30 * 1024 * 1024) return sendJson(res, 413, { error: '静态资源超过 30MB' }, headOnly);
    fs.readFile(file, (e2, data) => {
      if (e2) return sendJson(res, 404, { error: '未找到资源', path: pathname }, headOnly);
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

    if (p === '/api/schema' && (req.method === 'GET' || headOnly))
      return sendJson(res, 200, kernel.schema(), headOnly);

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
      const b = kernel.builtin();
      return sendJson(res, 200, { ...b, source: 'server/builtin' }, headOnly);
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

    if (p === '/api/solve' && req.method === 'POST') {
      const params = await readBody(req);
      const r = timed('solves', () => kernel.solve(params));
      return sendJson(res, r.error ? 400 : 200, { ...r, computed_on: 'server', elapsed_ms: stats.last_compute_ms });
    }

    if (p === '/api/solve/all' && req.method === 'POST') {
      const params = await readBody(req);
      const r = timed('solves', () => kernel.solveAll(params));
      return sendJson(res, 200, { ok: true, cases: r, computed_on: 'server', elapsed_ms: stats.last_compute_ms });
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
          let text, format, notes = '';
          if (ext === 'docx') {
            const r = extractDocxText(buf, filename);
            text = r.text; format = r.format; notes = r.notes;
          } else if (ext === 'pdf') {
            const r = extractPdfText(buf, filename);
            return sendJson(res, 200, {
              filename, format: 'pdf', text: r.text, notes: r.notes, bytes: buf.length,
              pages: r.pages, text_layer: r.text_layer, readable_ratio: r.readable_ratio,
              page_chars: r.page_chars, images: r.images, fonts_with_cmap: r.fonts_with_cmap,
              note_list: r.note_list,
              computed_on: 'server',
            });
          } else if (ext === 'doc') {
            const r = extractDocText(buf, filename);
            text = r.text; format = r.format; notes = r.notes;
          } else if (['txt', 'md', 'dxf', 'csv', 'log'].includes(ext)) {
            text = buf.toString('utf8'); format = ext;
            if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
          } else {
            return sendJson(res, 400, { error: `暂不支持 .${ext}；请上传 .pdf / .doc / .docx / .txt / .md / .dxf` });
          }
          return sendJson(res, 200, { filename, format, text, notes, bytes: buf.length, computed_on: 'server' });
        } catch (e) {
          return sendJson(res, 400, { error: '文件解析失败：' + e.message });
        }
      });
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

    /* 扫描件 OCR：tesseract.js 本地识别（无外部 API/密钥），识别结果为草稿须人工核对 */
    if (p === '/api/intake/ocr' && req.method === 'POST') {
      const b = await readBody(req);
      if (!b.base64) return sendJson(res, 400, { error: '缺少 base64' });
      if (!ocr.ocrAvailable()) return sendJson(res, 503, { error: 'OCR 引擎未安装（tesseract.js）', hint: 'npm i tesseract.js' });
      try {
        const buf = Buffer.from(b.base64, 'base64');
        const r = await ocr.ocrPdf(buf, { maxPages: b.maxPages || 12, lang: b.lang || 'chi_sim+eng' });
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
            gates: (j.gates || (j.cases || []).map(c => ({ id: c.id, name: c.name, pass: c.pass })))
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
      const zip = buildOfflinePackage();
      res.writeHead(200, {
        'Content-Type': 'application/zip',
        'Content-Length': zip.length,
        'Content-Disposition': 'attachment; filename="tower-evidence-offline-v3-mat.zip"',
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
      try {
        const j = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'result', 'gen_iteration.json'), 'utf-8'));
        return sendJson(res, 200, { ok: true, ...j }, headOnly);
      } catch (e) {
        return sendJson(res, 500, { ok: false, error: '迭代矩阵缺失：' + e.message });
      }
    }

    /* ---------- 结构计算书 / 内核解剖 ---------- */
    const CALC_CASES = ['level1_4kg_sym', 'level2_6kg_asym', 'level3_12kg_sym'];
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
    const calcBookParams = (caseId, mesh, q) => {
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
          load_case: caseId, material: {},
          structure: plan.solver,
          focus_bar: (qq && qq.focus) || undefined,
        };
      }
      const f = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'param', 'criteria_frozen.json'), 'utf8'));
      const dv = Object.assign({ tower_height_mm: f.structure.envelope.tower_height_mm }, f.structure.design_variables);
      return {
        schema_version: '1.0', case_id: 'CB-' + caseId, solver: 'formula',
        load_case: caseId, material: {},
        structure: { preset: 'transmission_tower', design_variables: dv },
      };
    };
    if (p === '/api/kernel/calc-book' && (req.method === 'GET' || headOnly)) {
      const u = new URL(req.url, 'http://local');
      const c = u.searchParams.get('case');
      if (!c) {
        const f = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'param', 'criteria_frozen.json'), 'utf8'));
        return sendJson(res, 200, {
          ok: true, frozen_group: f.version, cases: CALC_CASES,
          design_variables: f.structure.design_variables,
          meshes: {
            generated: '画布生成器网格（默认 topology=v3、3x3：44 节点 / 173 杆）；可带 topology/layers/bay/arm/height/base/top/section/screw',
            template: '旧模板（18 节点 / 56 杆），仅作对照',
          },
          solver: 'formula', note: 'GET ?case=<id>&mesh=generated 返回该工况逐步追踪；.html / .csv 为导出',
        }, headOnly);
      }
      if (!CALC_CASES.includes(c)) return sendJson(res, 400, { ok: false, error: '未知工况，可选：' + CALC_CASES.join(', ') });
      try {
        const mesh = meshOf(u), q = genQuery(u);
        const t = timed('calcbook', () => buildTrace(calcBookParams(c, mesh, q), kernel));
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
        const t = buildTrace(calcBookParams(c, mesh, q), kernel);
        const html = renderCalcBook(t);
        const dispo = u.searchParams.get('download') === '1'
          ? `attachment; filename="calc-book-${mesh}-${c}.html"` : 'inline';
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Disposition': dispo, 'Cache-Control': 'no-store' });
        return res.end(headOnly ? undefined : html);
      } catch (e) {
        return sendJson(res, 500, { ok: false, error: '计算书导出失败：' + e.message });
      }
    }
    if (p === '/api/kernel/calc-book.csv' && (req.method === 'GET' || headOnly)) {
      const u = new URL(req.url, 'http://local');
      const c = u.searchParams.get('case') || 'level2_6kg_asym';
      const m = u.searchParams.get('matrix') || 'K';
      if (!CALC_CASES.includes(c)) return sendJson(res, 400, { ok: false, error: '未知工况' });
      try {
        const mesh = meshOf(u), q = genQuery(u);
        const t = buildTrace(calcBookParams(c, mesh, q), kernel);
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
    console.log('[tower] 工作顺序：① 要求解读 / → ② 三维设计台 /design.html → ③ 生成器解剖 /generator.html → ④ 原件逐页 /reader.html');
    console.log(`[tower] 静态目录 ${PUBLIC}`);
    console.log('[tower] API: /api/health /api/schema /api/solve /api/design/simulate /api/parse/* /api/requirement/*');
    console.log('[tower] Supabase 接管: /api/supabase/{config,health,probe,invoke,solve,route} · 模块 ' + supaBridge.VERSION + ' · 服务端敏感密钥 ' + (supaBridge.secretLoaded ? '已从 .env 载入（不下发浏览器）' : '未配置（走公开直调）'));
    console.log('[tower] Agent / NODE 强约束层: /api/agent/{capabilities,paradigm,analyze,induce} · 模块 ' + agentService.VERSION + ' · 模型接口 ' + (agentService.modelProvider.configured() ? '已接入' : '预留未绑定') + ' · 图片解析接口 ' + (agentService.visionProvider.configured() ? '已接入' : '预留未绑定'));
  });
}

module.exports = { server };
