/* server/index.js — Node 计算服务（本项目的唯一计算真身 + 静态托管）。
 * 零 npm 依赖，仅用 node: 内置模块。所有公式/响应量在服务端 core/ 计算，
 * 前端 public/ 只发 fetch、只呈现。
 *
 * API:
 *  GET  /api/health       → 服务与内核状态（含 MIDAS 是否配置，不含 key）
 *  GET  /api/schema       → 常量/截面/工况/判据来源/假定（前端零硬编码的来源）
 *  POST /api/solve        → 单工况求解
 *  POST /api/solve/all    → 多工况求解
 *  GET  /api/product      → 产品定位/术语口径/验算范围（前端措辞唯一来源）
 *  POST /api/intake/analyze → 识别+验收一步：{kind,text,filename,declared} → intakeReport（含拒绝判定）
 *  POST /api/intake/extract → 上传文件字节（base64）→ 纯文本（docx/txt/md/dxf），零依赖解压
 *  POST /api/parse/design-book → 计算书逐项抽取（证据级，不含验收）
 *  POST /api/parse/cad    → DXF 实体级识别（证据级，不含验收）
 *  GET  /api/baseline     → 内置基线参数（未实测，仅缺资料时预览用）
 *  其它 → public/ 静态文件
 */
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { URL } = require('node:url');

const schema = require('./core/schema');
const solveCore = require('./core/solve');
const terms = require('./core/terms');
const { parseDesignBook } = require('./intake/designBook');
const { parseDxf } = require('./intake/cad');
const { verifyIntake } = require('./intake/verify');
const { extractDocxText } = require('./intake/office');
const midas = require('./adapters/midas');

const ROOT = path.resolve(__dirname, '..');
const PUBLIC = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT || 3124);
// 云端容器需监听 0.0.0.0 才能被平台反向代理访问；本地可设 HOST=127.0.0.1 收紧
const HOST = process.env.HOST || '0.0.0.0';

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
};

function send(res, code, body, type = 'application/json; charset=utf-8') {
  res.writeHead(code, {
    'Content-Type': type,
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store',
  });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
function sendJson(res, code, obj) { send(res, code, JSON.stringify(obj)); }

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
      } catch (e) { reject(new Error('请求体不是合法 JSON')); }
    });
    req.on('error', reject);
  });
}

/** 内置基线：未进行实物压载，仅在委托方缺资料时供预览；不作验算依据。 */
function baselineParams() {
  return {
    schema_version: schema.SCHEMA_VERSION,
    case_id: 'builtin_baseline_3x3',
    source: 'builtin_baseline',
    structure: {
      preset: 'transmission_tower',
      design_variables: { taper_ratio: 0.125, arm_overhang_mm: 200,
                          arm_height_mm: 85, section_id: '3x3', screw_count: 4 },
    },
    material: { ...schema.MATERIAL_REFERENCE, value_kind: 'reference' },
    load_case: 'level2_6kg_asym', hold_seconds: 10, solver: 'formula',
    baseline_notice: '本基线未经实物压载与材料试验，仅用于界面预览与流程走通；不作为验算依据或复现证据。正式验算须以委托方提供的设计资料为准。',
  };
}

