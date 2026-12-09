/* 3D 编辑画布（Three.js）——替代旧版 Babylon 编辑层，能力对齐：
 * 旋转/缩放/平移、点选节点或杆件、拖节点（10mm 吸附，水平面内）、视角预设。
 * 杆件用实体圆柱渲染（不是线框），与 2D 共用同一 model / selection / 操作回调。 */
import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Model, Selection, ViewState } from '../model/types';
import { heatHex } from '../model/color';

const GROUP_COLOR: Record<string, number> = {
  column: 0xb8c4d4,
  ring: 0x8fa0b6,
  brace: 0x66788f,
  arm_cone: 0x38bdf8,
  arm_tie: 0x7dd3fc,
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
  /** 鼠标两点连杆（CAD 直线范式）：已选节点 A，Shift+点节点 B → 建杆 A-B */
  onConnect?: (aId: string, bId: string) => void;
};

export default function Canvas3D({
  model, selection, view, colorMode = 'group', barValue, nodeValue, onSelect, onMoveNode, onConnect,
}: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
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
    fitted?: boolean;
    drag?: { id: string; plane: THREE.Plane; offset: THREE.Vector3 } | null;
  }>({ nodeMeshes: new Map(), hitMeshes: new Map(), barMeshes: [] });

  /* 场景初始化（一次） */
  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#0b1220');
    scene.fog = new THREE.Fog('#0b1220', 2200, 5200);

    const camera = new THREE.PerspectiveCamera(38, el.clientWidth / Math.max(el.clientHeight, 1), 1, 40000);
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(el.clientWidth, el.clientHeight);
    el.appendChild(renderer.domElement);

    scene.add(new THREE.HemisphereLight(0xdfe8f5, 0x101827, 1.15));
    const key = new THREE.DirectionalLight(0xffffff, 1.5);
    key.position.set(600, 900, 500);
    scene.add(key);
    const fill = new THREE.DirectionalLight(0x9ec5ff, 0.6);
    fill.position.set(-700, 300, -500);
    scene.add(fill);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;

    state.current = { renderer, scene, camera, controls, nodeMeshes: new Map(), hitMeshes: new Map(), barMeshes: [] };

    /* 捕捉环：悬停节点时显示（CAD 端点捕捉感），billboard 朝相机 */
    const ringGeo = new THREE.RingGeometry(7, 9.5, 28);
    const hoverRing = new THREE.Mesh(
      ringGeo,
      new THREE.MeshBasicMaterial({ color: 0xfbbf24, side: THREE.DoubleSide, transparent: true, opacity: 0.95 }),
    );
    hoverRing.visible = false;
    scene.add(hoverRing);
    state.current.hoverRing = hoverRing;

    const tick = () => {
      controls.update();
      renderer.render(scene, camera);
      state.current.raf = requestAnimationFrame(tick);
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
    s.nodeMeshes.clear();
    s.barMeshes = [];

    /* 杆件：实体圆柱 */
    const matCache = new Map<string, THREE.MeshLambertMaterial>();
    for (const b of model.bars) {
      const n1 = byId.get(b.n1);
      const n2 = byId.get(b.n2);
      if (!n1 || !n2) continue;
      const a = new THREE.Vector3(n1.x, n1.z, n1.y);
      const c = new THREE.Vector3(n2.x, n2.z, n2.y);
      const dir = new THREE.Vector3().subVectors(c, a);
      const len = dir.length();
      if (len < 1e-6) continue;
      const selected = selection.kind === 'bar' && selection.id === b.id;
      const stressT = colorMode === 'stress' ? barValue?.get(b.id) : undefined;
      const keyName = selected ? 'sel' : stressT != null ? 't' + Math.round(stressT * 20) : b.group;
      let mat = matCache.get(keyName);
      if (!mat) {
        mat = new THREE.MeshLambertMaterial({
          color: selected ? 0x60a5fa : stressT != null ? heatHex(stressT) : GROUP_COLOR[b.group] ?? 0xb8c4d4,
          emissive: selected ? 0x1d4ed8 : 0x000000,
        });
        matCache.set(keyName, mat);
      }
      const geo = new THREE.CylinderGeometry(1.6, 1.6, len, 6, 1, false);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(a).addScaledVector(dir, 0.5);
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
      mesh.userData.barId = b.id;
      group.add(mesh);
      s.barMeshes.push(mesh);
    }

    /* 节点球 */
    const sphere = new THREE.SphereGeometry(4.4, 14, 14);
    /* 命中球：不可见、半径更大（14mm），鼠标好点中——可见球只是显示，命中靠它 */
    const hitSphere = new THREE.SphereGeometry(14, 8, 8);
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });
    s.hitMeshes.clear();
    for (const n of model.nodes) {
      const selected = selection.kind === 'node' && selection.id === n.id;
      const dispT = colorMode === 'disp' ? nodeValue?.get(n.id) : undefined;
      const color = selected ? 0x60a5fa : dispT != null ? heatHex(dispT) : n.fixed ? 0x34d399 : n.hang ? 0xfbbf24 : 0xdbe3ee;
      const mesh = new THREE.Mesh(
        sphere,
        new THREE.MeshLambertMaterial({ color, emissive: selected ? 0x1d4ed8 : 0x000000 })
      );
      mesh.position.set(n.x, n.z, n.y);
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
    const xs = model.nodes.map((n) => n.x);
    const ys = model.nodes.map((n) => n.y);
    const width = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), 100);
    const grid = new THREE.GridHelper(width * 1.5, 12, 0x243248, 0x1a2333);
    group.add(grid);

    s.tower = group;
    scene.add(group);

    /* 相机取景：只用节点包围盒（不含网格） */
    const box = new THREE.Box3();
    for (const n of model.nodes) box.expandByPoint(new THREE.Vector3(n.x, n.z, n.y));
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z, 100);
    if (s.controls && s.camera && !s.fitted) {
      s.fitted = true;
      s.controls.target.copy(center);
      const d = maxDim * 1.9;
      s.camera.position.set(center.x + d * 0.55, center.y + d * 0.42, center.z + d * 0.95);
      s.camera.far = d * 12;
      s.camera.updateProjectionMatrix();
      s.controls.update();
    }
  }, [model, selection, colorMode, barValue, nodeValue]);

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

  /* 点选与拖拽 */
  useEffect(() => {
    const s = state.current;
    if (!s.renderer || !s.camera) return;
    const dom = s.renderer.domElement;
    const ray = new THREE.Raycaster();
    ray.params.Line.threshold = 6;
    const ndc = new THREE.Vector2();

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
        /* Shift + 已选节点 + 点另一节点 = 两点连杆（CAD 直线范式） */
        if (ev.shiftKey && selection.kind === 'node' && selection.id !== id && onConnect) {
          onConnect(selection.id, id);
          return;
        }
        onSelect({ kind: 'node', id });
        const n = model.nodes.find((x) => x.id === id);
        if (!n) return;
        const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -n.z);
        const pos = new THREE.Vector3(n.x, n.z, n.y);
        s.drag = { id, plane, offset: pos.clone().sub(nodeHits[0].point) };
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

    /* hover 捕捉：移动时射线找最近命中球 → 捕捉环 billboard 跟随 + pointer 光标 */
    let hoveredId: string | null = null;
    const onHover = (ev: PointerEvent) => {
      const d = s.drag;
      if (d) return;
      toNdc(ev);
      const hits = ray.intersectObjects(Array.from(s.hitMeshes.values()), false);
      const id = hits.length ? (hits[0].object.userData.nodeId as string) : null;
      if (id !== hoveredId) {
        hoveredId = id;
        const ring = s.hoverRing;
        if (ring && s.camera) {
          if (id) {
            const mesh = s.nodeMeshes.get(id);
            if (mesh) {
              ring.position.copy(mesh.position);
              ring.lookAt(s.camera.position);
              ring.visible = true;
            }
          } else {
            ring.visible = false;
          }
        }
        dom.style.cursor = id ? 'pointer' : 'grab';
      }
    };

    const onLeave = () => {
      hoveredId = null;
      if (s.hoverRing) s.hoverRing.visible = false;
      dom.style.cursor = 'grab';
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
  }, [model, onSelect, onMoveNode, onConnect, selection.kind, selection.kind === 'none' ? '' : selection.id]);

  return <div ref={hostRef} className="relative h-full w-full" />;
}
