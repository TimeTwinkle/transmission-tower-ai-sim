# 输电塔 AI 辅助设计与仿真建模 · Code Wiki

> 本文档为工程侧代码 Wiki（结构与职责速查），与产品文档 `README.md` 分工：
> `README.md` 写"产品能做什么"，本文件写"代码怎么组织、怎么跑"。
> 维护规则与决策日志见 `AGENTS.md`。

---

## 1. 项目概览

一套面向"输电塔 AI 辅助设计与仿真"的一体化系统，核心能力链路：

```
任务获取（上传计算书/PDF/DOCX/图片/DXF）
  → 信息解读（LLM 抽取 + Node 强约束复算）
  → 信息处理（确定性建塔 + 直接刚度法求解 + 六判据验算）
  → 信息展示（二维/三维可编辑画布 + 判据云图 + Word 计算书导出）
```

三条设计铁律（贯穿全仓库）：

1. **数值一律由 Node/内核实算，LLM 只做编排与归纳**。LLM 输出的每条主张必须经内核交叉验证，最多 3 轮修复重抽，不通过进"未确认清单"，不静默降级、不编造数值。
2. **公式只在服务端**（本地 Node 8899 或 Supabase 云端），前端只 fetch + 渲染。
3. **双端同源**：本地 Node 与 Supabase 云端求解逻辑完全一致，共享 `shared/*.js` 四个契约文件（含 `supabase-adapter.js`，逐字节同步门禁）。

技术栈：Node 18+（内核零第三方计算依赖，纯 JS 实现 PDF/DOCX/ZIP/DOCX 生成器）；唯一 UI = `web-v05/`（Vite + React 18 + TS + Tailwind + Three.js，8899 默认托管，`dist` 入库）；云端 Supabase Edge Functions（Deno）。旧 `single-source/` 已外置归档，不部署、不作为依据。

---

## 2. 仓库目录结构（唯一主树）

2026-12-10 起三路分叉合并为一棵主树，副本全部移入 `_archive/`（只读不部署）。

```text
输电塔AI辅助设计与仿真建模\
├─ package.json / start.js / shim.js        启动入口（main = server/index.js）
├─ server\                                  本地 Node 服务 + 全部计算能力（唯一实现）
│  ├─ index.js                              HTTP 服务（全部 /api/* 路由 + 静态托管，~1700 行）
│  ├─ kernel\                               力学内核（直接刚度法 FEM）
│  ├─ design\                               确定性建塔 / 截面选择 / commit 闭环 / GLB
│  ├─ intake\                               文档读取 L-A / 分类 L-B / 实例仓库（零依赖解析器）
│  ├─ param\                                全参量底座 / L1 抽取上下文 / 反推 / KV 四档
│  ├─ agent\                                LLM 编排 + Node 强约束层
│  ├─ cards\                                约束卡片装配 + 一键生成
│  ├─ verify\                               V&V 8 套验证套件
│  ├─ report\                               计算书（零依赖 OOXML Word / HTML / PNG）
│  ├─ parse\                                文本 → 结构（计算书 / DXF / 映射层）
│  ├─ core\                                 内核派生真源（schema/工况/稳定曲线）
│  ├─ export\                               离线证据包（ZIP + 可重跑脚本）
│  ├─ supabase-bridge.js                   Node 侧云端代理（与前端同一份源码）
│  └─ data\                                 reference / cases / instances / evidence 数据资产
├─ web-v05\                                 产品前端（Vite + React + TS + Three.js）
├─ web-v05\                                 唯一 UI（React SPA，src 源码 + dist 构建产物入库）
├─ shared\                                  双端唯一真源（3 文件，云端副本由脚本同步）
├─ supabase\functions\                      云端 10 个 Edge Functions（部署单元）
├─ tools\                                   校验 / 同步 / 回归脚本（40+）
├─ tower_versions\                          GLB 版本仓（v1..v21 + index.json）
├─ .env / .env.example                      环境变量（密钥只进内存，敏感项不入库）
└─ _archive\                                归档区（只读，不维护不部署）
```

---

## 3. 整体架构

```text
                        ┌──────────────────────────── 前端（双形态） ────────────────────────────┐
                        │  single-source/（多页静态，8899 基准）     web-v05/（React SPA，8910） │
                        │  design.html 画布/Babylon·Three           Workbench 五步向导/画布     │
                        └──────────────┬────────────────────────────────────────┬───────────────┘
                                       │ fetch /api/*（同源）                  │ 直连 Supabase（兜底）
        ┌──────────────────────────────▼───────────────────────────┐           │
        │  server/index.js（Node 单进程：页面 + /api/*）            │   ┌───────▼────────────────┐
        │  ┌──────────┐  ┌───────────┐  ┌─────────┐  ┌─────────┐  │   │ Supabase Edge Functions  │
        │  │ kernel/  │  │ design/   │  │ agent/  │  │ cards/  │  │   │ tower-solve   内核兜底    │
        │  │ engine.js │  │ towerGen  │  │ 强约束层│  │ to-model│  │   │ tower-extract LLM 抽取   │
        │  └────┬─────┘  └─────┬─────┘  └────┬────┘  └────┬────┘  │   │ tower-commit  提交/导出  │
        │       │              │              │            │      │   │ tower-intake/read/… 读取  │
        │  verify/（8 套件）◄──┴──────────────┴────────────┘      │   │ llm-gateway   VK 动态网关  │
        │  report/ parse/ intake/ param/ core/ export/           │   └───────────────────────────┘
        └──────────────────────────────────────────────────────────┘
              shared/{extract-vision-prompt, apply-patch, gltf-export}.js
                    双端逐字同源（sync-cloud-fallback.cjs 门禁）
              supabase/functions/tower-solve/core.mjs = engine.js 构建产物
```

数据资产分层（`server/data/`）：

- `reference/` —— 只放"定义"不放取值：`constraint-schema.json`（47 字段 / 6 判据 / 卡片元定义）、`field-assembly-matrix.json`（47 字段 × 4 赛题装配矩阵）、`criteria_provenance_map.json`（判据国标条文出处）、`loadcases.json` / `materials.json` / `sections.json` / `stability_curves.json` / `geometry_rules.json` / `l3-defaults.json`。
- `cases/hehai-2026-tower/` —— 赛题取值（`values.json`、`load_cases.json` 三级 4/6/12kg、`derived_params.json` 反推产物）；`_external-contests/` 中南/全国/吉林赛题。
- `instances/` —— 动态编号实例仓库（`INS-<时间戳>-<sha8>`，每实例 source.json + constraints.json）。
- `archive/2026-11-30/` —— 冻结结果快照（旧组已归档，API 返回空态不冒充）。

---

## 4. 主要模块职责

### 4.1 server/index.js — HTTP 服务入口

- 单进程同时提供静态页面与 `/api/*`。环境变量：`PORT`（默认 8899；`--web` 为 8910 别名）、`PUBLIC_DIR`（默认 `web-v05/dist`）、`SPA_FALLBACK=1`（SPA 路由回退）、`TOWER_WRITE_DIR`（只读托管时的可写目录）、`TOWER_DEFAULT_VK`（LLM 网关门票，从 `.env` 读取）。
- `loadKernel()`：用临时 `global.window` 沙箱 require `kernel/engine.js` 取 `Engine`，并 `agentService.setKernel()` 让 Agent 层与 HTTP 层共用同一份内核实例。
- 请求体/静态文件上限 30MB，CORS 全开。

主要 `/api/*` 路由分组（完整清单见 §9）：

| 分组 | 路由 | 调用模块 |
|---|---|---|
| 内核/元数据 | `GET /api/health` `/api/schema` `/api/product` `/api/baseline` `/api/template/tower` `/api/requirement/builtin` | `kernel/*` |
| 求解 | `POST /api/solve` `/api/solve/all` `/api/design/simulate` `/api/design/simulate/all` | `kernel.engine` + `topology`（D4 门禁）+ `boundary`（D3）+ `fallback`（E3 话术） |
| 复核线 | `POST /api/verify/composite` `/api/material/suggest` | `verify/composite` + `agent/material-suggest` |
| 读取/抽取 | `POST /api/intake/extract` `/api/intake/read-document`（L-A 统一入口）`/api/intake/ocr` `/api/parse/extract-vision` `/api/parse/pick-section` `/api/parse/cad` `/api/parse/design-book` `/api/parse/map-to-model` | `intake/*` + `agent/llm-adapter` + `design/section-pick` + `parse/*` |
| 卡片/实例 | `GET /api/instances` `POST /api/cards/build` `/api/cards/oneclick` | `cards/*` + `intake/instance-store` |
| 设计台 | `POST /api/design/review` `/api/design/apply` `/api/design/auto` `/api/design/sweep` `/api/design/commit`（+ `GET` 版本仓 + `GET /glb?v=N`） | `design/review` + `design/commit` + `design/gltf-export` |
| 域判定/参量 | `POST /api/domain/judge` `/api/param/kv` `GET /api/param/profiles` `/api/param/library` `/api/case/derived` | `kernel/domain` + `param/*` |
| 生成器/计算书 | `GET /api/generator/plan` `/api/kernel/calc-book[.html/.docx/.csv]` `POST /api/kernel/calc-book` `/api/report/docx` `/api/figure/svg` `/api/combo` | `design/towerGen` + `kernel/trace` + `report/*` + `design/combo` |
| 数据/证据 | `GET /api/data/status` `POST /api/data/ingest` `/api/evidence/frozen` `GET /api/evidence/package.zip` | `data/calibrate` + `export/offline` |
| 代理/Agent | `/api/supabase/{config,health,probe,invoke,solve,route}` `/api/agent/{capabilities,paradigm,analyze,induce,llm}` | `supabase-bridge` + `agent/service` |

