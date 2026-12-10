/* server/param/extract-context.js — L1 抽取上下文组装（双端 extract-vision 的赛题侧注入数据）
 * ---------------------------------------------------------------------
 * 分层提示词的 L1 层数据源（契约见 shared/extract-vision-prompt.js#buildSystemPrompt）：
 *   · 截面目录   ← reference/sections.json（含 not_provided 标记）
 *   · 材料体系   ← reference/materials.json（E/ρ/σ 参考值 + system 标识）
 *   · 赛题包络   ← cases/<caseId>/values.json（当前案例 envelope，取目录内最新 case）
 *   · 预计算算例 ← 由包络底宽/顶宽/塔高现算 (底−顶)/(2×塔高)（算术锚点，防 LLM 重算漂移）
 *   · 设计基准   ← values.json design_values（section_id/screw_count，ASSUMPTION 标注）
 *   · 荷载工况   ← cases/<caseId>/load_cases.json（三级参考值，确定性核对基线）
 * 换赛题 = 换 reference/* 与 cases/*（前一阶段成果），本文件与 L0 契约零改动。
 * 任一源缺失 → 对应层缺省，纯 L0 通用契约照常工作，不猜值。
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');

function readJson(root, p) {
  try { return JSON.parse(fs.readFileSync(path.join(root, p), 'utf8')); } catch { return null; }
}

/**
 * @param {string} root 项目根（含 server/data/）
 * @param {string} [caseId] 指定案例目录名；缺省取 server/data/cases/ 下最新（按 mtime）
 * @returns {object|null} 供 shared/extract-vision-prompt.js#buildSystemPrompt 的 ctx；全缺时 null
 */
function buildExtractContext(root, caseId) {
  const secs = readJson(root, 'server/data/reference/sections.json');
  const mats = readJson(root, 'server/data/reference/materials.json');
  let caseDir = caseId ? path.join(root, 'server', 'data', 'cases', caseId) : null;
  if (!caseDir) {
    let names = [];
    try {
      names = fs.readdirSync(path.join(root, 'server', 'data', 'cases'))
        .filter((n) => fs.statSync(path.join(root, 'server', 'data', 'cases', n)).isDirectory());
    } catch { names = []; }
    if (names.length) {
      names = names.map((n) => ({ n, m: fs.statSync(path.join(root, 'server', 'data', 'cases', n)).mtimeMs }));
      names.sort((a, b) => b.m - a.m);
      caseDir = path.join(root, 'server', 'data', 'cases', names[0].n);
      caseId = names[0].n;
    }
  }
  const vals = caseId ? readJson(root, 'server/data/cases/' + caseId + '/values.json') : null;

  const ctx = {};
  if (mats && mats.reference) {
    const r = mats.reference;
    ctx.material_system = r.system || null;
    ctx.material_ref = {
      E_GPa: r.E_GPa, density_g_cm3: r.density_g_cm3,
      tensile_MPa: r.tensile_MPa, compressive_MPa: r.compressive_MPa,
    };
  }
  if (secs && Array.isArray(secs.sections)) {
    const notProv = new Set(Array.isArray(secs.not_provided) ? secs.not_provided : []);
    ctx.sections = secs.sections.map((s) => ({
      id: s.id,
      provided: !notProv.has(s.id),
      label: [s.b_mm != null ? s.b_mm + 'x' + (s.h_mm != null ? s.h_mm : '') : null, s.source || s.note].filter(Boolean).join(' '),
    }));
  }
  if (vals && vals.envelope) {
    ctx.envelope = vals.envelope;
    ctx.case_id = caseId;
  }
  /* 设计基准值（前一阶段成果：赛题原设计取值，ASSUMPTION 标注——LLM 读到即填，读不到照抄并标推断） */
  if (vals && vals.design_values) {
    const dv = vals.design_values;
    ctx.design_suggestion = {
      section_id: dv.section_id != null ? dv.section_id : null,
      screw_count: dv.screw_count != null ? dv.screw_count : null,
      note: (dv._derivation && (dv._derivation.section_id || dv._derivation.screw_count)) || null,
    };
    Object.keys(ctx.design_suggestion).forEach((k) => { if (ctx.design_suggestion[k] == null) delete ctx.design_suggestion[k]; });
    if (!Object.keys(ctx.design_suggestion).length) delete ctx.design_suggestion;
  }
  /* 三级荷载工况参考值（cases/<caseId>/load_cases.json；确定性核对基线） */
  const loadCases = caseId ? readJson(root, 'server/data/cases/' + caseId + '/load_cases.json') : null;
  if (loadCases && Array.isArray(loadCases.load_cases) && loadCases.load_cases.length) {
    ctx.load_cases = loadCases.load_cases;
  }
  /* 预计算算例（确定性算术锚点）：赛题实际尺寸 + 一组对照 */
  const B = vals && vals.envelope && Array.isArray(vals.envelope.base_mm) ? Number(vals.envelope.base_mm[0]) : NaN;
  const T = vals && vals.envelope && Array.isArray(vals.envelope.top_mm) ? Number(vals.envelope.top_mm[0]) : NaN;
  const H = vals && vals.envelope ? Number(vals.envelope.tower_height_mm) : NaN;
  const ex = [];
  if (Number.isFinite(B) && Number.isFinite(T) && Number.isFinite(H) && H > 0 && B > T > 0) {
    ex.push({ label: '赛题实际尺寸（底' + B + ' / 顶' + T + ' / 塔高' + H + '）的 taper_ratio 预计算', value: +((B - T) / (2 * H)).toFixed(4) });
    ex.push({ label: '对照（底400 / 顶50 / 塔高600）的 taper_ratio 预计算', value: 0.2917 });
  }
  if (ex.length) ctx.precomputed = ex;

  return (Object.keys(ctx).length ? ctx : null);
}

module.exports = { buildExtractContext };
