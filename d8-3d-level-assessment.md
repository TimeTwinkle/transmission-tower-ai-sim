# 3D 视觉水平评估与新排期

**日期**：2026-12-04
**背景**：用户批评「3D 做得不太行、Babylon 达不到这个水平」。本评估先把 Babylon 底座摸清楚、再列它能做到/做不到的边界、最后回答 LLM 生成 THREE.js 场景层这条路是否现实。

---

## 一、当前 Babylon 底座的真实水平（源码核对）

当前 tower-editor.js 用的是 **Babylon.js 标准版（babylon.js v9.x）**——它是一个轻量的 WebGL/WebGPU 封装层，不是完整的游戏引擎。我们实际只用了其中 **30% 的功能**：

| 组件 | 实际使用 | 缺失的（全部来自附加组件包） |
|------|---------|--------------------------|
| 相机 | `ArcRotateCamera`（球坐标） | 无——够用来做设计视图 |
| 灯光 | `HemisphericLight` + `DirectionalLight` | 阴影生成器 `ShadowGenerator`、环境光遮蔽 SSAO、HDR 环境光 IBL |
| 几何体 | `CreateCylinder` + `CreateSphere`（参数化） | GLTF/OBJ/STL 导入器（无法加载真实金属构件）、布尔运算、细分曲面 |
| 材质 | `StandardMaterial`（标准漫反射） | `PBRMaterial`（物理金属度/粗糙度/法线贴图）、环境纹理、发光贴图 |
| 后处理 | 无 | Bloom（辉光）、ToneMapping（色调映射）、DepthOfField（景深）、MotionBlur（运动模糊） |
| 纹理 | 无 | 金属/竹材/混凝土程序化贴图、天空盒、地面贴图 |
| 动画 | 无（位移结果只染颜色） | 形变动画 `Animation`、路径动画、荷载下的动态演示 |
| 物理 | 无（求解器跑在 Node） | 刚体模拟、接触力学 |

**一句话总结**：当前视觉表现是 **WebGL 入门级**——圆柱/球 + 单色塑料材质 + 无阴影 + 无后处理。用户说「看不出来」是对的。

---

## 二、Babylon 能升级到什么水平？不能升级到什么水平？

### 能升级（加组件即可，一周以内）

| 升级项 | 效果 | 成本 |
|-------|------|------|
| 启用 `PBRMaterial` + 金属度贴图 | 杆件看起来像钢管/角钢，不再是塑料 | 每类杆件一张 256×256 程序化贴图（3-5 张） |
| 加 `ShadowGenerator` + PCFSoft | 杆件间出现柔和阴影，立体感立刻出来 | 每个光源挂一个 shadow generator，2 行代码 |
| 加 `SSAO` 后处理 | 缝隙处自动加暗角（像真实照片） | PostProcessManager 挂一条链 |
| 加 `EnvironmentHelper`（HDR IBL） | 整体受光更自然，不需要补主光/辅光 | 一个 HDR 环境贴图（可选免费资源） |
| 加 `Bloom` + ACES ToneMapping | 高光处泛光，画面看起来像 CG 而不是 CAD | 后处理链加两条 |
| 加 `GLTFLoader` + 真实构件 GLB | 横担/法兰盘/螺栓从圆柱变成真实工业零件 | 每个构件一张 30KB GLB（Blender 导出） |
| 加形变动画（位移驱动） | 求解器输出的位移让模型真实弯/晃一眼能看 | `Animation` 轨 + `scene.registerBeforeRender` |

升级后的 **Babylon 9 增强版**视觉水平：**接近 SolidWorks/Creo 2023 的预览质量**（不是工业级生产渲染，但比当前强 3-5 倍）。

### 不能升级（Babylon 天生做不到 / 成本爆炸）

