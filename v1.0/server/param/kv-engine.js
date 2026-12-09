/* server/param/kv-engine.js
 * 35 字段 KV 四档获取引擎（无 LLM · 确定性 · 供"35 字段三层分组展示"消费）
 * ---------------------------------------------------------------------
 * 四档获取链（#86 定稿，优先级从高到低，每字段取能支撑的最高一档，不允许无标空白）：
 *   L1 extracted  原文提取（确定性别名扫描 + 证据句定位）
 *   L2 derived    反推（derive-design 规则·待确认）
 *   L3 standard   通用默认（本地固定小库 l3-defaults.js · 标标准名+sha256 指纹）
 *   L4 missing    缺·需人工（附 need 提示，三层分组"缺项警示"来源）
 * 字段集 = requiredFor(profile)（动态，"35 是保底非上限" #87②）。
 * 判规数值红线：本引擎只做字段覆盖展示，crit.* 的 L3 多为 standard_backing（value=null），
 *   判规阈值仍随 L1 走（#88/#91），不作判据。
 */
'use strict';

const profiles = require('./profiles');
const lib = require('./field-library');
const l3 = require('./l3-defaults');

/* 维度中文名 + 摘要条顺序（几何/荷载/材料/连接/工序/判据/边界；无字段的维度自动不出现） */
const DIM_CN = {
  geometry: '几何', loads: '荷载', material: '材料',
  connection: '连接', sequence: '工序', criteria: '判据', boundary: '边界',
};
const DIM_ORDER = ['geometry', 'loads', 'material', 'connection', 'sequence', 'criteria', 'boundary'];

/**
 * L1 原文提取（确定性 · 0 token）：逐字段别名扫描，取命中别名后最近的数值，记录证据句。
 * @returns {Object.<fieldId,{value:*,unit:string,evidence:string}>}  只有解析到数值的字段
 */
function extractL1(text) {
  const t = String(text == null ? '' : text);
  if (!t.trim()) return {};
  // 预切句子（带偏移）：lookbehind 零宽切分，各片段连续且长度和=全文长
  const sentSpans = [];
  let off = 0;
  for (const raw of t.split(/(?<=[。；;\n])/)) {
    const s = raw.trim();
    const start = s ? t.indexOf(s, off) : off;
    if (s) sentSpans.push({ text: s, start });
    off += raw.length;
  }
  const out = {};
  for (const f of lib.all()) {
    const aliases = f.aliases || [];
    if (!aliases.length) continue;
    let hit = null;
    if (f.unit) {
      /* 量化字段（有物理单位）：取命中别名后最近的数值 + 单位 + 证据句 */
      for (const a of aliases) {
        if (!a || t.indexOf(a) < 0) continue;
        const re = new RegExp(a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '[^0-9\\n]{0,4}(-?\\d+(?:\\.\\d+)?)\\s*([A-Za-z%℃°²³/·mmskgNMPGLn]*)');
        const m = t.match(re);
        if (m) { hit = { value: parseFloat(m[1]), unit: m[2] || f.unit, evidence: sentenceAt(sentSpans, m.index), confidence: 0.6 + 0.4 * Math.min(1, a.length / 6) }; break; }
      }
    } else {
      /* 枚举/定性字段（unit 为空）：取命中关键词本身作为取值（如"对称"），不抓后续数字 */
      for (const a of aliases) {
        if (!a || t.indexOf(a) < 0) continue;
        hit = { value: a, unit: '', evidence: sentenceAt(sentSpans, t.indexOf(a)), confidence: 0.5 };
        break;
      }
    }
    if (hit && hit.value != null) out[f.id] = hit;
  }
  return out;
}

