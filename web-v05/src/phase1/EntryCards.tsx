import { ENTRY_COPY } from './entry-copy';

/* 三卡（蓝图 v4 §2）：演示体系 / 复核校验 / 重新设计 —— 决策"工作机制"，不是数据来源。
 * 一屏一个主按钮：重新设计（从零到一是产品主价值）用主色；复核 / 演示 用次级。 */
function Card({
  tag, title, lines, cta, href, primary,
}: {
  tag: string; title: string; lines: readonly string[]; cta: string; href: string; primary?: boolean;
}) {
  return (
    <a
      href={href}
      className={`group flex min-h-[248px] flex-col justify-between rounded-xl border bg-white p-5 text-left transition ${
        primary
          ? 'border-[#0071e3] shadow-[0_1px_2px_rgba(0,32,83,0.06)] hover:shadow-[0_8px_28px_rgba(0,113,227,0.14)]'
          : 'border-[#e8e8ed] hover:border-[#0071e3]'
      }`}
    >
      <div>
        <span
          className={`inline-block rounded-md px-2 py-0.5 text-[12px] font-medium ${
            primary ? 'bg-[#0071e3] text-white' : 'bg-[#f5f5f7] text-[#6e6e73]'
          }`}
        >
          {tag}
        </span>
        <h2 className="mt-3 text-[17px] font-semibold text-[#1d1d1f]">{title}</h2>
        <ul className="mt-2 space-y-1">
          {lines.map((l) => (
            <li key={l} className="text-[14px] leading-relaxed text-[#6e6e73]">
              {l}
            </li>
          ))}
        </ul>
      </div>
      <span
        className={`mt-5 inline-flex self-start items-center justify-center rounded-lg px-3.5 py-2 text-[13.5px] font-semibold transition ${
          primary
            ? 'bg-[#0071e3] text-white group-hover:bg-[#0077ed]'
            : 'border border-[#d2d2d7] bg-white text-[#1d1d1f] group-hover:border-[#0071e3] group-hover:text-[#0071e3]'
        }`}
      >
        {cta}
      </span>
    </a>
  );
}

export default function EntryCards() {
  const c = ENTRY_COPY;
  return (
    <div className="mx-auto grid w-full max-w-[1080px] grid-cols-1 gap-5 md:grid-cols-3">
      <Card {...c.cardDemo} />
      <Card {...c.cardCheck} />
      <Card {...c.cardDesign} primary />
    </div>
  );
}
