/* =====================================================================
 * single-source/tower-editor.js — 3D 设计编辑器（Babylon.js 底座 · 排期②-C）
 * ---------------------------------------------------------------------
 * 定位：design.html 的 3D 编辑层。2D canvas（proj 工程投影）保持原样可用，
 *   本模块在 [3D] 页签下接管渲染与编辑；Babylon CDN 全量（用户无体积预算），
 *   加载失败 → 降级回 2D（onModeEvent({mode:'fallback'})，不静默丢功能）。
 *
 * 契约（与 2D 画布同源）：
 *   · nodes [{id,x,y,z,fixed?}]（mm 坐标，id 数字/字符串）
 *   · edges [{a,b,section?,group?}]——杆 id 为位置式 barId = 'b'+(index+1)，
 *     与 /api/design/commit 的 schema.bars 逐位一致（shared/apply-patch.js 契约）。
 *   · 唯一出口 onEdit(ops, meta)：ops 元素 = add_bar / remove_bar / move_node /
 *     set_section；页面收到后打 /api/design/commit（本地 Node / 云端 tower-commit 同形），
 *     通过 → 页面改本地模型并 handle.setModel()；拒绝 → 标红回退（不动模型）。
 *   · 键盘：A 加杆模式（点两点）/ Del 删选中杆 / S 换截面（截面梯循环）/
 *     F 切节点柱脚 / Esc 取消；拖节点 10mm 吸附。
 *   · 鼠标捕捉（2026-12-06）：命中球扩大点击区 / 悬停线框捕捉环 /
 *     Shift+点已选节点→点第二节点直接建杆（不必先按 A）。
 *   · 色带：setBands({barId: R}) → 蓝(<0.6)/绿(0.6–1.0)/红(>1.0)。
 *
 * 零构建：直接 <script src="./tower-editor.js"> 引入（与 flow.js 同级模式）。
 * ===================================================================== */
