import { useEffect, useMemo, useRef, useState } from 'react';

export type PaletteItem = {
  id: string;
  group: '页面' | '功能' | '参数' | '构件';
  title: string;
  hint?: string;
  keywords?: string;
  onSelect: () => void;
};

/* 全局命令面板：功能名 / 参数名 / 构件 / 页面统一检索，↑↓ 选择，Enter 执行，Esc 关闭。
 * 搜不到时给出明确说明，不留空面板。 */
export default function CommandPalette({
  open, onClose, items,
}: { open: boolean; onClose: () => void; items: PaletteItem[] }) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActive(0);
    const t = setTimeout(() => inputRef.current?.focus(), 0);
    return () => clearTimeout(t);
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((it) =>
      `${it.title} ${it.hint || ''} ${it.keywords || ''} ${it.group}`.toLowerCase().includes(q),
    );
  }, [items, query]);

  const shown = useMemo(() => filtered.slice(0, 80), [filtered]);

  useEffect(() => { setActive(0); }, [query]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActive((a) => Math.min(shown.length - 1, a + 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActive((a) => Math.max(0, a - 1));
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const it = shown[active];
        if (it) {
          onClose();
          it.onSelect();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, shown, active, onClose]);

  if (!open) return null;
  let lastGroup = '';

  return (
    <div
      className="ui-anim-fade fixed inset-0 z-[80] flex items-start justify-center bg-black/25 px-4 pt-[10vh] backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-label="全局搜索"
    >
      <div
        className="ui-anim-dialog w-full max-w-[640px] overflow-hidden rounded-2xl border border-hairline bg-white shadow-lift"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-hairline px-4 py-3">
          <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-faint" aria-hidden>
            <path d="M8.5 3a5.5 5.5 0 1 0 3.4 9.8l4.6 4.7 1.5-1.5-4.6-4.6A5.5 5.5 0 0 0 8.5 3Z" />
          </svg>
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索功能、参数名、构件或页面…"
            className="min-w-0 flex-1 bg-transparent text-[16px] text-ink outline-none placeholder:text-faint"
          />
          <kbd className="shrink-0 rounded border border-hairline bg-canvas px-1.5 py-0.5 font-mono text-[11px] text-faint">Esc</kbd>
        </div>

        <div className="thin-scroll max-h-[60vh] overflow-y-auto p-2">
          {shown.length === 0 ? (
            <div className="px-3 py-8 text-center">
              <div className="text-[15px] font-semibold text-ink">没有找到「{query.trim()}」</div>
              <div className="mt-1.5 text-[13px] leading-relaxed text-sub">
                没有匹配的功能、参数、构件或页面。可换关键词，例如「实算」「收分比」「杆件 12」「V&amp;V」。
              </div>
            </div>
          ) : (
            shown.map((it, i) => {
              const showGroup = it.group !== lastGroup;
              lastGroup = it.group;
              return (
                <div key={it.id}>
                  {showGroup && (
                    <div className="px-2 pb-1 pt-2.5 text-[10.5px] font-semibold uppercase tracking-[0.09em] text-faint">{it.group}</div>
                  )}
                  <button
                    type="button"
                    onMouseEnter={() => setActive(i)}
                    onClick={() => { onClose(); it.onSelect(); }}
                    className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors duration-150 ${
                      i === active ? 'bg-actionSoft text-ink' : 'text-sub hover:bg-canvas hover:text-ink'
                    }`}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-medium">{it.title}</span>
                      {it.hint && <span className="mt-0.5 block truncate text-[12px] text-faint">{it.hint}</span>}
                    </span>
                    <span className={`shrink-0 font-mono text-[11px] ${i === active ? 'text-action' : 'text-faint'}`}>↵</span>
                  </button>
                </div>
              );
            })
          )}
          {filtered.length > shown.length && (
            <div className="px-3 py-1.5 text-[13px] text-faint">还有 {filtered.length - shown.length} 项，请输入更精确的关键词。</div>
          )}
        </div>

        <div className="flex items-center gap-3 border-t border-hairline bg-canvas/60 px-4 py-2 text-[11px] text-faint">
          <span>↑↓ 选择</span>
          <span>Enter 执行</span>
          <span>Esc 关闭</span>
          <span className="ml-auto font-mono">Ctrl / ⌘ + K</span>
        </div>
      </div>
    </div>
  );
}
