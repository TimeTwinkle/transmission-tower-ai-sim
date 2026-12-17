import { useEffect, useMemo, useState } from 'react';
import { Badge, Button, DataTable, Panel, Stat } from '../phase0/ui';

type Plan = {
  ok?: boolean; counts?: { nodes: number; bars: number; levels: number; feet: number };
  params?: Record<string, unknown>; steps?: Array<{ title: string; detail: string; rule_ids?: string[] }>;
  checks?: Array<{ name: string; expect: unknown; actual: unknown; pass: boolean }>;
  model?: { nodes: Array<{ id: number; x: number; y: number; z: number }>; bars: Array<{ a: number; b: number; group: string; section_id: string }> };
  material?: { rows?: Array<Record<string, unknown>>; total_mass_g?: number; note?: string };
  topology?: { id?: string; label?: string };
  note?: string;
};

/* 拓扑/分舱是生成器自身选项；几何与截面数值从唯一内置案例数据源 GET /api/builtin-cases 读取 */
const DEFAULTS = { topology: 'v3', layers: 0, bay: 1, height: 0, base: 0, top: 0, arm: 0, section: '', screw: 0 };

const GROUP_COLOR: Record<string, string> = {
  column: '#8fa0b6', ring: '#b8c4d4', brace: '#66788f', brace_x: '#66788f',
  ring_brace: '#9aa7b8', arm: '#e8a33d', arm_cone: '#38bdf8', arm_tie: '#7dd3fc',
};

function TowerSvg({ plan }: { plan: Plan | null }) {
  const nodes = plan?.model?.nodes || [];
  const bars = plan?.model?.bars || [];
  const box = useMemo(() => {
    if (!nodes.length) return null;
    const xs = nodes.map((n) => n.x), zs = nodes.map((n) => n.z);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minZ = Math.min(...zs), maxZ = Math.max(...zs);
    const W = 620, H = 430, pad = 38;
    const sx = maxX > minX ? (W - pad * 2) / (maxX - minX) : 1;
    const sz = maxZ > minZ ? (H - pad * 2) / (maxZ - minZ) : 1;
    const s = Math.min(sx, sz);
    const ox = (W - (maxX - minX) * s) / 2;
    const oy = (H - (maxZ - minZ) * s) / 2;
    return { W, H, minX, minZ, s, ox, oy };
  }, [nodes]);
  if (!box) return <div className="v1-empty">暂无模型</div>;
  const px = (x: number) => box.ox + (x - box.minX) * box.s;
  const py = (z: number) => box.H - box.oy - (z - box.minZ) * box.s;
  const byId: Record<string, { x: number; y: number; z: number }> = {};
  for (const n of nodes) byId[String(n.id)] = n;
  return (
    <svg className="v1-svg" viewBox={`0 0 ${box.W} ${box.H}`} role="img" aria-label="塔架侧视投影">
      <line x1="18" y1={py(0)} x2={box.W - 18} y2={py(0)} stroke="#d1d5db" strokeWidth="1" />
      {bars.map((b, i) => {
        const a = byId[String(b.a)], c = byId[String(b.b)];
        if (!a || !c) return null;
        return <line key={i} x1={px(a.x)} y1={py(a.z)} x2={px(c.x)} y2={py(c.z)}
          stroke={GROUP_COLOR[b.group] || '#94a3b8'} strokeWidth={b.group === 'column' || b.group === 'arm' ? 2 : 1.2}
          strokeLinecap="round" opacity="0.95" />;
      })}
      {nodes.map((n) => <circle key={n.id} cx={px(n.x)} cy={py(n.z)} r="2.2" fill="#334155" />)}
    </svg>
  );
}