未命中 → 静态托管（`PUBLIC_DIR`，`/legacy/` 白名单对照旧版）。

### 4.2 server/kernel/ — 力学内核（L2 战线，唯一计算真身）

| 文件 | 职责 | 关键导出 |
|---|---|---|
| `engine.js` | 唯一力学内核：直接刚度法，6DOF Euler-Bernoulli 空间刚架；`preset=transmission_tower`（四棱台预设塔）或 `generic`（任意杆系）；单元刚度、总刚组装、Kff 约束、杆件内力、C-3 欧拉稳定逐杆验算、六判据、DXF/计算书解析。浏览器/Node 同构，Node 侧经沙箱 require | `solve / solveAll / simulateCanvas / simulateLevels / schema / health / baseline / builtin / templateTower / intakeExtract / parseCad / parseDesignBook / readRequirement`；`_internals` 只读暴露给 trace |
| `topology.js` | D4 网格体检（求解前门禁）：悬空杆 / 孤立子图 / 约束不足（奇异性）/ 刚体模态；硬错拦截、软问题告警 | `checkTopology`、`classifyIssues` |
| `boundary.js` | D3 支座/挂点识别：显式标注 > 几何惯例（最低层=柱脚、最外伸=挂点）> 手填兜底；confidence 分级 | `identifyBoundary`、`roleFromLabel` |
| `grade.js` | F3 结论分级：实算/引用/假定/缺 四强度，多工况取最不利、短板原则 | `gradeConclusion`、`gradeSet` |
| `domain.js` | D1 第 1 层域判定（无 LLM）：字段库别名扫描，≥6 字段 ∧ ≥2 维 → accepted | `judge` |
| `terms.js` | 术语唯一口径（产品定位 / 术语字典 / 判据机制说明 / 禁用措辞） | `PRODUCT`、`TERMS`、`CRITERIA_LABELS` |
| `fallback.js` | E3 求解失败降级话术：奇异性/截面无效/拓扑坏一律"如实说不算" | `onSolveFail`、`FALLBACKS` |
| `trace.js` | 计算书追踪器：逐步调用内核内部函数（荷载→几何→单元刚度→总刚→约束→位移→反力→内力→C-3），与 `Engine.solve` 官方结果逐项校验，对不上抛错拒绝出书 | `buildTrace` |

### 4.3 server/design/ — 建塔几何与构件级设计

| 文件 | 职责 | 关键导出 |
|---|---|---|
| `towerGen.js` | **确定性建塔（几何唯一真源）**：分层 L×bay、四角逐层收分、每层横杆 + 分区 X 双斜、横担在倒数第二层、仅底层固定；拓扑 v1/v2/v3；输出 generic 节点/杆件/柱脚/挂点 + 材料用量核对 | `planTower(query)`、`materialCheck`、`SECTION_LIMITS` |
| `from-fields.js` | **字段→几何唯一口径**（悬挑三套语义的裁决层）：优先级 `(hang_distance−顶宽)/2` > `(arm_total−顶宽)/2` > 仅 arm_overhang（告警）> reference 兜底 | `structureFromFields`、`referenceDefaults`、`presetOverhangFromTopEdge` |
| `section-pick.js` | 截面六判据实算选择：原文 section 单档试算 → 目录序逐个试 → 全败走赛题基准混合规则；三态如实报，不静默 | `buildSectionPick(kernel).getInstance().pick` |
| `combo.js` | ULS/SLS 荷载组合（系数出处 EN 1990 / GB 50068），每行带证据等级；自重 50/50 等效挂点（≤5% 门） | `runCombinations`、`COMBO_DEFS` |
| `commit.js` | 设计台 commit 闭环：applyPatch → 拓扑体检 → 六判据复算 → rejected（版本不动）/ committed（版本+1，GLB 三档色带落盘；云端为版本序列权威源 + 本地补传） | `commit`、`versionsInfo` |
| `review.js` | 构件级校核/建议/辅助设计：逐杆 N/σ/u 利用率 → 分带（0.30/0.85/1.00）→ 建议动作前后对比；截面升降级梯；阈值扫描 | `evaluate`、`applyAction`、`autoDesign`、`thresholdSweep` |
| `gltf-export.js` | Node 侧 GLB 薄壳 + 本地版本仓（几何逻辑全在 `shared/gltf-export.js`） | `saveVersion`、`pendingSyncEntries`、`VER_DIR` |

### 4.4 server/intake/ — 读取层（零依赖解析器）

| 文件 | 职责 | 关键导出 |
|---|---|---|
| `document-reader.js` | **L-A 读取统一入口**：文字层 → OCR → VLM 单实现；中文占比 ≥15% 且 ≥40 字判可用；VLM 未配置如实记 `VLM_NOT_CONFIGURED` 不伪造 | `readDocument`、`textStep`、`ocrStep`、`vlmTranscribe` |
| `doc-classifier.js` | L-B 约束文档判定：`contest_corpus.json` 种子词命中 ≥0.25 | `classifyConstraintDoc` |
| `instance-store.js` | 动态编号实例仓库（幂等，`INS-<时间戳>-<sha8>`） | `createInstance`、`listInstances` |
| `pdf.js` | 零依赖 PDF 文字层（对象表/FlateDecode/ToUnicode CMap；扫描件 `text_layer:false` 如实标注） | `extractPdfText` |
| `office.js` | 零依赖 DOCX（手写 ZIP 中央目录 + zlib） | `extractDocxText` |
| `ocr.js` | 扫描件本地 OCR（tesseract.js + 仓库自带 tessdata 离线复现） | `ocrPdf`、`ocrImage` |
| `doc.js` | 零依赖 .doc（OLE CFB/FIB/CLX 解码） | `extractDocText` |

### 4.5 server/param/ — 全参量底座

| 文件 | 职责 | 关键导出 |
|---|---|---|
| `field-library.js` | 字段定义唯一真源：7 维字段、四类判定、别名/单位/硬区间/证据等级 | `FIELDS`、`classify` |
| `profiles.js` | 五个入口 profile（t1_builtin / t2_upload / r1_review / r2_redesign…），差异只在 packs/必需集/缺省策略 | `profile`、`requiredFor`、`validate` |
| `extract-context.js` | **L1 抽取上下文**：截面目录/材料体系/赛题包络/预计算收分比/工况，注入双端 extract-vision 的 L1 层；换赛题只换数据不动提示词 | `buildExtractContext` |
| `derive-design.js` | 设计变量反推（arm 按 towerGen 顶面边缘口径、层数 n=H/(H−z_arm)；反推不出明说 unable） | `deriveDesignVars` |
| `kv-engine.js` | 35 字段 KV 四档引擎（无 LLM）：L1 原文 / L2 反推 / L3 标准小库（sha256 锁）/ L4 缺·需人工 | `build`、`extractL1` |
| `normalize.js` | 脏 key 清洗 → 别名最长命中 → 量纲换算 → 0.75/0.25 打分裁定（τ 0.62/0.35） | `normalizeKey`、`runRegistry` |
| `constraints.js` | 约束三态判定：op 集合、关系未知一律 undecidable、多工况取最不利 | `makeConstraint`、`judge`、`judgeSet` |
| `l3-defaults.js` | L3 标准小库 + sha256 指纹锁 | `load`、`get` |

### 4.6 server/agent/ — LLM 编排 + Node 强约束层

架构核心：LLM 只出"归纳/措辞/候选"，数值结论必须经 `constraint.js` 的内核实算；声明与实算不一致 → 记 correction，无证据 → unverified 不进结论。

