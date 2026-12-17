import Workbench from './pages/Workbench';
import { Phase0Shell } from './phase0/Shell';

const PHASE0_ROUTES = ['/generator', '/reader', '/vv-report', '/agent'];

/* 唯一入口 = 空工作台（/）。
 * 旧营销入口 /entry、台账 /、演示 /demo 已收敛：/entry 直接回到工作台；
 * /design 与 /workbench 是同一工作台的兼容别名；其余为「依据 / 监管」二级页。 */
export default function Root() {
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  if (path === '/entry') {
    window.location.replace('/');
    return null;
  }
  if (path === '/' || path === '/design' || path === '/workbench') return <Workbench />;
  if (path === '/console') return <Phase0Shell path="/console" />;
  if (PHASE0_ROUTES.includes(path)) return <Phase0Shell path={path} />;
  return <Workbench />;
}
