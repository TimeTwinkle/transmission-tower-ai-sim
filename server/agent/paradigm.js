/* =====================================================================
 * server/agent/paradigm.js — 通用输电塔建模赛题的「考虑范式」归纳
 * ---------------------------------------------------------------------
 * 用户裁定（本项目已形成的范式理解，必须保留）：
 *   · 不同赛题名头可变，但「基本固定的名称项集合」稳定；
 *     每个名称项对应尺寸 / 数量 / 重量等数值要求，取值随赛题变化。
 *   · 以「内置赛题」为示例输入，让 AI 自行归纳这个通用范式；
 *     不要求用户逐项列出，界面与应用输出中不显式写出某个字母缩写。
 *   · 因此本模块把「形状」与「取值与变化」分离保存：
 *       shape  = 稳定的名称项集合（分组 + 每项语义 / 量纲 / 单位 / 角色）
 *       values = 该赛题下各名称项的具体取值、变化与证据
 *     两者始终成对出现，但对外字段名只用 shape / values / slots。
 *
 * 强约束：AI 归纳出的形状必须与 Node 侧从冻结真源自动构建的稳定骨架
 *   对齐（reconcile）：能映射的保留、缺失的自动补回、新增的只作候选附注。
 *   绝不因为模型一句话就改动名称集合骨架。
 * ===================================================================== */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const schema = require('../core/schema.js');
const { parseDesignBook } = require('../parse/designBook.js');
const modelProvider = require('./model-provider.js');

const VERSION = '2026-11-29.1';
const FROZEN_FILE = path.join(__dirname, '..', 'data', 'reference', 'criteria.json');

function readFrozen() {
  try { return JSON.parse(fs.readFileSync(FROZEN_FILE, 'utf8')); } catch { return {}; }
}

/* ---------------- 稳定名称项集合（骨架） ----------------
 * 每项：id / label / aliases / dimension / unit / role / observed / source
 * dimension: 尺寸 | 数量 | 重量 | 时间 | 比值 | 枚举 | 材料参数 | 计算结果
 * role:      固定包络 | 可变取值 | 约束上限 | 固定集合 | 参考值 | 建模假定 | 验算判据 | 计算结果
 */
