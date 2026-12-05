import { useEffect, useMemo, useRef, useState } from 'react';
import Canvas2D from '../components/Canvas2D';
import Canvas3D from '../components/Canvas3D';
import {
  DEFAULT_MATERIAL, DEFAULT_VARS, simulateTower, solveTower,
  type Material, type SimResult, type SolveResult,
} from '../services/kernel';
import { downloadReportDocx } from '../services/report-docx';
import { VIEW_PRESETS, type Model, type ViewPreset, type ViewState } from '../model/types';
import sideView from '../assets/original-side-view.png';

const CHAPTERS = [
  { n: '01', t: '赛题', d: '十二页原件，八个设计变量' },
  { n: '02', t: '解读', d: '逐字段原文证据' },
  { n: '03', t: '三维塔', d: '格构结构与挂点' },
  { n: '04', t: '六判据', d: '强度 / 稳定 / 倾覆 / 挠度…' },
  { n: '05', t: '计算书', d: '可导出归档' },
];

/* 预置证据：来自原件真实抽取结果（T4 验收），演示中只读展示 */
const DEMO_EVIDENCE: Array<[string, string, string, string]> = [
  ['收分比', '0.125', '尺寸：底面 200×200、顶面 50×50、高 600', '确定性计算'],
  ['横担悬挑', '200 mm', '悬臂横担水平总长 500 mm（每侧 250）', '扣除该高度半宽 50'],
  ['横担构造高', '85 mm', '横担高 85 mm', '原文'],
  ['截面', '2×2', '峰值杆件为横担上弦 2×2 杆', '原文'],
  ['柱脚螺钉', '8 颗', '每个柱脚不超过 8 颗', '原文'],
  ['材料', 'E6 / ρ0.8 / 拉60 / 压30', '弹性模量 6 GPa、密度 0.8 g/cm³、顺纹抗拉 60、抗压 30 MPa', '原文'],
];

