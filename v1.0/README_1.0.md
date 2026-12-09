# 输电塔 AI 辅助设计与仿真 1.0 · 工作副本

**建立时间**：2026-12-06  
**目录**：`v1.0/`  
**原则**：根目录不再直接改；所有 1.0 改动先在本目录进行，根目录只作冻结对照。

---

## 1. 这是什么

这是当前主线的 **1.0 工作副本**，由根目录复制而来：

```text
v1.0/
├─ single-source/     当前前端基准的 1.0 副本（原生 HTML/JS/CSS）
├─ server/            本地 Node 内核 / API
├─ shared/            双端契约
├─ supabase/          Edge Functions
├─ tools/             回归脚本
├─ web-v05/           React + Vite + Three.js 壳（源码 + node_modules junction）
├─ node_modules/      从根目录复制的依赖，保证本目录可直接运行
├─ package.json       name=tower-ai-1.0 · version=1.0.0
├─ start.js / shim.js
├─ AGENTS.md          流程记忆副本
└─ .trae/documents/   设计/审计/参照文档副本
```

- `web-v05/` 是**待合并的 React 壳源码**（约 0.5 MB），不是发布单元；合并完成后再改名为 `web/`。
- 根目录 `single-source/`、`server/`、`web-v05/` 保持冻结，不再作为 1.0 修改目标。

---

## 2. 启动（Windows / PowerShell）

### 2.1 一键运行 1.0（推荐，托管构建包）

```powershell
cd v1.0
npm run build:web          # → web-v05/dist
$env:NO_BROWSER='1'
npm run start:web          # node start.js --web → http://127.0.0.1:8910
```

打开 <http://127.0.0.1:8910/>。健康检查：

```powershell
Invoke-WebRequest -UseBasicParsing http://127.0.0.1:8910/api/health
```

### 2.2 开发模式（Vite dev + 代理到 8900）

```powershell
# 终端 A：Node 内核 + 静态（开发时前端走 Vite 代理）
cd v1.0
$env:PORT=8900; $env:PUBLIC_DIR='web-v05/dist'; $env:SPA_FALLBACK='1'; $env:NO_BROWSER='1'
node server/index.js

# 终端 B：Vite dev（5175，/api 代理到 8900）
cd v1.0/web-v05
npm run dev
```

> `v1.0/web-v05/node_modules` 已是**真实目录**（不再是根目录的 Junction），`v1.0/` 可独立构建与运行。

---

## 3. 回归

在 `v1.0/` 下执行：

```powershell
node tools/check-kernel.js
node tools/check-from-fields.cjs
node tools/check-cards.cjs
node tools/check-oneclick.cjs
node tools/check-docx.cjs
node tools/check-drawing.cjs
node tools/check-ui-wiring.cjs
node tools/check-constraint-schema.cjs
node tools/check-document-reader.cjs
node tools/check-instance-store.cjs
node tools/check-reference.js
node tools/check-cloud-fallback.cjs
```

---

## 4. 1.0 命名

| 项 | 1.0 名称 |
|---|---|
| 产品 | 输电塔 AI 辅助设计与仿真 1.0 |
| 根包 | `tower-ai-1.0` |
| 版本 | `1.0.0` |
| React 壳（暂存） | `web-v05/`，合并后改名 `web/` |
| 发布前端 | 合并前：`single-source/`；合并后：`web/dist/` |

---

## 5. Phase 0 状态（2026-12-06）

React 壳与 5 条路由已建立，**只做壳，不迁业务**：

| 路由 | 页面 | 状态 |
|---|---|---|
| `/` | 入口：演示 / 真实使用 全屏二选一 | Phase 2 |
| `/demo` | 演示体系（内置赛题 · 零输入 · 5 章） | Phase 2 |
| `/design` | 设计工作台（Three.js 画布 + 上传抽取 + 卡片一键 + 计算书） | Phase 3 |
| `/workbench` | 真实使用（与 `/design` 同一套设计工作台） | Phase 3 |
| `/generator` | 生成器解剖（Phase 1 已接真实接口） | Phase 1 |
| `/reader` | 赛题原件阅读页（Phase 1 已接真实页图） | Phase 1 |
| `/vv-report` | V&V 验证报告（Phase 1 已接真实接口） | Phase 1 |
| `/agent` | Agent 能力 + 范式归纳（Phase 4 新增） | Phase 4 |

代码：

```text
v1.0/web-v05/src/Root.tsx              路由分流
v1.0/web-v05/src/phase0/Shell.tsx      5 页骨架 + 顶部导航
v1.0/web-v05/src/phase0/ui.tsx         Button / Panel / Badge / Stat / DataTable
v1.0/web-v05/src/phase0/shell.css      token + 布局（只作用 .v1-app）
v1.0/tools/check-phase0.cjs            本机 Edge + CDP 验收（24 项）
```

验证：

```powershell
cd v1.0/web-v05
npm run build
npm run preview -- --port 4173 --host 127.0.0.1
# 另开终端
cd v1.0
node tools/check-phase0.cjs
```

