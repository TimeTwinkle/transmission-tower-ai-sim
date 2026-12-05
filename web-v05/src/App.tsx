import { useState } from 'react';
import Workbench from './pages/Workbench';
import Demo from './pages/Demo';

/* 塔线稿：演示卡视觉锚点（纯 SVG，零依赖） */
function TowerGlyph({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 120 160" fill="none" className={className} aria-hidden>
      <g stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
        <path d="M34 148 L52 20 M86 148 L68 20" />
        <path d="M34 148 L86 148" />
        <path d="M40 120 L80 120 M45 92 L75 92 M48 66 L72 66 M51 44 L69 44" />
        <path d="M34 148 L52 20 M86 148 L68 20" opacity="0" />
        <path d="M40 120 L75 92 M80 120 L45 92 M45 92 L72 66 M75 92 L48 66 M48 66 L69 44 M72 66 L51 44" opacity=".55" />
        <path d="M60 20 L96 34 M60 20 L24 34" />
        <path d="M96 34 L96 46 M24 34 L24 46" />
        <circle cx="96" cy="46" r="2.4" />
        <circle cx="24" cy="46" r="2.4" />
      </g>
    </svg>
  );
}

function Chevron() {
  return (
    <svg viewBox="0 0 20 20" fill="none" className="h-4 w-4" aria-hidden>
      <path d="M7 4l6 6-6 6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export default function App() {
  const [view, setView] = useState<'home' | 'workbench' | 'demo'>('home');

  if (view === 'workbench') return <Workbench onBack={() => setView('home')} />;
  if (view === 'demo') return <Demo onExit={() => setView('home')} />;

  return (
    <div className="min-h-full text-ink">
      {/* ===== 顶栏 ===== */}
      <header className="sticky top-0 z-30 border-b border-line bg-white/80 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-3 px-6">
          <span className="grid h-7 w-7 place-items-center rounded-lg bg-brand text-[13px] font-bold text-white">塔</span>
          <span className="text-[15px] font-semibold tracking-tight">输电塔 · 结构设计与仿真</span>
          <span className="rounded-full border border-line bg-canvas px-2 py-0.5 text-[11px] font-semibold text-sub">V0.5</span>
          <div className="ml-auto flex items-center gap-2 text-[13px] text-sub">
            <span className="hidden sm:inline">任务获取 · 信息解读 · 信息处理 · 信息展示</span>
            <span className="h-1.5 w-1.5 rounded-full bg-ok" />
            <span>一体化工作台</span>
          </div>
        </div>
      </header>

      {/* ===== Hero ===== */}
      <section className="relative overflow-hidden border-b border-line bg-white">
        <div className="bg-grid absolute inset-0 opacity-70" />
        <div className="relative mx-auto max-w-6xl px-6 pb-16 pt-20">
          <div className="inline-flex items-center gap-2 rounded-full border border-line bg-canvas px-3 py-1 text-[12.5px] font-semibold text-sub">
            <span className="h-1.5 w-1.5 rounded-full bg-action" />
            AI 辅助输电塔结构设计与仿真
          </div>
          <h1 className="mt-6 max-w-3xl text-[42px] font-bold leading-[1.15] tracking-tight text-ink">
            从一份竞赛要求，
            <br />
            到一座可验算的塔。
          </h1>
          <p className="mt-5 max-w-2xl text-[17px] leading-relaxed text-sub">
            读懂计算书与赛题 → 还原三维结构 → 内核实算六判据 → 生成可复现的计算书与验证报告。
            网页一键使用，不用在多个技能与工具之间来回转手。
          </p>

          <div className="mt-12 grid gap-6 sm:grid-cols-3">
            {[
              { k: '01', t: '计算书理解', d: '从 PDF / DOCX / 图片读出几何、材料、工况，标注证据来源。' },
              { k: '02', t: '六判据实算', d: '强度 / 稳定 / 倾覆 / 挠度 / 抗拔 / 胶接，内核数值逐位可复现。' },
              { k: '03', t: '云端一键使用', d: '打开即用，结构还原与求解在云侧完成，无需本地部署。' },
            ].map((x) => (
              <div key={x.k} className="rounded-2xl border border-line bg-white p-5 shadow-card">
                <div className="font-mono text-[12px] font-semibold tracking-widest text-action">{x.k}</div>
                <div className="mt-2 text-[15.5px] font-semibold">{x.t}</div>
                <div className="mt-1 text-[13.5px] leading-relaxed text-sub">{x.d}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ===== 两条业务线（全屏大卡） ===== */}
      <section className="mx-auto max-w-6xl px-6 py-14">
        <div className="mb-7 flex items-end justify-between">
          <div>
            <h2 className="text-[24px] font-bold tracking-tight">选择进入方式</h2>
            <p className="mt-1 text-[14.5px] text-sub">演示体系看效果，真实使用做项目——两条线彻底分开，互不干扰。</p>
          </div>
        </div>

        <div className="grid gap-6 md:grid-cols-2">
          {/* 演示卡 · 深色沉浸 */}
          <button
            onClick={() => setView('demo')}
            className="group relative overflow-hidden rounded-3xl bg-deep p-8 text-left text-white shadow-lift transition-transform duration-200 hover:-translate-y-1"
          >
            <div className="pointer-events-none absolute -right-6 -top-6 text-white/10">
              <TowerGlyph className="h-56 w-44" />
            </div>
            <div className="relative">
              <span className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3 py-1 text-[12px] font-semibold text-white/80">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                演示体系 · 内置竞赛案例
              </span>
              <h3 className="mt-5 text-[26px] font-bold leading-tight">看看这套系统能做什么</h3>
              <p className="mt-3 max-w-md text-[14.5px] leading-relaxed text-white/65">
                预置河海竞赛案例，数据全部就绪。只点「下一步」，从要求解读走到三维塔、六判据与计算书——一个输入框都不用填。
              </p>
              <ul className="mt-6 space-y-2 text-[13.5px] text-white/75">
                {['5 章推进：要求 → 解读 → 三维塔 → 六判据 → 计算书', '数据只读预置，不填任何参数', '评审可一键跳到任一章'].map((t) => (
                  <li key={t} className="flex items-start gap-2">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400" />
                    {t}
                  </li>
                ))}
              </ul>
              <span className="mt-8 inline-flex items-center gap-2 rounded-xl bg-white px-5 py-2.5 text-[14px] font-semibold text-deep transition group-hover:gap-3">
                开始演示 <Chevron />
              </span>
            </div>
          </button>

          {/* 真实卡 · 浅色 */}
          <button
            onClick={() => setView('workbench')}
            className="group relative overflow-hidden rounded-3xl border border-line bg-surface p-8 text-left shadow-card transition-transform duration-200 hover:-translate-y-1"
          >
            <div className="pointer-events-none absolute -right-4 -top-4 text-ink/[0.04]">
              <TowerGlyph className="h-56 w-44" />
            </div>
            <div className="relative">
              <span className="inline-flex items-center gap-2 rounded-full border border-action/20 bg-actionSoft px-3 py-1 text-[12px] font-semibold text-action">
                <span className="h-1.5 w-1.5 rounded-full bg-action" />
                真实使用 · 你自己的项目
              </span>
              <h3 className="mt-5 text-[26px] font-bold leading-tight">上传计算书，做出你的塔</h3>
              <p className="mt-3 max-w-md text-[14.5px] leading-relaxed text-sub">
                上传计算书 / CAD，向导 5 步逐步确认：解读条件、几何、材料截面荷载，求解后进入全屏三维视图与结论。
              </p>
              <ul className="mt-6 space-y-2 text-[13.5px] text-ink/75">
                {['向导 5 步，一屏一步，只填必要的', '左侧原文条件 / 右侧系统约束分栏', '求解后全屏三维画布 + 六判据结论'].map((t) => (
                  <li key={t} className="flex items-start gap-2">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-action" />
                    {t}
                  </li>
                ))}
              </ul>
              <span className="mt-8 inline-flex items-center gap-2 rounded-xl bg-action px-5 py-2.5 text-[14px] font-semibold text-white transition group-hover:gap-3">
                开始工作 <Chevron />
              </span>
            </div>
          </button>
        </div>
      </section>

      {/* ===== 参考区 ===== */}
      <section className="border-t border-line bg-white">
        <div className="mx-auto max-w-6xl px-6 py-14">
          <div className="mb-6">
            <h2 className="text-[20px] font-bold tracking-tight">参考资料</h2>
            <p className="mt-1 text-[14px] text-sub">判据、参数、原件——进入流程前先看明白红线从哪来。</p>
          </div>
          <div className="grid gap-5 sm:grid-cols-3">
            {[
              { t: '判据库', d: '六类判据的阈值来源与假设分列，标清「建模假定」。', tag: '6 类' },
              { t: '参数与工况', d: '固定几何包络、截面库、三级荷载工况一览。', tag: '3 档' },
              { t: '赛题原件', d: '河海土木〔2026〕26 号原文，逐页可查。', tag: '原件' },
            ].map((x) => (
              <div key={x.t} className="rounded-2xl border border-line bg-canvas p-5">
                <div className="flex items-center justify-between">
                  <span className="text-[15.5px] font-semibold">{x.t}</span>
                  <span className="rounded-full border border-line bg-white px-2 py-0.5 text-[11px] font-semibold text-sub">
                    {x.tag}
                  </span>
                </div>
                <p className="mt-2 text-[13.5px] leading-relaxed text-sub">{x.d}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ===== 页脚 ===== */}
      <footer className="border-t border-line bg-canvas">
        <div className="mx-auto max-w-6xl px-6 py-8 text-[12.5px] leading-relaxed text-faint">
          边界：判据阈值中标注「建模假定」的条目待材料 / 节点试验标定；本页不承诺任何分数、名次或评审结论。
          内核结果反映结构趋势，材料 / 截面未试验标定的部分不构成验算结论。
        </div>
      </footer>
    </div>
  );
}
