import { useEffect, useState } from 'react';
import ReaderPage from '../phase1/ReaderPage';
import GeneratorPage from '../phase1/GeneratorPage';
import VVPage from '../phase1/VVPage';
import AgentPage from '../phase1/AgentPage';
import ConsolePage from '../pages/Console';
import './shell.css';

/* 唯一入口是工作台 /；这里只承载「依据 / 监管」二级页，不再有第二个业务入口。 */
const NAV = [
  { href: '/', label: '工作台' },
  { href: '/console', label: '控制台' },
];
const NAV_REF = [
  { href: '/reader', label: '原件' },
  { href: '/generator', label: '生成器' },
  { href: '/vv-report', label: '校验' },
  { href: '/agent', label: 'Agent' },
];

/* 状态灯：本地连通=绿 / 云端就绪=蓝 / 不可用=灰，hover 出详情，不静默降级 */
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
  /* 品牌结构类型来自 /api/meta（不写死输电塔） */
  const [brand, setBrand] = useState('结构设计与仿真');
  useEffect(() => {
    let live = true;
    fetch('/api/meta', { cache: 'no-store' })
      .then((r) => r.json())
      .then((j) => {
        if (!live || !j) return;
        const list = Array.isArray(j.structure_types) ? j.structure_types : [];
        const t = list.find((x: { id: string }) => x.id === j.default_type) || list[0];
        if (t) setBrand(`${t.short_label || t.label} · 结构设计与仿真`);
      })
      .catch(() => { /* 元信息不可用：保留中性品牌文案 */ });
    return () => { live = false; };
  }, []);
  return (
    <header className="v1-top">
      <a className="v1-brand" href="/">
        <span className="v1-logo">{brand.slice(0, 1)}</span>
        <span>{brand}</span>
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

export function Phase0Shell({ path }: { path: string }) {
  const page =
    path === '/reader' ? <ReaderPage /> :
    path === '/generator' ? <GeneratorPage /> :
    path === '/vv-report' ? <VVPage /> :
    path === '/agent' ? <AgentPage /> :
    path === '/console' ? <ConsolePage /> :
    <ReaderPage />;
  return (
    <div className="v1-app">
      <Top path={path} showNav />
      <main className="v1-main">{page}</main>
    </div>
  );
}