结果：27/27 通过，0 console / page error；截图 `.tmp/verify/phase0-design-1440.png`。

---

## 6. Phase 1 状态（2026-12-06）

三条只读纵向切片：`/reader`、`/generator`、`/vv-report` 已从占位壳替换为真实页面。

### 6.1 reader（赛题原件）

- 页图：`src/assets/reader/page-*.png`，用 `import.meta.glob` 动态发现，**页数不写死**
- 左侧页缩略图 + 页码；右侧主图；上一页/下一页、页码跳转、缩放 50%–200%、复位
- 键盘：← / → 翻页，+ / − 缩放，0 复位
- 原件下载：`/original.pdf`、`/original.docx`（已复制到 `public/`）
- 状态栏：当前页 / 总页数 / 原图像素 / 缩放比例
- 验收：`node tools/check-phase1-reader.cjs` → 9/9；截图 `.tmp/verify/phase1-reader-1440.png`

### 6.2 generator（生成器解剖）

- `src/phase1/GeneratorPage.tsx`：参数表单（拓扑 / 截面 / 塔高 / 底宽 / 顶宽 / 悬挑 / 层数 / bay / 螺钉）
- 改参 250ms 防抖请求 `GET /api/generator/plan`，实时算出节点 / 杆件 / 层 / 柱脚
- 侧视 SVG 投影（与求解同一张网，按杆件分组着色）
- 生成步骤（含 rule_ids）、几何校验表（默认 7/7）、材料用量表（对照赛题表1上限）
- 选型迭代归档提示（`GET /api/generator/iteration`）
- 实测：默认 3 层 → 20 节点 / 71 杆；改 4 层 → 24 节点 / 88 杆（改参即重算）
- 验收：`node tools/check-phase1-generator-vv.cjs` 生成器部分全过；截图 `.tmp/verify/phase1-generator-1440.png`

### 6.3 vv-report（V&V 验证报告）

- `src/phase1/VVPage.tsx`：读 `GET /api/verify/results`
- 8 个验证套件（benchmarks / third-party / tower-crosscheck / lba / gnia / uncertainty / combo / calib）
- 套件切换 + 检查项表（编号 / 检查项 / 证据等级 / 结论）+ 4 个统计卡
- 判定口径与证据等级图例照实展示；后端 `evidence_level` 为 null 时如实显示「—」，不冒充已验证
- 验收：`node tools/check-phase1-generator-vv.cjs` V&V 部分全过；截图 `.tmp/verify/phase1-vv-1440.png`

**Phase 1 汇总验收**：`node tools/check-phase0.cjs`（27/27）+ `node tools/check-phase1-reader.cjs`（9/9）+ `node tools/check-phase1-generator-vv.cjs`（18/18）。

---

## 7. Phase 2 状态 · 入口二选一 + 两条业务线分离（2026-12-06）

入口与演示、真实使用已路由化，两条业务线彻底分开：

| 路由 | 页面 | 说明 |
|---|---|---|
| `/` | 入口 | 全屏二选一大卡：演示体系（深色）/ 真实使用（浅色）+ 1.0 顶栏 5 条导航 |
| `/demo` | 演示体系 | 内置河海案例，**零输入**，5 章推进（赛题 / 解读 / 三维塔 / 六判据 / 计算书） |
| `/workbench` | 真实使用 | 上传 PDF / DOCX / 图片 → 解析 → 抽取对照 → 图纸测量 → 求解，向导式 |

- 入口：`src/App.tsx` 重写为 1.0 入口（复用 `phase0/Shell` 的 `Top` 顶栏 + `.v1-entry*` 样式），两张卡分别 `<a href="/demo">` / `<a href="/workbench">`；base 字号 16px，卡片接近满屏高度。
- 路由：`src/Root.tsx` 增加 `/demo`→`Demo`、`/workbench`→`Workbench`；`/design` `/generator` `/reader` `/vv-report` 仍走 `Phase0Shell`。刷新任意路由均可直达（Vite SPA fallback）。
- 演示页 `src/pages/Demo.tsx`：调 `/api/design/simulate` + `/api/solve`（本地 8900），实测 18 节点 / 56 杆、位移 1.41474mm、应力 6.9758MPa、6 条判据。
- 真实使用页 `src/pages/Workbench.tsx`：上传入口 + 「下一步 · 上传计算书」门控；版本徽标改 1.0。
- 修：深色演示卡标题被 `.v1-app a{color:inherit}` 覆盖 → 提升为 `.v1-entry-card.v1-entry-demo` 专属色；内核状态标签去掉写死端口 8899。

验收：`node tools/check-phase2-entry.cjs` → 25/25（入口两卡 / 跳转 / 演示 5 章与画布 / 真实使用上传入口 / 返回 / 0 error）；截图 `.tmp/verify/phase2-entry-1440.png` / `phase2-demo-1440.png` / `phase2-workbench-1440.png`。

**四条回归全绿**：phase2 25/25 + phase0 27/27 + phase1-reader 9/9 + phase1-generator-vv 18/18。

---

## 8. Phase 3 状态 · 设计工作台（2026-12-06）

