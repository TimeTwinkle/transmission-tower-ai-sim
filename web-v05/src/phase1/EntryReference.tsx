import { useEffect, useState } from 'react';
import { ENTRY_COPY } from './entry-copy';

/* 参考资料区（蓝图 v4 §2）：业务区而非灰链接。三列数据全部动态，禁止写死数字：
 *  判据库   ← /api/schema.criteria_defs（C-1…C-6 名称 / 机制 / 阈值来源）
 *  参数工况  ← /api/schema（fixed_envelope 固定包络 + load_cases 三级工况）
 *  赛题原件  ← /reader（原件逐页，页数动态发现，不在入口写死）
 * 注意：早前误读 d.criteria / /api/requirement/builtin.design_variables，实际字段名是
 * criteria_defs、fixed_envelope、load_cases（对象字典），导致两张卡长期空白。 */

type Crit = { id?: string; name?: string; threshold?: string; source_kind?: string };
type Schema = {
  fixed_envelope?: Record<string, unknown>;
  load_cases?: Record<string, { label?: string; kg_left?: number; kg_right?: number }>;
  criteria_defs?: Crit[];
};

export default function EntryReference() {
  const [schema, setSchema] = useState<Schema | null>(null);

  useEffect(() => {
    let live = true;
    fetch('/api/schema')
      .then((r) => r.json())
      .then((d) => { if (live) setSchema((d as Schema) ?? null); })
      .catch(() => {});
    return () => { live = false; };
  }, []);

  const crit = schema?.criteria_defs ?? [];
  const envKeys = Object.entries(schema?.fixed_envelope ?? {});
  const cases = Object.entries(schema?.load_cases ?? {});

  return (
    <section className="mx-auto w-full max-w-[1080px]">
      <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
        <div className="rounded-xl border border-[#e8e8ed] bg-white p-5">
          <div className="text-[13px] font-semibold text-[#1d1d1f]">{ENTRY_COPY.refTitles[0]}</div>
          <div className="mt-1 text-[12px] text-[#86868b]">六判据逐条实算口径（名称 / 机制 / 阈值来源）</div>
          {crit.length > 0 ? (
            <ul className="mt-3 space-y-1.5">
              {crit.map((c) => (
                <li key={c.id || c.name} className="flex items-baseline justify-between gap-2 text-[13.5px] leading-relaxed text-[#6e6e73]">
                  <span>
                    <span className="font-mono text-[12.5px] text-[#1d1d1f]">{c.id}</span>
                    {c.name ? ` · ${c.name}` : ''}
                  </span>
                  {c.source_kind ? <span className="shrink-0 text-[10.5px] tracking-tight text-[#a1a1a6]">{c.source_kind.replace('_', ' ')}</span> : null}
                </li>
              ))}
            </ul>
          ) : (
            <div className="mt-3 text-[14px] text-[#86868b]">判据由 /api/schema 动态给出</div>
          )}
        </div>

        <div className="rounded-xl border border-[#e8e8ed] bg-white p-5">
          <div className="text-[13px] font-semibold text-[#1d1d1f]">{ENTRY_COPY.refTitles[1]}</div>
          <div className="mt-1 text-[12px] text-[#86868b]">固定包络与工况（由内置赛题动态给出）</div>
          <div className="mt-3 space-y-1.5 text-[13.5px] leading-relaxed text-[#6e6e73]">
            <div>固定包络 {envKeys.length || '—'} 项 · 工况 {cases.length || '—'} 级</div>
            {envKeys.length > 0 && (
              <div className="text-[12.5px] text-[#86868b]">
                {envKeys.slice(0, 6).map(([k, v]) => `${k.replace(/_mm$|_s$/, '')} ${String(v).replace(/[[\]]/g, '')}`).join(' · ')}
              </div>
            )}
            {cases.length > 0 && (
              <ul className="space-y-1 text-[12.5px] text-[#86868b]">
                {cases.map(([k, v]) => (
                  <li key={k}>{v?.label || k}：{v?.kg_left ?? '—'} + {v?.kg_right ?? '—'} kg</li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <div className="rounded-xl border border-[#e8e8ed] bg-white p-5">
          <div className="text-[13px] font-semibold text-[#1d1d1f]">{ENTRY_COPY.refTitles[2]}</div>
          <div className="mt-1 text-[12px] text-[#86868b]">赛题原件逐页（页数动态发现）</div>
          <a href="/reader" className="mt-3 inline-block rounded-lg border border-[#d2d2d7] px-3 py-1.5 text-[13.5px] font-medium text-[#1d1d1f] transition hover:border-[#0071e3] hover:text-[#0071e3]">
            逐页查看原件
          </a>
        </div>
      </div>
      <p className="mx-auto mt-6 max-w-[1080px] text-center text-[11px] text-[#86868b]">{ENTRY_COPY.foot}</p>
    </section>
  );
}