/* =====================================================================
 * server/agent/constraint.js — NODE 计算强约束层
 * ---------------------------------------------------------------------
 * 这是本轮改造的核心：应用整体是壳子，NODE 计算作为强约束层。
 *
 * 红线（不可回退）：
 *   · 大模型分析上传的计算书，只能提出「归纳 / 措辞 / 候选项」；
 *     任何数值结论、判据结论、几何与用量结论，都必须在本进程内
 *     经 server/kernel/engine.js 真实求解（直接刚度法 + 六判据）
 *     与 server/design/towerGen.js 真实生成/排料后才能进入最终输出。
 *   · 不允许用正则、关键词、文本相似度、简单脚本统计冒充计算。
 *     项目里的 Python 内核只是离线数值对照，线上不参与计算。
 *   · 模型声明值与内核实算不一致 → 以内核为准并显式记 correction；
 *     找不到实算证据的声明 → 标 unverified，不进入最终结论。
 *
 * 输出每条结论都带：computed_on / engine / method / case_id / elapsed_ms
 *                   + 公式或输入追踪，保证可被离线复算核对。
 * ===================================================================== */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const schema = require('../core/schema.js');
const caseValues = require('../core/case-values.js');
const loadcases = require('../core/loadcases.js');   /* 工况单一真源（数据驱动 · 不写死 3 段） */
const stabilityLib = require('../core/stability.js'); /* 稳定系数曲线库（按材料体系选择） */
const { structureFromFields } = require('../design/from-fields.js'); /* 唯一几何口径：towerGen */

/* 内置赛题用例的判据参数（2026-12-01）：数值零内置后，NODE 层的判据参数
 * 必须显式传入；这里读 reference/criteria.json（内置赛题自己的参数），不写死在代码里。 */
const CRIT_REF = path.join(__dirname, '..', 'data', 'reference', 'criteria.json');
function builtinCriteriaConfig(material) {
  try {
    const d = JSON.parse(fs.readFileSync(CRIT_REF, 'utf8'));
    const df = d.design_factors || {};
    const as = d.assumptions || {};
    const system = (material && material.system) || schema.MATERIAL_REFERENCE.system || null;
    const stab = stabilityLib.resolve({ system });   /* 未就绪 → null → 内核回落 Euler 上界并标注 */
    return Object.assign({
      gamma_R: df.gamma_m, euler_mu: df.euler_mu,
      screw_pullout_N: as.screw_pullout_N,
      overturn_FS_min: df.fs_overturn_req,
      deflection_ratio_den: df.deflection_ratio_den,
      glue_shear_MPa: as.glue_shear_MPa, glue_area_mm2: as.glue_area_mm2,
    }, stab ? { stability: stab } : {});
  } catch (e) { return {}; }
}

const VERSION = '2026-11-29.1';
const t0 = () => process.hrtime.bigint();
const msSince = (a) => Math.round(Number(process.hrtime.bigint() - a) / 1e4) / 100;

/**
 * 构造合法 v1 求解请求。上传赛题抽不到的字段，用冻结组兜底并显式标注，
 * 绝不把兜底值伪装成「从该计算书抽取的值」。
 */
