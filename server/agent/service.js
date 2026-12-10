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
 * 模型本体在 Supabase 后端（tower-read / tower-extract，密钥由云端
 * system_config 持有、前端不可见）；NODE 只做编排与强约束复算。
 * 计算方另可经 registerModelProvider 注入自研 OpenAI 兼容实现作为覆盖通道；
 * 未接任何模型时不伪造结果，工具链照常完整执行并如实标注。
 * ===================================================================== */
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const supabaseLlm = require('./supabase-llm.js');
const llmAdapter = require('./llm-adapter.js');
const repairloop = require('./repairloop.js');
const modelProvider = require('./model-provider.js');
const visionProvider = require('./vision-provider.js');
const paradigm = require('./paradigm.js');
const constraint = require('./constraint.js');
const sourceAnchor = require('./source-anchor.js');
const deepagent = require('./deepagent.js');
const { ENV } = require('./env.js');

const { parseDesignBook } = require('../parse/designBook.js');
const { parseStructureDoc } = require('../parse/structureDoc.js');
const { extractDocxText } = require('../intake/office.js');
const { extractPdfText } = require('../intake/pdf.js');
const { extractDocText } = require('../intake/doc.js');
const { planTower } = require('../design/towerGen.js');
const schema = require('../core/schema.js');
/* LLM 嵌套输出 → 前端扁平契约：复用 single-source/supabase-adapter.js 的 flattenLlmExtract（同一真源），
 * 让 /api/agent/analyze 的 document_extract 与 /api/parse/design-book 字段契约对齐。 */
const flattenLlmExtract = require(path.join(__dirname, '..', '..', 'single-source', 'supabase-adapter.js')).flattenLlmExtract;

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

/* ---------- 能力状态 ----------
 * V5 批次1（⚑10）：capabilities 升为 async，新增两字段供前端显式上屏，禁止静默降级：
 *   · llm_mode        当前 LLM 通道形态：cloud / local / local+cloud / none（none = 走规则基线）
 *   · cloud_reachable Supabase 云端连通性实测（probeHealth，5s 超时+1 次重试）
 * 注意：cloud_reachable=false 只表示云端暂不可达，本地 Node 内核功能不受影响（见 design.html 状态条文案）。 */
