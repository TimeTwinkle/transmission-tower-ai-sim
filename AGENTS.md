# AGENTS.md — 活规则（改任何东西前先读）

> 本文件只放**仍然有效**的工程规则。全量决策日志（含历史、废弃标记）在根 `DECISION-LOG.md`。
> 维护铁律见 §5：每次重大改动后回填 §9 台账 + 把被取代的决策在日志里标记「已废弃」。

---

## 0. 核心战区与部署边界（最高优先）

### 0.0 唯一主树（2026-12-16 移出工作空间后 · 单一 UI 定型）

**唯一 UI = web-v05（React SPA）**；`single-source/` 旧版多页静态已外移 `../transmission-tower-out/`（归档参照，不部署、不作为依据）。

```text
├─ server\          本地 Node 服务 + 内核 + 设计/抽取/报告/校验 + audit.js（请求审计）
├─ web-v05\         唯一 UI（Vite+React；src 为准，dist 构建产物）
├─ shared\          双端唯一真源（4 个文件；云端副本由脚本同步，禁手改副本）
│                   第 4 个 = supabase-adapter.js（12-16 自 single-source 收编）
├─ supabase\        云端 10 个 Edge Functions（部署单元 = 整目录）
├─ tools\           校验 / 同步 / 回归脚本 + audit-consolidation.cjs 守门
├─ vv-report\       V&V 报告输出（verify/report.js 生成，git 忽略，/api/vv-report/* 服务）
├─ DECISION-LOG.md  全量决策日志（治理文件，留在仓库）
└─ [外置] ../transmission-tower-out\   single-source/ _archive/ design-demos/ .screenshots/ .tmp/
```

两条命令判断"有没有又散开"：

```powershell
node tools/audit-consolidation.cjs   # 主树 / 内核同源 / 双端同源 / 幽灵引用 / 重复度
node tools/build-supabase-core.js    # 让 core.mjs 跟上 engine.js（audit 会报落后）
```

真源分工（别再各写一份）：

| 能力 | 唯一真源 | 派生/镜像 |
|---|---|---|
| 力学内核 | `server/kernel/engine.js` | `supabase/functions/tower-solve/core.mjs`（生成物）、`server/core/*.js` |
| 抽取提示词 | `shared/extract-vision-prompt.js` | `supabase/functions/tower-extract/`（整文件同步） |
| 建塔几何 | `server/design/from-fields.js` → `towerGen.js` | 前端画布只做显示与手改 |
| 计算书 | `server/report/docx.js` | `web-v05/src/services/report-docx.ts`（浏览器侧同构） |
| 云端适配 | `shared/supabase-adapter.js` | `server/supabase-bridge.js` require 同一份；前端旧页内联（已外置） |
| 请求审计 | `server/audit.js`（JSONL） | `/api/audit` + 计算响应 `provenance` + UI `/console` 审计链 |
| 案例注册表 | `server/core/case-registry.js`（扫描 `server/data/cases/*/case.json`） | `builtin-case.js` 兼容壳、`/api/builtin-cases`、`/api/meta` |
| 结构类型配置 | `server/data/reference/structure-types.json` → `server/core/structure-types.js` | `/api/structure-types`、`build-cards.js` 约束 schema 选择、前端单位/判据/类型 |
| 约束文档抽取 | `server/param/constraint-extract.js` | `/api/constraints/extract`、前端「上传约束文档」路径 |

核心战区只维护上面条目 + 根目录 `package.json / start.js / shim.js`，其余不碰、不部署、不作为依据。

### 0.1 五条战线（改一条必须跑对应回归，防止 UI↔内核互相丢）

| # | 战线 | 文件范围 | 回归命令 |
|---|---|---|---|
| L1 | **UI（唯一 UI = web-v05）** | `web-v05/src/*` | `npm --prefix web-v05 run build`（编译回归）+ `node tools/_smoke_newlayout.cjs`（API/静态/审计链）+ 浏览器实测 |
| L2 | **本地内核** | `server/kernel/*` + `server/design/*` + `server/param/*` | `check-kernel.js` + `check-from-fields.cjs` + `_solve_core_smoke.mjs` |
| L3 | **云端内核** | `supabase/functions/tower-solve/core.mjs` | `_solve_cloud_e2e.mjs`（本地/云端逐位比对） |
| L4 | **双端契约** | `shared/*.js` ↔ supabase 副本 | `sync-cloud-fallback.cjs` + `check-cloud-fallback.cjs` |
| L5 | **数据/参考** | `server/data/reference|cases` | `check-reference.js` |

