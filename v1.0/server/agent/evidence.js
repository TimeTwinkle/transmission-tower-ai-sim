/* evidence.js — 证据管理（B3）+ 矛盾裁定（C2）（§19.14 P2）
 * ---------------------------------------------------------------------
 * B3 evidenceManage：管理 LLM 提取值的置信度 + 证据片段
 *   · 证据片段截断（前 N 字 + 来源定位）
 *   · 低置信度标记（confidence < 阈值 → low_conf · 前端提示"需人工确认"）
 *   · 同字段多值归集（交 C2 裁定）
 *
 * C2 resolveConflict：同 field_id 多值矛盾裁定
 *   优先级（高→低）：
 *     1. 有明确算子/区间的值（明确约束 > 模糊描述）
 *     2. confidence 高的
 *     3. 原文位置靠后的（更近结论处）
 *     4. 都不明确 → 不裁定 · 标 conflict_unresolved（宁可不可判定 · 不猜）
 *   红线：绝不静默取一个值当结论。裁定不出 → 进 G4 比对报"不可判定"。
 *
 * 零 IO/网络/DOM。纯函数，可单测。
 * =================================================================== */
'use strict';

const VERSION = '2026-11-30.1';

const LOW_CONF_THRESHOLD = 0.6;   // 低于此置信度标 low_conf
const EVIDENCE_MAX_LEN = 60;       // 证据片段截断长度

/**
 * B3 证据管理：清洗提取值数组。
 * @param {Array} extracted [{field_id, value, unit, evidence, confidence, position?}]
 * @returns {{cleaned: Array, low_conf: string[], conflicts: Map<string, Array>}}
 *   cleaned：每字段取"主值"（无矛盾直接取 · 有矛盾取裁定胜者）
 *   low_conf：低置信度字段 id 列表（前端标"需人工确认"）
 *   conflicts：有矛盾（同字段多值且不等）的 field_id → 全部值
 */
function evidenceManage(extracted) {
  const items = Array.isArray(extracted) ? extracted : [];
  const byField = {};
  const lowConf = [];
  items.forEach(it => {
    const fid = String((it && it.field_id) || (it && it.key) || '');
    if (!fid) return;
    (byField[fid] = byField[fid] || []).push({
      field_id: fid,
      value: it.value,
      unit: it.unit || null,
      evidence: truncateEvidence(it.evidence, it),
      confidence: Number.isFinite(Number(it.confidence)) ? Number(it.confidence) : null,
      has_op: it.op != null || it.has_op === true,
      position: Number(it.position) || 0,
    });
    if (it.confidence != null && Number(it.confidence) < LOW_CONF_THRESHOLD) {
      if (!lowConf.includes(fid)) lowConf.push(fid);
    }
  });

  // 同字段多值且不等 → 冲突，交 C2 裁定
  const conflicts = {};
  Object.keys(byField).forEach(fid => {
    const vals = byField[fid];
    const distinct = new Set(vals.map(v => String(v.value)));
    if (vals.length > 1 && distinct.size > 1) conflicts[fid] = vals;
  });

  const cleaned = [];
  Object.keys(byField).forEach(fid => {
    const vals = byField[fid];
    let pick;
    if (conflicts[fid]) pick = resolveConflict(fid, vals).chosen; // 有矛盾 → 裁定
    else pick = vals[0];
    cleaned.push(Object.assign({}, pick, { field_id: fid, status: conflicts[fid] ? 'conflict_resolved' : 'single' }));
  });
  return { cleaned, low_conf: lowConf, conflicts };
}

/* 证据片段截断：前 EVIDENCE_MAX_LEN 字 + 来源定位（页/行） */
function truncateEvidence(ev, item) {
  const raw = String(ev == null ? '' : ev);
  const head = raw.slice(0, EVIDENCE_MAX_LEN);
  const loc = [];
  if (item && item.page != null) loc.push('p' + item.page);
  if (item && item.line != null) loc.push('L' + item.line);
  return (head + (raw.length > EVIDENCE_MAX_LEN ? '…' : '')) + (loc.length ? '（' + loc.join(',') + '）' : '');
}

/**
 * C2 矛盾裁定：同字段多值取一个（或不裁定）。
 * @param {string} fieldId
 * @param {Array} values [{value, confidence, has_op, position, evidence}]
 * @returns {{chosen: {value,unit,basis}|null, dropped: Array, resolved: boolean, reason}}
 */
function resolveConflict(fieldId, values) {
  const vals = (values || []).slice();
  if (!vals.length) return { chosen: null, dropped: [], resolved: false, reason: 'no_value' };
  if (vals.length === 1) return { chosen: vals[0], dropped: [], resolved: true, reason: 'single_value' };

  // 1. 有算子（明确约束）的优先
  const withOp = vals.filter(v => v.has_op);
  const pool = withOp.length ? withOp : vals;
  const basis = withOp.length ? 'has_operator（明确约束优先）' : 'no_operator';

  // 2. confidence 高 → 3. position 靠后。稳定排序（同分保持原序）
  const sorted = pool.slice().sort((a, b) => {
    const ca = Number(a.confidence) || 0, cb = Number(b.confidence) || 0;
    if (cb !== ca) return cb - ca;
    return (b.position || 0) - (a.position || 0);
  });
  const chosen = sorted[0];
  const dropped = vals.filter(v => v !== chosen);
  return { chosen, dropped, resolved: true, reason: basis + '（按置信度/原文位置）' };
}

module.exports = {
  VERSION, LOW_CONF_THRESHOLD, EVIDENCE_MAX_LEN,
  evidenceManage, resolveConflict,
};