| 文件 | 职责 | 关键导出 |
|---|---|---|
| `service.js` | `/api/agent/*` 五端点统一入口：抽取 → 规划 → 归纳 → 匹配 → 强约束实算；未配模型走确定性基线并打标 | `handle`、`analyze`、`induce`、`setKernel` |
| `deepagent.js` | 通用 tool-loop 编排（plan→act→observe→verify，全程留 trace；工具全是真实 Node 函数） | `createAgent` |
| `constraint.js` | **NODE 强约束层（核心红线）**：主张 → 内核复算 → confirmed/corrected/undecidable | `enforce`、`buildSolveInput`、`verifyClaims` |
| `llm-adapter.js` | 云端/本地 LLM 统一切换（优先级 cloud/local-first/only/auto）；`extractVisionDocument` 供本地视觉抽取 | `extractDocument`、`readRequirement`、`capabilities` |
| `model-provider.js` | OpenAI 兼容模型接口（.env 注入或 `registerProvider`）；未配置显式 `MODEL_NOT_CONFIGURED` | `registerProvider`、`chat` |
| `supabase-llm.js` | 云端模型真身（tower-read/extract/induce/match/verify/read-images）；云端产出一律转"候选主张"交 Node 裁定 | `readRequirement`、`extractDocument`、`induce` |
| `default-llm.js` | 默认 LLM"斜撑"：RSA+AES-GCM 非对称加密入仓（private.pem 绝不入库）；真 key 只在进程内存 | `loadDefault`、`enabled` |
| `repairloop.js` | 修复闭环：corrected 项构造"修复约束"回灌云端重抽（最多 3 轮）；不收敛如实报"差异可能来自原文" | `runRepairLoop` |
| `evidence.js` | 证据管理 + 矛盾裁定（明确约束 > 高置信 > 靠后位置；不裁定标 conflict_unresolved） | `evidenceManage`、`resolveConflict` |
| `source-anchor.js` | 源锚定验证（零 LLM 自评）：主张必须带原文 evidence，归一化子串 + 数字骨架校验，四态 | `verifyAnchors` |
| `paradigm.js` | "考虑范式"归纳：shape（名称项）与 values 分离；AI 归纳必须与 Node 冻结骨架 reconcile | `induce`、`reconcile` |
| `material-suggest.js` | 用材建议 K/V 分工：K（截面梯/悬挑杠杆边界）Node 实算，V（取值）LLM refonly + 实算确认 | `suggest` |
| `vision-provider.js` | 图片解析能力接口（预留），最低档 ocr_only 显式标注 | `registerVisionProvider`、`parse` |
| `env.js` | 零依赖 .env 解析（凭证只进内存不回显） | `ENV`、`str` |

### 4.7 server/cards/ — 卡片装配与一键闭环

| 文件 | 职责 | 关键导出 |
|---|---|---|
| `build-cards.js` | 按 `show_when` 装配矩阵出卡（河海 35 / 中南 16 / 全国 4 / 吉林 5）；推荐值标档位 **DECLARED/STANDARD/DERIVED/ASSUMPTION**；越界标 OUT_OF_RANGE 不静默改值 | `buildCards`、`inferContest`、`CONTESTS` |
| `to-model.js` | 一键闭环：卡片取值 → 设计参数（缺值 reference 兜底标 REFERENCE_DEFAULT）→ `towerGen.planTower` → 内核实算（`solve:false` 只生成） | `oneClick`、`criteriaConfig` |

### 4.8 server/verify/ — V&V 8 套件（`npm run verify`）

| 文件 | 验证层 | 说明 |
|---|---|---|
| `run-all.js` | 入口 | 8 套件独立子进程（超时 10min/套，Python 缺失 SKIP 不冒充；结果必须本次刷新） |
| `benchmarks.js` | 第 1 层封闭解 | B1–B7 解析解（单杆拉伸 δ=FL/EA、悬臂、欧拉临界…）vs 内核实算，带输入哈希 + 容差 |
| `truss-solver.js` | 独立第二求解器 | 铰接 3DOF 空间桁架（与内核 6DOF 刚梁路径完全独立） |
| `tower-crosscheck.js` | 双求解器交叉 | 整塔逐杆轴力/位移偏差 + 整体平衡（轴力组 5% 硬门） |
| `lba.js` / `lba-core.js` | 整体线性屈曲 | 对称三脚架解析解验证 + 整塔全局分岔 λ_sys + 逐杆局部筛查；几何刚度 (N0/L)(G−bbᵀ) + LCG 特征值 |
| `gnia.js` | 几何非线性 | corotational 桁架 + Newton-Raphson + LBA 振型初始缺陷；snap-through / 极限点 |
| `uncertainty.js` | 不确定性传播 | 蒙特卡洛 + Morris 筛选 + FORM/MC β 交叉；输出区间/分带禁二值，确定性种子可复现 |
| `combo-check.js` | ULS/SLS 组合验证 | 线弹性叠加原理、系数规范出处、证据链完整性、自重 ≤5% 门 |
| `calib-check.js` | 标定管线验证 | 曲线回收 E_true、空仓诚实性（uncalibrated）、坏输入显式拒绝 |
| `composite.js` | 复核线比对 | 主张 vs 复算（2% 容差 confirmed/corrected/undecidable） |
| `report.js` | 报告生成 | 从 `results/*-latest.json` 生成自包含 HTML → **`vv-report/`**；只排版不产生新数字 |

### 4.9 server/report/ · server/parse/ · server/core/ · server/export/

| 文件 | 职责 | 关键导出 |
|---|---|---|
| `report/docx.js` | **零依赖 OOXML Word 计算书**（八段 + 图件证据；数值全部来自 trace，文档只排版不计算） | `buildCalcBookDocx` |
| `report/calcBook.js` | trace → 自包含 HTML 计算书（节点位移表/杆件汇总/内力 Top/C-3 逐杆表） | `renderCalcBook` |
| `report/png.js` | 零依赖 PNG 编码（zlib + crc32）+ 塔架侧视正投影 | `encodePng`、`renderTowerProjection` |
| `report/compare.js` | 复核线比对报告（三态 + 越界量 + 最不利排序） | `compareReport` |
| `parse/designBook.js` | 计算书文本 → 逐项抽取 + 证据行（提取多少给多少，绝不编造） | `parseDesignBook` |
| `parse/structureDoc.js` | 文本 → 结构几何 + 判据条款（三态，绝不回退固定模板） | `parseStructureDoc` |
| `parse/cad.js` | DXF 组码 → 节点/杆件（只做几何不猜语义） | `parseDxf` |
| `parse/mapper.js` | 抽取结果 → 内核 generic 请求体（经 `from-fields` 唯一几何口径，缺项标 source=default） | `mapToModel` |
| `core/schema.js` | 冻结常量/截面库/工况/判据（port of schema.py） | `SECTIONS`、`FIXED_ENVELOPE`、`validateInput` |
| `core/loadcases.js` | 工况单一真源（数据驱动，读 `reference/loadcases.json`） | `getCases` |
| `core/case-values.js` | 案例取值读取（取值一律读 cases/，reference 只放定义） | `load` |
| `core/stability.js` | 稳定系数曲线库解析（ready 才给值，pending 回落 Euler 上界并标注） | `resolve` |
| `export/offline.js` | 离线证据包（冻结 JSON + 内核 + rerun.js + manifest sha256，评委断网可复算） | `buildOfflinePackage` |
| `export/zip.js` | 零依赖最小 ZIP 写入器（STORE/DEFLATE） | `buildZip`、`crc32` |
| `supabase-bridge.js` | Node 侧云端代理（**require `shared/supabase-adapter.js` 同一份源码**，杜绝三端分叉）；敏感密钥只进内存不回显 | `handle`、`publicConfig` |

### 4.10 web-v05/ — React 产品前端

**路由**（`src/Root.tsx`，无路由库，按 `location.pathname` 硬切）：

| 路由 | 组件 | 说明 |
|---|---|---|
| `/`（唯一入口，默认） | `pages/Workbench.tsx` | 空工作台：第一屏三路径卡（上传计算书 / 内置案例 / 从零设计），三栏 = 左基础配置 / 中画布 / 右结果；`/entry` 重定向到此，`/design`、`/workbench` 为兼容别名 |
| `/console` | `pages/Console.tsx`（经 `phase0/Shell.tsx`） | 功能控制台（能力卡片 + 原始报文 + provenance + 审计链） |
| `/generator` `/reader` `/vv-report` `/agent` | `phase0/Shell.tsx` 分发 | 生成器解剖 / 赛题逐页 / V&V 报告 / Agent 能力页（二级页，非入口） |

> 2026-12-17 第一阶段收敛：`Tasks.tsx`、`App.tsx`、`Demo.tsx`、`EntryHero/EntryCards/EntryReference/entry-copy`、`RequirementPanel.tsx` 已外置归档 `../transmission-tower-out/_archive/2026-12-17-phase1-收敛/`；内置案例唯一数据源 = `server/core/builtin-case.js`（读 `server/data/cases/hehai-2026-tower/` + `server/data/reference/materials.json`）。

**关键页面/组件**：