**铁律：任何改动必须声明动的是哪条战线 + 跑了哪条回归。**
（旧 `check-inline-js / check-ui-wiring / check-drawing` 面向 single-source，随其外移为归档工具，仅在需要比对旧版时用，路径指向外置目录。）

### 0.2 一键部署清单

**A. Supabase Edge Functions**（`supabase/functions/<name>/` 整目录；tower-solve / tower-extract / tower-commit / tower-intake / tower-read / tower-read-images / tower-induce / tower-match / tower-verify / tower-understand / llm-gateway）：
部署前 `node tools/sync-cloud-fallback.cjs`（shared 副本一致）→ 部署 → `node tools/_solve_cloud_e2e.mjs`。

**B. 前端发布（唯一 UI）**：`web-v05/` → `npm --prefix web-v05 run build` → 发布 `dist/` + Node 服务（`PUBLIC_DIR=web-v05/dist`，SPA 回退默认开）；或 FunctionWeb（Node20，`TOWER_WRITE_DIR` 可写目录，包内必须带 `shared/supabase-adapter.js`——server 直接 require）。

**C. 本地服务（开发/自验）**：

```powershell
node start.js    # 默认 8899 托管 web-v05/dist（SPA）；--web 为 8910 别名
```

密钥（`TOWER_DEFAULT_VK` 等）一律从 `.env` 读取（部署环境注入）；**任何密钥/VK 真值不得写进文档或仓库**（口径见 `.env.example`）。

### 0.3 边界与禁改

- 外置区（`../transmission-tower-out/`）**不删、不移动、不作为依据**；清理前先问用户。
- `shared/*.js` 是双端唯一真源，**禁止直接改 supabase 副本**，只改 shared 再跑 sync。
- 部署只认 0.2 的单元，散落文件一律不部署。

---

## 1. 产品定位（不可动摇）

网页版 ≠ skill 壳：云端托管、打开 URL 即用、一条龙闭环（任务获取→解读→处理→展示），用结构化表单+向导降低驾驭门槛。
每个页面承载完整业务闭环；用户看到的是业务（上传计算书→得结论），不是实现。NLP 对话改参 / TTS 已明确放弃。

## 2. 两条业务线必须分离

| 业务线 | 用户动作 | 数据来源 | 界面 |
|---|---|---|---|
| **演示体系**（内置竞赛案例） | 只点「下一步」，**不填任何数据** | 全部预置 | 章节式推进，只读 |
| **真实使用**（自己的工作台） | 上传计算书 → 按需确认 | 用户文件 + 向导 | 向导式，可编辑 |

**禁止**演示线让用户填材料/几何参数。入口决策的是**工作机制**（复核校验 / 重新设计），不是数据来源；CAD 导入已停做。

## 3. 页面清单（唯一 UI = web-v05 路由）

| 路由 | 职责 |
|---|---|
| `/` | 接单台账（业务入口，数据全来自 `/api/instances` 真实目录） |
| `/workbench`、`/design` | 设计工作台（5 步向导 + 画布 + 判据 + 导出；`?mode=check|design` 双机制分流） |
| `/console` | **功能控制台**：全部能力可执行卡片 + 原始报文 + provenance + Node 审计链（监管面板） |
| `/demo` | 演示 5 章零输入 |
| `/generator` / `/reader` | 拓扑算法可视化 / 赛题原件逐页 |
| `/vv-report` | V&V 验证报告（数据 `/api/verify/results`；HTML 报告经 `/api/vv-report/*`） |
| `/agent` | Agent 能力页 |

旧版 single-source 五页（index/design/generator/reader/vv-report.html）随目录外移，仅在需要对照/回退时从外置区取用。

## 4. 服务与验证

```powershell
node start.js                                        # 本地服务（8899，web-v05 SPA；--web 为 8910 别名）
curl -s http://127.0.0.1:8899/api/health             # 健康检查
node tools/_smoke_newlayout.cjs                       # 新布局冒烟（API/静态/V&V/审计/基准数值）
node tools/acceptance-extract-real.cjs                # 真件 E2E（赛题原件现读 server/data/cases/）
```

- 监管兜底：所有 `/api/*` 调用追加写 `server/data/audit/requests.jsonl`；`GET /api/audit` 查询；计算类响应自动带 `provenance`（内核 sha / 计算时间 / 通道）；UI `/console` 页逐卡展示。
- 云端：Supabase 项目 `rivhytrowwwdmdylghvn`；`tower-extract` MAX_IMAGES=4（上游硬限）；`llm-gateway` 需 VK（从 .env）。
- 双端同源由 `sync-cloud-fallback.cjs` / `check-cloud-fallback.cjs` 门禁。

