# AGENTS.md — 流程记忆与预案

> 本文件回答一个问题：**为什么网页版要这样设计，以及改任何东西前必须先读什么。**
> 每次会话开始先读本文件；每次做重大改动后追加到「决策日志」。

---

## 0. 核心维护目录与部署边界（先读这一节）

### 0.0 唯一主树（2026-12-10 集中后 · 最高优先）

三条分叉（根目录 / `v1.0/` / `release`+`site-v2`+交付包）已合并为**一棵树**，副本全部移入 `_archive/2026-12-10-集中前副本/`（只读，不部署，不引用）。

```text
d:\AIToolboxConsole\subprojects\输电塔AI辅助设计与仿真建模\
├─ server\          本地 Node 服务 + 内核 + 设计/抽取/报告/校验（唯一实现）
├─ web-v05\         产品前端（Vite+React；src 为准，dist 为构建产物，均已入库/可重建）
├─ single-source\   旧版多页静态前端（功能对照与回退，仍在服务 8899）
├─ shared\          双端唯一真源（3 个文件；cloud 副本由脚本同步，禁手改副本）
├─ supabase\        云端 10 个 Edge Functions（已入库；.temp 除外）
├─ tools\           校验 / 同步 / 回归脚本 + audit-consolidation.cjs
└─ _archive\        归档副本（git 忽略，可删可留，不当依据）
```

两条命令决定"有没有又散开"：

```powershell
node tools/audit-consolidation.cjs   # 唯一主树 / 内核同源 / 双端同源 / 幽灵引用 / 重复度
node tools/build-supabase-core.js    # 让 core.mjs 跟上 engine.js（audit 会报落后）
```

合并后的真源分工（别再各写一份）：

