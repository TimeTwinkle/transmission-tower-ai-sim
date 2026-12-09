/* 抽取结果对照：原文值 / 证据行 / 采用值 / 状态 四列，逐字段可核对再采用。
 * 不隐藏任何"没读出来"的字段——missing 与 rejected 如实展示。 */
import type { ExtractResult, MappedParams } from '../services/extract';

const STATUS_LABEL: Record<string, { t: string; cls: string }> = {
  adopted: { t: '采用', cls: 'bg-emerald-50 text-ok' },
  missing: { t: '未读出', cls: 'bg-canvas text-faint' },
  rejected: { t: '需人工', cls: 'bg-amber-50 text-amber-700' },
};

export default function ExtractReview({
  extraction, mapped, onAdopt, onClose, onReextract, busy,
}: {
  extraction: ExtractResult;
  mapped: MappedParams;
  onAdopt: () => void;
  onClose: () => void;
  onReextract: () => void;
  busy: boolean;
}) {
  const adopted = mapped.fields.filter((f) => f.status === 'adopted').length;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-6 backdrop-blur-sm">
      <div className="flex max-h-[86vh] w-full max-w-[980px] flex-col overflow-hidden rounded-2xl bg-white shadow-lift">
        {/* 头 */}
        <div className="flex items-center gap-3 border-b border-hairline px-5 py-3.5">
          <div>
            <div className="text-[15px] font-semibold tracking-tight">解读结果对照</div>
            <div className="mt-0.5 text-[11.5px] text-faint">
              采用 {adopted} / {mapped.fields.length} 项 · 每项都对照原文证据，未读出的不采用
            </div>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <button onClick={onReextract} disabled={busy} className="rounded-lg border border-line px-3 py-1.5 text-[12.5px] text-sub transition hover:border-ink/30 hover:text-ink disabled:opacity-50">
              重新抽取
            </button>
            <button onClick={onClose} className="rounded-lg px-3 py-1.5 text-[12.5px] text-sub transition hover:bg-canvas">
              关闭
            </button>
          </div>
        </div>

        {/* 表 */}
        <div className="thin-scroll min-h-0 flex-1 overflow-y-auto">
          <table className="w-full border-collapse text-left">
            <thead className="sticky top-0 z-10 bg-canvas/95 backdrop-blur">
              <tr className="text-[11px] text-faint">
                <th className="w-[132px] px-4 py-2 font-medium">字段</th>
                <th className="w-[190px] px-2 py-2 font-medium">原文证据</th>
                <th className="px-2 py-2 font-medium">采用值</th>
                <th className="w-[72px] px-4 py-2 font-medium">状态</th>
              </tr>
            </thead>
            <tbody>
              {mapped.fields.map((f) => {
                const st = STATUS_LABEL[f.status];
                return (
                  <tr key={f.key} className="border-t border-hairline align-top">
                    <td className="px-4 py-2.5 text-[12.5px] font-medium text-ink">{f.label}</td>
                    <td className="px-2 py-2.5">
                      {f.raw ? (
                        <div className="text-[11.5px] leading-relaxed text-sub">
                          「{f.raw.length > 80 ? f.raw.slice(0, 80) + '…' : f.raw}」
                          {f.line != null && <span className="ml-1 text-[10.5px] text-faint">L{f.line}</span>}
                        </div>
                      ) : (
                        <span className="text-[11.5px] text-faint">—</span>
                      )}
                    </td>
                    <td className="px-2 py-2.5">
                      <div className="font-mono text-[12px] text-ink">{f.value ?? '—'}</div>
                      {f.note && <div className="mt-0.5 text-[10.5px] leading-relaxed text-faint">{f.note}</div>}
                    </td>
                    <td className="px-4 py-2.5">
                      <span className={`inline-block rounded px-1.5 py-0.5 text-[10.5px] font-semibold ${st.cls}`}>{st.t}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          {extraction.boundary && (
            <div className="border-t border-hairline px-4 py-3">
              <div className="text-[11px] font-semibold text-faint">边界声明（模型自述）</div>
              <p className="mt-1 text-[11.5px] leading-relaxed text-sub">{extraction.boundary}</p>
            </div>
          )}
          {!!extraction.unresolved?.length && (
            <div className="border-t border-hairline px-4 py-3">
              <div className="text-[11px] font-semibold text-faint">未解决的字段</div>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {extraction.unresolved.map((u) => (
                  <span key={u} className="rounded bg-canvas px-1.5 py-0.5 font-mono text-[10.5px] text-sub">{u}</span>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* 底 */}
        <div className="flex items-center gap-2 border-t border-hairline bg-white px-5 py-3">
          <span className="text-[11.5px] text-faint">采用后会用这些参数重建结构并实算，画布随之更新。</span>
          <div className="ml-auto flex items-center gap-2">
            <button onClick={onClose} className="rounded-lg border border-line px-3.5 py-1.5 text-[12.5px] text-sub transition hover:border-ink/30 hover:text-ink">
              先不采用
            </button>
            <button onClick={onAdopt} disabled={busy} className="rounded-lg bg-action px-4 py-1.5 text-[12.5px] font-semibold text-white transition hover:bg-actionHover disabled:opacity-60">
              {busy ? '重算中…' : '采用并求解'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