---

## 5. 红线（含文档维护铁律）

- ❌ 删除文件 >50 个 或 单文件 >50MB：**无条件先问用户**。
- ❌ 静默降级：能力缺失（如云端无 pick-section）必须前端明示。
- ❌ 写死数值：页数、模板计数、图表数据、sha256 → 一律动态。
- ❌ 密钥/VK 真值入文档、入仓库：只写「从 .env 读取」。
- ❌ 自造约束：不把解释性内部实现塞进标题/正文。
- ✅ 不删已有代码，只改/加。
- **文档只有三类**：① 根 `README.md` 唯一产品文档（纯功能，禁写界面/样式）；② `CODE-WIKI.md` 代码结构 Wiki（模块/函数/运行方式，改动后同步）；③ 过程与决策文档：决策日志在根 `DECISION-LOG.md`（治理文件），其余过程文档进外置归档（`../transmission-tower-out/`），不再往工作空间堆。
- **维护铁律**：重大改动后必须 ① 回填 §9 台账（证据用 文件:符号 引用，不用行号——行号必废）；② 把被本次改动取代的旧决策在 DECISION-LOG 标记「已废弃」；③ 若涉及模块结构，同步 CODE-WIKI 对应节。

## 6. 设计口径（用户已定稿）

浅色专业风（弃米黄）；字号 base ≥16px；入口二选一**全屏大卡**；向导式一屏一步；画布全屏悬浮三维；解读固定范式逐项铺满。设计 token 唯一真源：web-v05 `src/index.css` + `tailwind.config.js`（旧版 `single-source/flow.css` 已外置归档，不再引用）。**例外：`/console` 功能控制台页零美学约束，只看"能力是否真被调用"。**

## 7. 沟通机制（长期有效部分）

- 基准（2026-12-16 定型）：`web-v05/` 是**唯一 UI**（功能全量）；`single-source/` 已外置归档，只作对照/回退参照，不再迭代。
- 每轮汇报：改动 文件:行 → 浏览器看哪里 → 属于哪条战线（L1–L5）→ 跑了哪条回归。
- 用户描述模板（三句）：① 哪一屏 ② 哪里不对 ③ 要变成什么（可给参照物/截图）。

## 8. 文档索引

| 文件 | 作用 |
|---|---|
| `README.md` | 唯一产品文档（纯功能） |
| `CODE-WIKI.md` | 代码结构 Wiki（模块职责/关键函数/依赖/运行方式） |
| `DECISION-LOG.md` | 全量决策日志（含废弃标记） |
| `server/data/reference/constraint-schema.json` | 约束元定义（47 字段 / 6 判据 / 卡片） |
| `server/data/reference/criteria_provenance_map.json` | 判据出处映射 |
| `server/data/reference/field-assembly-matrix.json` | 47 字段 × 4 赛题装配矩阵 |

---

## 9. 需求落实台账（动手前先读，改完立刻回填）

> 规则：**任何需求未出现在本表 = 视为未承诺；状态非「已落实」= 不许在汇报里说已做。**
> 证据列用 文件:符号 引用（不用行号）。