/* 取包含 textOffset 处的句子（截 80 字）；无则退回首个含数值的句 */
function sentenceAt(sentSpans, textOffset) {
  if (sentSpans.length && textOffset >= 0) {
    for (const s of sentSpans) {
      if (textOffset >= s.start && textOffset < s.start + s.text.length) return s.text.slice(0, 80);
    }
  }
  return (sentSpans.find((s) => /-?\d/.test(s.text)) || { text: '' }).text.slice(0, 80);
}

/**
 * 主入口：给定 profile + 文本/显式 L1·L2 → 逐字段四档 + 维度分组。
 * @param {string} profileId
 * @param {Object} opts { text, l1?, l2? }  l1/l2 为 {field_id:{value,unit,...}}，优先于自动扫描/反推
 * @returns {{ok, profile, total, gained, tier_count, l3, groups:[]}}
 */
function build(profileId, opts) {
  opts = opts || {};
  const fields = profiles.requiredFor(profileId);
  if (!fields.length) return { ok: false, error: 'profile 无必需字段: ' + profileId };

  const autoL1 = extractL1(opts.text);
  const l1Map = Object.assign({}, autoL1, opts.l1 || {});   // 显式 L1 覆盖自动扫描
  const l2Map = opts.l2 || {};
  const l3doc = l3.load();

  const byDim = {};
  const tier_count = { L1: 0, L2: 0, L3: 0, L4: 0 };
  let gained = 0;

  for (const f of fields) {
    let value, tier, source;
    if (l1Map[f.id] && (l1Map[f.id].value != null || l1Map[f.id].evidence)) {
      tier = 'L1';
      value = l1Map[f.id].value;
      source = { kind: 'extracted', evidence: l1Map[f.id].evidence || '', confidence: l1Map[f.id].confidence != null ? l1Map[f.id].confidence : 0.5, unit: l1Map[f.id].unit || f.unit };
    } else if (l2Map[f.id] && l2Map[f.id].value != null) {
      tier = 'L2';
      value = l2Map[f.id].value;
      source = { kind: 'derived', rule: l2Map[f.id].rule || '反推（待确认）', from: l2Map[f.id].from || [], unit: l2Map[f.id].unit || f.unit };
    } else if (l3.has(f.id)) {
      const e = l3.get(f.id);
      tier = 'L3';
      value = e.value;
      source = { kind: e.kind === 'l3_example' ? 'standard_example' : 'standard_backing', standard_name: e.standard_name, source: e.source, unit: e.unit, sha256: l3doc.sha256 };
    } else {
      tier = 'L4';
      value = null;
      source = { kind: 'missing', need: needHint(f), unit: f.unit };
    }
    tier_count[tier] += 1;
    if (tier !== 'L4') gained += 1;
    const rec = { id: f.id, name_cn: f.name_cn, dim: f.dim, unit: f.unit || '', value, tier, required: !!f.required, source };
    (byDim[f.dim] = byDim[f.dim] || []).push(rec);
  }

  const groups = DIM_ORDER.filter((d) => byDim[d]).map((d) => {
    const fs = byDim[d];
    return {
      dim: d,
      dim_cn: DIM_CN[d] || d,
      count: fs.length,
      gained: fs.filter((x) => x.tier !== 'L4').length,
      missing: fs.filter((x) => x.tier === 'L4').length,
      fields: fs,
    };
  });

  return {
    ok: true,
    profile: profileId,
    total: fields.length,
    gained,
    missing: fields.length - gained,
    tier_count,
    l3: { sha256: l3doc.sha256, version: l3doc.version },
    groups,
  };
}

/* L4 缺项提示（按维度给"需人工补什么"） */
function needHint(f) {
  switch (f.dim) {
    case 'criteria': return '判规阈值需上传约束声明（L1），不内置';
    case 'connection': return '需材料表/连接构造声明（螺钉/胶接/竹条）';
    case 'boundary': return '需外廓/支座边界声明';
    case 'loads': return '需荷载工况声明';
    default: return '需人工补充该字段';
  }
}

module.exports = { build, extractL1, DIM_CN, DIM_ORDER };
