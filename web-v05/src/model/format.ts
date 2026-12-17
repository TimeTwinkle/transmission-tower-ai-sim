/* 全站数值显示口径（唯一真源 · 只影响显示，不改内核原始值）
 *   位移 / 应力 / 比值：固定 3 位小数（0.965 / 3.417 / 3.179）
 *   长度 / 坐标：默认 1 位小数，整数去尾（203.1 / 600）
 *   力（N）：2 位小数去尾（20.53 / 800）
 *   质量（kg / g）、模量等：2 位小数去尾
 * 任何页面 / 导出件不得再各自 toFixed 成 4~6 位。 */
export const isFiniteNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function fixed(v: unknown, digits: number): string {
  if (!isFiniteNum(v)) return '—';
  return v.toFixed(digits);
}

function trimmed(v: unknown, digits: number): string {
  if (!isFiniteNum(v)) return '—';
  const s = v.toFixed(digits);
  return s.replace(/\.?0+$/, '') || '0';
}

/** 位移（mm）· 固定 3 位 */
export const fmtDisp = (v: unknown): string => fixed(v, 3);
/** 应力（MPa）· 固定 3 位 */
export const fmtStress = (v: unknown): string => fixed(v, 3);
/** 判据比值（—）· 固定 3 位 */
export const fmtRatio = (v: unknown): string => fixed(v, 3);
/** 长度 / 坐标（mm）· 默认 1 位，整数去尾 */
export const fmtLen = (v: unknown): string => trimmed(v, 1);
/** 力（N）· 2 位去尾 */
export const fmtForce = (v: unknown): string => trimmed(v, 2);
/** 质量 / 荷载（kg、g）· 2 位去尾 */
export const fmtMass = (v: unknown): string => trimmed(v, 2);
/** 模量 / 密度等材料参数 · 2 位去尾 */
export const fmtMat = (v: unknown): string => trimmed(v, 2);
/** 通用：指定小数位（固定位） */
export const fmtFixed = (v: unknown, digits = 3): string => fixed(v, digits);
/** 通用：最多 digits 位并去尾（用于命令面板搜索串、次要提示） */
export const fmtPlain = (v: unknown, digits = 3): string => trimmed(v, digits);
/** 带单位：无效值返回占位符 */
export const withUnit = (v: unknown, fmt: (x: unknown) => string, unit: string, dash = '—'): string => {
  const s = fmt(v);
  return s === dash ? dash : `${s} ${unit}`;
};
