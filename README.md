# 输电塔 AI 辅助设计与仿真建模

面向「AI+力学」应用案例竞赛的可运行网页作品：把输电塔结构的设计、力学求解、材料用量核对与证据回放，整合进一个单页工作台。

## 两种部署形态（先看这里）

本仓库的 `single-source/` 是**唯一前端真源**（四页 HTML 已把计算内核内联，无需构建）。同一套页面支持两种部署形态，职责互不混淆：

| 形态 | 计算后端 | 怎么跑 | 适用 |
|---|---|---|---|
| **① 本地 Node**（`127.0.0.1`） | 本地 Node 服务 `server/` | clone 后 `node server/index.js`，浏览器开 `http://127.0.0.1:8000/design.html` | 本机开发、离线全量计算、V&V/证据链/生成器等完整功能 |
| **② 公网 Supabase**（静态或动态托管） | Supabase Edge Functions（云端） | 把 `single-source/*.html` 及 `vv-report/` 原样传到任意静态托管即可，**不需要 Node** | 无 CPU / 无 Node 的静态托管，或带 Node 的动态托管；零密钥直调云端求解 |

要点：

- **本地形态**必须起 `server/` 的 Node 服务才有 `/api/*` 计算能力；单看 `file://` 打开的 HTML 不会计算（正常现象）。别的电脑 `git clone` 本仓库后按"快速开始"即可用。
- **公网形态**只依赖 HTML + 内联 JS（计算请求打到内置 Supabase 项目）；本地 `127.0.0.1` 探测不到 Supabase 是**正常预期**，页面会静默走本地 Node，不会误报。
- 切后端只改前端顶部 `Node 内核 / ☁ Supabase` 开关（存 `localStorage.tower3d_backend`），业务字段契约不变。云端入口可用 `window.__SUPABASE_URL__` 覆盖，默认指向本项目已部署的 Supabase Functions。
- 本地有 Node 时 Supabase 探测失败**不提醒**（本地本就走 Node）；公网无 Node 时 Supabase 探测失败会显示角标 + 一次性提示，但按钮仍可按（兜底）。

## 快速开始（形态①：本地 Node）

**前置条件**

- Node.js ≥ 18（`node -v` 确认；无需联网、无需 `npm install`）
- 默认端口 `8000`；可用环境变量 `PORT` 覆盖
- 静态目录默认指向 `single-source/`（单一真源）；可用 `PUBLIC_DIR` 覆盖

**一条命令启动**

```bash
node server/index.js
# 或显式指定静态根：
PUBLIC_DIR=single-source node server/index.js
```

启动后在浏览器打开：

- 主设计台：http://127.0.0.1:8000/design.html
- 生成器 / 选型迭代 / 材料用量核对：http://127.0.0.1:8000/generator.html
- 要求解读工作台：http://127.0.0.1:8000/index.html
- 赛题原文阅读：http://127.0.0.1:8000/reader.html
- V&V 报告：http://127.0.0.1:8000/vv-report/vv-report.html

## 页面地图（2026-11-28 起）

> **单一真源：`single-source/`** —— 本仓库所有前端入口（design/generator/reader/index）已收归到该目录；`site-v2/` 保留为历史托管目录，不再作为线上入口（服务端 `PUBLIC_DIR` 默认指向 `single-source`）。

| 页面 | 线上入口（`single-source/`） | 归档位置 | 备注 |
|---|---|---|---|
| 三维设计台 | `single-source/design.html` | `site-v2/design.html`（已被取代） | 合并基线：来源三选一 overlay + 左配置/中画布/右数据门控 + 三级仿真 |
| 要求解读 | `single-source/index.html` | `site-v2/index.html`（已被取代） | 影子实现已并入 |
| 生成器解剖 | `single-source/generator.html` | `site-v2/generator.html`（已被取代） | 迭代矩阵/材料卡/`/api/generator/*` 用法已并入 design.html 的「批量探索」 |
| 原件逐页 | `single-source/reader.html` | `site-v2/reader.html`（已被取代） | 12 页 1:1 顶部说明保留 |
| V&V 报告 | `single-source/vv-report/vv-report.html` | `site-v2/vv-report/vv-report.html`（已被取代） | 独立报告页 |

> 旧版散点（`tower-site-v3/`、`tower_handoff_20261127/`、仓库根 `design.html/index.html/reader.html`、`site-v2/`）均归档在 `back-up/` 下，不删除。`single-source/` 是**唯一**线上前端；切换数据源（Node/Supabase）只改 `backend.js` 路由前缀，不改任何业务字段契约。