- `Workbench.tsx`：进页为空（不预填参数、不自动生成）；第一屏三路径卡（上传计算书 / 内置案例 / 从零设计），三栏 = 左基础配置（分组折叠）/ 中全屏画布 / 右结果（无结果只给指引，有结果挂 provenance 出处）；上传路径 = `runExtract`（云端 tower-extract）→ `ExtractReview` 四列对照 → 采用 → 包络/参数通道实算；内置案例路径读 `GET /api/builtin-cases`（唯一数据源）后调 `/api/cards/oneclick`（显式 L2 荷载 4/2 与基准参数经 seed 传入，不被卡片默认值覆盖）；从零设计空白表单填齐后才允许求解；手改几何 700ms 防抖走 `preset=generic` 结构通道自动实算（`solveCurrentModel`），「实算」在有模型时按当前模型结构通道重算、保持拓扑不变（`resolveNow`），「放弃手改·按参数重新生成」走公式通道（`regenerateFromParams`），dirty 未清前顶栏显式「已手改·未实算」；`clearModel` 清空结构并清掉陈旧结果。
- `components/CommandPalette.tsx`：全局命令面板（顶栏「搜索」或 Ctrl/⌘+K 打开）；`PaletteItem { group: '页面'|'功能'|'参数'|'构件', title, hint?, keywords?, onSelect }`；↑↓/Enter/Esc，搜不到显示可搜类别与示例。
- `components/Dock.tsx` / `components/Ribbon.tsx`：左右停靠栏可拖宽/折叠（折叠 rail 44px，展开态折叠按钮 40×40）；Ribbon 分页命令条（建模/视图/结果）自动折行不横向溢出，主操作「实算」钉右侧；交付导出只在右栏四页签（结论/截面/批量/交付）。
- `index.css`：全局隐藏滚动条但保留滚轮/键盘滚动（`scrollbar-width:none` / `::-webkit-scrollbar` 0 宽）；`html,body,#root` `max-width:100%; overflow-x:hidden`。
- `components/Canvas3D.tsx`（Three.js 可编辑画布，浅色现代底）：杆件实体圆柱、节点可见球 + **独立不可见命中球 15mm**（解决打不中）、悬停琥珀捕捉环 billboard、**Shift+两点连杆**（`onConnect`）、连续工程色标云图（`model/color.ts` 唯一色标：蓝→青→绿→琥珀→红；位移合量/应力用 `valueToT` √ 拉伸并在图例用 `tToValue` 反算真实刻度；分量 = 位移合/UX/UY/UZ/轴力/应力，全部取内核 `sim.nodes`/`sim.bars` 真实值，不造弯矩）、管状 `MeshStandardMaterial` 明暗杆件、相机按投影自动 fit 约 85%（手机 76%）、变形放大（显示层按 `nodeDisp` 偏移，不改模型坐标；默认结果后自动放大到塔高约 16%）、悬停读数 tooltip、节点拾取；`highlightBars/highlightNodes` 供右栏判据与左栏结构树联动画布紫色 x-ray 高亮；`Workbench.tsx` 右下图例（手机贴底单行横条）显示分量/单位/真实 min-mid-max 与放大倍数。
- `components/Canvas2D.tsx`：自研 2D 工程投影（轴测/正视/侧视/俯视），CAD 端点捕捉黄方框，10mm 吸附，`screenToModel` 最小二乘反解。
- `DrawingPanel.tsx` / `services/drawing.ts`：图纸像素测量（黄色连通域 + 分轴锚定，确定性算法，测不出返回 null 绝不编造）。
- `ExtractReview.tsx`：抽取对照表（字段 / 原文证据 / 采用值 / 状态四列，missing/rejected 如实展示）。

**services/ 双通道内核层**：

- `kernel.ts`：**本地 8899 优先，Supabase tower-solve 兜底，状态显式不静默降级**（`detectKernel()` 探测 `/api/health`；`viaBoth()` 响应体带 `via` 标注实算通道；顶栏状态灯三态）。两条请求体通道：`paramBody`（preset=transmission_tower + design_variables）/ `structureBody`（preset=generic + nodes/bars，手改真求解）。
- `extract.ts`：前端解析（JSZip 取 DOCX 正文+内嵌图；pdfjs 文字层 + 2x 栅格，按文字量升序挑 4 页）→ 云端 `tower-extract`（返回体 `{data:{…}}` 必须摊平）；扫描件走本地 `/api/intake/ocr`（tesseract 兜底）；`validateUnderstandModel` 为反还原模型塌缩守卫（<4 节点或 <3 杆件 / blueprint 缺 body / stats 不一致 → 明确失败，拒绝作为结果）。
- `report.ts` / `report-docx.ts`：八段计算书 HTML + 浏览器侧 Word（`Packer.toBlob`；`ImageRun` 必带 `type`；borders 键 `insideHorizontal`）。`makeCloudMap()` 用当前 `sim` 真实值 + 与三维画布同源色标生成当前分量云图（连续色标图例、真实 min/mid/max、√ 拉伸与变形说明），并写入判据总览/已判定逐条/不可判定归组与结果出处（内核指纹/通道/时间）。
- `polyfills.ts`（main.tsx 首位 import）：Map/WeakMap `getOrInsertComputed`（ES2025）6 行兜底——pdfjs v6 裸用该 API 且库内无 polyfill，老浏览器上传 PDF 会炸。

**model/ 通用化层**：`envelope.ts`（包络编译器，每字段带来源 doc/drawing/user/assumption，不写赛题常量）、`buildLattice.ts`（包络 → 格构，4 层=18 节点 56 杆、12 层=64 节点 238 杆）、`ops.ts`（编辑操作，与旧版 patch op 一一对应）、`types.ts`、`color.ts`（热谱着色）。

**工程配置**：dev 端口 5175，`/api` 代理 `127.0.0.1:8899`；构建走 `scripts/build.mjs` 包装（Windows 下 esbuild 常驻子进程竞态，TMP 重定向 `web-v05/.tmp`；`minify:false` 换可构建）；watcher 忽略 `.tmp/`（验收产物落盘曾触发 EBUSY 崩 dev server）。

### 4.11 single-source/ — 已外置归档（不再作为依据）

旧版多页静态前端（`index/design/generator/reader/vv-report` 五页 + 内联 workbench/flow/understand/agent/drawing/tour 等）已于 2026-12-16 外移至 `../transmission-tower-out/single-source/`；不部署、不迭代、不作为依据。需要对照旧版时从外置区取用；当前能力唯一入口见 §4.10 `web-v05/`。

- 仍留在主树并生效的同源资产：`web-v05/src/services/drawing.ts`（图纸像素测量）、`web-v05/src/services/report-docx.ts`（浏览器侧计算书）、`shared/supabase-adapter.js`（双端云端适配）、`server/report/docx.js`（Node 侧计算书）。

### 4.12 supabase/functions/ — 云端 11 个 Edge Functions（部署单元 = 整目录）

| 函数 | 职责 | 要点 |
|---|---|---|
| `tower-solve` | 计算内核兜底（`core.mjs` 209.8KB = engine.js 构建产物） | `solve/simulate/solve-all/health`；节点上限 400 / 杆 1200；省出口带宽**只回判据结果** |
| `tower-understand` | 计算书 → 三维推演反还原（分阶段真实产物 + 确定性编译） | `validateCompiledModel` 模型塌缩守卫（低于 4 节点/3 杆件、blueprint 缺 body、stats 不一致 → HTTP 422 明确失败） |
| `tower-extract` | LLM 视觉抽取 | `{text?, images?, context?, question?}`；`MAX_IMAGES=4`（上游硬限）；返回 design_init/model/material/evidence/unresolved/boundary |
| `tower-commit` | 提交/导出 | applyPatch → 拓扑体检 → 云端复算 → GLB 三档色带上传 Storage `tower-revs`；云端 `system_config.tower_version_seq` 为版本权威源，本地可 `{mode:'sync'}` 补传 |
| `tower-intake` | 文件接收·批量抽取 | 逐页通道（文字页/图片页混合）；整文件只承诺 txt/md/dxf/csv + PDF 文本层 |
| `tower-read` | 赛题要求解读 | 输出 gate/brief/constraints/design_init/boundary 结构化约束 |
| `tower-read-images` | 图片/扫描件识别 | 输出 blocks/tables/geometry/numeric_slots；无 vision 模型 → `VISION_NOT_CONFIGURED` 不伪造 |
| `tower-induce` | 范式归纳 | 归纳"通用输电塔建模赛题"稳定名称项分组（shape + slots） |
| `tower-match` | 名称项匹配 | 逐条到计算书找值，每个取值必须带原文 evidence，找不到留 null 绝不编造 |
| `tower-verify` | 拓扑体检 + LLM 主张核验 | 结构体检不依赖 LLM；主张 confirmed/corrected/undecidable |
| `llm-gateway` | VK 动态网关 | 真 K 关在 Supabase `system_config`，对外只发中转 VK；OpenAI 兼容 `/chat/completions` 透传 |

### 4.13 shared/ — 双端唯一真源（3 文件，禁手改 supabase 副本）

| 文件 | 云端副本位置 | 职责 | 关键导出 |
|---|---|---|---|
| `extract-vision-prompt.js` | `tower-extract/`（整文件同步） | 计算书抽取契约（L0 高阶层 + L1 上下图层；Node require / Deno import 同一份） | `EXTRACT_SCHEMA`、`VISION_RULES`、`buildSystemPrompt` |
| `apply-patch.js` | `tower-commit/`（物理拷贝） | patch 应用 + 拓扑体检（零依赖零 IO；全合法才整体应用） | `applyPatch`、`topologyCheck` |
| `gltf-export.js` | `tower-commit/`（物理拷贝） | 模型 ↔ GLB 无损往返（纯 JS；三档色带；glTF 米制 + extras 保留 mm） | `exportTowerGlb`、`importTowerGlb` |

