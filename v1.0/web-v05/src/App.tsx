import { Top } from './phase0/Shell';
import RequirementPanel from './phase1/RequirementPanel';
import './phase0/shell.css';

/* 塔线稿：演示卡视觉锚点（纯 SVG，零依赖） */
function TowerGlyph({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 120 160" fill="none" className={className} aria-hidden>
      <g stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
        <path d="M34 148 L52 20 M86 148 L68 20" />
        <path d="M34 148 L86 148" />
        <path d="M40 120 L80 120 M45 92 L75 92 M48 66 L72 66 M51 44 L69 44" />
        <path d="M40 120 L75 92 M80 120 L45 92 M45 92 L72 66 M75 92 L48 66 M48 66 L69 44 M72 66 L51 44" opacity=".55" />
        <path d="M60 20 L96 34 M60 20 L24 34" />
        <path d="M96 34 L96 46 M24 34 L24 46" />
        <circle cx="96" cy="46" r="2.4" />
        <circle cx="24" cy="46" r="2.4" />
      </g>
    </svg>
  );
}

function Chevron() {
  return (
    <svg viewBox="0 0 20 20" fill="none" className="v1-chev" aria-hidden>
      <path d="M7 4l6 6-6 6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/* 1.0 入口：演示 / 真实使用 两条业务线分离，全屏二选一大卡 */
export default function App() {
  return (
    <div className="v1-app v1-entry">
      <Top path="/" />
      <main className="v1-entry-main">
        <div className="v1-entry-head">
          <div className="v1-entry-kicker">输电塔 AI 辅助设计与仿真 · 1.0</div>
          <h1>从一份竞赛要求，到一座可验算的塔</h1>
          <p>两条线彻底分开：演示只看效果、不填参数；真实使用上传计算书、按需确认。</p>
        </div>

        <div className="v1-entry-cards">
          {/* 演示体系 · 深色沉浸 */}
          <a href="/demo" className="v1-entry-card v1-entry-demo">
            <div className="v1-entry-glyph"><TowerGlyph /></div>
            <div className="v1-entry-body">
              <span className="v1-entry-tag v1-entry-tag-demo">
                <i />演示体系 · 内置竞赛案例
              </span>
              <h2>看看这套系统能做什么</h2>
              <p>预置河海竞赛案例，数据全部就绪。只点「下一步」，从要求解读走到三维塔、六判据与计算书——一个输入框都不用填。</p>
              <ul>
                <li>5 章推进：要求 → 解读 → 三维塔 → 六判据 → 计算书</li>
                <li>数据只读预置，不填任何参数</li>
                <li>评审可一键跳到任一章</li>
              </ul>
              <span className="v1-entry-cta v1-entry-cta-demo">开始演示 <Chevron /></span>
            </div>
          </a>

          {/* 真实使用 · 浅色 */}
          <a href="/workbench" className="v1-entry-card v1-entry-real">
            <div className="v1-entry-glyph"><TowerGlyph /></div>
            <div className="v1-entry-body">
              <span className="v1-entry-tag v1-entry-tag-real">
                <i />真实使用 · 你自己的项目
              </span>
              <h2>上传计算书，做出你的塔</h2>
              <p>上传计算书 / CAD，向导逐步确认：解读条件、几何、材料截面荷载，求解后进入全屏三维视图与结论。</p>
              <ul>
                <li>向导式，一屏一步，只填必要的</li>
                <li>左侧原文条件 / 右侧系统约束分栏</li>
                <li>求解后全屏三维画布 + 六判据结论</li>
              </ul>
              <span className="v1-entry-cta v1-entry-cta-real">开始工作 <Chevron /></span>
            </div>
          </a>
        </div>

        <details className="v1-entry-req">
          <summary>要求解读 · 内置赛题原文与约束</summary>
          <RequirementPanel />
        </details>

        <footer className="v1-entry-foot">
          边界：判据阈值中标注「建模假定」的条目待材料 / 节点试验标定；本页不承诺任何分数、名次或评审结论。内核结果反映结构趋势，未试验标定的部分不构成验算结论。
        </footer>
      </main>
    </div>
  );
}