(function (global) {
  'use strict';

  var VERSION = '2026-12.01';
  var BABYLON_CDN = 'https://cdn.babylonjs.com/babylon.js';
  var SECTION_LADDER = ['2x2', '3x3', '6x1', 'box_5x5x0.4', 'box_6x6x0.5', 'box_10x10x1', 'tube_10x1'];
  var MM = 1000;                      /* Babylon 用米；模型用毫米 */
  var SNAP = 10 / MM;                /* 拖拽 10mm 吸附 */
  var BAND_COLORS = [                /* 与 shared/gltf-export.js BAND_COLORS 同口径 */
    [0.30, 0.58, 0.95],             /* 蓝 R<0.6 */
    [0.32, 0.78, 0.42],             /* 绿 0.6≤R≤1.0 */
    [0.92, 0.28, 0.22],             /* 红 R>1.0 */
  ];
  var NODE_COLOR = [0.72, 0.75, 0.80];
  var NODE_FIXED_COLOR = [0.16, 0.55, 0.42];
  var GHOST_COLOR = [0.35, 0.9, 0.6];
  var NODE_LOAD_COLOR = [0.93, 0.25, 0.18];   /* 挂点（load_nodes）：红 */

  function bandOfRatio(r) {
    if (r == null || !isFinite(+r)) return 0;
    r = +r;
    if (r > 1.0) return 2;
    if (r >= 0.6) return 1;
    return 0;
  }

  /* 截面 id → 显示宽度 mm（视觉比例用；无损真源在 schema；未知按 3mm） */
  function sectionWidthMm(id) {
    var s = String(id || '');
    var m = s.match(/^(\d+)/) || s.match(/_(\d+)/);
    var n = m ? +m[1] : NaN;
    return isFinite(n) && n > 0 ? n : 3;
  }
  function barIdOf(i) { return 'b' + (i + 1); }   /* 位置式杆 id（与 payload 构造同规则） */

  function loadBabylon() {
    if (global.BABYLON) return Promise.resolve(global.BABYLON);
    return new Promise(function (res, rej) {
      var done = false;
      var s = document.createElement('script');
      s.src = BABYLON_CDN;
      s.onload = function () { done = true; global.BABYLON ? res(global.BABYLON) : rej(new Error('Babylon 加载不完整')); };
      s.onerror = function () { if (!done) rej(new Error('Babylon CDN 不可达（降级 2D）')); };
      document.head.appendChild(s);
      setTimeout(function () { if (!done && !global.BABYLON) rej(new Error('Babylon CDN 超时（15s，降级 2D）')); }, 15000);
    });
  }

  /* +Y → dir 的四元数（Babylon 圆柱沿 Y 轴） */
  function quatYToDir(B, dir) {
    var up = B.Vector3.Up();
    var d = B.Vector3.Normalize(dir);
    var dot = up.dot(d);
    if (dot > 0.99999) return B.Quaternion.Identity();
    /* Babylon 9 已移除 Quaternion.RotationX/Y/Z：统一走 RotationAxis */
    if (dot < -0.99999) return B.Quaternion.RotationAxis(B.Vector3.Right(), Math.PI);
    var axis = B.Vector3.Cross(up, d);
    if (axis.lengthSquared() < 1e-12) return B.Quaternion.RotationAxis(B.Vector3.Right(), Math.PI / 2);
    axis.normalize();
    var ang = Math.acos(Math.max(-1, Math.min(1, dot)));
    return B.Quaternion.RotationAxis(axis, ang);
  }

  /**
   * 主入口。
   * @param {HTMLCanvasElement} canvas
   * @param {Object} opts {
   *   nodes, edges,
   *   initialSection,           加杆默认截面
   *   onEdit(ops, meta),       唯一出口
   *   onModeEvent({mode, reason?, on?}),
   *   onPick({type:'bar'|'node', id})
   * }
   * @returns {Object} handle { ready, setModel, setBands, previewBar, clearPreview,
   *   highlightNodes, setSection, getSection, setView, resize, dispose }
   */
  function init(canvas, opts) {
    opts = opts || {};
    var handle = {
      ready: false, mode: 'loading', version: VERSION,
      setModel: function () {}, setBands: function () {},
      previewBar: function () {}, clearPreview: function () {},
      highlightNodes: function () {}, setView: function () {}, dispose: function () {},
      _disposed: false, _bands: null,
    };
    loadBabylon().then(boot).catch(function (e) {
      if (handle._disposed) return;
      handle.mode = 'fallback';
      if (opts.onModeEvent) opts.onModeEvent({ mode: 'fallback', reason: String((e && e.message) || e) });
    });

    function boot(B) {
      if (handle._disposed) return;
      var engine = new B.Engine(canvas, true, { stencil: true });
      var scene = new B.Scene(engine);
      scene.clearColor = B.Color4.FromHexString('#1b2129');

      var cam = new B.ArcRotateCamera('cam', Math.PI / 4, 0.62, 4, B.Vector3.Zero(), scene);
      cam.minZ = 0.05; cam.maxZ = 400;
      cam.wheelPrecision = 0.6;
      cam.panningSensibility = 800;
      cam.attachControl(canvas, true);

      /* 必须显式起渲染循环：Babylon 不会自动出帧（缺失时画布永远空白） */
      engine.runRenderLoop(function () { if (!handle._disposed) scene.render(); });

      var hemi = new B.HemisphericLight('hemi', B.Vector3.Up(), scene);
      hemi.intensity = 0.75; hemi.diffuse = B.Color3.FromHexString('#e8ecf2');
      hemi.groundColor = B.Color3.FromHexString('#3a4450');
      var dl = new B.DirectionalLight('dl', B.Vector3.Normalize(new B.Vector3(-0.6, -0.8, -1)), scene);
      dl.intensity = 0.55; dl.position = B.Vector3.Zero();
      if (B.Grids && B.Grids.drawGrid) {
        B.Grids.drawGrid(scene, {
          name: 'grid', gridBig: 2, gridSmall: 0.2, width: 40, depth: 40,
          mainColor: B.Color3.FromHexString('#26303a'),
          lineColor: B.Color3.FromHexString('#33404e'), lineWidth: 0.9, y: 0,
        });
      }

      /* Babylon 9 已移除 PickingManager：点选统一走 scene.pick */
      var CAP_ALL = (B.Mesh && B.Mesh.CAP_ALL != null) ? B.Mesh.CAP_ALL : 3;

      var baseBar = B.MeshBuilder.CreateCylinder('baseBar', { diameter: 2, height: 1, tessellation: 12, cap: CAP_ALL }, scene);
      baseBar.isVisible = false; baseBar.isPickable = false;
      var baseNode = B.MeshBuilder.CreateSphere('baseNode', { diameter: 1, segments: 10 }, scene);
      baseNode.isVisible = false; baseNode.isPickable = false;
      /* 命中球：可见节点太小点不中，用不可见大球扩大命中区（14mm 量级） */
      var baseHit = B.MeshBuilder.CreateSphere('baseHit', { diameter: 1, segments: 8 }, scene);
      baseHit.isVisible = false; baseHit.isPickable = false;
      /* 悬停捕捉环：线框球朝向无关，跟随最近节点（比平面环更稳） */
      var hoverRing = B.MeshBuilder.CreateSphere('hoverRing', { diameter: 1, segments: 12 }, scene);
      hoverRing.isPickable = false; hoverRing.isVisible = false;
      var hoverMat = new B.StandardMaterial('hoverMat', scene);
      hoverMat.emissiveColor = B.Color3.FromHexString('#f2c94c');
      hoverMat.diffuseColor = B.Color3.FromHexString('#f2c94c');
      hoverMat.disableLighting = true;
      hoverMat.wireframe = true;
      hoverMat.alpha = 0.9;
      hoverRing.material = hoverMat;

      var barMeshes = [], nodeMeshes = [], hitMeshes = [];
      var addGhost = null;
      var selBar = -1, selNode = null;
      var addArmed = false, addFirst = null;
      var nodeAddArmed = false;            /* N：加点模式（点击 → 射线×质心面落点） */
      var curSection = SECTION_LADDER.indexOf(opts.initialSection) >= 0 ? opts.initialSection : SECTION_LADDER[1];
      var drag = null;               /* {nodeId, mesh, plane, last} */

      function emit(ops, meta) { if (opts.onEdit) opts.onEdit(ops, meta || {}); }
      function edgeList() { return opts.edges || []; }
      function nodeList() { return opts.nodes || []; }
      function nodeById(id) {
        for (var i = 0; i < nodeList().length; i++) if (String(nodeList()[i].id) === String(id)) return nodeList()[i];
        return null;
      }
      /* 模型 z 为高度（Z-up），Babylon 默认 Y-up：此处做轴交换 (x,y,z)→(x,z,y)，
         否则塔会斜躺。拖拽回写时按同一规则反变换。 */
      function mmToV(x, y, z) { return new B.Vector3(x / MM, z / MM, y / MM); }
      function vToMm(v) { return { x: Math.round(v.x * MM), y: Math.round(v.z * MM), z: Math.round(v.y * MM) }; }

      function makeMat(rgb) {
        var m = new B.StandardMaterial('m', scene);
        m.diffuseColor = B.Color3.FromArray(rgb);
        m.specularColor = B.Color3.FromHexString('#262626');
        m.emissiveColor = B.Color3.Black();
        return m;
      }

      /* 节点四态：柱脚=深绿 / 草图=浅绿（未提交） / 挂点=红（load_nodes，opts.getLoadIds 供） / 自由=灰 */
      var loadSet = null;
      function nodeColorOf(n) {
        if (n.draft) return GHOST_COLOR;
        if (n.fixed) return NODE_FIXED_COLOR;
        if (loadSet && loadSet.has(String(n.id))) return NODE_LOAD_COLOR;
        return NODE_COLOR;
      }
      function refreshLoadSet() {
        var ids = (opts.getLoadIds && opts.getLoadIds()) || [];
        loadSet = new Set(ids.map(String));
      }
      refreshLoadSet();

      /* ---------- 重建全部实例 ---------- */
      function rebuild() {
        barMeshes.forEach(function (m) { m.dispose(); });
        nodeMeshes.forEach(function (m) { m.dispose(); });
        hitMeshes.forEach(function (m) { m.dispose(); });
        barMeshes = []; nodeMeshes = []; hitMeshes = [];
        var nodes = nodeList(), edges = edgeList();

        nodes.forEach(function (n) {
          var w = 2.4;
          edges.forEach(function (e) {
            if (String(e.a) === String(n.id) || String(e.b) === String(n.id))
              w = Math.max(w, sectionWidthMm(e.section));
          });
          var d = Math.max(0.008, w / MM * 3.2);
          var mesh = baseNode.clone('node-' + n.id);
          mesh.isVisible = true; mesh.isPickable = true;   /* 基座模板隐藏，克隆体必须显式恢复 */
          mesh.position = mmToV(n.x, n.y, n.z);
          mesh.scaling = new B.Vector3(d, d, d);
          mesh.material = makeMat(nodeColorOf(n));
          mesh.metadata = { kind: 'node', id: String(n.id) };
          nodeMeshes.push(mesh);   /* clone() 已自动入 scene，勿再 addMesh（会重复登记） */
          /* 命中球：visibility=0 仍可参与拾取，但不渲染 */
          var hit = baseHit.clone('hit-' + n.id);
          hit.isVisible = true; hit.visibility = 0; hit.isPickable = true;
          hit.position = mesh.position.clone();
          var hd = Math.max(d * 2.4, 0.014);
          hit.scaling = new B.Vector3(hd, hd, hd);
          hit.metadata = { kind: 'node', id: String(n.id), hit: true };
          hitMeshes.push(hit);
        });

        edges.forEach(function (e, i) {
          var na = nodeById(e.a), nb = nodeById(e.b);
          if (!na || !nb) return;
          var p1 = mmToV(na.x, na.y, na.z), p2 = mmToV(nb.x, nb.y, nb.z);
          var dvec = p2.subtract(p1);
          var L = Math.max(dvec.length(), 0.001);
          var w = Math.max(0.002, sectionWidthMm(e.section) / MM);
          var mesh = baseBar.clone('bar-' + barIdOf(i));
          mesh.isVisible = true; mesh.isPickable = true;   /* 基座模板隐藏，克隆体必须显式恢复 */
          mesh.position = p1.add(p2).scale(0.5);
          mesh.quaternion = quatYToDir(B, dvec);
          mesh.scaling = new B.Vector3(w, L, w);
          mesh.material = makeMat(BAND_COLORS[0]);
          mesh.metadata = { kind: 'bar', index: i, id: barIdOf(i) };
          barMeshes.push(mesh);   /* clone() 已自动入 scene，勿再 addMesh（会重复登记） */
        });

        var n = nodes.length;
        if (n) {
          var cx = 0, cy = 0, cz = 0;
          nodes.forEach(function (x) { cx += x.x; cy += x.y; cz += x.z; });
          var ctr = mmToV(cx / n, cy / n, cz / n);
          var maxR = 0.05;
          nodes.forEach(function (x) {
            var dx = ctr.x - x.x / MM, dy = ctr.y - x.y / MM, dz = ctr.z - x.z / MM;
            maxR = Math.max(maxR, Math.sqrt(dx * dx + dy * dy + dz * dz));
          });
          cam.target = ctr;
          cam.radius = Math.max(maxR * 2.6, 0.4);   /* Babylon 9 已移除 setRadius */
          cam.beta = 0.62; cam.alpha = Math.PI / 4;
        }
        if (handle._bands) applyBands(handle._bands);
        selBar = -1; selNode = null; addArmed = false; addFirst = null;
        hoverRing.isVisible = false;
        clearAddGhost();
      }

      function applyBands(map) {
        handle._bands = map || null;
        barMeshes.forEach(function (m, i) {
          var r = null;
          if (map) { r = map[m.metadata.id] != null ? map[m.metadata.id] : map[i]; }
          m.material.diffuseColor = B.Color3.FromArray(BAND_COLORS[bandOfRatio(r)]);
        });
      }

      function meshByBarIndex(i) { return barMeshes[i]; }
      function meshByNodeId(id) {
        for (var i = 0; i < nodeMeshes.length; i++) if (nodeMeshes[i].metadata.id === String(id)) return nodeMeshes[i];
        return null;
      }
      function setSelBar(i) {
        if (selBar >= 0 && meshByBarIndex(selBar)) meshByBarIndex(selBar).material.emissiveColor = B.Color3.Black();
        selBar = i;
        if (i >= 0 && meshByBarIndex(i)) meshByBarIndex(i).material.emissiveColor = B.Color3.FromHexString('#3a5f8a');
      }
      function setSelNode(id) {
        var prev = meshByNodeId(selNode);
        if (prev) prev.material.emissiveColor = B.Color3.Black();
        selNode = id || null;
        var m = meshByNodeId(selNode);
        if (m) m.material.emissiveColor = B.Color3.FromHexString('#5a4a2a');
      }

      /* ---------- 指针：节点拖拽（10mm 吸附）+ 点击拾取 ---------- */
      function pickAt(ev) {
        var rect = canvas.getBoundingClientRect();
        var pick = scene.pick(ev.clientX - rect.left, ev.clientY - rect.top,
          function (m) { return !!(m.metadata && m.metadata.kind); });
        return (pick && pick.hit) ? pick.pickedMesh : null;
      }

      /* 射线 × 平面求交（不依赖可能随版本变动的 Ray 辅助方法） */
      function rayPlanePoint(ray, plane) {
        var n = plane.normal;
        var denom = B.Vector3.Dot(ray.direction, n);
        if (Math.abs(denom) < 1e-8) return null;
        var t = -(B.Vector3.Dot(ray.origin, n) + plane.d) / denom;
        if (!isFinite(t) || t < 0) return null;
        return ray.origin.add(ray.direction.scale(t));
      }

      /* 加点落位：射线 × （过模型质心、垂直视线）平面 → 10mm 吸附（与拖节点同一手感） */
      function centroidV() {
        var ls = nodeList(), sx = 0, sy = 0, sz = 0;
        ls.forEach(function (p) { sx += +p.x || 0; sy += +p.y || 0; sz += +p.z || 0; });
        var n = ls.length || 1;
        return mmToV(sx / n, sy / n, sz / n);
      }
      function placeNodeAt(ev) {
        var rect = canvas.getBoundingClientRect();
        var ray = scene.createPickingRay(ev.clientX - rect.left, ev.clientY - rect.top);
        var plane = B.Plane.FromPositionAndNormal(centroidV(), cam.getForwardRay().direction.clone().normalize());
        var pt = rayPlanePoint(ray, plane);
        if (!pt) return;
        var s = new B.Vector3(
          Math.round(pt.x / SNAP) * SNAP, Math.round(pt.y / SNAP) * SNAP, Math.round(pt.z / SNAP) * SNAP
        );
        var mm = vToMm(s);
        nodeAddArmed = false;
        if (opts.onModeEvent) opts.onModeEvent({ mode: 'add_node_toggled', on: false });
        /* 草图点路径：本地先放点（不提交），连通后随 add_bar 的 create_nodes 一并提交——
           裸点提交会被拓扑体检（disconnected）拒，草图避免该死角 */
        if (opts.onDraftNode) { opts.onDraftNode(mm); return; }
        emit([{ op: 'add_node', x: mm.x, y: mm.y, z: mm.z }], { x: mm.x, y: mm.y, z: mm.z });
      }

      /* 悬停：捕捉最近的节点并显示捕捉环（拖动时不更新） */
      function updateHover(ev) {
        if (!hoverRing) return;
        var mesh = pickAt(ev);
        var md = mesh && mesh.metadata;
        if (md && md.kind === 'node') {
          var vis = meshByNodeId(md.id) || mesh;
          hoverRing.isVisible = true;
          hoverRing.position = vis.position.clone();
          var s = Math.max(vis.scaling.x * 2.2, 0.016);
          hoverRing.scaling = new B.Vector3(s, s, s);
          canvas.style.cursor = 'pointer';
        } else {
          hoverRing.isVisible = false;
          canvas.style.cursor = '';
        }
      }

      var down = null;
      canvas.addEventListener('pointerdown', function (ev) {
        var mesh = pickAt(ev);
        down = { x: ev.clientX, y: ev.clientY, mesh: mesh };
        if (mesh && mesh.metadata.kind === 'node') {
          var vis = meshByNodeId(mesh.metadata.id) || mesh;   /* 拖拽用可见节点，不用命中球 */
          var p = vis.position;
          drag = {
            nodeId: mesh.metadata.id, mesh: vis,
            plane: B.Plane.FromPositionAndNormal(p, cam.getForwardRay().direction.clone().normalize()),
            last: null,
          };
          cam.detachControl();
          canvas.style.cursor = 'grabbing';
          canvas.setPointerCapture && canvas.setPointerCapture(ev.pointerId);
        }
      });
      canvas.addEventListener('pointermove', function (ev) {
        if (!drag) { updateHover(ev); return; }
        var rect = canvas.getBoundingClientRect();
        var ray = scene.createPickingRay(ev.clientX - rect.left, ev.clientY - rect.top);
        var hit = rayPlanePoint(ray, drag.plane);
        if (!hit) return;
        drag.last = new B.Vector3(
          Math.round(hit.x / SNAP) * SNAP,
          Math.round(hit.y / SNAP) * SNAP,
          Math.round(hit.z / SNAP) * SNAP
        );
        drag.mesh.position = drag.last;
      });
      canvas.addEventListener('pointerup', function (ev) {
        var wasDrag = drag;
        if (wasDrag) {
          drag = null;
          cam.attachControl(canvas, true);
          canvas.style.cursor = '';
          if (wasDrag.last) {
            var nd = nodeById(wasDrag.nodeId);
            if (nd) {
              var mm = vToMm(wasDrag.last);      /* Babylon Y-up → 模型 Z-up 反变换 */
              emit([{ op: 'move_node', id: wasDrag.nodeId, x: mm.x, y: mm.y, z: mm.z }],
                { nodeId: wasDrag.nodeId, fixed: !!nd.fixed });
            }
            down = null;
            return;
          }
          /* 纯点击节点（未产生位移，last 为空）：不吞事件，继续走选中/加杆分支 */
        }
        if (!down) return;
        var moved = Math.abs(ev.clientX - down.x) + Math.abs(ev.clientY - down.y);
        var mesh = down.mesh;
        down = null;
        if (moved >= 6) return;
        /* N 加点模式：点画布任意处（不要求拾到网格）→ 射线投影落点 */
        if (nodeAddArmed) { placeNodeAt(ev); return; }
        if (!mesh) return;
        var md = mesh.metadata;
        /* Shift + 点两个节点 → 直接建杆（CAD 两点连杆，不必先按 A 切模式） */
        if (ev.shiftKey && md.kind === 'node') {
          if (!selNode || String(selNode) === String(md.id)) {
            setSelBar(-1); setSelNode(md.id);
            if (opts.onModeEvent) opts.onModeEvent({ mode: 'connect_armed', from: String(md.id) });
            return;
          }
          var s1 = String(selNode), s2 = String(md.id);
          var scn = [];
          [s1, s2].forEach(function (nid) {
            if (opts.isDraftNode && opts.isDraftNode(nid)) {
              var p = nodeById(nid);
              if (p) scn.push({ id: String(nid), x: p.x, y: p.y, z: p.z });
            }
          });
          var sop = { op: 'add_bar', n1: s1, n2: s2, section: curSection };
          if (scn.length) sop.create_nodes = scn;
          setSelBar(-1); setSelNode(s2);
          emit([sop], { n1: s1, n2: s2, section: curSection, via: 'shift_connect', draft: scn.length > 0 });
          return;
        }
        if (addArmed && md.kind === 'node') {
          if (!addFirst) { addFirst = md.id; setSelNode(md.id); return; }
          var n1 = addFirst, n2 = md.id;
          addArmed = false; addFirst = null;
          clearAddGhost();
          if (opts.onModeEvent) opts.onModeEvent({ mode: 'add_bar_toggled', on: false });
          /* 端点若为草图点（本地未提交）→ 带上 create_nodes，随 add_bar 一次提交落地 */
          var cn = [];
          [n1, n2].forEach(function (nid) {
            if (opts.isDraftNode && opts.isDraftNode(nid)) {
              var p = nodeById(nid);
              if (p) cn.push({ id: String(nid), x: p.x, y: p.y, z: p.z });
            }
          });
          var opAdd = { op: 'add_bar', n1: n1, n2: n2, section: curSection };
          if (cn.length) opAdd.create_nodes = cn;
          emit([opAdd], { n1: n1, n2: n2, section: curSection, draft: cn.length > 0 });
          return;
        }
        if (md.kind === 'bar') { setSelBar(md.index); setSelNode(null); if (opts.onPick) opts.onPick({ type: 'bar', id: md.id, index: md.index }); }
        else { setSelBar(-1); setSelNode(md.id); if (opts.onPick) opts.onPick({ type: 'node', id: md.id }); }
      });
      canvas.addEventListener('pointerleave', function () {
        down = null;
        if (hoverRing) hoverRing.isVisible = false;
        canvas.style.cursor = '';
      });

      /* ---------- 键盘 ---------- */
      document.addEventListener('keydown', onKey);

      function onKey(ev) {
        var k = ev.key;
        if (k === 'a' || k === 'A') {
          addArmed = !addArmed; addFirst = null; clearAddGhost();
          nodeAddArmed = false;
          if (opts.onModeEvent) opts.onModeEvent({ mode: 'add_bar_toggled', on: addArmed });
          return;
        }
        if (k === 'n' || k === 'N') {
          nodeAddArmed = !nodeAddArmed;
          addArmed = false; addFirst = null; clearAddGhost();
          if (opts.onModeEvent) opts.onModeEvent({ mode: 'add_node_toggled', on: nodeAddArmed });
          return;
        }
        if ((k === 'x' || k === 'X') && selNode) {
          var rid = selNode;
          setSelNode(null);
          if (opts.isDraftNode && opts.isDraftNode(rid)) {
            /* 草图点未提交：本地直接删，不走 commit */
            if (opts.onDraftNodeRemove) { opts.onDraftNodeRemove(rid); return; }
          }
          /* 正式节点：remove_node 级联删端部杆（服务端拓扑体检把关） */
          emit([{ op: 'remove_node', id: rid }], { nodeId: rid });
          return;
        }
        if (k === 'Escape') {
          addArmed = false; addFirst = null; nodeAddArmed = false; clearAddGhost();
          if (opts.onModeEvent) {
            opts.onModeEvent({ mode: 'add_bar_toggled', on: false });
            opts.onModeEvent({ mode: 'add_node_toggled', on: false });
          }
          setSelBar(-1); setSelNode(null);
          return;
        }
        if ((k === 'Delete' || k === 'Backspace') && selBar >= 0) {
          ev.preventDefault();
          var e2 = edgeList()[selBar];
          var bid = e2 ? barIdOf(selBar) : null;
          setSelBar(-1);
          if (bid) emit([{ op: 'remove_bar', id: bid }], { barId: bid, index: selBar });
          return;
        }
        if ((k === 'f' || k === 'F') && selNode) {
          var m = meshByNodeId(selNode);
          if (m) {
            var nd2 = nodeById(selNode);
            var nextFixed = !nd2.fixed;
            /* 与 2D 双击一致：固定支座只改本地 schema，不单独提交（fixed_nodes 属 schema，不是 patch 可逆 op） */
            if (opts.onToggleFixed) {
              opts.onToggleFixed(selNode, nextFixed);
              return;
            }
            emit([{
              op: 'move_node', id: selNode,
              x: Math.round(m.position.x * MM), y: Math.round(m.position.y * MM), z: Math.round(m.position.z * MM),
              fixed: nextFixed,
            }], { nodeId: selNode, fixed: nextFixed });
          }
          return;
        }
        if ((k === 's' || k === 'S') && selBar >= 0) {
          var e3 = edgeList()[selBar];
          if (!e3) return;
          var cur = String(e3.section || curSection);
          var idx = SECTION_LADDER.indexOf(cur);
          var next = SECTION_LADDER[(idx + 1 + SECTION_LADDER.length) % SECTION_LADDER.length];
          emit([{ op: 'set_section', id: barIdOf(selBar), section: next }], { barId: barIdOf(selBar), section: next });
        }
      }

      function clearAddGhost() { if (addGhost) { addGhost.dispose(); addGhost = null; } }

      handle.setModel = function (nodes, edges) {
        if (nodes) opts.nodes = nodes;
        if (edges) opts.edges = edges;
        refreshLoadSet();
        rebuild();
      };
      handle.setBands = function (map) { applyBands(map); };
      handle.getSection = function () { return curSection; };
      handle.setSection = function (id) { if (SECTION_LADDER.indexOf(id) >= 0) curSection = id; };
      /* 视角预设（与 design.html VIEWS 的 az/el 语义对齐：alpha=方位角，beta=π/2−仰角） */
      var VIEW_PRESETS = {
        iso:   { alpha: Math.PI / 4, beta: Math.PI / 2 - 0.52 },
        front: { alpha: 0,           beta: Math.PI / 2 - 0.02 },
        side:  { alpha: Math.PI / 2, beta: Math.PI / 2 - 0.02 },
        top:   { alpha: Math.PI / 4, beta: 0.1 },
      };
      handle.setView = function (name) {
        var p = VIEW_PRESETS[name];
        if (!p) return;
        cam.alpha = p.alpha; cam.beta = p.beta;
        if (typeof cam.refreshView === 'function') cam.refreshView();   /* Babylon 9 已移除 refreshView，guard 防红错 */
      };
      handle.previewBar = function (n1id, n2id) {
        var na = nodeById(n1id), nb = nodeById(n2id);
        if (!na || !nb) return;
        clearAddGhost();
        var p1 = mmToV(na.x, na.y, na.z), p2 = mmToV(nb.x, nb.y, nb.z);
        var dvec = p2.subtract(p1);
        addGhost = baseBar.clone('ghost');
        addGhost.isVisible = true;                          /* 基座模板隐藏，克隆体必须显式恢复 */
        addGhost.position = p1.add(p2).scale(0.5);
        addGhost.quaternion = quatYToDir(B, dvec);
        var w = Math.max(0.004, sectionWidthMm(curSection) / MM);
        addGhost.scaling = new B.Vector3(w, Math.max(dvec.length(), 0.001), w);
        addGhost.material = makeMat(GHOST_COLOR);
        addGhost.isPickable = false;   /* clone() 已自动入 scene，勿再 addMesh */
      };
      handle.clearPreview = clearAddGhost;
      handle.highlightNodes = function (ids, on) {
        nodeMeshes.forEach(function (m) {
          var hit = (ids || []).some(function (x) { return String(x) === m.metadata.id; });
          m.material.emissiveColor = (on && hit) ? B.Color3.FromHexString('#8a2a2a') : B.Color3.Black();
        });
      };
      /* ---------- 窗口缩放 ---------- */
      function winRz() { try { engine.resize(); } catch (e) {} }
      window.addEventListener('resize', winRz);
      handle.resize = winRz;

      handle.dispose = function () {
        handle._disposed = true;
        document.removeEventListener('keydown', onKey);
        window.removeEventListener('resize', winRz);
        clearAddGhost();
        try { scene.dispose(); } catch (e) {}
        try { engine.dispose(); } catch (e) {}
      };

      rebuild();
      handle.ready = true;
      handle.mode = 'ready';
      if (opts.onModeEvent) opts.onModeEvent({ mode: 'ready' });
    }

    return handle;
  }

  global.TowerEditor = {
    VERSION: VERSION,
    SECTION_LADDER: SECTION_LADDER,
    init: init,
    bandOfRatio: bandOfRatio,
    sectionWidthMm: sectionWidthMm,
    barIdOf: barIdOf,
    _loadBabylon: loadBabylon,
  };
})(typeof window !== 'undefined' ? window : globalThis);
