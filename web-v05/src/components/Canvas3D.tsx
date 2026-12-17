/* 3D 编辑画布（Three.js）——浅色现代底 + 连续色标云图
 * 能力：旋转/缩放/平移、点选节点或杆件、拖节点（10mm 吸附，水平面内）、视角预设、
 * 位移/轴力/应力分量云图（按内核真实输出）、变形放大、悬停读数、节点捕捉。 */
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Model, Selection, ViewState } from '../model/types';
import { heatHex, valueToT } from '../model/color';
import { fmtDisp, fmtFixed, fmtForce, fmtStress } from '../model/format';

const BG = '#f6f7f9';
const GROUP_COLOR: Record<string, number> = {
  column: 0x94a3b8,
  ring: 0x64748b,
  brace: 0x475569,
  arm_cone: 0x0284c7,
  arm_tie: 0x38bdf8,
};

export type ResultField = 'group' | 'disp_mag' | 'disp_ux' | 'disp_uy' | 'disp_uz' | 'axial' | 'stress';
export type NodeDisp = { ux: number; uy: number; uz: number; mag?: number };

type Props = {
  model: Model;
  selection: Selection;
  view: ViewState;
  field?: ResultField;
  /** 杆件实际物理值（轴力 N / 应力 MPa），不是归一化值 */
  barValues?: Map<string, number>;
  /** 节点实际物理值（位移分量 mm），不是归一化值 */
  nodeValues?: Map<string, number>;
  /** 节点位移分量（用于变形放大显示） */
  nodeDisp?: Map<string, NodeDisp>;
  /** 当前分量的真实数值范围（图例与着色共用） */
  range?: { min: number; max: number } | null;
  /** 色标曲线：位移合量分布偏态时用 sqrt 拉伸（图例同步标注） */
  curve?: 'linear' | 'sqrt';
  /** 变形放大系数（0 = 原形；显示用，不改模型坐标） */
  deformScale?: number;
  fieldLabel?: string;
  fieldUnit?: string;
  /** 右栏判据 / 左栏结构树联动的画布高亮集合 */
  highlightBars?: Set<string>;
  highlightNodes?: Set<string>;
  onSelect: (s: Selection) => void;
  onMoveNode: (id: string, x: number, y: number, z: number) => void;
  onConnect?: (aId: string, bId: string) => void;
};

type HoverInfo = {
  x: number; y: number;
  kind: 'node' | 'bar';
  title: string;
  value: number | null;
};

function fmtValue(v: number, field: ResultField): string {
  if (field === 'stress') return fmtStress(v);
  if (field === 'axial') return fmtForce(v);
  if (field.startsWith('disp')) return fmtDisp(v);
  return fmtFixed(v, 3);
}

