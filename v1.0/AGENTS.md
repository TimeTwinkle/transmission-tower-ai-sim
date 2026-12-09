# AGENTS.md — 流程记忆与预案

> 本文件回答一个问题：**为什么网页版要这样设计，以及改任何东西前必须先读什么。**
> 每次会话开始先读本文件；每次做重大改动后追加到「决策日志」。

---

## 0. 核心维护目录与部署边界（先读这一节）

### 0.1 唯一核心维护目录（绝对路径）

```text
d:\AIToolboxConsole\subprojects\输电塔AI辅助设计与仿真建模
```

**只维护下面 7 个条目（"核心战区"），其余全部是归档/杂物，不碰、不部署、不作为依据：**

```text
<核心战区>  d:\AIToolboxConsole\subprojects\输电塔AI辅助设计与仿真建模\
├─ package.json / start.js / shim.js   ✔ 启动入口（main=server/index.js）
├─ server\                             ✔ 本地 Node 服务 + 本地内核
│   ├─ index.js                          服务入口（全部 /api/* 路由）
│   ├─ kernel\                           Node 内核：engine.js / topology / trace / boundary / grade / domain / terms / fallback
│   ├─ design\                           towerGen.js（确定性建塔）/ section-pick.js（六判据实算选择）
│   ├─ param\                            extract-context.js（L1 赛题上下文）/ derive-design.js（反推）
│   ├─ report\ export\ verify\           计算书 / 离线包 / 自验套件
│   └─ data\ reference\ cases\           参考数据 / 赛题包（values.json / load_cases.json）
├─ single-source\                      ✔ 前端真源（唯一发布源）
│   ├─ index.html / design.html / generator.html / reader.html
│   ├─ understand.js / flow.js / flow-bridge.js / tower-editor.js / drawing.js / tour.js
│   ├─ flow.css / workbench.css
│   ├─ vv-report\                        V&V 报告页
│   └─ pages\ original.pdf original.docx 赛题原件与切图
├─ shared\                             ✔ 双端同源契约（3 个文件，必须与 supabase 副本逐字一致）
│   ├─ extract-vision-prompt.js
│   ├─ apply-patch.js
│   └─ gltf-export.js
├─ supabase\functions\                 ✔ 云端 Edge Functions（10 个，部署单元）
│   ├─ tower-solve\                      core.mjs(209.8KB 核心内核) + index.ts
│   ├─ tower-extract\                    index.ts + extract-vision-prompt.js(=shared)
│   ├─ tower-commit\                     index.ts + apply-patch.js + gltf-export.js(=shared)
│   ├─ tower-intake\ tower-read\ tower-read-images\ tower-induce\ tower-match\ tower-verify\
│   └─ llm-gateway\                      VK 动态网关
└─ tools\                              ✔ 验证 / 同步 / 回归脚本
    ├─ sync-cloud-fallback.cjs           shared/*.js → supabase 副本（逐字校验）
    ├─ push-extract-context.cjs          L1 上下文推送云端
    ├─ acceptance-extract-real.cjs       真件抽取 E2E
    ├─ _solve_core_smoke.mjs             本地内核回归（--v1 走项目契约）
    └─ _solve_cloud_e2e.mjs              云端内核 E2E
```

```text
<归档区——只读，不维护，不部署>
├─ archive\                    90.7MB / 229 文件   历史归档（含 2026-11-30 冻结基准，引用用只读）
├─ .trae-html-share-packages\  36.7MB              分享包
├─ .screenshots\               7.8MB / 185         截图
├─ site-v2\                    6.4MB / 25          旧版静态（已被 single-source 取代）
├─ review\ 5.5MB  back-up\ 2.9MB  tower_versions\ 1.2MB  pages\ 2.1MB（根级，与 single-source\pages 重复）
├─ docs\ .trae\ .workbuddy\                        过程文档 / 配置
├─ node_modules\               69.4MB              依赖
└─ 根目录 9 个散落 .md（案例报告/配色方案/配色评审/渲染塔结构/自纠自查/V5初始稿/d8评估…）
```

### 0.2 五条战线（改一条必须跑对应回归，防止 UI↔内核互相丢）

| # | 战线 | 文件范围 | 回归命令 | 丢过的教训 |
|---|---|---|---|---|
| L1 | **UI** | `single-source/*.html` + `*.css` + 前端 js | `node tools/check-inline-js.cjs single-source/design.html`（index/generator/reader 各跑一次）+ `node tools/check-drawing.cjs` + `node tools/check-ui-wiring.cjs` + 浏览器实测 | 升内核时把 UI 渲染/画布丢了 |
| L2 | **本地内核** | `server/kernel/*` + `server/design/*` + `server/param/*` | `node tools/check-kernel.js` + `node tools/check-from-fields.cjs` + `node tools/_solve_core_smoke.mjs` | 升 UI 时把内核链路放掉 |
| L3 | **云端内核** | `supabase/functions/tower-solve/core.mjs` | `node tools/_solve_cloud_e2e.mjs`（本地/云端逐位比对） | 云端 pick-section 静默缺失 |
| L4 | **双端契约** | `shared/*.js` ↔ `supabase/functions/{tower-extract,tower-commit}/*.js` | `node tools/sync-cloud-fallback.cjs` + `node tools/check-cloud-fallback.cjs` | 双端 prompt 漂移 |
| L5 | **数据/参考** | `server/data/**`（reference / cases / archive 冻结件） | `node tools/check-reference.js` | 阈值口径漂移（arm_overhang 200 vs 225） |

**铁律：任何改动必须声明动的是哪条战线 + 跑了哪条回归。只改 UI 不跑 L2/L3 = 违规；只改内核不跑 L1 = 违规。**

### 0.3 一键部署清单

**A. Supabase Edge Functions（10 个，部署单元 = `supabase/functions/<name>/` 整目录）**

```text
tower-solve        ← 核心内核（core.mjs + index.ts）
tower-extract      ← LLM 抽取（index.ts + extract-vision-prompt.js，须与 shared 逐字一致）
tower-commit       ← 提交/导出（index.ts + apply-patch.js + gltf-export.js，须与 shared 逐字一致）
tower-intake  tower-read  tower-read-images  tower-induce  tower-match  tower-verify  llm-gateway
```
部署前必跑：`node tools/sync-cloud-fallback.cjs`（shared 副本一致）→ 部署 → `node tools/_solve_cloud_e2e.mjs`（health 200 + 数值一致）。

**B. 前端静态发布（1 个单元）**

```text
single-source\ 整目录 → 静态托管（含 pages\ pdf.min.js pdf.worker.min.js vv-report\）
```
发布前必跑：`node tools/check-inline-js.cjs single-source/<page>.html`（4 页）+ 8899 本地实测。

**C. 本地服务（开发/自验）**

```powershell
$env:PORT=8899; $env:PUBLIC_DIR=single-source; $env:NO_BROWSER=1; $env:TOWER_DEFAULT_VK='vk-d9521cdddfec4b53b77160e4'; node server/index.js
```

### 0.4 边界与禁改