| # | 用户需求 | 状态 | 证据（文件:符号） |
|---|---|---|---|
| R1 | 弃米黄，改现代浅色专业风 | ✅ 已落实 12-05（旧版 token）；web-v05 现用 tailwind 令牌体系 | `flow.css` `workbench.css`（已外置）/ `web-v05/src/index.css` |
| R2 | 字号 base ≥16px | ✅ 已落实 12-17（第二阶段）：body 16px + 工作台主内容 16px（辅助标注 12–14px） | `web-v05/src/index.css`（body/.field）、`Workbench.tsx`、`Dock.tsx`、`Ribbon.tsx` |
| R3 | 入口二选一**全屏大卡** | ⏹ 口径已演进（12-18）：唯一入口 = 空工作台 + 四路径卡（上传计算书 / 上传约束文档 / 内置案例 / 从零设计），台账/营销页已外置归档 | `web-v05/src/pages/Workbench.tsx`（`entryPath` 四路径） |
| R4 | 向导式一屏一步 | ✅ 已落实 12-14（web-v05 作业台） | `web-v05/src/pages/Workbench.tsx` 5 步向导 + 步骤门控（git a49c6f4 工程软件式框架） |
| R5 | 演示线/真实线分离（演示线不填数据） | ✅ 已落实 12-18（第五阶段去单一赛事中心化）：进页为空，四路径卡显式选路；内置案例走案例注册表（扫描 `server/data/cases/*`，新增案例只加目录+`case.json`）；前端赛事名/单位/判据名/截面全部来自 `/api/meta` | `Workbench.tsx` `entryPath`（none/upload/constraint/builtin/design）+ `meta`/`U`/`critLabel`；`server/core/case-registry.js` `listCases`/`getCase`；`server/core/builtin-case.js` 兼容壳；`/demo` 已外置归档 |
| R6 | 计算书要 Word(.docx) 带图件证据 | ✅ 已落实 12-06 | `server/report/docx.js` + `png.js`；入口 `calc-book.docx`；`check-docx` 38/38 |
| R7 | 节点鼠标点选 + 捕捉（CAD 感） | ✅ 已落实（3D）12-06 | `web-v05/src/components/Canvas3D.tsx` 命中球 + 捕捉环 + Shift 两点连杆；2D 端点捕捉未做 |
| R8 | 界面上不许有死占位小字 | ✅ 未检出（旧版核查；新版无同类占位） | 旧 `single-source/` grep = 0（外置区可复查） |
| R9 | 页数/计数/图表数据一律动态 | ⚠️ 部分核实 | `ReaderPage` 动态 glob 页数；卡片按矩阵动态；图表未逐项复核 |
| R10 | 云端能力缺失前端明示，不静默降级 | ✅ 已落实 | `Shell.tsx` `Lamp` 双状态灯 + `kernel.ts` `via` 通道标注 + `/console`「Supabase 云端可达」卡 |
| R11 | 约束四层（读取/分类/实例/抽取后） | ✅ 已落实 12-05 | `intake/document-reader.js` `doc-classifier.js` `instance-store.js`，3 个 check 全过 |
| R12 | 卡片装配 + 一键预填/生成 | ✅ 已落实 12-06 | `cards/build-cards.js` `to-model.js`；`check-cards` 57/57、`check-oneclick` 33/33 |
| R13 | 图纸像素测量（正投影→分轴锚定→回填） | ✅ 已落实 12-06；12-18 旧测试随 single-source 外置归档 | `web-v05/src/services/drawing.ts`（`analyzePage`/`findDrawingPage`，浏览器实测）；旧 `check-drawing` 已移入 `../transmission-tower-out/_repo_cleanup_2026-12-18/tools/` |
| R14 | 功能控制台 + Node 监管兜底（"真调过"可自证，从零到一全链路） | ✅ 已落实 12-16 | `server/audit.js`（JSONL）+ `/api/audit` + 计算响应 `provenance`（`index.js` `withProvenance`）+ `web-v05/src/pages/Console.tsx`（`/console` 全链路卡片 + 审计链）+ `tools/_smoke_newlayout.cjs` 全绿（C-3=26.2354 逐位） |
| R15 | 三维连续色标云图 + 三栏视觉精修 + 手机 375 可用 | ✅ 已落实 12-17（第二阶段含视觉打磨）：自动 fit 85%、管状明暗杆件、√ 拉伸连续色标、变形默认放大 16%、悬停读数/节点拾取、右栏判据/结构树联动画布高亮、右栏不可判定归组总览、手机贴底横条图例、Supabase 探测超时明确态、首屏左栏轻骨架 | `Canvas3D.tsx`（fit/valueToT/高亮）+ `model/color.ts` + `Workbench.tsx` + `index.css`；实测截图 `screenshots/phase2/01..06.png` |
| R16 | 第三阶段：反还原面板修正 + 导出件打磨 | ✅ 已落实 12-18：`tower-understand` 回主树并纳入 `audit-consolidation` + `check-cloud-fallback` 门禁；caveat ② 去对话口吻、④ 仅 assumed[] 存在 `depth_half_mm` 时条件输出并指向 `assumed[i]`、每条 caveat 标来源（规则推导/原文直读/工程假定）；Word 计算书带当前云图（色标图例+真实 min/mid/max）、判据总览/归组、结果出处；V&V 报告页打开/下载完整 HTML 且离线资源随 report.js 输出 | `supabase/functions/tower-understand/index.ts`（`buildStages`/`CAVEAT_SOURCE_LABEL`）+ `web-v05/src/services/report-docx.ts`（`makeCloudMap`/`buildReportDocx`）+ `web-v05/src/phase1/VVPage.tsx` + `server/verify/report.js`（`vv-assets`）+ `server/index.js`（`download=1`）；产物 `screenshots/phase3/calc-book.docx`、`vv-report/vv-report.html`，截图 `screenshots/phase3/before|after-understand.png` |
| R17 | 第四阶段：桌面端交互收拾干净 + 自纠自查（电脑端优先，手机只保证不崩） | ✅ 已落实 12-18：① 左栏折叠按钮放大到 40×40（展开 rail 44px、按钮 43×48）；② 全局命令面板（Ctrl/⌘+K / 顶栏搜索）：可搜页面/功能/参数/构件，回车跳转或定位画布构件，搜不到明确说明；③ 顶栏只留「新建/控制台/搜索/状态灯」，Ribbon 删除「交付」组（交付留在右栏四页签），删无意义的「工作台」按钮；④ 全局隐藏滚动条但保留滚轮/键盘滚动，`html/body/#root` 禁横向溢出，Ribbon 自动折行，窄桌面 1100 无横向滚动；⑤ 反还原 2 节点/1 杆件查明为模型塌缩被照单全收（真实云端文本调用 46/110、输入未截断），前后端加塌缩守卫（<4 节点或 <3 杆件 / blueprint 缺 body / stats 不一致 → 明确失败）；自查顺手修：上传区默认展开、清空→撤销→实算保持拓扑、内置案例 L2 荷载 4/2 不被卡片默认 2/2 覆盖、一键生成空态走内置案例、envelope/buildLattice/Canvas3D 非有限值守卫 | `web-v05/src/components/CommandPalette.tsx` + `components/Dock.tsx` + `components/Ribbon.tsx` + `pages/Workbench.tsx`（`paletteItems`/`resolveNow`/`solveCurrentModel`/`clearModel`/`oneclickCards`）+ `index.css`（滚动条隐藏）+ `services/extract.ts`（`validateUnderstandModel`）+ `supabase/functions/tower-understand/index.ts`（`validateCompiledModel`）+ `model/buildLattice.ts` / `model/envelope.ts` / `components/Canvas3D.tsx`（非有限值守卫）；截图 `screenshots/phase4/01..05.png`、二级页 `page-*.png` |

