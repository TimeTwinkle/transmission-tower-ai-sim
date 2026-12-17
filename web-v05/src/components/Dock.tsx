import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Ico } from './Ribbon';

/* Dock —— 工程软件式侧栏停靠
 * 解决旧版三个硬伤：
 *   1. 拉手挂在 aside 外缘，被 overflow-hidden 裁掉，压根点不到 → 折叠"看起来有、实际没有"
 *   2. 折叠后变成一个浮在画布上的胶囊，位置乱跳 → 改为 34px 竖向图标栏，占位稳定
 *   3. 宽度写死 320 → 改为可拖拽 + 双击标题栏折叠 + 记忆到 localStorage
 */
export type DockProps = {
  side: 'left' | 'right';
  title: string;
  badge?: ReactNode;
  icon?: string;
  width: number;
  min?: number;
  max?: number;
  onWidth: (w: number) => void;
  collapsed: boolean;
  onCollapsed: (v: boolean) => void;
  children: ReactNode;
};

export default function Dock({
  side, title, badge, width, min = 240, max = 620, onWidth, collapsed, onCollapsed, children,
}: DockProps) {
  const dragging = useRef(false);
  const startX = useRef(0);
  const startW = useRef(width);
  const [hot, setHot] = useState(false);

  const onDown = useCallback((e: React.PointerEvent) => {
    dragging.current = true;
    startX.current = e.clientX;
    startW.current = width;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    setHot(true);
  }, [width]);

  const onMove = useCallback((e: React.PointerEvent) => {
    if (!dragging.current) return;
    const dx = e.clientX - startX.current;
    const next = side === 'left' ? startW.current + dx : startW.current - dx;
    onWidth(Math.max(min, Math.min(max, next)));
  }, [max, min, onWidth, side]);

  const onUp = useCallback((e: React.PointerEvent) => {
    if (!dragging.current) return;
    dragging.current = false;
    setHot(false);
    try { (e.target as HTMLElement).releasePointerCapture(e.pointerId); } catch (_) { /* 指针已释放 */ }
  }, []);

  const iconName = side === 'left' ? 'panelLeft' : 'panelRight';
  /* 窄桌面自适应：用户拖出的宽度不超视口 27–28%，保证 1100 宽下中栏仍有 490px 以上 */
  const adaptiveWidth = `min(${Math.round(width)}px, ${side === 'left' ? '27vw' : '28vw'})`;

  if (collapsed) {
    return (
      <div data-dock={side} data-collapsed="1" className={`relative flex w-[44px] shrink-0 flex-col items-center border-hairline bg-white ${side === 'left' ? 'border-r' : 'border-l'}`}>
        <button
          onClick={() => onCollapsed(false)}
          title={`展开${title}`}
          aria-label={`展开${title}`}
          className="flex h-12 w-full items-center justify-center border-b border-hairline text-sub transition-colors duration-150 hover:bg-actionSoft hover:text-action"
        >
          <Ico name={side === 'left' ? 'chevronRight' : 'chevronLeft'} size={16} />
        </button>
        <button
          onClick={() => onCollapsed(false)}
          title={`展开${title}`}
          className="flex flex-1 items-center justify-center gap-2 py-3 text-[12px] font-medium tracking-[0.18em] text-faint transition-colors duration-150 hover:text-ink"
          style={{ writingMode: 'vertical-rl' }}
        >
          <Ico name={iconName} size={14} /> {title}
        </button>
      </div>
    );
  }

  return (
    <div
      data-dock={side}
      data-collapsed="0"
      className={`ui-anim-fade relative flex shrink-0 flex-col overflow-visible border-hairline bg-white ${
        side === 'left'
          ? 'border-r shadow-[2px_0_14px_-10px_rgba(15,23,42,0.16)]'
          : 'border-l shadow-[-2px_0_14px_-10px_rgba(15,23,42,0.16)]'
      }`}
      style={{ width: adaptiveWidth, maxWidth: side === 'left' ? '30vw' : '30vw' }}
    >
      {/* 标题栏：双击折叠（工程软件惯例），右侧一个明确的大号折叠按钮 */}
      <div
        onDoubleClick={() => onCollapsed(true)}
        title="双击折叠"
        className="flex h-12 shrink-0 select-none items-center gap-2 border-b border-hairline bg-white px-3"
      >
        <span className="text-faint"><Ico name={iconName} size={15} /></span>
        <span className="text-[15px] font-semibold tracking-tight text-ink">{title}</span>
        {badge}
        <button
          onClick={() => onCollapsed(true)}
          title={`折叠${title}`}
          aria-label={`折叠${title}`}
          className="ml-auto grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-hairline bg-white text-sub shadow-sm transition-colors duration-150 hover:border-action/40 hover:bg-actionSoft hover:text-action"
        >
          <Ico name={side === 'left' ? 'chevronLeft' : 'chevronRight'} size={16} />
        </button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col bg-surface2">{children}</div>

      {/* 拖拽分隔条：4px 命中区 + 1px 视觉线，hover 高亮；双击复位 */}
      <div
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onDoubleClick={() => onWidth(side === 'left' ? 300 : 340)}
        className={`absolute top-0 z-20 h-full w-[5px] cursor-col-resize ${side === 'left' ? '-right-[3px]' : '-left-[3px]'}`}
        style={{ background: hot ? 'rgba(11,107,203,0.45)' : 'transparent' }}
      />
    </div>
  );
}

/* 记住用户的栏宽/折叠状态：同一台机器下次打开保持一致 */
export function useDockState(key: string, initialWidth: number, initialCollapsed = false) {
  const wKey = `dock:${key}:w`;
  const cKey = `dock:${key}:c`;
  const [width, setWidth] = useState(() => {
    const v = Number(localStorage.getItem(wKey));
    return Number.isFinite(v) && v > 0 ? v : initialWidth;
  });
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(cKey) === '1' || initialCollapsed);
  useEffect(() => { localStorage.setItem(wKey, String(Math.round(width))); }, [wKey, width]);
  useEffect(() => { localStorage.setItem(cKey, collapsed ? '1' : '0'); }, [cKey, collapsed]);
  return { width, setWidth, collapsed, setCollapsed };
}