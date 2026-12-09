# 单一真源 · 启动说明

> **2026-11-28 视觉与流程重构（当前版本）**：以原「黑黄范式」页面的**功能主体为基准一行不删**（四页共 6108 行），
> 只做三件增量事，通过 `flow.css` / `flow.js` / `flow-bridge.js` 注入，不改动原页面 DOM 与业务逻辑：
> 1. **颜色那一层统一**：去掉黑底荧光绿（含第二段「深色答辩台」覆盖与内联黄/绿/橙卡片），改为浅色专业蓝白 + 暖金强调；设计台画布白底、蓝色格子纸清晰可见（不再是黑底）。
> 2. **排版提级（人性化首屏）**：关键信息不再沉在滚动底部——解读页首屏是两级二选一工作台；设计台右栏 12 个面板分组（总览·结论/建模与调参/证据与复现），结论面板提到右栏最上方首屏可见；侧栏三态折叠/展开/收起。
> 3. **顺序流程**：顶部四页平级切换换成步骤条，按顺序推进、允许回退、禁止跳过解读；两级二选一（演示模式 · 内置示例 ⇄ 真实使用 · 从零设计/复合计算），三条路径输入/过程/输出隔离，全部按钮真实调用本地 Node 内核 `/api/*`。
>
> 原版备份：`back-up/流程重构前_20261128_2145/`（黑黄原件）、`back-up/蓝白骨架版_20261128_2215/`（中途骨架版）。
>
> ---
>
> 本目录是本仓库**唯一的站点真源**。UI 以 Node 黑黄版（site-v2）为基底，整合了蓝白版的工作模式/侧栏折叠与 tower-site-v3 的 Supabase 适配。
> 顶部导航栏的 **「⬢ Node 内核 / ☁ Supabase」** 开关可在两套计算后端间切换，选择记入 `localStorage.tower3d_backend`，刷新保持。
>
> **环境自适应（2026-11-28）**：内核启动时探测两个后端可用性（`window.__ENV__`）——
> - 资料站等纯静态环境探测不到本机 Node 内核 → **自动落到 Supabase**，Node 切换按钮置灰；
> - 本地有 Node server 时默认走 Node，两套都可用；
> - 当前后端不支持的功能按钮（审阅/辅助设计/扫描/数据标定等）自动置灰禁按，鼠标悬浮有说明，避免点击后报错；
> - 只读区（判据库/冻结证据链/生成器）在云端模式返回安全空结构，不再加载即红字。
> 不可用的后端按钮会 `disabled` 并加删除线，点击会被拦截并给出提示。
> **☁ Supabase 是兜底后端，保证永可用**：无论探测成功与否（含网络抖动/超时），按钮都不置灰、可随时切换；本机无 Node 或探测不确定时一律落到 Supabase，确保资料站始终可计算。只有 Node 按钮会按探测结果置灰。

## 目录内容

| 文件 | 作用 |
|---|---|
| `index.html` / `design.html` / `generator.html` / `reader.html` | 四个页面（要求解读 / 三维设计台 / 生成器解剖 / 原件逐页）|
| `backend.js` | 双后端切换内核的独立副本（发布版已内联到各 HTML，此文件仅供 Node server 端调试对照）|
| `workbench.js` / `workbench.css` | 工作台外壳（顶栏 / CAD 工具栏 / 侧栏逐级导航 / 单屏主区 / 状态栏），四页由 `tools/sync-workbench-module.js` 幂等内联 |
| `pages/page-01..12.png` | 赛题原件逐页图 |
| `original.pdf` / `original.docx` | 赛题原件 |
| `vv-report/` | V&V 验证报告页 |

## 一键启动（推荐 · 一个命令）

在**项目根目录**执行：

```powershell
npm start
# 或
node start.js
```

一个进程同时提供静态页面与全部 `/api/*`——**前后端不需要分开启动**。默认 `PORT=8899`、`PUBLIC_DIR=single-source`，服务就绪后自动打开浏览器到流程第一步「要求解读」。四页按顺序步骤条串联（禁止跳过，允许回退）：