| R18 | 第五阶段：内核向钉死真干活（不部署/不做仓库整备/不改内核算法/不动视觉风格） | ✅ 已落实 12-18：① 两条上传路径独立入口+分步失败提示+真件实测：计算书/赛题原件（解析→云端抽取→字段与反还原确认→进工作台）与约束文档（读文档→相关性分类→抽约束/参数/判据→落到工作台参数与 criteria_config，卡在哪步明确报步）；② 去单一赛事中心化：案例注册表扫描 `server/data/cases/*`（`case.json` 清单；`builtin-case.js` 变兼容壳）；结构类型配置 `structure-types.json`（tower supported；bridge/building config_only 明示缺失项）；约束 schema/判据集合/单位/截面按类型配置选取；`build-cards.js` 赛题键从装配矩阵动态发现、标签从注册表取；前端 `Workbench`/`Console`/`Shell` 赛事名/单位/判据名/品牌全部走 `/api/meta`；③ 按钮→动作对照表全量核查（全部按钮均有 onClick 且端点实测 200；修 Console 两处真实运行时 bug：`pullRef` 拼写、`setRightDock` 误用；OCR 无输入改如实回能力状态 200；无单一死按钮残留）；④ 离线证据包重写为数据驱动（当前案例 values/load_cases/derived + reference + 内核 + 零依赖 `rerun.js` + manifest 校验，实测解压 `node rerun.js` 全过）；左侧改参数后显式标「参数已改 · 需要重建」+ 第 5 步横幅，右栏「实算」自动按新参数重建并清标 | `server/core/case-registry.js`、`server/core/structure-types.js`、`server/data/reference/structure-types.json`、`server/data/cases/hehai-2026-tower/case.json`、`server/param/constraint-extract.js`、`server/index.js`（`/api/meta` `/api/structure-types` `/api/constraints/extract` `/api/evidence/package.zip`）、`server/export/offline.js`（`buildOfflinePackage`）、`server/cards/build-cards.js`（`discoverContests`/`resolveMeta`）、`web-v05/src/pages/Workbench.tsx`（`handleConstraintFile`/`applyConstraint`/`chooseBuiltin`/`paramsStale`/`uploadSteps`）、`web-v05/src/pages/Console.tsx`、`web-v05/src/phase0/Shell.tsx`、`web-v05/src/services/kernel.ts`（`CriteriaOverrides`）；真件实测：`original.docx` 约束抽取 32 条约束/参数齐全（section_id 留空如实列 unresolved）、离线包 `rerun.js` 全过、无头 Edge 全流程 0 console error |
| R19 | 第六阶段：UI 分级与视觉收口（内核/接口不动，只动呈现；不部署/不做仓库整备） | ✅ 已落实 12-18：① 明确四层规则并落地——主操作大（36–40px 实心 action：实算/按参数生成/落到参数与判据/导出计算书/采用并求解）、分组容器可折叠（左栏 Section 白卡片 + chevron，Dock 可折叠为 44px rail）、参数细节下三角（`details.ui-details`：参数总览/逐条约束/结果出处/反还原假定）、状态与单位小弱化（11–13px faint/sub、等宽数字）；② 统一视觉语言：`index.css` 语义 token + `.ui-btn-*`/`.ui-tone-*`/`.ui-card*`/`.ui-details`；通过/未过/不可判定/警告/中性五态色；左中右三栏边界阴影 + `surface2` 底；`shell.css` 二级页对齐同一套 token 与 48px 顶栏；③ 克制动效：面板/分组/弹层 150–170ms ease-out 透明度+2–6px 位移，云图切换在 `Canvas3D` 内约 160ms 颜色插值，`prefers-reduced-motion` 直接到位；④ 硬要求保持：空工作台 0 个数值输入框、无横向滚动（1440/1280/1100/375 实测 `scrollWidth=clientWidth`）、滚动条隐藏、数字带 provenance、不静默降级；⑤ 自查修正：删除 Ribbon 与左栏折叠重复的「参数」按钮；四路径卡改 1280/1100 2×2、≥1360 四列；`focusParam` 适配默认展开分组（只对 `aria-expanded=false` 点击）；路径/卡片文案去掉「注册表/分步失败提示/criteria_config/towerGen/reference」等内部实现词 | `web-v05/src/index.css`（tokens/.ui-btn-*/.ui-tone-*/.ui-details/.ui-anim-*/`.ui-entry-grid`）、`tailwind.config.js`（caution/undecided/surface2）、`components/Dock.tsx`（自适应宽 min(px,27–28vw)、SVG chevron/panel 图标、边界阴影）、`components/Ribbon.tsx`（图标/命令条）、`components/CommandPalette.tsx`、`components/Canvas3D.tsx`（颜色插值）、`components/ExtractReview.tsx`、`components/DrawingPanel.tsx`、`pages/Workbench.tsx`（`Section`/`NumField`/`Metric`/`Row`/`focusParam`/四路径卡/右栏结果/状态栏）、`phase0/shell.css`（二级页 token 对齐）；截图 `screenshots/phase6/01..08.png`；无头 Edge 自查：初始 0 输入、内置案例实算、判据定位高亮、分组/下三角展开、Dock 折叠展开、Ctrl+K 搜参数回车聚焦、2D/3D、应力云图、1100/1280/1440/375 无横向溢出、0 console error |

