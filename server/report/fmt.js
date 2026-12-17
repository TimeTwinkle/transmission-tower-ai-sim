/* server/report/fmt.js — 计算书显示口径（与 web-v05/src/model/format.ts 同规则）
 *   位移 / 应力 / 比值：固定 3 位小数
 *   长度 / 坐标：默认 1 位小数去尾
 *   力（N）/ 质量 / 材料参数：2 位小数去尾
 * 只影响显示，不改内核原始数值。 */
'use strict';

function numOf(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
function fixed(v, digits) {
  const n = numOf(v);
  return n == null ? '—' : n.toFixed(digits);
}
function trimmed(v, digits) {
  const n = numOf(v);
  if (n == null) return '—';
  const s = n.toFixed(digits);
  return s.replace(/\.?0+$/, '') || '0';
}
module.exports = {
  fmtDisp: (v) => fixed(v, 3),
  fmtStress: (v) => fixed(v, 3),
  fmtRatio: (v) => fixed(v, 3),
  fmtLen: (v) => trimmed(v, 1),
  fmtForce: (v) => trimmed(v, 2),
  fmtMass: (v) => trimmed(v, 2),
  fmtMat: (v) => trimmed(v, 2),
  fmtFixed: fixed,
  fmtPlain: trimmed,
};