function buildSolveInput(extracted, loadCase, planInfo) {
  /* 案例取值为回退基准；任何抽取值若不满足内核契约，一律拒绝并回退，绝不硬塞给求解器 */
  const cv = caseValues.load();
  const plan = planInfo || structureFromFields(extracted || {}, { rootDir: path.resolve(__dirname, '..', '..') });
  const dv = Object.assign(
    { taper_ratio: 0.125, arm_overhang_mm: 225, arm_height_mm: 85, section_id: '2x2', screw_count: 8 },
    cv.design_values || {}
  );
  const e = extracted || {};
  const rejected = [];
  const provenance = {};
  const fallback = {};
  Object.keys(dv).forEach(k => { fallback[k] = dv[k]; });

  const LIMITS = {
    tower_height_mm: { min: 1, max: 10000, label: '塔身总高' },
    hang_distance_mm: { min: 1, max: 10000, label: '挂点中心距' },
  };
  function putNumber(key, val) {
    const n = Number(val);
    const L = LIMITS[key];
    if (!Number.isFinite(n)) { rejected.push({ field: key, value: val, reason: '非有限数值，已回退冻结值 ' + fallback[key], fallback: fallback[key] }); return; }
    if (L && (n < L.min || n > L.max)) { rejected.push({ field: key, value: n, reason: L.label + ' 超出可计算范围 [' + L.min + ',' + L.max + ']，已回退', fallback: fallback[key] }); return; }
    dv[key] = n; provenance[key] = 'extracted';
  }
  if (e.tower_height_mm != null) putNumber('tower_height_mm', e.tower_height_mm);
  if (e.hang_distance_mm != null) putNumber('hang_distance_mm', e.hang_distance_mm);

  if (e.screw_count != null) {
    const n = Number(e.screw_count);
    const max = schema.FIXED_ENVELOPE.screw_max;
    if (!Number.isInteger(n) || n < 0 || n > max)
      rejected.push({ field: 'screw_count', value: e.screw_count, reason: '必须为 0..' + max + ' 的整数（赛题锚固上限），已回退冻结值', fallback: fallback.screw_count });
    else { dv.screw_count = n; provenance.screw_count = 'extracted'; }
  }
  if (e.section_id) {
    if (schema.SECTIONS[e.section_id]) { dv.section_id = e.section_id; provenance.section_id = 'extracted'; }
    else rejected.push({ field: 'section_id', value: e.section_id, reason: '不在截面库内，已回退冻结值', fallback: fallback.section_id });
  }

  const material = Object.assign({}, schema.MATERIAL_REFERENCE, { value_kind: 'reference' });
  ['E_GPa', 'tensile_MPa', 'compressive_MPa', 'density_g_cm3'].forEach(k => {
    if (e[k] == null) return;
    const n = Number(e[k]);
    if (!Number.isFinite(n) || n <= 0)
      rejected.push({ field: 'material.' + k, value: e[k], reason: '材料参数必须为正的有限数值，已回退参考值', fallback: material[k] });
    else { material[k] = n; provenance['material.' + k] = 'extracted'; }
  });

  return {
    schema_version: schema.SCHEMA_VERSION,
    case_id: 'AGENT-' + String(loadCase || 'level2_6kg_asym'),
    solver: 'formula',
    load_case: loadCase,
    material,
    criteria_config: builtinCriteriaConfig(material),   /* 判据参数显式传入（数值零内置 · 2026-12-01） */
    structure: plan.plan.solver,
    plan_warnings: plan.warnings,
    plan_sources: plan.sources,
    arm_semantics: plan.arm_semantics,
    provenance,
    rejected,
    _frozen_defaults_used: Object.keys(dv).filter(k => provenance[k] !== 'extracted'),
  };
}

/** 真实求解（三级工况各一次），返回可直接进输出的证据结构。 */
function runKernel(kernel, input) {
  const started = t0();
  let r;
  try { r = kernel.solve(input); }
  catch (e) { return { ok: false, error: e.message, elapsed_ms: msSince(started) }; }
  if (!r || r.error) return { ok: false, error: (r && r.error) || '内核未返回结果', elapsed_ms: msSince(started) };
  return {
    ok: true,
    case_id: r.case_id,
    load_case: r.load_case,
    solver: r.solver,
    responses: r.responses || {},
    criteria: (r.criteria || []).map(c => ({
      id: c.id, name: c.name, mechanism: c.mechanism, formula: c.formula,
      pass: c.pass, ratio: c.ratio, margin: c.margin,
      threshold: c.threshold, inputs_trace: c.inputs_trace || {},
      source_kind: c.source_kind || null,
    })),
    model_meta: (r.meta && r.meta.model) || {},
    failure_sequence: (r.meta && r.meta.failure_sequence) || [],
    elapsed_ms: msSince(started),
  };
}

/** 真实塔架生成 + 排料 + 几何一致性检查。 */
function runGeometry(planTower, planInfo) {
  const started = t0();
  let p;
  try { p = planInfo && planInfo.plan ? planInfo.plan : planTower({}); }
  catch (e) { return { ok: false, error: e.message, elapsed_ms: msSince(started) }; }
  const rows = (p.material && p.material.rows) || [];
  return {
    ok: true,
    version: p.version,
    topology: p.topology,
    counts: p.counts || {},
    checks: p.checks || [],
    warnings: (planInfo && planInfo.warnings) || [],
    arm_semantics: planInfo && planInfo.arm_semantics,
    material: {
      total_mass_g: p.material && p.material.total_mass_g,
      screw_count: p.material && p.material.screw_count,
      pass: p.material && p.material.pass,
      rows: rows.map(x => ({
        section: x.section, label: x.label, roots_needed: x.roots_needed,
        roots_limit: x.roots_limit, total_length_mm: x.total_length_mm,
        mass_g: x.mass_g, over_roots: x.over_roots, pass: x.pass,
      })),
    },
    params: p.params || {},
    elapsed_ms: msSince(started),
  };
}