门禁：`node tools/sync-cloud-fallback.cjs`（字节级复制）+ `node tools/check-cloud-fallback.cjs`（sha256 逐字节校验）。

### 4.14 tools/ — 校验/同步/回归脚本（按 L1–L5 战线分组）

| 战线 | 脚本 | 说明 |
|---|---|---|
| L2 本地内核 | `check-kernel.js`、`_solve_core_smoke.mjs`（`--v1` 走项目契约）、`check-from-fields.cjs`、`check-cards.cjs`、`check-oneclick.cjs`、`check-reference.js`、`check-docx.cjs` | 内核冒烟 / 几何口径防漂移 / 卡片与一键回归 |
| L3 云端内核 | `_solve_cloud_e2e.mjs`、`check-dual-verdict.js` | 云端 E2E（本地/云端数值逐位比对）/ 双后端 commit 判据一致 |
| L4 双端契约 | `sync-cloud-fallback.cjs` + `check-cloud-fallback.cjs`、`push-extract-context.cjs` | shared 逐字同步 + L1 上下文推送云端 system_config |
| L1 UI | `_smoke_newlayout.cjs`（API/静态/审计/基准数值）+ `npm --prefix web-v05 run build` | 前端接线静态回归（防"代码在、页面没接"） |
| L5 数据 | `check-reference.js`、`check-constraint-schema.cjs`、`check-instance-store.cjs`、`check-document-reader.cjs`、`derive-case-params.js`、`extract-field-registry.js`、`verify-normalizer.js` | 阈值口径 / schema 自洽 / 实例仓库 / 读取契约 |
| 主树守门 | `audit-consolidation.cjs` | 唯一主树白名单 / 内核同源（core.mjs 头部 sha）/ 双端逐字节 / 幽灵引用 / 重复度 |
| 真件 E2E | `acceptance-extract-real.cjs` | 真件 PDF/DOCX 全链路验收（design_init 命中评估） |
| 同源生成 | `build-supabase-core.js`（engine.js → core.mjs）、`sync-cloud-fallback.cjs`（shared → 云端副本） | 旧 single-source 四页内联脚本已随目录外置归档（`../transmission-tower-out/_repo_cleanup_2026-12-18/`） |
| 其他 | `build-reference.js`、`gltf-roundtrip.js`（GLB 无损 100% 门禁）、`anchor-stats.js`（LLM 证据 not_found 率统计）、`encrypt-default-llm.js` | 一次性/旧版工具已外置归档 |

### 4.15 根目录入口

| 文件 | 职责 |
|---|---|
| `start.js` | 一键启动：探测 8899 是否已有本服务（health 含 `tower-node-kernel` 才复用）→ spawn `server/index.js` → 轮询就绪 → 自动开浏览器；`--web` 时托管 `web-v05/dist`（8910 + SPA 回退） |
| `shim.js` | 离线内核桥：拦截所有 `/api/*` fetch 用 `window.Engine` 就地回答（纯静态托管下零改动运行原前端；`__OFFLINE_ENGINE__` 标记） |
| `.env` / `.env.example` | 见 §8 环境变量 |
| `tower_versions/` | GLB 版本仓（本地运行产物，git 忽略；云端 Storage `tower-revs` 为权威） |
| `screenshots/` | 各阶段验收截图（phase2..phase7，交付证据，不参与运行） |

---

## 5. 关键函数说明（速查）

| 函数 / 类 | 所在文件 | 签名要点 |
|---|---|---|
| `Engine.solve` | `server/kernel/engine.js` | `solve({preset, design_variables\|structure, material, load_cases, criteria_config})` → 位移/内力/六判据；本地成功响应**无 `ok` 字段**（以 `error` 字段判失败，前端 `viaBoth` 判定口径） |
| `planTower` | `server/design/towerGen.js` | `planTower(query)` → `{plan/solver 网, counts, adjusted, checks}`；`/api/generator/plan` 与一键闭环的几何真源 |
| `structureFromFields` | `server/design/from-fields.js` | 悬挑唯一裁决：`(hang_distance−顶宽)/2` 优先；输出直接喂 planTower |
| `buildTrace` | `server/kernel/trace.js` | 逐步复算 + 与官方 solve 逐项校验，对不上抛错——计算书"数值与过程可追溯"的底座 |
| `commit` | `server/design/commit.js` | 设计台 commit 闭环（patch→体检→复算→版本/GLB） |
| `readDocument` | `server/intake/document-reader.js` | L-A 统一读取：文字层→OCR→VLM，每层每环境一个实现 |
| `buildCards` | `server/cards/build-cards.js` | 装配矩阵出卡 + 四档推荐值标注 |
| `oneClick` | `server/cards/to-model.js` | 卡片 → 三维结构 → 六判据实算（河海实例 20 节点 71 杆，挂点跨度 500） |
| `enforce` / `verifyClaims` | `server/agent/constraint.js` | LLM 主张 → 内核裁定（强约束层核心） |
| `checkTopology` / `identifyBoundary` | `server/kernel/topology.js` / `boundary.js` | 求解前 D4 门禁 / D3 支座识别 |
| `solveTruss3D` | `server/verify/truss-solver.js` | 独立第二求解器（与刚架路径零共享代码） |
| `buildReportHtml` | `web-v05/src/services/report.ts` | 八段计算书 HTML（工作台/演示共用单一模板） |
| `downloadReportDocx` | `web-v05/src/services/report-docx.ts` | 浏览器侧 Word（`Packer.toBlob`，当前云图 + 判据结论 + 结果出处 + 图件证据嵌入） |
| `buildStages` | `supabase/functions/tower-understand/index.ts` | 反还原分阶段产物；每条 caveat 带 `caveat_source_kind/label`（规则推导/原文直读/工程假定），融合 caveat 仅在 `assumed[]` 存在 `depth_half_mm` 时输出并指向 `assumed[i]` |
| `VVPage` | `web-v05/src/phase1/VVPage.tsx` | V&V 页打开/下载完整 HTML；`server/verify/report.js` 随报告复制 `server/verify/vv-assets/_shared`；`/api/vv-report/*?download=1` 附件下载 |
| `detectKernel` / `viaBoth` | `web-v05/src/services/kernel.ts` | 双通道探测与回落（`via` 标注实算通道） |
| `parsePdf` / `parseDocx` / `runExtract` | `web-v05/src/services/extract.ts` | 前端素材采集 + 云端抽取（返回体 `data` 嵌套必须摊平） |
| `analyzePage` / `findDrawingPage` | `web-v05/src/services/drawing.ts` | 黄色连通域 + 分轴锚定（横向 kx / 纵向 ky，比例差 >5% 显式标注） |
| `buildLattice` | `web-v05/src/model/buildLattice.ts` | 包络 → 格构（层数/截面全参数化，零写死数值） |
| `applyPatch` / `topologyCheck` | `shared/apply-patch.js` | 双端同源 patch 应用 + 拓扑体检 |
| `exportTowerGlb` / `importTowerGlb` | `shared/gltf-export.js` | GLB 无损往返（`import(export(s))` 深度相等门禁） |

---

## 6. 依赖关系

### 6.1 包依赖（`package.json`，刻意极简）

- 根目录仅 3 个依赖：`tesseract.js` + `@tesseract.js-data/{chi_sim,eng}`（扫描件本地 OCR）。其余全部零依赖纯 JS 实现（PDF/DOCX/ZIP/DOCX 生成器均手写）。
- `web-v05/`：`three` + `@types/three`、`docx`、`pdfjs-dist`、`jszip`、`react`/`react-dom`；dev：`vite`、`typescript`、`tailwindcss`、`puppeteer-core`（无头验收）、`@napi-rs/canvas`。

### 6.2 模块依赖图（关键跨模块）

```text
engine.js ──(实算)────────► verify/{benchmarks, combo-check, tower-crosscheck}
engine.js ──(沙箱/注入)───► agent/constraint、design/section-pick、cards/to-model、index.js(loadKernel→setKernel)
truss-solver.js ──────────► tower-crosscheck / lba-core / gnia（独立第二解算器）
towerGen.planTower ───────► cards/to-model、/api/generator/plan、/api/figure/svg、server/tools/gen-*
from-fields ──────────────► parse/mapper、agent/constraint（唯一几何口径）
trace.buildTrace ─────────► report/{calcBook, docx}
constraint-schema + field-assembly-matrix + instances ──► cards/build-cards ──► cards/to-model
shared/*.js ──(双端逐字)─► supabase/functions/{tower-extract, tower-commit}
core.mjs = build-supabase-core.js(engine.js) 的构建产物（audit 检查头部 sha 是否落后）
supabase-bridge.js require shared/supabase-adapter.js（Node/前端同一份源码）
data/reference/*.json + cases/values.json ──► extract-context(L1)、case-values、loadcases、stability
```

### 6.3 环境与外部依赖

