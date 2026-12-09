/* =====================================================================
 * server/agent/supabase-llm.js — 模型能力真身：Supabase 后端 Edge Functions
 * ---------------------------------------------------------------------
 * 事实（2026-11-29 实测）：
 *   · 模型不在本地，而在 personal-workbench 的两个 Edge Function：
 *       tower-read    「大模型驱动，非关键词正则」赛题要求解读 Agent
 *       tower-extract 「用 Supabase 里现成的 LLM」计算书结构化识别 Agent
 *   · key / base / model 由云端 system_config 持有
 *     （llm_api_base / llm_api_key / llm_model），前端不可见、不入库、不回显。
 *   · POST tower-read 实测 ok=true, source=llm, gate.verdict=accepted, 15 条约束；
 *     POST tower-extract 实测 ok=true, source=llm, model=agnes-3.0-flash。
 *   · system_config 未配置 llm_vision_model → 当前模型并非多模态，
 *     图片由 NODE 侧结构化 / 向量化通道解析，文字并入文本后再送云端，不送图。
 *
 * 职责边界：本模块只负责「把云端模型请进 NODE 编排层」，
 *   不写死任何模型实现、不持有任何模型密钥、不做任何最终结论；
 *   云端产出一律转成「候选主张 / 候选名称项」，交给
 *   paradigm.reconcile() 与 constraint.verifyClaims() 由 NODE 实算裁定。
 * ===================================================================== */
'use strict';
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '../..');
/* 与 /api/supabase/* 共用同一份 adapter 与进程内密钥注入，杜绝第二套调用链 */
const bridge = require(path.join(ROOT, 'server', 'supabase-bridge.js'));
const A = bridge.adapter;

const FN_READ = 'tower-read';
const FN_EXTRACT = 'tower-extract';
/* V6-C：云端四镜像函数（2026-12-02 已部署）——Node 侧 induce/match/verify/read_images 的云端对照通道，
 * 断云时调用方回落 Node 规则基线并打标（任务必达，不静默降级）。 */
const FN_INDUCE = 'tower-induce';
const FN_MATCH = 'tower-match';
const FN_VERIFY = 'tower-verify';
const FN_READ_IMAGES = 'tower-read-images';
const TIMEOUT_MS = 90000;      /* 云端模型超时 75s，留 15s 余量 */
const CACHE_MAX = 40;

const cache = new Map();

function opts(timeout) { return { auth: 'publishable', timeout: timeout || TIMEOUT_MS }; }
function sha(s) { return crypto.createHash('sha1').update(String(s || '')).digest('hex').slice(0, 20); }
function cachePut(k, v) {
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
  cache.set(k, v);
}
function isOk(d) { return !!(d && d.ok !== false); }
/* 线上 tower-read 同时把解读结果铺顶层和放进 data；tower-extract 只放 data。
 * 统一取 data（存在且为对象时），两种部署形态都能吃下。 */
function unwrap(d) {
  if (!d || typeof d !== 'object') return {};
  return (d.data && typeof d.data === 'object' && !Array.isArray(d.data)) ? d.data : d;
}

/* ---------- 能力探测（只回显状态，不回显任何密钥） ---------- */
async function health() {
  const out = { ok: false, location: 'supabase-edge-functions', project: A.config.ref, functions: {} };
  for (const fn of [FN_READ, FN_EXTRACT, FN_INDUCE, FN_MATCH, FN_VERIFY, FN_READ_IMAGES]) {
    try {
      const d = await A.sbGet(fn, opts(15000));
      out.functions[fn] = { ok: isOk(d), service: d && d.service, engine: d && d.engine, mode: d && d.mode };
    } catch (e) {
      out.functions[fn] = { ok: false, error: e.message };
    }
  }
  out.ok = Object.keys(out.functions).every(k => out.functions[k].ok);
  return out;
}

function capabilities() {
  return {
    ok: true,
    location: 'supabase-edge-functions',
    project: A.config.ref,
    binding: 'supabase-edge-agent',
    configured: true,
    functions: [
      { name: FN_READ, role: '赛题要求解读（LLM 驱动，非关键词正则）', output: 'gate / brief / constraints.dims 六维 / verdicts / boundary' },
      { name: FN_EXTRACT, role: '计算书结构化识别（LLM）', output: 'doc_type / design_basis / material / model / reported_results / evidence' },
      { name: FN_INDUCE, role: '通用范式归纳（Node induce_paradigm 的云端镜像）', output: 'shape 分组 + slots + llm_summary（断云回落 Node 基线）' },
      { name: FN_MATCH, role: '名称项匹配（Node match_paradigm 的云端镜像）', output: 'slots 逐条取值 + evidence（断云回落 matchText）' },
      { name: FN_VERIFY, role: '结构体检 + 主张核验（不依赖 LLM 的拓扑体检 + LLM 主张复核）', output: 'topology + claims（confirmed/corrected/undecidable）' },
      { name: FN_READ_IMAGES, role: '图片结构化（vision LLM，无 vision 模型明确回 VISION_NOT_CONFIGURED）', output: 'tables / geometry / numeric_slots / ocr_text / vision_confidence' },
    ],
    key_source: '云端 system_config：llm_api_base / llm_api_key / llm_model；密钥不下发前端、不入库、不回显',
    frontend_visible_key: false,
    vision: {
      cloud_multimodal_model: '未配置（system_config 无 llm_vision_model，2026-11-29 实测）',
      strategy: 'NODE 侧结构化 / 向量化解析：版面块 → 表格结构 → 几何图元 → 数值槽位 + embedding；文字并入计算书文本后再送云端；OCR 仅最低档兜底',
    },
    note: '模型本体在 Supabase 后端；NODE 只做编排与强约束复算。计算方亦可经 registerModelProvider 注入自研 OpenAI 兼容实现作为覆盖通道。',
  };
}

