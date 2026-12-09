/* domain.js — 第1层域判定（D1 · §19.12 独立函数版）
 * ---------------------------------------------------------------------
 * 定位：H 型 4 段的"域判定段"正式实现（替代首测里的临时关键字命中）。
 *       无 LLM · 纯字段库驱动 · ms 级 · 可复现（"拿矛戳盾"：
 *       字段库=预先知道的全参量格式，文本=盾，命中密度=匹配度）。
 *
 * 输入：纯文本（任意约束文件/赛题/计算书的 extractText 产物）+ 入口 profile
 * 输出：结构化判定（可整体 JSON.stringify 导出）：
 *   { domain, verdict, score, confidence, alias_hits, dim_hits,
 *     coverage: {profile, total, present[], missing[], fields[逐字段命中]} }
 *
 * 判定口径（社区验证过：确定性判断用规则，不用 LLM）：
 *   主判据 = 命中不同字段数 + 跨维度数（"提到了几个不同参数、分布在几类"）：
 *     · 命中 ≥6 个可计数字段 ∧ 跨 ≥2 维（几何/材料/荷载/连接 任一两类）→ accepted
 *     · 命中 3–5 个 或（≥6 但只 1 维）→ low_confidence（疑似 · 建议人工确认再进 LLM 段）
 *     · 命中 ≤2 个 → rejected（谈了别的，零星几个词不算输电塔文件）
 *   密度 score = Σ命中字段维度权重 / 可计数字段数 —— 只作参考量返回（长文命中少是正常现象，
 *   不拿密度做判定：几十万字只提 6 个字段 ≠ 不是塔文件）
 *   低置信度 = 疑似输电塔但命中稀 → 拦下让人确认
 *
 * 红线：域判定只做"是不是这个域 + 覆盖多少"，不做任何数值提取（提取是第2段 LLM 的事）；
 *       别名命中 ≠ 值提取成功（值提取由归一段/LLM 段负责，这里只报"提到了没有"）。
 * 零 IO/网络/DOM。纯函数可单测；Supabase 侧同源逻辑可拷进云端函数（第1层云端版）。
 * =================================================================== */
'use strict';

const { FIELDS } = require('../param/field-library.js');
const profiles = require('../param/profiles.js');

const VERSION = '2026-11-30.2';

/* 维度权重（几何/材料/荷载是塔文件的主体特征，工序最弱）· 只用于密度参考量 */
const DIM_WEIGHT = { geometry: 1.0, material: 0.8, loads: 0.8, connection: 0.5, boundary: 0.6, criteria: 0.6, sequence: 0.4 };
/* 主判据阈值：字段命中数 × 跨维度数 */
const THRESH = { accepted_fields: 6, accepted_dims: 2, low_fields: 3, rejected_fields: 2 };

/* 预编译：每个字段的"可检索串" = id 尾段 + 中文别名（去重、去太短噪声） */
function probeOf(f) {
  const out = [];
  const tail = f.id.split('.').pop();
  if (tail && tail.length >= 3) out.push(tail);
  (f.aliases || []).forEach(a => { if (a && a.length >= 2) out.push(a); });
  return out;
}

/**
 * @param {string} text 纯文本
 * @param {Object} [o]
 * @param {string} [o.profile] 入口 profile（默认 t2_upload · 其 required∪extra = 核心+重点字段集）
 * @returns {{ok, domain, verdict, score, confidence, alias_hits, dim_hits, coverage, note}}
 */
function judge(text, o) {
  o = o || {};
  const t = String(text || '');
  const profileId = o.profile || 't2_upload';
  const pf = profiles.profile(profileId);
  if (!pf) return { ok: false, error: '未知入口 profile: ' + profileId };
  if (!t.trim()) return { ok: false, error: '文本为空，无法域判定' };

  /* 1) 全库别名扫描（可计数字段才计分；文书类 c=false 只记命中不加权） */
  const hitFields = [];      // 命中过的字段（id → 命中串）
  const hitMap = new Map();
  let weighted = 0, weightable = 0;
  FIELDS.forEach(f => {
    if (!f.applicable || f.applicable.indexOf('lattice') < 0) return; // 只算格构塔适用的
    const probes = probeOf(f);
    const hit = probes.find(p => t.indexOf(p) >= 0);
    if (hit) {
      hitMap.set(f.id, hit);
      hitFields.push({ id: f.id, name: f.name_cn, dim: f.dim, matched: hit, computable: f.computable });
    }
    if (f.computable) {
      weightable++;
      if (hit) weighted += DIM_WEIGHT[f.dim] || 0.5;
    }
  });
  const score = weightable ? weighted / weightable : 0;

  /* 2) 维度命中分布（主判据用"跨几维"· 权重密度只作参考） */
  const dim_hits = {};
  hitFields.forEach(h => { dim_hits[h.dim] = (dim_hits[h.dim] || 0) + 1; });
  const structDims = ['geometry', 'material', 'loads', 'connection'].filter(d => dim_hits[d] > 0);
  const fieldCount = hitFields.length;

  /* 3) 核心+重点覆盖（profile 的 required∪extra → 逐字段"提到了没有"） */
  const req = profiles.requiredFor(profileId);
  const reqIds = new Set(req.map(f => f.id));
  const fields = [];
  let present = 0;
  req.forEach(f => {
    const m = hitMap.get(f.id) || null;
    if (m) present++;
    fields.push({ id: f.id, name: f.name_cn, dim: f.dim, unit: f.unit || '', present: !!m, matched: m, required: !!f.required });
  });
  /* 补充：核心外但命中的其它字段（提示文本还提到了什么） */
  const extras = hitFields.filter(h => !reqIds.has(h.id)).slice(0, 40);

  /* 主判据：命中字段数 × 跨结构维度数（密度只作参考，不用于判定） */
  const verdict = (fieldCount >= THRESH.accepted_fields && structDims.length >= THRESH.accepted_dims)
    ? 'accepted'
    : (fieldCount >= THRESH.low_fields) ? 'low_confidence'
    : 'rejected';
  const note = verdict === 'accepted'
    ? '命中 ' + fieldCount + ' 个字段、跨 ' + structDims.length + ' 个结构维度 → 判定为输电塔结构域'
    : verdict === 'low_confidence'
      ? '命中 ' + fieldCount + ' 个字段（跨 ' + structDims.length + ' 维）→ 疑似输电塔相关，建议人工确认后再进 LLM 提取'
      : '命中 ' + fieldCount + ' 个字段 → 未检测到足够输电塔特征，请确认上传内容是否为目标约束文件';

  return {
    ok: true,
    domain: 'transmission_tower/lattice',
    verdict,
    confidence: score,             /* 密度参考量（0–1）· 非判定依据 */
    score,
    field_count: fieldCount,
    struct_dims: structDims,
    alias_hits: hitFields,
    extras,
    dim_hits,
    coverage: {
      profile: profileId,
      total: req.length,
      present,
      missing: fields.filter(f => !f.present).map(f => f.id),
      fields
    },
    version: VERSION,
    note
  };
}

module.exports = { VERSION, DIM_WEIGHT, THRESH, judge };