| 能力 | 唯一真源 | 派生/镜像 |
|---|---|---|
| 力学内核 | `server/kernel/engine.js` | `supabase/functions/tower-solve/core.mjs`（生成物）、`server/core/*.js`（schema/工况/稳定曲线） |
| 抽取提示词 | `shared/extract-vision-prompt.js` | `supabase/functions/tower-extract/extract-vision-prompt.js`（整文件同步） |
| 建塔几何 | `server/design/from-fields.js` → `towerGen.js` | 前端画布只做显示与手改 |
| 计算书 | `server/report/docx.js` | `web-v05/src/services/report-docx.ts`（浏览器侧同构） |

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
├─ web-v05\                           ✔ 产品前端（Vite + React + TS + Three.js）
│   ├─ src\Root.tsx                      路由：/ = 入口，/design|/workbench，/demo，/generator|/reader|/vv-report|/agent
│   ├─ src\pages\Workbench.tsx           设计工作台（5 步向导 · 画布 · 判据 · 导出）
│   ├─ src\phase0|phase1\                Shell / 入口大卡 / 各页
│   └─ src\services\                     kernel / extract / drawing / report / report-docx
├─ single-source\                     ✔ 旧版多页静态前端（功能对照与回退，8899 默认托管）
│   ├─ index.html / design.html / generator.html / reader.html
│   ├─ understand.js / flow.js / flow-bridge.js / tower-editor.js / drawing.js / tour.js
│   ├─ flow.css / workbench.css
│   ├─ vv-report\                        V&V 报告页（server/verify/report.js 输出到这里）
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
└─ _archive\2026-12-10-集中前副本\   ← 2026-12-10 起所有副本统一放这里（git 忽略）
   ├─ v1.0\  release\  site-v2\  输电塔_完整交付包_…\   旧版代码副本（唯一价值已合并进主树）
   ├─ review\  back-up\  pages\  docs\  archive\        历史评审 / 备份 / 切图 / 旧归档
   └─ 根目录散落文档\                                   案例报告 / 配色方案 / V5 初稿等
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
| 2026-12-10 | **三路分叉合并为唯一主树（提交 d25b220）**：`v1.0/` 的增量（SPA 回退 + `/api/design/commit/glb`、独立图片 OCR、`TOWER_WRITE_DIR` 只读托管、Workbench 1887 行 + Phase0/1 页面、phase 校验脚本）并入根目录；`release/` `site-v2/` 交付包 `review/` `back-up/` `pages/` 全部移入 `_archive/2026-12-10-集中前副本/`；新增 `tools/audit-consolidation.cjs` 守门 | 用户：「三兵分三路，优秀的代码没有集中在一起」。实证发现两处真漂移：①`core.mjs` 头部 sha 停在 `0cfd56c1…`，落后 `engine.js`（`ac930a2b…`）一个内核版本，已用 `build-supabase-core.js` 重建；②`tower-extract/extract-vision-prompt.js` 物理副本仍是 14.7KB 旧版，而 `shared/` 已 18.3KB（含 facts 规范化 / 横担口径），云端此前跑的是旧提示词 —— 已整文件同步，`sync-cloud-fallback` 增加字节级复制、`check-cloud-fallback` 增加物理副本校验。另修：V&V 报告输出目录 `site-v2/vv-report` → `single-source/vv-report`；打包脚本静态目录 → `single-source/`；服务端去掉 `site-v2` 静态回退（避免"服务起来了但托管旧页面"）。回归：14 条检查全绿，内核数值 1.21271mm / C-3 26.2354 与合并前逐位一致，8899 静态 + 8910 SPA 双模式实测 0 console error |
| 2026-12-09 | **0.9 上线：线上 Site `37mgp9yd9cc09z8tfz7` 切换为 React 工作台 + Node20 内核（部署 `dep_6b19207a8fc448bea54c2897`），GitHub main 更新到 `b0e56bc`；新增 pick-section / design-sweep / agent-induce / 独立图片 OCR；沉淀 `.trae/documents/0.9发布记录_线上与仓库对齐_20261209.md`** | 用户要求线上与仓库对齐当前功能全集。部署踩坑：①部署包须含 `single-source/supabase-adapter.js`（server 直接 require）②FunctionWeb 只读，`gltf-export.js` VER_DIR 支持 TOWER_WRITE_DIR ③本机 GitHub 直连被重置，改走 REST Git Data API 推送（本地提交 cbc7ea0 与远端 b0e56bc 内容等价，下次 `git fetch && git reset --hard github/main` 对齐） |
| 2026-12-08 | **入口页两种真实工作机制分清：复核校验（输入=已有计算书成品→六判据判定）/ 重新设计（输入=只有约束文件→替他设计→出一份计算书）；CAD 导入已停做，入口页零出现；沉淀文件 `.trae/documents/入口页设计原理与蓝图_v4_20261208.md`（设计原理 + 自查清单 + 蓝图 v4 + 版本口径）** | 用户纠正：①"内置 vs 上传"是数据来源分类，错——入口决策的是工作机制；②上传计算书=复核校验路线，不是开始设计；③CAD 已不做；④"1.0"名号待定口径（web-v05 React 壳实为 V2 试点，single-source 谱系已 V6 灰度 / V8-V9 规划）；React 壳未迁能力：T4 逆向画布链路（understand.js）已记入沉淀文件 §3 |
| 2026-12-05 | 建立本文件 + 诉求记录 | 用户：流程没有预案和记忆 |
| 2026-12-05 | **卡片装配层落地：`server/cards/build-cards.js` 按 `show_when` 出卡，推荐值标 DECLARED/STANDARD/DERIVED/ASSUMPTION 档位（对应 V-2/V-3/V-5/V-6/V-7）** | facts 型字段按装配矩阵逐赛题出卡（河海 35 / 中南 16 / 全国 4 / 吉林 5），design 8 项始终出卡；同名字段 `arm_height_mm`（facts 横担高度 / design 构造高）用 `card_id = facts:id / design:id` 区分；`/api/cards/build` 支持 instance_id 或 facts 直传、可带 values 与 contest；回归 `node tools/check-cards.cjs` 57/57 通过 |
| 2026-12-05 | **一键闭环落地：`server/cards/to-model.js` 卡片 → 设计参数 → towerGen 三维结构 → 内核实算；`POST /api/cards/oneclick` 一次返回结构 + 六判据** | 河海实例（叠案例取值）零缺失：悬挑 225(DERIVED) / 层数 3 / 截面 2x2 / 螺钉 8 / 挂点 2+2 → towerGen 20 节点 71 杆、几何 checks 7/7、挂点跨度 500；实算 C-2 pass / C-3 fail（2x2 已知）/ C-1、C-6 不可判定。中南实例无取值文件时按 reference 兜底，缺项逐条进 `missing/warnings`（REFERENCE_DEFAULT），不报错不冒充。`solve:false` 只生成不实算。回归 `node tools/check-oneclick.cjs` 33/33 通过 |
| 2026-12-05 | **版本资产二次核对：内核/约束/卡片/一键已超越历史版本；docx、图件证据、图纸测量、CAD 捕捉仍只在 `web-v05`；核对文档落 `.trae/documents/版本资产对照与现状核对_20261205.md`** | 哈希实证：当前 = `release/v5` + facts 双写 + cards/oneclick（`engine.js`/`core.mjs`/`workbench.js`/`supabase-adapter.js` 与快照相同，`design.html`/`server/index.js`/`shared/extract-vision-prompt.js` 已更新）。**新发现 P0 口径雷**：横担悬挑有三套语义——towerGen 225（从顶面边缘）、engine preset 200（从横担高处塔身表面）、抽取提示词 250（总长/2）；preset 传 225 实测 `hang=550 / envelope_hang_ok=false`。mapper L49-56 的 structure 桶在 L82 被丢弃，preset 恒用 FIXED_ENVELOPE 600/400，上传 620mm 会按 600 建模。下一步 P0 统一走 `planTower`，再回迁 docx |
| 2026-12-05 | **P0 修复完成：几何口径收敛到 `server/design/from-fields.js`（towerGen 唯一真源）；mapper / agent 改走 generic；旧模板 preset 显式换算 225→200；抽取提示词同步改为顶面边缘口径并确定性重算** | 悬挑优先级：`(hang_distance−top)/2` > `(arm_total−top)/2` > 仅 arm_overhang（告警未核实）> 参考值。提示词新增 `arm_total_mm`/`hang_distance_mm`，`arm_overhang_mm` 明确 = (总长−顶宽)/2，`deterministicFixups` 把 250（旧总长/2）重算为 225；shared 已同步云端（2830 chars）。河海 → 225 / 20 节点 71 杆 / 挂点 500；620mm 案例 → 620 塔高 / 24 节点 88 杆。`mapper.js` 不再输出 preset，塔高/底宽/顶宽全部进模型；`agent/constraint.js` 求解与几何共用同一份 plan；`index.js` template 通道实测 `hang=500 / envelope_hang_ok=true`；`design.html` 新增 `loadMappedStructure()` 直接加载精确结构。回归 `check-from-fields` 39/39 + 4 页内联脚本 0 失败 |
| 2026-12-06 | **P1 docx 回迁完成：零依赖 OOXML 生成器 `server/report/docx.js` + PNG 投影 `server/report/png.js`；GET/POST 两个入口；设计台加「计算书 Word」** | 八段：〇任务要求 / 一设计参数 / 二荷载组合 / 三抽取证据 / 三·图图件证据 / 四结构模型 / 五求解结果 / 六判据逐条验算 / 七材料用量核对 / 八边界。图件：内核模型自动侧视投影 + 赛题原件第 6 页。入口 `GET /api/kernel/calc-book.docx?case=&mesh=`、`POST /api/report/docx`（可带 requirement/evidence/images dataUrl）。Word COM 实测 GET：653 段 / 9 表 / 2 图 / 9 页；POST：555 段 / 8 表 / 1 图 / 5 页。回归 `check-docx` 38/38 + 4 页内联脚本 0 失败 |
| 2026-12-06 | **P2 图纸测量回迁完成：`single-source/drawing.js`（无构建、零依赖）移植 web-v05 的黄色连通域 + 分轴锚定；设计台图件卡片加「图纸测量」** | 只认单个高瘦、收分≥1.8 的黄色连通域（透视图排除）；锚定用当前塔高/底宽；采用后回填 cH/cBase/cTop/cArm/cLayers 并重画。悬挑统一顶面边缘口径，建议值 cArm=2×悬挑；与标注 5% 内采用标注并写偏差。真实赛题第 6 页实测：600 / 200 / top 52 / armSpan 492 / armZ 399，横纵比例差 10.7%，建议 225 / cArm 450。回归 `check-drawing` 26/26（含真实图） |
| 2026-12-06 | **P3 CAD 鼠标捕捉完成：`tower-editor.js` 增加命中球（14mm 量级）+ 悬停线框捕捉环 + Shift 两点连杆；拖拽仍用可见节点** | 命中球 `visibility=0` 仍参与拾取，解决小节点点不中；悬停环用线框球避免 billboard 朝向问题；Shift+点已选节点→点第二节点直接发 `add_bar`（`via:'shift_connect'`，支持草图点 `create_nodes`）。HUD 更新。静态回归 `check-ui-wiring` 13/13；浏览器桥接本次不可用，未做真人点击测试（已如实记录） |
| 2026-12-06 | **P4 卡片接界面完成：图件卡片加「智能预填」「一键生成」** | 事实来源：`window.__LAST_MAPPED__.sources` + 左栏当前值；预填调 `/api/cards/build` 回填几何/材料；一键生成调 `/api/cards/oneclick`，回填设计值、`loadExternal` 精确模型、把六判据写入 `liveGrid/liveSummary` 并解锁右栏。实测 mapper 来源 facts：预填 17 卡（9 facts + 8 design）零缺失；一键 20 节点/71 杆，C-2 pass / C-3 fail / C-1、C-6 不可判定。`check-ui-wiring` 13/13 |