/* 云端 LLM 偶发抖动（并发 / 输出非 JSON / 网关瞬断）→ 重试一次；
 * 两次都失败才如实上报，绝不伪造模型输出。
 * V5 批次1（⚑10）：失败结果带 degraded:true，供 /api/agent/capabilities 与前端显式上屏，禁止静默降级。 */
async function postWithRetry(fn, body, label) {
  let last = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const d = await A.sbPost(fn, body, opts(TIMEOUT_MS));
      if (!isOk(d)) last = { ok: false, code: 'CLOUD_LLM_ERROR', error: (d && d.error) || (label + '失败'), degraded: true };
      else return { ok: true, raw: d, attempts: attempt + 1 };
    } catch (e) {
      last = { ok: false, code: 'CLOUD_UNREACHABLE', error: e.message, degraded: true };
    }
    if (attempt === 0) await new Promise(r => setTimeout(r, 700));
  }
  return last;
}

/* V5 批次1（⚑10）：连通性探测（/api/agent/capabilities 的 cloud_reachable 字段用）。
 * 复用 adapter.probeHealth（tower-solve/health，带超时+重试），只回 ok/error，不回显任何密钥。 */
async function probeCloud(opts) {
  try {
    const r = await A.probeHealth(opts || {});
    return { ok: !!r.ok, error: r.error || null, retried: !!r.retried };
  } catch (e) {
    return { ok: false, error: String(e && e.message || '探测异常'), retried: false };
  }
}

/* ---------- ① 赛题解读（内置赛题作为示例输入，供 AI 自行归纳范式） ---------- */
async function readRequirement(text, useCache) {
  const t = String(text || '').slice(0, 120000);
  if (!t.trim()) return { ok: false, code: 'EMPTY_TEXT', error: '赛题文本为空' };
  const key = 'read:' + sha(t);
  if (useCache !== false && cache.has(key)) return Object.assign({}, cache.get(key), { cached: true });
  const r = await postWithRetry(FN_READ, { text: t }, '云端解读');
  if (!r.ok) return r;
  const out = { ok: true, source: 'llm', engine: FN_READ, model: r.raw.model || null, attempts: r.attempts, data: unwrap(r.raw) };
  cachePut(key, out);
  return out;
}

/* ---------- ② 计算书结构化抽取（当前上传赛题，产出候选主张） ---------- */
async function extractDocument(text, filename) {
  const t = String(text || '').slice(0, 120000);
  if (!t.trim()) return { ok: false, code: 'EMPTY_TEXT', error: '计算书文本为空' };
  const r = await postWithRetry(FN_EXTRACT, { text: t, filename: String(filename || 'calc.txt') }, '云端抽取');
  if (!r.ok) return r;
  return {
    ok: true, source: 'llm', engine: FN_EXTRACT, model: r.raw.model || null,
    usage: r.raw.usage || null, attempts: r.attempts, data: unwrap(r.raw),
  };
}

/* ---------- ③ 云端产出 → NODE 强约束层可核对的「候选主张」 ---------- */
function toClaimItems(data) {
  const items = [];
  const add = (id, v) => {
    if (v == null || v === '' || !Number.isFinite(Number(v))) return;
    items.push({ id: id, value: Number(v) });
  };
  const d = data || {};
  const rr = d.reported_results || {};
  const basis = d.design_basis || d.design_init || {};
  const model = d.model || {};
  add('deflection_mm', rr.max_disp_mm);
  add('tower_height_mm', basis.tower_height_mm);
  add('screw_count', basis.screw_count);
  if (Array.isArray(model.nodes) && model.nodes.length) add('node_count', model.nodes.length);
  if (Array.isArray(model.bars) && model.bars.length) add('bar_count', model.bars.length);
  return items;
}

