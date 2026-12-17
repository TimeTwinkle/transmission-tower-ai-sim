/* ViewCube —— 画布右上角导航立方体（浅色现代底）
 * 工程软件（MIDAS / SkyCiv / Tekla）的固定位置在视口右上；点击面切换标准视角。
 * 纯 CSS 3D，不引入 three.js 依赖，不干扰画布事件（容器 pointer-events-none，只有面可点）。
 */
export type ViewPresetKey = 'iso' | 'front' | 'side' | 'top';

const FACES: { key: string; label: string; preset: ViewPresetKey; t: string }[] = [
  { key: 'top', label: '顶', preset: 'top', t: 'translateZ(23px)' },
  { key: 'front', label: '前', preset: 'front', t: 'rotateX(-90deg) translateZ(23px)' },
  { key: 'right', label: '右', preset: 'side', t: 'rotateY(90deg) translateZ(23px)' },
  { key: 'left', label: '左', preset: 'side', t: 'rotateY(-90deg) translateZ(23px)' },
  { key: 'back', label: '后', preset: 'iso', t: 'rotateY(180deg) translateZ(23px)' },
  { key: 'bottom', label: '底', preset: 'top', t: 'rotateX(90deg) translateZ(23px)' },
];

export default function ViewCube({ onPick, current }: { onPick: (p: ViewPresetKey) => void; current: ViewPresetKey }) {
  return (
    <div className="pointer-events-none absolute right-3 top-3 z-20 flex flex-col items-center gap-2">
      <div style={{ perspective: '280px' }} className="pointer-events-auto">
        <div
          className="relative"
          style={{ width: 46, height: 46, transformStyle: 'preserve-3d', transform: 'rotateX(-22deg) rotateY(-38deg)' }}
        >
          {FACES.map((f) => (
            <button
              key={f.key}
              onClick={() => onPick(f.preset)}
              title={`${f.label}视图`}
              style={{ transform: f.t, width: 46, height: 46, position: 'absolute', backfaceVisibility: 'hidden' }}
              className={`grid place-items-center border text-[13px] tracking-wide transition ${
                current === f.preset
                  ? 'border-action/60 bg-actionSoft text-action'
                  : 'border-line bg-white/85 text-sub hover:bg-white hover:text-ink'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>
      <button
        onClick={() => onPick('iso')}
        className="pointer-events-auto rounded-md border border-hairline bg-white/85 px-2 py-1 text-[12px] text-sub shadow-card backdrop-blur transition hover:text-ink"
      >
        轴测
      </button>
    </div>
  );
}
