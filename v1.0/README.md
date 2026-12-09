# 输电塔 AI 辅助设计与仿真建模

> 参赛作品 ·「AI + 力学」应用案例竞赛
> 作品形态：可运行网页工作台（本地全量计算 + 云端兜底内核）
> 在线展示：<https://37mgp9yd9cc09z8tfz7.traesite.cn> ｜ 本地复现：<http://127.0.0.1:8000/design.html>
> 版本发布：[v0.2（V5 发布批）](https://github.com/TimeTwinkle/transmission-tower-ai-sim/releases/tag/v0.2) ← 与下方「十三、变更编年」及在线站点互为入口

---

## 一、这个作品是什么

把一个真实的力学赛题——**河海大学第十九届「奇思妙想」结构竞赛 · 输电塔结构设计**——
从「人读赛题、人手算、人写下限方案」，变成一条**可复算、可举证、可迭代**的机器链路：

```
赛题 / 计算书 / CAD / MIDAS / PDF / DXF
        ↓
  三维模型（节点 + 杆件 + 截面 + 约束 + 荷载）
        ↓
  直接刚度法求解（6 DOF/节点，空间刚架/桁架）
        ↓
  6 条判据逐杆验算 → 利用率分带
        ↓
  结论 + 证据等级 + 修正记录
```

它不是一个「让大模型讲一遍结构设计」的问答演示。核心主张是：

> **大模型负责提出，力学内核负责裁定。**
> 没有实算证据的结论，不进最终输出。

---

## 二、设计哲学（五条不可让步的信条）

### 1. 力学是裁判，AI 是投标人

大模型的产出在本系统中一律降级为**候选主张（claim）**，不产生结论。
每条主张必须经 `server/agent/constraint.js` 用真实直接刚度法复算，得到三种裁定之一：

| 裁定 | 含义 |
|---|---|
| `confirmed` | 主张与实算一致，采纳并标注证据 |
| `corrected` | 主张与实算不一致，**以实算为准**，并记录纠正轨迹 |
| `unverified` | 无对应实算证据，**不进入结论**，如实留空（不填 0、不猜值） |

指令闭环不是「让模型自我反思」，而是**外部验证器驱动**：
`repairloop` 把驳回理由回灌云端重抽，最多 3 轮，实测主张数 `3 → 2 → 1`、纠正数 `2 → 1` 收敛。
（参考 arXiv 2608.07978 的验证器反馈闭环思路：LLM 不做自我纠正。）

### 2. 双范式并列，不割裂

同一套力学链路有两种落地方式，用户视角完全一致：

| 范式 | 定位 | 承担 |
|---|---|---|
| **Supabase 云端** | 兜底内核 + 专业数据积累 | `tower-read` 读题、`tower-extract` 抽取、`tower-solve` 云端求解；CAD/MIDAS/PDF/DXF → 三维节点（90% 还原） |
| **LLM + Node** | 开源等效方案 | OpenAI 兼容模型（可本地/自研）+ Node 实算（`solveFrame` / `combo.js` / `criteria.js` / `review.js`） |

- 云端不是「更高级的版本」，本地也不是「降级版」，两者算同一个模型、同一套判据。
- 统一入口是新加的 `server/agent/llm-adapter.js`：默认 `cloud-first`，云端不可用时降级到本地 OpenAI 兼容通道；
  `TOWER_LLM_PRIORITY` 可切 `local-first / cloud-only / local-only`，调用时也可单次覆盖。
- 前端 `single-source/backend.js` 用 `probeEnv()` 探测 `/api/health` 与云端 `tower-solve/health`，
  自动决定请求打到 Node 还是 Edge Functions，业务字段契约不变。

### 3. 一切结论必须带证据等级

参数与判据阈值不是「看起来合理」，而是逐条标注来源等级：

`STANDARD`（规范）｜`DECLARED`（赛题明文）｜`UNCALIBRATED`（未经标定）｜`APPROX`（简化假定）｜
`CLOSED_FORM`（闭式解）｜`SECOND_SOLVER`（第二求解器交叉验证）｜`THIRD_PARTY_SOLVER`（第三方对标）

判据阈值同样分三态：`SPEC_MANDATORY`（赛题硬约束）/ `MATERIAL_REFERENCE`（同类赛题参考值）/ `MODELLING_ASSUMPTION`（建模假定，待标定）。
这样做的目的很直接：**作品可以被质疑，而且质疑点写在明面上。**

### 4. 单一真源，物理同源

- 前端唯一真源是 `single-source/`，四页 HTML 由 `tools/sync-*.js` **幂等内联**同一份模块，不引入外链。
- `server/supabase-bridge.js` 与前端 `supabase-adapter.js` 是**同一份源码**，杜绝「前端一套、后端一套」的行为分叉。
- 视图层（`workbench.js/css`）只做骨架叠加，**不删、不改写任何业务 DOM**，只按 `data-wb-view` 显隐。

### 5. 离线可复现，不靠「我这能跑」

- 冻结快照 + 离线证据包 + `rerun.js`，**断网、不起服务**也能复算 186 项。
- 所有计算在本进程内完成（`python_online:false`），Python 只做离线数值对照，不参与线上结论。

### 关于界面：不做身份门禁

早期版本按「评委 / 新手 / 专家」分流，这是**歧视性设计**，已彻底删除。
现在是两个平等入口：

- **演示模式**：内置河海竞赛案例，预填数据快速看到完整结果
- **真实使用**：上传赛题 / 粘贴要求 / 从零设计，走完整工作流

两者都直接进入，无强制门禁；选择只保存偏好，不改变可用功能。

---

## 三、起点案例：河海大学「奇思妙想」结构竞赛 · 输电塔

这是产品的**第 0 个案例**，也是整条链路反复学习、复刻、深挖的对象。赛题要素（原文见 `reader.html` 逐页）：
竹材输电塔，塔高 600 mm，底宽 200×200、顶宽 50×50，横担总宽 500 mm，
挂点中心距 500±10 mm，螺钉 ≤ 8 颗、直径 4 mm，三档加载 4 kg / 6 kg / 12 kg。

为什么选它做起点：它足够小（一个人能手工算完，便于对拍），又足够完整
（几何收分、材料非线性、连接构造、稳定与挠度同时约束），是检验「AI 是否真的懂力学」的高密度样本。

---

## 四、设计思路：从人工复刻到强约束闭环

| 阶段 | 做的事 | 得到的判断 |
|---|---|---|
| **0 · 读懂** | 人工读赛题、手算、写下限方案 | 赛题的硬约束是可枚举的，不是「文风题」 |
| **1 · 复刻** | 把手工过程结构化：几何生成 `planTower`（R1–R13）→ 截面 `sectionFromSpec` → 刚度法 `solveFrame` → 6 判据 `evaluateCriteria` | 力学链路可以纯函数化，且必须可对拍 |
| **2 · 对标** | 接入 CAD / ANSYS / MIDAS 计算书与 PDF/DXF，抽节点杆件表直接喂求解器 | 结构化还原能到 90%，剩下 10% 是图元歧义与标注缺失 |
| **3 · 加固** | 云端 Edge Functions 做兜底内核；云端 LLM 负责读题与抽取 | 模型不可靠但有用——前提是它只出主张 |
| **4 · 约束** | 加 `repairloop` + `verifier`，驳回理由回灌重抽 | 主张 3→2→1 收敛，纠正 2→1；闭环有效 |
| **5 · 成形** | 工作台单屏化（文档高 5333px → 610px）、主题化、入口平等化 | 工程软件形态成立，不再像长卷展示页 |

一句话总结设计思路：**先把力学做对，再让 AI 接入；先让结果可被否证，再让它好用。**

---

## 五、作品详情

### 5.1 计算内核（唯一计算真身：`server/kernel/engine.js`）

| 环节 | 实现 |
|---|---|
| 几何生成 | `planTower` 分 `L × bay` 层 → 收分 `b_i` → 四角主材 → X 斜撑 → 横隔环 → 横担；v1/v2/v3 三档拓扑 |
| 截面属性 | `sectionFromSpec`：box / tube / rect / bark_single / bark_double，实算 `A`、`I_min`、`r`（不查表） |
| 求解 | 直接刚度法 `solveFrame` / `solveTruss`，12×12 单元刚阵 + 坐标变换，`ndof = 6 × 节点数`，对角正则化防奇异 |
| 判据 | C-1 柱脚抗拔 / C-2 杆件强度 / C-3 Euler 稳定 / C-4 整体抗倾覆 / C-5 横担挠度 L/250 / C-6 胶接节点 |
| 荷载组合 | ULS `1.35G + 1.5Q`、SLS `1.0G + 1.0Q`；三档工况（2+2 / 4+2 / 6+6 kg） |
| 分带 | `u < 0.30` 偏松 · `0.30–0.85` 合理 · `0.85–1.00` 临界 · `≥1.00` 超限 |

### 5.2 四个页面（单屏工作台）

| 页面 | 作用 | 本地入口 |
|---|---|---|
| `index.html` | 要求解读：赛题 → 量化约束 / 判据 / 结论门；计算书分析结果与强约束证据 | <http://127.0.0.1:8000/index.html> |
| `design.html` | 主设计台：三维轴测画布、位移矢量（50× 放大）、变形动画、V&V、离线包 | <http://127.0.0.1:8000/design.html> |
| `generator.html` | 选型迭代：v1/v2/v3 × 8 截面 × 3 工况矩阵、赛题包络内最小方案 | <http://127.0.0.1:8000/generator.html> |
| `reader.html` | 赛题原件逐页对照 | <http://127.0.0.1:8000/reader.html> |

工作台骨架：顶栏 46px + CAD 式工具栏 76px（可开关）+ 侧栏 200px（4 组 9 叶逐级导航）+ 单屏主区 + 状态栏 26px。
5 套主题：琥珀金（基准）/ 青石墨 / 紫暮 / 苔林 / 余烬微光，顶栏「主题」按钮循环切换。

### 5.3 Agent 编排（`server/agent/service.js`）

```
输入（内置赛题 / 上传文本 / 文件 / 图片）
  → 文档抽取（designBook / structureDoc / requirement / 文件解析）
  → 并行云端调用：tower-read（读题）/ tower-extract（抽取）   ← 经 llm-adapter 统一调度
  → toClaimItems → repairloop（≤3 轮）→ constraint.enforce 实算驳回 → 回灌重抽
  → computedBaseline（不依赖 LLM 的真实基线）
  → verifier 逐条核对 → 矛盾清单
```

---

## 六、AI 工具信息及使用方法

| 组件 | 位置 | 用法 |
|---|---|---|
| `tower-read` | Supabase Edge Function | 赛题要求解读（LLM 驱动，非关键词正则）→ `gate / brief / constraints.dims 六维 / verdicts / boundary` |
| `tower-extract` | Supabase Edge Function | 计算书结构化识别 → `doc_type / design_basis / material / model / reported_results / evidence` |
| `tower-solve` | Supabase Edge Function | 云端 FEM 兜底求解（与 Node 内核同一套判据） |
| `supabase-llm.js` | `server/agent/` | 把云端模型请进 Node 编排层，含 90s 超时、缓存、双形态兼容 |
| `llm-adapter.js` | `server/agent/` | **统一通道**：`cloud-first` 默认，`TOWER_LLM_PRIORITY` 或 `opts.prefer` 切换，失败自动降级 |
| `model-provider.js` | `server/agent/` | 计算方自研 OpenAI 兼容模型注入口：`registerProvider(name, impl)` 或 `LLM_BASE_URL / LLM_MODEL` |

**密钥分层（强制）**

- 云端模型密钥由 Supabase `system_config` 持有（`llm_api_base / llm_api_key / llm_model`），**前端不可见、不入库、不回显**。
- 前端唯一可入库密钥：`SUPABASE_PUBLISHABLE_KEY`（`sb_publishable_*`）。
- `SUPABASE_ANON_KEY`（legacy `sbp_*`，会被 GitHub secret scanning 判为 Personal Access Token 而拒绝推送）
  与 `SUPABASE_SECRET_KEY` **只放本地 `.env`**，`.gitignore` 已排除；`.env.example` 仅留空占位。

---

## 七、实施迭代过程与结果验证

### 7.1 关键迭代（节选）

1. **前端收敛**：以 `single-source/` 为唯一基准，移除重复的「来源三选一」全屏遮罩。
2. **Supabase 三端同源**：`supabase-adapter.js` 唯一真源，四页幂等内联，Node 侧直接 `require` 同一份源码。
3. **重心下沉到 NODE**：应用整体是壳子，NODE 计算是强约束层；`model-provider` 未配置时显式返回 `MODEL_NOT_CONFIGURED`，**绝不伪造输出**。
4. **接线纠正**：模型本体在 Supabase 后端（此前误写为「本地预留」），实测 `source=llm`、`model=agnes-3.0-flash`。
5. **验证驱动闭环**：`repairloop` 引入外部验证器反馈，实测主张 3→2→1、纠正 2→1。
6. **工程师工作台**：文档高 5333px（9.4 屏）→ 610px（1 屏），长内容只在主区局部滚动。
7. **命名去歧视**：删除「评委 / 新手 / 专家」话术，改为「演示模式 / 真实使用」平等入口。
8. **统一 LLM 通道**：新增 `llm-adapter.js`，把云端与本地两条通道收敛成一个入口。

### 7.2 实测验证数据

| 项目 | 结果 |
|---|---|
| 离线复算断言 | **186 项全部通过**（断网、`node rerun.js`） |
| 功能验收 | `tools/verify-agent.js` **60 项 PASS**（工作台骨架、云端链路、四页内联块、业务 DOM 保留） |
| 强约束生效样本 | 云端主张 `deflection_mm=0` → 实算 `0.43984`（`corrected`）；`screw_count=8` → 实算 `6`（`corrected`） |
| 冻结组 | `criteria_frozen_genmesh_v3_mat.json` — 44/173 网格，混合截面 `3x3 / 6x1 / 2x2` |
| 工作台单屏化 | `documentElement.scrollHeight = 610px`，控制台零错误 |

---

## 八、创新点与局限性

### 创新点

1. **把「AI 不可靠」变成可执行的工程约束**——不是靠提示词约束，而是靠外部实算驳回 + 三态裁定 + 证据等级。
2. **双范式同源**：云端兜底内核与本地开源等效方案共用同一套判据与字段契约，切换只换路由不换语义。
3. **可被否证的作品**：每一条阈值都标了来源等级，每一条模型主张都留了裁定记录，谁都能来驳。
4. **离线可复现**：不依赖任何在线服务即可复算 186 项，评审不必相信「我这能跑」。

### 局限性（如实列出）

- **材料参数未实测标定**：抗拉 60 MPa / 抗压 30 MPa 来自同类赛题参考值（word_19），已按 `γ_m = 1.5` 折减，但不是本项目实测值。
- **判据阈值多为建模假定**：单颗螺钉抗拔 100 N、胶剪 2 MPa 均为假定，待抽样标定。
- **稳定计算取 `μ = 1.0`**：端部夹持/平铰按面束刚度假定，未做节点刚度实测。
- **当前模型非多模态**：云端未配置 `llm_vision_model`，图片走 NODE 侧结构化解析后并入文本，不送图。
- **云端口径不全**：荷载组合、判据分带、变形动画目前只在 Node 侧完整实现。
- **LLM 覆盖面有限**：只覆盖「读题」与「抽取」，未覆盖「几何优化」与「截面升级建议」。
- **结构还原非 100%**：CAD/MIDAS/PDF/DXF → 三维节点约 90%，剩余为图元歧义与标注缺失。

---

## 九、感悟与反思

- **先有裁判，再有选手。** 一开始我们让模型直接给结论，结果它给出的挠度是 0——看起来很笃定，实际是错的。加上实算驳回之后，模型的价值才真正显现：它擅长的是把杂乱的赛题文本变成结构化约束，而不是替你做力学。
- **「能跑」不等于「可复现」。** 只有当别人断网也能复算出同样 186 项时，作品才站得住。
- **界面上的每一句歧视性话术，都是设计的失败。** 「请先完成第 1 步」「评委模式」这类文案，暴露的是我们把内部流程当成了用户流程。
- **双范式不是炫技。** 云端保证「没有本地环境也能看到结果」，本地保证「没有网络也能算出结果」，两条腿才走得稳。
- **下一步最该做的不是加功能，而是补标定。** 阈值来自假定，结论就只能到「参考」级别；把 100 N/颗、2 MPa 这些数做实测，比再加十个面板更有价值。

---

## 十、快速开始（本地 127.0.0.1 复现）

**前置条件**：Node.js ≥ 18；端口默认 `8000`（`PORT` 可覆盖）；**不需要** `npm install`（核心零依赖）；**不需要**数据库。

```bash
git clone https://github.com/TimeTwinkle/transmission-tower-ai-sim.git
cd transmission-tower-ai-sim
node server/index.js
# 或显式指定静态根：
PUBLIC_DIR=single-source PORT=8000 node server/index.js
```

PowerShell：

```powershell
$env:PUBLIC_DIR='single-source'; $env:PORT=8000; node server/index.js
```

打开 <http://127.0.0.1:8000/design.html> 即可。四页入口见「5.2 四个页面」。

**复现断言（离线全量核对）**

```bash
curl -O http://127.0.0.1:8000/api/evidence/package.zip
unzip tower-evidence-offline-v3-mat.zip
node rerun.js        # 看到 [OK] 共 186 项核对全部通过 即复现成功
```

也可直接读服务内冻结数据：

```bash
curl -s http://127.0.0.1:8000/api/evidence/frozen | node -e "
const d=JSON.parse(require('fs').readFileSync(0,'utf8'));
console.log('冻结组:', d.frozen_group, '| 核对项:', d.checks, '| 结果:', d.status);
"
```

**验收脚本**

```bash
node tools/verify-agent.js        # 60 项功能验收
node server/verify/run-all.js     # 内核数值验证
node tools/sync-workbench-module.js   # 改前端真源后幂等内联四页
```

**可选：配置云端范式**（不配也能跑，走本地 Node）

```bash
cp .env.example .env      # 只填需要的项；敏感密钥仅存本地
```

**打包给评审**

```bash
node tools/make-runnable-zip.js   # 生成 dist/transmission-tower-runnable.zip
```

---

## 十一、常见疑问

- **直接 `file://` 打开 HTML 为什么不算？** 因为计算在 `server/` 内，需要 `/api/*`；这是预期行为，不是缺陷。
- **本地探测不到 Supabase 会报错吗？** 不会。本地本就走 Node，探测失败静默；公网无 Node 时才提示并可兜底。
- **怎么切后端？** 顶部「Node 内核 / ☁ Supabase」开关（存 `localStorage.tower3d_backend`），业务字段契约不变。
- **端口被占用？** 设 `PORT` 后重启（如 `PORT=8899`）。

---

## 十二、目录说明

```
.
├── server/                     # Node 计算服务（唯一计算真身）
│   ├── index.js                # HTTP 入口：静态托管 + /api/*
│   ├── kernel/engine.js        # 直接刚度法 + 截面实算 + 六判据（内联 schema/criteria）
│   ├── design/                 # towerGen.js（几何生成）/ combo.js（荷载组合）/ review.js（校核建议）
│   ├── agent/                  # service.js 编排 / llm-adapter.js 统一通道 / constraint.js 强约束
│   │                           # repairloop.js 闭环 / paradigm.js 范式 / supabase-llm.js 云端模型
│   ├── report/                 # 计算书渲染
│   ├── export/                 # 离线证据包（offline.js / zip.js）
│   ├── verify/                 # 内核数值验证
│   └── data/                   # 冻结参数、求解结果、证据 JSON
├── single-source/              # 唯一前端真源（四页已内联计算内核与工作台模块）
│   ├── index.html / design.html / generator.html / reader.html
│   ├── workbench.js / workbench.css        # 工作台骨架（顶栏/工具栏/侧栏/状态栏/主题）
│   ├── supabase-adapter.js                 # Supabase 契约唯一真源（Node 侧 require 同一份）
│   ├── flow.js / flow-bridge.js / tour.js  # 四步流程与入口 / 演示导览
│   ├── vv-report/                          # 独立 V&V 报告页
│   └── pages/                              # 赛题原件逐页图
├── tools/                      # 幂等同步 / 验收 / 打包脚本
├── back-up/                    # 归档（旧版本 / 学习参考 / 历史快照，不入库）
└── README.md
```

## 十三、变更编年（保留可追溯）

| 日期 | 变更 |
|---|---|
| 2026-11-28 | 前端收敛至 `single-source/`；四页内联，`site-v2/` 归档 |
| 2026-11-29 00:50 | 单一主 UI + Node/Supabase 双端接管；密钥分层强制 |
| 2026-11-29 02:35 | 重心下沉 NODE：强约束层 / 范式归纳 / DeepAgents 编排 |
| 2026-11-29 07:00 | 接线纠正：模型本体在 Supabase 后端（`tower-read` / `tower-extract`） |
| 2026-11-29 08:55 | 工程师工作台：9.4 屏 → 1 屏；双端切换入口收编进顶栏 |
| 2026-11-29 | 命名去歧视（演示模式 / 真实使用）；5 套主题；入口平等化 |
| 2026-11-29 | 新增 `llm-adapter.js` 统一 LLM 通道（cloud-first + 本地兜底） |
| **2026-12-01 · v0.1** | LLM 计算书画布渲染 + 演示体系完整闭环（44 节点自动出画布 + 自动求解 MIDAS）+ 稳定曲线库三体系转正 + 判据零内置 + UI 框架收敛（v4 §20 五项全 A）+ `/api/agent/analyze` 展平对齐 + 清理 backend.js 孤本 + 旧根目录文件归档至 `back-up/legacy-2026-12-01` |
| **2026-12-02 · v0.2（V5 发布批）** | 「深麻纸晒图」配色全量升级（浅 #E9E3D2 亚麻纸 / 深 #1A1712 夜晒图，token 双真源 flow.css + workbench.css，表单控件纸面色）+ 399 处硬编码 hex→token 收敛 + 有限元结果色（cividis/coolwarm）与界面 token 分离、超限粗线+虚线二次编码 + 生成器三维轴测图「生成中」loading 罩（保留旧图不闪白）+ 参数 300ms 防抖 + 配色审计工具（`tools/color-audit.js`，WCAG/ΔE/色弱实测）；详见 [Release v0.2](https://github.com/TimeTwinkle/transmission-tower-ai-sim/releases/tag/v0.2) |

每轮改动前的备份保存在 `back-up/<变更名>_<时间戳>/`，可整体回滚。
