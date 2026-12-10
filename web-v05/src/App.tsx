import { Top } from './phase0/Shell';
import EntryHero from './phase1/EntryHero';
import EntryCards from './phase1/EntryCards';
import EntryReference from './phase1/EntryReference';
import './phase0/shell.css';

/* 入口（蓝图 v4）：决策"工作机制"—— 演示 / 复核校验 / 重新设计 三选一。
 * 演示→/demo（零输入只读）；复核/重新设计→/workbench（带 mode，工作台按机制分流）。 */
export default function App() {
  return (
    <div className="v1-app v1-entry" style={{ background: '#f5f5f7' }}>
      <Top path="/" showNav />
      <main className="mx-auto flex min-h-[calc(100vh-56px)] w-full flex-col gap-12 px-5 py-12">
        <EntryHero />
        <EntryCards />
        <EntryReference />
      </main>
    </div>
  );
}