**① 要求解读 `/` → ② 三维设计台 `/design.html` → ③ 生成器解剖 `/generator.html` → ④ 原件逐页 `/reader.html`**

首屏先在「① 要求解读」做二选一：**演示模式**（内置示例，四页全解锁、不参与正式判据）或 **真实使用**（从零设计 / 复合计算）。选完路径后逐环节运行，点顶部「下一步」推进。两种入口平等，无强制门禁。

PowerShell / Bash 通用，无需手工设置环境变量。只启动服务、不弹浏览器：

```powershell
$env:NO_BROWSER='1'; node start.js
```

## 两种手动启动方式

### 方式 A：Node 内核模式（完整本地计算，推荐开发时用）

让 Node server 直接以本目录为静态根，后端 API 由同一 server 提供（`/api/solve`、`/api/design/*` 等全部可用）：

```bash
# 在项目根目录
PUBLIC_DIR=single-source PORT=8000 node server/index.js
# Windows PowerShell:
#   $env:PUBLIC_DIR='single-source'; $env:PORT=8000; node server/index.js
```

打开 `http://127.0.0.1:8000/design.html`，顶部开关选 **⬢ Node 内核**。此模式下全部 `/api/*` 接口由本地内核真实计算。

### 方式 B：Supabase 云模式（纯静态，可发布到资料站）

把本目录作为纯静态站点发布（无需 Node server）。顶部开关选 **☁ Supabase**，所有 `/api/*` 经内联 bridge 映射到 Supabase Edge Functions：

- `tower-solve`（health / solve / simulate）— 结构计算
- `tower-read` — 要求解读 LLM
- `tower-extract` — 计算书结构化抽取
- `tower-intake` — 分批读图（待部署确认）
- 全部零密钥直调（`--no-verify-jwt`）

> 说明：审阅/应用建议/自动设计/参数扫描/C-3 冻结证据链/OCR 等高级功能当前仅 Node 内核提供；Supabase 模式下这些按钮**自动置灰禁按**（悬浮说明原因），不再触发报错。只读接口降级为安全空结构，页面正常显示空态。

## 契约原则

页面里所有 `/api/*` 调用保持 **Node 版字段契约不变**。切换后端只改路由前缀，不改任何业务代码——这是 site-v2 源码里预留的设计意图，本真源严格遵循。

## 验收记录

2026-11-28 用 headless Chrome（CDP）实渲染验收：

- 四页全部渲染成功、零 JS 错误、零 `data-page-node-id` 注入脏标记
- 后端开关在四页均存在（2 个按钮）、内核就绪标志 `__BACKEND_READY__`
- Node 模式 `/api/health` 走同源相对路径；Supabase 模式被 bridge 拦截
- 点击切换后 `__BACKEND__` / `localStorage` / 顶栏标签三者联动正确

2026-11-28 环境自适应补充验收（CDP，两场景各隔离 localStorage）：

- 静态无 Node：`__ENV__={node:false,supabase:true}` → 自动落 Supabase、Node 按钮 disabled、5 个 Node-only 按钮置灰 — PASS
- 本地有 Node：`__ENV__={node:true}` → 默认 Node、所有按钮恢复可用 — PASS
- 四页内核均就位（`__BACKEND_READY__` / `__ENV__` / 切换开关全 True）

原始备份：`back-up/整合前_20261128_132135/`；环境改造前备份：`back-up/环境探测改造前_20261128_143048/`

---

## 2026-11-29 整合改造（当前基线 · 后续所有任务以此为准）

### 移除的多余界面

`design.html` 里与 ① 要求解读页重复的旧「来源三选一」全屏遮罩（`#sourceOverlay`）已**物理移除**（DOM / CSS / 旧事件绑定一并删除）。
来源统一由解读页「两级二选一」决定，设计台直接进入三栏，不再弹全屏界面；「更换来源」回到解读页。
保留全部既有设计成果：层级二分法、逐层保证范式、浅色蓝白 + 暖金配色、四步顺序引导、右栏 12 面板分组、左栏状态化折叠工具箱。
资料站历史 HTML 只作内容来源，不覆盖当前 UI。

### Supabase 集中模块与双端切换

