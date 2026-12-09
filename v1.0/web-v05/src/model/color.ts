/* 结果着色：应力 / 位移 → 颜色。蓝(低) → 黄(中) → 红(高)。 */
function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}
function rgb(r: number, g: number, b: number) {
  return `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`;
}

/** t ∈ [0,1] */
export function heat(t: number): string {
  const x = Math.max(0, Math.min(1, t));
  if (x < 0.5) {
    const k = x / 0.5;
    return rgb(lerp(56, 245, k), lerp(189, 158, k), lerp(248, 11, k)); // 蓝 → 黄
  }
  const k = (x - 0.5) / 0.5;
  return rgb(lerp(245, 239, k), lerp(158, 68, k), lerp(11, 68, k)); // 黄 → 红
}

export function heatHex(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  const [r, g, b] = x < 0.5
    ? [lerp(56, 245, x / 0.5), lerp(189, 158, x / 0.5), lerp(248, 11, x / 0.5)]
    : [lerp(245, 239, (x - 0.5) / 0.5), lerp(158, 68, (x - 0.5) / 0.5), lerp(11, 68, (x - 0.5) / 0.5)];
  return (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(b);
}