| R20 | 第七阶段：三处收口（入口卡/精度/判据自洽）+ 仓库整备（不部署/不推远端） | ✅ 已落实 12-18：① 入口四卡等高（`.ui-entry-grid` 行高 1fr + 卡片 h-full），标题单行（「上传计算书」+ 描述承载「赛题原件」），图标与标题同一 32px 行居中对齐；<1600 两列 2×2、≥1600 四列、≤560 单列（1440/1280/1100/375 无横向溢出）；② 全站显示口径统一：位移/应力/比值固定 3 位、长度/坐标 1 位去尾、力 2 位去尾（前端 `model/format.ts` + 服务端 `report/fmt.js`；Workbench/Canvas3D/report-docx/report.ts/AgentPage/Console/docx.js/calcBook.js 全部接入，0.970/3.417/3.179 不再出现 5 位小数）；③ 内置案例「未过」查清并透明化：L2 4/2 荷载、材料表2（0.8/60/30/6）、包络尺寸与赛题原件逐条核对一致（`values.json#verification`），不是数据错误；C-3 稳定比 3.179 = 纯 Euler 2.118（3 层基准塔控制杆 L=203.1mm、λ=234.521、λc=44.429）× γ_R 1.5；新增 `/api/builtin-cases/:id/criteria-check` 内核实算三级合格性（当前口径 L1 1.344 / L2 3.179 / L3 4.031 均未过，C-2 强度三级通过；敏感性 μ=0.5 时 L1 0.338、L2 0.800 通过、L3 1.013 未过；γ_R=1 时 L1 0.896 通过）；界面 C-3 卡展示口径公式/保守系数/出处/控制杆/分级表/数据核对；案例自带 `criteria_config` 数据驱动（`to-model.js#criteriaConfig` 优先用案例，不再读旧 archive）；不可判定判据展示缺失输入；④ 仓库整备：移除 CODE-WIKI 中真实 VK 与绝对路径（`tools/acceptance-extract-real.cjs`、`_solve_core_smoke.mjs` 改相对路径），旧 single-source 工具/一次性脚本/扫描报告/截图移入外置归档 `../transmission-tower-out/_repo_cleanup_2026-12-18/`；补 `LICENSE`、`.env.example` 能力边界、`.gitignore` 放行 `web-v05/dist`、`package.json` 依赖最小化（esbuild 显式声明、build.mjs 跨平台）；README 加「零、快速开始（三条命令）」与构建产物策略；干净目录（无 node_modules/.env）实测：`check-kernel` 61/61、`check-from-fields` 39/39、`check-cloud-fallback`、`audit-consolidation` 全过，`npm install --offline` + `npm run build` 通过，`node start.js` 打开页面→内置案例→C-3 卡全流程 0 console error；回归 `check-cards` 57/57、`check-oneclick` 33/33、`check-docx` 38/38、`check-reference`、`check-constraint-schema` 30/30、`check-instance-store` 9/9、`check-document-reader` 9/9、`_smoke_newlayout` 全过 | `web-v05/src/pages/Workbench.tsx`（caseCheck/C-3 卡/四卡）、`web-v05/src/index.css`（`.ui-entry-grid`）、`web-v05/src/model/format.ts`、`server/report/fmt.js`、`server/index.js`（`/api/builtin-cases/:id/criteria-check`）、`server/data/cases/hehai-2026-tower/values.json`（`criteria_config`/`verification`）、`server/data/reference/stability_curves.json`（`conservatism`/`conservative_factors`）、`server/cards/to-model.js`（`criteriaConfig`）、`server/core/case-registry.js`；截图 `screenshots/phase7/before-*.png` / `after-*.png`；干净目录证据 `screenshots/phase7/after-clean-dir-*.png` |