async function capabilities() {
  const k = kernel();
  const llmSt = llmAdapter.channelStatus();
  const llm_mode = (llmSt.local && llmSt.cloud) ? 'local+cloud'
    : llmSt.local ? 'local' : llmSt.cloud ? 'cloud' : 'none';
  let cloud_probe;
  try { cloud_probe = await supabaseLlm.probeCloud({ timeout: 5000, retryDelay: 500 }); }
  catch (e) { cloud_probe = { ok: false, error: String(e && e.message || '探测异常') }; }
  return {
    ok: true, version: VERSION, computed_on: 'server',
    architecture: '应用整体是壳子；NODE 计算作为强约束层，约束模型对上传计算书的分析',
    model_location: 'supabase-edge-functions',
    cloud_reachable: { ok: !!cloud_probe.ok, error: cloud_probe.error || null, retried: !!cloud_probe.retried },
    llm_mode: llm_mode,
    llm_mode_note: llm_mode === 'none' ? 'LLM 通道不可用，预判走规则基线（induction_mode=deterministic_baseline，前端须打标）'
      : (llm_mode === 'cloud' ? '仅云端 LLM 通道（本地未配 LLM_*）' : '双通道：本地 LLM_* 已配 + 云端 Supabase'),
    cloud_model: supabaseLlm.capabilities(),
    model: modelProvider.capabilities(),
    llm_adapter: llmAdapter.capabilities(),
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
    tools: ['cloud_read_requirement', 'cloud_extract_document', 'extract_document', 'induce_paradigm', 'match_paradigm', 'read_images', 'compute', 'verify'],
    orchestration: 'DeepAgents 简单应用范式：计划 → 真实 Node 工具（含 Supabase 后端模型）→ 观察 → 强约束校验 → 收敛',
    endpoints: [
      'GET  /api/agent/capabilities',
      'GET  /api/agent/paradigm',
      'POST /api/agent/analyze   {text? | filename+base64? | use_builtin?, images?}',
      'POST /api/agent/induce    {text?, sample_text?}',
    ],
    key_policy: '模型密钥由云端 system_config 持有（llm_api_base / llm_api_key / llm_model），前端不可见、不入库、不回显；本地 .env 仅存 Supabase 网关密钥。',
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

  /* 3) LLM 通道：统一经 llm-adapter（cloud-first 默认，local 兜底）
   *    tower-read    以内置赛题为示例输入 → AI 自行归纳名称项集合
   *    tower-extract 抽取当前计算书 → 候选主张，随后由 NODE 逐条复算 */
  const [cloudRead, cloudExtract] = await Promise.all([
    llmAdapter.readRequirement(builtinText),
    llmAdapter.extractDocument(text, source.filename),
  ]);
  const cloudInduced = cloudRead.ok ? llmAdapter.toInduced(cloudRead.data, cloudRead.model) : null;

  let claims;
  if (cloudExtract.ok) {
    claims = {
      ok: true,
      items: llmAdapter.toClaimItems(cloudExtract.data),
      summary: (cloudExtract.data && cloudExtract.data.summary) || '',
      provider: cloudExtract.provider || ('supabase/' + supabaseLlm.FN_EXTRACT),
      model: cloudExtract.model,
      source: cloudExtract.source || 'cloud',
      cloud: {
        doc_type: cloudExtract.data && cloudExtract.data.doc_type,
        evidence_count: Array.isArray(cloudExtract.data && cloudExtract.data.evidence) ? cloudExtract.data.evidence.length : 0,
        boundary: (cloudExtract.data && cloudExtract.data.boundary) || '',
      },
    };
  } else if (modelProvider.configured()) {
    /* 计算方另行注入的自研 OpenAI 兼容实现，作为覆盖 / 兜底通道 */
    claims = await llmClaims(text);
  } else {
    claims = { ok: false, code: cloudExtract.code || 'CLOUD_LLM_UNAVAILABLE', error: cloudExtract.error, items: [] };
  }

  /* R1 验证驱动闭环：模型主张被实算纠正 → 修复约束回灌云端重抽 → 再实算。
   * 参考 arXiv 2608.07978：外部验证器反馈注入闭环，LLM 不自我纠正。
   * payload.repair_loop === false 可关掉（对比实验用）。 */
  let claimRepair = null;
  if (claims && claims.ok && payload.repair_loop !== false) {
    const baseline0 = computedBaseline();
    const book0 = parseDesignBook(text, source.filename);
    const sdoc0 = parseStructureDoc(text, source.filename);
    const induced0 = paradigm.deterministicInduction(builtinText, baseline0);
    const match0 = paradigm.matchText(text, book0.extracted, induced0.shape, (sdoc0 && sdoc0.params) || {});
    claimRepair = await repairloop.run({
      text, filename: source.filename, claims,
      enforce: function (c) {
        return constraint.enforce({
          kernel: kernel(), planTower,
          extracted: book0.extracted || {}, match: match0,
          llmClaims: (c && c.ok && c.items) ? { items: c.items } : null,
        });
      },
      reExtract: cloudExtract.ok
        ? function (t, fn, i) { return llmAdapter.extractDocument(t, fn + '.repair' + i); }
        : null,
      toItems: function (d) { return supabaseLlm.toClaimItems(d); },
      maxRounds: 3,
    });
    if (claimRepair.claims !== claims) claims = claimRepair.claims;
  }

  /* 4) 真实计算基线（范式取值来自实算） */
  const baselineValues = computedBaseline();

  /* 5) Agent 工具链：每个工具都是真实 Node 函数，返回体统一落 workspace */
  const rawTools = {
    cloud_read_requirement: {
      description: '调用 Supabase 后端 LLM 解读内置赛题（模型本体在云端，密钥前端不可见）',
      run: async () => ({
        ok: cloudRead.ok,
        engine: 'supabase/' + supabaseLlm.FN_READ,
        model: cloudRead.model || null,
        cached: !!cloudRead.cached,
        induced_groups: cloudInduced ? cloudInduced.llm_groups.length : 0,
        induced_items: cloudInduced ? cloudInduced.llm_groups.reduce((n, g) => n + g.items.length, 0) : 0,
        one_liner: cloudInduced ? cloudInduced.llm_summary : '',
        error: cloudRead.error || null,
      }),
    },
    cloud_extract_document: {
      description: '调用 Supabase 后端 LLM 抽取当前计算书结构化数据（主张随后由 NODE 逐条复算）',
      run: async () => ({
        ok: cloudExtract.ok,
        engine: 'supabase/' + supabaseLlm.FN_EXTRACT,
        model: cloudExtract.model || null,
        doc_type: (cloudExtract.data && cloudExtract.data.doc_type) || null,
        claim_items: claims.items ? claims.items.length : 0,
        error: cloudExtract.error || null,
      }),
    },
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
      description: '以内置赛题为示例输入，AI 自行归纳通用输电塔建模赛题范式（云端归纳结果与 Node 冻结骨架对齐）',
      run: async () => ({ ok: true, induced: await paradigm.induce(builtinText, baselineValues, { noModel: payload.no_model === true, cloudInduced: cloudInduced }) }),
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
    plan: ['cloud_read_requirement', 'cloud_extract_document', 'extract_document', 'induce_paradigm', 'match_paradigm', 'read_images', 'compute'],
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
    cloud_analysis: {
      model_location: 'supabase-edge-functions',
      requirement_read: cloudRead.ok ? {
        ok: true, engine: 'supabase/' + supabaseLlm.FN_READ, model: cloudRead.model || null,
        cached: !!cloudRead.cached,
        one_liner: (cloudRead.data && cloudRead.data.brief && cloudRead.data.brief.one_liner) || '',
        constraint_count: (cloudRead.data && cloudRead.data.constraints && cloudRead.data.constraints.count) || null,
        verdict_count: Array.isArray(cloudRead.data && cloudRead.data.verdicts) ? cloudRead.data.verdicts.length : 0,
      } : { ok: false, code: cloudRead.code, error: cloudRead.error, degraded: cloudRead.degraded || (cloudRead.code === 'CLOUD_UNREACHABLE' || cloudRead.code === 'CLOUD_LLM_UNAVAILABLE') },
      document_extract: cloudExtract.ok ? {
        ok: true, engine: 'supabase/' + supabaseLlm.FN_EXTRACT, model: cloudExtract.model || null,
        doc_type: cloudExtract.data && cloudExtract.data.doc_type,
        summary: (cloudExtract.data && cloudExtract.data.summary) || '',
        evidence_count: Array.isArray(cloudExtract.data && cloudExtract.data.evidence) ? cloudExtract.data.evidence.length : 0,
        boundary: (cloudExtract.data && cloudExtract.data.boundary) || '',
        claim_items: claims.items ? claims.items.length : 0,
        repair_round: claims.repair_round || 0,
        /* 与 /api/parse/design-book 对齐：LLM 嵌套输出（material./design_init.）展平为前端扁平契约 + 透传逐杆几何（geometry，避免与上方 LLM model 名冲突），
         * 前端智能分析卡可直接读 extracted.E_GPa / extracted.tower_height_mm / geometry.nodes */
        extracted: flattenLlmExtract(cloudExtract.data || {}),
        geometry: (cloudExtract.data && cloudExtract.data.model && (cloudExtract.data.model.nodes || cloudExtract.data.model.bars)) ? cloudExtract.data.model : null,
      } : { ok: false, code: cloudExtract.code, error: cloudExtract.error, degraded: cloudExtract.degraded || (cloudExtract.code === 'CLOUD_UNREACHABLE' || cloudExtract.code === 'CLOUD_LLM_UNAVAILABLE') },
      repair_loop: claimRepair ? {
        mode: claimRepair.mode,
        converged: claimRepair.converged,
        final_round: claimRepair.final_round,
        rounds: claimRepair.rounds,
        authority: claimRepair.authority,
      } : null,
    },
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

  /* 源锚定验证（source-anchor，纯代码·非 LLM 自评）：只吃 tower-extract 自己的 evidence[]
   * （自带 field + 原文片段 raw + 行号 line），不经过 claims.items 的 id 关联——
   * LLM 自由命名的 field 与固定蛇形 id 强行 join 必然落空，会伪装成"全 orphan"（校验器空转）。
   * 分工：claims.items（固定 id + value）交给 L4 内核复算；evidence[] 交给锚点校验，各用各的数据源。
   * 规则：对不上=rejected、找不到=not_found、无片段=orphan（禁裸填）。 */
  const rawEvidence = (cloudExtract.data && Array.isArray(cloudExtract.data.evidence)) ? cloudExtract.data.evidence : [];
  const anchorClaims = rawEvidence.map((e) => ({
    id: e && e.field != null ? String(e.field) : 'unknown',
    value: e && e.value != null ? e.value : null,
    evidence: e && e.raw != null ? e.raw : '',
    page: e && e.line != null ? e.line : null,
  }));
  /* text_match 取值也接锚点校验：片段由 Node 正则命中（逐字来自原文），id 带 text_match. 前缀标明来源；
   * 这些取值本来只作比对线索、不进结论，锚点记录用于审计"线索读自原文哪里"。 */
  const textMatchClaims = ((match && match.slots) || [])
    .filter((s) => s.value_source === 'text_match' && s.evidence_text)
    .map((s) => ({ id: 'text_match.' + s.id, value: s.input_value, evidence: s.evidence_text, page: null }));
  const anchorVerification = sourceAnchor.verify({ text }, anchorClaims.concat(textMatchClaims), { window: 40 });

  /* L4 源锚定门（强约束层落地）：非 anchored 的主张（orphan/rejected/not_found）一律标
   * not_trusted，不进结论；数值最终以 Node 内核复算为准，锚点证据只作佐证。
   * 挂到 constraints（enforced）上，与 6 判据/契约门同层呈现。 */
  const anchorNotTrusted = (anchorVerification.claims || []).filter((c) => c.status !== 'anchored');
  enforced.anchor_gate = {
    module: 'source-anchor · ' + sourceAnchor.VERSION,
    summary: anchorVerification.summary,
    not_trusted: anchorNotTrusted,
    policy: 'orphan/rejected/not_found 的主张一律不进结论；其取值以 Node 内核复算为准，只有 anchored 主张可作原文佐证。',
  };
  enforced.gates.push({
    id: 'anchor:source_gate',
    verdict: anchorNotTrusted.length ? 'gated' : 'pass',
    statement: anchorNotTrusted.length
      ? anchorNotTrusted.length + ' 条主张未通过源锚定（' + anchorNotTrusted.map((c) => c.id + ':' + c.status).join('，') + '），已标 not_trusted 并剔除出结论'
      : anchorVerification.summary.total
        ? '全部 ' + anchorVerification.summary.anchored + ' 条主张均有可验证源锚点（值落于原文片段窗口内）'
        : '本次无 evidence 主张可校验',
    detail: anchorNotTrusted,
    computed_on: 'server',
    authority: 'server/agent/source-anchor.js · 源锚定层门',
  });
  if (analysis.cloud_analysis && analysis.cloud_analysis.document_extract && analysis.cloud_analysis.document_extract.ok) {
    analysis.cloud_analysis.document_extract.untrusted_fields = anchorNotTrusted.map((c) => c.id);
  }

  const result = {
    ok: true,
    version: VERSION,
    computed_on: 'server',
    elapsed_ms: Math.round(Number(process.hrtime.bigint() - started) / 1e4) / 100,
    analysis,
    paradigm: paradigmOut,
    constraints: enforced,
    anchor_verification: anchorVerification,
    capabilities: {
      model_location: 'supabase-edge-functions',
      cloud_model: supabaseLlm.capabilities(),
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
      '模型本体在 Supabase 后端（tower-read / tower-extract），密钥由云端 system_config 持有、前端不可见；NODE 只做编排与强约束复算，不把模型结论当作最终结论。',
      '当前未配置云端专用多模态模型：图片由 NODE 侧结构化 / 向量化通道解析版面块、表格、几何图元与数值槽位，文字并入计算书文本后再送云端；OCR 仅最低档兜底。',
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
  const noModel = payload.no_model === true || payload.no_model === '1';
  let cloudInduced = null;
  if (!noModel) {
    const r = await supabaseLlm.readRequirement(sampleText);
    if (r.ok) cloudInduced = supabaseLlm.toInduced(r.data, r.model);
  }
  const induced = await paradigm.induce(sampleText, computedBaseline(), { noModel: noModel, cloudInduced: cloudInduced });
  return {
    ok: true, version: VERSION, computed_on: 'server',
    sample: induced.sample, sample_chars: induced.sample_chars,
    induction_mode: induced.induction_mode,
    shape: induced.shape, values: induced.values,
    reconcile: induced.reconcile || null,
    llm_summary: induced.llm_summary || null,
    model_state: modelProvider.capabilities(),
    cloud_model: supabaseLlm.capabilities(),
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
    try { return { code: 200, body: await capabilities() }; }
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
  /* 服务端 LLM 代理：前端 harness 走这里调 LLM，密钥只在服务端（LLM_API_KEY / 注入 provider），
   * 前端即使传 api_key 也一律忽略——消除「浏览器直连 LLM 持密钥」的暴露面（⚑ 安全）。 */
  if (p === '/api/agent/llm' && m === 'POST') {
    try {
      const msgs = Array.isArray(body.messages) ? body.messages : [];
      const opts = {
        tools: body.tools, tool_choice: body.tool_choice, response_format: body.response_format,
        temperature: body.temperature, max_tokens: body.max_tokens,
        timeout_ms: body.timeout_ms, retries: body.retries,
      };
      const r = await modelProvider.chat(msgs, opts);
      return { code: 200, body: r };
    } catch (e) { return { code: 500, body: { ok: false, code: 'LLM_PROXY_ERROR', error: e.message } }; }
  }
  return null;
}

module.exports = {
  VERSION, capabilities, analyze, paradigmOnly, handle,
  kernel, setKernel, computedBaseline, extractText,
  /* 供计算方在进程内注入自研模型 / 图片解析实现 */
  registerModelProvider: modelProvider.registerProvider,
  registerVisionProvider: visionProvider.registerVisionProvider,
  modelProvider, visionProvider, supabaseLlm,
  ENV,
};
