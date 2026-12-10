import App from './App';
import Demo from './pages/Demo';
import Tasks from './pages/Tasks';
import Workbench from './pages/Workbench';
import { Phase0Shell } from './phase0/Shell';

const PHASE0_ROUTES = ['/generator', '/reader', '/vv-report', '/agent'];
const backHome = () => { window.location.assign('/'); };

export default function Root() {
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  if (path === '/demo') return <Demo onExit={backHome} />;
  /* 首页是接单台账（业务入口），不是落地页；营销式入口退到 /entry */
  if (path === '/entry') return <App />;
  if (path === '/design' || path === '/workbench') return <Workbench onBack={backHome} />;
  if (PHASE0_ROUTES.includes(path)) return <Phase0Shell path={path} />;
  return <Tasks />;
}