function shapeSkeleton(frozen, computed) {
  const fe = schema.FIXED_ENVELOPE;
  const mr = schema.MATERIAL_REFERENCE;
  const lc = schema.LOAD_CASES;
  const df = (frozen && frozen.design_factors) || {};
  const c = computed || {};
  const S = (id, label, aliases, dimension, unit, role, observed, source) => ({ id, label, aliases, dimension, unit, role, observed, source });

  return [
    {
      id: 'geometry', label: '整体包络与定位尺寸',
      note: '赛题名头可变，但塔体几何的名称项几乎不变；数值随赛题改。',
      slots: [
        S('tower_height_mm', '塔身总高', ['塔高', '塔身高度', '总高', '结构高度', '全高'], '尺寸', 'mm', '固定包络', fe.tower_height_mm, 'FIXED_ENVELOPE'),
        S('base_width_mm', '底座尺寸', ['底座', '底宽', '根部开', '柱脚水平对边距离', '塔脚'], '尺寸', 'mm', '固定包络', fe.base_mm, 'FIXED_ENVELOPE'),
        S('top_width_mm', '顶部尺寸', ['顶宽', '塔顶宽', '顶部尺寸', '塔顶对边'], '尺寸', 'mm', '固定包络', fe.top_mm, 'FIXED_ENVELOPE'),
        S('arm_total_mm', '横担包络总长', ['横担总长', '横担长度', '横担包络', '横担全长'], '尺寸', 'mm', '固定包络', fe.arm_total_mm, 'FIXED_ENVELOPE'),
        S('arm_bottom_mm', '横担底高', ['横担底高', '横担下缘', '下缘距塔脚'], '尺寸', 'mm', '固定包络', fe.arm_bottom_mm, 'FIXED_ENVELOPE'),
        S('arm_high_mm', '横担顶高', ['横担高', '横担顶高', '上缘高度'], '尺寸', 'mm', '固定包络', fe.arm_high_mm, 'FIXED_ENVELOPE'),
        S('base_plate_mm', '底板尺寸', ['底板', '底座底板', '底盘尺寸'], '尺寸', 'mm', '固定包络', fe.base_plate_mm, 'FIXED_ENVELOPE'),
        S('hang_distance_mm', '挂点中心距', ['挂钩距离', '挂点间距', '挂点中心距', '两挂点'], '尺寸', 'mm', '固定包络', fe.hang_distance_mm, 'FIXED_ENVELOPE'),
        S('hang_tol_mm', '挂点容差', ['挂点容差', '挂钩容差', '允许偏差', '±'], '尺寸', 'mm', '固定包络', fe.hang_tol_mm, 'FIXED_ENVELOPE'),
        S('taper_ratio', '收分比', ['收分', '锥度', '收分比', 'taper'], '比值', '—', '可变取值', 0.15, '冻结设计变量'),
        S('layers', '分层数', ['分层', '层数', '节间数', '层'], '数量', '层', '可变取值', c.levels != null ? c.levels : 9, '生成器实算 / 冻结组'),
        S('arm_overhang_mm', '单侧悬挑', ['悬挑', '单侧悬挑', '横担悬挑'], '尺寸', 'mm', '可变取值', 250, '冻结设计变量'),
      ],
    },
    {
      id: 'material', label: '发放材料与杆件截面',
      note: '材料规格名称集合固定，规格数值与分配方案可变。',
      slots: [
        S('stock_specs', '发放材料规格', ['竹杆', '竹皮', '930', '材料规格', '发放材料'], '尺寸', 'mm / 张', '固定集合', Object.keys(schema.SECTIONS).filter(k => !/^box|^tube/.test(k)), 'SECTIONS 库'),
        S('stock_limit', '每类数量上限', ['数量上限', '每类', '根', '张', '材料用量'], '数量', '根 / 张', '约束上限', '10 根 / 1 张', '赛题材料表'),
        S('E_GPa', '弹性模量', ['弹性模量', 'E=', 'E =', '杨氏模量'], '材料参数', 'GPa', '参考值', mr.E_GPa, 'MATERIAL_REFERENCE'),
        S('tensile_MPa', '顺纹抗拉', ['抗拉', '顺纹抗拉', '抗拉强度'], '材料参数', 'MPa', '参考值', mr.tensile_MPa, 'MATERIAL_REFERENCE'),
        S('compressive_MPa', '顺纹抗压', ['抗压', '顺纹抗压', '抗压强度'], '材料参数', 'MPa', '参考值', mr.compressive_MPa, 'MATERIAL_REFERENCE'),
        S('density_g_cm3', '密度', ['密度', 'ρ', 'g/cm'], '材料参数', 'g/cm³', '参考值', mr.density_g_cm3, 'MATERIAL_REFERENCE'),
        S('section_id', '杆件截面规格', ['截面', '2x2', '3x3', '6x1', '截面规格'], '枚举', '—', '可变取值', '2x2 / 3x3 / 6x1 / 竹皮', 'SECTIONS 库'),
        S('section_map', '逐杆截面分配', ['截面分配', '混合截面', '逐杆', '柱 / 斜撑 / 环 / 横担'], '枚举', '—', '可变取值', '按控制杆分配', '生成器方案'),
      ],
    },
    {
      id: 'load', label: '荷载工况',
      note: '分级名头可变（一级/二级/三级 或 L1/L2/L3），名称集合稳定。',
      slots: [
        S('load_levels', '荷载分级数', ['一级', '二级', '三级', 'L1', 'L2', 'L3', '工况'], '数量', '档', '固定集合', Object.keys(lc).length, 'LOAD_CASES'),
        S('load_left_kg', '左挂点质量', ['左挂', '左侧', 'kg_left', '左'], '重量', 'kg', '可变取值', Object.keys(lc).map(k => lc[k].kg_left), 'LOAD_CASES'),
        S('load_right_kg', '右挂点质量', ['右挂', '右侧', 'kg_right', '右'], '重量', 'kg', '可变取值', Object.keys(lc).map(k => lc[k].kg_right), 'LOAD_CASES'),
        S('hold_s', '持载时间', ['持载', '保持', 's', '秒', '静置'], '时间', 's', '固定包络', 10, 'LOAD_CASES'),
        S('grip_load_limit_kg', '夹持荷载上限', ['夹持', '夹持荷载', '挂重上限'], '重量', 'kg', '约束上限', 2, '冻结 envelope'),
      ],
    },
    {
      id: 'connection', label: '连接与锚固',
      note: '螺钉 / 胶接等数量与重量项，是最容易被不同赛题改写数值的一类。',
      slots: [
        S('screw_d_mm', '螺钉直径', ['螺钉直径', '自攻螺钉', '螺丝直径', '4mm'], '尺寸', 'mm', '固定包络', fe.screw_d_mm, 'FIXED_ENVELOPE'),
        S('screw_max', '螺钉数上限', ['螺钉', '颗', '螺丝', '≤8'], '数量', '颗', '约束上限', fe.screw_max, 'FIXED_ENVELOPE'),
        S('screw_mass_g', '单颗计重', ['每颗计', '螺钉计重', '1g'], '重量', 'g', '固定包络', 1, '赛题原文'),
        S('glue_bottles', '胶接材料用量', ['502', '胶', '瓶'], '数量', '瓶', '约束上限', 4, '赛题材料表'),
        S('glue_shear_MPa', '胶接抗剪', ['抗剪', '胶接抗剪', '胶层'], '材料参数', 'MPa', '建模假定', schema.ASSUMPTIONS.glue_shear_MPa, 'ASSUMPTIONS'),
      ],
    },
    {
      id: 'criteria', label: '验算判据',
      note: '六类失效机制的名称集合稳定；阈值与公式随赛题和冻结组变化。',
      slots: schema.CRITERIA_DEFS.map(d => S(d.id, d.name, [d.name, d.id], '比值', '—', '验算判据', d.threshold_source, 'CRITERIA_DEFS')).concat([
        S('deflection_ratio_den', '挠度限值分母', ['1/250', 'H/250', '挠度限值'], '比值', '—', '验算判据', df.deflection_ratio_den || 250, '冻结 design_factors'),
        S('gamma_m', '材料分项系数', ['分项系数', 'gamma_m', '折减'], '比值', '—', '验算判据', df.gamma_m || 1.5, '冻结 design_factors'),
        S('fs_overturn', '抗倾覆安全系数', ['安全系数', 'FS', '抗倾覆'], '比值', '—', '验算判据', df.fs_overturn_req || 1.5, '冻结 design_factors'),
      ]),
    },
    {
      id: 'results', label: '结果与用量',
      note: '这些名称项不由赛题给定，而由 Node 内核真实计算产生；是强约束层的校验对象。',
      slots: [
        S('node_count', '节点数', ['节点数', '节点', 'n_nodes'], '数量', '个', '计算结果', c.nodes != null ? c.nodes : null, 'planTower / solve'),
        S('bar_count', '杆件数', ['杆件数', '杆件', 'n_bars'], '数量', '根', '计算结果', c.bars != null ? c.bars : null, 'planTower / solve'),
        S('total_length_mm', '杆件总长', ['总长', '排料总长'], '尺寸', 'mm', '计算结果', c.total_length_mm != null ? c.total_length_mm : null, 'planTower.material'),
        S('roots_needed', '排料根数', ['排料', '根数', 'roots'], '数量', '根', '计算结果', c.roots_needed != null ? c.roots_needed : null, 'planTower.material'),
        S('total_mass_g', '结构总质量', ['总质量', '质量', 'mass'], '重量', 'g', '计算结果', c.total_mass_g != null ? c.total_mass_g : null, 'planTower.material'),
        S('deflection_mm', '挂点挠度', ['挠度', '位移', 'deflection'], '尺寸', 'mm', '计算结果', c.deflection_mm != null ? c.deflection_mm : null, 'kernel.solve responses'),
        S('member_stress_MPa', '最大杆件应力', ['应力', 'member_stress'], '材料参数', 'MPa', '计算结果', c.member_stress_MPa != null ? c.member_stress_MPa : null, 'kernel.solve responses'),
      ],
    },
  ];
}

