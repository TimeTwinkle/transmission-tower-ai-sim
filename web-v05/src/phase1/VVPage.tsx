import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Badge, DataTable, Panel, Stat } from '../phase0/ui';

type Gate = {
  id: string; name: string; pass?: boolean | null;
  evidence_level?: string | null; tol?: number | null; actual?: number | null;
};
type Suite = { generated_at?: string | null; all_pass?: boolean | null; gates?: Gate[]; summary?: unknown; error?: string };
type VV = {
  generated_from?: string; policy?: string;
  evidence_legend?: Record<string, string>;
  suites?: Record<string, Suite>;
};

const TOPICS: Array<{ key: string; label: string }> = [
  { key: 'lba', label: '系统级线性屈曲 LBA' },
  { key: 'gnia', label: '几何非线性 GNIA' },
  { key: 'uncertainty', label: '不确定性量化' },
  { key: 'combo', label: 'ULS / SLS 荷载组合' },
  { key: 'calib', label: '标定数据仓' },
  { key: 'tower-crosscheck', label: '整塔双求解器交叉' },
];

/* 未确认清单：与 server/verify/report.js「7 · 未确认清单与限制」同口径 */
const UNCONFIRMED = [
  '实物试验未执行：材料拉伸全曲线、构件破坏试验、DIC 全场测量 → 对应结论一律未确认，不得作为设计或验收依据。',
  '材料参数（E / 密度 / 拉压强度）采用参考值，未做试验标定，标注 UNCALIBRATED。',
  '判据阈值中标注「建模假定」的条目待材料 / 节点试验标定。',
  '合成数据只过纯函数，不入库、不作为试验依据。',
];

const REPRO = [
  'node server/verify/run-all.js    # 运行全部验证套件，写 results/*-latest.json',
  'node server/verify/report.js      # 由实跑结果生成完整 V&V 报告',
  'server/verify/results/*-latest.json   # 每个套件的结果与输入哈希',
  '全部随机数为确定性种子（xorshift32 + Box-Muller），逐字节可复现。',
];

const fmt = (v: unknown): string => {
  if (v == null) return '—';
  if (typeof v === 'number') {
    const a = Math.abs(v);
    if (a !== 0 && a < 1e-3) return v.toExponential(2);
    return String(Number(v.toPrecision(6)));
  }
  return String(v);
};