/** 把模型/文本声称的数值，逐条与 Node 实算结果核对。 */
function verifyClaims(llmClaims, kernelResults, geometry) {
  const claims = (llmClaims && Array.isArray(llmClaims.items)) ? llmClaims.items : [];
  if (!claims.length) return { total: 0, confirmed: [], corrected: [], unverified: [], note: '本次无模型声明值需要核对；全部结论仍来自 Node 实算。' };
  const first = kernelResults[0] || {};
  const resp = first.responses || {};
  const gm = (geometry && geometry.material) || {};
  const counts = (geometry && geometry.counts) || {};
  const computedMap = {
    deflection_mm: resp.deflection_mm,
    member_stress_MPa: resp.member_stress_MPa,
    top_sway_mm: resp.top_sway_mm,
    min_foot_FZ_N: resp.min_foot_FZ_N,
    pullout_capacity_N: resp.pullout_capacity_N,
    node_count: counts.nodes, bar_count: counts.bars,
    total_mass_g: gm.total_mass_g, screw_count: gm.screw_count,
  };
  const criteriaPass = {};
  ((first.criteria) || []).forEach(c => { criteriaPass[c.id] = c.pass; });
  const confirmed = [], corrected = [], unverified = [];
  claims.forEach(c => {
    const id = String(c.id || '');
    if (id.startsWith('C-') && criteriaPass[id] !== undefined) {
      const nodePass = criteriaPass[id];
      const claimPass = c.pass === undefined ? null : !!c.pass;
      (claimPass === null || claimPass === nodePass ? confirmed : corrected).push({
        id, kind: 'criterion', claim: claimPass, computed: nodePass,
        verdict: claimPass === null || claimPass === nodePass ? 'confirmed' : 'corrected',
        authority: 'server/kernel/engine.js · 六判据实算',
      });
      return;
    }
    if (Object.prototype.hasOwnProperty.call(computedMap, id) && computedMap[id] != null) {
      const cv = Number(computedMap[id]), lv = Number(c.value);
      const same = Number.isFinite(lv) && Math.abs(cv - lv) <= Math.max(1e-6, Math.abs(cv) * 0.02);
      (same ? confirmed : corrected).push({
        id, kind: 'numeric', claim: c.value, computed: cv,
        verdict: same ? 'confirmed' : 'corrected',
        authority: 'server/kernel/engine.js / server/design/towerGen.js 实算',
      });
      return;
    }
    unverified.push({ id, kind: 'unmapped', claim: c.value, verdict: 'unverified', note: '未找到对应的服务端实算结果，不进入最终结论' });
  });
  return {
    total: claims.length, confirmed, corrected, unverified,
    policy: '以 Node 实算为准；corrected 项已在最终输出中替换为实算值，unverified 项不进入结论。',
  };
}

/**
 * 主入口：强约束执行。
 * @param {Object} ctx {kernel, planTower, extracted, match, llmClaims}
 */
