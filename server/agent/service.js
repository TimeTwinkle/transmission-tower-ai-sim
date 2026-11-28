/* =====================================================================
 * server/agent/service.js — Agent AI 能力层统一入口（Node 侧唯一真身）
 * ---------------------------------------------------------------------
 * 对外：GET /api/agent/capabilities · GET /api/agent/paradigm
 *       POST /api/agent/analyze · POST /api/agent/induce
 *
 * 流程（每一步都是真实 Node 函数，前端只 fetch + 呈现，不做任何计算）：
 *   输入（内置示例 / 上传文本 / 上传文件 / 图片）
 *     → 文档抽取（designBook / structureDoc / requirement / 文件解析）
 *     → Agent 计划（DeepAgents 简单应用范式）
 *     → AI 自行归纳通用范式（以内置赛题为示例输入）
 *     → 用形状匹配当前计算书
 *     → NODE 强约束层：真实直接刚度法求解 + 生成器排料 + 判据复算
 *     → 输出：计算书分析结果 + 通用范式 + 强约束证据
 *
 * 模型与图片解析能力只留接口、不绑定实现；未配置时不伪造结果，
 * 工具链照常完整执行，并如实标注归纳模式与能力状态。
 * ===================================================================== */
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const modelProvider = require('./model-provider.js');
const visionProvider = require('./vision-provider.js');
const paradigm = require('./paradigm.js');
const constraint = require('./constraint.js');
const deepagent = require('./deepagent.js');
const { ENV } = require('./env.js');

const { parseDesignBook } = require('../parse/designBook.js');
const { parseStructureDoc } = require('../parse/structureDoc.js');
const { extractDocxText } = require('../intake/office.js');
const { extractPdfText } = require('../intake/pdf.js');
const { extractDocText } = require('../intake/doc.js');
const { planTower } = require('../design/towerGen.js');
const schema = require('../core/schema.js');

const VERSION = '2026-11-29.1';

/* ---------- 加载真实计算内核（与 server/index.js 同一加载方式） ---------- */
function loadKernel() {
  /* engine.js 只通过 window.Engine 导出，且可能已被 server/index.js 先 require 过；
   * 清掉自身缓存再以 sandbox 重新执行，保证拿到真实内核。 */
  const rp = require.resolve('../kernel/engine.js');
  delete require.cache[rp];
  const prev = global.window;
  const sb = {};
  global.window = sb;
  try { require('../kernel/engine.js'); }
  finally { if (prev === undefined) delete global.window; else global.window = prev; }
  const k = sb.Engine;
  if (!k || typeof k.solve !== 'function') throw new Error('计算内核加载失败');
  return k;
}
let KERNEL = null;
/** HTTP 服务入口把已加载的内核注入进来，前后端与 Agent 共用同一份真实内核，不重复加载。 */
function setKernel(k) { if (k && typeof k.solve === 'function') KERNEL = k; return KERNEL; }
function kernel() { if (!KERNEL) KERNEL = loadKernel(); return KERNEL; }

/* ---------- 真实计算基线（供范式「取值」与强约束校验使用） ---------- */
function computedBaseline() {
  const p = planTower({});
  const r = kernel().solve(kernel().baseline());
  const rows = (p.material && p.material.rows) || [];
  return {
    levels: (p.counts && p.counts.levels) || null,
    nodes: (p.counts && p.counts.nodes) || null,
    bars: (p.counts && p.counts.bars) || null,
    total_length_mm: rows.length ? rows[0].total_length_mm : null,
    roots_needed: rows.length ? rows[0].roots_needed : null,
    total_mass_g: p.material && p.material.total_mass_g,
    deflection_mm: r && r.responses ? r.responses.deflection_mm : null,
    member_stress_MPa: r && r.responses ? r.responses.member_stress_MPa : null,
    computed_on: 'server',
  };
}

