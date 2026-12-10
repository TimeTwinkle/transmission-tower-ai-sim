/* ViewCube —— 画布右上角导航立方体
 * 工程软件（MIDAS / SkyCiv / Tekla）的固定位置在视口右上；点击面切换标准视角。
 * 纯 CSS 3D，不引入 three.js 依赖，不干扰画布事件（容器 pointer-events-none，只有面可点）。
 */
export type ViewPresetKey = 'iso' | 'front' | 'side' | 'top';

const FACES: { key: string; label: string; preset: ViewPresetKey; t: string }[] = [
  { key: 'top', label: '顶', preset: 'top', t: 'translateZ(22px)' },
  { key: 'front', label: '前', preset: 'front', t: 'rotateX(-90deg) translateZ(22px)' },
  { key: 'right', label: '右', preset: 'side', t: 'rotateY(90deg) translateZ(22px)' },
  { key: 'left', label: '左', preset: 'side', t: 'rotateY(-90deg) translateZ(22px)' },
  { key: 'back', label: '后', preset: 'iso', t: 'rotateY(180deg) translateZ(22px)' },
  { key: 'bottom', label: '底', preset: 'top', t: 'rotateX(90deg) translateZ(22px)' },
];

export default function ViewCube({ onPick, current }: { onPick: (p: ViewPresetKey) => void; current: ViewPresetKey }) {
  return (
    <div className="pointer-events-none absolute right-3 top-3 z-20 flex flex-col items-center gap-2">
      <div style={{ perspective: '260px' }} className="pointer-events-auto">
        <div
          className="relative"
          style={{ width: 44, height: 44, transformStyle: 'preserve-3d', transform: 'rotateX(-22deg) rotateY(-38deg)' }}
        >
          {FACES.map((f) => (
            <button
              key={f.key}
              onClick={() => onPick(f.preset)}
              title={`${f.label}视图`}
              style={{ transform: f.t, width: 44, height: 44, position: 'absolute', backfaceVisibility: 'hidden' }}
              className={`grid place-items-center border text-[11px] tracking-wide transition ${
                current === f.preset
                  ? 'border-white/45 bg-white/20 text-white'
                  : 'border-white/15 bg-white/[0.07] text-white/60 hover:bg-white/15 hover:text-white'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>
      <button
        onClick={() => onPick('iso')}
        className="pointer-events-auto rounded border border-white/15 bg-black/40 px-1.5 py-0.5 text-[10px] text-white/60 backdrop-blur transition hover:text-white"
      >
        轴测
      </button>
    </div>
  );
}