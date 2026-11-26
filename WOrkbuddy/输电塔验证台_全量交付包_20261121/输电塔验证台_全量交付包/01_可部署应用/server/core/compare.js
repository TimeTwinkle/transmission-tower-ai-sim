/* compare.js — 双维度对照 + 误差三分类，移植自 core/compare.py。
 * 维度A（桁架）↔ 维度B（刚架）；实测列恒空（物理实验层未执行），不编造实测值。
 * 纯函数。
 */
'use strict';
function round(x, n = 5) { const p = 10 ** n; return Math.round(x * p) / p; }

const DEVIATION_HEADER = ['部位', '量', '简化模型', '有限元', '实测',
  '相对误差', '误差分类（形式/标定/离散）', '误差定位结论', '是否过阈（5%/10%）'];
const NOT_MEASURED = '物理实验层未执行';

function locate(part, rel) {
  if (rel <= 0.05) return '两维度一致，误差在熟悉工况 5% 内';
  if (part === '挂点挠度') return '简化桁架忽略横担弯曲与连接刚度，挠度偏小；回查连接刚度与二阶效应';
  if (part === '杆件应力') return '刚架含弯曲应力，简化桁架仅轴力；差异集中在受弯节点';
  if (part === '柱脚反力') return '上拔力差异源于刚架柱脚固结弯矩重分布';
  return '侧移差异源于剪切变形与连接刚度未计入简化模型';
}

function compareDimensions(respA, respB) {
  const items = [
    ['挂点挠度', 'deflection_mm', respA.max_hang_deflection_mm, respB.max_hang_deflection_mm],
    ['杆件应力', 'member_stress_MPa', respA.max_abs_stress_MPa, respB.max_abs_stress_MPa],
    ['柱脚反力', 'support_reaction_N', Math.abs(respA.min_foot_FZ_N), Math.abs(respB.min_foot_FZ_N)],
    ['塔顶侧移', 'top_sway_mm', respA.top_sway_mm, respB.top_sway_mm],
  ];
  const rows = items.map(([part, qty, va, vb]) => {
    const rel = Math.abs(vb) > 1e-9 ? Math.abs(va - vb) / Math.abs(vb)
                                    : (Math.abs(va) < 1e-9 ? 0 : 9.9);
    return {
      部位: part, 量: qty, 简化模型: round(va), 有限元: round(vb), 实测: '',
      相对误差: round(rel),
      '误差分类（形式/标定/离散）': '模型形式（连接刚度/弯曲自由度）',
      误差定位结论: locate(part, rel),
      '是否过阈（5%/10%）': rel > 0.10 ? '过阈' : (rel > 0.05 ? '边缘' : '通过'),
    };
  });
  return { rows, max_rel_error: Math.max(0, ...rows.map(r => r.相对误差)) };
}

function errorBudget(relModelForm, valueKind) {
  const calibration = valueKind === 'reference'
    ? '未量化（material.value_kind=reference，材料未抽样标定）' : 0.05;
  const discretization = '未量化（本版未做网格加密对照）';
  const numeric = [relModelForm, typeof calibration === 'number' ? calibration : 0, 0];
  return {
    error_budget: {
      model_form: round(relModelForm), calibration, discretization,
    },
    max_error: round(Math.max(...numeric)),
  };
}

module.exports = { DEVIATION_HEADER, NOT_MEASURED, compareDimensions, errorBudget };