| 文件 | 职责 |
|---|---|
| `supabase-adapter.js` | **唯一真源**：集中全部 Supabase 前端函数（v2 契约 / toV2 / 判据兼容 / 结果规范化 / 文件分类 / 8s+重试探测 / 统一路由） |
| 四页 HTML | 由 `node ../tools/sync-supabase-module.js` 内联同一份模块（零外链，资料站静态发布可直接用） |
| `../server/supabase-bridge.js` | Node 侧直接 require 同一份源码 + 读 `.env` 敏感密钥 + 提供 `/api/supabase/*` 代理 |

顶部开关仍为 **⬢ Node 内核 / ☁ Supabase**：
- Node 范式：同源 `/api/*` 本地真实计算；
- Supabase 范式：浏览器零密钥直调 Edge Functions（由集中模块接管 `/api/*` 路由）；
- 另可在 Node 范式下走 `/api/supabase/{config,health,probe,invoke,solve,route}` 服务端代理（用服务端密钥）。

### 密钥分层

- 前端公开（唯一可入库、可写前端）：`SUPABASE_PUBLISHABLE_KEY`（`sb_publishable_*`）
- **严禁入库 / 严禁进前端**（仅存本地 `../.env`，已被 `.gitignore` 排除）：
  `SUPABASE_ANON_KEY`（legacy `sbp_*`，GitHub secret scanning 判定为 PAT）、
  `SUPABASE_SECRET_KEY`（`sb_secret_*`，服务端特权）。前端源码零字面量，由 Node 侧从 `.env` 注入。

改了 `supabase-adapter.js` 后必须重跑同步脚本，保证四页与 Node 侧一致：
`npm run sync:supabase`（在项目根目录执行）。

---

## 2026-11-29 · NODE 强约束层 / Agent AI（当前基线 · UI 形态不变）

本轮**不改任何既有 DOM / 配色 / 流程逻辑**：层级二分法、逐层保证范式、浅色蓝白 + 暖金、
四步顺序引导、右栏 12 面板、左栏 6 张状态化折叠卡全部原样保留。
只在 ① 要求解读页**增量注入一张输出卡片**（`#agConsole`，紧跟首屏工作台之后），
默认即以内置赛题自动给出「计算书分析结果 + 通用范式」，也可上传自己的计算书重新分析。

### 输出卡片包含什么

- **① 计算书分析结果**：来源、结构类型判定、名称项命中 / 覆盖率、取值变化、缺失项（只标缺失不猜值）、
  NODE 内核独立复算的挠度 / 应力 / 质量、六判据通过情况。
- **② 通用范式**：以内置赛题为示例输入归纳的 **6 组 / 46 个名称项**（整体包络与定位尺寸、
  发放材料与杆件截面、荷载工况、连接与锚固、验算判据、结果与用量）。
  形状稳定、名头可变；每项对应尺寸 / 数量 / 重量 / 时间 / 比值等数值要求，取值随赛题变化。
  形状与取值与变化成对保存，**界面不显式标注字母缩写，也不要求逐项列出**。
- **强约束证据条**：真实直接刚度法、三级工况实算、校验门数量、输入契约门拦截项、
  模型声明核对数、Agent 工具链留痕、耗时。

### 前端真源与同步

| 文件 | 职责 |
|---|---|
| `agent-adapter.js` | 薄调用层：只发 `/api/agent/*`，不做任何计算 / 归纳 / 兜底；Supabase 范式下明确提示切回 Node |
| `agent-bridge.js` | 增量 UI：只在解读页渲染卡片，样式复用 `flow.css` 变量，不改既有节点 |
| `../tools/sync-agent-module.js` | 幂等把两份真源内联进四页；`npm run sync:agent`（项目根目录执行） |

改了上述任一真源后**必须重跑** `npm run sync:agent`，否则四页与真源分叉。

### NODE 侧（应用整体是壳子，计算全部在服务端）