| R21 | 第八阶段（收尾）：C-3 改进建议与真实复算 → 仓库提交推送 → 部署覆盖原地址 → 线上评委路径端到端 | ✅ 已落实 12-18：① C-3 维持如实判「未过」，结果卡给改进建议（控制杆/λ/λc/A/I、同一口径三级全过需 I_min ≥ 27.21 mm⁴ 或 L_eff ≤ 107.8 mm、赛题发放截面内无解、建议截面 `box_6x6x0.5` 逐级内核实算）与「按建议改进并复算」（只改截面参数、走结构通道内核重算，γ_R/μ/稳定曲线不动；通过显示当前比值与口径未改，仍不过如实报差值）；② 仓库：`LICENSE`/`README`/`.env.example` 齐备，单主树 + `web-v05/dist` 入库，`.env`/密钥/截图/临时脚本未入库，已推送 GitHub `main`（`62e046c`）；只读托管写盘兼容 `TOWER_WRITE_DIR`（审计/实例仓库/实例读取，本地默认路径不变，`check-instance-store` 9/9）；③ 部署：现有站点 `37mgp9yd9cc09z8tfz7`（FunctionWeb/Node20/port 8000/SPA_FALLBACK=1）覆盖原地址，构建期生成 V&V 报告，部署 `dep_6b24326b9085fb9de5f102fb` 成功；④ 线上 E2E 9 步全过 0 console error：空首屏 0 输入 → 上传真件 `original.docx` 云端抽取 10 字段并采用 → 内置案例实算 + C-3 改进复算 `3x3→box_6x6x0.5` C-3=0.390 通过 → 约束文档抽取 32 条约束/12 项参数并落到参数与判据 → 从零设计 18n/56b 实算 → 导出 Word 312839B → V&V 页与报告打开/下载 → Ctrl+K 搜索 → 1100 宽无横向溢出 | `server/index.js`（`/api/builtin-cases/:id/criteria-check` `improvement`、`solveOne(cfg,lc,planOverride)`、`evalSection`、`ratioAtMu`）、`web-v05/src/pages/Workbench.tsx`（`applyImprovement`/`improveNote`/C-3 卡改进建议块）、`server/audit.js`（`WRITE_DIR`/`AUDIT_DIR`）、`server/intake/instance-store.js`（`instancesBase`/`createInstance`/`listInstances`）、`server/index.js`（`resolveFactsInput`）；线上 `https://37mgp9yd9cc09z8tfz7.traesite.cn`；仓库 `https://github.com/TimeTwinkle/transmission-tower-ai-sim`；截图 `screenshots/phase8/online-01..09.png`、`before|after-improve-1440.png`、`calc-book-online.docx` |