export default function Demo({ onExit }: { onExit: () => void }) {
  const [chapter, setChapter] = useState(0);
  const [sim, setSim] = useState<SimResult | null>(null);
  const [solve, setSolve] = useState<SolveResult | null>(null);
  const [model, setModel] = useState<Model>({ nodes: [], bars: [] });
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [dim, setDim] = useState<'2d' | '3d'>('2d');
  const [preset, setPreset] = useState<ViewPreset>('iso');
  const [view, setView] = useState<ViewState>({ ...VIEW_PRESETS.iso, zoom: 1, panX: 0, panY: 0 });
  const [full, setFull] = useState(false);
  const booted = useRef(false);
  const material: Material = DEFAULT_MATERIAL;
  const vars = DEFAULT_VARS;

  useEffect(() => {
    if (booted.current) return;
    booted.current = true;
    (async () => {
      try {
        const [s1, s2] = await Promise.all([
          simulateTower(vars, 4, 2, material),
          solveTower(vars, 4, 2, material),
        ]);
        if (!s1.ok || !s1.nodes || !s1.bars) {
          setErr(s1.error || '演示数据加载失败');
        } else {
          setSim(s1);
          const feet = new Set(s1.feet || []);
          const hangIds = new Set(Object.values(s1.hangs || {}));
          setModel({
            nodes: s1.nodes.map((n) => ({ id: n.id, x: n.x, y: n.y, z: n.z, fixed: feet.has(n.id), hang: hangIds.has(n.id) ? 'load' : undefined })),
            bars: s1.bars.map((b) => ({ id: b.id, n1: b.n1, n2: b.n2, group: b.group || 'column', section: vars.section_id })),
          });
        }
        setSolve(s2.error ? null : s2);
      } catch (e) {
        setErr(String((e as Error).message || e));
      } finally {
        setLoading(false);
      }
    })();
  }, [material, vars]);

  /* Esc 退出全屏 */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setFull(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const barValue = useMemo(() => {
    const m = new Map<string, number>();
    if (!sim?.bars?.length) return m;
    const max = Math.max(...sim.bars.map((b) => Math.abs(b.stress_MPa || 0)), 1e-9);
    sim.bars.forEach((b) => m.set(b.id, Math.abs(b.stress_MPa || 0) / max));
    return m;
  }, [sim]);

  const canvas = (
    <div className="relative h-full w-full">
      {dim === '2d' ? (
        <Canvas2D
          model={model} selection={{ kind: 'none' }} view={view}
          colorMode="group" barValue={barValue}
          onSelect={() => undefined} onMoveNode={() => undefined}
          onView={(v) => setView((p) => ({ ...p, ...v }))}
        />
      ) : (
        <Canvas3D
          model={model} selection={{ kind: 'none' }} view={view}
          colorMode="group" barValue={barValue}
          onSelect={() => undefined} onMoveNode={() => undefined}
        />
      )}
      <div className="absolute left-3 top-3 rounded-lg border border-white/10 bg-black/35 px-2.5 py-1.5 font-mono text-[10.5px] text-white/60 backdrop-blur">
        {model.nodes.length} 节点 · {model.bars.length} 杆件 · 挂点间距 500mm
      </div>
      <div className="absolute right-3 top-3 flex items-center gap-1.5">
        <div className="flex rounded-lg bg-black/35 p-0.5 backdrop-blur">
          {(['2d', '3d'] as const).map((k) => (
            <button key={k} onClick={() => setDim(k)} className={`rounded-md px-2.5 py-1 text-[11px] font-medium ${dim === k ? 'bg-white text-ink' : 'text-white/60'}`}>
              {k.toUpperCase()}
            </button>
          ))}
        </div>
        <button onClick={() => setFull((f) => !f)} className="rounded-lg border border-white/15 bg-black/35 px-2.5 py-1 text-[11px] text-white/80 backdrop-blur">
          {full ? '退出全屏' : '全屏'}
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex h-screen flex-col bg-canvas">
      <header className="flex h-[52px] shrink-0 items-center gap-3 border-b border-hairline bg-white/85 px-4 backdrop-blur-xl">
        <button onClick={onExit} className="rounded-lg px-2.5 py-1.5 text-[13px] text-sub transition hover:bg-canvas hover:text-ink">‹ 返回</button>
        <div className="h-4 w-px bg-line" />
        <span className="text-[14px] font-semibold tracking-tight">演示体系</span>
        <span className="rounded-md bg-emerald-50 px-1.5 py-0.5 text-[10.5px] font-semibold text-ok">内置赛题 · 零输入</span>
        <span className="ml-auto text-[11.5px] text-faint">{loading ? '云端内核加载中…' : err ? '加载失败' : '数据已就绪'}</span>
      </header>

      {/* 章节条 */}
      <div className="flex shrink-0 items-center gap-1 border-b border-hairline bg-white px-4 py-2">
        {CHAPTERS.map((c, i) => (
          <div key={c.n} className="flex items-center gap-1">
            <button
              onClick={() => setChapter(i)}
              className={`flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition ${chapter === i ? 'bg-ink text-white' : 'hover:bg-canvas'}`}
            >
              <span className={`font-mono text-[10px] ${chapter === i ? 'text-white/60' : 'text-faint'}`}>{c.n}</span>
              <span className="text-[12.5px] font-medium">{c.t}</span>
            </button>
            {i < CHAPTERS.length - 1 && <span className="px-0.5 text-[11px] text-line">›</span>}
          </div>
        ))}
      </div>

      <main className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-6xl px-6 py-6">
          {/* 01 赛题 */}
          {chapter === 0 && (
            <div className="grid gap-8 lg:grid-cols-[1fr_360px]">
              <div>
                <h1 className="text-[30px] font-bold tracking-tight">河海大学第十九届“奇思妙想”结构竞赛</h1>
                <p className="mt-2 max-w-3xl text-[14.5px] leading-relaxed text-sub">
                  输电塔模型设计与加载。竹条结构，塔身 + 两侧悬臂横担，在柱脚与横担端部施加三级荷载。
                  以下数据全部来自竞赛原件，本次演示不填任何参数。
                </p>
                <div className="mt-6 grid gap-3 sm:grid-cols-4">
                  {[
                    ['塔高', '600', 'mm'], ['底宽', '200', 'mm'], ['顶宽', '50', 'mm'],
                    ['横担总长', '500', 'mm'], ['横担离地', '400', 'mm'], ['横担高', '85', 'mm'],
                    ['柱脚螺钉', '≤8', '颗'], ['原件', '12', '页'],
                  ].map(([k, v, u]) => (
                    <div key={k} className="rounded-xl border border-hairline bg-white p-4">
                      <div className="text-[11.5px] text-faint">{k}</div>
                      <div className="mt-1 font-mono text-[24px] font-semibold leading-none">{v}<span className="ml-1 text-[11px] font-normal text-faint">{u}</span></div>
                    </div>
                  ))}
                </div>
                <div className="mt-5 rounded-xl border border-hairline bg-white p-4">
                  <div className="text-[12px] font-semibold text-sub">三级荷载工况</div>
                  <div className="mt-2 grid gap-2 sm:grid-cols-3 text-[12.5px]">
                    {[['L1', '4 kg', '左右对称 2+2'], ['L2', '6 kg', '不对称 4+2'], ['L3', '12 kg', '对称 6+6']].map(([l, k, d]) => (
                      <div key={l} className="rounded-lg bg-canvas px-3 py-2"><b className="font-mono">{l}</b> · {k} <span className="text-faint">（{d}）</span></div>
                    ))}
                  </div>
                </div>
              </div>

              <figure className="self-start overflow-hidden rounded-2xl border border-hairline bg-white">
                <img src={sideView} alt="原件第 6 页：模型制作区域尺寸侧视图" className="w-full" />
                <figcaption className="border-t border-hairline px-3 py-2 text-[11px] leading-relaxed text-faint">
                  原件第 6 页 · 模型制作区域尺寸（侧视图）。塔身 600 / 底 200 / 顶 50 / 横担 500、离地 400、高 85。
                </figcaption>
              </figure>
            </div>
          )}

          {/* 02 解读 */}
          {chapter === 1 && (
            <div>
              <h1 className="text-[26px] font-bold tracking-tight">从原件读出可计算的参数</h1>
              <p className="mt-2 text-[14px] text-sub">每一项都能回到原文；读不出的不填。演示用预置结果，真实使用中同一套链路会重新抽取。</p>
              <div className="mt-5 overflow-hidden rounded-xl border border-hairline bg-white">
                <table className="w-full border-collapse text-left">
                  <thead className="bg-canvas">
                    <tr className="text-[11px] text-faint">
                      <th className="px-4 py-2 font-medium">字段</th>
                      <th className="px-3 py-2 font-medium">采用值</th>
                      <th className="px-3 py-2 font-medium">原文证据</th>
                      <th className="px-4 py-2 font-medium">口径</th>
                    </tr>
                  </thead>
                  <tbody>
                    {DEMO_EVIDENCE.map(([k, v, raw, basis]) => (
                      <tr key={k} className="border-t border-hairline">
                        <td className="px-4 py-2.5 text-[12.5px] font-medium">{k}</td>
                        <td className="px-3 py-2.5 font-mono text-[12px] text-ink">{v}</td>
                        <td className="px-3 py-2.5 text-[11.5px] text-sub">{raw}</td>
                        <td className="px-4 py-2.5 text-[11px] text-faint">{basis}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 03 三维塔 */}
          {chapter === 2 && (
            <div>
              <div className="flex items-end justify-between">
                <div>
                  <h1 className="text-[26px] font-bold tracking-tight">结构模型</h1>
                  <p className="mt-1 text-[13.5px] text-sub">18 节点 / 56 杆件，按八个设计变量确定性生成；挂点位于横担端部。</p>
                </div>
                <div className="flex gap-1.5">
                  {(['iso', 'front', 'side', 'top'] as ViewPreset[]).map((p) => (
                    <button key={p} onClick={() => { setPreset(p); setView((v) => ({ ...v, ...VIEW_PRESETS[p], panX: 0, panY: 0 })); }}
                      className={`rounded-lg px-2.5 py-1 text-[11.5px] ${preset === p ? 'bg-ink text-white' : 'bg-white text-sub border border-line'}`}>
                      {{ iso: '轴测', front: '正视', side: '侧视', top: '俯视' }[p]}
                    </button>
                  ))}
                </div>
              </div>
              {!full && (
                <div className="mt-4 h-[520px] overflow-hidden rounded-2xl border border-hairline bg-deep">
                  {model.nodes.length ? canvas : <div className="grid h-full place-items-center text-[12.5px] text-white/50">{loading ? '加载中…' : err || '暂无结构'}</div>}
                </div>
              )}
            </div>
          )}

          {/* 04 六判据 */}
          {chapter === 3 && (
            <div>
              <h1 className="text-[26px] font-bold tracking-tight">六判据实算</h1>
              <p className="mt-1 text-[13.5px] text-sub">缺参数的判据如实标「不可判定」，不当作通过。</p>
              <div className="mt-4 grid gap-3 sm:grid-cols-3">
                {[
                  ['最大位移', `${sim?.max_disp_mm ?? '—'}`, 'mm'],
                  ['最大应力', `${sim?.max_stress_MPa ?? '—'}`, 'MPa'],
                  ['杆件数', `${model.bars.length}`, '根'],
                ].map(([k, v, u]) => (
                  <div key={k} className="rounded-xl border border-hairline bg-white p-4">
                    <div className="text-[11.5px] text-faint">{k}</div>
                    <div className="mt-1 font-mono text-[22px] font-semibold leading-none">{v}<span className="ml-1 text-[10.5px] font-normal text-faint">{u}</span></div>
                  </div>
                ))}
              </div>
              <div className="mt-4 overflow-hidden rounded-xl border border-hairline bg-white">
                {(solve?.criteria || []).map((c) => {
                  const fail = c.pass === false;
                  const und = !fail && (c.undecidable === true || c.pass == null);
                  return (
                    <div key={c.id} className="flex items-start gap-3 border-b border-hairline px-4 py-3 last:border-0">
                      <span className="mt-0.5 w-8 shrink-0 font-mono text-[11px] text-faint">{c.id}</span>
                      <div className="min-w-0 flex-1">
                        <div className="text-[13px] font-medium">{c.name || c.mechanism || ''}</div>
                        {c.mechanism && <div className="mt-0.5 line-clamp-2 text-[11px] leading-relaxed text-faint">{c.mechanism}</div>}
                      </div>
                      <span className="shrink-0 font-mono text-[12px] text-sub">{c.ratio != null ? Number(c.ratio).toFixed(3) : '—'}</span>
                      <span className={`shrink-0 rounded px-2 py-0.5 text-[10.5px] font-semibold ${fail ? 'bg-red-50 text-warn' : und ? 'bg-canvas text-faint' : 'bg-emerald-50 text-ok'}`}>
                        {fail ? '未通过' : und ? '不可判定' : '通过'}
                      </span>
                    </div>
                  );
                })}
                {!solve?.criteria?.length && <div className="px-4 py-6 text-center text-[12px] text-faint">{loading ? '加载中…' : '暂无判据结果'}</div>}
              </div>
              <p className="mt-3 text-[11px] text-faint">控制项：C-3 压杆整体稳定。2×2 开口截面长细比过大，欧拉稳定先于强度失效——这是结构本身的结论，不是实现错误。</p>
            </div>
          )}

          {/* 05 计算书 */}
          {chapter === 4 && (
            <div>
              <h1 className="text-[26px] font-bold tracking-tight">一页可归档的计算书</h1>
              <p className="mt-1 text-[13.5px] text-sub">参数、证据、结构、判据、边界全部落在一份自包含 HTML 里。</p>
              <div className="mt-5 grid gap-3 sm:grid-cols-2">
                {[
                  ['一、设计参数', `收分比 ${vars.taper_ratio} · 悬挑 ${vars.arm_overhang_mm}mm · 截面 ${vars.section_id}`],
                  ['二、抽取证据', `${DEMO_EVIDENCE.length} 项，逐条附原文`],
                  ['三、结构', `${model.nodes.length} 节点 · ${model.bars.length} 杆件`],
                  ['四、求解结果', `位移 ${sim?.max_disp_mm ?? '—'}mm · 应力 ${sim?.max_stress_MPa ?? '—'}MPa · ${solve?.criteria?.length ?? 0} 条判据`],
                ].map(([k, v]) => (
                  <div key={k} className="rounded-xl border border-hairline bg-white p-4">
                    <div className="text-[12px] font-semibold">{k}</div>
                    <div className="mt-1 text-[12.5px] text-sub">{v}</div>
                  </div>
                ))}
              </div>
              <button
                onClick={() => void (async () => {
                  /* 图件证据：原件正投影侧视图嵌入计算书（docx ImageRun / HTML img） */
                  let sideImg: { dataUrl: string; w: number; h: number } | null = null;
                  try {
                    const blob = await (await fetch(sideView)).blob();
                    const dataUrl = await new Promise<string>((res, rej) => {
                      const fr = new FileReader();
                      fr.onload = () => res(String(fr.result));
                      fr.onerror = () => rej(fr.error);
                      fr.readAsDataURL(blob);
                    });
                    const w = await new Promise<number>((res) => {
                      const im = new Image();
                      im.onload = () => res(im.naturalWidth);
                      im.onerror = () => res(0);
                      im.src = dataUrl;
                    });
                    const h = w ? Math.round((w * 0.72) / 1.0) : 0;
                    sideImg = w ? { dataUrl, w, h } : null;
                  } catch { /* 图加载失败不阻塞导出，如实省略 */ }
                  await downloadReportDocx({
                    vars, material, loads: { kgLeft: 4, kgRight: 2 }, model, sim, solve,
                    fields: DEMO_EVIDENCE.map(([label, value, raw]) => ({ key: label, label, value, raw, line: null, status: 'adopted' as const })),
                    sourceName: '河海大学第十九届结构竞赛原件（预置）',
                    title: '输电塔设计计算书（演示）',
                    requirement: '输电塔模型设计与加载：竹条格构塔身 + 两侧悬臂横担，柱脚固定、横担端部挂点施加三级荷载，结构须满足强度、稳定、挠度等判据。',
                    loadCases: [
                      { label: 'L1 一级', totalKg: 4, dist: '左右对称 2+2', note: '常规工况' },
                      { label: 'L2 二级', totalKg: 6, dist: '不对称 4+2（左4 右2）', note: '控制工况（本报告实算）' },
                      { label: 'L3 三级', totalKg: 12, dist: '左右对称 6+6', note: '极限工况' },
                    ],
                    images: sideImg ? [{ label: '赛题原件 · 正投影侧视图（第 6 页）', ...sideImg }] : [],
                  });
                })()}
                className="mt-5 rounded-xl bg-action px-5 py-2.5 text-[13px] font-semibold text-white transition hover:bg-actionHover"
              >
                导出计算书（Word）
              </button>
            </div>
          )}
        </div>
      </main>

      {/* 上一章 / 下一章 */}
      <footer className="flex h-[56px] shrink-0 items-center gap-3 border-t border-hairline bg-white px-4">
        <span className="text-[11.5px] text-faint">第 {chapter + 1} / {CHAPTERS.length} 章 · {CHAPTERS[chapter].d}</span>
        <div className="ml-auto flex gap-2">
          <button
            onClick={() => setChapter((c) => Math.max(0, c - 1))}
            disabled={chapter === 0}
            className="rounded-lg border border-line px-3.5 py-1.5 text-[12.5px] text-sub transition hover:border-ink/30 hover:text-ink disabled:opacity-40"
          >
            上一章
          </button>
          {chapter < CHAPTERS.length - 1 ? (
            <button onClick={() => setChapter((c) => c + 1)} className="rounded-lg bg-ink px-4 py-1.5 text-[12.5px] font-medium text-white transition hover:bg-black">
              下一章
            </button>
          ) : (
            <button onClick={onExit} className="rounded-lg bg-action px-4 py-1.5 text-[12.5px] font-medium text-white transition hover:bg-actionHover">
              进入真实使用
            </button>
          )}
        </div>
      </footer>

      {/* 全屏画布 */}
      {full && (
        <div className="fixed inset-0 z-50 bg-deep">
          {canvas}
          <button onClick={() => setFull(false)} className="absolute right-4 top-4 rounded-lg border border-white/20 bg-black/50 px-3 py-1.5 text-[12px] text-white">退出全屏（Esc）</button>
        </div>
      )}
    </div>
  );
}
