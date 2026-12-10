import { useEffect, useMemo, useState } from 'react';
import { Badge, Button, DataTable, Panel, Stat } from '../phase0/ui';

type Caps = {
  ok?: boolean; version?: string;
  architecture?: string; model_location?: string;
  cloud_reachable?: { ok?: boolean; error?: string | null };
  llm_mode?: string; llm_mode_note?: string;
  cloud_model?: { configured?: boolean; project?: string; functions?: Array<{ name: string; role: string }> };
  vision?: Record<string, unknown>;
  kernel?: Record<string, unknown>;
  note?: string;
};
type Slot = {
  id?: string; label?: string; aliases?: string[]; dimension?: string;
  unit?: string; role?: string; observed?: unknown; source?: string;
};
type ShapeGroup = { id?: string; label?: string; note?: string; slots?: Slot[] };
type Paradigm = {
  ok?: boolean; sample?: string; sample_chars?: number; induction_mode?: string;
  shape?: ShapeGroup[]; values?: Record<string, unknown>;
  llm_summary?: string; note?: string;
};

const fmtVal = (v: unknown): string => {
  if (v == null) return '—';
  if (Array.isArray(v)) return v.join(' / ');
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
};

export default function AgentPage() {
  const [caps, setCaps] = useState<Caps | null>(null);
  const [par, setPar] = useState<Paradigm | null>(null);
  const [err, setErr] = useState('');
  const [analysis, setAnalysis] = useState<Record<string, unknown> | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeErr, setAnalyzeErr] = useState('');
  /* 自定义样本归纳（/api/agent/induce）：粘贴一段赛题/计算书文本，归纳成槽位范式 */
  const [sample, setSample] = useState('');
  const [induced, setInduced] = useState<Paradigm | null>(null);
  const [inducing, setInducing] = useState(false);
  const [induceErr, setInduceErr] = useState('');

  const runInduce = async () => {
    if (!sample.trim()) { setInduceErr('请先粘贴一段样本文本'); return; }
    setInducing(true); setInduceErr(''); setInduced(null);
    try {
      const r = await fetch('/api/agent/induce', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: sample, sample_text: sample }),
      }).then((x) => x.json());
      if (!r.ok) throw new Error(String(r.error || '归纳失败'));
      setInduced(r as Paradigm);
    } catch (e) {
      setInduceErr(String((e as Error).message || e));
    } finally { setInducing(false); }
  };

  const runAnalyze = async () => {
    setAnalyzing(true);
    setAnalyzeErr('');
    try {
      const r = await fetch('/api/agent/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      }).then((x) => x.json());
      if (!r.ok) throw new Error(String(r.error || '分析失败'));
      setAnalysis(r);
    } catch (e) {
      setAnalyzeErr(String((e as Error).message || e));
    } finally {
      setAnalyzing(false);
    }
  };

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const c = await fetch('/api/agent/capabilities', { cache: 'no-store' }).then((r) => r.json());
        if (!live) return;
        if (!c.ok) throw new Error(c.error || '能力状态读取失败');
        setCaps(c);
      } catch (e) {
        if (live) setErr(String((e as Error).message || e));
      }
      /* 范式归纳可能走云端 LLM，冷启动较慢：单独请求，失败重试一次 */
      try {
        let p = await fetch('/api/agent/paradigm', { cache: 'no-store' }).then((r) => r.json());
        if (p && p.ok === false) {
          await new Promise((r) => setTimeout(r, 1500));
          p = await fetch('/api/agent/paradigm', { cache: 'no-store' }).then((r) => r.json());
        }
        if (live) setPar(p);
      } catch (e) {
        if (live) setErr(String((e as Error).message || e));
      }
    })();
    return () => { live = false; };
  }, []);

  const groups = par?.shape || [];
  const slotCount = useMemo(() => groups.reduce((n, g) => n + (g.slots || []).length, 0), [groups]);

  return (
    <div className="v1-one-col">
      <div className="v1-vv-head">
        <div>
          <div className="v1-vv-title">Agent · 范式归纳与强约束证据</div>
          <div className="v1-muted">NODE 计算是强约束层；Agent 负责把赛题归纳成槽位范式、给证据，不替代实算。</div>
        </div>
        <Badge tone={err ? 'bad' : caps?.cloud_model?.configured ? 'ok' : 'warn'}>
          {err ? '加载失败' : caps?.cloud_model?.configured ? '云端模型已接入' : '模型未绑定'}
        </Badge>
      </div>

      {err && <Panel title="加载失败"><div className="v1-error">{err}</div></Panel>}

      <Panel title="计算书分析 · NODE 复算" extra="强约束层">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10, flexWrap: 'wrap' }}>
          <Button variant="primary" disabled={analyzing} onClick={() => { void runAnalyze(); }}>
            {analyzing ? '分析中（含真实内核求解）…' : '分析内置赛题'}
          </Button>
          {analyzeErr && <span className="v1-error">{analyzeErr}</span>}
        </div>
        {analysis && <AnalysisView r={analysis} />}
        {!analysis && !analyzing && (
          <div className="v1-muted">点击「分析内置赛题」：本地内核解析 → 归纳 → 复算 → 锚点核验，全链路真实函数，非文本分析。</div>
        )}
      </Panel>

      <Panel title="自定义样本归纳" extra="粘贴赛题 / 计算书文本 → 槽位范式">
        <textarea
          value={sample}
          onChange={(e) => setSample(e.target.value)}
          placeholder="粘贴一段赛题要求或计算书正文（例如截面目录、材料、荷载、几何约束等），系统归纳成通用槽位范式。"
          className="field"
          rows={5}
          style={{ width: '100%', resize: 'vertical', fontFamily: 'inherit' }}
        />
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 10, flexWrap: 'wrap' }}>
          <Button variant="primary" disabled={inducing} onClick={() => { void runInduce(); }}>
            {inducing ? '归纳中（云端 LLM，冷启动可能较慢）…' : '归纳这段样本'}
          </Button>
          {induceErr && <span className="v1-error">{induceErr}</span>}
        </div>
        {induced && (
          <div style={{ marginTop: 12 }}>
            {induced.llm_summary && <p className="v1-note" style={{ marginBottom: 8 }}>{induced.llm_summary}</p>}
            {(induced.shape || []).map((g) => (
              <Panel key={g.id || g.label} title={g.label || g.id || '范式组'} extra={`${(g.slots || []).length} 槽位`}>
                {g.note && <p className="v1-note" style={{ marginBottom: 8 }}>{g.note}</p>}
                <DataTable
                  head={['槽位', '维度', '角色', '观测值', '来源']}
                  rows={(g.slots || []).map((s) => [
                    s.label || s.id || '—',
                    s.dimension || '—',
                    s.role || '—',
                    `${fmtVal(s.observed)}${s.unit ? ' ' + s.unit : ''}`,
                    s.source || '—',
                  ])}
                />
              </Panel>
            ))}
          </div>
        )}
      </Panel>

      <div className="v1-stats v1-stats-4">
        <Stat label="归纳模式" value={par?.induction_mode || '—'} />        <Stat label="范式组 / 槽位" value={`${groups.length} / ${slotCount}`} />
        <Stat label="样例字数" value={par?.sample_chars ?? '—'} />
        <Stat label="内核" value={caps?.kernel ? '已注入' : '—'} />
      </div>

      <div className="v1-vv-grid">
        <Panel title="能力状态" extra={caps?.version || ''}>
          <ul className="v1-vv-list">
            <li>LLM 模式：<b>{caps?.llm_mode || '—'}</b>{caps?.llm_mode_note ? `（${caps.llm_mode_note}）` : ''}</li>
            <li>云端可达：<b>{caps?.cloud_reachable?.ok ? '是' : '否'}</b>{caps?.cloud_reachable?.error ? ` · ${caps.cloud_reachable.error}` : ''}</li>
            <li>模型位置：{caps?.model_location || '—'}</li>
            <li>架构：{caps?.architecture || '—'}</li>
          </ul>
        </Panel>
        <Panel title="云端模型管线" extra={`${caps?.cloud_model?.functions?.length ?? 0} 个函数`}>
          <DataTable
            head={['函数', '职责']}
            rows={(caps?.cloud_model?.functions || []).map((f) => [f.name, f.role])}
          />
        </Panel>
      </div>

      {par?.llm_summary && (
        <Panel title="范式摘要" extra={par.sample || ''}>
          <p className="v1-note">{par.llm_summary}</p>
        </Panel>
      )}

      {!par && !err && <Panel title="范式归纳"><div className="v1-muted">归纳中（云端 LLM，冷启动可能较慢）…</div></Panel>}

      {groups.map((g) => (
        <Panel key={g.id || g.label} title={g.label || g.id || '范式组'} extra={`${(g.slots || []).length} 槽位`}>
          {g.note && <p className="v1-note" style={{ marginBottom: 8 }}>{g.note}</p>}
          <DataTable
            head={['槽位', '维度', '角色', '观测值', '来源', '别名']}
            rows={(g.slots || []).map((s) => [
              s.label || s.id || '—',
              s.dimension || '—',
              s.role || '—',
              `${fmtVal(s.observed)}${s.unit ? ' ' + s.unit : ''}`,
              s.source || '—',
              (s.aliases || []).join(' / ') || '—',
            ])}
          />
        </Panel>
      ))}

      {par?.note && <Panel title="说明"><p className="v1-note">{par.note}</p></Panel>}

      <footer className="v1-statusbar">
        <span>{par?.sample ? `样例：${par.sample}` : '加载中…'}</span>
        <span>只读 · 本地内核 8900</span>
      </footer>
    </div>
  );
}