- **Supabase 项目**：`rivhytrowwwdmdylghvn`（ap-southeast-1）；11 个 Edge Functions 中 `tower-extract` 上游 `MAX_IMAGES=4` 硬限。
- **密钥分层**：`SUPABASE_PUBLISHABLE_KEY`（可入库，`--no-verify-jwt` 零密钥直调）；`SUPABASE_ANON_KEY` / `SUPABASE_SECRET_KEY`（严禁入库，仅 Node 侧从 `.env` 注入内存）；`TOWER_DEFAULT_VK` = `system_config.llm_gateway_key`（默认 LLM 斜撑门票，部署环境注入，不进 .env/仓库）。
- **LLM 通道**：云端 tower-* 为主，`LLM_BASE_URL/LLM_API_KEY`（OpenAI 兼容）为可选本地覆盖通道；`default-llm.js` 斜撑机制（RSA+AES-GCM 加密配置入仓，dynamic 模式在线下发）。

---

## 7. 项目运行方式

### 7.1 本地服务（开发/自验，8899）

```powershell
# 一键启动（自动探测复用、轮询就绪、开浏览器）
npm start            # 等价 node start.js

# 带环境变量的标准启动（AGENTS.md 口径；密钥从本地 .env 读取，严禁写入文档/仓库）
$env:PORT=8899; $env:NO_BROWSER=1; node start.js

# 健康检查
curl -s http://127.0.0.1:8899/api/health
```

### 7.2 React 前端（双模式）

```powershell
node start.js --web    # 8910 托管 web-v05/dist（SPA 回退），需先构建：
npm run build:web      # 等价 npm --prefix web-v05 run build（scripts/build.mjs 包装）

cd web-v05; npm run dev    # 5175 dev server，/api 代理 8899
```

### 7.3 验证（V&V 与回归）

```powershell
npm run verify                            # server/verify/run-all.js（8 套件）
node tools/audit-consolidation.cjs        # 主树守门（内核同源/双端同源/幽灵引用）
node tools/_solve_core_smoke.mjs          # 本地内核回归（--v1 走项目契约）
node tools/_solve_cloud_e2e.mjs           # 云端内核 E2E（数值逐位比对）
node tools/sync-cloud-fallback.cjs        # shared → 云端副本（部署前必跑）
node tools/acceptance-extract-real.cjs    # 真件抽取 E2E
```

**铁律**：任何改动必须声明动的是哪条战线（L1 UI / L2 本地内核 / L3 云端内核 / L4 双端契约 / L5 数据参考）+ 跑了哪条对应回归（§0.2 五条战线表）。

### 7.4 部署

1. **Supabase Edge Functions**：`supabase/functions/<name>/` 整目录为部署单元；部署前必跑 `sync-cloud-fallback.cjs`（shared 副本一致）→ 部署 → `_solve_cloud_e2e.mjs`（health 200 + 数值一致）；`core.mjs` 落后时先 `build-supabase-core.js` 重建。
2. **前端发布（唯一 UI = web-v05）**：`npm --prefix web-v05 run build` → 发布 `web-v05/dist/` + Node 服务（`PUBLIC_DIR=web-v05/dist`，SPA 回退默认开）；`dist` 已入库，离线可直接 `node start.js`。
3. **线上 FunctionWeb**：Node 20 环境，`TOWER_WRITE_DIR` 指向可写目录，`shared/supabase-adapter.js` 必须打进包（server 直接 require）。
4. **离线运行**：无需打包脚本；交付目录自带 `web-v05/dist`，`node start.js` 即可（详见 README §快速开始）。

---

## 8. 环境变量速查（`.env.example`）

| 变量 | 用途 | 备注 |
|---|---|---|
| `PORT` / `HOST` | 服务端口/主机 | 默认 8000/0.0.0.0；开发约定 8899 |
| `SUPABASE_URL` / `SUPABASE_FUNCTIONS_URL` | Supabase 端点 | 项目 `rivhytrowwwdmdylghvn` |
| `SUPABASE_PUBLISHABLE_KEY` | 前端公开密钥 | 可入库；`--no-verify-jwt` 零密钥直调 |
| `SUPABASE_ANON_KEY` / `SUPABASE_SECRET_KEY` | 服务端敏感密钥 | 严禁入库/下发浏览器；仅 Node `setSecretKey()` 注入 |
| `TOWER_DEFAULT_VK` | 默认 LLM 斜撑门票 | `= system_config.llm_gateway_key`，不进 .env/仓库 |
| `TOWER_DEFAULT_LLM` / `_MODE` / `_MODEL` | 默认 LLM 动态模式 | `=1` + `dynamic`：真 K 在云端，本地不落模型密钥 |
| `LLM_BASE_URL` / `LLM_MODEL` / `LLM_API_KEY` | 本地 LLM 覆盖通道 | 仅云端主通道不可用时回退 |
| `LLM_TIMEOUT_MS` / `LLM_MAX_TOKENS` / `LLM_TEMPERATURE` | LLM 参数 | 30000ms / 4096 / 0.2 |
| `LLM_VISION_MODEL` | 多模态通道专用 | 未配置则视觉抽取走 LLM_MODEL |
| `VISION_*` | 图片解析预留 | 当前最低档 ocr_only，显式标注 |
| `TOWER_WRITE_DIR` | 只读托管写目录 | GLB 版本仓落盘 |
| `TOWER_DATA_DIR` | 标定数据仓 | calibrate.js 可写支持 |

---

## 9. 附录：/api/* 完整索引

> 分组与模块见 §4.1 表；此处按调用方视角列出前端实际消费的全部端点。

- **态势灯**：`GET /api/health`、`GET /api/supabase/health`
- **内核元数据**：`GET /api/schema`、`/api/product`、`/api/baseline`、`/api/template/tower`、`/api/requirement/builtin`、`/api/builtin-cases[/:id/text]`、`/api/meta`、`/api/structure-types`、`/api/py/engines`
- **约束文档链路**：`POST /api/constraints/extract`（读文档 → 相关性分类 → 抽约束/参数/判据，分步返回 steps 与失败步）
- **求解**：`POST /api/solve`、`/api/solve/all`、`/api/design/simulate`、`/api/design/simulate/all`
- **读取/抽取**：`POST /api/intake/extract`、`/api/intake/read-document`、`/api/intake/ocr`、`/api/parse/extract-vision`、`/api/parse/pick-section`、`/api/parse/cad`、`/api/parse/design-book`、`/api/parse/map-to-model`
- **卡片/实例**：`GET /api/instances`、`POST /api/cards/build`、`/api/cards/oneclick`
- **设计台**：`POST /api/design/review`、`/api/design/apply`、`/api/design/auto`、`/api/design/sweep`、`/api/design/commit`（GET/POST + `GET /glb?v=N`）
- **域判定/参量**：`POST /api/domain/judge`、`/api/param/kv`；`GET /api/param/profiles`、`/api/param/library?profile=`、`/api/case/derived?case=`
- **生成器/计算书**：`GET /api/generator/plan`、`/api/generator/iteration`、`/api/kernel/calc-book?[.html|.docx|.csv]`、`POST /api/kernel/calc-book`、`/api/report/docx`、`/api/figure/svg?view=`、`/api/combo`
- **数据/证据**：`GET /api/data/status`、`POST /api/data/ingest`、`GET /api/evidence/frozen`、`/api/evidence/package.zip`
- **复核/材料**：`POST /api/verify/composite`、`/api/material/suggest`
- **Agent**：`GET /api/agent/capabilities`、`/api/agent/paradigm`、`POST /api/agent/analyze`、`/api/agent/induce`、`POST /api/agent/llm`
- **云端代理**：`/api/supabase/{config,probe,invoke,solve,route}`
- **V&V**：`GET /api/verify/results`（run-all.js 产物）

---

---

## 10. 2026-12-18 第五阶段：案例注册表 / 结构类型 / 约束文档链路 / 离线包 v2

### 10.1 新增模块与职责

| 模块 | 职责 | 关键导出 |
|---|---|---|
| `server/core/case-registry.js` | 扫描 `server/data/cases/*`（忽略 `_`/`.` 目录），读每案 `case.json` 清单 + values/load_cases/derived/原文；无 `case.json` 的旧目录兼容推导 | `listCases` / `getCase` / `getCaseText` / `listCaseDirs` |
| `server/core/builtin-case.js` | 兼容壳：`CASE_ID` 动态取注册表首案，不再写死 hehai | `CASE_ID` / `CASE_NAME` / `listCases` / `getCase` / `getCaseText` |
| `server/data/reference/structure-types.json` | 结构类型唯一配置：geometry generator / constraint_schema / criteria_set / units / sections_ref / materials_ref / status | 数据文件 |
| `server/core/structure-types.js` | 读结构类型配置；按类型解析约束 schema、判据集合、单位、截面、材料；`assertSupported` 对 `config_only` 明确返回 missing | `load` / `list` / `get` / `summary` / `constraintSchema` / `criteriaDefs` / `units` / `assertSupported` / `meta` |
| `server/param/constraint-extract.js` | 约束文档文本 → 约束对象 + 参数（vars/material/loads）+ 判据阈值（criteria_cfg）；L1 别名扫描 + 算子识别 + 表头/竖排表格配对 + 定向正则；抽不到如实列 unresolved | `extractFromText` / `detectSection` / `parseLoadCases` |
| `server/export/offline.js` | 离线证据包 v2：当前案例 values/load_cases/derived + reference/materials+criteria + kernel/engine.js + 零依赖 `rerun.js` + `manifest.json`（SHA-256 + expected 快照）；`rerun.js` 校验完整性并逐工况复算比对 | `buildOfflinePackage(caseId?)` |
| `server/cards/build-cards.js` | 赛题键从 `field-assembly-matrix.json` 布尔列动态发现；标签从案例注册表取；`resolveMeta` 按 `structure_type` 取约束 schema | `buildCards` / `recommendField` / `discoverContests` |
| `web-v05/src/pages/Workbench.tsx` | 四路径卡（upload/constraint/builtin/design）；`meta` 驱动品牌/单位/判据/截面/案例；上传分步日志 `uploadSteps`；约束上传 `handleConstraintFile`/`applyConstraint`；`paramsStale` 需重建提示与 `resolveNow` 自动重建 | 组件内部 |
| `web-v05/src/services/kernel.ts` | `criteriaConfig(screwCount, overrides)` 支持约束文档抽出的判据阈值并入 `criteria_config` | `CriteriaOverrides` |