## 复现断言（离线全量核对）

服务启动后可直接下载离线证据包并复算 186 项：

```bash
# 1. 下载离线证据包
curl -O http://127.0.0.1:8000/api/evidence/package.zip
unzip tower-evidence-offline-v3-mat.zip

# 2. 在解压目录执行离线重跑核对（断网、不需要本机起服务）
node rerun.js
```

看到 `[OK] 共 186 项核对全部通过` 即复现成功。

也可以不下载，直接用服务内冻结数据核对：

```bash
curl -s http://127.0.0.1:8000/api/evidence/frozen | node -e "
const d=JSON.parse(require('fs').readFileSync(0,'utf8'));
console.log('冻结组:', d.frozen_group, '| 核对项:', d.checks, '| 结果:', d.status);
"
```

## 页面作用

| 页面 | 作用 | 本地入口 |
|---|---|---|
| [index.html](single-source/index.html) | 要求解读：把赛题/自定义文本解析为量化约束、判据、结论门，并跳转到设计台 | http://127.0.0.1:8000/index.html |
| [design.html](single-source/design.html) | 主设计台：三维网格、计算书、V&V 验证、冻结快照/离线包下载、材料用量核对 | http://127.0.0.1:8000/design.html |
| [generator.html](single-source/generator.html) | 生成器：v1/v2/v3 拓扑 × 8 截面 × 3 工况的选型迭代矩阵、赛题包络内最小方案、材料卡 | http://127.0.0.1:8000/generator.html |
| [reader.html](single-source/reader.html) | 赛题原件逐页内嵌（docx 转 HTML 渲染） | http://127.0.0.1:8000/reader.html |

## 目录说明

```
.
├── server/                  # Node 计算服务（唯一计算真身）
│   ├── index.js             # HTTP 入口：静态托管 + API
│   ├── kernel/              # 计算内核（engine.js、trace.js 等）
│   ├── design/              # 生成器（towerGen.js、combo.js、review.js）
│   ├── report/              # 计算书渲染（calcBook.js）
│   ├── export/              # 离线证据包（offline.js、zip.js）
│   ├── tools/               # 数据生成工具（gen-material.js、gen-iteration.js 等）
│   └── data/                # 冻结参数、求解结果、证据 JSON
├── single-source/           # 唯一前端真源（两形态共用，四页已内联计算内核）
│   ├── index.html           # 要求解读工作台
│   ├── design.html          # 主设计台
│   ├── generator.html       # 生成器 / 选型迭代 / 材料用量
│   ├── reader.html          # 赛题原文阅读器
│   ├── backend.js           # 双后端路由内核独立副本（发布版已内联到各 HTML）
│   ├── vv-report/           # 独立 V&V 报告页
│   └── pages/               # 赛题原件逐页图
├── original.docx            # 赛题原件
├── original.pdf             # 赛题原件 PDF 版
├── package.json             # 启动脚本与包信息
└── README.md                # 本文件
```

## 可选依赖 / 限制

- **不需要** `npm install`：项目零外部依赖，所有依赖通过 `require` 本地模块提供。
- **不需要** 数据库：计算结果以 JSON 形式固化在 `server/data/`，服务重启后仍可读取。
- **不需要** 前端构建：页面为纯 HTML/CSS/JS，由服务直接静态托管。
- **需要** 本地可访问端口：默认 `8000`，若被占用请设置 `PORT` 后重启。

## 与静态分享包的区别（两形态对照）

把 `single-source/*.html` 单独用 `file://` 打开时，本地 Node 形态会因拿不到 `/api/*` 而报"服务未连接"——这是正常的，计算发生在 `server/` 内。按形态区分：

- **形态①本地**：必须 `node server/index.js` 起服务后访问 `http://127.0.0.1:8000/...`；离线证据包（`server/data/evidence/evidence_snapshot.json` + 离线 zip）提供断网复算能力，但不替代本地服务。
- **形态②公网**：把 HTML + 内联 JS 原样传到静态托管，页面自动探测到"无本地 Node"→ 切到 Supabase 云端计算，无需任何本地服务。V&V/证据链/生成器等 Node-only 功能在该形态下自动置灰（提示切回本地 Node 用）。

## 关键数字与证据入口