/* ---------------- 从内置赛题示例自动构建确定性基线 ---------------- */
function deterministicInduction(sampleText, computed) {
  const frozen = readFrozen();
  const shape = shapeSkeleton(frozen, computed);
  const parsed = sampleText ? parseDesignBook(sampleText, '内置赛题示例') : null;
  const extracted = parsed ? parsed.extracted : {};
  const values = {};
  shape.forEach(g => g.slots.forEach(s => {
    values[s.id] = {
      label: s.label, dimension: s.dimension, unit: s.unit, role: s.role,
      observed: s.observed, source: s.source,
      evidence: (parsed && parsed.evidence && parsed.evidence[s.id]) || null,
    };
  }));
  /* 抽取层能直接对应的，补上「示例输入的实读值」 */
  const direct = {
    tower_height_mm: extracted.tower_height_mm, E_GPa: extracted.E_GPa,
    tensile_MPa: extracted.tensile_MPa, compressive_MPa: extracted.compressive_MPa,
    density_g_cm3: extracted.density_g_cm3, section_id: extracted.section_id,
    screw_max: extracted.screw_count, hang_distance_mm: extracted.hang_distance_mm,
  };
  Object.keys(direct).forEach(k => { if (direct[k] != null && values[k]) values[k].read_from_sample = direct[k]; });
  if (extracted.loads_detected) values.load_levels.read_from_sample = extracted.loads_detected;
  return {
    induction_mode: 'deterministic_baseline',
    shape, values,
    sample: '内置赛题（奇思妙想结构竞赛 · 输电塔）',
    sample_chars: sampleText ? sampleText.length : 0,
    note: '形状与取值均由 Node 冻结真源自动构建，非模型生成；模型接入后改走归纳并仍与本骨架对齐。',
  };
}