| 2026-12-10 | **作业台改工程软件式框架（提交 a49c6f4）**：命令条分页（建模/视图/结果）+ 分组 + 线性图标；左舷=设计参数（结构树/参数总览/构造/求解 + 常驻属性检视），右舷=结果与交付（结论/截面/批量/交付页签）；两舷可拖宽、标题栏双击折叠、折叠成 34px 竖向图标栏、宽度与折叠态写 localStorage；画布右上 CSS 视图立方体、左下统计条、右下云图图例；顶栏与台账同构；圆角收敛到 6px，属性组自身可折叠。 | 用户：功能好但 UI 垃圾、折叠都折叠不了。旧实现拉手挂在 aside 外缘被 overflow-hidden 裁掉（点不到），折叠后变浮动胶囊乱跳，栏宽写死 320。实测：左右 316/340 → 折叠 34 → 拖拽 → 刷新保持（.tmp/consolidation/ui-verify.cjs）；check-ui-wiring 13、check-cards 57、check-oneclick 33、audit-consolidation 全绿。 |
---

## 9. 需求落实台账（每次动手前先读，改完立刻回填证据）

> 用户反复强调却反复丢失的根因：需求只存在于对话里，没有落到「文件 + 行号 + 浏览器可见位置」。
> 规则：**任何需求未出现在本表 = 视为未承诺；本表状态非「已落实」= 不许在汇报里说已做。**

