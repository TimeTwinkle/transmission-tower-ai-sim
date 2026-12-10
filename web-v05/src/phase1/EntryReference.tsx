import { useEffect, useState } from 'react';
import { ENTRY_COPY } from './entry-copy';

/* 参考资料区（蓝图 v4 §2）：业务区而非灰链接。三列数据全部动态，禁止写死数字：
 *  判据库   ← /api/schema（C1-C6 名称/机制/限值）
 *  参数工况  ← /api/requirement/builtin（设计变量 + 三级工况）
 *  赛题原件  ← /reader（原件逐页，页数动态发现，不在入口写死） */

type Crit = { id?: string; name?: string; mechanism?: string; limit?: string | number };
type Req = {
  design_variables?: Array<{ id?: string; name?: string }>;
  load_cases?: Array<{ id?: string; name?: string }>;
  criteria?: Array<{ id?: string; name?: string }>;
};

function asList(v: unknown): unknown[] {
  if (Array.isArray(v)) return v;
  return [];
}

export default function EntryReference() {
  const [crit, setCrit] = useState<Crit[]>([]);
  const [req, setReq] = useState<Req | null>(null);

  useEffect(() => {
    let live = true;
    fetch('/api/schema')
      .then((r) => r.json())
      .then((d) => {
        if (!live) return;
        const list = asList(d?.criteria ?? d?.criterion ?? d?.judge).map((c: Record<string, unknown>) => ({
          id: String(c.id ?? c.code ?? ''),
          name: String(c.name ?? c.title ?? ''),
          mechanism: String(c.mechanism ?? c.desc ?? ''),
          limit: c.limit != null ? String(c.limit) : c.bound != null ? String(c.bound) : undefined,
        })) as Crit[];
        setCrit(list);
      })
      .catch(() => {});
    fetch('/api/requirement/builtin')
      .then((r) => r.json())
      .then((d) => {
        if (!live) return;
        setReq((d as Req) ?? null);
      })
      .catch(() => {});
    return () => { live = false; };
  }, []);

  const nv = req?.design_variables?.length ?? 0;
  const lc = req?.load_cases?.length ?? 0;

  return (
    <section className="mx-auto w-full max-w-[1080px]">
      <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
        <div className="rounded-xl border border-[#e8e8ed] bg-white p-5">
          <div className="text-[13px] font-semibold text-[#1d1d1f]">{ENTRY_COPY.refTitles[0]}</div>
          <div className="mt-1 text-[12px] text-[#86868b]">六判据逐条实算口径（名称 / 机制 / 限值）</div>
          {crit.length > 0 ? (
            <ul className="mt-3 space-y-1.5">
              {crit.map((c) => (
                <li key={c.id || c.name} className="text-[14px] leading-relaxed text-[#6e6e73]">
                  <span className="font-mono text-[13px] text-[#1d1d1f]">{c.id}</span>
                  {c.name ? ` · ${c.name}` : ''}
                  {c.limit ? <span className="text-[#86868b]">　限值 {c.limit}</span> : null}
                </li>
              ))}
            </ul>
          ) : (
            <div className="mt-3 text-[14px] text-[#86868b]">判据由 /api/schema 动态给出</div>
          )}
        </div>

        <div className="rounded-xl border border-[#e8e8ed] bg-white p-5">
          <div className="text-[13px] font-semibold text-[#1d1d1f]">{ENTRY_COPY.refTitles[1]}</div>
          <div className="mt-1 text-[12px] text-[#86868b]">设计变量与工况（由内置赛题动态给出）</div>
          <div className="mt-3 space-y-1.5 text-[14px] leading-relaxed text-[#6e6e73]">
            <div>设计变量 {nv > 0 ? nv : '—'} 项</div>
            <div>工况 {lc > 0 ? lc : '—'} 级</div>
            {asList(req?.design_variables).length > 0 && (
              <div className="text-[13px] text-[#86868b]">
                {asList(req?.design_variables).map((v) => String((v as { name?: string }).name ?? '')).filter(Boolean).slice(0, 4).join(' · ')}
              </div>
            )}
          </div>
        </div>

        <div className="rounded-xl border border-[#e8e8ed] bg-white p-5">
          <div className="text-[13px] font-semibold text-[#1d1d1f]">{ENTRY_COPY.refTitles[2]}</div>
          <div className="mt-1 text-[12px] text-[#86868b]">赛题原件逐页（页数动态发现）</div>
          <a href="/reader" className="mt-3 inline-block rounded-lg border border-[#d2d2d7] px-3 py-1.5 text-[14px] font-medium text-[#1d1d1f] transition hover:border-[#0071e3] hover:text-[#0071e3]">
            逐页查看原件
          </a>
        </div>
      </div>
      <p className="mx-auto mt-6 max-w-[1080px] text-center text-[11px] text-[#86868b]">{ENTRY_COPY.foot}</p>
    </section>
  );
}