`/design` 从 Phase 0 占位骨架升级为真实设计工作台，与 `/workbench` 共用同一组件：

- **Three.js 画布**：`Canvas3D` + `Canvas2D`，2D/3D 切换、轴测/正视/侧视/俯视、应力/位移着色、节点拖拽与 Shift 两点连杆。
- **上传 → 抽取 → 对照 → 图纸测量**：`parseFile` → `runExtract` → `ExtractReview` → `DrawingPanel`，与 Phase 2 一致。
- **卡片装配（新增）**：左栏「卡片装配（一键）」区
  - 「智能预填」→ `POST /api/cards/build`，回填材料 / 几何 / 截面；
  - 「一键生成」→ `POST /api/cards/oneclick`，卡片 → towerGen 三维 → 内核实算，生成精确节点/杆件模型并载入画布，700ms 防抖自动走 generic 结构通道复算。
  - 缺值按 reference 兜底并逐条标注（兜底项数显示在提示里，不冒充抽取值）。
- **计算书 Word**：`downloadReportDocx` 导出 `.docx`（含图件证据）。

实测：初始 boot 算出 18 节点 / 56 杆、位移 1.41474mm、6 判据；点「一键生成」→ 24 节点 / 88 杆、判据通过 3/6、兜底 3 项、位移 0.69381mm。

验收：`node tools/check-phase3-design.cjs` → 17/17（/design 实装 / 画布 / 预填与一键生成按钮 / 一键生成返回结构 / docx / /workbench 同源 / 0 error）；截图 `.tmp/verify/phase3-design-1440.png` / `phase3-design-oneclick-1440.png`。

---

## 9. Phase 4 状态 · 发布切换与 parity（2026-12-06）

### 9.1 发布单元切到 `web-v05/dist`

```powershell
cd v1.0
npm run build:web          # 等价于 cd web-v05 && npm run build → web-v05/dist
$env:NO_BROWSER='1'
npm run start:web          # node start.js --web，默认 8910，PUBLIC_DIR=web-v05/dist + SPA 回退
```

- `start.js --web`：默认端口 8910、`PUBLIC_DIR=web-v05/dist`、`SPA_FALLBACK=1`；不带参数仍为 `single-source` + 8899。
- `server/index.js` 新增 SPA 回退：仅「无扩展名的前端路由」回退 `index.html`，静态资源缺失仍 404；`SPA_FALLBACK` 默认关闭，`single-source` 语义不变。
- 实测 8910：`/` `/design` `/demo` `/generator` `/reader` `/vv-report` 全 200；对实托管包跑 phase2 25/25 + phase3 17/17；`check-kernel` 61/61。

### 9.2 parity 实况

核心业务闭环已 parity：入口二选一 + 要求解读 / 演示五章 / 设计工作台（画布+上传抽取+图纸+卡片一键+docx）/ 生成器 / 阅读器 / V&V（含执行摘要·验证矩阵·关键结论·专题·未确认清单·复现指南）/ 内核双通道。

**本轮已关闭**：要求解读面板（`RequirementPanel.tsx`，接 `/api/requirement/builtin` + `/read`）、vv-report 细节节（`VVPage.tsx`，并给 `/api/verify/results` 的 cases 回退补 `tol/actual/evidence_level`）、版本化提交（`/api/design/commit` + 版本历史 + `GET /api/design/commit/glb`）、Agent 页（`/agent`，capabilities + paradigm）、导出与批量（图件 SVG / 计算书 CSV / 离线证据包 / 批量三工况 / DXF 解析 / C-3 回放）。

**残余增强项（非阻塞）**：`/api/agent/analyze`·`induce` 未接界面、DXF 只解析不自动建模、阈值扫描 `/api/design/sweep` 未接。详见 `.trae/documents/web-v05_vs_single-source_功能差盘点_20261206.md` §8.3c。

### 9.3 single-source 退役

- **阻塞项已清零**；`single-source/` 仍**只冻结、不删除**：删除（>50 文件）属红线，必须先经用户确认。
- 退役门槛：1.0 回归全绿（已完成）+ 用户确认。

---

## 10. 合并路线（摘要）

详见 `.trae/documents/web-v05_vs_single-source_功能差盘点_20261206.md`。

```text
Phase 0  React 壳 + 5 条路由 + token/组件库
Phase 1  reader / generator / vv-report（只读，低风险）
Phase 2  index 入口 + Demo/Workbench 分线 + 上传/抽取/对照/图纸
Phase 3  design 工作台：Three.js 画布 + commit + cards/oneclick + docx
Phase 4  parity 全勾 → single-source 退出发布，只留一套 UI
```

**parity 未完成前，不删根目录、不改根目录、不把 `single-source` 下线。**

---

## 11. 规则

1. 1.0 的所有代码改动只在本目录。
2. 根目录冻结；需要对照时只读。
3. 新增功能先写进 `single-source/` 或 React 壳，再按 parity 清单迁移。
4. 不再新增第三套技术栈。
5. 任何“重命名/迁移/删除”先在本目录验证，再同步结论到根目录文档。