/* ---------------- AI 自行归纳（有模型时） ---------------- */
const INDUCE_SYSTEM = [
  '你是结构竞赛计算书的范式归纳器。任务：从给定的输电塔建模赛题原文中，自行归纳「通用输电塔建模赛题的考虑范式」。',
  '',
  '归纳要求：',
  '1. 找出基本固定的「名称项集合」：不同赛题的名头/措辞可以变，但这些名称项几乎不变。',
  '2. 每个名称项要说明它对应哪一类数值要求：尺寸、数量、重量、时间、比值、枚举、材料参数或计算结果，并给出单位。',
  '3. 区分「形状」（稳定的名称项集合）与「取值与变化」（该赛题下各名称项的具体数值）。不要输出任何字母缩写标签，也不要要求用户逐项填写。',
  '4. 名称项按语义分组（几何包络、材料截面、荷载工况、连接锚固、验算判据、结果与用量）。',
  '5. 只依据原文归纳，不要发明原文没有的结构机制；不确定的项标 uncertain。',
  '',
  '严格输出 JSON（不要 markdown 代码块、不要解释文字）：',
  '{"groups":[{"id":"...","label":"...","note":"...","items":[{"id":"...","label":"...","aliases":["..."],"dimension":"尺寸|数量|重量|时间|比值|枚举|材料参数|计算结果","unit":"...","role":"固定包络|可变取值|约束上限|固定集合|参考值|建模假定|验算判据|计算结果","observed":"本赛题下的取值"}]}],"summary":"一段话说明哪些名称项稳定、哪些取值会变"}',
].join('\n');

async function llmInduction(sampleText, baseline) {
  const r = await modelProvider.chat([
    { role: 'system', content: INDUCE_SYSTEM },
    { role: 'user', content: '以下是作为示例输入的内置赛题原文，请据此归纳通用范式：\n\n' + String(sampleText || '').slice(0, 60000) },
  ], { response_format: { type: 'json_object' }, temperature: 0.1, timeout_ms: 45000 });
  if (!r.ok) return { ok: false, code: r.code, error: r.error };
  let j = null;
  try { j = JSON.parse(r.content); } catch { /* 尝试从文本里抠出 JSON */ }
  if (!j) {
    const m = String(r.content).match(/\{[\s\S]*\}/);
    if (m) { try { j = JSON.parse(m[0]); } catch { /* ignore */ } }
  }
  if (!j || !Array.isArray(j.groups)) return { ok: false, code: 'INDUCE_BAD_JSON', error: '模型未返回可解析的范式 JSON', raw: String(r.content).slice(0, 600) };
  return {
    ok: true, induction_mode: 'llm_induced_verified',
    llm_groups: j.groups, llm_summary: j.summary || '',
    provider: r.provider, model: r.model, usage: r.usage,
    baseline: baseline,
  };
}