- 冻结组（当前）：`criteria_frozen_genmesh_v3_mat.json` — 44/173 网格，混合截面 `3x3 / 6x1 / 2x2`
- 离线证据包：`server/export/offline.js` 生成，含 `rerun.js` 可离线复算 186 项
- 材料用量核对：`server/data/result/gen_material.json`（赛题表 1 包络内最小方案）
- AI 出错档案：`server/data/evidence/ai_error_timeline.json`

## 一键可运行包（评委分发用）

如需把整个项目打包给评委，使用仓库根目录脚本：

```bash
node tools/make-runnable-zip.js
```

脚本会生成 `dist/transmission-tower-runnable.zip`（含 `server/`、`site-v2/`、`package.json`、本 README、`original.docx`）。评委解压后执行 `node server/index.js` 即可运行。

---

## 2026-11-29 整合改造：单一主 UI + Node/Supabase 双端接管

> 本轮结果作为后续所有任务的基础。改造备份：`back-up/整合改造前_20261129_0050/`。

### 1. 前端收敛（移除多余界面）

以工程量更大、迭代更久的 `single-source/` **深度迭代主 UI 为唯一基准**，完整保留：
**层级二分法**（解读页两级二选一）、**逐层保证范式**、**浅色专业蓝白 + 暖金配色**、**四步顺序引导流程**。

移除 `design.html` 中与解读页功能重复的旧「来源三选一」全屏遮罩（`#sourceOverlay` 及其 DOM/CSS/绑定）：
来源统一在 ① 要求解读页决定，设计台不再弹任何全屏界面；「更换来源」回到第一步重新二选一。
资料站 `archive/_pulled_from_site/static_v2/`、`site-v2/`、仓库根旧三页等历史 HTML **只作为内容来源归档**，
绝不用它们覆盖当前 UI 的设计成果，也不再作为线上入口。

### 2. Supabase 逻辑集中 + 三端同源

`single-source/supabase-adapter.js` 是**唯一真源**，集中了迁移自资料站「输电塔」文件夹的全部 Supabase 前端逻辑：

- v2 数据驱动契约 `toV2()`：`design_variables→design_basis`、臂长补全、判据外部注入、`material`/`custom_loads` 补全
- v22 `withCriteriaCompat()`：顶层 `criteria[]` ↔ `criteria_config.criteria[]` 双向兼容
- tower-read v8 结果规范化：主键铺顶层 + `constraints.dims.*` → `{items,count}`
- tower-intake 文件分类整文件通道：DXF/文本浏览器直读（**绝不进 OCR**）、PDF/DOCX 走 `file_base64`、图片走逐页通道
- `tower-parse-cad` 直连、`tower-extract` 规则+LLM 兜底、`map-to-model` 完整覆盖率契约
- health 探测 **8s 超时 + 900ms 后重试一次**，消除跨境抖动导致的「云端未连通」误报
- 统一 `supaRoute()`：保持 Node `/api/*` 字段契约不变

四页 HTML 由 `node tools/sync-supabase-module.js` 内联同步（幂等、零外链，适配资料站静态发布）；
`server/supabase-bridge.js` **直接 require 同一份源码** → 前端四页 / 独立模块 / Node 服务端物理同源，杜绝三端行为分叉。

### 3. 双端切换

| 范式 | 计算路径 | 密钥 |
|---|---|---|
| ⬢ Node 本地内核 | 同源 `/api/*`，本地真实计算 | 无需 |
| ☁ Supabase 前端直调 | 浏览器 → Edge Functions | 零密钥（`--no-verify-jwt`）或前端公开 publishable/anon |
| ☁ Supabase Node 服务端代理 | `/api/supabase/*` → Edge Functions | 服务端 `.env` 敏感密钥，不下发浏览器 |

新增 Node 端点：`GET /api/supabase/config|health|probe`、`POST /api/supabase/invoke|solve|route`。

### 4. 密钥分层（强制）

- **前端公开密钥**（可入库、可写前端，受网关/RLS 约束）：仅 `SUPABASE_PUBLISHABLE_KEY`（`sb_publishable_*`）。
- **严禁入库**（只放本地 `.env`，`.gitignore` 已排除）：
  `SUPABASE_ANON_KEY`（legacy `sbp_*` —— 实测被 GitHub secret scanning 判定为
  **Supabase Personal Access Token**，含它的提交会被 Push Protection 拒绝）与
  `SUPABASE_SECRET_KEY`（`sb_secret_*`，服务端特权密钥）。
  前端源码与四页 HTML 中零字面量；`server/supabase-bridge.js` 从 `.env` 注入进程内存。
  `/api/supabase/config` 只回显 publishable 真值，后两者仅回显占位符。