### 10.2 接一种新结构类型只加配置（骨架与步骤）

1. 在 `server/data/reference/structure-types.json#types` 加一条：`id` / `label` / `short_label` / `status` / `geometry`（generator、module、preset、design_vars、envelope_ref）/ `constraint_schema` / `criteria_set` / `criteria_ids` / `sections_ref` / `materials_ref` / `units`。
2. 若几何生成器尚未实现：先设 `status: "config_only"` 并在 `missing[]` 写清缺什么；前端会明示「仅配置骨架，不能实算」，`/api/structure-types` 同样返回 `supported:false`（不静默降级）。
3. 实现生成器：在 `server/design/` 新增模块，把 `geometry.module` 指向它、`status` 改 `"supported"`，并在 `criteria_ids` 绑定该类型适用判据（`reference/criteria.json` 或独立判据文件经 `criteria_set` 指向）。
4. 约束 schema 可选独立文件：`constraint_schema` 指向 `reference/xxx-schema.json`；`build-cards` 的 `resolveMeta(rootDir, override, structure_type)` 会按类型取，不写死 tower。
5. 案例侧：在 `server/data/cases/<id>/case.json` 写 `"structure_type": "<新类型 id>"`，前端自动显示对应类型标签与单位；无需改任何前端文案或编译期常量。
6. 文档：在 `README.md` 能力表与本节登记该类型；回归跑 `build` + `check-kernel` + `check-from-fields` + `check-cloud-fallback` + `audit-consolidation`。

### 10.3 数据驱动元信息（`/api/meta`）

`GET /api/meta` 返回：`default_type`、`structure_types[]`（摘要含 supported/missing/units）、`units`、`criteria[]`（id/name/unit）、`default_criteria_ids`、`sections[]`、`cases[]`（来自注册表，含 structure_type/source_dir/has_text/load_cases/design_values）、`default_case_id`。前端 `Workbench`、`Console`、`Shell` 的赛事名、单位、判据名、截面选项、品牌结构名、控制台夹具全部由它取，不再写死。

---

## 11. 2026-12-18 第六阶段：UI 层级规则与视觉令牌

### 11.1 四层语义（唯一口径，改样式前先对照）

| 层级 | 实现 | 用在哪 | 为什么 |
|---|---|---|---|
| 主操作（大、显眼） | `.ui-btn-primary`（40px）/ `.ui-btn-primary-sm`（36px）/ `.ui-btn-soft`（38px），实心 action | 「实算」、按参数生成、落到参数与判据、导出计算书、采用并求解、载入反还原 | 每个上下文只有一个主操作，用户不用猜下一步 |
| 分组容器（可折叠） | 左栏 `Section` 白卡 + chevron（`aria-expanded`）；`Dock` 整栏折叠为 44px rail；入口路径卡 | 左栏结构类型/塔身/截面/材料/荷载/结构树/构造/求解；左右 Dock；右栏结果卡不做折叠（结果必须一眼可见） | 容器是「一组参数/结果」，折叠后只留标题，减少同款小横条 |
| 参数细节（下三角） | `details.ui-details`（▾ 展开 / ▸ 收起，150ms） | 参数总览、逐条约束、结果出处、无原文依据的假定 | 次级信息按需展开，不占主视线 |
| 状态与单位（小、弱化） | 11–13px、`faint/sub`、等宽数字；顶栏/底栏状态灯 12px | 顶栏内核/云端状态、底栏坐标与计数、单位、证据级别、通道/内核指纹、徽标 | 状态是背景信息，不能和参数/结论抢层级 |

### 11.2 视觉令牌与动效（`web-v05/src/index.css`）

- CSS 变量：`--ui-ink/sub/faint/line/line-strong/surface/surface-2/canvas/action/action-hover/action-soft/ok/fail/caution/undecided`；Tailwind 同步 `caution`、`undecided`、`surface2`。
- 语义五态：`.ui-tone-pass`（通过）、`.ui-tone-fail`（未过）、`.ui-tone-undecided`（不可判定）、`.ui-tone-warn`（警告/需人工）、`.ui-tone-neutral`（中性）。
- 动效：`ui-fade-in` / `ui-panel-in` / `ui-section-in` / `ui-dialog-in`，150–170ms `ease-out`，只做透明度与 2–6px 位移；`prefers-reduced-motion` 关闭。
- 云图过渡：`Canvas3D.tsx` 的 tick 循环按 `1-exp(-dt/70)` 把材质颜色插值到 `userData.targetColor`（约 160ms）；重建网格时从 `prevColors` 起步，`prefers-reduced-motion` 直接到位。
- 二级页：`phase0/shell.css` 的 `.v1-app` 变量对齐工作台 token，顶栏 48px；业务页仍走各自布局。

### 11.3 布局自适应

- `Dock.tsx`：宽度 `min(用户宽度, 左 27vw / 右 28vw)`，最大 30vw；1440 → 350/360，1280 → 346/358，1100 → 297/308，中栏保持可用。
- 入口四路径卡：`.ui-entry-grid` 默认 2 列（1280/1100/1440 为 2×2），`@media (min-width: 1600px)` 四列并排（第七阶段由 1360 调到 1600，见 §12）。
- 手机 375：沿用三栏纵向堆叠、画布在上、贴底图例条（`index.css` 媒体查询）。

### 11.4 自查与截图

- 截图：`screenshots/phase6/01-home-1440.png`、`02-left-expanded-1440.png`、`03-results-1440.png`、`04-cloud3d-1440.png`、`05-results-panel-1440.png`、`06-search-1440.png`、`07-narrow-1100.png`、`08-home-1280.png`。
- 交互自查脚本（临时，不入库）：初始 0 数值输入、内置案例实算、判据定位高亮、分组/下三角展开、Dock 折叠展开、Ctrl+K 搜参数回车聚焦、2D/3D、应力云图；1440/1280/1100/375 `scrollWidth=clientWidth`、0 console error。

---

## 12. 2026-12-18 第七阶段：判据口径透明 / 显示精度统一 / 仓库整备

### 12.1 判据口径与分级合格性（内置案例「未过」可解释）

| 模块 | 改动 | 关键符号/端点 |
|---|---|---|
| `server/data/cases/hehai-2026-tower/values.json` | 增 `criteria_config`（γ_m 1.5 / γ_R 1.5 / μ 1.0 / `stability{system:bamboo_custom,method:lambda_c,source}` + 来源说明）与 `verification`（三级荷载、材料表2、几何原文引用 + 截面/层数假定说明） | 数据文件 |
| `server/core/case-registry.js` | 案例对象透出 `criteria_config` / `verification` | `getCase` |
| `server/cards/to-model.js` | `criteriaConfig(rootDir, screwCount, overrides)` 优先用案例自带口径；不再读旧 archive 冻结文件；无案例时回落 `reference/criteria.json#design_factors` + 默认竹材 λc 法并标注来源 | `criteriaConfig` / `oneClick` |
| `server/data/reference/stability_curves.json` | `bamboo_custom` / `timber_gb50005` / `steel_gb50017` 增 `conservatism` 与 `conservative_factors`（说明 λ>λc 时 φ·f_cd=σ_cr/γ_R、μ=1.0 与 γ_R=1.5 的保守来源） | `systems.*` |
| `server/index.js` | 新增 `GET /api/builtin-cases/:id/criteria-check?section=`：用案例几何/材料/口径/三级荷载逐级 `solve` + `simulateCanvas`（最大位移/应力与界面同源），返回每级判据（含 `missing_inputs`）、C-3 明细（λ/λc/φ/σ/σ_cr/r_euler/控制杆）、口径与出处、口径敏感性（μ=0.5 / γ_R=1.0 / 两者）、数据核对；`/api/cards/oneclick` 透传 `case_id` 对应的案例口径 | 端点实现（内联） |
| `web-v05/src/pages/Workbench.tsx` | `chooseBuiltin` 应用案例 `criteria_config`（`criteriaCfgSource='case'`）；`caseCheck` 按当前截面档拉取 criteria-check；右栏 C-3 卡展示结论（非数据错误）、三级表、控制杆、保守度拆分、敏感性、数据核对与出处；不可判定判据列出缺失输入 | `caseCheck` / `caseCurC3` / `caseBasis` |
| `web-v05/src/services/kernel.ts` | `Criterion` 增 `missing_inputs` / `inputs_trace` | 类型 |