export default function GeneratorPage() {
  const [q, setQ] = useState({ ...DEFAULTS });
  const [plan, setPlan] = useState<Plan | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [iter, setIter] = useState<any>(null);
  const [ready, setReady] = useState(false);

  const set = (k: keyof typeof DEFAULTS, v: string) => setQ((p) => ({ ...p, [k]: k === 'topology' || k === 'section' ? v : Number(v) }));

  useEffect(() => {
    let live = true;
    fetch('/api/builtin-cases', { cache: 'no-store' })
      .then((r) => r.json())
      .then((j) => {
        if (!live) return;
        const c = j && j.cases && j.cases[0];
        if (!c) throw new Error('内置案例数据源为空');
        const dv = c.design_values || {};
        const g = c.geom || {};
        setQ((p) => ({
          ...p,
          layers: Number(dv.levels) || p.layers,
          height: Number(g.tower_height_mm) || p.height,
          base: Number(g.base_width_mm) || p.base,
          top: Number(g.top_width_mm) || p.top,
          arm: Number(dv.arm_overhang_mm) || p.arm,
          section: String(dv.section_id || p.section),
          screw: Number(dv.screw_count) || p.screw,
        }));
        setReady(true);
      })
      .catch((e) => { if (live) setError(String(e.message || e)); });
    return () => { live = false; };
  }, []);

  useEffect(() => {
    if (!ready) return undefined;
    const ctl = new AbortController();
    const timer = setTimeout(() => {
      setBusy(true); setError('');
      const qs = new URLSearchParams(Object.entries(q).map(([k, v]) => [k, String(v)])).toString();
      fetch('/api/generator/plan?' + qs, { signal: ctl.signal, cache: 'no-store' })
        .then((r) => r.json().then((j) => { if (!r.ok || !j.ok) throw new Error(j.error || ('HTTP ' + r.status)); return j; }))
        .then((j) => setPlan(j))
        .catch((e) => { if (e.name !== 'AbortError') setError(e.message); })
        .finally(() => setBusy(false));
    }, 250);
    return () => { clearTimeout(timer); ctl.abort(); };
  }, [q, ready]);

  useEffect(() => {
    fetch('/api/generator/iteration', { cache: 'no-store' }).then((r) => r.json()).then(setIter).catch(() => {});
  }, []);

  const checks = plan?.checks || [];
  const passCount = checks.filter((c) => c.pass).length;
  const matRows = (plan?.material?.rows || []) as Array<Record<string, unknown>>;

  return (
    <div className="v1-gen">
      <aside className="v1-rail">
        <Panel title="生成参数" extra="改参即算">
          <div className="v1-form">
            <label>拓扑
              <select value={q.topology} onChange={(e) => set('topology', e.target.value)}>
                <option value="v1">v1 原画布</option>
                <option value="v2">v2 横担锥杆 + 拉杆</option>
                <option value="v3">v3 + 逐层横隔斜杆</option>
              </select>
            </label>
            <label>截面
              <select value={q.section} onChange={(e) => set('section', e.target.value)}>
                <option value="2x2">2x2</option>
                <option value="3x3">3x3</option>
                <option value="6x1">6x1</option>
                <option value="bark_single">竹皮单层</option>
                <option value="bark_double">竹皮双层</option>
              </select>
            </label>
            {[
              ['height', '塔高 mm'], ['base', '底宽 mm'], ['top', '顶宽 mm'],
              ['arm', '悬挑 mm'], ['layers', '层数'], ['bay', 'bay'], ['screw', '螺钉数'],
            ].map(([k, label]) => (
              <label key={k}>{label}
                <input type="number" value={String((q as any)[k])} onChange={(e) => set(k as keyof typeof DEFAULTS, e.target.value)} />
              </label>
            ))}
          </div>
        </Panel>
        <Panel title="说明">
          <p className="v1-note">规则来自 towerGen.planTower；参数改动后 250ms 防抖请求 /api/generator/plan。</p>
        </Panel>
      </aside>

      <section className="v1-gen-main">
        <div className="v1-toolbar">
          <Badge tone="brand">{plan?.topology?.label || plan?.topology?.id || q.topology}</Badge>
          <span className="v1-gen-counts">
            {plan?.counts ? `${plan.counts.nodes} 节点 / ${plan.counts.bars} 杆 / ${plan.counts.levels} 层 / ${plan.counts.feet} 柱脚` : '加载中…'}
          </span>
          <span className="v1-toolbar-sp" />
          {busy && <span className="v1-muted">计算中…</span>}
          {error && <span className="v1-error">{error}</span>}
        </div>

        <div className="v1-gen-body">
          <div className="v1-gen-grid">
            <Panel title="侧视投影" extra="SVG · 与求解同一张网">
              <div className="v1-svg-stage"><TowerSvg plan={plan} /></div>
            </Panel>
            <Panel title="生成步骤" extra={`${plan?.steps?.length || 0} 步`}>
              <ol className="v1-gen-steps">
                {(plan?.steps || []).map((s, i) => (
                  <li key={i}>
                    <span className="v1-gen-no">{i + 1}</span>
                    <div>
                      <div className="v1-gen-title">{s.title}</div>
                      <div className="v1-gen-detail">{s.detail}</div>
                      <div className="v1-gen-rules">{(s.rule_ids || []).join(' · ')}</div>
                    </div>
                  </li>
                ))}
              </ol>
            </Panel>
          </div>

          <div className="v1-gen-grid">
            <Panel title="几何校验" extra={`${passCount}/${checks.length} 通过`}>
              <DataTable
                head={['项', '期望', '实算', '结论']}
                rows={checks.map((c) => [c.name, String(c.expect), String(c.actual), c.pass ? <Badge tone="ok">通过</Badge> : <Badge tone="bad">未通过</Badge>])}
              />
            </Panel>
            <Panel title="材料用量" extra={plan?.material?.total_mass_g ? `${plan.material.total_mass_g} g` : ''}>
              <DataTable
                head={['截面', '根数', '总长 mm', '需原材 / 上限', '质量 g', '结论']}
                rows={matRows.map((r) => [
                  String(r.section || ''), String(r.count ?? ''), String(r.total_length_mm ?? ''),
                  `${r.roots_needed ?? '—'} / ${r.roots_limit ?? '—'}`, String(r.mass_g ?? ''),
                  r.allowed === false ? <Badge tone="warn">赛题未发放</Badge> : (r.pass ? <Badge tone="ok">通过</Badge> : <Badge tone="bad">超限</Badge>),
                ])}
              />
            </Panel>
          </div>

          <Panel title="选型迭代回放" extra={iter?.archived ? '已归档' : ''}>
            <div className="v1-note">
              {iter?.archived
                ? (iter.conclusion?.note || '旧选型迭代矩阵已归档，不再作为当前结论。')
                : `矩阵 ${iter?.matrix?.length || 0} 行`}
            </div>
          </Panel>

          <footer className="v1-statusbar">
            <span>规则：{plan?.note || '—'}</span>
            <span>单位 mm · 本地内核 8900</span>
          </footer>
        </div>
      </section>
    </div>
  );
}
