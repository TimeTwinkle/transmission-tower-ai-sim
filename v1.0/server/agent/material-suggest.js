/* server/agent/material-suggest.js
 * 用材建议 K/V 分工 producer（#86⚑3 定稿 · 攻守两手 #87⑤）
 * ---------------------------------------------------------------------
 * K 值（范围/边界）由 NODE 非 LLM 定：实算截面选型梯 + 减悬挑杠杆，给出"哪些截面/悬挑
 *   在通过判据的范围内"。确定性、可复现。
 * V 值（具体取值）由 LLM 在 K 范围内推荐：可选注入 llm.pick()；未启用则回落 Node 默认
 *   （最轻且通过的截面），并明确标注 refonly。
 * 复合确认：V 值再实算一次，confirmed=是否通过。
 * 红线：LLM 推荐值只作参考（refonly），绝不进复合校验判定；判定只认 K 边界 + 实算。
 * 截面迭代/加层/减悬挑：本层实算"截面选型梯 + 减悬挑(arm)杠杆"；加层留待几何层数声明后
 *   扩展（K hint，未自动扫，见 out.levers.layers_hint）。
 */
'use strict';

function clone(x) { return x == null ? x : JSON.parse(JSON.stringify(x)); }

function worstCriterion(criteria) {
  const cs = (criteria || []).filter((c) => Number.isFinite(c && c.ratio));
  if (!cs.length) return null;
  cs.sort((a, b) => b.ratio - a.ratio);
  return cs[0];
}

/**
 * @param {Object} params { structure, material, criteria_config, load_case, solver, case_id }
 * @param {Object} deps { solve(fn), sections(obj), stability?(obj), llm?(obj with pick) }
 * @returns {{ok, binding, k, v, confirmed, method, redline, levers}}
 */