- 项目：`personal-workbench` / ref `rivhytrowwwdmdylghvn` / 区域 `ap-southeast-1`。
- 配置模板见 `.env.example`（含前端公开密钥；敏感密钥仅留空占位）。

### 5. 复现与回滚

```bash
node tools/sync-supabase-module.js        # 或 npm run sync:supabase
node tools/apply_consolidation_20261129.js  # 遮罩移除补丁（已执行，脚本保留作留痕）
```

回滚：把 `back-up/整合改造前_20261129_0050/` 内对应文件复制回原路径即可。

---

## 2026-11-29 · 应用重心下沉到 NODE 核心逻辑（Agent AI / 强约束层）

本轮在**保持现有 UI 形态完全不变**的前提下，把应用重心推进到本地 NODE：应用整体是壳子，
NODE 计算作为强约束层，约束大模型分析上传的计算书，绝不退化成简单文本 / Python 分析。
四页只在 ① 要求解读页增量注入一张输出卡片（配色层、四步流程、右栏 12 面板、左栏 6 折叠卡均原样保留）。

### 架构（全部真实 Node 函数，零第三方依赖）

| 层 | 文件 | 职责 |
|---|---|---|
| 模型能力接口（预留） | `server/agent/model-provider.js` | 只认 OpenAI-compatible `/chat/completions`，不绑定任何厂商 / 模型；支持 `registerProvider(name, impl)` 注入计算方自研模型。未配置显式返回 `MODEL_NOT_CONFIGURED`，**绝不伪造输出** |
| 图片解析接口（预留） | `server/agent/vision-provider.js` | 非仅 OCR：目标输出版面块 / 表格 / 几何图元 / 数值槽位 + 稠密向量；OCR 仅作最低档兜底并明确标注。当前模型非多模态，能力预留待计算方接入 |
| 通用范式归纳 | `server/agent/paradigm.js` | 以内置赛题为示例输入，AI 自行归纳通用输电塔建模赛题的考虑范式：**6 组 / 46 个名称项**，名头可变但名称集合稳定；每项对应尺寸 / 数量 / 重量 / 时间 / 比值等数值要求，取值随赛题变化。形状与取值与变化成对保存，界面不显式标注字母缩写，不要求逐项列出 |
| **强约束层** | `server/agent/constraint.js` | 输入契约门（越界抽取值回退冻结值）→ 三级工况 `kernel.solve()` 真实直接刚度法 → 六判据逐杆验算 → `planTower()` 生成 / 排料 / 几何一致性 → 模型声明逐条核对（confirmed / corrected / unverified）→ 无实算证据的结论不进入输出 |
| 通用编排 | `server/agent/deepagent.js` | 参考 DeepAgents 简单应用：system prompt + 计划 + 可插拔真实 Node 工具链 + 计划/行动/观察/校验循环 + 留痕 trace；模型未配置时按 Node 既定顺序完整执行 |
| 编排入口 | `server/agent/service.js` | `capabilities / paradigm / analyze / induce` 四个端点；与 `server/index.js` **共用同一份已加载内核**（`setKernel`），避免重复加载 |
| 前端集中模块 | `single-source/agent-adapter.js` | 薄调用层，只发 `/api/agent/*`，不做任何计算 / 归纳 / 兜底；Supabase 范式下显式提示切回 Node，不静默失败 |
| 增量 UI | `single-source/agent-bridge.js` | 只在解读页注入输出卡片：① 计算书分析结果 ② 通用范式 + 强约束证据；默认即以内置赛题自动出结果 |
| 同步 / 验收 | `tools/sync-agent-module.js`、`tools/verify-agent.js` | 幂等内联四页（含端点契约校验 + 全量脚本编译）；34 项 HTTP / 静态验收 |

### 关键约束

- **让 NODE 真正执行函数**：三级工况求解、判据、排料、要求解读全在 `server/kernel/engine.js` 与
  `server/design/towerGen.js` 内实算；`python_online:false`，Python 内核仅离线数值对照。
- **模型只归纳措辞与候选**：任何尺寸 / 数量 / 重量 / 判据结论必须经强约束层复算；模型声明与实算不一致
  以实算为准并记 `correction`，无对应实算结果标 `unverified` 不进结论。