/** 把模型归纳结果与 Node 稳定骨架对齐：可映射的保留、缺失的补回、新增的只作候选。 */
function reconcile(induced, baseline) {
  const flat = [];
  (induced.llm_groups || []).forEach(g => (g.items || []).forEach(it => flat.push(Object.assign({ group: g.label }, it))));
  const norm = s => String(s || '').toLowerCase().replace(/[\s_\-（）()／/·、，,]/g, '');
  const baseIndex = [];
  baseline.shape.forEach(g => g.slots.forEach(s => baseIndex.push({ g, s, keys: [s.id, s.label].concat(s.aliases || []).map(norm) })));
  const used = new Set();
  const mapped = [];
  flat.forEach(it => {
    const keys = [it.id, it.label].concat(it.aliases || []).map(norm).filter(Boolean);
    let hit = null;
    for (const b of baseIndex) {
      if (used.has(b.s.id)) continue;
      if (b.keys.some(k => k && keys.some(x => x === k || (k.length > 3 && x.includes(k)) || (x.length > 3 && k.includes(x))))) { hit = b; break; }
    }
    if (hit) { used.add(hit.s.id); mapped.push({ shape_id: hit.s.id, llm_id: it.id, llm_label: it.label, llm_observed: it.observed, dimension: it.dimension, role: it.role, verdict: 'mapped' }); }
    else mapped.push({ shape_id: null, llm_id: it.id, llm_label: it.label, llm_observed: it.observed, dimension: it.dimension, role: it.role, verdict: 'candidate_unverified' });
  });
  const retained = baseIndex.filter(b => !used.has(b.s.id)).map(b => ({ shape_id: b.s.id, label: b.s.label, verdict: 'retained_from_node_baseline' }));
  return {
    induction_mode: 'llm_induced_verified',
    shape: baseline.shape,
    values: baseline.values,
    llm_summary: induced.llm_summary || '',
    provider: induced.provider, model: induced.model,
    reconcile: {
      llm_items: flat.length, mapped: mapped.filter(x => x.verdict === 'mapped').length,
      candidates: mapped.filter(x => x.verdict === 'candidate_unverified').length,
      retained_from_baseline: retained.length,
      detail: mapped, retained: retained,
      policy: '名称集合骨架以 Node 冻结真源为准；模型新增项只作候选附注，未经验证不进入稳定集合。',
    },
    sample: baseline.sample, sample_chars: baseline.sample_chars,
  };
}

/** 对外主入口：以内置赛题为示例输入归纳通用范式（有模型则 AI 自行归纳，否则确定性基线）。 */
async function induce(sampleText, computed, opts) {
  opts = opts || {};
  const baseline = deterministicInduction(sampleText, computed);
  if (opts.noModel) {
    return Object.assign({}, baseline, {
      induction_mode: 'deterministic_baseline',
      model_state: modelProvider.capabilities(),
    });
  }
  /* 模型本体在 Supabase 后端：编排层把云端 LLM 以内置赛题为示例归纳出的
   * 名称项集合注入这里，仍走同一套 reconcile 与 Node 冻结骨架对齐，
   * 不绕过强约束、不把模型新增项直接写进稳定集合。 */
  if (opts.cloudInduced && Array.isArray(opts.cloudInduced.llm_groups) && opts.cloudInduced.llm_groups.length) {
    return reconcile(opts.cloudInduced, baseline);
  }
  if (!modelProvider.configured()) {
    return Object.assign({}, baseline, {
      induction_mode: 'model_unavailable_deterministic_baseline',
      model_state: modelProvider.capabilities(),
    });
  }
  const r = await llmInduction(sampleText, baseline);
  if (!r.ok) {
    return Object.assign({}, baseline, {
      induction_mode: 'model_failed_deterministic_baseline',
      model_error: { code: r.code, error: r.error },
      model_state: modelProvider.capabilities(),
    });
  }
  return reconcile(r, baseline);
}

/* ---------------- 用形状去匹配任意上传赛题 ---------------- */
const NUM = /(-?\d+(?:\.\d+)?)/;
function escRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

/**
 * 文本取值匹配（只是比对线索，不是计算结论）。
 * 收紧：过滤单字别名、间隔内不允许跨句读标点，避免把无关数字抓成本名称项取值。
 */
function valueNear(text, aliases, maxGap) {
  const t = String(text || '');
  const list = (aliases || []).filter(a => String(a).length >= 2);
  const gap = '[^\\d\\-\\.。；;，,、\\n]{0,' + (maxGap || 10) + '}';
  for (const a of list) {
    const re = new RegExp(escRe(a) + gap + '(-?\\d+(?:\\.\\d+)?)', 'i');
    const m = t.match(re);
    /* snippet = 命中的原文片段（名称项名 + 紧邻数值，正则命中保证逐字来自原文），
     * 供 source-anchor 层做确定性锚点记录；alias = 命中的名称项名。 */
    if (m) { const v = Number(m[1]); if (Number.isFinite(v)) return { value: v, alias: a, snippet: m[0] }; }
  }
  return null;
}