/* ---------- 输入：文件 → 文本（真实解析在 Node 侧完成） ---------- */
function extractText(filename, base64) {
  const ext = String(filename || 'upload').split('.').pop().toLowerCase();
  let buf;
  try { buf = Buffer.from(String(base64 || ''), 'base64'); } catch { throw new Error('文件内容编码无效'); }
  if (!buf.length) throw new Error('文件为空');
  if (buf.length > 25 * 1024 * 1024) throw new Error('文件超过 25MB 上限');
  if (ext === 'docx') { const r = extractDocxText(buf, filename); return { text: r.text, format: r.format, notes: r.notes, bytes: buf.length }; }
  if (ext === 'pdf') { const r = extractPdfText(buf, filename); return { text: r.text, format: 'pdf', notes: r.notes, bytes: buf.length, text_layer: r.text_layer, pages: r.pages }; }
  if (ext === 'doc') { const r = extractDocText(buf, filename); return { text: r.text, format: r.format, notes: r.notes, bytes: buf.length }; }
  if (['txt', 'md', 'dxf', 'csv', 'log'].includes(ext)) {
    let t = buf.toString('utf8'); if (t.charCodeAt(0) === 0xFEFF) t = t.slice(1);
    return { text: t, format: ext, notes: '', bytes: buf.length };
  }
  throw new Error('暂不支持 .' + ext + '；请上传 .pdf / .doc / .docx / .txt / .md / .dxf');
}

/* ---------- 模型对计算书的候选判断（会被强约束层逐条核对） ---------- */
const CLAIM_SYSTEM = [
  '你是计算书审读助手。只做「候选判断」，不要下最终结论。',
  '读下面这份输电塔相关计算书，列出你认为的名称项取值与六条判据是否通过。',
  '严格输出 JSON：{"items":[{"id":"deflection_mm|member_stress_MPa|node_count|bar_count|total_mass_g|tower_height_mm","value":数字},{"id":"C-1","pass":true}],"summary":"一句话"}',
  '不要输出其它文字；没有把握的项不要写。你的每一项判断随后都会被 NODE 真实计算核对，不一致时以实算为准。',
].join('\n');

async function llmClaims(text) {
  if (!modelProvider.configured()) return { ok: false, code: 'MODEL_NOT_CONFIGURED', items: [] };
  const r = await modelProvider.chat([
    { role: 'system', content: CLAIM_SYSTEM },
    { role: 'user', content: String(text || '').slice(0, 60000) },
  ], { response_format: { type: 'json_object' }, temperature: 0, timeout_ms: 40000 });
  if (!r.ok) return { ok: false, code: r.code, error: r.error, items: [] };
  try {
    const j = JSON.parse(r.content);
    return { ok: true, items: Array.isArray(j.items) ? j.items : [], summary: j.summary || '', provider: r.provider, model: r.model };
  } catch { return { ok: false, code: 'CLAIM_BAD_JSON', items: [] }; }
}

/* ---------- 能力状态 ---------- */
function capabilities() {
  const k = kernel();
  return {
    ok: true, version: VERSION, computed_on: 'server',
    architecture: '应用整体是壳子；NODE 计算作为强约束层，约束模型对上传计算书的分析',
    model: modelProvider.capabilities(),
    vision: visionProvider.capabilities(),
    kernel: {
      module: 'server/kernel/engine.js',
      compute: 'server-side',
      schema_version: k.SCHEMA_VERSION || (k.schema && k.schema().schema_version) || '1.0',
      method: '直接刚度法空间刚架 / 桁架 + 六判据逐杆验算',
      solvers: schema.SOLVERS,
      python_online: false,
      note: '所有响应量在本进程内算出；Python 内核仅离线数值对照，不参与线上结论。',
    },
    tools: ['extract_document', 'induce_paradigm', 'match_paradigm', 'read_images', 'compute', 'verify'],
    orchestration: 'DeepAgents 简单应用范式：计划 → 真实 Node 工具 → 观察 → 强约束校验 → 收敛',
    endpoints: [
      'GET  /api/agent/capabilities',
      'GET  /api/agent/paradigm',
      'POST /api/agent/analyze   {text? | filename+base64? | use_builtin?, images?}',
      'POST /api/agent/induce    {text?, sample_text?}',
    ],
    key_policy: '模型 / 图片解析密钥只从本地 .env 或进程环境注入，不写源码、不回显、不下发浏览器。',
  };
}