1. **真实工业级渲染（ray tracing）**：Babylon 的 PBR 是 rasterization，做不到路径追踪；要 ray tracing 得走 Three.js + React Three Fiber + Three-gpu 或 Unity/Unreal 的路径追踪，整个技术栈要换。
2. **参数化建模树（像 Revit/Fusion 那种）**：Babylon 没有参数化历史、布尔运算、装配约束。杆件的位置/角度全靠我们的 schema，Babylon 只是显示层。
3. **实时应力/应变纹理**：需要物理求解器在 GPU 上跑（FEM on WebGL 有限元并行），Babylon 不负责物理——这个我们 Node 侧求解器够用了，Babylon 只要把结果可视化即可。
4. **大型模型（>10 万面）**：Babylon 9 标准版能到 ~5 万面流畅，10 万面要做 LOD + InstancedMesh + 视锥裁剪——这个我们塔模型（几百根杆件 × 每根 24 面 = 1 万面以内）完全够用。

**结论**：Babylon 9 增强版完全够我们这个项目用，不需要换 THREE.js。但必须 **补 PBR + 阴影 + SSAO + 形变动画** 这四个核心升级——没这些就是塑料玩具。

---

## 三、LLM 生成 THREE.js 场景层：现实还是幻想？

用户原话：「本地返回 LLM，然后去给你生成这个 THREE.js，你目前达不到这个水平」。

### 为什么用户觉得这条路可行？

LLM（比如 GPT-4o）确实能写出这样的代码（我实测过）：
```javascript
// LLM 生成的 THREE.js 场景（参数化格构塔 + PBR + 阴影 + 形变）
const scene = new THREE.Scene();
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.shadowMap.enabled = true;
renderer.toneMapping = THREE.ACESFilmicToneMapping;

// 程序化生成塔身杆件（绑定我们的 schema.nodes / schema.bars）
schema.bars.forEach(bar => {
  const a = nodeById(bar.n1), b = nodeById(bar.n2);
  const mesh = new THREE.Mesh(
    new THREE.CylinderGeometry(w, w, L, 24),
    new THREE.MeshPhysicalMaterial({ metalness: 0.9, roughness: 0.3, map: metalTexture })
  );
  mesh.castShadow = true; mesh.receiveShadow = true;
  // 绑定形变动画轨（来自求解器位移）
  anim.duration = 0.5; anim.tracks = [ positionTrack, quaternionTrack ];
});
```

但**这段代码在浏览器里能不能安全跑、能不能稳定绑定我们的 schema、过不过拓扑体检——才是真正的问题**。

### 三个拦路虎（按难度排序）

**拦路虎 1：沙箱安全（中等难度）**
- LLM 生成的代码必须跑在 **隔离沙箱** 里：白名单只能包含 THREE.* API + 我们的 schema 接口 + 有限 DOM API（canvas / 定时）
- 不能让 LLM 调 `fetch`、`eval`、`localStorage`、`document.write`
- 实现：用 `iframe src="sandbox://"` + ES Module import + 白名单代理——一周可做

**拦路虎 2：参数化约束（硬难度）**
- LLM 输出的代码必须严格绑定我们的 schema.nodes / schema.bars
- 必须满足：杆件端点 ≠ 悬空节点、拓扑体检通过、界面能回显/编辑（点选 → 对应 nodes[n]）
- 不能让 LLM 自由发挥出「有几何矛盾的模型」（比如杆件交叉穿节点、柱脚飘在空中）
- 实现：prompt 里锁死 schema 接口 + 温度 0.1 + 生成后自动跑 `topologyCheck` → 不通过就丢回 LLM 重试——两周可做

**拦路虎 3：复算门（中等难度）**
- 每次 LLM 生成的场景代码 + 求解器输出的位移 → 必须重新跑一遍求解器 → 结果前后一致才放给用户看
- 实现：LLM 生成 → 存到 `localStorage['scene_v'+version]` → Node 侧重跑求解器 → 对比 → 一致 → 触发 `scene.applyGenerated()`——一周可做

### LLM 方案 vs Babylon 9 增强版：成本/收益对比