export default function Canvas3D({
  model, selection, view, field = 'group', barValues, nodeValues, nodeDisp, range,
  curve = 'linear', deformScale = 0, fieldLabel, fieldUnit, highlightBars, highlightNodes,
  onSelect, onMoveNode, onConnect,
}: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<HoverInfo | null>(null);
  const state = useRef<{
    renderer?: THREE.WebGLRenderer;
    scene?: THREE.Scene;
    camera?: THREE.PerspectiveCamera;
    controls?: OrbitControls;
    tower?: THREE.Group;
    nodeMeshes: Map<string, THREE.Mesh>;
    hitMeshes: Map<string, THREE.Mesh>;
    barMeshes: THREE.Mesh[];
    hoverRing?: THREE.Mesh;
    raf?: number;
    fitKey?: string;
    prevColors: Map<string, number>;
    drag?: { id: string; plane: THREE.Plane; offset: THREE.Vector3 } | null;
  }>({ nodeMeshes: new Map(), hitMeshes: new Map(), barMeshes: [], prevColors: new Map() });

  const dispField = field.startsWith('disp');
  const barField = field === 'axial' || field === 'stress';

  /* 节点位置（变形放大只作用于显示，不回写模型） */
  const posOf = (n: { id: string; x: number; y: number; z: number }): THREE.Vector3 => {
    const d = nodeDisp?.get(n.id);
    const s = deformScale || 0;
    return new THREE.Vector3(
      n.x + (d?.ux || 0) * s,
      n.z + (d?.uz || 0) * s,
      n.y + (d?.uy || 0) * s,
    );
  };

  const barDisplayValue = (b: { id: string; n1: string; n2: string }): number | undefined => {
    if (barField) return barValues?.get(b.id);
    if (dispField) {
      const a = nodeValues?.get(b.n1);
      const c = nodeValues?.get(b.n2);
      if (a != null && c != null) return (a + c) / 2;
      if (a != null) return a;
      if (c != null) return c;
    }
    return barValues?.get(b.id);
  };

  /* 场景初始化（一次） */
  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(BG);
    scene.fog = new THREE.Fog(BG, 3600, 9000);

    const camera = new THREE.PerspectiveCamera(38, el.clientWidth / Math.max(el.clientHeight, 1), 1, 40000);
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(el.clientWidth, el.clientHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    el.appendChild(renderer.domElement);

    scene.add(new THREE.HemisphereLight(0xffffff, 0xcbd5e1, 1.5));
    const key = new THREE.DirectionalLight(0xffffff, 1.5);
    key.position.set(600, 900, 500);
    scene.add(key);
    const fill = new THREE.DirectionalLight(0xdbeafe, 0.55);
    fill.position.set(-700, 300, -500);
    scene.add(fill);
    const rim = new THREE.DirectionalLight(0xffffff, 0.35);
    rim.position.set(0, 200, -800);
    scene.add(rim);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;

    state.current = { renderer, scene, camera, controls, nodeMeshes: new Map(), hitMeshes: new Map(), barMeshes: [], prevColors: new Map() };

    /* 捕捉环：悬停节点时显示（CAD 端点捕捉感），billboard 朝相机 */
    const ringGeo = new THREE.RingGeometry(10, 13, 32);
    const hoverRing = new THREE.Mesh(
      ringGeo,
      new THREE.MeshBasicMaterial({ color: 0xd97706, side: THREE.DoubleSide, transparent: true, opacity: 0.95 }),
    );
    hoverRing.visible = false;
    scene.add(hoverRing);
    state.current.hoverRing = hoverRing;

    /* 云图颜色过渡：切换分量/变形/选择时约 160ms 收敛（prefers-reduced-motion 时直接到位） */
    let lastT = performance.now();
    const reduceMotion = typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const tick = () => {
      const now = performance.now();
      const dt = Math.min(64, now - lastT);
      lastT = now;
      const alpha = reduceMotion ? 1 : 1 - Math.exp(-dt / 70);
      const st = state.current;
      for (const m of st.barMeshes) {
        const mat = m.material as THREE.MeshStandardMaterial;
        const tgt = mat.userData?.targetColor as THREE.Color | undefined;
        if (tgt && !mat.color.equals(tgt)) mat.color.lerp(tgt, alpha);
      }
      for (const m of st.nodeMeshes.values()) {
        const mat = m.material as THREE.MeshStandardMaterial;
        const tgt = mat.userData?.targetColor as THREE.Color | undefined;
        if (tgt && !mat.color.equals(tgt)) mat.color.lerp(tgt, alpha);
      }
      controls.update();
      renderer.render(scene, camera);
      st.raf = requestAnimationFrame(tick);
    };
    tick();

    const ro = new ResizeObserver(() => {
      const w = el.clientWidth;
      const h = Math.max(el.clientHeight, 1);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    ro.observe(el);

    return () => {
      if (state.current.raf) cancelAnimationFrame(state.current.raf);
      ro.disconnect();
      controls.dispose();
      renderer.dispose();
      if (renderer.domElement.parentElement === el) el.removeChild(renderer.domElement);
    };
  }, []);

  /* 模型重建 */
  useEffect(() => {
    const s = state.current;
    if (!s.scene) return;
    const scene = s.scene;
    if (s.tower) {
      scene.remove(s.tower);
      s.tower.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        const mat = m.material as THREE.Material | THREE.Material[];
        if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
        else if (mat) mat.dispose();
      });
    }

    const group = new THREE.Group();
    const byId = new Map(model.nodes.map((n) => [n.id, n]));
    const pos = new Map<string, THREE.Vector3>();
    for (const n of model.nodes) {
      if (![n.x, n.y, n.z].every(Number.isFinite)) continue;
      pos.set(n.id, posOf(n));
    }
    s.nodeMeshes.clear();
    s.barMeshes = [];

    /* 杆件：实体圆柱；云图按真实值连续映射 */
    for (const b of model.bars) {
      const n1 = byId.get(b.n1);
      const n2 = byId.get(b.n2);
      if (!n1 || !n2) continue;
      const a = pos.get(n1.id);
      const c = pos.get(n2.id);
      if (!a || !c) continue;
      const dir = new THREE.Vector3().subVectors(c, a);
      const len = dir.length();
      if (!Number.isFinite(len) || len < 1e-6) continue;
      const selected = selection.kind === 'bar' && selection.id === b.id;
      const hl = !selected && !!highlightBars?.has(b.id);
      const v = barDisplayValue(b);
      let color: number;
      if (selected) color = 0x2563eb;
      else if (hl) color = 0x7c3aed;
      else if (field === 'group' || v == null) color = GROUP_COLOR[b.group] ?? 0x94a3b8;
      else color = heatHex(valueToT(v, range, curve));

      const thin = b.group === 'brace' || b.group === 'ring';
      const radius = selected ? 6.2 : hl ? 6.4 : thin ? 3.4 : 4.6;
      const barKey = `b:${b.id}`;
      const prevBar = s.prevColors.get(barKey);
      const mat = new THREE.MeshStandardMaterial({
        color: prevBar != null ? prevBar : color,
        roughness: 0.46,
        metalness: 0.08,
        emissive: selected ? 0x1d4ed8 : hl ? 0x5b21b6 : 0x000000,
        emissiveIntensity: selected || hl ? 0.45 : 0,
        depthTest: !hl,
      });
      mat.userData.targetColor = new THREE.Color(color);
      s.prevColors.set(barKey, color);
      const geo = new THREE.CylinderGeometry(radius, radius, len, 12, 1, false);
      const mesh = new THREE.Mesh(geo, mat);
      if (hl) mesh.renderOrder = 10;
      mesh.position.copy(a).addScaledVector(dir, 0.5);
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
      mesh.userData.barId = b.id;
      group.add(mesh);
      s.barMeshes.push(mesh);
    }

    /* 节点球 + 命中球（不可见、半径更大，鼠标好点中） */
    const sphere = new THREE.SphereGeometry(5.8, 20, 20);
    const hitSphere = new THREE.SphereGeometry(18, 8, 8);
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });
    s.hitMeshes.clear();
    for (const n of model.nodes) {
      const np = pos.get(n.id);
      if (!np) continue;
      const selected = selection.kind === 'node' && selection.id === n.id;
      const hl = !selected && !!highlightNodes?.has(n.id);
      const v = dispField ? nodeValues?.get(n.id) : undefined;
      let color: number;
      if (selected) color = 0x2563eb;
      else if (hl) color = 0x7c3aed;
      else if (v != null) color = heatHex(valueToT(v, range, curve));
      else color = n.fixed ? 0x059669 : n.hang ? 0xd97706 : 0x64748b;
      const nodeKey = `n:${n.id}`;
      const prevNode = s.prevColors.get(nodeKey);
      const nodeMat = new THREE.MeshStandardMaterial({
        color: prevNode != null ? prevNode : color,
        roughness: 0.42,
        metalness: 0.1,
        emissive: selected ? 0x1d4ed8 : hl ? 0x5b21b6 : 0x000000,
        emissiveIntensity: selected || hl ? 0.45 : 0,
        depthTest: !hl,
      });
      nodeMat.userData.targetColor = new THREE.Color(color);
      s.prevColors.set(nodeKey, color);
      const mesh = new THREE.Mesh(sphere, nodeMat);
      if (hl) mesh.renderOrder = 11;
      mesh.position.copy(np);
      mesh.scale.setScalar(selected ? 1.8 : 1);
      mesh.userData.nodeId = n.id;
      group.add(mesh);
      s.nodeMeshes.set(n.id, mesh);

      const hit = new THREE.Mesh(hitSphere, hitMat);
      hit.position.copy(mesh.position);
      hit.userData.nodeId = n.id;
      group.add(hit);
      s.hitMeshes.set(n.id, hit);
    }

    /* 地面网格（贴合塔底范围，不做无限大） */
    const xs: number[] = [];
    const ys: number[] = [];
    for (const n of model.nodes) { if (pos.has(n.id)) { xs.push(n.x); ys.push(n.y); } }
    const width = Math.max(
      xs.length ? Math.max(...xs) - Math.min(...xs) : 0,
      ys.length ? Math.max(...ys) - Math.min(...ys) : 0,
      100,
    );
    const grid = new THREE.GridHelper(width * 1.5, 12, 0xcbd5e1, 0xe2e8f0);
    const gm = grid.material as THREE.Material;
    gm.transparent = true;
    gm.opacity = 0.9;
    grid.position.y = 0.15;
    group.add(grid);

    s.tower = group;
    scene.add(group);

    /* 相机自动 fit：按当前显示（含变形）的包围盒投影到约 85% 画布（手机留出底部图例条，取 76%）
     * 仅在模型/变形比例变化时 fit，旋转缩放与切换云图分量不会重置视角。 */
    const fitKey = `${model.nodes.length}:${model.bars.length}:${model.nodes.reduce((a, n) => a + n.x + n.y + n.z, 0).toFixed(1)}:${Math.round(deformScale * 100)}`;
    if (s.controls && s.camera && s.fitKey !== fitKey) {
      s.fitKey = fitKey;
      const box = new THREE.Box3();
      for (const p of pos.values()) box.expandByPoint(p);
      if (!box.isEmpty()) {
        const center = box.getCenter(new THREE.Vector3());
        const size = box.getSize(new THREE.Vector3());
        const maxDim = Math.max(size.x, size.y, size.z, 100);
        const corners: THREE.Vector3[] = [];
        for (const x of [box.min.x, box.max.x]) {
          for (const y of [box.min.y, box.max.y]) {
            for (const z of [box.min.z, box.max.z]) corners.push(new THREE.Vector3(x, y, z));
          }
        }
        const dir = new THREE.Vector3(0.55, 0.42, 0.95).normalize();
        const fill = (hostRef.current?.clientWidth ?? 1000) < 640 ? 0.76 : 0.85;
        const cam = s.camera;
        cam.far = Math.max(40000, maxDim * 30);
        cam.updateProjectionMatrix();
        const projectMax = (d: number) => {
          cam.position.copy(center).addScaledVector(dir, d);
          cam.lookAt(center);
          cam.updateMatrixWorld();
          let m = 0;
          for (const c of corners) {
            const p = c.clone().project(cam);
            m = Math.max(m, Math.abs(p.x), Math.abs(p.y));
          }
          return m;
        };
        let lo = maxDim * 0.25;
        let hi = maxDim * 20;
        for (let i = 0; i < 28; i++) {
          const mid = (lo + hi) / 2;
          if (projectMax(mid) > fill) lo = mid;
          else hi = mid;
        }
        projectMax(hi);
        s.controls.target.copy(center);
        s.controls.update();
      }
    }
  }, [model, selection, field, barValues, nodeValues, nodeDisp, range, curve, deformScale, highlightBars, highlightNodes]);

  /* 视角预设 */
  useEffect(() => {
    const s = state.current;
    if (!s.camera || !s.controls) return;
    const target = s.controls.target;
    const dist = s.camera.position.distanceTo(target) || 1200;
    const A = (view.yaw * Math.PI) / 180;
    const E = (view.pitch * Math.PI) / 180;
    s.camera.position.set(
      target.x + dist * Math.cos(E) * Math.sin(A),
      target.y + dist * Math.sin(E),
      target.z + dist * Math.cos(E) * Math.cos(A)
    );
    s.controls.update();
  }, [view.yaw, view.pitch]);

  /* 点选 / 拖拽 / 悬停读数 */
  useEffect(() => {
    const s = state.current;
    if (!s.renderer || !s.camera) return;
    const dom = s.renderer.domElement;
    const ray = new THREE.Raycaster();
    ray.params.Line.threshold = 6;
    const ndc = new THREE.Vector2();
    const host = hostRef.current;

    const toNdc = (ev: PointerEvent) => {
      const r = dom.getBoundingClientRect();
      ndc.x = ((ev.clientX - r.left) / r.width) * 2 - 1;
      ndc.y = -((ev.clientY - r.top) / r.height) * 2 + 1;
      ray.setFromCamera(ndc, s.camera!);
    };

    const onDown = (ev: PointerEvent) => {
      if (ev.button !== 0) return;
      toNdc(ev);
      const nodeHits = ray.intersectObjects(Array.from(s.hitMeshes.values()), false);
      if (nodeHits.length) {
        const id = nodeHits[0].object.userData.nodeId as string;
        if (ev.shiftKey && selection.kind === 'node' && selection.id !== id && onConnect) {
          onConnect(selection.id, id);
          return;
        }
        onSelect({ kind: 'node', id });
        /* 变形显示时禁用拖拽，避免把显示位移写进模型坐标 */
        if (deformScale !== 0) return;
        const n = model.nodes.find((x) => x.id === id);
        if (!n) return;
        const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -n.z);
        const p = new THREE.Vector3(n.x, n.z, n.y);
        s.drag = { id, plane, offset: p.clone().sub(nodeHits[0].point) };
        if (s.controls) s.controls.enabled = false;
        dom.setPointerCapture(ev.pointerId);
        return;
      }
      const barHits = ray.intersectObjects(s.barMeshes, false);
      if (barHits.length) {
        const id = barHits[0].object.userData.barId as string;
        if (id) onSelect({ kind: 'bar', id });
        return;
      }
      onSelect({ kind: 'none' });
    };

    let hoveredId: string | null = null;
    const onHover = (ev: PointerEvent) => {
      const d = s.drag;
      if (d) return;
      toNdc(ev);
      const r = dom.getBoundingClientRect();
      const localX = ev.clientX - r.left;
      const localY = ev.clientY - r.top;

      const nodeHits = ray.intersectObjects(Array.from(s.hitMeshes.values()), false);
      if (nodeHits.length) {
        const id = nodeHits[0].object.userData.nodeId as string;
        if (id !== hoveredId) {
          hoveredId = id;
          const ring = s.hoverRing;
          if (ring && s.camera) {
            const mesh = s.nodeMeshes.get(id);
            if (mesh) {
              ring.position.copy(mesh.position);
              ring.lookAt(s.camera.position);
              ring.visible = true;
            }
          }
          dom.style.cursor = 'pointer';
        }
        const v = dispField ? nodeValues?.get(id) ?? null : null;
        setHover({ x: localX, y: localY, kind: 'node', title: `节点 ${id}`, value: v });
        return;
      }

      const barHits = ray.intersectObjects(s.barMeshes, false);
      if (barHits.length) {
        const id = barHits[0].object.userData.barId as string;
        const bar = model.bars.find((b) => b.id === id);
        if (id !== hoveredId) {
          hoveredId = id;
          if (s.hoverRing) s.hoverRing.visible = false;
          dom.style.cursor = 'pointer';
        }
        const v = bar ? barDisplayValue(bar) ?? null : null;
        setHover({
          x: localX, y: localY, kind: 'bar',
          title: `杆件 ${id}${bar?.group ? ` · ${bar.group}` : ''}`,
          value: v,
        });
        return;
      }

      if (hoveredId !== null) {
        hoveredId = null;
        if (s.hoverRing) s.hoverRing.visible = false;
        dom.style.cursor = deformScale === 0 ? 'grab' : 'default';
      }
      setHover(null);
    };

    const onLeave = () => {
      hoveredId = null;
      if (s.hoverRing) s.hoverRing.visible = false;
      dom.style.cursor = 'grab';
      setHover(null);
    };

    const onMove = (ev: PointerEvent) => {
      const d = s.drag;
      if (!d) {
        onHover(ev);
        return;
      }
      toNdc(ev);
      const out = new THREE.Vector3();
      if (ray.ray.intersectPlane(d.plane, out)) {
        out.add(d.offset);
        onMoveNode(d.id, out.x, out.z, out.y);
      }
    };

    const onUp = (ev: PointerEvent) => {
      if (!s.drag) return;
      s.drag = null;
      if (s.controls) s.controls.enabled = true;
      try { dom.releasePointerCapture(ev.pointerId); } catch { /* noop */ }
    };

    dom.addEventListener('pointerdown', onDown);
    dom.addEventListener('pointermove', onMove);
    dom.addEventListener('pointerup', onUp);
    dom.addEventListener('pointerleave', onLeave);
    return () => {
      dom.removeEventListener('pointerdown', onDown);
      dom.removeEventListener('pointermove', onMove);
      dom.removeEventListener('pointerup', onUp);
      dom.removeEventListener('pointerleave', onLeave);
    };
  }, [model, onSelect, onMoveNode, onConnect, selection.kind, selection.kind === 'none' ? '' : selection.id,
      field, barValues, nodeValues, range, deformScale, dispField, barField]);

  return (
    <div ref={hostRef} className="relative h-full w-full overflow-hidden">
      {hover && (
        <div
          className="pointer-events-none absolute z-30 min-w-[132px] rounded-lg border border-hairline bg-white/95 px-3 py-2 shadow-card backdrop-blur"
          style={{ left: Math.min(hover.x + 14, (hostRef.current?.clientWidth ?? 400) - 180), top: hover.y + 14 }}
        >
          <div className="font-mono text-[13px] text-sub">{hover.title}</div>
          {hover.value != null && field !== 'group' ? (
            <div className="mt-0.5 font-mono text-[16px] font-semibold text-ink">
              {fmtValue(hover.value, field)}
              {fieldUnit && <span className="ml-1 text-[12px] font-normal text-sub">{fieldUnit}</span>}
            </div>
          ) : (
            <div className="mt-0.5 text-[13px] text-faint">{fieldLabel || '未选择结果分量'}</div>
          )}
        </div>
      )}
    </div>
  );
}
