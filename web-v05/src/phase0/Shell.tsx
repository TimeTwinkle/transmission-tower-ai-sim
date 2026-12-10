import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { Badge, Button, DataTable, Panel, Stat } from './ui';
import ReaderPage from '../phase1/ReaderPage';
import GeneratorPage from '../phase1/GeneratorPage';
import VVPage from '../phase1/VVPage';
import AgentPage from '../phase1/AgentPage';
import './shell.css';

/* 导航按业务动作排：任务是台账，作业台是干活的地方。
 * 原件 / 校验 / Agent 属于"依据"，不是日常入口，降级成右侧小链接，不占主导航。 */
const NAV = [
  { href: '/', label: '任务' },
  { href: '/design', label: '作业台' },
];
const NAV_REF = [
  { href: '/reader', label: '原件' },
  { href: '/vv-report', label: '校验' },
  { href: '/agent', label: 'Agent' },
];

const STAGES = ['上传', '解读', '几何', '材料 / 荷载', '求解'];

/* 状态灯（蓝图 v4 §1.5）：本地连通=绿 / 云端就绪=蓝 / 不可用=灰，hover 出详情，不静默降级 */
function Lamp({ label, url, readyClass }: { label: string; url: string; readyClass: string }) {
  const [state, setState] = useState<'idle' | 'ok' | 'down'>('idle');
  useEffect(() => {
    let live = true;
    fetch(url, { cache: 'no-store' })
      .then((r) => live && setState(r.ok ? 'ok' : 'down'))
      .catch(() => live && setState('down'));
    return () => { live = false; };
  }, [url]);
  return (
    <span
      title={state === 'ok' ? `${label}：已连接` : state === 'down' ? `${label}：不可用` : `${label}：检测中`}
      className="v1-lamp"
    >
      <i className={`v1-lamp-dot ${state === 'ok' ? readyClass : state === 'down' ? 'v1-lamp-down' : 'v1-lamp-idle'}`} />
      {label}
    </span>
  );
}

export function Top({ path, showNav = false }: { path: string; showNav?: boolean }) {
  return (
    <header className="v1-top">
      <a className="v1-brand" href="/">
        <span className="v1-logo">塔</span>
        <span>输电塔 · 结构设计与仿真</span>
      </a>
      {showNav && (
        <nav className="v1-nav">
          {NAV.map((n) => (
            <a key={n.href} href={n.href} className={n.href === path ? 'on' : ''}>{n.label}</a>
          ))}
        </nav>
      )}
      <div className="v1-top-status">
        {showNav && (
          <span className="v1-nav-ref">
            <span className="v1-nav-ref-k">依据</span>
            {NAV_REF.map((n) => (
              <a key={n.href} href={n.href} className={n.href === path ? 'on' : ''}>{n.label}</a>
            ))}
          </span>
        )}
        <Lamp label="Node 内核" url="/api/health" readyClass="v1-lamp-node" />
        <Lamp label="Supabase" url="/api/supabase/health" readyClass="v1-lamp-supa" />
      </div>
    </header>
  );
}

function StatusBar({ left, right }: { left: ReactNode; right?: ReactNode }) {
  return (
    <footer className="v1-statusbar">
      <span>{left}</span>
      <span>{right || '单位 mm · 本地 Node 内核'}</span>
    </footer>
  );
}

function DesignPage() {
  return (
    <div className="v1-design">
      <aside className="v1-rail">
        <Panel title="阶段" extra="门控">
          <ol className="v1-steps">
            {STAGES.map((s, i) => (
              <li key={s} className={i === 0 ? 'on' : ''}>
                <span className="v1-step-no">{i + 1}</span>
                <span>{s}</span>
                <span className="v1-step-st">{i === 0 ? '待上传' : '未解锁'}</span>
              </li>
            ))}
          </ol>
        </Panel>
        <Panel title="结构对象" extra="只读骨架">
          <ul className="v1-tree">
            <li>节点 <b>—</b></li>
            <li>杆件 <b>—</b></li>
            <li>柱脚 <b>—</b></li>
            <li>挂点 <b>—</b></li>
          </ul>
        </Panel>
        <Panel title="图件 / 导出">
          <div className="v1-stack">
            <Button variant="secondary">图纸测量</Button>
            <Button variant="secondary">智能预填</Button>
            <Button variant="soft">一键生成</Button>
            <Button variant="ghost">计算书 Word</Button>
            <Button variant="ghost">计算书 HTML</Button>
          </div>
        </Panel>
      </aside>

      <section className="v1-canvascol">
        <div className="v1-toolbar">
          <div className="v1-seg">
            <button className="on">2D</button>
            <button>3D</button>
          </div>
          <div className="v1-seg">
            <button className="on">轴测</button>
            <button>正视</button>
            <button>侧视</button>
            <button>俯视</button>
          </div>
          <span className="v1-toolbar-sp" />
          <Button size="sm" variant="ghost">撤销</Button>
          <Button size="sm" variant="ghost">重做</Button>
          <Button size="sm" variant="secondary">按几何生成</Button>
        </div>
        <div className="v1-canvas-stage">
          <div className="v1-canvas-empty">
            <div className="v1-canvas-title">三维设计画布</div>
            <div className="v1-canvas-sub">Phase 1 接入 Canvas2D / Canvas3D；Phase 0 只固定布局与层级</div>
            <div className="v1-canvas-line" />
            <div className="v1-canvas-hint">画布区永远最大；工具条只放视图与编辑动作</div>
          </div>
        </div>
        <StatusBar left="未选择对象 · 0 节点 / 0 杆" right="mm · 本地内核未连接" />
      </section>

      <aside className="v1-inspector">
        <Panel title="当前阶段" extra="输入 → 输出">
          <div className="v1-stats">
            <Stat label="输入" value="—" />
            <Stat label="输出" value="—" />
            <Stat label="节点 / 杆件" value="— / —" />
            <Stat label="位移" value="—" unit="mm" />
          </div>
        </Panel>
        <Panel title="六判据" extra="同源实算">
          <DataTable
            head={['编号', '比值', '结论']}
            rows={[
              ['C-1', '—', <Badge tone="neutral">不可判定</Badge>],
              ['C-2', '—', <Badge tone="neutral">待求解</Badge>],
              ['C-3', '—', <Badge tone="neutral">待求解</Badge>],
              ['C-4', '—', <Badge tone="neutral">待求解</Badge>],
              ['C-5', '—', <Badge tone="neutral">待求解</Badge>],
              ['C-6', '—', <Badge tone="neutral">不可判定</Badge>],
            ]}
          />
        </Panel>
        <Panel title="属性" extra="随选中对象">
          <div className="v1-empty">未选择节点或杆件</div>
        </Panel>
      </aside>
    </div>
  );
}

export function Phase0Shell({ path }: { path: string }) {
  const page =
    path === '/design' ? <DesignPage /> :
    path === '/reader' ? <ReaderPage /> :
    path === '/generator' ? <GeneratorPage /> :
    path === '/vv-report' ? <VVPage /> :
    path === '/agent' ? <AgentPage /> :
    <DesignPage />;
  return (
    <div className="v1-app">
      <Top path={path} showNav />
      <main className="v1-main">{page}</main>
    </div>
  );
}
