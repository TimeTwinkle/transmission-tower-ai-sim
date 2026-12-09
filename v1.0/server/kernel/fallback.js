/* fallback.js — 求解失败降级（E3 · §19.14 P2）
 * ---------------------------------------------------------------------
 * 定位：内核实算报错（奇异性 / 截面无效 / 越界）时，给用户明确提示 + 安全降级建议。
 * 红线：降级只"提示 + 安全建议"，绝不静默改用户输入值（不伪装实算）。
 *       越界/奇异 → 如实说"算不了 + 为什么"，不硬算。
 *
 * 零 IO/网络/DOM。纯函数，可单测。
 * =================================================================== */
'use strict';

const VERSION = '2026-11-30.1';

/* 错误码 → 降级动作 + 用户提示 */
const FALLBACKS = {
  singular: {
    action: 'none', // 奇异性不能自动降级（约束不足是模型问题）
    user_hint: '刚度矩阵奇异：固定点不足或共线。请检查柱脚（≥3 不共线）后重算。',
    recoverable: false,
  },
  invalid_section: {
    action: 'none',
    user_hint: '截面几何无效（I≤0 或尺寸非法）。请检查截面尺寸 / 壁厚后重算。',
    recoverable: false,
  },
  out_of_range: {
    action: 'clamp', // 越界值可给"收敛建议"，但不静默改
    user_hint: '参数超出可计算范围。建议调整到有效区间后重算（不自动改值）。',
    recoverable: true,
  },
  topology: {
    action: 'none',
    user_hint: '网格拓扑不健全（悬空杆 / 孤立子图 / 固定不足）。请修复画布后重算。',
    recoverable: false,
  },
  material_missing: {
    action: 'none',
    user_hint: '缺材料参数（E/强度未给）。请填写材料后重算。',
    recoverable: false,
  },
  unknown: {
    action: 'none',
    user_hint: '求解失败（原因未分类）。请核对输入后重试。',
    recoverable: false,
  },
};

/**
 * 求解失败 → 降级决策。
 * @param {Object} err  内核错误 { code?, message?, detail? }
 * @returns {{recovered: boolean, code, action, user_hint, detail, note}}
 *   recovered=true 仅当"可安全继续"（当前口径：无 · 求解失败一律需用户介入）
 *   action：建议动作（none/clamp）· 实际是否执行由调用方决定（默认不静默执行）
 */
function onSolveFail(err) {
  const e = err || {};
  const code = e.code || 'unknown';
  const fb = FALLBACKS[code] || FALLBACKS.unknown;
  return {
    recovered: false, // 求解失败 = 本次无结果 · 需用户介入（不假装算通）
    code,
    action: fb.action,
    user_hint: fb.user_hint,
    recoverable: fb.recoverable,
    detail: e.detail || e.message || null,
    note: '本次求解未产生结果。' + (fb.recoverable ? '可调整参数后重试。' : '需人工介入。'),
  };
}

module.exports = { VERSION, FALLBACKS, onSolveFail };