/* ---------- 主分析 ---------- */
async function analyze(payload) {
  payload = payload || {};
  const started = process.hrtime.bigint();
  const builtinText = kernel().builtin().text;

  /* 1) 待分析计算书文本 */
  let text = '', source = { type: 'builtin', filename: '内置赛题示例', chars: 0 };
  let fileInfo = null;
  if (typeof payload.text === 'string' && payload.text.trim()) {
    text = payload.text.trim();
    source = { type: 'text', filename: String(payload.filename || '粘贴文本'), chars: text.length };
  } else if (payload.base64) {
    fileInfo = extractText(payload.filename || 'upload', payload.base64);
    text = fileInfo.text || '';
    source = { type: 'file', filename: String(payload.filename || 'upload'), chars: text.length, format: fileInfo.format, bytes: fileInfo.bytes, notes: fileInfo.notes };
  } else if (payload.use_builtin !== false) {
    text = builtinText;
    source = { type: 'builtin', filename: '内置赛题（奇思妙想结构竞赛 · 输电塔）', chars: text.length };
  }
  if (!text.trim()) return { ok: false, error: '没有可分析的计算书文本（请提供 text / 文件 / use_builtin）' };
  if (text.length > 200000) return { ok: false, error: '计算书文本超过 20 万字上限' };

  /* 2) 图片解析能力（预留；有图才调用） */
  const images = Array.isArray(payload.images) ? payload.images : [];
  const visionResults = [];
  for (const img of images.slice(0, 8)) {
    const v = await visionProvider.analyze({ base64: img.base64, mime: img.mime || 'image/png', filename: img.filename || 'page.png', hint: img.hint || '输电塔计算书页面：版面块 / 表格 / 几何图元 / 数值槽位' });
    visionResults.push({ filename: img.filename || 'page.png', ok: v.ok !== false, mode: v.mode || null, code: v.code || null, blocks: (v.blocks || []).length, tables: (v.tables || []).length, geometry: (v.geometry || []).length, numeric_slots: (v.numeric_slots || []).length, embedding_dim: v.embedding_dim || null, error: v.error || null });
    /* 向量化解析出的文字并入文本，但仍需经下方真实抽取与强约束 */
    if (v.ok && Array.isArray(v.blocks)) {
      const add = v.blocks.map(b => b.text).filter(Boolean).join('\n');
      if (add) text += '\n' + add;
    }
  }

  /* 3) 模型候选判断（有模型才发生，随后被强约束层核对） */
  const claims = await llmClaims(text);

  /* 4) 真实计算基线（范式取值来自实算） */
  const baselineValues = computedBaseline();

  /* 5) Agent 工具链：每个工具都是真实 Node 函数，返回体统一落 workspace */
  const rawTools = {
    extract_document: {
      description: 'Node 侧解析计算书：规则抽取 / 结构文档 / 要求解读',
      run: async () => {
        const book = parseDesignBook(text, source.filename);
        const sdoc = parseStructureDoc(text, source.filename);
        let req = null;
        try { req = kernel().readRequirement(text.slice(0, 120000), source.filename); } catch { /* 保留为空 */ }
        return { ok: true, book, sdoc, req };
      },
    },
    induce_paradigm: {
      description: '以内置赛题为示例输入，AI 自行归纳通用输电塔建模赛题范式',
      run: async () => ({ ok: true, induced: await paradigm.induce(builtinText, baselineValues, { noModel: payload.no_model === true }) }),
    },
    match_paradigm: {
      description: '用稳定名称项集合自动匹配当前计算书（不要求逐项列出）',
      run: async (args, ws) => {
        const tr = ws.__toolResults || {};
        const book = tr.extract_document && tr.extract_document.book;
        const sdoc = tr.extract_document && tr.extract_document.sdoc;
        const induced = tr.induce_paradigm && tr.induce_paradigm.induced;
        return { ok: true, match: (book && induced) ? paradigm.matchText(text, book.extracted, induced.shape, (sdoc && sdoc.params) || {}) : null };
      },
    },
    read_images: {
      description: '图片解析能力（预留，非仅 OCR，近似向量化解析）',
      run: async () => ({ ok: true, vision: visionResults }),
    },
    compute: {
      description: 'NODE 强约束层：收敛阶段统一执行真实直接刚度法求解 + 生成器排料 + 六判据复算',
      run: async () => ({ ok: true, note: 'deferred_to_verifier' }),
    },
  };

  const tools = {};
  Object.keys(rawTools).forEach(name => {
    tools[name] = {
      description: rawTools[name].description,
      run: async (args, ws) => {
        const out = await rawTools[name].run(args, ws);
        if (!ws.__toolResults) ws.__toolResults = {};
        ws.__toolResults[name] = out;
        return out;
      },
    };
  });

  const agent = deepagent.createAgent({
    system: deepagent.DEFAULT_SYSTEM,
    tools,
    plan: ['extract_document', 'induce_paradigm', 'match_paradigm', 'read_images', 'compute'],
    maxSteps: 10,
    verifier: (ws) => {
      const tr = ws.__toolResults || {};
      const book = (tr.extract_document && tr.extract_document.book) || parseDesignBook(text, source.filename);
      const sdoc = (tr.extract_document && tr.extract_document.sdoc) || parseStructureDoc(text, source.filename);
      const req = tr.extract_document && tr.extract_document.req;
      const induced = (tr.induce_paradigm && tr.induce_paradigm.induced) || paradigm.deterministicInduction(builtinText, baselineValues);
      const match = (tr.match_paradigm && tr.match_paradigm.match) || paradigm.matchText(text, book.extracted, induced.shape, (sdoc && sdoc.params) || {});
      const extracted = book.extracted || {};
      const enforced = constraint.enforce({
        kernel: kernel(), planTower,
        extracted, match,
        llmClaims: claims.ok ? { items: claims.items } : null,
      });
      return { ok: enforced.ok, book, sdoc, req, induced, match, enforced };
    },
  });
  const run = await agent.run({ goal: '分析上传计算书并归纳通用输电塔建模赛题范式', context: { source: source.type, chars: source.chars } });

  const v = (run.verification || {});
  const enforced = v.enforced || constraint.enforce({ kernel: kernel(), planTower, extracted: {}, llmClaims: null });
  const book = v.book || parseDesignBook(text, source.filename);
  const sdoc = v.sdoc || parseStructureDoc(text, source.filename);
  const induced = v.induced || paradigm.deterministicInduction(builtinText, baselineValues);
  const match = v.match || paradigm.matchText(text, book.extracted, induced.shape, (sdoc && sdoc.params) || {});

  /* 6) 组装最终输出：分析结析 + 通用范式 + 强约束证据 */
  const gaps = match.slots.filter(s => s.deviation === 'missing').map(s => s.label);
  const analysis = {
    source,
    verdict: sdoc.verdict,
    structure_classification: book.structure_classification,
    one_liner: (function () {
      const b = v.req && v.req.brief;
      const lead = (b && typeof b === 'object' && b.one_liner) ? b.one_liner
        : (typeof b === 'string' && b) ? b
          : (book.structure_classification && book.structure_classification.is_tower
            ? '这是一份输电塔类结构计算书；已按稳定名称项集合自动比对。'
            : '文本已解析；结构类型判定不足以确认为输电塔。');
      return lead + ' 结构几何重建状态：' + sdoc.verdict
        + (sdoc.failure ? '（' + sdoc.failure.detail + '）' : '')
        + '；因此下方验算数值来自 NODE 冻结组的独立复算，不冒充本文件的验算结果。';
    })(),
    verdict_note: sdoc.verdict === 'no_structure'
      ? '本文件未提供可重建的节点表 / 杆件表 / 完整几何参数，NODE 不套用固定模板顶替；复算按冻结组执行并如实标注。'
      : (sdoc.note || ''),
    coverage: { matched: match.matched, total: match.slot_count, percent: match.coverage, same: match.same, changed: match.changed, missing: match.missing },
    slots: match.slots,
    requirement: v.req ? { brief: v.req.brief, constraints: v.req.constraints, relations: v.req.relations, gate: v.req.gate, boundary: v.req.boundary } : null,
    structure_doc: { verdict: sdoc.verdict, stages: sdoc.stages, failure: sdoc.failure, note: sdoc.note },
    evidence_rows: book.evidence,
    unresolved: book.unresolved,
    gaps,
    vision: visionResults,
    note: '名称项与取值由 Node 自动比对，不要求逐项列出；缺失项只标注缺失，不填 0、不猜值。',
    disclaimer: book.disclaimer,
  };

  const paradigmOut = {
    sample: induced.sample,
    sample_chars: induced.sample_chars,
    induction_mode: induced.induction_mode,
    shape: induced.shape,
    values: induced.values,
    coverage: match.policy,
    reconcile: induced.reconcile || null,
    llm_summary: induced.llm_summary || null,
    model_error: induced.model_error || null,
    note: '不同赛题名头可变，但名称集合基本稳定；每项对应尺寸 / 数量 / 重量等数值要求，取值随赛题变化。形状与取值成对保存，界面不显式标注字母缩写。',
  };

  const result = {
    ok: true,
    version: VERSION,
    computed_on: 'server',
    elapsed_ms: Math.round(Number(process.hrtime.bigint() - started) / 1e4) / 100,
    analysis,
    paradigm: paradigmOut,
    constraints: enforced,
    capabilities: {
      model: modelProvider.capabilities(),
      vision: visionProvider.capabilities(),
      model_claims: claims.ok ? { ok: true, count: claims.items.length, provider: claims.provider, model: claims.model, summary: claims.summary } : { ok: false, code: claims.code, error: claims.error },
    },
    agent: {
      orchestration: run.orchestration,
      plan: run.plan,
      trace: run.trace,
      elapsed_ms: run.elapsed_ms,
    },
    disclaimers: [
      enforced.disclaimer,
      '模型与图片解析能力当前只预留接口、不绑定具体实现；未配置时不伪造输出，全部结论仍由 NODE 真实函数链产生。',
      '应用输出不显式标注字母缩写；形状与取值成对保存，通用范式由 AI 以内置赛题为示例自行归纳并与 Node 冻结真源对齐。',
    ],
  };
  return result;
}