- **覆盖内置 + 用户上传**：`use_builtin` / 粘贴文本 / `.pdf .doc .docx .txt .md .dxf` 文件（Node 侧解析）/
  图片页（能力预留）；同一稳定名称集合自动比对，缺失项只标缺失、不填 0、不猜值。
- **能力配置**：`.env.example` 新增 `LLM_*` / `VISION_*` 空占位；真实密钥只存本地 `.env`（已被
  `.gitignore` 排除），不写源码、不回显、不下发浏览器。

### 新增 API

```
GET  /api/agent/capabilities   能力状态（只回显是否配置，不回显密钥）
GET  /api/agent/paradigm        以内置赛题为示例归纳的通用范式
POST /api/agent/analyze        {text? | filename+base64? | use_builtin?, images?} → 分析结果 + 通用范式 + 强约束证据
POST /api/agent/induce          {text?} → 以给定样本归纳范式
```

### 复现 / 验收 / 回滚

```bash
npm run sync:agent          # 改前端真源后重跑，幂等内联四页
node tools/verify-agent.js  # 34 项验收（服务就绪 → 能力 → 范式 → 内置/上传赛题 → 四页 → UI 锚点）
```

改动前备份：`back-up/Agent强约束改造前_20261129_0235/`（9 文件）。

---

## 2026-11-29 补记：模型本体在 Supabase 后端（接线纠错）

上一版把模型能力描述为「本地预留、待计算方导入」，**这是漏接**。`personal-workbench`
（ref `rivhytrowwwdmdylghvn`）里模型早已就位：

| 云端 Edge Function | 角色 | 实测 |
|---|---|---|
| `tower-read` | 大模型驱动的赛题要求解读 Agent（非关键词正则） | `source=llm`、`gate.verdict=accepted`、12 条约束 / 5 条判据 |
| `tower-extract` | 计算书 / CAD 结构化识别 Agent | `source=llm`、`model=agnes-3.0-flash`、`design_basis` / `material` / `reported_results` / `evidence` |

模型凭据由云端 `system_config` 持有（`llm_api_base` / `llm_api_key` / `llm_model`），
**前端不可见、不入库、不回显**；`llm_vision_model` 未配置 → 当前模型并非多模态。

### 接线后的真实链路

```
上传计算书 / 内置赛题
  → NODE 侧文件解析 + 图片结构化 / 向量化（版面块 → 表格 → 几何图元 → 数值槽位，文字并入文本）
  → 并行调用 Supabase 后端：
       tower-read    解读内置赛题 → AI 自行归纳的名称项集合
       tower-extract 抽取当前计算书 → 候选数值主张
  → paradigm.reconcile()：云端归纳项与 Node 冻结骨架对齐（映射 / 候选 / 骨架补回）
  → constraint.verifyClaims()：每条模型主张与内核实算逐条核对（confirmed / corrected / unverified）
  → 输出：计算书分析结果 + 通用范式 + 强约束证据
```

- 新增 `server/agent/supabase-llm.js`：复用 `server/supabase-bridge.js` 的同一份 adapter 与进程内
  密钥注入，含 90s 超时、内置赛题解读缓存、`data` / 顶层双形态兼容；不含任何模型密钥。
- `server/agent/paradigm.js` 的 `induce()` 新增 `cloudInduced` 注入通道，仍走原有 `reconcile()`，
  不绕过强约束。`server/agent/service.js` 把两个云端调用作为 DeepAgents 工具步骤纳入 trace。
- `model-provider.js` / `vision-provider.js` 保留为「计算方自研 OpenAI 兼容实现」的可选覆盖 /
  兜底通道，未配置时不伪造输出。
- 实测强约束生效：云端主张 `deflection_mm=0` → NODE 实算 `0.43984`（`corrected`），
  `screw_count=8` → 实算 `6`（`corrected`）；范式归纳 `induction_mode=llm_induced_verified`。
- 新增回显字段：`capabilities.model_location` / `cloud_model`、`analysis.cloud_analysis`、
  `capabilities.model_claims.provider=supabase/tower-extract`。
- 前端只改文案与一行云端分析摘要，UI 形态（层级二分法 / 逐层保证 / 配色 / 四步流程 /
  右栏 12 面板 / 左栏 6 折叠卡）不变。
- 改动前备份：`back-up/Supabase模型接线前_20261129_0700/`（12 文件）。

