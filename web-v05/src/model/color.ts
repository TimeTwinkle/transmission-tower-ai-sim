/* 工程连续色标：蓝(低) → 青 → 绿 → 琥珀 → 红(高)
 * 单一真源：Canvas2D / Canvas3D / 图例都从这里取色，避免画布与图例各写一套。 */
export type ColorStop = { t: number; hex: string; rgb: [number, number, number] };

const STOP_HEX = ['#2563eb', '#06b6d4', '#22c55e', '#f59e0b', '#dc2626'];

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

export const COLOR_STOPS: ColorStop[] = STOP_HEX.map((hex, i) => ({
  t: i / (STOP_HEX.length - 1),
  hex,
  rgb: hexToRgb(hex),
}));

export const COLOR_GRADIENT_CSS = `linear-gradient(90deg, ${STOP_HEX.join(', ')})`;

function clamp01(t: number) {
  return Number.isFinite(t) ? Math.max(0, Math.min(1, t)) : 0;
}

function sample(t: number): [number, number, number] {
  const x = clamp01(t);
  for (let i = 0; i < COLOR_STOPS.length - 1; i++) {
    const a = COLOR_STOPS[i];
    const b = COLOR_STOPS[i + 1];
    if (x <= b.t) {
      const k = (x - a.t) / Math.max(b.t - a.t, 1e-9);
      return [
        a.rgb[0] + (b.rgb[0] - a.rgb[0]) * k,
        a.rgb[1] + (b.rgb[1] - a.rgb[1]) * k,
        a.rgb[2] + (b.rgb[2] - a.rgb[2]) * k,
      ];
    }
  }
  return COLOR_STOPS[COLOR_STOPS.length - 1].rgb;
}

/** t ∈ [0,1] → rgb() 字符串 */
export function heat(t: number): string {
  const [r, g, b] = sample(t);
  return `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`;
}

/** t ∈ [0,1] → 0xRRGGBB */
export function heatHex(t: number): number {
  const [r, g, b] = sample(t);
  return (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(b);
}

/** 把实际值按 [min,max] 归一到 t ∈ [0,1]（min==max 时取中值，不编造范围） */
export function normalizeValue(v: number, range?: { min: number; max: number } | null): number {
  if (!Number.isFinite(v) || !range) return 0.5;
  const span = range.max - range.min;
  if (!(span > 1e-12)) return 0.5;
  return clamp01((v - range.min) / span);
}

/** 色标曲线：线性或 √ 拉伸（位移合量分布高度偏态时用 √，图例同步标注，不改真实数值范围） */
export function valueToT(v: number, range?: { min: number; max: number } | null, curve: 'linear' | 'sqrt' = 'linear'): number {
  const n = normalizeValue(v, range);
  return curve === 'sqrt' ? Math.sqrt(n) : n;
}

/** 图例刻度：t → 对应真实值（与 valueToT 互逆，用于标注非线性色标） */
export function tToValue(t: number, range: { min: number; max: number }, curve: 'linear' | 'sqrt' = 'linear'): number {
  const x = clamp01(t);
  const span = range.max - range.min;
  const n = curve === 'sqrt' ? x * x : x;
  return range.min + span * n;
}