function enforce(ctx) {
  ctx = ctx || {};
  const kernel = ctx.kernel, planTower = ctx.planTower;
  if (!kernel || typeof kernel.solve !== 'function') return { ok: false, error: '缺少真实计算内核', computed_on: 'server' };
  const cases = loadcases.getCaseIds();   /* 数据驱动：读 reference/loadcases.json · 不写死 3 段 */
  const started = t0();
  /* 唯一几何口径：同一份 towerGen 结构既进求解、也进几何检查（不再 preset 600/400） */
  const planInfo = structureFromFields(ctx.extracted || {}, { rootDir: path.resolve(__dirname, '..', '..') });

  const kernelResults = [];
  const inputRejections = [];
  for (const lc of cases) {
    const input = buildSolveInput(ctx.extracted || {}, lc, planInfo);
    const r = runKernel(kernel, input);
    (input.rejected || []).forEach(x => inputRejections.push(Object.assign({ load_case: lc }, x)));
    kernelResults.push({ load_case: lc, input_provenance: input.provenance, input_rejections: input.rejected, frozen_defaults_used: input._frozen_defaults_used, validation: schema.validateInput(input), ...r });
  }
  /* 去重后的输入约束记录：同一字段在三级工况下只报一次 */
  const uniqueRejections = [];
  const seen = new Set();
  inputRejections.forEach(x => { const k = x.field + '|' + String(x.value); if (!seen.has(k)) { seen.add(k); uniqueRejections.push(x); } });
  const geometry = planTower ? runGeometry(planTower, planInfo) : { ok: false, error: 'planTower 未注入' };
  const claims = verifyClaims(ctx.llmClaims, kernelResults, geometry);

  const first = kernelResults[0] || {};
  const checks = geometry.checks || [];
  const gates = [];
  checks.forEach(c => gates.push({
    id: 'geometry:' + c.name, verdict: c.pass ? 'pass' : 'fail',
    statement: c.name + '：期望 ' + c.expect + '，实算 ' + c.actual,
    formula: c.formula, computed_on: 'server', authority: 'server/design/towerGen.js',
  }));
  ((first.criteria) || []).forEach(c => gates.push({
    id: 'criterion:' + c.id, verdict: c.pass ? 'pass' : 'fail',
    statement: c.name + '：R=' + c.ratio + '，' + (c.pass ? '通过' : '未通过'),
    formula: c.formula, inputs_trace: c.inputs_trace,
    computed_on: 'server', authority: 'server/kernel/engine.js',
  }));
  if (geometry.ok) gates.push({
    id: 'material:roots_limit', verdict: geometry.material.pass ? 'pass' : 'fail',
    statement: '材料排料根数上限：' + (geometry.material.rows || []).map(r => r.section + ' ' + r.roots_needed + '/' + r.roots_limit).join(' · '),
    computed_on: 'server', authority: 'server/design/towerGen.js',
  });
  gates.push({
    id: 'input:contract_gate', verdict: uniqueRejections.length ? 'rejected' : 'pass',
    statement: uniqueRejections.length
      ? '计算书抽取的 ' + uniqueRejections.length + ' 项不满足内核契约，已回退冻结值后再求解（见 input_rejections）'
      : '计算书抽取值全部满足内核契约，直接进入真实求解',
    detail: uniqueRejections,
    computed_on: 'server', authority: 'server/agent/constraint.js · 输入契约门',
  });

  /* 文本抽取值 vs 内核实算：只记录差异，不把文本值当结论 */
  const textVsComputed = [];
  const ex = ctx.extracted || {};
  if (Number.isFinite(Number(ex.tower_height_mm)) && geometry.ok) {
    const check = checks.find(c => c.name === '塔高');
    if (check) textVsComputed.push({
      item: '塔身总高', text_value: Number(ex.tower_height_mm), computed_value: check.actual,
      verdict: Math.abs(check.actual - Number(ex.tower_height_mm)) < 1e-6 ? 'consistent' : 'differs_node_wins',
    });
  }

  return {
    ok: true,
    computed_on: 'server',
    engine: 'server/kernel/engine.js',
    method: '直接刚度法空间刚架 / 桁架 + 六判据逐杆验算；不是文本分析、不是正则统计',
    python_online: false,
    python_note: '项目内 Python 内核仅作离线数值对照，不参与线上任何结论',
    solver: 'formula',
    /* V5 批次1 修 bug：fdoc 变量在重构后已不存在（原为冻结文档对象），此处只能如实回退默认值；
     * 真实冻结组以 /api/evidence/frozen（evidence_snapshot.json v3-mat-frozen-genmesh）为准。 */
    frozen_group: 'v1-frozen',
    elapsed_ms: msSince(started),
    cases: kernelResults,
    responses: first.responses || {},
    criteria: first.criteria || [],
    failure_sequence: first.failure_sequence || [],
    geometry,
    gates,
    input_rejections: uniqueRejections,
    claim_verification: claims,
    text_vs_computed: textVsComputed,
    correction_count: claims.corrected.length,
    unverified_count: claims.unverified.length,
    final_authority: '所有进入最终输出的数值与判据结论均来自本进程真实计算；模型归纳只影响范式措辞与候选项。',
    disclaimer: '求解基于冻结阈值组与未标定材料参考值，仅供流程与范式校验，不作为实物试验复现证据。',
  };
}

module.exports = {
  VERSION, enforce, buildSolveInput, runKernel, runGeometry, verifyClaims, caseValues,
};