**判定口径**：✅=有证据且浏览器可见；⚠️=部分成立；❌=未做；❓=尚未核实（不许当成已做）；⏹=口径被用户后续决策演进取代（非欠账）。

---

## 10. 最近 5 条有效决策（全量见根 `DECISION-LOG.md`）

0. **2026-12-18** 第八阶段（收尾）：C-3 维持如实判「未过」，结果卡新增改进建议（控制杆/长细比/同一口径三级全过所需 I_min 或 L_eff·μ 阈值、赛题发放截面无解、建议截面逐级实算）与「按建议改进并复算」（只改截面参数并走结构通道内核重算，不改判据阈值；仍不过如实报差值）；仓库提交并推送 GitHub `main`（`62e046c`），只读托管写盘兼容 `TOWER_WRITE_DIR`；部署现有站点 `37mgp9yd9cc09z8tfz7`（FunctionWeb/Node20/port 8000，构建期生成 V&V 报告）；线上评委路径 9 步全过、0 console error。
1. **2026-12-18** 第七阶段三处收口 + 判据自洽 + 仓库整备：入口四卡等高、标题单行、图标标题同排（<1600 两列、≥1600 四列、≤560 单列）；全站显示 3 位小数（位移/应力/比值固定 3 位，长度 1 位、力 2 位去尾），前端 `model/format.ts` 与服务端 `report/fmt.js` 同规则；内置案例「未过」查清为口径 + 基准设计长细比所致（非数据错误）：L2 4/2 与材料表2 核对一致，C-3 3.179 = 纯 Euler 2.118 × γ_R 1.5，界面展示口径公式/保守系数/出处/三级合格性与敏感性（μ=0.5 时 L1/L2 通过）；新增内核实算端点 `/api/builtin-cases/:id/criteria-check`，案例 `criteria_config` 数据驱动；仓库补 LICENSE、README 三条命令/零依赖路径/密钥能力边界、`.env.example`、`web-v05/dist` 入库策略、依赖最小化、旧工具外置归档、绝对路径与 VK 清零；干净目录实测通过。
2. **2026-12-18** 第六阶段 UI 分级与视觉收口：四层规则（主操作 36–40px 实心、分组容器白卡+chevron、参数细节下三角、状态/单位 11–13px 弱化）；语义色五态（通过/未过/不可判定/警告/中性）；左中右边界与 1440/1280/1100 自适应（Dock 宽度 min(px,27–28vw)，入口卡 2×2/四列）；动效 ≤170ms + 云图颜色 ~160ms 插值；二级页 token 对齐；删除 Ribbon 重复「参数」按钮、修正默认展开分组的参数定位、去掉内部实现文案。
3. **2026-12-18** 第五阶段内核向：两条上传路径独立入口（计算书/赛题原件、约束文档）+ 分步失败提示；案例注册表扫描 `server/data/cases/*`（`case.json`）+ 结构类型配置（tower supported / bridge·building config_only，接新类型只加配置）；`build-cards` 赛题键从矩阵动态发现；前端赛事名/单位/判据名/截面/品牌走 `/api/meta`；离线证据包改数据驱动（当前案例+内核+零依赖 `rerun.js`，实测离线复算全过）；左侧改参数显式「参数已改 · 需要重建」且「实算」自动重建；按钮全量核查无死按钮（修 Console `pullRef`/`setRightDock` 两处真 bug）。
4. **2026-12-18** 第四阶段桌面端交互与自查：左栏折叠按钮 40×40；全局命令面板（页面/功能/参数/构件，Ctrl+K，搜不到明确说明）；顶栏只留当前任务，交付移右栏四页签；滚动条隐藏但滚轮/键盘可用、桌面无横向溢出；反还原塌缩守卫（前后端同阈值，明确失败）；内置案例 L2 荷载 4/2 修正、实算保持当前拓扑、非有限坐标守卫。