function suggest(params, deps) {
  const solve = deps.solve;
  const sections = deps.sections;
  if (!solve || !sections) return { ok: false, error: '缺 solve/sections 依赖' };
  const base = clone(params) || {};

  /* 0) 基线实算一次：定"控制判据"（binding = 最不利判据） */
  let baseRes;
  try { baseRes = solve(clone(base)); } catch (e) { baseRes = { error: String(e && e.message || e) }; }
  if (baseRes.error) return { ok: false, error: '基线实算失败：' + baseRes.error, detail: baseRes.details };

  const binding = worstCriterion(baseRes.criteria);

  /* 1) K：截面选型梯（按 I_min 弱→强），逐档实算 pass/fail + 最不利比值 */
  const ladder = Object.keys(sections)
    .map((id) => ({ id, I: sections[id].I_min_mm4 }))
    .filter((x) => Number.isFinite(x.I))
    .sort((a, b) => a.I - b.I);

  const per = [];
  for (const step of ladder) {
    const p = clone(base);
    p.structure = clone(p.structure) || {};
    p.structure.design_variables = Object.assign(clone(p.structure.design_variables) || {}, { section_id: step.id });
    /* generic 画布：buildGenericModel 用 bars[].section，须逐杆改写才真正迭代截面；preset 塔用 design_variables.section_id */
    if (Array.isArray(p.structure.bars)) p.structure.bars = p.structure.bars.map((b) => Object.assign({}, b, { section: step.id }));
    let r;
    try { r = solve(p); } catch (e) { r = { error: String(e && e.message || e) }; }
    if (r.error) { per.push({ id: step.id, I: step.I, ok: false, error: r.error }); continue; }
    const failing = (r.criteria || []).filter((c) => c.pass === false).map((c) => c.id);
    const und = (r.criteria || []).filter((c) => c.pass === null).map((c) => c.id);
    const w = worstCriterion(r.criteria);
    const confirmed_pass = failing.length === 0 && (r.criteria || []).some((c) => c.pass === true); // 无失败且至少一条判据可判定通过
    per.push({ id: step.id, I: step.I, ok: true, all_pass: failing.length === 0, confirmed_pass, failing, undecidable: und, worst_id: w ? w.id : null, worst_ratio: w ? w.ratio : null });
  }
  /* "best" 只取「可判定且通过」档（全不可判定不给推荐，防误导）；ladder 已按 I 升序 → 最轻且可判定通过 */
  const passing = per.filter((x) => x.ok && x.confirmed_pass).map((x) => x.id);
  const undecidableOnly = per.filter((x) => x.ok && x.all_pass && !x.confirmed_pass).map((x) => x.id);
  const failingSet = per.filter((x) => x.ok && !x.all_pass).map((x) => x.id);
  const best = passing.length ? ladder.find((l) => passing.includes(l.id)).id : null;

  /* 2) K：减悬挑杠杆（arm_overhang_mm 降序扫，找最大仍通过的悬挑） */
  const arm0 = Number((base.structure && base.structure.design_variables && base.structure.design_variables.arm_overhang_mm) || 0);
  const armSteps = [arm0, arm0 * 0.85, arm0 * 0.7, arm0 * 0.5, 0].filter((v, i, a) => a.indexOf(v) === i);
  const armScan = [];
  let maxPassArm = null;
  for (const a of armSteps) {
    const p = clone(base);
    p.structure = clone(p.structure) || {};
    p.structure.design_variables = Object.assign(clone(p.structure.design_variables) || {}, { arm_overhang_mm: a });
    let r;
    try { r = solve(p); } catch (e) { r = { error: String(e && e.message || e) }; }
    const ok = !r.error;
    const allpass = ok && (r.criteria || []).every((c) => c.pass !== false);
    armScan.push({ arm_mm: a, ok, all_pass: allpass, worst: ok ? (worstCriterion(r.criteria) || {}) : {} });
    if (ok && allpass && (maxPassArm === null || a > maxPassArm)) maxPassArm = a;
  }

  /* 3) V：LLM 参考层（可降级） */
  const llm = deps.llm;
  let v;
  if (!best) {
    v = { value: null, section: null, refonly: false, source: 'none', note: '无可判定且通过的截面档（判据不可判定或全超限）·需补 L1 材料/判据声明后再算' };
  } else if (llm && typeof llm.pick === 'function') {
    const rec = llm.pick({ passing, per, binding, armScan }) || null;
    v = { value: rec ? rec.value : best, section: rec ? rec.section : best, refonly: true, source: 'llm', note: rec && rec.note || 'LLM 在 K 范围内推荐（参考·不进判定）' };
  } else {
    v = { value: best, section: best, refonly: false, source: 'node_default', note: 'LLM 参考层未启用 · 取最轻且可判定通过的截面（Node 默认）' };
  }

  /* 4) 复合确认：V 值实算一次（判定只认 K 边界 + 实算，不认 LLM 文本） */
  let confirmed = false, confirmedDetail = null;
  if (v.section) {
    const p = clone(base);
    p.structure = clone(p.structure) || {};
    p.structure.design_variables = Object.assign(clone(p.structure.design_variables) || {}, { section_id: v.section });
    if (Array.isArray(p.structure.bars)) p.structure.bars = p.structure.bars.map((b) => Object.assign({}, b, { section: v.section }));
    let r;
    try { r = solve(p); } catch (e) { r = { error: String(e && e.message || e) }; }
    if (!r.error) {
      confirmed = (r.criteria || []).every((c) => c.pass !== false);
      confirmedDetail = { section: v.section, all_pass: confirmed, failing: (r.criteria || []).filter((c) => c.pass === false).map((c) => c.id), binding_ratio: (worstCriterion(r.criteria) || {}).ratio };
    } else {
      confirmedDetail = { section: v.section, error: r.error };
    }
  }

  return {
    ok: true,
    binding: binding ? { id: binding.id, ratio: binding.ratio } : null,
    k: {
      section_ladder: per,
      passing,
      undecidable_only: undecidableOnly,
      failing: failingSet,
      best,
      arm_lever: { steps: armScan, max_pass_arm_mm: maxPassArm, hint: '减悬挑至该值以内可改善控制判据' },
      layers_hint: '加层（节间层数）K 边界待几何层数声明后扩展，本层未自动扫',
    },
    v,
    confirmed,
    confirmed_detail: confirmedDetail,
    method: 'node_k(实算选型梯+减悬挑) + ' + (v.source === 'llm' ? 'llm_v(refonly)' : 'node_default'),
    redline: 'LLM 推荐值仅参考·绝不进复合校验判定；判定只认 K 边界 + 内核实算',
    computed_on: 'server',
  };
}

module.exports = { suggest, worstCriterion };
