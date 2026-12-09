/* router.js — H 型段执行器（H4 · §19.13 动态路由）
 * ---------------------------------------------------------------------
 * 定位：H 型双节点（本地 L / 云端 C）4 段（域判定/LLM提取/归一/实算）
 *       的"逐段路由"调度器。自动切换 · 本地优先 · 段内不切段间横杠。
 *
 * 输入：
 *   stages   = ['domain','llm','normalize','solve']
 *   probes   = { node_ok, supabase_ok, llm_key }   （H1 三检测结果）
 *   ctx      = 当前中间结果（段1产出喂段2…· 段间传"结构化中间值"带 version）
 *
 * 调度规则（本地优先）：
 *   domain    node_ok ? L : (supabase_ok ? C : BLOCKED)
 *   llm       (node_ok ∧ llm_key) ? L : (supabase_ok ? C : BLOCKED)
 *   normalize node_ok ? L : (supabase_ok ? C : BLOCKED)
 *   solve     node_ok ? L : (supabase_ok ? C : BLOCKED)
 *
 * "省力不省功"：能本地做绝不上传 · 缺的段有对端兜底 · 段间只传中间结果（带 version）
 * 零 IO/网络/DOM。纯函数（只出"执行计划"· 实际执行由调用方按 plan 跑）。
 * =================================================================== */
'use strict';

const VERSION = '2026-11-30.1';

/* 段名 → 中文 + 是否依赖 LLM */
const STAGES = {
  domain: { label: '域判定', needs_llm: false },
  llm: { label: 'LLM 提取', needs_llm: true },
  normalize: { label: '归一', needs_llm: false },
  solve: { label: '内核实算', needs_llm: false },
};

/**
 * 出逐段执行计划（不执行 · 调用方按 plan 跑对应节点）。
 * @param {Array} stages ['domain','llm','normalize','solve']
 * @param {Object} probes { node_ok, supabase_ok, llm_key }
 * @returns {{plan: Array<{stage, node:'L'|'C'|null, reason, blocked?}>,
 *            ok, blocked_stages: string[], note}}
 *   每段 node='L'/'C'（去哪跑）· 某段 L/C 都不可用 → node=null + blocked
 *   ok = 所有段都有可跑节点
 */
function routePipeline(stages, probes) {
  const p = probes || {};
  const nodeOk = !!p.node_ok;
  const supaOk = !!p.supabase_ok;
  const key = !!p.llm_key;
  const plan = [];
  const blocked = [];

  (Array.isArray(stages) ? stages : []).forEach(s => {
    const meta = STAGES[s] || { label: s, needs_llm: false };
    const canL = nodeOk && (!meta.needs_llm || key);   // 本地能做：node 在 +（要 LLM 的段要有密钥）
    const canC = supaOk;                                 // 云端能做：supabase 可达（LLM 段云端有密钥）
    let node = null, reason = '';
    if (canL) { node = 'L'; reason = '本地优先（node' + (meta.needs_llm ? '+llm_key' : '') + '）'; }
    else if (canC) { node = 'C'; reason = meta.needs_llm ? '本地无 llm_key → 云端 LLM 兜底' : '本地 node 不可用 → 云端兜底'; }
    else { reason = '本地/云端均不可用（' + (meta.needs_llm ? '需 llm_key 且 ' : '需 ') + 'node_ok∨supabase_ok）'; blocked.push(s); }
    plan.push({ stage: s, label: meta.label, node, reason, blocked: node == null });
  });

  const ok = blocked.length === 0;
  return {
    plan, ok, blocked_stages: blocked,
    note: ok ? '全部段有可跑节点。' : '卡死段：' + blocked.join(',') + '（需配 llm_key 或连 Supabase / 起 Node）',
  };
}

/* 段间中间结果契约（防 L/C 契约漂移 · 调用方组装）
 * 每段产出带 version + source（哪节点产的）+ 缺字段标 missing
 * 接收端校验 version 匹配才接 · 不匹配拒绝（报版本不一致） */
function stampIntermediate(stage, payload, node) {
  return {
    stage, node: node || null,
    version: VERSION, // 契约版本（接收端校验）
    payload: payload || {},
    source: (node === 'L' ? 'node' : 'supabase') + '/' + stage,
    missing: missingKeys(payload),
  };
}
function missingKeys(o) {
  const out = [];
  if (o && typeof o === 'object') Object.keys(o).forEach(k => { if (o[k] == null || o[k] === '') out.push(k); });
  return out;
}

module.exports = { VERSION, STAGES, routePipeline, stampIntermediate };