**内置案例 C-3 结论（数据驱动实算，非写死）**：L1/L2/L3 荷载与材料表2、包络尺寸均与赛题原文一致 → 数据无误；3 层基准塔控制杆（L=203.1 mm、3×3、λ=234.521、λc=44.429、φ=0.0359）纯 Euler 应力比 2.118，乘 γ_R=1.5 后 3.179；按当前口径 L1 1.344 / L2 3.179 / L3 4.031 均未过，C-2 强度三级通过；μ=0.5 时 L1 0.338、L2 0.800 通过、L3 1.013 未过；γ_R=1.0 时 L1 0.896 通过、L2 2.119 未过。

### 12.2 显示精度唯一口径

| 层 | 文件 | 规则 |
|---|---|---|
| 前端 | `web-v05/src/model/format.ts` | `fmtDisp`/`fmtStress`/`fmtRatio` 固定 3 位；`fmtLen` 1 位去尾；`fmtForce`/`fmtMass`/`fmtMat` 2 位去尾；`fmtPlain` 去尾；`withUnit` |
| 服务端 | `server/report/fmt.js` | 同规则 CommonJS 实现（docx.js / calcBook.js 共用） |
| 接入点 | Workbench、Canvas3D 悬停、report-docx.ts、report.ts、AgentPage、Console 基准文案、docx.js、calcBook.js、check-docx 断言 | 位移/应力/比值 3 位；长度/坐标 1 位；力/质量/材料 2 位 |

### 12.3 入口四卡与仓库整备

- `.ui-entry-grid`：`grid-auto-rows: 1fr` + `align-items: stretch`，卡片 `flex h-full flex-col`；标题 `whitespace-nowrap` 与 32px 图标同一行 `items-center`；标题改「上传计算书」（「赛题原件」移入描述）；断点 <1600 两列、≥1600 四列、≤560 单列。
- 仓库：`LICENSE`（MIT）；README「零、快速开始（三条命令）」+ 有/无密钥能力表 + 构建产物策略（`web-v05/dist` 入库，改 src 后 `npm --prefix web-v05 run build` 重建）；`.env.example` 默认 8899 / `web-v05/dist`；`.gitignore` 放行 `web-v05/dist`、忽略 `.workbuddy/`；`package.json` 3.0.0、依赖最小化（`@napi-rs/canvas`/`@types/three` 归 dev、显式 `esbuild`）；`web-v05/scripts/build.mjs` 改 `node tailwindcss/lib/cli.js` + `node esbuild/bin/esbuild` 跨平台并清理 `.tmp/build`。
- 清理：`CODE-WIKI.md` 真实 VK 删除；`tools/acceptance-extract-real.cjs`、`tools/_solve_core_smoke.mjs` 相对路径；旧 single-source 工具/一次性脚本/扫描报告/工具截图移入 `../transmission-tower-out/_repo_cleanup_2026-12-18/`；`shared/supabase-adapter.js` 注释与 `service` 标签改 `web-v05`（已 sync 云端副本）；`check-document-reader.cjs` 指向 `server/data/cases/hehai-2026-tower/original.docx`。
- 干净目录验证：`%TEMP%\tower-clean-20261218`（无 node_modules/.env）→ `check-kernel` 61/61、`check-from-fields` 39/39、`check-cloud-fallback`、`audit-consolidation` 全过；`npm --prefix web-v05 install --offline` + `npm --prefix web-v05 run build` 通过；`node start.js`（8902）→ 页面 → 内置案例 → C-3 卡，0 console error。截图 `screenshots/phase7/`。

## 13. 2026-12-18 第八阶段：C-3 改进复算 / 只读托管写盘 / 部署与线上 E2E

### 13.1 C-3 改进建议与真实复算

| 模块 | 改动 | 关键符号/端点 |
|---|---|---|
| `server/index.js` | `/api/builtin-cases/:id/criteria-check` 返回 `improvement`：`governing_level`/`level2`/`current_section`/`required`（三级全过 `I_min`、仅 L2、`L_eff_max_mm`、`mu_max`）/`candidates`/`recommended`/`provided_best`/`note`；`solveOne(cfg, lc, planOverride)` 支持候选截面；`evalSection(sec)` 按 `towerGen` + 内核逐级实算候选截面；`ratioAtMu` 补 λ≤λc 分支（否则阈值 null） | `criteria-check` 端点、`solveOne`、`evalSection`、`ratioAtMu` |
| `web-v05/src/pages/Workbench.tsx` | C-3 卡新增「改进建议 · 同一套口径（不改判据阈值）」块（控制杆/要过需要/赛题发放截面/建议截面三级结果）与「按建议改进并复算」；`applyImprovement` 只改截面参数：有模型时保持拓扑/几何/荷载改全部杆件 `section` 后走 `solveCurrentModel`（结构通道），无模型才回落 `run`；通过显示当前 C-3 比值与口径未改，仍不过显示差值/超限百分比；手动切截面/换路径清 `improveNote` | `applyImprovement`、`improveNote`、`caseCheck.improvement` |
| 口径不变 | γ_R / μ / 稳定曲线不改；只改截面参数并重新走内核；发放截面内无解如实展示；建议截面 `box_6x6x0.5` 标注「自设校核档 · 赛题未发放，仅迭代演示」 | 内置案例 L1/L2/L3 C-3：3x3 1.344/3.179/4.031 未过 → box_6x6x0.5 0.164/0.390/0.492 全过 |

### 13.2 只读托管（FunctionWeb）写盘与部署

| 模块 | 改动 | 关键符号/环境变量 |
|---|---|---|
| `server/audit.js` | `TOWER_WRITE_DIR` 存在时审计写 `<dir>/audit/requests.jsonl`，`summary().file` 报 `audit/requests.jsonl`；本地默认仍在 `server/data/audit` | `WRITE_DIR`/`AUDIT_DIR` |
| `server/intake/instance-store.js` | 新增 `instancesBase(rootDir)`：`TOWER_WRITE_DIR` 存在时写 `<dir>/instances`，否则 `rootDir/server/data/instances`；`createInstance`/`listInstances` 共用 | `instancesBase` |
| `server/index.js` | `resolveFactsInput` 通过 `instancesBase(ROOT)` 读实例；本地行为不变 | `resolveFactsInput` |
| 部署包（临时源，不入库） | `server/`（排除 `data/instances`、`data/audit`）+ `shared/` + `web-v05/dist/` + `package.json`/`package-lock.json` + `build.sh`/`run.sh`；`build.sh`：官方 registry `npm ci --omit=dev` → `node server/verify/report.js` → 复制到 `out/`（含 `node_modules`、`vv-report`）→ 产物校验；`run.sh`：`HOST=0.0.0.0`、`PORT=${PORT:-8000}`、`PUBLIC_DIR=web-v05/dist`、`SPA_FALLBACK=1`、`TOWER_WRITE_DIR=${TOWER_WRITE_DIR:-${TMPDIR:-/tmp}}`、`TOWER_DATA_DIR=${TOWER_WRITE_DIR}/tower-data` → `exec node server/index.js` | 站点 `37mgp9yd9cc09z8tfz7`；部署 `dep_6b24326b9085fb9de5f102fb`；URL `https://37mgp9yd9cc09z8tfz7.traesite.cn` |

### 13.3 线上评委路径 E2E（2026-12-18 实测，0 console error）

1. 空首屏：四路径卡齐全、0 个数值输入、无横向溢出。
2. 上传计算书（真件 `original.docx`）：云端抽取 `llm · 字段 10 项` → 字段与反还原确认 → 采用并求解。
3. 内置案例实算：C-3 未过如实（L1 1.344 / L2 3.179 / L3 4.031）+ 改进建议块 + 点击「按建议改进并复算」→ `3x3 → box_6x6x0.5`，C-3 0.390 通过，口径未改。
4. 上传约束文档（真件 `original.docx`）：抽出 32 条约束 / 12 项参数 / 2 项判据阈值 → 落到参数与判据（`section_id` 原文未指定如实列待人工确认）。
5. 从零设计：填全几何/材料/荷载/构造 → 按参数生成实算 18n/56b。
6. 导出 Word：右栏「交付」→ 导出计算书（.docx），下载 312839B（PK 头）。
7. V&V：`/vv-report` 7 套件；`/api/vv-report/vv-report.html` 打开 200；`?download=1` 附件下载 200。
8. 搜索面板：Ctrl+K 打开、搜「截面」有结果、Esc 关闭。
9. 窄窗口 1100：`scrollWidth=clientWidth`（无横向溢出）。

*Wiki 更新日期：2026-12-18（第八阶段）。若与 `AGENTS.md` 决策日志冲突，以 AGENTS.md 为准并同步更新本文件。*