export default function VVPage() {
  const [data, setData] = useState<VV | null>(null);
  const [error, setError] = useState('');
  const [active, setActive] = useState('');

  useEffect(() => {
    fetch('/api/verify/results', { cache: 'no-store' })
      .then((r) => r.json())
      .then((j) => {
        setData(j);
        const keys = Object.keys(j.suites || {});
        setActive(keys[0] || '');
      })
      .catch((e) => setError(e.message));
  }, []);

  const suites = useMemo(() => Object.entries(data?.suites || {}), [data]);
  const totals = useMemo(() => {
    let total = 0, pass = 0, fail = 0, undecided = 0;
    for (const [, s] of suites) {
      for (const g of s.gates || []) {
        total += 1;
        if (g.pass === true) pass += 1;
        else if (g.pass === false) fail += 1;
        else undecided += 1;
      }
    }
    return { total, pass, fail, undecided };
  }, [suites]);

  const current = data?.suites?.[active];
  const gates = current?.gates || [];

  const topicRows = TOPICS
    .map(({ key, label }) => {
      const s = data?.suites?.[key];
      if (!s) return null;
      const gs = s.gates || [];
      const ok = gs.filter((g) => g.pass === true).length;
      return [label, key, `${ok}/${gs.length}`, s.all_pass === true ? <Badge tone="ok">通过</Badge> : s.all_pass === false ? <Badge tone="bad">有缺口</Badge> : <Badge tone="neutral">不可判定</Badge>, s.generated_at || '—'];
    })
    .filter(Boolean) as Array<Array<ReactNode>>;

  return (
    <div className="v1-one-col">
      <div className="v1-vv-head">
        <div>
          <div className="v1-vv-title">V&amp;V 验证报告</div>
          <div className="v1-muted">每项结论带证据等级；未运行/未通过不得当作已验证。</div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={totals.fail ? 'bad' : totals.undecided ? 'warn' : 'ok'}>
            {totals.fail ? `${totals.fail} 项未通过` : totals.undecided ? `${totals.undecided} 项不可判定` : '全部通过'}
          </Badge>
          <a
            href="/api/vv-report/vv-report.html"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center rounded-lg border border-hairline bg-white px-3 py-1.5 text-[14px] font-medium text-ink transition hover:bg-canvas"
          >
            打开完整报告（HTML）
          </a>
          <a
            href="/api/vv-report/vv-report.html?download=1"
            className="inline-flex items-center rounded-lg bg-action px-3 py-1.5 text-[14px] font-semibold text-white transition hover:bg-actionHover"
          >
            下载完整报告（HTML）
          </a>
        </div>
      </div>

      {error && <Panel title="加载失败"><div className="v1-error">{error}</div></Panel>}

      {/* 1 · 执行摘要 */}
      <div className="v1-stats v1-stats-4">
        <Stat label="验证套件" value={suites.length} />
        <Stat label="检查项" value={totals.total} />
        <Stat label="通过" value={totals.pass} />
        <Stat label="未通过 / 不可判定" value={`${totals.fail} / ${totals.undecided}`} />
      </div>

      {/* 2 · 验证矩阵（逐门实测） */}
      <div className="v1-vv-grid">
        <Panel title="验证套件" extra={`${suites.length} 个`}>
          <div className="v1-vv-suites">
            {suites.map(([key, s]) => (
              <button key={key} className={key === active ? 'on' : ''} onClick={() => setActive(key)}>
                <span>{key}</span>
                <span className="v1-vv-suites-meta">
                  {(s.gates || []).length} 项 · {s.all_pass ? '通过' : '有缺口'}
                </span>
              </button>
            ))}
          </div>
        </Panel>

        <Panel title={active || '检查项'} extra={current?.generated_at || ''}>
          <DataTable
            head={['编号', '检查项', '实测 / 容许', '证据等级', '结论']}
            rows={gates.map((g) => [
              g.id, g.name,
              `${fmt(g.actual)} / ${fmt(g.tol)}`,
              g.evidence_level || '—',
              g.pass === true ? <Badge tone="ok">通过</Badge> : g.pass === false ? <Badge tone="bad">未通过</Badge> : <Badge tone="neutral">不可判定</Badge>,
            ])}
          />
        </Panel>
      </div>

      {/* 3 · 关键结论与证据等级 */}
      <div className="v1-vv-grid">
        <Panel title="关键结论（按套件）">
          <DataTable
            head={['套件', '检查项', '结论', '生成时间']}
            rows={suites.map(([key, s]) => [
              key,
              String((s.gates || []).length),
              s.all_pass === true ? <Badge tone="ok">通过</Badge> : s.all_pass === false ? <Badge tone="bad">有缺口</Badge> : <Badge tone="neutral">不可判定</Badge>,
              s.generated_at || '—',
            ])}
          />
        </Panel>
        <Panel title="证据等级">
          <div className="v1-legend">
            {Object.entries(data?.evidence_legend || {}).map(([k, v]) => (
              <div key={k}><code>{k}</code><span>{v}</span></div>
            ))}
          </div>
        </Panel>
      </div>

      {/* 4 · 专题：稳定性 / 不确定性 / 组合 / 标定 */}
      <Panel title="专题：稳定性 · 不确定性 · 组合 · 标定" extra={`${topicRows.length} 个专题套件`}>
        <DataTable head={['专题', '套件', '通过项', '结论', '生成时间']} rows={topicRows} />
      </Panel>

      {/* 5 · 未确认清单与限制 + 6 · 复现指南 */}
      <div className="v1-vv-grid">
        <Panel title="未确认清单与限制">
          <ul className="v1-vv-list">
            {UNCONFIRMED.map((t) => <li key={t}>{t}</li>)}
          </ul>
        </Panel>
        <Panel title="复现指南">
          <div className="v1-vv-repro">
            {REPRO.map((t) => <code key={t}>{t}</code>)}
          </div>
        </Panel>
      </div>

      <Panel title="判定口径">
        <p className="v1-note">{data?.policy || '—'}</p>
        <p className="v1-note">来源：{data?.generated_from || '—'}</p>
      </Panel>

      <footer className="v1-statusbar">
        <span>{active ? `当前套件：${active}` : '加载中…'}</span>
        <span>只读 · 结果来自 server/verify/results/*-latest.json</span>
      </footer>
    </div>
  );
}
