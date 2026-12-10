import { ENTRY_COPY } from './entry-copy';

/* 入口 Hero 区（蓝图 v4 §2）：eyebrow / H1 / 副文案 / 能力点 ×3，全部取 §7 常量。 */
export default function EntryHero() {
  const c = ENTRY_COPY;
  return (
    <section className="mx-auto max-w-[1080px] text-center">
      <div className="text-[12px] font-medium tracking-wide text-[#86868b]">{c.eyebrow}</div>
      <h1 className="mt-3 text-[32px] font-medium leading-tight tracking-[-0.02em] text-[#1d1d1f]">{c.h1}</h1>
      <p className="mt-3 text-[16px] text-[#6e6e73]">{c.sub}</p>
      <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
        {c.caps.map((cap, i) => (
          <span key={cap} className="inline-flex items-center gap-1.5 rounded-full bg-[#f5f5f7] px-3 py-1.5 text-[14px] text-[#1d1d1f]">
            <i className="grid h-4 w-4 place-items-center rounded-full bg-[#0071e3] text-[11px] font-semibold not-italic text-white">{i + 1}</i>
            {cap}
          </span>
        ))}
      </div>
    </section>
  );
}
