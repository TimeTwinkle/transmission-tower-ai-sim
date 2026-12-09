import { useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Button, Panel } from '../phase0/ui';

/* 页图来自 src/assets/reader/page-*.png；页数由文件动态发现，不写死 12 */
const modules = import.meta.glob('../assets/reader/page-*.png', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>;

const PAGES = Object.entries(modules)
  .map(([file, url]) => {
    const m = /page-(\d+)\.png$/i.exec(file);
    return { no: m ? Number(m[1]) : 0, url, file };
  })
  .filter((p) => p.no > 0)
  .sort((a, b) => a.no - b.no);

export default function ReaderPage() {
  const [index, setIndex] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [pageInput, setPageInput] = useState('1');
  const stageRef = useRef<HTMLDivElement>(null);
  const current = PAGES[index];

  const go = (i: number) => {
    const next = Math.min(Math.max(i, 0), Math.max(0, PAGES.length - 1));
    setIndex(next);
    setPageInput(String(next + 1));
    setNatural(null);
    if (stageRef.current) stageRef.current.scrollTop = 0;
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      if (e.key === 'ArrowLeft') go(index - 1);
      else if (e.key === 'ArrowRight') go(index + 1);
      else if (e.key === '+' || e.key === '=') setZoom((z) => Math.min(2, +(z + 0.1).toFixed(2)));
      else if (e.key === '-') setZoom((z) => Math.max(0.5, +(z - 0.1).toFixed(2)));
      else if (e.key === '0') setZoom(1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [index]);

  const pageOptions = useMemo(
    () => PAGES.map((p) => ({ no: p.no, label: `第 ${p.no} 页` })),
    []
  );

  if (!current) {
    return <div className="v1-one-col"><Panel title="赛题原件"><div className="v1-empty">未找到页图资源</div></Panel></div>;
  }

  return (
    <div className="v1-two-col">
      <aside className="v1-rail">
        <Panel title="赛题原件" extra={`${PAGES.length} 页`}>
          <div className="v1-reader-pages">
            {pageOptions.map((p, i) => (
              <button key={p.no} className={i === index ? 'on' : ''} onClick={() => go(i)} title={p.label}>
                <img src={PAGES[i].url} alt={p.label} loading="lazy" />
                <span>{p.no}</span>
              </button>
            ))}
          </div>
        </Panel>
        <Panel title="原件文件">
          <div className="v1-stack">
            <a className="v1-file-link" href="/original.pdf" target="_blank" rel="noreferrer">打开 original.pdf</a>
            <a className="v1-file-link" href="/original.docx" target="_blank" rel="noreferrer">打开 original.docx</a>
          </div>
        </Panel>
      </aside>

      <section className="v1-doc">
        <div className="v1-toolbar">
          <Button size="sm" variant="secondary" onClick={() => go(index - 1)} disabled={index <= 0}>上一页</Button>
          <Button size="sm" variant="secondary" onClick={() => go(index + 1)} disabled={index >= PAGES.length - 1}>下一页</Button>
          <label className="v1-page-jump">
            第
            <input
              value={pageInput}
              onChange={(e) => setPageInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  const n = Number(pageInput);
                  if (Number.isFinite(n)) go(n - 1);
                }
              }}
              inputMode="numeric"
            />
            / {PAGES.length} 页
          </label>
          <span className="v1-toolbar-sp" />
          <Button size="sm" variant="ghost" onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.1).toFixed(2)))}>−</Button>
          <span className="v1-zoom">{Math.round(zoom * 100)}%</span>
          <Button size="sm" variant="ghost" onClick={() => setZoom((z) => Math.min(2, +(z + 0.1).toFixed(2)))}>＋</Button>
          <Button size="sm" variant="ghost" onClick={() => setZoom(1)}>复位</Button>
        </div>

        <div className="v1-doc-stage v1-doc-scroll" ref={stageRef}>
          <div className="v1-reader-page" style={{ width: `${zoom * 100}%` }}>
            <img
              src={current.url}
              alt={`赛题原件第 ${current.no} 页`}
              onLoad={(e) => {
                const img = e.currentTarget;
                setNatural({ w: img.naturalWidth, h: img.naturalHeight });
              }}
            />
          </div>
        </div>

        <footer className="v1-statusbar">
          <span>第 {current.no} 页 / 共 {PAGES.length} 页 <Badge tone="neutral">页数动态</Badge></span>
          <span>{natural ? `${natural.w} × ${natural.h} px · ${Math.round(zoom * 100)}%` : `${Math.round(zoom * 100)}%`} · 只读</span>
        </footer>
      </section>
    </div>
  );
}
