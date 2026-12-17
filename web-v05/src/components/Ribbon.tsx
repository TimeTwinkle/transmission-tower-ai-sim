import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';

export type RibbonGroup = { label: string; children: ReactNode };
export type RibbonTab = { key: string; label: string; groups: RibbonGroup[] };

/* Ribbon —— 分页命令条（工程软件惯例：一个页签 = 一个工作阶段）
 * 旧版把 5 组命令平摊在一行里，窄屏只能横向溢出，视觉上就是"一排小按钮"。
 * 这里改成：页签 → 分组 → 命令，组间竖线分隔；右侧钉住主操作，永不参与滚动。
 */
export default function Ribbon({
  tabs, right, hint,
}: { tabs: RibbonTab[]; right?: ReactNode; hint?: ReactNode }) {
  const [active, setActive] = useState(tabs[0]?.key ?? '');
  const cur = tabs.find((t) => t.key === active) ?? tabs[0];

  return (
    <div className="order-1 min-w-0 shrink-0 border-b border-hairline bg-white">
      <div className="flex min-h-[38px] flex-wrap items-stretch">
        <div className="flex min-w-0 items-stretch">
          {tabs.map((t) => (
            <button
              key={t.key}
              onClick={() => setActive(t.key)}
              className={`relative px-4 text-[14px] transition-colors duration-150 ${active === t.key ? 'font-semibold text-ink' : 'text-sub hover:text-ink'}`}
            >
              {t.label}
              {active === t.key && <span className="absolute inset-x-2 bottom-0 h-[2px] rounded-t bg-action ui-anim-fade" />}
            </button>
          ))}
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-2 pr-2">
          {hint}
          {right}
        </div>
      </div>

      <div className="flex min-h-[52px] flex-wrap items-stretch gap-x-3 gap-y-1 border-t border-hairline px-3 py-1.5">
        {cur?.groups.map((g, i) => (
          <div key={g.label + i} className="flex max-w-full shrink-0 flex-col justify-center gap-1 border-r border-hairline pr-3 last:border-r-0">
            <span className="select-none pl-1 text-[10.5px] uppercase tracking-[0.09em] text-faint">{g.label}</span>
            <div className="flex flex-wrap items-center gap-1">{g.children}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

/* 线性图标：1.5px 描边，14px，跟随 currentColor；不引图标库，保持零依赖 */
const PATHS: Record<string, string> = {
  sliders: 'M4 6h10M4 12h6M4 18h12',
  undo: 'M7 7H4v-3M4 7a8 8 0 1 1-1 7',
  redo: 'M13 7h3v-3M16 7a8 8 0 1 0 1 7',
  trash: 'M4 6h12M7 6V4h6v2M6 6l1 12h6l1-12',
  import: 'M10 3v9m0 0 3-3m-3 3L7 9M4 15v3h12v-3',
  doc: 'M5 3h7l3 3v11H5V3Zm7 0v3h3M7 9h6M7 12h6M7 15h4',
  bolt: 'M11 3 4 12h5l-1 7 7-9h-5l1-7Z',
  grid: 'M3 8h14M3 12h14M8 3v14M12 3v14',
  cube: 'M10 3l6 3.5v7L10 17l-6-3.5v-7L10 3Zm0 0v7m6-3.5-6 3.5-6-3.5',
  eye: 'M2 10s3-5 8-5 8 5 8 5-3 5-8 5-8-5-8-5Zm8 2a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z',
  target: 'M10 3v3m0 8v3M3 10h3m8 0h3M10 7a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z',
  download: 'M10 3v9m0 0 3-3m-3 3L7 9M4 16h12',
  expand: 'M4 7V4h3M16 7V4h-3M4 13v3h3m9-3v3h-3',
  check: 'M4 10l4 4 8-9',
  layers: 'M10 3 3 7l7 4 7-4-7-4Zm-7 8 7 4 7-4',
  search: 'M8.5 3a5.5 5.5 0 1 0 3.4 9.8l4.6 4.7 1.5-1.5-4.6-4.6A5.5 5.5 0 0 0 8.5 3Z',
  chevronDown: 'M5 8l5 5 5-5',
  chevronLeft: 'M12 4l-6 6 6 6',
  chevronRight: 'M8 4l6 6-6 6',
  panelLeft: 'M3 4h14v12H3V4Zm5 0v12',
  panelRight: 'M3 4h14v12H3V4Zm9 0v12',
  upload: 'M10 14V4m0 0L6 8m4-4 4 4M4 16h12',
};

export function Ico({ name, size = 14 }: { name: keyof typeof PATHS | string; size?: number }) {
  const d = PATHS[name];
  if (!d) return null;
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  );
}

/* 命令按钮：32px 高，图标 + 文字；激活态用底色，不用大圆角 */
export function Cmd({
  children, onClick, active, disabled, title, danger, icon,
}: { children?: ReactNode; onClick?: () => void; active?: boolean; disabled?: boolean; title?: string; danger?: boolean; icon?: string }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={`flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[7px] px-2 text-[14px] transition-colors duration-150 ${
        active ? 'bg-actionSoft font-medium text-action' : danger ? 'text-warn hover:bg-red-50' : 'text-sub hover:bg-canvas hover:text-ink'
      } disabled:opacity-35`}
    >
      {icon && <Ico name={icon} />}
      {children}
    </button>
  );
}

export function useRibbonHint(items: string[]) {
  return useMemo(() => items.join(' · '), [items]);
}