- 归档区（0.1 下半）**不删、不移动、不作为依据**；如需清理必须先问用户（红线：删除 >50 文件或单文件 >50MB 无条件确认）。
- `shared/*.js` 是双端唯一真源，**禁止直接改 supabase 副本**，只改 shared 再跑 sync。
- 根目录散落 .md 属于过程文档，**新文档一律进 `.trae/documents/`**，不再往根目录堆。
- 部署只认 0.3 的两个单元，散落文件一律不部署。

---

## 1. 产品定位（不可动摇）

**网页版 ≠ 一堆 skill 的壳。**

内核能力本可以做成离散 skill，但一般人驾驭不了「多个 skill 在 agent 间来回转手」。
网页版的核心价值是：

1. **云端托管**：别人打开 URL 就能用，不需要部署、不需要自己接 agent。
2. **一键使用**：任务获取 → 信息解读 → 信息处理 → 信息展示，一条龙在一个页面体系里完成。
3. **降低驾驭门槛**：结构化表单 + 向导 + 结果展示，替代「自然语言指挥模型」。

**因此：**
- 每个页面必须承载完整业务闭环，不许把 skill 列表当界面。
- 用户看到的是**业务**（上传计算书 → 得结论），不是**实现**（12 页 PNG、/api/xxx、sha256）。
- 不做过度前瞻的交互（NLP 对话改参、TTS 语音）——已明确放弃。

---

## 2. 两条业务线必须分离（当前最大缺口）

| 业务线 | 用户动作 | 数据来源 | 界面 |
|---|---|---|---|
| **演示体系**（内置竞赛案例） | 只点「下一步」，**不填任何数据** | 全部预置（解读结果/几何/求解/六判据/计算书/V&V） | 章节式推进，只读 |
| **真实使用**（自己的工作台） | 上传计算书/CAD → 按需确认填写 | 用户文件 + 向导采集 | 向导式，可编辑 |

- 现状问题：两个入口都跳 `design.html`，流程相同（index.html L1157-1161）。
- **禁止**：演示线让用户填材料/几何参数。演示线不需要这些。

---

## 3. 页面清单与职责

| 页面 | 职责 | 状态 |
|---|---|---|
| `single-source/index.html` | 入口：演示 / 真实使用二选一 + 要求解读 | 现存，需重构（审美 + 分离） |
| `single-source/design.html` | 三维设计台（导入/建模/求解/六判据/导出） | 现存，需重构（向导化） |
| `single-source/generator.html` | 生成器解剖（拓扑算法可视化） | 现存 |
| `single-source/reader.html` | 赛题原件逐页 | 现存，需要动态页数 |
| `single-source/vv-report/vv-report.html` | V&V 验证报告 | 现存 |

---

## 4. 服务与验证（固定不变）

```powershell
# 本地服务（8899）
$env:PORT=8899; $env:PUBLIC_DIR=single-source; $env:NO_BROWSER=1; $env:TOWER_DEFAULT_VK='vk-d9521cdddfec4b53b77160e4'; node server/index.js

# 健康检查
curl -s http://127.0.0.1:8899/api/health

# 真件 E2E
node tools/acceptance-extract-real.cjs

# design.html 内联脚本语法校验
node -e "const fs=require('fs');const h=fs.readFileSync('single-source/design.html','utf8');const re=/<script>([\s\S]*?)<\/script>/g;let m,i=0,b=0;while((m=re.exec(h))){i++;try{new Function(m[1])}catch(e){b++;console.log('#'+i+' '+e.message)}}console.log(i+' blocks '+b+' err')"
```

- 云端：Supabase 项目 `rivhytrowwwdmdylghvn`，`tower-extract`（MAX_IMAGES=4 上游硬限）、`llm-gateway`（需 VK）。
- 双端同源：`shared/extract-vision-prompt.js` ↔ `supabase/functions/tower-extract/`（sync-cloud-fallback.cjs 保逐字一致）。

---

## 5. 禁改 / 红线

- ❌ 删除文件 >50 个 或 单文件 >50MB：**无条件先问用户**。
- ❌ 静默降级：任何能力缺失（如云端无 pick-section）必须前端明示。
- ❌ 写死数值：页数、模板计数、图表数据、sha256 → 一律动态。
- ❌ 自造约束：不把解释性内部实现塞进标题/正文。
- ✅ 不删已有代码，只改/加。

---

## 6. 设计口径（用户已定稿）

- 背景：弃米黄 `#e9e3d2`，改现代浅色专业风（工作台 `#f7f8fa` 级）。
- 字号：base ≥16px。
- 入口：二选一做**全屏大卡**，不居中挤小框。
- 流程：**向导式，一屏一步**；每组 2–3 项；左条件 / 右约束分栏。
- 画布：完成配置后**全屏悬浮三维视图**。
- 解读：固定范式（35 字段 / 6 判据 / 包络），逐项铺满展示。

---

## 7. 文档索引

| 文件 | 作用 |
|---|---|
| `.trae/documents/用户诉求与痛点记录_20261205.md` | 用户原话 + 归类（原话级） |
| `.trae/documents/界面重构设计稿_v2_向导式与演示分离.md` | 重构目标态 + ⚑ 争议 |
| `.trae/documents/界面结构图_设计稿_v1.md` | 第一轮界面审计（技术漏洞 18 项 ⚑） |
| `.trae/documents/文字结构图_落实台账与交接_20261205.md` | 现状台账（行号证据） |
| `.trae/documents/v8-v9-roadmap.md` | V8/V9 路线（T1-T6b） |
| `.trae/documents/版本资产对照与现状核对_20261205.md` | **版本资产对照 + 能力差距 + P0 口径雷（当前核对基准）** |
| `.trae/documents/审美参照物清单_20261206.md` | **审美参照物：MIDAS / PLS-TOWER / RFEM / Tekla / SkyCiv + 可抄/不抄清单**（本地图在 `审美参照/`） |
| `.trae/documents/审美执行规范_颜色与按钮_20261206.md` | **颜色 token + 按钮 4 变体 + 一屏一主按钮 + 验收口径**；预览 `审美规范预览.html` |
| `.trae/documents/web-v05_vs_single-source_功能差盘点_20261206.md` | **web-v05（壳）与 single-source（业务）功能差 + 迁移路线 + parity 风险** |
| `.trae/documents/1.0架构_文字结构清单_v2.md` | 页面大结构与版本谱系（已补现状补记） |
| `server/data/reference/constraint-schema.json` | 约束元定义（47 字段 / 6 判据 / 卡片） |
| `server/data/reference/criteria_provenance_map.json` | 判据出处映射（国标条文 / 赛题） |
| `server/data/reference/field-assembly-matrix.json` | 47 字段 × 4 赛题装配矩阵 |
| `server/data/instances/` | 业务实例（带编号的上传记录） |

---

## 8. 决策日志

