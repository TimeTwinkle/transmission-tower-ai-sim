/* linalg.js — 纯 JS 稠密线性代数：替代 numpy 的矩阵运算与求解。
 * 零依赖、纯函数。用于空间桁架/刚架直接刚度法。
 * 高斯-约当消元 + 部分主元选择（partial pivoting），数值稳定。
 */
'use strict';

/** 零矩阵 m×n */
function zeros(m, n = m) {
  return Array.from({ length: m }, () => new Float64Array(n));
}

/** 单位矩阵 n×n */
function eye(n, scale = 1) {
  const a = zeros(n);
  for (let i = 0; i < n; i++) a[i][i] = scale;
  return a;
}

/** trace */
function trace(a) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i][i];
  return s;
}

/** 矩阵乘 a(m×k) · b(k×n) → m×n */
function matmul(a, b) {
  const m = a.length, k = b.length, n = b[0].length;
  const c = zeros(m, n);
  for (let i = 0; i < m; i++) {
    for (let p = 0; p < k; p++) {
      const aip = a[i][p];
      if (aip === 0) continue;
      const bp = b[p];
      const ci = c[i];
      for (let j = 0; j < n; j++) ci[j] += aip * bp[j];
    }
  }
  return c;
}

/** 转置 a(m×n) → n×m */
function transpose(a) {
  const m = a.length, n = a[0].length;
  const t = zeros(n, m);
  for (let i = 0; i < m; i++)
    for (let j = 0; j < n; j++) t[j][i] = a[i][j];
  return t;
}

/** 提取子矩阵 A[rows][cols] → r×c */
function submatrix(a, rows, cols) {
  const r = rows.length, c = cols.length;
  const out = zeros(r, c);
  for (let i = 0; i < r; i++)
    for (let j = 0; j < c; j++) out[i][j] = a[rows[i]][cols[j]];
  return out;
}

/** 向量点积 */
function dot(u, v) {
  let s = 0;
  for (let i = 0; i < u.length; i++) s += u[i] * v[i];
  return s;
}

/** 三维叉积 */
function cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1],
          a[2] * b[0] - a[0] * b[2],
          a[0] * b[1] - a[1] * b[0]];
}

/** 向量范数（欧氏） */
function norm(v) {
  let s = 0;
  for (let i = 0; i < v.length; i++) s += v[i] * v[i];
  return Math.sqrt(s);
}

/** 解 Ax=b（部分主元高斯消元）。A 会被复制，不改原矩阵。
 * b 为一维数组或 Float64Array。返回解向量 Float64Array。
 * 奇异或近奇异时抛错。
 */
function solve(A, b) {
  const n = b.length;
  // 复制 A 与 b
  const a = Array.from({ length: n }, (_, i) => Float64Array.from(A[i]));
  const x = Float64Array.from(b);
  // 尺度向量用于主元比较（各行最大绝对值）
  const scale = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let mx = 0;
    for (let j = 0; j < n; j++) mx = Math.max(mx, Math.abs(a[i][j]));
    scale[i] = mx;
  }
  // 前向消元
  for (let col = 0; col < n - 1; col++) {
    // 选主元：|a[i][col]|/scale[i] 最大
    let pivot = col, best = -1;
    for (let i = col; i < n; i++) {
      if (scale[i] === 0) continue;
      const ratio = Math.abs(a[i][col]) / scale[i];
      if (ratio > best) { best = ratio; pivot = i; }
    }
    if (best < 1e-14) throw new Error(`矩阵近奇异（列 ${col} 主元过小），无法求解`);
    if (pivot !== col) {
      const t = a[pivot]; a[pivot] = a[col]; a[col] = t;
      const tb = x[pivot]; x[pivot] = x[col]; x[col] = tb;
      const ts = scale[pivot]; scale[pivot] = scale[col]; scale[col] = ts;
    }
    const apc = a[col][col];
    for (let i = col + 1; i < n; i++) {
      if (a[i][col] === 0) continue;
      const f = a[i][col] / apc;
      a[i][col] = 0;
      for (let j = col + 1; j < n; j++) a[i][j] -= f * a[col][j];
      x[i] -= f * x[col];
    }
  }
  if (Math.abs(a[n - 1][n - 1]) < 1e-14)
    throw new Error('矩阵奇异（末主元为零），无法求解');
  // 回代
  for (let i = n - 1; i >= 0; i--) {
    let s = x[i];
    for (let j = i + 1; j < n; j++) s -= a[i][j] * x[j];
    x[i] = s / a[i][i];
  }
  return x;
}

module.exports = { zeros, eye, trace, matmul, transpose, submatrix,
                   dot, cross, norm, solve };