`../server/agent/`：`model-provider.js`（OpenAI-compatible 模型接口预留，不绑定实现）、
`vision-provider.js`（近似可向量化解析图片，非仅 OCR，预留）、
`llm-adapter.js`（统一 LLM 通道：云端优先、本地 OpenAI 兼容兜底，`TOWER_LLM_PRIORITY` 可切）、
`paradigm.js`（通用范式归纳）、`constraint.js`（强约束层：三级真实求解 + 六判据 + 输入契约门 +
模型声明核对）、`deepagent.js`（参考 DeepAgents 简单应用的计划 / 工具 / 观察 / 校验循环）、
`service.js`（四个端点，与 `server/index.js` 共用同一份内核）。

**红线**：模型只负责归纳与措辞，任何数值 / 判据结论必须经 NODE 内核实算；
`python_online:false`，不退化成简单脚本分析。模型未配置时不伪造输出，
工具链照常完整执行并如实标注归纳模式。密钥只从本地 `.env` 注入，不下发浏览器。

### 验收

在项目根目录执行 `node tools/verify-agent.js`（能力 / 范式 / 内置与上传赛题 / 四页注入 /
UI 锚点 / 无字母缩写 / 云端模型接线 / 工作台骨架）。改动前备份：`../back-up/Agent强约束改造前_20261129_0235/`。

### 2026-11-29 补记：模型本体在 Supabase 后端

模型**不在本地**，而已在两个云端 Edge Function 中跑通：`tower-read`（赛题要求解读，
大模型驱动、非关键词正则）与 `tower-extract`（计算书结构化识别，实测
`model=agnes-3.0-flash`）。凭据由云端 `system_config` 持有（`llm_api_base` /
`llm_api_key` / `llm_model`），前端不可见、不入库、不回显。

NODE 侧新增 `../server/agent/supabase-llm.js` 作为唯一调用通道：并行调这两个云端 Agent →
`tower-read` 以内置赛题为示例让 AI 自行归纳名称项集合 → `paradigm.reconcile()` 与 Node
冻结骨架对齐；`tower-extract` 抽取当前计算书产出候选主张 → `constraint.verifyClaims()`
逐条与内核实算核对，不一致以实算为准。云端未配置专用多模态模型（`llm_vision_model` 缺），
所以图片仍由 NODE 结构化 / 向量化通道解析，文字并入文本后再送云端，不送图。

`model-provider.js` / `vision-provider.js` 保留为「计算方自研 OpenAI 兼容实现」的可选覆盖 /
兜底通道。前端只改文案与一行云端分析摘要，UI 形态不变。
改动前备份：`../back-up/Supabase模型接线前_20261129_0700/`。

### 2026-11-29 补记：改成工程师工作台，不再下滑翻滚

`index.html` 原为 5333px / 9.4 屏的展示型长卷，业务应用不该这样部署。现改为
**顶栏（46px）+ 可开关 CAD 式工具栏（76px）+ 侧栏逐级导航（200px）+ 单屏主工作区 +
状态栏（26px）**，实测整页高度 **610px ≈ 1 屏**，长内容改为按视图按需呈现、只在主区局部滚动。

- 新增 `workbench.css` / `workbench.js`，四页由 `../tools/sync-workbench-module.js`
  幂等内联（`TOWER-WORKBENCH:START/END`）；改动源码后跑一次同步即可，不要手改内联块。
- `flow.css` 的蓝白颜色层保持不变；原有业务 DOM 与脚本全部保留，只做视图显隐。
- 侧栏是「一级分组 → 二级条目」逐级下钻，顶栏按钮可开关工具栏与侧栏，面包屑随层级更新。
- `design.html` 的 MIDAS 仿真后处理从右栏角落小卡提升为主工作区大画布，一级导航直达。
- 5 套主题（琥珀金 / 青石墨 / 紫暮 / 苔林 / 余烬微光），顶栏「主题」按钮循环切换，偏好存 `localStorage`。
- 入口平等化：**演示模式** / **真实使用** 两个入口，无强制门禁，不设「新手 / 专家」身份分层。
- 验收：`../tools/verify-agent.js` 全 PASS，含工作台骨架与四页内联块断言。
- 备份：`../back-up/工程师工作台改造前_20261129_0855/`。

启动命令：`PUBLIC_DIR=single-source PORT=8000 node server/index.js`（一键启动 `node start.js` 默认 8899）。
