/* 2D 工程投影画布（自研 canvas）——与旧版 design.html#cv 同口径：
 * 旋转/缩放/平移、节点命中、拖节点（10mm 吸附）、杆件与节点着色、尺寸标注。
 * 零第三方依赖，纯 Canvas 2D。 */
import { useCallback, useEffect, useRef } from 'react';
import { heat } from '../model/color';
import type { Model, ModelNode, Selection, ViewState } from '../model/types';

const COLOR = {
  bg: '#0b1220',
  grid: '#162031',
  gridMajor: '#1f2c3f',
  bar: {
    column: '#93a4bb',
    ring: '#6b7c93',
    brace: '#4a5a70',
    arm_cone: '#38bdf8',
    arm_tie: '#7dd3fc',
  } as Record<string, string>,
  node: '#cbd5e1',
  fixed: '#34d399',
  hang: '#fbbf24',
  selected: '#60a5fa',
  dim: '#5b6b80',
  text: '#8ea1b8',
};

type Props = {
  model: Model;
  selection: Selection;
  view: ViewState;
  colorMode?: 'group' | 'stress' | 'disp';
  barValue?: Map<string, number>;
  nodeValue?: Map<string, number>;
  onSelect: (s: Selection) => void;
  onMoveNode: (id: string, x: number, y: number, z: number) => void;
  onView: (v: Partial<ViewState>) => void;
  /** 鼠标两点连杆（CAD 直线范式）：已选节点 A，Shift+点节点 B → 建杆 A-B */
  onConnect?: (aId: string, bId: string) => void;
};

const RAD = Math.PI / 180;

function rot(p: { x: number; y: number; z: number }, yaw: number, pitch: number) {
  const A = yaw * RAD;
  const E = pitch * RAD;
  const x1 = p.x * Math.cos(A) - p.y * Math.sin(A);
  const y1 = p.x * Math.sin(A) + p.y * Math.cos(A);
  return {
    sx: x1,
    sy: -(p.z * Math.cos(E) - y1 * Math.sin(E)),
    depth: y1 * Math.cos(E) + p.z * Math.sin(E),
  };
}