/** 单独以示例归纳范式（便于界面「先看通用范式」） */
async function paradigmOnly(payload) {
  payload = payload || {};
  const builtinText = kernel().builtin().text;
  const sampleText = (typeof payload.text === 'string' && payload.text.trim()) ? payload.text.trim() : builtinText;
  const induced = await paradigm.induce(sampleText, computedBaseline(), { noModel: payload.no_model === true });
  return {
    ok: true, version: VERSION, computed_on: 'server',
    sample: induced.sample, sample_chars: induced.sample_chars,
    induction_mode: induced.induction_mode,
    shape: induced.shape, values: induced.values,
    reconcile: induced.reconcile || null,
    llm_summary: induced.llm_summary || null,
    model_state: modelProvider.capabilities(),
    note: paradigmOutNote(),
  };
}
function paradigmOutNote() {
  return '名称集合稳定、名头可变；取值随赛题变化。形状与取值成对保存，界面不显式标注字母缩写，也不要求逐项列出。';
}

/** HTTP 统一处理器：返回 {code, body} 或 null */
async function handle(method, p, body) {
  body = body || {};
  const m = String(method || 'GET').toUpperCase();
  if (p === '/api/agent/capabilities' && (m === 'GET' || m === 'HEAD')) {
    try { return { code: 200, body: capabilities() }; }
    catch (e) { return { code: 500, body: { ok: false, error: e.message } }; }
  }
  if (p === '/api/agent/paradigm' && (m === 'GET' || m === 'HEAD')) {
    try { return { code: 200, body: await paradigmOnly({ no_model: body.no_model === true || body.no_model === '1' }) }; }
    catch (e) { return { code: 500, body: { ok: false, error: e.message } }; }
  }
  if (p === '/api/agent/induce' && m === 'POST') {
    try { return { code: 200, body: await paradigmOnly(body) }; }
    catch (e) { return { code: 500, body: { ok: false, error: e.message } }; }
  }
  if (p === '/api/agent/analyze' && m === 'POST') {
    try { return { code: 200, body: await analyze(body) }; }
    catch (e) { return { code: 400, body: { ok: false, error: e.message } }; }
  }
  return null;
}

module.exports = {
  VERSION, capabilities, analyze, paradigmOnly, handle,
  kernel, setKernel, computedBaseline, extractText,
  /* 供计算方在进程内注入自研模型 / 图片解析实现 */
  registerModelProvider: modelProvider.registerProvider,
  registerVisionProvider: visionProvider.registerVisionProvider,
  modelProvider, visionProvider,
  ENV,
};
