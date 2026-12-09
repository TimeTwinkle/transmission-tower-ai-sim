/* 图纸测量结果：左边看叠加框，右边看毫米实测与建议参数。
 * 所有数值都来自像素分割 + 塔高锚定，可以逐项对照，不猜。 */
import { useEffect, useRef } from 'react';
import type { DrawingMeasure } from '../services/drawing';

export type DrawingSuggestion = { taper_ratio: number; arm_overhang_mm: number; note: string };

export default function DrawingPanel({
  measure, previewUrl, suggestion, currentTaper, currentOverhang, onAdopt, onClose,
}: {
  measure: DrawingMeasure;
  previewUrl: string;
  suggestion: DrawingSuggestion | null;
  currentTaper: number;
  currentOverhang: number;
  onAdopt: () => void;
  onClose: () => void;
}) {
  const cvRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const cv = cvRef.current;
    if (!cv) return;
    const img = new Image();
    img.onload = () => {
      const maxW = 460;
      const scale = Math.min(1, maxW / img.naturalWidth);
      const w = Math.round(img.naturalWidth * scale);
      const h = Math.round(img.naturalHeight * scale);
      cv.width = w;
      cv.height = h;
      const ctx = cv.getContext('2d')!;
      ctx.drawImage(img, 0, 0, w, h);
      const k = w / measure.pxW;
      const drawBox = (b: { x0: number; y0: number; x1: number; y1: number }, color: string) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.strokeRect(b.x0 * k, b.y0 * k, (b.x1 - b.x0) * k, (b.y1 - b.y0) * k);
      };
      drawBox(measure.boxes.yellow, '#22c55e');
      if (measure.boxes.green) drawBox(measure.boxes.green, '#f59e0b');
    };
    img.src = previewUrl;
  }, [previewUrl, measure]);

  const rows: Array<[string, number, number | null, string]> = [
    ['塔高', measure.px.height, measure.mm?.height ?? null, '锚定基准'],
    ['底宽', measure.px.base, measure.mm?.base ?? null, '底部 3% 行带宽'],
    ['顶宽', measure.px.top, measure.mm?.top ?? null, '顶部 3% 行带宽'],
    ['横担总长', measure.px.armSpan, measure.mm?.armSpan ?? null, '绿色色块横向跨度'],
    ['横担离地', measure.px.armZ, measure.mm?.armZ ?? null, '绿色底边到塔底'],
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-6 backdrop-blur-sm">
      <div className="flex max-h-[88vh] w-full max-w-[1000px] flex-col overflow-hidden rounded-2xl bg-white shadow-lift">
        <div className="flex items-center gap-3 border-b border-hairline px-5 py-3.5">
          <div>
            <div className="text-[15px] font-semibold tracking-tight">图纸像素测量</div>
            <div className="mt-0.5 text-[11.5px] text-faint">
              第 {measure.page} 页 · 黄色塔身 {measure.score} 像素 · 锚定
              {measure.anchor === 'extracted'
                ? ` 塔高 ${measure.anchorHeightMm}mm${measure.anchorBaseMm ? ` / 底宽 ${measure.anchorBaseMm}mm` : ''}`
                : '未锚定（仅比例）'}
            </div>
          </div>
          <button onClick={onClose} className="ml-auto rounded-lg px-3 py-1.5 text-[12.5px] text-sub transition hover:bg-canvas">
            关闭
          </button>
        </div>

        <div className="thin-scroll flex min-h-0 flex-1 gap-6 overflow-y-auto p-5">
          <div className="shrink-0">
            <canvas ref={cvRef} className="rounded-xl border border-hairline" />
            <div className="mt-2 flex items-center gap-4 text-[10.5px] text-faint">
              <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-sm bg-emerald-500" />塔身包络</span>
              <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-sm bg-amber-500" />横担</span>
            </div>
          </div>

          <div className="min-w-0 flex-1">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="text-[11px] text-faint">
                  <th className="px-2 py-1.5 font-medium">项</th>
                  <th className="px-2 py-1.5 font-medium">像素</th>
                  <th className="px-2 py-1.5 font-medium">毫米</th>
                  <th className="px-2 py-1.5 font-medium">依据</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(([k, p, mm, basis]) => (
                  <tr key={k} className="border-t border-hairline">
                    <td className="px-2 py-2 text-[12.5px] text-ink">{k}</td>
                    <td className="px-2 py-2 font-mono text-[12px] text-sub">{p}</td>
                    <td className="px-2 py-2 font-mono text-[12.5px] font-semibold text-ink">{mm ?? '—'}</td>
                    <td className="px-2 py-2 text-[10.5px] text-faint">{basis}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="mt-4 rounded-xl border border-hairline bg-canvas p-3">
              <div className="text-[11px] font-semibold text-faint">比例（不依赖锚定）</div>
              <div className="mt-1.5 grid grid-cols-2 gap-1.5 text-[11.5px] text-sub">
                <div>收分比 <b className="font-mono text-ink">{measure.ratios.taper}</b></div>
                <div>顶/底 <b className="font-mono text-ink">{measure.ratios.topOverBase}</b></div>
                <div>横担/底宽 <b className="font-mono text-ink">{measure.ratios.armSpanOverBase}</b></div>
                <div>横担高/塔高 <b className="font-mono text-ink">{measure.ratios.armZOverHeight}</b></div>
              </div>
            </div>

            {measure.scaleXY && measure.scaleXY.mismatch > 0.05 && (
              <div className="mt-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-[11px] leading-relaxed text-amber-800">
                图纸横纵向比例不一致：横向 {measure.scaleXY.kx.toFixed(3)}、纵向 {measure.scaleXY.ky.toFixed(3)}（差 {(measure.scaleXY.mismatch * 100).toFixed(1)}%）。
                说明这张图不是等比例绘制，已分别按底宽（横）与塔高（纵）锚定，不把插图当实测尺寸。
              </div>
            )}

            {suggestion ? (
              <div className="mt-3 rounded-xl border border-action/25 bg-actionSoft p-3">
                <div className="text-[11px] font-semibold text-action">建议内核参数</div>
                <div className="mt-1.5 space-y-1 text-[12px] text-ink">
                  <div>收分比：<b className="font-mono">{currentTaper}</b> → <b className="font-mono text-action">{suggestion.taper_ratio}</b></div>
                  <div>横担悬挑：<b className="font-mono">{currentOverhang}</b> → <b className="font-mono text-action">{suggestion.arm_overhang_mm} mm</b></div>
                </div>
                <p className="mt-1.5 text-[10.5px] leading-relaxed text-sub">{suggestion.note}</p>
              </div>
            ) : (
              <div className="mt-3 rounded-xl border border-hairline bg-canvas p-3 text-[11.5px] text-sub">
                缺塔高锚定值，只能给比例；请先完成文字抽取（提供塔高）再测。
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 border-t border-hairline px-5 py-3">
          <span className="text-[11.5px] text-faint">采用后按图纸实测值重建结构并实算。</span>
          <div className="ml-auto flex gap-2">
            <button onClick={onClose} className="rounded-lg border border-line px-3.5 py-1.5 text-[12.5px] text-sub transition hover:border-ink/30 hover:text-ink">
              关闭
            </button>
            <button
              onClick={onAdopt}
              disabled={!suggestion}
              className="rounded-lg bg-action px-4 py-1.5 text-[12.5px] font-semibold text-white transition hover:bg-actionHover disabled:opacity-50"
            >
              采用图纸实测
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