function serveStatic(res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const file = path.join(PUBLIC, path.normalize(rel).replace(/^(\.\.[\/\\])+/, ''));
  if (!file.startsWith(PUBLIC)) return sendJson(res, 403, { error: '禁止访问' });
  fs.readFile(file, (err, data) => {
    if (err) return sendJson(res, 404, { error: '未找到资源', path: pathname });
    send(res, 200, data, MIME[path.extname(file)] || 'application/octet-stream');
  });
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const p = u.pathname;
  if (req.method === 'OPTIONS') return send(res, 204, '');

  try {
    if (p === '/api/health' && req.method === 'GET') {
      return sendJson(res, 200, {
        ok: true, service: 'node-compute', schema_version: schema.SCHEMA_VERSION,
        solvers: schema.SOLVERS, midas: midas.status(),
        note: '公式内核在服务端计算；前端零内嵌计算逻辑',
      });
    }
    if (p === '/api/schema' && req.method === 'GET') {
      return sendJson(res, 200, {
        schema_version: schema.SCHEMA_VERSION,
        fixed_envelope: schema.FIXED_ENVELOPE,
        material_reference: schema.MATERIAL_REFERENCE,
        sections: schema.SECTIONS,
        load_cases: schema.LOAD_CASES,
        criteria_defs: schema.CRITERIA_DEFS.map(c => ({
          ...c,
          name: (terms.CRITERIA_LABELS[c.id] || {}).name || c.name,
          mechanism: (terms.CRITERIA_LABELS[c.id] || {}).mechanism || '',
        })),
        assumptions: schema.ASSUMPTIONS,
        solvers: schema.SOLVERS,
        deviation_header: require('./core/compare').DEVIATION_HEADER,
        not_measured: require('./core/compare').NOT_MEASURED,
      });
    }
    if (p === '/api/product' && req.method === 'GET') {
      return sendJson(res, 200, {
        ...terms.PRODUCT, terms: terms.TERMS, criteria_labels: terms.CRITERIA_LABELS,
      });
    }
    if (p === '/api/baseline' && req.method === 'GET') {
      return sendJson(res, 200, baselineParams());
    }
    if (p === '/api/intake/extract' && req.method === 'POST') {
      // 前端以 base64 上传原始字节；服务端按扩展名解成纯文本（docx 用内置 zlib 解压 XML）
      const b = await readBody(req);
      const filename = String(b.filename || 'upload');
      const ext = filename.split('.').pop().toLowerCase();
      if (!b.base64) return sendJson(res, 400, { error: '缺少文件内容' });
      let buf;
      try { buf = Buffer.from(b.base64, 'base64'); }
      catch { return sendJson(res, 400, { error: '文件内容编码无效' }); }
      if (!buf.length) return sendJson(res, 400, { error: '文件为空' });
      if (buf.length > 25 * 1024 * 1024) return sendJson(res, 400, { error: '文件超过 25MB 上限' });
      let text, format, notes = '';
      try {
        if (ext === 'docx') {
          const r = extractDocxText(buf, filename);
          text = r.text; format = r.format; notes = r.notes;
        } else if (['txt', 'md', 'dxf', 'csv', 'log'].includes(ext)) {
          text = buf.toString('utf8'); format = ext;
          // 剔除 UTF-8 BOM，避免干扰首字段抽取
          if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
        } else {
          return sendJson(res, 400, { error: `暂不支持 .${ext}；请上传 .docx / .txt / .md / .dxf` });
        }
      } catch (e) {
        return sendJson(res, 400, { error: '文件解析失败：' + e.message });
      }
      return sendJson(res, 200, { filename, format, text, notes, bytes: buf.length });
    }
    if (p === '/api/intake/analyze' && req.method === 'POST') {
      const b = await readBody(req);
      const kind = b.kind === 'cad' ? 'cad' : 'design_book';
      const parsed = kind === 'cad'
        ? parseDxf(b.text, b.filename)
        : parseDesignBook(b.text, b.filename);
      // 把解析结果归一成 verify 需要的形态
      const extracted = kind === 'cad'
        ? { ...(parsed.geometry || {}), texts: parsed.annotations?.texts || [],
            stats: parsed.stats, structure_classification: parsed.structure_classification }
        : { ...parsed.extracted };
      const report = verifyIntake({
        kind, sourceFile: b.filename, text: b.text,
        extracted, declared: b.declared || {},
      });
      return sendJson(res, 200, { parsed, intake: report });
    }
    if (p === '/api/solve' && req.method === 'POST') {
      const params = await readBody(req);
      const r = solveCore.solve(params);
      return sendJson(res, r.error ? 400 : 200, r);
    }
    if (p === '/api/solve/all' && req.method === 'POST') {
      const params = await readBody(req);
      const r = solveCore.solveAll(params);
      return sendJson(res, 200, r);
    }
    if (p === '/api/parse/design-book' && req.method === 'POST') {
      const b = await readBody(req);
      const r = parseDesignBook(b.text, b.filename);
      return sendJson(res, 200, r);
    }
    if (p === '/api/parse/cad' && req.method === 'POST') {
      const b = await readBody(req);
      const r = parseDxf(b.text, b.filename);
      return sendJson(res, 200, r);
    }
    if (p.startsWith('/api/')) return sendJson(res, 404, { error: '未知 API', path: p });

    return serveStatic(res, p);
  } catch (e) {
    return sendJson(res, 400, { error: e.message });
  }
});

if (require.main === module) {
  server.listen(PORT, HOST, () => {
    console.log(`Node 计算服务已启动: http://${HOST}:${PORT}`);
    console.log(`API: /api/health /api/schema /api/solve /api/solve/all /api/parse/* /api/baseline`);
  });
}

module.exports = { server, baselineParams };
