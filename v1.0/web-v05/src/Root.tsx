import App from './App';
import Demo from './pages/Demo';
import Workbench from './pages/Workbench';
import { Phase0Shell } from './phase0/Shell';

const PHASE0_ROUTES = ['/generator', '/reader', '/vv-report', '/agent'];
const backHome = () => { window.location.assign('/'); };

export default function Root() {
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  if (path === '/demo') return <Demo onExit={backHome} />;
  /* 设计台与真实使用共用同一套设计工作台（Three.js 画布 / 上传抽取 / 卡片一键 / 计算书） */
  if (path === '/design' || path === '/workbench') return <Workbench onBack={backHome} />;
  if (PHASE0_ROUTES.includes(path)) return <Phase0Shell path={path} />;
  return <App />;
}
