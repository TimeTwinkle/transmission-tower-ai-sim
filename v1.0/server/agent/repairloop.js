/* =====================================================================
 * server/agent/repairloop.js — R1 验证驱动闭环（Verification-driven repair loop）
 * ---------------------------------------------------------------------
 * 依据（2026-11-29 深度调研）：arXiv 2608.07978 的核心结论——LLM 不能
 * 自我纠正，可信度来自「外部物理验证器的反馈注入闭环」。本模块把该
 * 机制落到本项目：云端 tower-extract 的抽取主张经 NODE 实算核对后，
 * corrected 项与输入契约门拒绝项被构造成「修复约束」回灌云端重抽，
 * 循环到全部一致或轮数上限。
 *
 * 语义边界（防止闭环变成"把答案喂给模型"）：
 *   · 修复对象只有两类：claim 与实算不一致；抽取值违反内核输入契约。
 *   · 判据失败（设计本身不满足）不进入闭环——那是设计侧发现，不是抽取错误。
 *   · 若重抽后差异仍在（原文确实如此），如实报告「未收敛，差异可能
 *     来自计算书原文本身」，绝不替原文改数。最终裁决权永远在实算。
 *
 * 不持有任何密钥；云端通道由调用方注入（supabase-llm）。
 * ===================================================================== */
'use strict';

const MAX_ROUNDS = 3;

const FEEDBACK_HEADER = [
  '',
  '【NODE 实算核对反馈 · 验证驱动修复】',
  '以下抽取主张与本进程实算不一致，或违反内核输入契约。',
  '请重新阅读原文并逐项修正：若原文确为此值，请保留该值并给出原文引用作为证据；',
  '若原文另有数值，请以原文为准修正主张。',
  '',
].join('\n');

function roundSummary(round, enforced, note) {
  const cv = (enforced && enforced.claim_verification) || {};
  const rejections = (enforced && enforced.input_rejections) || [];
  const s = {
    round,
    claims_total: cv.total || 0,
    confirmed: (cv.confirmed || []).length,
    corrected: (cv.corrected || []).length,
    unverified: (cv.unverified || []).length,
    contract_rejections: rejections.length,
  };
  if (note) s.note = note;
  return s;
}

function buildFeedback(enforced) {
  const cv = (enforced && enforced.claim_verification) || {};
  const lines = [];
  (cv.corrected || []).forEach(function (c) {
    lines.push('- 主张 ' + c.id + '：模型声明 ' + c.claim + '；Node 实算 ' + c.computed +
      '；' + (c.kind === 'boolean' ? '结论应与实算一致' : '数值应与实算一致或给出原文依据'));
  });
  (cv.unverified || []).forEach(function (c) {
    lines.push('- 主张 ' + c.id + '：未找到对应的服务端实算结果，请给出原文出处，否则删除该主张');
  });
  const rejections = (enforced && enforced.input_rejections) || [];
  rejections.forEach(function (r) {
    lines.push('- 输入契约门拒绝 ' + r.field + '：抽取值 ' + r.value + ' 超出可计算范围，已回退冻结值 ' + r.fallback + '；请回原文核实');
  });
  return lines.join('\n');
}

/**
 * 运行闭环。
 * @param {Object} opts
 *   text         原始计算书文本（修复反馈会追加在其后）
 *   filename     来源文件名
 *   claims       初始主张 {ok, items:[{id,value}], provider, model, ...}
 *   enforce(claims) -> enforced  完整实算（constraint.enforce 的包装，含 claim_verification / input_rejections）
 *   reExtract(text, filename, round) -> {ok, data, model}  云端重抽通道（可选；缺省只跑一轮核对）
 *   toItems(data) -> [{id,value}]  云端产物转主张
 *   maxRounds    轮数上限，默认 3
 * @returns {rounds, claims, converged, final_round, enforced}
 */
async function run(opts) {
  opts = opts || {};
  const maxRounds = Math.max(1, Math.min(opts.maxRounds || MAX_ROUNDS, 5));
  let claims = opts.claims;
  let enforced = null;
  let converged = false;
  let finalRound = 0;
  const rounds = [];

  for (let i = 1; i <= maxRounds; i++) {
    enforced = opts.enforce(claims);
    finalRound = i;
    const cv = (enforced && enforced.claim_verification) || {};
    const correctedCount = (cv.corrected || []).length;
    const rejectionCount = ((enforced && enforced.input_rejections) || []).length;
    rounds.push(roundSummary(i, enforced));

    if (!opts.reExtract) { converged = correctedCount === 0 && rejectionCount === 0; break; }
    if (correctedCount === 0 && rejectionCount === 0) { converged = true; break; }
    if (i === maxRounds) {
      rounds[rounds.length - 1].note = '达到轮数上限仍未收敛；差异可能来自计算书原文本身，最终结论以 Node 实算为准';
      break;
    }

    const feedback = buildFeedback(enforced);
    const next = await opts.reExtract(opts.text + FEEDBACK_HEADER + feedback + '\n', opts.filename, i);
    if (!next || !next.ok) {
      rounds[rounds.length - 1].note = '云端重抽不可用（' + ((next && next.error) || 'unknown') + '），闭环提前结束，结论以本轮实算为准';
      break;
    }
    const items = opts.toItems(next.data);
    if (!items || !items.length) {
      rounds[rounds.length - 1].note = '重抽未产出有效主张，闭环提前结束';
      break;
    }
    claims = Object.assign({}, claims, {
      items,
      model: next.model || claims.model,
      repair_round: i,
      summary: (next.data && next.data.summary) || claims.summary || '',
    });
  }

  return {
    ok: true,
    mode: 'verification_driven_repair',
    reference: 'arXiv 2608.07978（外部验证器反馈注入闭环；LLM 不自我纠正）',
    max_rounds: maxRounds,
    rounds,
    converged,
    final_round: finalRound,
    claims,
    enforced,
    authority: '闭环只修复抽取主张与输入契约；最终数值与判据结论一律以 Node 实算为准',
  };
}

module.exports = { MAX_ROUNDS, buildFeedback, run };