export default function Canvas2D({
  model, selection, view, colorMode = 'group', barValue, nodeValue, onSelect, onMoveNode, onView, onConnect,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const frame = useRef(0);
  /* 悬停捕捉：当前悬停节点（CAD 端点捕捉感，黄色方框标注） */
  const hoverId = useRef<string | null>(null);
  const drag = useRef<
    | { kind: 'node'; id: string; startScreen: { x: number; y: number }; startNode: ModelNode; moved: boolean }
    | { kind: 'rotate'; last: { x: number; y: number } }
    | { kind: 'pan'; last: { x: number; y: number } }
    | null
  >(null);

  /* 投影：先按当前视角求点集包络，再自适应居中缩放 */
  const buildProjector = useCallback(
    (w: number, h: number) => {
      const pts = model.nodes.map((n) => rot(n, view.yaw, view.pitch));
      if (pts.length === 0) return null;
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const p of pts) {
        if (p.sx < minX) minX = p.sx;
        if (p.sx > maxX) maxX = p.sx;
        if (p.sy < minY) minY = p.sy;
        if (p.sy > maxY) maxY = p.sy;
      }
      const bw = Math.max(maxX - minX, 1);
      const bh = Math.max(maxY - minY, 1);
      const fit = Math.min((w * 0.74) / bw, (h * 0.78) / bh);
      const scale = fit * view.zoom;
      const cx = (minX + maxX) / 2;
      const cy = (minY + maxY) / 2;
      return (p: { x: number; y: number; z: number }) => {
        const r = rot(p, view.yaw, view.pitch);
        return {
          x: (r.sx - cx) * scale + w / 2 + view.panX,
          y: (r.sy - cy) * scale + h / 2 + view.panY,
          depth: r.depth,
        };
      };
    },
    [model.nodes, view.yaw, view.pitch, view.zoom, view.panX, view.panY]
  );

  const draw = useCallback(() => {
    const cv = canvasRef.current;
    const wrap = wrapRef.current;
    if (!cv || !wrap) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = wrap.clientWidth;
    const h = wrap.clientHeight;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
    }
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    /* 径向景深：让塔从背景里浮起来（参考 Apple 产品页暗场打光） */
    const bg = ctx.createRadialGradient(w * 0.5, h * 0.44, 60, w * 0.5, h * 0.52, Math.max(w, h) * 0.78);
    bg.addColorStop(0, '#111d30');
    bg.addColorStop(0.55, '#0c1524');
    bg.addColorStop(1, '#070c15');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    const proj = buildProjector(w, h);
    if (!proj) {
      ctx.fillStyle = '#3b4b60';
      ctx.font = '500 13px ui-sans-serif, system-ui';
      ctx.textAlign = 'center';
      ctx.fillText('画布空白 · 先在左侧完成配置并生成结构', w / 2, h / 2);
      return;
    }

    /* 地面网格（z=0 平面） */
    const zs = model.nodes.map((n) => n.z);
    const maxZ = Math.max(...zs, 1);
    const xs = model.nodes.map((n) => n.x);
    const ys = model.nodes.map((n) => n.y);
    const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), maxZ);
    const gridStep = Math.max(50, Math.round(span / 8 / 50) * 50);
    const gx0 = Math.floor(Math.min(...xs) / gridStep) * gridStep - gridStep;
    const gx1 = Math.ceil(Math.max(...xs) / gridStep) * gridStep + gridStep;
    const gy0 = Math.floor(Math.min(...ys) / gridStep) * gridStep - gridStep;
    const gy1 = Math.ceil(Math.max(...ys) / gridStep) * gridStep + gridStep;

    ctx.lineWidth = 1;
    for (let x = gx0; x <= gx1; x += gridStep) {
      const a = proj({ x, y: gy0, z: 0 });
      const b = proj({ x, y: gy1, z: 0 });
      ctx.strokeStyle = x === 0 ? COLOR.gridMajor : COLOR.grid;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    }
    for (let y = gy0; y <= gy1; y += gridStep) {
      const a = proj({ x: gx0, y, z: 0 });
      const b = proj({ x: gx1, y, z: 0 });
      ctx.strokeStyle = y === 0 ? COLOR.gridMajor : COLOR.grid;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    }

    /* 杆件：按深度从远到近绘制 */
    const byId = new Map(model.nodes.map((n) => [n.id, n]));
    const barDraw = model.bars
      .map((b) => {
        const n1 = byId.get(b.n1);
        const n2 = byId.get(b.n2);
        if (!n1 || !n2) return null;
        const p1 = proj(n1);
        const p2 = proj(n2);
        return { b, p1, p2, depth: (p1.depth + p2.depth) / 2 };
      })
      .filter(Boolean)
      .sort((a, c) => c!.depth - a!.depth) as { b: Model['bars'][number]; p1: { x: number; y: number }; p2: { x: number; y: number } }[];

    for (const it of barDraw) {
      const sel = selection.kind === 'bar' && selection.id === it.b.id;
      const stressT = colorMode === 'stress' ? barValue?.get(it.b.id) : undefined;
      ctx.strokeStyle = sel
        ? COLOR.selected
        : stressT != null
          ? heat(stressT)
          : COLOR.bar[it.b.group] || COLOR.bar.column;
      ctx.lineWidth = sel ? 2.8 : 1.8;
      ctx.beginPath();
      ctx.moveTo(it.p1.x, it.p1.y);
      ctx.lineTo(it.p2.x, it.p2.y);
      ctx.stroke();
    }

    /* 节点 */
    const nodeDraw = model.nodes
      .map((n) => ({ n, p: proj(n) }))
      .sort((a, b) => b.p.depth - a.p.depth);

    for (const { n, p } of nodeDraw) {
      const sel = selection.kind === 'node' && selection.id === n.id;
      const dispT = colorMode === 'disp' ? nodeValue?.get(n.id) : undefined;
      const r = sel ? 5.5 : n.fixed || n.hang ? 4 : 3;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fillStyle = sel
        ? COLOR.selected
        : dispT != null
          ? heat(dispT)
          : n.fixed ? COLOR.fixed : n.hang ? COLOR.hang : COLOR.node;
      ctx.fill();
      if (sel) {
        ctx.strokeStyle = 'rgba(96,165,250,.35)';
        ctx.lineWidth = 6;
        ctx.stroke();
      }
      /* 悬停捕捉：CAD 端点捕捉黄色方框（鼠标优先于肉眼找点） */
      if (hoverId.current === n.id && !sel) {
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 1.4;
        ctx.strokeRect(p.x - 8, p.y - 8, 16, 16);
      }
    }

    /* 尺寸标注：总高（左侧）与底宽（底部） */
    const baseY = proj({ x: 0, y: 0, z: 0 });
    const topY = proj({ x: 0, y: 0, z: maxZ });
    const leftX = Math.min(...model.nodes.map((n) => proj(n).x)) - 26;
    ctx.save();
    ctx.strokeStyle = COLOR.dim;
    ctx.fillStyle = COLOR.text;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.beginPath(); ctx.moveTo(leftX, topY.y); ctx.lineTo(leftX, baseY.y); ctx.stroke();
    ctx.setLineDash([]);
    for (const yy of [topY.y, baseY.y]) {
      ctx.beginPath(); ctx.moveTo(leftX - 4, yy); ctx.lineTo(leftX + 4, yy); ctx.stroke();
    }
    ctx.font = '500 11px ui-monospace, Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`${Math.round(maxZ)}`, leftX - 13, (topY.y + baseY.y) / 2);

    const minPx = Math.min(...model.nodes.map((n) => proj(n).x));
    const maxPx = Math.max(...model.nodes.map((n) => proj(n).x));
    const widthMm = Math.round(Math.max(...xs) - Math.min(...xs));
    ctx.fillText(`${widthMm}`, (minPx + maxPx) / 2, Math.max(...model.nodes.map((n) => proj(n).y)) + 18);
    ctx.restore();
  }, [buildProjector, model, selection, colorMode, barValue, nodeValue]);

  useEffect(() => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame.current);
  }, [draw]);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const ro = new ResizeObserver(() => draw());
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [draw]);

  /* 命中检测（屏幕像素） */
  const hit = useCallback(
    (px: number, py: number): Selection => {
      const wrap = wrapRef.current;
      if (!wrap) return { kind: 'none' };
      const proj = buildProjector(wrap.clientWidth, wrap.clientHeight);
      if (!proj) return { kind: 'none' };
      let best: { d: number; s: Selection } = { d: 12, s: { kind: 'none' } };
      for (const n of model.nodes) {
        const p = proj(n);
        const d = Math.hypot(p.x - px, p.y - py);
        if (d < best.d) best = { d, s: { kind: 'node', id: n.id } };
      }
      if (best.s.kind !== 'none') return best.s;
      const byId = new Map(model.nodes.map((n) => [n.id, n]));
      for (const b of model.bars) {
        const n1 = byId.get(b.n1);
        const n2 = byId.get(b.n2);
        if (!n1 || !n2) continue;
        const a = proj(n1);
        const c = proj(n2);
        const vx = c.x - a.x, vy = c.y - a.y;
        const len2 = vx * vx + vy * vy;
        if (len2 === 0) continue;
        const t = Math.max(0, Math.min(1, ((px - a.x) * vx + (py - a.y) * vy) / len2));
        const d = Math.hypot(a.x + vx * t - px, a.y + vy * t - py);
        if (d < 7 && d < best.d) best = { d, s: { kind: 'bar', id: b.id } };
      }
      return best.s;
    },
    [buildProjector, model]
  );

  /* 屏幕位移 → 模型位移（保持 z 不变的最小二乘反解） */
  const screenToModel = useCallback(
    (node: ModelNode, dx: number, dy: number) => {
      const wrap = wrapRef.current;
      if (!wrap) return { x: node.x, y: node.y, z: node.z };
      const proj = buildProjector(wrap.clientWidth, wrap.clientHeight);
      if (!proj) return { x: node.x, y: node.y, z: node.z };
      const p0 = proj(node);
      const ex = proj({ x: node.x + 1, y: node.y, z: node.z });
      const ey = proj({ x: node.x, y: node.y + 1, z: node.z });
      const ez = proj({ x: node.x, y: node.y, z: node.z + 1 });
      const vx = { x: ex.x - p0.x, y: ex.y - p0.y };
      const vy = { x: ey.x - p0.x, y: ey.y - p0.y };
      const vz = { x: ez.x - p0.x, y: ez.y - p0.y };
      const det = vx.x * vy.y - vx.y * vy.x;
      if (Math.abs(det) > 1e-6) {
        const mx = (dx * vy.y - dy * vy.x) / det;
        const my = (vx.x * dy - vx.y * dx) / det;
        return { x: node.x + mx, y: node.y + my, z: node.z };
      }
      /* 退化视角（如俯视）：改用 y-z 求解 */
      const det2 = vy.x * vz.y - vy.y * vz.x;
      if (Math.abs(det2) > 1e-6) {
        const my = (dx * vz.y - dy * vz.x) / det2;
        const mz = (vy.x * dy - vy.y * dx) / det2;
        return { x: node.x, y: node.y + my, z: node.z + mz };
      }
      return { x: node.x, y: node.y, z: node.z };
    },
    [buildProjector]
  );

  const local = (e: React.PointerEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  return (
    <div ref={wrapRef} className="relative h-full w-full overflow-hidden">
      <canvas
        ref={canvasRef}
        className="h-full w-full touch-none select-none"
        style={{ cursor: drag.current?.kind === 'node' ? 'grabbing' : hoverId.current ? 'pointer' : 'grab' }}
        onPointerDown={(e) => {
          const p = local(e);
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          const s = hit(p.x, p.y);
          /* Shift + 命中节点 + 已有选中节点 → 两点连杆（CAD 直线范式） */
          if (e.shiftKey && s.kind === 'node' && selection.kind === 'node' && s.id !== selection.id && onConnect) {
            onConnect(selection.id, s.id);
            return;
          }
          if (e.shiftKey || e.button === 1 || e.button === 2) {
            drag.current = { kind: 'pan', last: p };
            return;
          }
          onSelect(s);
          if (s.kind === 'node') {
            const n = model.nodes.find((x) => x.id === s.id)!;
            drag.current = { kind: 'node', id: s.id, startScreen: p, startNode: { ...n }, moved: false };
          } else {
            drag.current = { kind: 'rotate', last: p };
          }
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          const p = local(e);
          if (!d) {
            /* 悬停捕捉：无拖拽时实时命中检测，命中节点 → 黄色方框 + pointer */
            const s2 = hit(p.x, p.y);
            const id = s2.kind === 'node' ? s2.id : null;
            if (id !== hoverId.current) {
              hoverId.current = id;
              (e.currentTarget as HTMLElement).style.cursor = id ? 'pointer' : 'grab';
              cancelAnimationFrame(frame.current);
              frame.current = requestAnimationFrame(draw);
            }
            return;
          }
          if (d.kind === 'rotate') {
            onView({
              yaw: view.yaw + (p.x - d.last.x) * 0.45,
              pitch: Math.max(-85, Math.min(89, view.pitch - (p.y - d.last.y) * 0.35)),
            });
            d.last = p;
          } else if (d.kind === 'pan') {
            onView({ panX: view.panX + (p.x - d.last.x), panY: view.panY + (p.y - d.last.y) });
            d.last = p;
          } else {
            const dx = p.x - d.startScreen.x;
            const dy = p.y - d.startScreen.y;
            if (Math.abs(dx) + Math.abs(dy) > 2) d.moved = true;
            const m = screenToModel(d.startNode, dx, dy);
            onMoveNode(d.id, m.x, m.y, m.z);
          }
        }}
        onPointerUp={(e) => {
          drag.current = null;
          try { (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId); } catch { /* noop */ }
        }}
        onPointerLeave={() => {
          drag.current = null;
          if (hoverId.current) {
            hoverId.current = null;
            cancelAnimationFrame(frame.current);
            frame.current = requestAnimationFrame(draw);
          }
        }}
        onWheel={(e) => {
          e.preventDefault();
          const next = view.zoom * (e.deltaY < 0 ? 1.1 : 0.9);
          onView({ zoom: Math.max(0.25, Math.min(6, next)) });
        }}
        onContextMenu={(e) => e.preventDefault()}
      />
    </div>
  );
}