/* ---------- /api/agent/analyze 结果视图（真实内核复算，非文本分析） ---------- */
type CritItem = { id: string; name: string; pass: boolean; ratio?: number | null; source_kind?: string };
type CaseItem = {
  load_case: string;
  responses?: { deflection_mm?: number; member_stress_MPa?: number };
  criteria?: CritItem[];
  failure_sequence?: string[];
  model_meta?: { n_nodes?: number; n_bars?: number; mass_g?: number };
};
type AnalyzeOut = {
  ok?: boolean;
  analysis?: {
    one_liner?: string; verdict?: string;
    coverage?: { matched?: number; total?: number; percent?: number };
    gaps?: Array<string | string[]>;
    disclaimer?: string;
  };
  constraints?: {
    cases?: CaseItem[];
    final_authority?: string;
    correction_count?: number; unverified_count?: number;
  };
  agent?: { elapsed_ms?: number };
};

function AnalysisView({ r }: { r: unknown }) {
  const a = r as AnalyzeOut;
  const an = a.analysis;
  const con = a.constraints;
  const cases = con?.cases || [];
  const gapCount = Array.isArray(an?.gaps) ? an.gaps.length : 0;
  const gapNames = (an?.gaps || []).slice(0, 8).map((g) => (Array.isArray(g) ? g.join(' / ') : String(g)));

  return (
    <div>
      {an?.one_liner && <p className="v1-note" style={{ marginBottom: 10 }}>{an.one_liner}</p>}
      <div className="v1-stats v1-stats-4" style={{ marginBottom: 12 }}>
        <Stat label="结论" value={an?.verdict || '—'} />
        <Stat label="名称项命中" value={an?.coverage ? `${an.coverage.matched} / ${an.coverage.total}` : '—'} />
        <Stat label="缺失项" value={gapCount || '—'} />
        <Stat label="AGENT 耗时" value={a.agent?.elapsed_ms != null ? `${Math.round(a.agent.elapsed_ms)} ms` : '—'} />
      </div>

      {gapCount > 0 && (
        <Panel title={`未命中名称项 ${gapCount}`} extra="只标注缺失，不填 0、不猜值">
          <p className="v1-note">{gapNames.join('、')}{gapCount > 8 ? ' …' : ''}</p>
        </Panel>
      )}

      {cases.map((c, i) => {
        const crit = c.criteria || [];
        const failed = crit.filter((x) => !x.pass);
        return (
          <Panel key={c.load_case || i} title={c.load_case || `工况 ${i + 1}`} extra={
            c.model_meta ? `${c.model_meta.n_nodes ?? '?'} 节点 / ${c.model_meta.n_bars ?? '?'} 杆 · ${(c.model_meta.mass_g ?? 0).toFixed(1)} g` : ''
          }>
            <div className="v1-stats v1-stats-4" style={{ marginBottom: 8 }}>
              <Stat label="位移" value={c.responses?.deflection_mm != null ? c.responses.deflection_mm.toFixed(3) : '—'} unit="mm" />
              <Stat label="最大应力" value={c.responses?.member_stress_MPa != null ? c.responses.member_stress_MPa.toFixed(3) : '—'} unit="MPa" />
              <Stat label="未过判据" value={failed.length ? failed.map((f) => f.id).join(' ') : '无'} />
              <Stat label="破坏顺序" value={(c.failure_sequence || []).join(' → ') || '—'} />
            </div>
            <DataTable
              head={['判据', '名称', '通过', '比值', '来源']}
              rows={crit.map((x) => [
                x.id, x.name,
                x.pass ? <Badge tone="ok">通过</Badge> : <Badge tone="bad">未过</Badge>,
                x.ratio != null ? Number(x.ratio).toFixed(4) : '—',
                x.source_kind || '—',
              ])}
            />
          </Panel>
        );
      })}

      {con?.final_authority && <p className="v1-note" style={{ marginTop: 10 }}>{con.final_authority}</p>}
      {an?.disclaimer && <p className="v1-muted" style={{ marginTop: 6 }}>{an.disclaimer}</p>}
    </div>
  );
}