| # | 用户需求（原话口径） | 状态 | 证据（文件:行） | 浏览器怎么看 |
|---|---|---|---|---|
| R1 | 弃米黄 `#e9e3d2`，改现代浅色专业风 | ✅ 已落实 2026-12-05 | `single-source/flow.css:10-44`、`single-source/workbench.css:15-22`（token 全量替换，含 `--brandSurface`、agent-bridge/tour 的 var fallback 仍生效） | 8899 `/`、`/design.html` 背景为 `#f5f6f8`，卡片纯白 |
| R2 | 字号 base ≥ 16px | ❌ 未落实 | `index.html:12` body 15px、`index.html:243` body 14px；大量 10–12px 小字 | 目视偏小 |
| R3 | 入口二选一做**全屏大卡**，不居中挤小框 | ❌ 未落实 | `workbench.css:48-52` `.wb-mode-gate{display:flex;align-items:center;justify-content:center}` + `.wb-gate-box{max-width:600px}` | 8899 首屏：600px 居中卡 |
| R4 | 向导式，一屏一步（不是状态导航 tabs） | ❌ 未落实 | 原版为侧栏 13 分组 + 顶部 tab（`design.html:561-594`） | 8899 `/design.html` 进入后左栏是分组列表 |
| R5 | 演示线与真实使用线必须分离（演示线不许填数据） | ⚠️ 半落实 | 有模式门禁（`workbench.css:47-75`），但两条线仍跳同一 `design.html`（`index.html:1157-1161` 附近） | 选任一条都进同一工作台 |
| R6 | 计算书不是 HTML，要 Word(.docx) 且带图件证据 | ✅ 已落实 2026-12-06 | `server/report/docx.js`（八段 + 图件，零依赖 OOXML）、`server/report/png.js`（模型投影 PNG）；入口 `GET /api/kernel/calc-book.docx` / `POST /api/report/docx`；`design.html:739`「计算书 Word」；`check-docx` 38/38；Word 实测 653 段 / 9 表 / 2 图 / 9 页 | 左栏图件卡片「计算书 Word」 |
| R7 | 三维/二维节点要能用鼠标点选 + 捕捉终点（CAD 感） | ✅ 已落实（3D）2026-12-06 | `single-source/tower-editor.js`：命中球 `baseHit` + 悬停 `hoverRing` + `Shift+点两点连杆`（`via:'shift_connect'`）；`check-ui-wiring` 13/13；2D 端点捕捉仍未做 | 3D 里悬停高亮、Shift 两点建杆 |
| R8 | 界面上不许有死占位小字（如「未上传」「文本层+图像」） | ✅ 指定示例未检出 2026-12-05 | `single-source/` 全目录 grep「未上传\|文本层+图像」= 0 命中 | — |
| R9 | 页数/模板计数/图表数据一律动态，不写死 | ⚠️ 部分核实 | 页数：`reader.html:212`、`reader.html:894` 用 `body.pages.length`；卡片数：`check-cards` 按矩阵动态；图表数据未逐项复核 | — |
| R10 | 云端内核能力缺失必须前端明示，不静默降级 | ❓ 未复核 | 云端 E2E 今日网络超时（`UND_ERR_CONNECT_TIMEOUT`），沿用上次通过 | — |
| R11 | 约束四层：读取 / 分类 / 实例 / 抽取后约束 | ✅ 已落实 2026-12-05 | `server/intake/document-reader.js`、`doc-classifier.js`、`instance-store.js`；`check-document-reader` 9/9、`check-instance-store` 9/9、`check-constraint-schema` 30/30 | — |
| R12 | 卡片按二次约束装配 + 一键推荐预填 + 一键生成三维 + 一键加载 | ✅ 已落实 2026-12-06 | 后端：`server/cards/build-cards.js`、`to-model.js`；`/api/cards/build`、`/api/cards/oneclick`。界面：`design.html:741-742`「智能预填 / 一键生成」，一键后 `loadExternal` 精确模型 + 六判据入右栏。回归 `check-cards` 57/57、`check-oneclick` 33/33、`check-ui-wiring` 13/13 | 图件卡片「智能预填」「一键生成」 |
| R13 | 图纸像素测量：正投影识别 → 分轴锚定 → 回填几何 | ✅ 已落实 2026-12-06 | `single-source/drawing.js`（无构建，黄色连通域 + 分轴锚定）、`design.html:740`「图纸测量」；`check-drawing` 26/26（含真实赛题第 6 页）；真实图实测 600 / 200 / armZ 399 / 比例差 10.7% | 左栏图件卡片「图纸测量」→ 选 PDF/图片 → 采用实测 |

**判定口径**：✅=有文件行号证据且浏览器可见；⚠️=部分成立；❌=证据显示未做；❓=尚未核实（不许当成已做）。

---

## 10. 沟通机制（用户 2026-12-05 明确要求）

1. **基准**：`single-source/` 是唯一发布/迭代基准；`web-v05/` 只作零件库（docx 计算书、polyfill、鼠标捕捉、包络格构、图纸测量），逐件搬回原版，不另起炉灶。
2. **一边说一边改**：先把本地服务跑起来（8899 原版 / 5175 新栈），用户口述 → 我改 → 用户刷新即见，不写长方案。
3. **用户描述模板（三句）**：① 哪一屏（页面+区块）② 哪里不对（现象）③ 要变成什么（可给参照物）。有截图给截图。
4. **每轮汇报格式**：改动文件:行 → 浏览器看哪里 → 属于哪条战线（L1–L5）→ 跑了哪条回归。
5. **文字结构图只用于定大结构**（页面拆分、入口、步骤顺序）；审美与交互一律靠浏览器对照，不靠文字辩论。