## 2026-11-29 工程师工作台：终结 index.html 长滚动战线

**病根**：8899 部署的是 `single-source/index.html`，改造前在 1194×570 视口下文档高
**5333px ≈ 9.4 屏**，关键资料卡藏在 3100px 之后，Agent 输出区独占 2493px ≈ 4.4 屏。
这是展示型长卷，不是业务应用。

**交付形态**（`single-source/workbench.css` + `single-source/workbench.js`）：

| 部件 | 高度 / 宽度 | 作用 |
| --- | --- | --- |
| `.wb-top` 顶栏 | 46px | 项目标识、四页顺序流程、面包屑、后端状态 |
| `.wb-ribbon` CAD 式工具栏 | 76px | 一级工具组，**顶栏按钮可开可关**（`wb-shell-ribbon-off`） |
| `.wb-side` 侧边栏 | 246px | 逐级导航：4 个一级分组 → 9 个二级条目，默认只展开当前层 |
| `.wb-stage` 主工作区 | 950px 宽 | 单屏呈现当前视图，**长内容只在主区局部滚动** |
| `.wb-status` 状态栏 | 26px | 后端 / 模型 / 连接 / 时间 |

- 实测改造后 `document.documentElement.scrollHeight = 610px`，即**正好 1 屏**，整页不再下滑。
- 蓝白颜色层不动：`flow.css` 的 `--bg:#f4f6f9` / `--brand:#0b4f8a` 仍是唯一真源；
  `workbench.css` 只加骨架，不改业务配色。
- **业务 DOM 与脚本一个不删**：只把原主容器搬进 `.wb-stage`，按 `data-wb-view` 做视图显隐；
  `flow-bridge` / `agent-bridge` 后续动态注入的节点由 `MutationObserver` 持续归入视图。
- MIDAS 仿真后处理：从 `design.html:875` 右栏 336px 里的 626×461 角落小卡，
  提升为一级导航直达的主区大画布（`body.wb-sim` → `#wbSimStage`）。
- 通用幂等模块 `tools/sync-workbench-module.js`：四页共用同一套 CSS/JS 内联块
  `TOWER-WORKBENCH:START/END`，按 `data-page` 配置导航树；复跑字节数严格一致。

**同步脚本两处硬坑（务必保留）**：
1. 用 `String.replace('</body>', block)` 插内联块时，JS 源码里的 `$$` 会被当成替换模式
   特殊符号吞掉，导致 `$` 辅助函数被覆盖、`init()` 首行守卫误判退出 →
   **必须用函数式替换** `s.replace('</body>', function () { return block + '\n\n</body>'; })`。
2. 各页主容器不同：`index.html` 是 `.wrap`、`design.html` 是 `.workspace`、
   `generator.html` / `reader.html` 是 `main.layout`；只认 `.wrap` 会漏搬且误抓顶栏内同名容器。
   统一给搬入节点打 `.wb-main-node` 标记后再做显隐。

**验收**：`tools/verify-agent.js` 扩到 **58 项全 PASS**（新增工作台骨架、MIDAS 大画布、
四页内联块、业务 DOM 保留等 11 项）；CDP 实测 610px / 4 组 9 叶 / 工具栏与侧栏开关生效 /
面包屑逐级更新 / 控制台零错误。
改动前备份：`back-up/工程师工作台改造前_20261129_0855/`（四页 + `flow.css`）。

> 8899 服务由用户自行启动：`PUBLIC_DIR=single-source PORT=8899 node server/index.js`
> （PowerShell：`$env:PUBLIC_DIR='single-source'; $env:PORT=8899; node server/index.js`）。
> 本轮用户取消了后台服务进程，未代为重启。

- **双端切换入口收编**：`backend.js` 动态创建的 `#backendSeg`（Node / Supabase 切换）原本挂在旧
  `.topbar`，工作台为压成单屏隐藏旧顶栏后该入口会消失。`workbench.js` 的 `adoptBackendSeg()`
  把它搬进 `.wb-top-actions`（事件委托绑在 `document` 上，移动不影响点击；`ensureSeg()` 按 id
  复用不会重建），`workbench.css` 统一蓝白配色。`tools/verify-agent.js` 增 2 条静态断言（共 60 项）。
- 该回归是在回查「资料站 Supabase 逻辑对接」时发现的：对接本身完好（四页内联块 +
  Node 同源 require 都在），坏的只是工作台改造后切换入口的可见性。