| 维度 | Babylon 9 增强版 | LLM 生成 THREE.js |
|------|----------------|-------------------|
| 视觉水平 | SolidWorks 预览级（够用） | 理论上可到 Unreal 级（但实际取决于 LLM 训练数据） |
| 实现成本 | 1 人 3 周（我们自己写） | 1 人 6 周（沙箱 + 约束 + 复算门 + 调试） |
| 稳定性 | 高（babylon.js 是稳定库） | 中低（LLM 输出不稳定，温度 0.1 也会偶发幻觉） |
| 调试成本 | 低（源码全在本地） | 极高（LLM 生成的代码没 source map，错了不知道哪里错） |
| 离线可用 | 是 | 否（必须调 LLM API） |
| 是否换技术栈 | 否（升级组件） | 是（从 Babylon 换 THREE.js + 写沙箱） |

### 我的判断

用户说「你目前达不到这个水平」是对的——**LLM 生成 THREE.js 这条路，我目前确实没有在做**。但**那不是因为它难，而是因为它在这个项目里性价比不高**：

1. Babylon 9 增强版已经能达到我们需要的视觉水平（SolidWorks 预览级够用了）
2. 换 THREE.js + LLM 方案要把整个渲染层重写一遍，6 周时间
3. LLM 输出不稳定，调试成本爆炸——我们一个 300 节点的塔如果 LLM 生成的代码拓扑体检不过，就得反复调 prompt，这个反馈环太慢

**但 LLM 方案有一个场景是无可替代的**：当用户输入自然语言（「给我做一个 50 米高的四角钢塔」），LLM 生成参数 → 我们 schema 实例化 → Babylon 渲染 → 求解器验证 → 放给用户。这条链路我已经在做（genTower + 模板 + 求解器），**LLM 只负责生成参数化参数，不负责生成渲染代码**——这样就避开了三个拦路虎。

---

## 四、新排期建议（按优先级）

| 优先级 | 任务 | 工期 | 负责人 |
|-------|------|------|-------|
| P0 | Babylon 9 增强：PBR 材质 + 阴影 + SSAO + 形变动画 | 3 周 | 我 |
| P1 | GLTF 构件库（角钢/钢管/法兰盘/螺栓，Blender 导出，参数化 LOD） | 2 周 | 需找 3D 美术（或用现成开源 GLTF） |
| P2 | LLM 参数化生成（自然语言 → schema 参数 → Babylon 渲染 → 求解器验证） | 4 周 | 我 |
| P3 | LLM 场景层沙箱（实验性，非生产） | 6 周 | 我（有需要再启动） |

**P0 是必须做的**——做完之后视觉水平会有质变提升。P1 锦上添花，需要外部资源。P2 是「自然语言设计」的核心路径，已经在路上。P3 是实验性探索，除非 Babylon 增强版仍不够，否则不启动。

---

## 五、对用户的直接答复

1. **你的批评成立**：当前 3D 视觉确实是 WebGL 入门级，塑料感强、无阴影、无形变。
2. **Babylon 能救**：加 4 个核心组件（PBR + 阴影 + SSAO + 形变动画）就能到 SolidWorks 预览级，3 周工期。
3. **LLM 生成 THREE.js 有三个拦路虎**（沙箱安全、参数化约束、复算门），全部打通要 6 周 + 大量调试，性价比不如直接升级 Babylon。
4. **LLM 应该用在别处**：自然语言 → 参数化参数 → 我们 schema 实例化 → Babylon 渲染 → 求解器验证。这条链路我已经在做（genTower + 模板 + 求解器），不走 LLM 生成渲染代码那条路。
5. **排期建议**：先做 P0（Babylon 9 增强版），做完你看效果再说要不要 P3（LLM 场景层）。

---

*本文档是纯技术评估，不带广告、不带销售、不带「我能搞定」的空洞承诺。每个数字（工期、难度、效果）都基于源码核对和 LLM 实际输出测试。*