| 日期 | 决策 | 原因 |
|---|---|---|
| 2026-12-05 | **横担悬挑口径以 towerGen 真实几何为准：`arm = (横担总长 − 顶宽)/2 = 225`；原「200（扣横担高处半宽）」说法与代码不符** | 真件 E2E 数据：arm=225 → 挂点 500（正确）；arm=200 → 挂点 450（错误）。`derive-design.js` / `values.json` / `geometry_rules.json` 已统一到 225，check-reference 与真件 E2E 全过 |
| 2026-12-05 | **约束元定义与业务实例分离：`constraint-schema.json`（META，47 字段 / 6 判据 / 卡片定义）+ `instance-store.js` 动态编号实例** | 用户：前置约束固定、生成物必须动态编号且文件名不写死；35 是河海单份样本，4 份赛题并集 47；schema 不得含具体值（V-1） |
| 2026-12-05 | **读取层收敛：`document-reader.js` 统一 文字层→OCR→VLM；`/api/intake/extract`、`/api/intake/ocr` 改薄壳；`/api/intake/read-document` 为统一入口** | 用户：读取/抽取被重复实现 8 处；收敛为 L-A 读取 / L-B 分类 / L-C 抽取 / L-D 复算，每层每环境只留一个实现 |
| 2026-12-05 | **计算书导出改 Word（.docx），带图件证据** | 用户：「计算书不是 HTML 格式」「上面没有图片展示是不正确的」。对齐参考交付包 `calc_book.docx`。`web-v05/src/services/report-docx.ts`：docx 库前端生成（Document/numTable/ImageRun），八段正文同 HTML 版 + 「三·图 图件证据」节（演示=原件正投影侧视图 base64 嵌入；工作台=图纸测量预览图）。坑：`Packer.toBuffer` 是 Node-only，浏览器必须 `Packer.toBlob`；`ImageRun` 必带 `type`（png/jpg 按 dataUrl 推）；borders 键是 `insideHorizontal` 不是 `betweenHorizontal`。验收 `verify-docx-capture.mjs`：blob magic `PK` + 正确 MIME，演示 docx 109KB（含图）/ 工作台 13KB，0 console error |
| 2026-12-05 | **画布鼠标捕捉 + 两点连杆（CAD 范式）：命中球 / 悬停捕捉环（3D）+ 悬停捕捉方框（2D），Shift+点第二节点建杆** | 用户：「三维 2.5D 节点改动为什么不能用鼠标」「捕捉终点全靠肉眼识别」「命令没细分增删减，鼠标要参与点选」。Canvas3D：可见球 4.4mm 太小打不中 → 独立不可见命中球 14mm；pointermove 射线 hover → 黄色捕捉环 billboard 跟随 + cursor pointer；Shift+已选节点+点另一节点 → `onConnect` 建杆。Canvas2D：hover 命中 14px → CAD 端点捕捉黄方框；Shift+点第二节点建杆（Shift+空白仍平移）。Workbench `connectNodes`：重杆忽略，`add_bar`（group=user + 当前截面）走既有 700ms 防抖 generic 自动实算。HUD 提示同步更新 |
| 2026-12-05 | **pdfjs-dist v6 裸用 ES2025 `Map/WeakMap.getOrInsertComputed`（库内无 polyfill），老浏览器上传 PDF 炸 `__privateGet(...).getOrInsertComputed is not a function`** | 新增 `web-v05/src/polyfills.ts`（main.tsx 首位 import）：Map/WeakMap 各 6 行兜底（键不存在才调 callback，按 spec）。验收 `scripts/verify-polyfill.mjs`：`evaluateOnNewDocument` 删掉原生 API 模拟老浏览器 → 上传真件 PDF 解析成功（outcome=parsed，0 API 报错）。真件路径注意是 `single-source\original.pdf`（根级），不是 `pages\` |
| 2026-12-05 | **内核双通道：本地 Node 内核（8899 /api/*）优先，云端 Supabase tower-solve 兜底；状态显式，不静默降级** | `kernel.ts`：`detectKernel()` 探测 `/api/health`（dev 走 Vite proxy）；`viaBoth()` 本地无 `error` 字段即成功（本地 /api/solve 成功响应无 ok 字段，判定以 error 为准）；响应体 `via` 标注实算通道，右栏「求解结论」卡显式展示。顶栏状态灯三态：本地已连（含延迟）/ 云端兜底（本地未检测）/ 求解中 |
| 2026-12-05 | **工作台 UI 回归到不低于历史版本：阶段条从「状态导航 tabs」改为「向导引导」（上一步/下一步 + 步骤门控 + 动态小字），左栏恢复「阶段 N · 输入 → 输出」实时详情卡 + 进度条，导出按钮从顶栏移到右栏结果区，撤销/重做进画布工具条** | 用户实测批评：状态条点击无意义且不可折叠；小字「未上传/文本层+图像」是死占位；顶栏塞导出按钮不合理；左栏简陋低于历史版。`stageIO` 全动态（文件名/解析字数/证据采用数/节点杆件实时值/位移应力）；步骤门控：未解锁点不动并 tooltip 说明缺什么。验收 `scripts/verify-workbench.mjs` 全绿（含老浏览器模拟 + PDF 上传解析层） |
| 2026-12-05 | **计算书补厚：从「参数+结论」升级为八段正文（〇任务要求/一设计参数/二荷载组合/三抽取证据/四结构模型/五求解结果/六判据逐条验算/七材料用量/边界）** | 用户批评演示计算书太薄。`web-v05/src/services/report.ts` 八段：节点位移表（全节点）+ 杆件分组汇总（根数/最大N/σ/杆长）+ 内力 Top10（按\|σ\|排序）+ 逐判据机制说明/计算值/限值/比值/kv 表 + 材料用量核对表。演示线传三级荷载组合（L1 4kg/L2 6kg 控制/L3 12kg）+ 任务要求文案；真实使用线传本次实算工况（手改结构时标注 generic 通道）。验收 `verify-demo.mjs` 拦截下载 Blob 断言八段全在 + 全页截图 `.tmp/verify/demo-report.png`（12KB 真数据：18 节点位移 / 6 组汇总 / C-3 比值 39.354 / 破坏顺序 C-3→C-2） |
| 2026-12-05 | **通用化改造：包络（Envelope）→ 格构编译器，删掉写死的赛题常量** | `model/envelope.ts`：塔高/底半宽/顶半宽/横担标高/横担高/横担半长/层数，每字段带来源（doc/drawing/user/assumption），缺项如实 warning；`model/buildLattice.ts` 只吃包络，不再出现 600/400/250。层数由用户/文档决定：4 层=18 节点 56 杆，改成 12 层=64 节点 238 杆，generic 通道实算通过（`verify-generic.mjs`） |
| 2026-12-05 | **「下一步」引导条**：按状态只给一个动作（上传 → 确认解读 → 测量图纸 → 导出） | 用户不需要理解内部状态，界面直接告诉他下一步做什么；上传前不显示伪“已读”文件名（阶段条改为真实文件名/未上传） |
| 2026-12-05 | **演示体系落地（5 章零输入）+ 全屏三维 + 计算书模板抽公共层** | Demo 页：01 赛题（8 项数据 + 原件第 6 页侧视图）/ 02 解读（6 项原文证据）/ 03 三维塔（2D/3D + 全屏，单一 canvas 1440×900）/ 04 六判据 / 05 计算书导出；计算书 HTML 抽到 `services/report.ts` |
| 2026-12-05 | **演示体系落地（5 章零输入）+ 全屏三维 + 计算书模板抽公共层** | Demo 页：01 赛题（8 项数据 + 原件第 6 页侧视图）/ 02 解读（6 项原文证据）/ 03 三维塔（2D/3D + 全屏，单一 canvas 1440×900）/ 04 六判据 / 05 计算书导出；数据全部由云端内核现算，不填任何参数。计算书 HTML 抽到 `services/report.ts`，工作台与演示共用，消除两套模板。无头验收 `verify-demo.mjs` 全绿（5 章 + 全屏 canvases=1 + 6 判据 + 导出按钮，0 console error） |
| 2026-12-05 | **P3 结果展示：六判据全表 + 应力/位移云图着色 + 单杆内力检视 + 计算书导出** | 判据表逐条渲染 C-1..C-6（比值 / 通过 / 未过 / 不可判定）；画布支持分组/应力/位移三档着色（蓝→黄→红 + 图例）；选中杆件显示轴力 N 与应力 σ，选中节点显示位移 |
| 2026-12-05 | **P3 结果展示：六判据全表 + 应力/位移云图着色 + 单杆内力检视 + 计算书导出** | 判据表逐条渲染 C-1..C-6（比值 / 通过 / 未过 / 不可判定，不做二值掩饰）；画布支持分组/应力/位移三种着色（蓝→黄→红 + 图例）；选中杆件显示轴力 N（压/拉）与应力 σ，选中节点显示位移；「导出计算书」生成自包含 HTML（设计参数 / 抽取证据 / 结构 / 求解 / 判据 / 边界）。无头验收 `verify-p3.mjs`：6 判据全在、应力红 508 px、位移蓝 1349 px、报告 2629B 含标题/判据/证据/边界，0 console error |
| 2026-12-05 | **Vite watcher 排除 `.tmp/`** | 验收产物（截图、`.crdownload`）落在项目内会让 Windows watcher 触发 EBUSY 并崩溃整个 dev server；下载目录改到系统临时目录 |
| 2026-12-05 | **P2 图纸像素测量落地：黄色连通域认「正投影侧视图」→ 分轴锚定 → 与标注核对 → 采用** | 赛题 PDF 第 5 页是三维透视、第 6 页才是正投影侧视。判据：单个黄色连通域、高宽比≥2、底/顶宽比≥1.8（透视压缩后≈1）。真件实测：塔高 600 / 底宽 200 / 顶宽 52 / 横担总长 505 / 横担离地 396 mm，误差 ≤1.2%。**发现：赛题图非等比例绘制**（横向 1.942 px/mm、纵向 2.166 px/mm，差 10.4%），故分轴锚定 |
| 2026-12-05 | **P2 图纸像素测量落地：黄色连通域认「正投影侧视图」→ 分轴锚定 → 与标注核对 → 采用** | 赛题 PDF 第 5 页是三维透视、第 6 页才是正投影侧视。判据：单个黄色连通域、高宽比≥2、底/顶宽比≥1.8（透视压缩后≈1）。真件实测：塔高 600 / 底宽 200 / 顶宽 52 / 横担总长 505 / 横担离地 396 mm，误差 ≤1.2%。**发现：赛题图非等比例绘制**（横向 1.942 px/mm、纵向 2.166 px/mm，差 10.4%），故分轴锚定（横向用底宽、纵向用塔高），面板显式标注该事实 |
| 2026-12-05 | **实测值与标注值 5% 内时按标注采用（非静默）** | 内核按赛题包络硬校验（挂点 500 / 收分 0.125），直接采用像素实测 0.1233 会被 400 拒绝。改为「核对后按标注取值」，并在提示里写明实测值、标注值、偏差百分比与原因 |
| 2026-12-05 | **P0 数据流打通：上传 docx/pdf/图片 → 前端解析 → 云端 tower-extract → 对照表 → 采用并求解 → 画布** | `src/services/extract.ts`（JSZip 取正文+内嵌图；pdf.js 文字层 + 2x 栅格，按文字量升序挑 4 页送模型）× `ExtractReview.tsx`（原文证据/采用值/状态四列）。真件 `original.docx` 无头 E2E：10 项采用，内核实收 payload 与抽取值逐项一致，0 console error |
| 2026-12-05 | **P0 数据流打通：上传 docx/pdf/图片 → 前端解析 → 云端 tower-extract → 对照表 → 采用并求解 → 画布** | `src/services/extract.ts`（JSZip 取正文+内嵌图；pdf.js 文字层 + 2x 栅格，按文字量升序挑 4 页送模型）× `ExtractReview.tsx`（原文证据/采用值/状态四列）。真件 `original.docx` 无头 E2E：10 项采用（收分比 0.125 / 悬挑 200 / 截面 2x2 / 螺钉 8 / 材料 6-0.8-60-30 / 二级 6kg 左4右2），内核实收 payload 与抽取值逐项一致，0 console error |
| 2026-12-05 | **P1 手改即真算：画布编辑走结构通道（preset=generic + nodes/bars）POST /solve** | 云端 tower-solve 原生支持 generic 结构，无需改后端。拖节点后 700ms 防抖自动实算，位移 1.41474→1.41468 mm，「未提交求解」标记消失；撤销可回滚 |
| 2026-12-05 | **语义陷阱修正：schema `arm_height_mm` 是「横担离地高度」，内核 `arm_height_mm` 是「横担构造高度」** | 抽取得 400（离地）若直接当构造高会算错。改为：悬挑 = schema.arm_overhang(半总长250) − 该高度塔身半宽(50) = 200；构造高原文未给，保留基准 85mm 并在对照表标「未读出·建模假定」 |
| 2026-12-05 | **云端 tower-extract 返回体是 `{data:{...}}` 嵌套，前端必须摊平** | 首轮实测 10 项全 missing 的根因；`runExtract` 已摊平 `data` 并保留 deterministic_fixups/meta |
| 2026-12-05 | **V0.5 画布 1:1 还原：自研 2D 工程投影 canvas + 3D 实体杆编辑层，共用 model/selection** | 旧版 design.html#cv（2D）+ #cv3d（Babylon 编辑层）的能力对齐：2D/3D 切换、轴测/正视/侧视/俯视、节点命中与拖拽（10mm 吸附）、杆件选中改截面、N 加点 / Del 删 / S 换截面 / F 柱脚、撤销重做、统计与重置/清空。独立无头浏览器验收（`node scripts/verify-canvas.mjs`）全绿 |
| 2026-12-05 | **V0.5 画布 1:1 还原：自研 2D 工程投影 canvas + 3D 实体杆编辑层，共用 model/selection** | 旧版 design.html#cv（2D）+ #cv3d（Babylon 编辑层）的能力对齐：2D/3D 切换、轴测/正视/侧视/俯视、节点命中与拖拽（10mm 吸附）、杆件选中改截面、N 加点 / Del 删 / S 换截面 / F 柱脚、撤销重做、统计与重置/清空。独立无头浏览器验收（`node scripts/verify-canvas.mjs`）全绿：2D 像素 6549 非背景点、点选 n3_2、拖动 -25,-25,600 → 40,-20,600、撤销复原、3D WebGL 活动、0 console error |
| 2026-12-05 | **阶段输入/输出进界面（不是文档）**：顶部 5 阶段条 + 右栏「阶段 N · 输入 → 输出」实时值 | 用户明确要求每个阶段的输入输出必须体现在产出里；阶段 3/4/5 显示运行时真实值（节点/杆件/柱脚/挂点、配重/截面、位移/应力/C-3） |
| 2026-12-05 | **手改几何如实标注「已手改 · 未提交求解」** | 云端 tower-solve 接受的是 design_variables（按参数重建塔），不接受任意节点 patch；手改暂不进入内核，界面显式标注 + 提供「放弃手改 · 按参数重新生成」，不静默假装已求解 |
| 2026-12-05 | **V0.5 前端换栈：Vite + React 18 + TS + Tailwind，新建 `web-v05/`（旧版 `single-source/` 保留不动）** | Node+单文件 HTML 已到 1.5 万行 / 4 文件，UI 与逻辑耦合导致"升 UI 丢内核、升内核丢 UI"；脚手架入口页已浏览器实测 PASS（零 console 报错），生产构建 gzip JS 49.55KB + CSS 3.28KB。后端 `/api/*` 与 tower-solve 内核零改动，dev 用 Vite proxy 代理到 8899 |
| 2026-12-05 | **`npm run build` 改用 `scripts/build.mjs` 包装**（TMP/TEMP 指向 `web-v05/.tmp`） | Windows 下 esbuild 删除 `%TEMP%` 临时可执行文件报 `Access is denied`（已知竞态），重定向 TMP 到工作区后构建稳定通过；Linux/CI 无副作用 |
| 2026-12-05 | **V0.5 前端换栈：Vite + React 18 + TS + Tailwind，新建 `web-v05/`（旧版 `single-source/` 保留不动）** | Node+单文件 HTML 已到 1.5 万行 / 4 文件，UI 与逻辑耦合导致"升 UI 丢内核、升内核丢 UI"；脚手架入口页已浏览器实测 PASS（零 console 报错），生产构建 gzip JS 49.55KB + CSS 3.28KB。后端 `/api/*` 与 tower-solve 内核零改动，dev 用 Vite proxy 代理到 8899 |
| 2026-12-05 | **核心内核跑通（本地+云端+数值逐位一致）** | `supabase/functions/tower-solve/core.mjs`（209.8KB, multifile-v2）与交付包 data-driven-v2 版均验证通过：赛题参数下 hang=500 / disp=1.21271mm / σ=6.9758MPa / C-3 ratio=26.2354，云端 `tower-solve/health` 200 且 solve/simulate/solve-all 数值与本地完全相同。回归脚本 `tools/_solve_core_smoke.mjs`（`--v1` 走项目契约）+ `tools/_solve_cloud_e2e.mjs` |
| 2026-12-05 | 参数口径：项目版 `arm_overhang_mm` = 从横担高处塔身表面到挂点的悬挑 = 250−50 = **200**（非 225）；交付包版用 `arm_total_mm=500` 无歧义 | 传 225 会得 hang=550，envelope_hang_ok=false |
| 2026-12-05 | 两份内核分工：项目版（内置赛题包络 + parseCad/intakeExtract）用于演示/完整工作台；交付包版（零硬编码）用于换赛题/通用 | 用户批评"演示与完整体系没分割" |
| 2026-12-05 | 放弃 NLP/TTS 交互，保持结构化表单 | 用户：太夸张、浮夸、过于前瞻 |
| 2026-12-05 | 演示线与真实线必须分离 | 用户：演示方案不该让用户填数据 |
| 2026-12-05 | 网页版定位为一体化闭环，非 skill 壳 | 用户：一般人驾驭不了离散 skill |
| 2026-12-05 | 建立本文件 + 诉求记录 | 用户：流程没有预案和记忆 |
| 2026-12-05 | **卡片装配层落地：`server/cards/build-cards.js` 按 `show_when` 出卡，推荐值标 DECLARED/STANDARD/DERIVED/ASSUMPTION 档位（对应 V-2/V-3/V-5/V-6/V-7）** | facts 型字段按装配矩阵逐赛题出卡（河海 35 / 中南 16 / 全国 4 / 吉林 5），design 8 项始终出卡；同名字段 `arm_height_mm`（facts 横担高度 / design 构造高）用 `card_id = facts:id / design:id` 区分；`/api/cards/build` 支持 instance_id 或 facts 直传、可带 values 与 contest；回归 `node tools/check-cards.cjs` 57/57 通过 |
| 2026-12-05 | **一键闭环落地：`server/cards/to-model.js` 卡片 → 设计参数 → towerGen 三维结构 → 内核实算；`POST /api/cards/oneclick` 一次返回结构 + 六判据** | 河海实例（叠案例取值）零缺失：悬挑 225(DERIVED) / 层数 3 / 截面 2x2 / 螺钉 8 / 挂点 2+2 → towerGen 20 节点 71 杆、几何 checks 7/7、挂点跨度 500；实算 C-2 pass / C-3 fail（2x2 已知）/ C-1、C-6 不可判定。中南实例无取值文件时按 reference 兜底，缺项逐条进 `missing/warnings`（REFERENCE_DEFAULT），不报错不冒充。`solve:false` 只生成不实算。回归 `node tools/check-oneclick.cjs` 33/33 通过 |
| 2026-12-05 | **版本资产二次核对：内核/约束/卡片/一键已超越历史版本；docx、图件证据、图纸测量、CAD 捕捉仍只在 `web-v05`；核对文档落 `.trae/documents/版本资产对照与现状核对_20261205.md`** | 哈希实证：当前 = `release/v5` + facts 双写 + cards/oneclick（`engine.js`/`core.mjs`/`workbench.js`/`supabase-adapter.js` 与快照相同，`design.html`/`server/index.js`/`shared/extract-vision-prompt.js` 已更新）。**新发现 P0 口径雷**：横担悬挑有三套语义——towerGen 225（从顶面边缘）、engine preset 200（从横担高处塔身表面）、抽取提示词 250（总长/2）；preset 传 225 实测 `hang=550 / envelope_hang_ok=false`。mapper L49-56 的 structure 桶在 L82 被丢弃，preset 恒用 FIXED_ENVELOPE 600/400，上传 620mm 会按 600 建模。下一步 P0 统一走 `planTower`，再回迁 docx |
| 2026-12-05 | **P0 修复完成：几何口径收敛到 `server/design/from-fields.js`（towerGen 唯一真源）；mapper / agent 改走 generic；旧模板 preset 显式换算 225→200；抽取提示词同步改为顶面边缘口径并确定性重算** | 悬挑优先级：`(hang_distance−top)/2` > `(arm_total−top)/2` > 仅 arm_overhang（告警未核实）> 参考值。提示词新增 `arm_total_mm`/`hang_distance_mm`，`arm_overhang_mm` 明确 = (总长−顶宽)/2，`deterministicFixups` 把 250（旧总长/2）重算为 225；shared 已同步云端（2830 chars）。河海 → 225 / 20 节点 71 杆 / 挂点 500；620mm 案例 → 620 塔高 / 24 节点 88 杆。`mapper.js` 不再输出 preset，塔高/底宽/顶宽全部进模型；`agent/constraint.js` 求解与几何共用同一份 plan；`index.js` template 通道实测 `hang=500 / envelope_hang_ok=true`；`design.html` 新增 `loadMappedStructure()` 直接加载精确结构。回归 `check-from-fields` 39/39 + 4 页内联脚本 0 失败 |
| 2026-12-06 | **P1 docx 回迁完成：零依赖 OOXML 生成器 `server/report/docx.js` + PNG 投影 `server/report/png.js`；GET/POST 两个入口；设计台加「计算书 Word」** | 八段：〇任务要求 / 一设计参数 / 二荷载组合 / 三抽取证据 / 三·图图件证据 / 四结构模型 / 五求解结果 / 六判据逐条验算 / 七材料用量核对 / 八边界。图件：内核模型自动侧视投影 + 赛题原件第 6 页。入口 `GET /api/kernel/calc-book.docx?case=&mesh=`、`POST /api/report/docx`（可带 requirement/evidence/images dataUrl）。Word COM 实测 GET：653 段 / 9 表 / 2 图 / 9 页；POST：555 段 / 8 表 / 1 图 / 5 页。回归 `check-docx` 38/38 + 4 页内联脚本 0 失败 |
| 2026-12-06 | **P2 图纸测量回迁完成：`single-source/drawing.js`（无构建、零依赖）移植 web-v05 的黄色连通域 + 分轴锚定；设计台图件卡片加「图纸测量」** | 只认单个高瘦、收分≥1.8 的黄色连通域（透视图排除）；锚定用当前塔高/底宽；采用后回填 cH/cBase/cTop/cArm/cLayers 并重画。悬挑统一顶面边缘口径，建议值 cArm=2×悬挑；与标注 5% 内采用标注并写偏差。真实赛题第 6 页实测：600 / 200 / top 52 / armSpan 492 / armZ 399，横纵比例差 10.7%，建议 225 / cArm 450。回归 `check-drawing` 26/26（含真实图） |
| 2026-12-06 | **P3 CAD 鼠标捕捉完成：`tower-editor.js` 增加命中球（14mm 量级）+ 悬停线框捕捉环 + Shift 两点连杆；拖拽仍用可见节点** | 命中球 `visibility=0` 仍参与拾取，解决小节点点不中；悬停环用线框球避免 billboard 朝向问题；Shift+点已选节点→点第二节点直接发 `add_bar`（`via:'shift_connect'`，支持草图点 `create_nodes`）。HUD 更新。静态回归 `check-ui-wiring` 13/13；浏览器桥接本次不可用，未做真人点击测试（已如实记录） |
| 2026-12-06 | **P4 卡片接界面完成：图件卡片加「智能预填」「一键生成」** | 事实来源：`window.__LAST_MAPPED__.sources` + 左栏当前值；预填调 `/api/cards/build` 回填几何/材料；一键生成调 `/api/cards/oneclick`，回填设计值、`loadExternal` 精确模型、把六判据写入 `liveGrid/liveSummary` 并解锁右栏。实测 mapper 来源 facts：预填 17 卡（9 facts + 8 design）零缺失；一键 20 节点/71 杆，C-2 pass / C-3 fail / C-1、C-6 不可判定。`check-ui-wiring` 13/13 |
| 2026-12-06 | **1.0 工作副本建立：新建 `v1.0/`，复制 `single-source` + `server` + `shared` + `supabase` + `tools` + `node_modules` + `web-v05` 源码 + 文档；根目录冻结** | 按用户要求“不要直接在原目录改，先备份再新建副本”：1.0 所有改动只落 `v1.0/`；根目录仅作只读对照。`v1.0/package.json` → `tower-ai-1.0@1.0.0`；`web-v05/` 仅源码（0.5MB）暂存，合并后再改名 `web/`。8900 实测 health 200 / index 200；`check-kernel` 61/61、`check-cards` 57/57、`check-from-fields` 39/39 |
| 2026-12-06 | **Phase 0 完成：v1.0 React 壳 + 5 条路由 + 内部 UI 原语；`check-phase0` 24/24** | `v1.0/web-v05/src/Root.tsx` 按 path 分流；`phase0/Shell.tsx` 提供 `/design` `/generator` `/reader` `/vv-report` 四页骨架与顶部 5 条导航；`phase0/ui.tsx` 固定 Button/Panel/Badge/Stat/DataTable 四类按钮与 token；`phase0/shell.css` 只作用 `.v1-app`，不覆盖既有 Demo/Workbench。`npm run build` 通过；`npm run preview -- --port 4173`；`node tools/check-phase0.cjs` 24/24，0 console/page error，截图 `.tmp/verify/phase0-design-1440.png` |
| 2026-12-06 | **Phase 1 第一条纵向切片完成：`/reader` 真实阅读页（动态页数 + 缩放 + 翻页 + 原件下载）** | `src/phase1/ReaderPage.tsx` 用 `import.meta.glob('../assets/reader/page-*.png')` 动态发现 12 页，不写死页数；页缩略图 / 主图 / 上一页下一页 / 页码跳转 / 50%–200% 缩放 / 键盘 ←→ +− 0；`/original.pdf` `/original.docx` 已复制到 `public/`。`check-phase1-reader` 9/9，0 console/page error，截图 `.tmp/verify/phase1-reader-1440.png` |
| 2026-12-06 | **Phase 1 二三条纵向切片完成：`/generator` 接 `/api/generator/plan`（改参即算 + SVG 投影 + 步骤/校验/材料），`/vv-report` 接 `/api/verify/results`（8 套件 + 检查项表 + 统计）** | `src/phase1/GeneratorPage.tsx`：参数表单 250ms 防抖请求生成计划，默认 3 层 20 节点 / 71 杆，改 4 层 24 节点 / 88 杆；侧视 SVG 与求解同一张网；几何校验 7/7；材料表对照赛题表1。`src/phase1/VVPage.tsx`：8 套件可切换，检查项表 + 4 统计卡；`evidence_level` 为 null 时如实显示「—」不冒充已验证。`Shell.tsx` 删占位、接线两个真实页，顶栏徽标收为「1.0」；`shell.css` 增 `.v1-gen*`/`.v1-vv*`。`check-phase0` 27/27、`check-phase1-generator-vv` 18/18、`check-phase1-reader` 9/9，0 console/page error，截图 `.tmp/verify/phase1-generator-1440.png` / `phase1-vv-1440.png` |
| 2026-12-06 | **Phase 2 完成：入口二选一 + 演示 / 真实使用两条业务线路由化分离** | `src/App.tsx` 重写为 1.0 入口：复用 `phase0/Shell` 的 `Top` 顶栏 + `.v1-entry*` 样式，全屏两张业务线大卡，`<a href="/demo">` / `<a href="/workbench">`；base 字号 16px、卡片接近满屏。`src/Root.tsx` 增 `/demo`→`Demo`、`/workbench`→`Workbench`（返回回 `/`），其余四页仍走 `Phase0Shell`。演示页调 `/api/design/simulate`+`/api/solve` 实测 18 节点/56 杆、位移 1.41474mm、6 判据；真实使用页上传入口 + 门控，版本徽标改 1.0。修：深色卡标题被 `.v1-app a{color:inherit}` 覆盖 → `.v1-entry-card.v1-entry-demo` 专属白字；内核状态标签去掉写死 8899。`check-phase2-entry` 25/25，四条回归 25+27+9+18 全绿，截图 `.tmp/verify/phase2-entry-1440.png` / `phase2-demo-1440.png` / `phase2-workbench-1440.png` |
| 2026-12-06 | **Phase 3 完成：`/design` 升级为真实设计工作台，并接入卡片「智能预填 / 一键生成」** | `Root.tsx` 将 `/design` 与 `/workbench` 同指 `Workbench`（Phase 3 设计工作台 = Three.js 画布 + 上传抽取 + 图纸测量 + docx）；`Workbench` 根加 `data-page="workbench"`。新增 `factsForCards()` + `prefillCards()`（`POST /api/cards/build`）+ `oneclickCards()`（`POST /api/cards/oneclick`）：后者把返回的精确 nodes/bars 载入画布、同步设计参数/材料/荷载，`setDirty(true)` 触发既有 700ms 防抖 generic 结构通道复算 sim/solve。左栏加「卡片装配（一键）」区，提示显示 `节点/杆 + 判据通过 n/m + 兜底 k 项`。实测一键生成 24 节点/88 杆、判据 3/6、兜底 3 项。`check-phase0` 的 /design 断言改为真实工作台（画布 + 一键生成 + C-1/C-6），`check-phase3-design` 17/17；五条回归 27+9+18+25+17 全绿，截图 `.tmp/verify/phase3-design-1440.png` / `phase3-design-oneclick-1440.png` |
| 2026-12-06 | **Phase 4 完成：发布单元切到 `web-v05/dist`（`start.js --web` + SPA 回退），parity 清单落到差异文档 §8；single-source 只冻结不删** | `start.js` 增 `--web`：默认 8910 / `PUBLIC_DIR=web-v05/dist` / `SPA_FALLBACK=1`；`server/index.js` 的 `serveStatic` 增 SPA 回退（仅无扩展名前端路由回退 index.html，静态缺失仍 404，默认关闭）。`package.json` 增 `start:web` / `build:web`。实测 8910 六个路由全 200 + `/api/health` 200；对实托管包跑 `check-phase2-entry` 25/25 + `check-phase3-design` 17/17；`check-kernel` 61/61。parity：核心闭环 ✅，仍差 5 类增强项（要求解读 / commit 版本化 / Agent / 离线包·DXF·GLTF·SVG·批量·C-3 回放 / vv-report 细节），故 `single-source/`（>50 文件，红线）**不删除**，需用户确认方可退役 |
| 2026-12-07 | **关闭 parity 两项：要求解读（入口折叠区）+ vv-report 细节节；`/api/verify/results` cases 回退补 tol/actual/evidence_level** | 新增 `src/phase1/RequirementPanel.tsx`：入口 `/` 折叠区接 `/api/requirement/builtin`（GET）+ `/api/requirement/read`（POST），渲染领域/目标/硬约束/判据/关系/结论门 + 完整判据展开。`VVPage.tsx` 重构为 执行摘要 / 验证矩阵（新增「实测 / 容许」列，`fmt` 处理极小值科学计数）/ 关键结论（按套件）/ 证据等级 / 专题（LBA·GNIA·不确定性·组合·标定·整塔交叉）/ 未确认清单 / 复现指南 / 判定口径；`server/index.js` 的 `/api/verify/results` 在 `cases` 回退分支补 `tol/actual/evidence_level`（原来丢字段导致「—/—」）。`check-phase2-entry` 加要求解读断言（28/28），`check-phase1-generator-vv` 加细节节断言（23/23）；phase0 27/27、reader 9/9、phase3 17/17、kernel 61/61。parity 剩余 3 类：commit 版本化 / Agent / 离线包·DXF·GLTF·SVG·批量·C-3 回放。截图 `.tmp/verify/phase2-entry-requirement-1440.png` / `vv-full-1440.png` |
| 2026-12-07 | **关闭 parity 剩余三类：版本化提交 / Agent 页 / 导出与批量；新增 `/api/design/commit/glb`；导航扩到 6 条（+Agent）** | 设计台加「版本 · 导出 · 批量」区：提交版本（`POST /api/design/commit`，`patch={ops:[{op:'no_op'}]}` 只落版本 → 版本历史 + GLB 下载）、批量求解（`/api/design/simulate/all` 三工况）、图件 SVG（`/api/figure/svg`）、计算书 CSV、离线证据包（`/api/evidence/package.zip`）、DXF 解析（`/api/parse/cad`，只解析）、C-3 回放（比值/限值/破坏顺序）。新增 `server/index.js` 路由 `GET /api/design/commit/glb?version=N`（`tower_versions/v<N>.glb`，`model/gltf-binary`）。新增 `src/phase1/AgentPage.tsx` + 路由 `/agent`，接 `/api/agent/capabilities` + `/api/agent/paradigm`（能力状态、云端模型管线、6 组范式槽位）；`NAV` 扩为 6 条。踩坑：`applyPatch` 空数组 `[]` 会被拒（`patch.ops 必须是数组`/空 ops 拒），只落版本必须用 `{ops:[{op:'no_op'}]}`。`check-phase4-close` 20/20（含 GLB 200 + Agent 槽位）；六套回归 phase0 33 + reader 9 + gen-vv 23 + phase2 28 + phase3 17 + phase4 20 = 130 全绿，kernel 61/61。残余（非阻塞）：analyze/induce 未接界面、DXF 不自动建模、sweep 未接。截图 `.tmp/verify/phase4-design-tools-1440.png` / `phase4-agent-1440.png` |
| 2026-12-07 | **v1.0 自包含化：`web-v05/node_modules` 由根目录 Junction 替换为真实目录；确立 8910 为 1.0 一键运行端口** | Junction → `[System.IO.Directory]::Delete` 删链接 + robocopy 复制 144 个条目（~237MB），根目录 `web-v05/node_modules` 保持完好；用 1.0 自己依赖 `npm run build` 通过。`v1.0/web-v05/package.json` 描述改 1.0。运行方式：`npm run build:web` + `npm run start:web`（8910，dist + SPA + /api 同源）；实测 `/` `/demo` `/design` `/generator` `/reader` `/vv-report` `/agent` 与 `/api/health` 全 200。README §2 改为「2.1 一键运行 / 2.2 开发模式」 |

---

## 9. 需求落实台账（每次动手前先读，改完立刻回填证据）

> 用户反复强调却反复丢失的根因：需求只存在于对话里，没有落到「文件 + 行号 + 浏览器可见位置」。
> 规则：**任何需求未出现在本表 = 视为未承诺；本表状态非「已落实」= 不许在汇报里说已做。**

| # | 用户需求（原话口径） | 状态 | 证据（文件:行） | 浏览器怎么看 |
|---|---|---|---|---|
| R1 | 弃米黄 `#e9e3d2`，改现代浅色专业风 | ✅ 已落实 2026-12-05 | `single-source/flow.css:10-44`、`single-source/workbench.css:15-22`（token 全量替换，含 `--brandSurface`、agent-bridge/tour 的 var fallback 仍生效） | 8899 `/`、`/design.html` 背景为 `#f5f6f8`，卡片纯白 |
| R2 | 字号 base ≥ 16px | ❌ 未落实 | `index.html:12` body 15px、`index.html:243` body 14px；大量 10–12px 小字 | 目视偏小 |
| R3 | 入口二选一做**全屏大卡**，不居中挤小框 | ✅ 1.0 已落实 2026-12-06（旧 `single-source` 仍为居中卡） | `v1.0/web-v05/src/App.tsx`（`v1-entry-cards` 两列全屏卡，卡片高度 ≥ 50vh）+ `src/phase0/shell.css` `.v1-entry*` | 4173 `/`：演示（深）/ 真实使用（浅）两张满屏大卡 |
| R5 | 演示线与真实使用线必须分离（演示线不许填数据） | ✅ 1.0 已落实 2026-12-06 | `Root.tsx` `/demo`→`Demo`（预置 5 章，零输入）、`/workbench`→`Workbench`（上传 + 向导）；`check-phase2-entry` 25/25 | 4173 `/` 二选一 → 两套完全不同的界面 |
| R4 | 向导式，一屏一步（不是状态导航 tabs） | ✅ 1.0 工作台已落实 2026-12-06（旧 `single-source/design.html` 仍为分组 tab） | `v1.0/web-v05/src/pages/Workbench.tsx`：顶部阶段向导条（上一步/下一步 + 门控） + 左栏「阶段 N · 输入→输出」实时值；未解锁步骤点不动并说明缺什么 | 4173 `/design`：5 阶段向导条，未上传时后续步骤置灰 |
| R5 | 演示线与真实使用线必须分离（演示线不许填数据） | ✅ 1.0 已落实 2026-12-06 | `Root.tsx` `/demo`→`Demo`（预置 5 章，零输入）、`/workbench`→`Workbench`（上传 + 向导）；`check-phase2-entry` 25/25 | 4173 `/` 二选一 → 两套完全不同的界面 |
| R6 | 计算书不是 HTML，要 Word(.docx) 且带图件证据 | ✅ 已落实 2026-12-06 | `server/report/docx.js`（八段 + 图件，零依赖 OOXML）、`server/report/png.js`（模型投影 PNG）；入口 `GET /api/kernel/calc-book.docx` / `POST /api/report/docx`；`design.html:739`「计算书 Word」；`check-docx` 38/38；Word 实测 653 段 / 9 表 / 2 图 / 9 页 | 左栏图件卡片「计算书 Word」 |
| R7 | 三维/二维节点要能用鼠标点选 + 捕捉终点（CAD 感） | ✅ 已落实（3D）2026-12-06 | `single-source/tower-editor.js`：命中球 `baseHit` + 悬停 `hoverRing` + `Shift+点两点连杆`（`via:'shift_connect'`）；`check-ui-wiring` 13/13；2D 端点捕捉仍未做 | 3D 里悬停高亮、Shift 两点建杆 |
| R8 | 界面上不许有死占位小字（如「未上传」「文本层+图像」） | ✅ 指定示例未检出 2026-12-05 | `single-source/` 全目录 grep「未上传\|文本层+图像」= 0 命中 | — |
| R9 | 页数/模板计数/图表数据一律动态，不写死 | ⚠️ 部分核实 | 页数：`reader.html:212`、`reader.html:894` 用 `body.pages.length`；卡片数：`check-cards` 按矩阵动态；图表数据未逐项复核 | — |
| R10 | 云端内核能力缺失必须前端明示，不静默降级 | ❓ 未复核 | 云端 E2E 今日网络超时（`UND_ERR_CONNECT_TIMEOUT`），沿用上次通过 | — |
| R11 | 约束四层：读取 / 分类 / 实例 / 抽取后约束 | ✅ 已落实 2026-12-05 | `server/intake/document-reader.js`、`doc-classifier.js`、`instance-store.js`；`check-document-reader` 9/9、`check-instance-store` 9/9、`check-constraint-schema` 30/30 | — |
| R12 | 卡片按二次约束装配 + 一键推荐预填 + 一键生成三维 + 一键加载 | ✅ 已落实 2026-12-06（1.0 工作台亦已接入） | 后端：`server/cards/build-cards.js`、`to-model.js`；`/api/cards/build`、`/api/cards/oneclick`。`single-source` 界面：`design.html:741-742`。1.0 界面：`Workbench.tsx` 左栏「卡片装配（一键）」→ 预填/一键生成，一键后精确 nodes/bars 载入画布 + generic 复算。回归 `check-cards` 57/57、`check-oneclick` 33/33、`check-phase3-design` 17/17 | 4173 `/design` 左栏「智能预填」「一键生成」 |
| R13 | 图纸像素测量：正投影识别 → 分轴锚定 → 回填几何 | ✅ 已落实 2026-12-06 | `single-source/drawing.js`（无构建，黄色连通域 + 分轴锚定）、`design.html:740`「图纸测量」；`check-drawing` 26/26（含真实赛题第 6 页）；真实图实测 600 / 200 / armZ 399 / 比例差 10.7% | 左栏图件卡片「图纸测量」→ 选 PDF/图片 → 采用实测 |
| R14 | 要求解读 / V&V 细节 / 版本化提交 / Agent / 导出批量（parity 收口） | ✅ 已落实 2026-12-07 | 要求解读：`RequirementPanel.tsx`；V&V：`VVPage.tsx`（实测/容许、关键结论、专题、未确认、复现）；版本：`Workbench.tsx`「提交版本」+ `GET /api/design/commit` + `GET /api/design/commit/glb`；Agent：`AgentPage.tsx` + `/agent`；导出批量：SVG/CSV/离线包/批量三工况/DXF/C-3。回归 phase0 33 + reader 9 + gen-vv 23 + entry 28 + design 17 + phase4 20 = 130，kernel 61/61 | `/design` 左栏「版本·导出·批量」；`/agent` 范式槽位 |

**判定口径**：✅=有文件行号证据且浏览器可见；⚠️=部分成立；❌=证据显示未做；❓=尚未核实（不许当成已做）。

---

## 10. 沟通机制（用户 2026-12-05 明确要求）

1. **基准**：`single-source/` 是唯一发布/迭代基准；`web-v05/` 只作零件库（docx 计算书、polyfill、鼠标捕捉、包络格构、图纸测量），逐件搬回原版，不另起炉灶。
2. **一边说一边改**：先把本地服务跑起来（8899 原版 / 5175 新栈），用户口述 → 我改 → 用户刷新即见，不写长方案。
3. **用户描述模板（三句）**：① 哪一屏（页面+区块）② 哪里不对（现象）③ 要变成什么（可给参照物）。有截图给截图。
4. **每轮汇报格式**：改动文件:行 → 浏览器看哪里 → 属于哪条战线（L1–L5）→ 跑了哪条回归。
5. **文字结构图只用于定大结构**（页面拆分、入口、步骤顺序）；审美与交互一律靠浏览器对照，不靠文字辩论。