/**
 * @param {Object} structured 结构文档解析出的几何参数（parseStructureDoc().params），优先采信
 */
function matchText(text, extracted, shape, structured) {
  const t = String(text || '');
  const ex = extracted || {};
  const st = structured || {};
  const first = (a, b) => (a != null ? a : (b != null ? b : null));
  const direct = {
    tower_height_mm: first(ex.tower_height_mm, st.tower_height_mm),
    base_width_mm: st.base_width_mm, top_width_mm: st.top_width_mm,
    layers: st.layers, arm_total_mm: st.arm_total_mm,
    hang_distance_mm: ex.hang_distance_mm,
    E_GPa: ex.E_GPa, tensile_MPa: ex.tensile_MPa, compressive_MPa: ex.compressive_MPa,
    density_g_cm3: ex.density_g_cm3, section_id: ex.section_id, screw_max: ex.screw_count,
  };
  const STRUCTURED = { tower_height_mm: 1, base_width_mm: 1, top_width_mm: 1, layers: 1, arm_total_mm: 1 };
  const EXTRACTED = { hang_distance_mm: 1, E_GPa: 1, tensile_MPa: 1, compressive_MPa: 1, density_g_cm3: 1, section_id: 1, screw_max: 1 };
  const slots = [];
  shape.forEach(g => g.slots.forEach(s => {
    let hit = null, value_source = null;
    if (direct[s.id] != null) {
      hit = { value: direct[s.id], alias: STRUCTURED[s.id] ? '结构文档解析' : (EXTRACTED[s.id] ? '规则抽取' : '结构化抽取') };
      value_source = STRUCTURED[s.id] ? 'structured' : 'extracted';
    }
    /* 枚举 / 验算判据 / 荷载分级数不采信纯数字文本线索，避免把「2kg」「1/250」抓成名称项取值 */
    if (!hit && s.dimension !== '枚举' && s.role !== '验算判据' && s.id !== 'load_levels') {
      const h = valueNear(t, s.aliases, 10);
      if (h) { hit = { value: h.value, alias: h.alias + '（文本线索）', snippet: h.snippet }; value_source = 'text_match'; }
    }
    let deviation = 'missing';
    if (hit) {
      const base = s.observed;
      if (Array.isArray(base) || typeof base === 'object' || typeof base === 'string') deviation = 'present_value_recorded';
      else if (Number.isFinite(Number(base)) && Number.isFinite(Number(hit.value))) {
        const a = Number(base), b = Number(hit.value);
        deviation = Math.abs(a - b) < 1e-6 ? 'same' : 'changed';
      } else deviation = 'present_value_recorded';
    }
    /* text_match：带上命中的原文片段（evidence_text），供 source-anchor 层做确定性锚点记录 */
    slots.push({
      id: s.id, group: g.label, label: s.label, dimension: s.dimension, unit: s.unit, role: s.role,
      shape_value: s.observed, input_value: hit ? hit.value : null,
      matched_via: hit ? hit.alias : null, value_source, deviation,
      evidence_text: (value_source === 'text_match' && hit && hit.snippet) ? hit.snippet : null,
      note: deviation === 'missing' ? '未在本文件中找到对应名称项'
        : (value_source === 'text_match' ? '文本匹配线索，仅作比对，须经 NODE 复算'
          : (deviation === 'changed' ? '与内置示例取值不同（赛题可变）' : '与内置示例一致')),
    });
  }));
  const matched = slots.filter(x => x.input_value != null).length;
  return {
    group_count: shape.length,
    slot_count: slots.length,
    matched: matched,
    coverage: slots.length ? Math.round((matched / slots.length) * 1000) / 10 : 0,
    same: slots.filter(x => x.deviation === 'same').length,
    changed: slots.filter(x => x.deviation === 'changed').length,
    missing: slots.filter(x => x.deviation === 'missing').length,
    slots,
    policy: '名称项集合固定；本文件命中情况与取值变化由 Node 自动比对，不要求逐项列出，也不把缺失项当作 0。',
  };
}

module.exports = {
  VERSION, shapeSkeleton, deterministicInduction, induce, matchText,
  llmInduction, reconcile, readFrozen,
};
