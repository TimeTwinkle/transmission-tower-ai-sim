import { useEffect, useState } from 'react';
import { Badge } from '../phase0/ui';

type Brief = { domain?: string; object?: string; goals?: string[]; is_task?: boolean; one_liner?: string };
type Verdict = { kind?: string; text?: string; why?: string; theme?: string };
type Relation = { kind?: string; meaning?: string };
type Gate = {
  verdict?: string; note?: string;
  constraints?: number; verdicts?: number; relations?: number;
  dims_filled?: number; dims_total?: number; domain?: string;
};
type ReadResult = {
  ok?: boolean; name?: string; text_len?: number;
  brief?: Brief; verdicts?: Verdict[]; relations?: Relation[]; gate?: Gate;
  boundary?: string; error?: string;
};

/* 要求解读：内置赛题原文 → 服务端解读（约束 / 判据 / 关系 / 结论门）。
 * 只读展示，逐项带原文证据；读不出的不编造。 */
export default function RequirementPanel() {
  const [data, setData] = useState<ReadResult | null>(null);
  const [rawName, setRawName] = useState('');
  const [err, setErr] = useState('');
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const b = await fetch('/api/requirement/builtin', { cache: 'no-store' }).then((r) => r.json());
        if (!live) return;
        setRawName(String(b.name || '内置赛题'));
        const r = await fetch('/api/requirement/read', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: b.text || '', name: b.name || '内置赛题' }),
        }).then((x) => x.json());
        if (!live) return;
        if (!r.ok) throw new Error(r.error || '解读失败');
        setData(r);
      } catch (e) {
        if (live) setErr(String((e as Error).message || e));
      }
    })();
    return () => { live = false; };
  }, []);

  const g = data?.gate;
  const verdicts = data?.verdicts || [];
  const relations = data?.relations || [];

  return (
    <div className="v1-req">
      <div className="v1-req-head">
        <div>
          <div className="v1-req-title">要求解读 · {rawName || data?.name || '内置赛题'}</div>
          <div className="v1-muted">任务获取的第一步：把赛题原文读成可执行约束、判据与关系，逐项回得到原文。</div>
        </div>
        {g && (
          <Badge tone={g.verdict === 'accepted' ? 'ok' : 'warn'}>
            {g.verdict === 'accepted' ? '可进入设计流程' : (g.verdict || '待复核')}
          </Badge>
        )}
      </div>

      {err && <div className="v1-error">要求解读不可用：{err}</div>}
      {!data && !err && <div className="v1-muted">解读中…</div>}

      {data && (
        <>
          <p className="v1-req-oneliner">{data.brief?.one_liner || g?.note || '—'}</p>

          <div className="v1-req-stats">
            <div><span>领域</span><b>{data.brief?.domain || g?.domain || '—'}</b></div>
            <div><span>硬约束</span><b>{g?.constraints ?? '—'}</b></div>
            <div><span>判据 / 失效点</span><b>{g?.verdicts ?? '—'}</b></div>
            <div><span>条件关系</span><b>{g?.relations ?? '—'}</b></div>
            <div><span>维度覆盖</span><b>{g ? `${g.dims_filled ?? '—'} / ${g.dims_total ?? '—'}` : '—'}</b></div>
            <div><span>原文长度</span><b>{data.text_len ?? '—'}</b></div>
          </div>

          {!!data.brief?.goals?.length && (
            <div className="v1-req-goals">
              {data.brief.goals.map((x) => <span key={x}>{x}</span>)}
            </div>
          )}

          <div className="v1-req-cols">
            <div className="v1-req-col">
              <div className="v1-req-col-hd">量化红线 / 判据 <span>{verdicts.length}</span></div>
              <ol className="v1-req-list">
                {verdicts.slice(0, 8).map((v, i) => (
                  <li key={i}>
                    <div className="v1-req-li-hd">
                      <Badge tone="brand">{v.kind || '约束'}</Badge>
                      {v.theme && <span className="v1-req-theme">{v.theme}</span>}
                    </div>
                    <div className="v1-req-text">{v.text}</div>
                    {v.why && <div className="v1-req-why">{v.why}</div>}
                  </li>
                ))}
              </ol>
            </div>

            <div className="v1-req-col">
              <div className="v1-req-col-hd">关键关系 <span>{relations.length}</span></div>
              <ol className="v1-req-list">
                {relations.slice(0, 8).map((r, i) => (
                  <li key={i}>
                    <div className="v1-req-li-hd"><Badge tone="neutral">{r.kind || '关系'}</Badge></div>
                    <div className="v1-req-why">{r.meaning}</div>
                  </li>
                ))}
              </ol>
            </div>
          </div>

          {data.boundary && <div className="v1-req-boundary">{data.boundary}</div>}
          <button className="v1-req-toggle" onClick={() => setOpen((v) => !v)}>
            {open ? '收起完整判据' : `查看完整判据（${verdicts.length} 条）`}
          </button>
          {open && (
            <ol className="v1-req-list v1-req-all">
              {verdicts.map((v, i) => (
                <li key={i}>
                  <div className="v1-req-li-hd">
                    <Badge tone="brand">{v.kind || '约束'}</Badge>
                    {v.theme && <span className="v1-req-theme">{v.theme}</span>}
                  </div>
                  <div className="v1-req-text">{v.text}</div>
                  {v.why && <div className="v1-req-why">{v.why}</div>}
                </li>
              ))}
            </ol>
          )}
        </>
      )}
    </div>
  );
}
