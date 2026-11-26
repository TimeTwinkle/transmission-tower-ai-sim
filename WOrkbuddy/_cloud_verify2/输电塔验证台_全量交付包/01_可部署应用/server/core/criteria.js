/* criteria.js — 六条失效判据，移植自 core/criteria.py。
 * 支持 criteria_config 覆盖阈值（平台开放通用：用户自行声明阈值→系统据此判定）。
 * 纯函数。
 */
'use strict';
const { CRITERIA_DEFS, ASSUMPTIONS, SECTIONS, FIXED_ENVELOPE, MATERIAL_REFERENCE } = require('./schema');

function round(x, n = 4) { const p = 10 ** n; return Math.round(x * p) / p; }

function evaluateCriteria(model, resp, params, mat, criteriaConfig) {
  const cfg = criteriaConfig || {};
  const sec = SECTIONS[model.bars[0].section_id];
  const tensile = Number(mat.tensile_MPa ?? MATERIAL_REFERENCE.tensile_MPa);
  const compressive = Number(mat.compressive_MPa ?? MATERIAL_REFERENCE.compressive_MPa);
  const E = Number(mat.E_GPa ?? MATERIAL_REFERENCE.E_GPa) * 1000.0;
  const screws = parseInt((params.structure.design_variables || {}).screw_count || cfg.screw_count || 0, 10);

  // C-1 柱脚脱开
  const pulloutPer = cfg.screw_pullout_N ?? ASSUMPTIONS.screw_pullout_N;
  const pulloutCap = screws * pulloutPer;
  const uplift = Math.max(0, -resp.min_foot_FZ_N);
  const c1 = pulloutCap > 0 ? uplift / pulloutCap : (uplift > 0 ? 1.0 : 0.0);

  // C-2 强度超限
  const sig = resp.max_abs_stress_MPa;
  const c2 = Math.max(tensile > 0 ? sig / tensile : 9.9,
                      compressive > 0 ? sig / compressive : 9.9);

  // C-3 压杆失稳：最长杆 L/i，欧拉 σcr=π²E/λ²
  const slendernessMax = cfg.slenderness_max ?? ASSUMPTIONS.slenderness_max;
  const lamMax = Math.max(0, ...model.bars.map(b => b.L_mm / Math.sqrt(sec.I_min_mm4 / sec.A_mm2)));
  const sigmaCr = lamMax > 0 ? Math.PI ** 2 * E / (lamMax ** 2) : 0;
  const compStress = Math.abs(resp.max_compression_N) / sec.A_mm2;
  const c3 = Math.max(lamMax / slendernessMax, sigmaCr > 0 ? compStress / sigmaCr : 9.9);

  // C-4 整体倾覆
  const fsMin = cfg.overturn_FS_min ?? ASSUMPTIONS.overturn_FS_min;
  const down = Math.max(resp.max_foot_FZ_N, 0);
  const fs = down / (uplift > 1e-9 ? uplift : (1e-9 * 1e9)); // up>0 才有意义
  const up = uplift;
  const fsReal = up > 1e-9 ? down / up : 99.0;
  const c4 = fsMin / fsReal;

  // C-5 横担挠度：H/250（口径可覆盖）
  const ratioDen = cfg.deflection_ratio_den ?? 250;
  const allow = FIXED_ENVELOPE.tower_height_mm / ratioDen;
  const c5 = allow > 0 ? resp.max_hang_deflection_mm / allow : 9.9;

  // C-6 胶接不足
  const glueCap = (cfg.glue_shear_MPa ?? ASSUMPTIONS.glue_shear_MPa) *
                  (cfg.glue_area_mm2 ?? ASSUMPTIONS.glue_area_mm2);
  const demand = Math.max(0, ...resp.member_forces.map(bf => Math.abs(bf.N_N)));
  const c6 = glueCap > 0 ? demand / glueCap : 9.9;

  const ratios = [c1, c2, c3, c4, c5, c6];
  const terms = require('./terms');
  return CRITERIA_DEFS.map((d, i) => {
    const r = ratios[i];
    const label = terms.CRITERIA_LABELS[d.id] || {};
    return { id: d.id, name: label.name || d.name, mechanism: label.mechanism || '',
             pass: r <= 1.0, margin: round(1.0 - r), ratio: round(r),
             threshold_source: d.threshold_source,
             threshold_overridden: (Object.keys(cfg).length > 0) };
  });
}

function failureSequence(criteria) {
  return [...criteria].sort((a, b) => a.margin - b.margin).map(c => c.id);
}

module.exports = { evaluateCriteria, failureSequence };