/* ---------- ④ 云端解读 → AI 自行归纳的「名称项集合」 ---------- */
const DIM_LABEL = {
  geometry: '几何包络', material: '材料截面', load: '荷载工况',
  connector: '连接锚固', process: '制作工艺', other: '其它约束',
};
function dimensionOf(unit, group) {
  const u = String(unit || '').toLowerCase();
  if (/mm|cm|\bm\b|米|毫米/.test(u)) return '尺寸';
  if (/kg|\bg\b|kn|\bn\b|克|千克|牛/.test(u)) return '重量';
  if (/颗|个|根|条|层|次|件|道/.test(u)) return '数量';
  if (/mpa|gpa|帕/.test(u)) return '材料参数';
  if (/\bs\b|秒|min|分钟/.test(u)) return '时间';
  if (group === 'load') return '重量';
  return '尺寸';
}
function toInducedGroups(data) {
  const dims = (data && data.constraints && data.constraints.dims) || {};
  const groups = [];
  Object.keys(dims).forEach(function (k) {
    const raw = dims[k];
    const arr = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.items) ? raw.items : []);
    if (!arr.length) return;
    groups.push({
      id: k, label: DIM_LABEL[k] || k, note: '',
      items: arr.map(function (it, i) {
        const label = String((it && (it.key || it.name)) || (k + '-' + i));
        return {
          id: label, label: label, aliases: [label],
          dimension: dimensionOf(it && it.unit, k),
          unit: String((it && it.unit) || ''),
          role: '可变取值',
          observed: it && it.value,
        };
      }),
    });
  });
  return groups;
}
function toInduced(data, model) {
  const groups = toInducedGroups(data);
  if (!groups.length) return null;
  const d = data || {};
  return {
    ok: true,
    induction_mode: 'llm_induced_verified',
    llm_groups: groups,
    llm_summary: (d.brief && d.brief.one_liner) || (d.gate && d.gate.note) || '',
    provider: 'supabase/' + FN_READ,
    model: model || 'from system_config',
  };
}

/* ---------- ⑤ 云端范式归纳（tower-induce：Node induce_paradigm 的云端镜像） ---------- */
async function induceParadigm(sampleText, baseline) {
  const t = String(sampleText || '').slice(0, 60000);
  const b = baseline ? String(typeof baseline === 'string' ? baseline : JSON.stringify(baseline)).slice(0, 4000) : '';
  if (!t && !b) return { ok: false, code: 'EMPTY_INPUT', error: '示例赛题与基线摘要均为空', degraded: false };
  const r = await postWithRetry(FN_INDUCE, { text: t, baseline: b || undefined }, '云端归纳');
  if (!r.ok) return Object.assign(r, { degraded: true });
  return { ok: true, source: 'llm', engine: FN_INDUCE, model: r.raw.model || null, attempts: r.attempts, data: unwrap(r.raw) };
}

/* ---------- ⑥ 云端名称项匹配（tower-match：Node match_paradigm 的云端镜像） ---------- */
async function matchParadigm(text, shape, baseline) {
  const t = String(text || '').slice(0, 90000);
  if (!t.trim() || !Array.isArray(shape) || !shape.length) return { ok: false, code: 'EMPTY_INPUT', error: 'text 或 shape 缺失', degraded: false };
  const r = await postWithRetry(FN_MATCH, { text: t, shape: shape, baseline: baseline || undefined }, '云端匹配');
  if (!r.ok) return Object.assign(r, { degraded: true });
  return { ok: true, source: 'llm', engine: FN_MATCH, model: r.raw.model || null, attempts: r.attempts, data: unwrap(r.raw) };
}

/* ---------- ⑦ 云端结构体检+主张核验（tower-verify：结构体检不依赖 LLM，永远可用） ---------- */
async function verifyStructure(structure, llmClaims) {
  const s = structure && typeof structure === 'object' ? structure : {};
  if (!Array.isArray(s.nodes) || !Array.isArray(s.bars)) return { ok: false, code: 'EMPTY_INPUT', error: 'structure.nodes/bars 缺失' };
  const r = await postWithRetry(FN_VERIFY, { structure: s, llm_claims: llmClaims || undefined }, '云端核验');
  if (!r.ok) return Object.assign(r, { degraded: true });
  return { ok: true, source: 'deno+llm', engine: FN_VERIFY, model: r.raw.model || null, attempts: r.attempts, data: unwrap(r.raw) };
}

/* ---------- ⑧ 云端图片结构化（tower-read-images：无 vision 模型时云端明确回 VISION_NOT_CONFIGURED） ---------- */
async function readImages(images, text) {
  const arr = Array.isArray(images) ? images : [];
  if (!arr.length) return { ok: false, code: 'EMPTY_INPUT', error: 'images 为空' };
  const r = await postWithRetry(FN_READ_IMAGES, { images: arr.slice(0, 6), text: String(text || '').trim() || undefined }, '云端读图');
  if (!r.ok) return Object.assign(r, { degraded: true });
  return { ok: true, source: 'llm-vision', engine: FN_READ_IMAGES, model: r.raw.model || null, attempts: r.attempts, data: unwrap(r.raw) };
}

/* 清空模块级缓存（e2e 断云场景 / 测试用；正常业务不感知） */
function clearCache() { cache.clear(); }

module.exports = {
  FN_READ, FN_EXTRACT, FN_INDUCE, FN_MATCH, FN_VERIFY, FN_READ_IMAGES,
  health, capabilities,
  readRequirement, extractDocument,
  induceParadigm, matchParadigm, verifyStructure, readImages,
  toClaimItems, toInducedGroups, toInduced,
  probeCloud, clearCache,
};
