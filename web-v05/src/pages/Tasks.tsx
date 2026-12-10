import { useEffect, useMemo, useState } from 'react';
import { Top } from '../phase0/Shell';

/* 任务台（业务入口）
 * 这里不是展示页：没有文案区、没有功能介绍卡。一张接单台账 + 两个动作。
 * 数据全部来自 /api/instances（实例仓库真实目录），不推断"已建模/已交付"这类仓库里没有的状态。
 * 同一份材料（sha256 前 8 位相同）重复接单会合并成一行，只保留最近一次，并如实标出重复次数。 */

type Row = {
  instance_id: string;
  created_at: string | null;
  filename: string | null;
  bytes: number | null;
  read_method: string | null;
  read_quality: { total?: number; cjkRatio?: number; usable?: boolean } | number | null;
  is_constraint_doc: boolean | null;
  keyword_hits: number | null;
  keyword_total: number | null;
  facts_total: number;
  facts_with_value: number;
  unresolved: number;
};

type Merged = Row & { dup: number; sha: string };

const fmtBytes = (n: number | null) => {
  if (n == null) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
};
const fmtTime = (s: string | null) => {
  if (!s) return '—';
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s;
  const p = (x: number) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

/* 读入质量：usable=false 就是读不出字，不能当"已读"。 */
function readCell(q: Row['read_quality'], method: string | null) {
  if (q == null || typeof q === 'number') return { text: method || '—', ok: null as boolean | null };
  const total = q.total ?? 0;
  const ratio = q.cjkRatio;
  const ok = q.usable !== false && total > 0;
  const extra = typeof ratio === 'number' ? ` · 中文 ${(ratio * 100).toFixed(0)}%` : '';
  return { text: `${ok ? '可用' : '不可用'} · ${total} 字${extra}`, ok };
}

export default function Tasks() {
  const [rows, setRows] = useState<Row[]>([]);
  const [state, setState] = useState<'loading' | 'ok' | 'err'>('loading');
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/instances', { cache: 'no-store' })
      .then((r) => r.json())
      .then((j) => {
        if (j && j.ok) { setRows(j.instances || []); setState('ok'); }
        else { setErr(j && j.error ? j.error : '台账返回异常'); setState('err'); }
      })
      .catch((e) => { setErr(String(e && e.message ? e.message : e)); setState('err'); });
  }, []);

  const merged = useMemo<Merged[]>(() => {
    const map = new Map<string, Merged>();
    for (const r of rows) {
      const sha = String(r.instance_id).split('-').pop() || r.instance_id;
      const prev = map.get(sha);
      if (!prev) map.set(sha, { ...r, dup: 1, sha });
      else map.set(sha, { ...prev, dup: prev.dup + 1 });
    }
    return Array.from(map.values()).sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  }, [rows]);

  const usableCount = merged.filter((r) => r.is_constraint_doc).length;
  /* 台账摘要只回答三件事：有几份能用的材料、要件集齐了没有、有多少白接的单 */
  const unreadable = merged.filter((r) => {
    const q = r.read_quality;
    return q != null && typeof q === 'object' && (q.usable === false || !q.total);
  }).length;
  const factsReady = merged.filter((r) => r.facts_with_value > 0).length;
  const dupTotal = merged.reduce((s, r) => s + (r.dup - 1), 0);

  return (
    <div className="v1-app" style={{ background: '#f5f5f7', minHeight: '100vh' }}>
      <Top path="/" showNav />

      <main className="mx-auto w-full max-w-[1180px] px-5 py-6">
        {/* 工具行：动作在前，计数在后 */}
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <a
            href="/design"
            className="rounded-lg bg-[#0071e3] px-3.5 py-2 text-[13.5px] font-semibold text-white transition hover:bg-[#0077ed]"
          >
            接一单（上传对象文件）
          </a>
          <a
            href="/design?seed=builtin"
            className="rounded-lg border border-[#d2d2d7] bg-white px-3.5 py-2 text-[13.5px] font-medium text-[#1d1d1f] transition hover:border-[#0071e3] hover:text-[#0071e3]"
          >
            用内置赛题起一单
          </a>
          <span className="ml-auto text-[12.5px] text-[#86868b]">
            {state === 'ok' ? (
              <>
                台账 {merged.length} 份材料{rows.length !== merged.length ? `（原始记录 ${rows.length} 条，已按文件指纹合并重复）` : ''}
                {usableCount ? ` · 其中 ${usableCount} 份判为约束文件` : ''}
              </>
            ) : state === 'loading' ? '正在读台账…' : '台账不可用'}
          </span>
        </div>

        {state === 'err' && (
          <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-700">
            读台账失败：{err}
          </div>
        )}

        {/* 摘要：不是指标卡，是一句话把下一步要点出来 */}
        {state === 'ok' && merged.length > 0 && (
          <div className="mb-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-[12.5px]">
            <span className="text-[#1d1d1f]">
              要件已集齐 <b className="tabular-nums">{factsReady}</b> / {merged.length} 份
              {factsReady === 0 && <span className="ml-1 text-[#b42318]">—— 全部待补，先打开逐项确认</span>}
            </span>
            {unreadable > 0 && (
              <span className="text-[#b42318]">读入不可用 {unreadable} 份（扫描件需送模型重读）</span>
            )}
            {dupTotal > 0 && <span className="text-[#86868b]">同一文件重复接单 {dupTotal} 次，可清理</span>}
          </div>
        )}

        {/* 台账本体：表格式，一屏能看完；没有卡片、没有插图 */}
        <div className="overflow-hidden rounded-xl border border-[#e8e8ed] bg-white">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-[#e8e8ed] text-[12px] text-[#86868b]">
                <th className="px-4 py-2.5 font-medium">任务号</th>
                <th className="px-3 py-2.5 font-medium">材料</th>
                <th className="px-3 py-2.5 font-medium">接收时间</th>
                <th className="px-3 py-2.5 font-medium">读入</th>
                <th className="px-3 py-2.5 font-medium">判定</th>
                <th className="px-3 py-2.5 font-medium">要件</th>
                <th className="px-4 py-2.5 text-right font-medium">操作</th>
              </tr>
            </thead>
            <tbody>
              {merged.length === 0 && state === 'ok' && (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-[13px] text-[#86868b]">
                    台账里还没有材料。先接一单。
                  </td>
                </tr>
              )}
              {merged.map((r) => {
                const rd = readCell(r.read_quality, r.read_method);
                const isDoc = r.is_constraint_doc;
                return (
                  <tr key={r.instance_id} className="border-b border-[#f2f2f5] align-middle last:border-0 hover:bg-[#fafafc]">
                    <td className="px-4 py-2.5">
                      <div className="font-mono text-[12px] text-[#1d1d1f]">{r.instance_id}</div>
                      {r.dup > 1 && <div className="mt-0.5 text-[11px] text-[#a1a1a6]">同一文件重复接单 {r.dup} 次</div>}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="max-w-[220px] truncate text-[13px] text-[#1d1d1f]" title={r.filename || ''}>{r.filename || '—'}</div>
                      <div className="text-[11px] text-[#a1a1a6]">{fmtBytes(r.bytes)}</div>
                    </td>
                    <td className="px-3 py-2.5 text-[12.5px] tabular-nums text-[#6e6e73]">{fmtTime(r.created_at)}</td>
                    <td className="px-3 py-2.5">
                      <span className={`text-[12.5px] ${rd.ok === false ? 'text-[#b42318]' : rd.ok === true ? 'text-[#0a7a33]' : 'text-[#6e6e73]'}`}>
                        {rd.text}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-[12.5px]">
                      {isDoc == null ? (
                        <span className="text-[#a1a1a6]">—</span>
                      ) : isDoc ? (
                        <span className="text-[#0a7a33]">约束文件</span>
                      ) : (
                        <span className="text-[#b42318]">
                          非约束文件
                          {r.keyword_hits != null && r.keyword_total ? `（命中 ${r.keyword_hits}/${r.keyword_total}）` : ''}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-[12.5px] tabular-nums">
                      <span className={r.facts_with_value === 0 ? 'text-[#b42318]' : 'text-[#1d1d1f]'}>
                        {r.facts_with_value} / {r.facts_total}
                      </span>
                      {r.unresolved > 0 && <span className="ml-1 text-[11px] text-[#a1a1a6]">待确认 {r.unresolved}</span>}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <a
                        href={`/design?instance=${encodeURIComponent(r.instance_id)}`}
                        className="rounded-md border border-[#d2d2d7] px-2.5 py-1 text-[12.5px] text-[#1d1d1f] transition hover:border-[#0071e3] hover:text-[#0071e3]"
                      >
                        打开
                      </a>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* 台账读什么、不读什么，写在下面，避免把"有记录"误当"已交付" */}
        <p className="mt-3 text-[11.5px] leading-relaxed text-[#a1a1a6]">
          台账只列实例仓库里真实存在的记录：材料名、接收时间、读入字数与中文占比、约束文件判定、要件有值数。
          「已建模 / 已交付」不在仓库字段里，所以不显示——需要交付状态就看作业台右栏的实算结论与交付记录。
        </p>
      </main>
    </div>
  );
}