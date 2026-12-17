# 输电塔 AI 辅助设计与仿真建模 · 功能说明

**本文是该项目唯一的功能文档。** 只描述产品当前具备什么能力、吃什么输入、产出什么结果、边界在哪里。不描述界面、样式、布局、配色，也不叙述开发过程与历史方案。

- 当前功能基线：提交 `a49c6f4` + 2026-12-18 第七阶段收口（判据口径透明、数值精度统一、仓库整备）
- 旧版营销/设计/规划类文档与 `single-source/` 已全部外移至 `../transmission-tower-out/`，不再作为依据
- `AGENTS.md` 不属于产品文档，它是工程维护规则（目录归属、五条战线、部署单元、禁改红线）

---

## 零、快速开始（三条命令）

> 前置：Node.js ≥ 18。**零依赖路径**不需要 `npm install`（仓库自带 `web-v05/dist` 构建产物）。

```powershell
# ① 启动（零依赖：只用 Node，打开 http://127.0.0.1:8899）
node start.js

# ② 零依赖回归（内核 / 几何 / 卡片 / 一键 / 计算书等）
node tools/check-kernel.js

# ③ 修改前端后重建（需要 npm 依赖；产物 web-v05/dist 入库）
npm --prefix web-v05 install
npm --prefix web-v05 run build
```

**有密钥 / 无密钥各能走到哪**（密钥只写本地 `.env`，模板见 `.env.example`；真值严禁入库）：

| 场景 | 能走通 | 不可用（界面明确标注，不静默降级） |
|---|---|---|
| 无 `.env` | 本地内核全链路：内置案例实算、参数/画布/判据、计算书导出（Word/HTML/CSV）、证据包、`/console` 本地卡、`/vv-report`、`/reader`、`/generator`、OCR 兜底 | 云端 Edge Functions（`tower-extract` / `tower-understand` / 云端 `tower-solve` / `llm-gateway`） |
| 有 `.env` | 上述全部 + 云端抽取 / 反还原 / 云端求解 / LLM 归纳（公开 key 可直调；敏感 key 仅服务端注入） | — |

**构建产物策略**：`web-v05/dist` 已入库（离线可运行）；`web-v05/src` 是唯一源码，改后按 ③ 重建并更新 `dist`。`node_modules/`、`.env`、`vv-report/`、`tower_versions/`、`server/data/audit/` 不入库。

---

## 一、产品定位

面向输电塔结构设计任务的一条闭环业务链：**把任务书与图纸变成可复算、可举证、可交付的结构结论**。

一条链路只有四个动作，每个动作都有确定输入与确定输出：

| 阶段 | 用户做什么 | 系统产出 |
|---|---|---|
| 1. 任务解读 | 提交任务书 / 计算书 / 图纸 / CAD | 结构化约束字段 + 原文证据 + 可信度分档 |
| 2. 建模 | 确认或修正参数（也可跳过，交由系统反推） | 节点 / 杆件 / 截面 / 约束 / 荷载 三维模型 |
| 3. 求解与验算 | 提交实算 | 位移、内力、应力 + 六条判据逐条裁定 |
| 4. 交付 | 导出 | 计算书（Word/HTML/CSV）、图件、GLB、可复跑证据包 |

四种使用路径共用同一内核，不允许出现"某条路径算不了"：

- **内置案例（演示）**：内置竞赛案例，全部参数预置，一键跑通全链路。
- **上传计算书 / 赛题原件（复核）**：用户已有计算书成品，系统做解读、反还原与六判据判定。
- **上传约束文档**：抽出约束 / 参数 / 判据阈值，落到工作台参数与判据。
- **从零设计（重新设计）**：用户只有约束条件，系统反推参数、生成结构、给出结论。

---

## 二、能力总览

| 编号 | 能力 | 状态 | 对外入口 |
|---|---|---|---|
| F1 | 文档读取（PDF / DOCX / 图片，文字层→OCR→视觉模型三级降级，逐级写明方法） | 可用 | `/api/intake/read-document` |
| F2 | 任务约束抽取（35–47 字段，带原文证据与分档） | 可用 | `/api/intake/extract`、`/api/parse/extract-vision` |
| F2a | 约束文档独立链路（上传约束文档 → 逐条约束 + 参数 + 判据阈值 → 落到工作台参数与求解判据；分步失败提示） | 可用 | `/api/constraints/extract` |
| F3 | 参数卡片装配（按装配矩阵出卡 + 推荐值标档；赛题键从矩阵动态发现） | 可用 | `/api/cards/build` |
| F4 | 一键成型（卡片→设计参数→三维结构→实算→判据） | 可用 | `/api/cards/oneclick` |
| F4a | 案例注册表 + 结构类型配置（扫描 `server/data/cases/*` 发现案例；结构类型决定几何/约束 schema/判据集合/单位；新增类型只加配置） | 可用（tower 已接，bridge/building 为配置骨架） | `/api/meta`、`/api/structure-types`、`/api/builtin-cases` |
| F5 | 确定性建塔几何（层数、收分、横担、挂点由参数推导） | 可用 | `/api/template/tower`、`/api/design/auto` |
| F6 | 图纸像素测量（正投影识别 + 分轴锚定，误差 ≤1.2%） | 可用 | 测量库 `web-v05/src/services/drawing.ts`；图件输出 `/api/figure/svg` |
| F7 | DXF 与结构文档解析为节点杆件 | 可用 | `/api/parse/cad`、`/api/parse/design-book`、`/api/parse/map-to-model` |
| F8 | 直接刚度法求解（6 DOF/节点，单工况与全工况） | 可用 | `/api/solve`、`/api/solve/all` |
| F9 | 六判据验算（C-1…C-6，含"不可判定"判定） | 可用 | 随求解返回、`/api/domain/judge` |
| F10 | 截面选档与批量扫档 | 可用 | `/api/design/sweep`、`/api/parse/pick-section` |
| F11 | 结构合理性复核（几何、拓扑、边界、荷载） | 可用 | `/api/design/review` |
| F12 | 计算书导出（Word 八段 + 图件证据 / HTML / CSV） | 可用 | `/api/kernel/calc-book.docx`、`/api/report/docx` |
| F13 | 可复跑证据包（当前案例数据 + 参考材料/判据 + 内核 + 零依赖 `rerun.js` + 校验和，解压 `node rerun.js` 离线核对） | 可用 | `/api/evidence/package.zip?case=` |
| F14 | V&V 自验 8 套件（封闭解、交叉核对、屈曲、几何非线性、不确定性、组合、标定、第三方） | 可用（第三方可选） | `npm run verify`、`/api/verify/composite` |
| F15 | 云端兜底内核与 LLM 网关（10 个 Edge Function） | 可用（需密钥） | `/api/supabase/*` |
| F16 | Agent 层（范式归纳、计算书分析、主张裁定、修复闭环） | 可用（需模型密钥） | `/api/agent/*` |

---

## 三、输入链路（F1–F4）

### 3.1 统一读取

一个入口吃全部格式，内部按顺序降级，每次降级都写进返回体，不静默替换：

```
PDF（文字层直取）
  → 文字层为空或乱码 → 页面栅格化 OCR
  → OCR 置信不足 / 图形信息缺失 → 视觉模型读图
```

- 支持：PDF、DOCX、PNG、JPG、TXT/MD/CSV、DXF（文本组码）
- 单次送视觉模型最多 4 页（上游硬限），超出的页按文字量排序取舍，并在返回体标注"未送模型页"
- 返回体固定含：`text`、`pages[]`、`via`（实际读取通道）、`warnings[]`

### 3.2 约束抽取

抽取结果统一为字段集合，每个字段必带四件事：

| 组成部分 | 含义 |
|---|---|
| `value` | 采用值（含单位规范化） |
| `evidence` | 原文/图纸位置与原始字符串 |
| `status` | `adopted` / `missing` / `conflict` / `assumption` |
| `value_kind` | `design`（设计值）/ `standard`（标准值）/ `reference`（参考值）/ `derived`（推导值）/ `assumption`（假定） |

- 一级约束（赛题硬条件）35–47 字段，按赛题装配矩阵控制出哪些字段（河海 35 / 中南 16 / 全国 4 / 吉林 5，并集 47）
- 二级约束（设计参数）8 项恒定出卡：塔高、底宽、顶宽、横担标高、横担高、横担悬挑、层数、截面
- 冲突不自动取大或取小，标 `conflict` 并保留两个来源，交用户裁定
- 缺失不补零、不猜值；缺失项进入 `missing[]`，下游判据据此给"不可判定"

### 3.3 参数卡片与一键成型

- 卡片按 `field-assembly-matrix.json` 的 `show_when` 逐赛题生成，推荐值必须标档位（`DECLARED` / `STANDARD` / `DERIVED` / `ASSUMPTION`）
- 同名字段用 `card_id` 前缀区分语义（`facts:arm_height_mm` 是横担离地高度，`design:arm_height_mm` 是横担构造高度）
- 一键成型：卡片值 → 设计参数 → `towerGen` 生成节点杆件 → 内核实算 → 六判据，一次调用返回结构 + 结论 + 逐项来源
- 缺值不报错：按参考值兜底的项目标 `REFERENCE_DEFAULT` 并进 `warnings[]`

---

## 四、建模与几何（F5–F7）

### 4.1 确定性建塔

几何由参数唯一确定，同一组参数任何时候得到同一个结构：

- 输入：塔高、底半宽、顶半宽、横担标高、横担构造高、横担悬挑、层数、截面、材料、配重
- 输出：节点（含柱脚、挂点、横担端）、杆件（主材 / 斜材 / 横隔 / 横担，带 `group`）、约束、荷载工况
- **横担悬挑口径唯一**：`悬挑 = (横担总长 − 塔顶宽) / 2`。全系统只认这一个式子，`arm_overhang_mm` 出现三种语义时以该式为准重算
- 层数不写死：4 层 = 18 节点 / 56 杆是某案例的结果，不是常量；12 层 = 64 节点 / 238 杆同样可算
- 几何自检 7 项（塔高、底宽、顶宽、收分比、横担标高、挂点跨度、层间连通），不通过不进求解

### 4.2 解析与映射

- DXF：只解析 `LINE` / `LWPOLYLINE`，端点合并为节点、线段为杆；只做几何提取，不猜工程含义，材料 / 截面 / 荷载由用户声明
- 结构文档（计算书里的节点表/杆件表）：表格识别 → 列语义匹配 → 单位换算 → 结构模型
- 映射结果保留来源：每个节点、杆件都带 `source`（doc / drawing / user / assumption）
- 旧版 `.doc` 不解析：明确提示另存为 `.docx` 或 PDF，不静默返回空文本

### 4.3 图纸测量

- 只认"单个高瘦、收分比 ≥1.8"的黄色连通域作为正投影侧视图，透视图自动排除
- 分轴锚定：横向用底宽、纵向用塔高分别定比例（赛题图横纵比例可差 10% 以上，单比例会系统性偏大）
- 实测与标注偏差在 5% 内时采用标注值，并在结果里写明实测值、标注值、偏差百分比与采用理由

---

## 五、求解内核（F8）

`server/kernel/engine.js` 是唯一真源（212.9 KB），云端 `tower-solve/core.mjs` 由它生成，两端数值必须逐位一致。

| 项 | 规格 |
|---|---|
| 单元 | 空间杆系，每节点 6 自由度（3 平动 + 3 转动） |
| 方法 | 直接刚度法，总刚装配 + 边界条件消元 + 线性方程组求解 |
| 输出 | 节点位移、杆件轴力/剪力/弯矩、正应力、支座反力、整体稳定指标 |
| 工况 | 分级配重工况（一级 4 kg 对称 / 二级 6 kg 偏置 / 三级 12 kg 控制）+ 自定义工况 |
| 组合 | ULS / SLS 组合系数按声明取值 |
| 模型体检 | 求解前查拓扑：悬空节点、重复杆、零长度杆、缺约束、机构 —— 硬问题拒绝求解并给出原因，软问题照算但标注"需人工复核" |

求解返回体固定带 `via`（本地 / 云端）与 `computed_on`，切换通道不改变结论口径。

---

## 六、六判据（F9）

六条判据全部**输入驱动**：阈值从任务约束或材料表取，取不到就是"不可判定"，不用内置数字兜底。

| ID | 名称 | 计算式 | 阈值来源 | 不可判定的条件 |
|---|---|---|---|---|
| C-1 | 柱脚脱开 | 单颗抗拔力 = 上拔力 / 螺钉数，与单颗抗拔承载力比 | 材料表 / 约束声明 | 螺钉数或单颗抗拔力未声明 |
| C-2 | 强度超限 | R = σ / f_cd | 材料特性；标准值/参考值须除抗力分项系数 γ_R | 材料强度或 γ_R 缺失 |
| C-3 | 压杆失稳 | 双控取不利：① R = σ /(φ·f_cd)（稳定曲线法，φ 按材料体系取曲线）② R = σ /(φ_imp·σ_cr)（缺陷折减 + 欧拉临界力），并按 σ/f_cd 屈服封顶 | 稳定曲线库 + 材料强度 | 材料体系无稳定曲线且无 φ_imp |
| C-4 | 整体倾覆 | 抗倾覆稳定系数 = 抗倾覆力矩 / 倾覆力矩 | 约束声明 `overturn_FS_min` | 未声明最小稳定系数 |
| C-5 | 横担挠度 | δ / L 与 1/n 比，或 δ 与容许值比 | 约束声明（L/n 或 mm） | 限值与构件类别均未声明 |
| C-6 | 胶接不足 | 胶接抗剪承载力 / 实际剪力 | 材料表 / 节点声明 | 胶接强度或胶接面积未声明 |

判定结果三态，不做二值掩饰：`pass` / `fail` / `undetermined`。每条判据同时返回计算值、限值、比值、机制说明与出处（国标条文或任务书条款）。

综合结论按最不利判据给，并输出破坏顺序（按比值降序），用于指出先坏哪个构件。

---

## 七、选档与批量（F10–F11）

- **截面选档**：给定结构与工况，遍历截面库（9 种：方木 2×2 / 3×3、6×1、单层竹、双层竹、箱形 5×5×0.4 / 6×6×0.5 / 10×10×1、圆管 10×1），按六判据全通过 + 用量最小选档，返回每档的判定明细而不是只给一个结论
- **批量扫档**：对参数区间批量求解，输出可行域与边界（哪个参数一动就从通过变不通过）
- **结构复核**：对已有模型做几何闭合、拓扑连通、边界自由度、荷载路径四项体检，返回问题清单与修正建议；修正建议不自动应用

---

## 八、交付物（F12–F13）

### 8.1 计算书

Word（`.docx`）为标准交付，零第三方依赖生成，固定八段 + 图件：

```
〇 任务要求      一 设计参数      二 荷载组合
三 抽取证据      三·图 图件证据    四 结构模型
五 求解结果      六 判据逐条验算   七 材料用量核对
八 边界与假定
```

- 图件证据：内核模型自动生成的侧视投影 PNG + 任务书原件对应页
- 求解结果段：全节点位移表、杆件分组汇总（根数 / 最大轴力 / 最大应力 / 杆长）、内力 Top10（按应力绝对值排序）
- 判据段：逐条给机制、计算值、限值、比值、出处
- 同源另出 HTML（可直接打开）与 CSV（可进 Excel 复算）

### 8.2 证据包

`package.zip` 内容固定：

| 文件 | 作用 |
|---|---|
| `source/` | 原始上传件（不裁剪、不转码） |
| `constraints.json` | 采用的约束与逐项证据 |
| `model.json` | 节点、杆件、截面、约束、荷载 |
| `results.json` | 位移、内力、应力、六判据 |
| `rerun.js` | 脱离本系统也能重算的脚本（只依赖 Node） |
| `manifest.json` | 文件校验和 + 生成时间 + 版本号 |

另可导出 GLB（三维模型交换格式），供外部软件继续处理。

---

## 九、V&V 自验（F14）

`npm run verify` 顺序执行 8 个套件，每个套件独立子进程，结果文件必须由本次运行刷新（防止旧报告冒充结论）。

| 套件 | 验什么 | 通过口径 |
|---|---|---|
| 封闭解基准 | 简支梁、悬臂梁、桁架等有解析解的算例 | 与解析解相对误差在阈值内 |
| 整塔双求解器交叉核对 | 同一整塔模型两套求解器互算 | 位移/内力偏差在阈值内 |
| 整体线性屈曲 LBA | 特征值屈曲荷载 | 与理论临界荷载一致 |
| 几何非线性 GNIA | 大变形路径 | 荷载-位移曲线收敛且单调段一致 |
| 灵敏度与不确定性 | 参数扰动对结论的影响 | 敏感度排序稳定、区间包含基准解 |
| 荷载组合 ULS/SLS | 组合系数与包络 | 包络覆盖全部单工况 |
| 标定管线 | 参数回标 | 回标值与输入值闭环 |
| 第三方 PyNite | 外部求解器对照（可选） | 有环境则比对，无环境标 SKIP，不算通过 |

退出码：全部已运行套件通过为 0，任一失败为 1，SKIP 不计通过。

---

## 十、云端能力与同源契约（F15）

云端不是"另一个版本"，是同一内核的兜底通道。10 个 Edge Function：

| 函数 | 职责 |
|---|---|
| `tower-solve` | 云端求解内核（`core.mjs` 由 `engine.js` 生成） |
| `tower-extract` | 视觉抽取（提示词与本地逐字一致） |
| `tower-read` / `tower-read-images` | 文档读取（文字页 / 图片页） |
| `tower-intake` | 文件入库与分类 |
| `tower-induce` | 范式归纳 |
| `tower-match` | 字段匹配 |
| `tower-commit` | 模型提交与导出（含 GLB） |
| `tower-verify` | 结果校验 |
| `llm-gateway` | 模型网关（密钥只留在服务端） |

双端同源靠三个共享文件，`shared/` 是唯一真源，云端副本禁止手改：

```
shared/extract-vision-prompt.js   → supabase/functions/tower-extract/
shared/apply-patch.js             → supabase/functions/tower-commit/
shared/gltf-export.js             → supabase/functions/tower-commit/
```

同步与校验：`node tools/sync-cloud-fallback.cjs` 写副本，`node tools/check-cloud-fallback.cjs` 做字节级比对。

密钥策略：模型密钥、云端密钥只在服务端环境变量，接口只回显"已接入 / 未绑定"，不回显任何密钥内容。

---

## 十一、Agent 层（F16）

大模型的产出在本系统里是**主张（claim）**，不是结论。每条主张必须过实算校验，得到三种裁定：

| 裁定 | 处理 |
|---|---|
| `confirmed` | 与实算一致，采纳并标证据 |
| `corrected` | 与实算不一致，以实算为准，保留纠正记录 |
| `unverified` | 无实算证据，不进结论，如实留空 |

- 修复闭环：把驳回理由回灌重抽，最多 3 轮，收敛即停
- 能力自检：`/api/agent/capabilities` 只回显模型与图片解析接口是否可用
- 范式归纳：`/api/agent/induce` 从样本归纳通用建模范式；`/api/agent/analyze` 对计算书做分析与证据锚定

---

## 十二、API 索引

### 健康与元信息

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/health` | 服务健康、内核版本、能力状态 |
| GET | `/api/schema` | 模型契约（字段、判据、工况、截面、材料） |
| GET | `/api/product` | 产品元信息 |
| GET | `/api/baseline` | 基准结果 |
| GET | `/api/meta` | 数据驱动元信息（案例注册表、结构类型、单位、判据清单、截面） |
| GET | `/api/structure-types` | 结构类型配置清单（supported / config_only + 缺失项） |
| GET | `/api/builtin-cases` | 案例注册表清单（扫描 `server/data/cases/*`） |
| GET | `/api/case/derived` | 案例反推参数 |
| GET | `/api/instances` | 任务实例列表 |
| GET | `/api/py/engines` | 外部求解器可用性 |

### 读取与抽取

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/intake/read-document` | 统一读取入口（PDF/DOCX/图片） |
| POST | `/api/intake/extract` | 约束抽取 |
| POST | `/api/intake/ocr` | 单页 OCR（未提供扫描件时如实回能力状态） |
| POST | `/api/constraints/extract` | 约束文档 → 约束/参数/判据阈值（分步返回 read/classify/extract） |
| POST | `/api/parse/extract-vision` | 视觉模型抽取 |
| POST | `/api/parse/design-book` | 计算书表格解析 |
| POST | `/api/parse/cad` | CAD/DXF 解析 |
| POST | `/api/parse/map-to-model` | 字段映射为结构模型 |
| POST | `/api/parse/pick-section` | 截面选档 |
| POST | `/api/requirement/read` | 任务书读取 |
| GET | `/api/requirement/builtin` | 内置任务书 |

### 卡片与设计

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/cards/build` | 参数卡片装配 |
| POST | `/api/cards/oneclick` | 一键成型并实算 |
| POST | `/api/template/tower` | 模板塔生成 |
| POST | `/api/design/auto` | 自动设计 |
| POST | `/api/design/simulate` / `/all` | 结构模拟（单工况 / 全工况） |
| POST | `/api/design/sweep` | 参数扫档 |
| POST | `/api/design/review` | 结构复核 |
| POST | `/api/design/apply` | 应用修正 |
| POST | `/api/design/commit` / `/glb` | 提交模型 / 导出 GLB |
| POST | `/api/generator/plan` / `/iteration` | 拓扑生成方案与迭代 |
| POST | `/api/material/suggest` | 材料建议 |

### 求解与研判

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/solve` | 单工况求解 + 六判据 |
| POST | `/api/solve/all` | 全工况求解 |
| POST | `/api/combo` | 荷载组合 |
| POST | `/api/domain/judge` | 判据判定（可脱离求解单独调用） |

### 交付与导出

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/kernel/calc-book` | 计算书（`.html` / `.csv` / `.docx` 变体） |
| POST | `/api/report/docx` | 自定义计算书（可带任务要求与证据图） |
| GET | `/api/figure/svg` | 图件 SVG |
| GET | `/api/evidence/package.zip` | 证据包 |
| GET | `/api/evidence/frozen` | 冻结证据 |

### 校验与数据

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/verify/composite` | 综合校验 |
| GET | `/api/verify/results` | 各套件最新结果 |
| POST | `/api/data/ingest` | 数据入库 |
| GET | `/api/data/status` | 数据状态 |
| GET | `/api/param/library` / `/profiles` / `POST /api/param/kv` | 参数库与键值 |

### Agent 与云代理

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/agent/capabilities` | 能力状态（不含密钥） |
| GET | `/api/agent/paradigm` | 内置范式 |
| POST | `/api/agent/analyze` / `/induce` | 计算书分析 / 范式归纳 |
| ANY | `/api/supabase/*` | 云端代理（配置、健康、调用、求解、路由） |

---

## 十三、数据资产

`server/data/reference/`（标准引用，只放定义与标准阈值，不放案例取值）：

| 文件 | 内容 |
|---|---|
| `constraint-schema.json` | 一级/二级约束元定义与卡片定义 |
| `field-assembly-matrix.json` | 47 字段 × 4 赛题装配矩阵 |
| `field-union-cleaned.json` / `field-union-report.json` | 字段并集与清洗报告 |
| `criteria.json` / `criteria_provenance_map.json` | 判据定义与出处映射 |
| `geometry_rules.json` | 几何规则与容差 |
| `loadcases.json` | 工况定义（含重力加速度） |
| `materials.json` / `sections.json` | 材料与截面库 |
| `stability_curves.json` | 稳定曲线库（钢结构 a/b/c/d 就绪；木结构 GB 50005 λc 法就绪；竹材沿用 GB 50005 λc 法并标明保守系数与出处，可被实测曲线覆盖） |
| `units.json` / `provenance.json` | 单位规范与来源 |
| `contest_corpus.json` / `l3-defaults.json` | 赛题语料 / 三级默认值（仅示例，不作判据） |

`server/data/cases/`：案例取值（`values.json`、`derived_params.json`、`load_cases.json`）与外部赛题原件。
`server/data/instances/`：上传实例，编号 `INS-<日期>-<时间>-<哈希8位>`，含 `source.json` 与 `constraints.json`，文件名不写死。
`server/data/evidence/`、`server/data/archive/`：冻结证据与归档数据。

---

## 十四、运行与回归

```powershell
# 启动（唯一 UI：web-v05 SPA + /api/* 同端口，默认 8899；--web 为 8910 旧别名）
$env:NO_BROWSER='1'; node start.js

# 只起后端（任意端口）
$env:PORT='8899'; node server/index.js

# 构建前端产物（首次需先 npm --prefix web-v05 install）
npm --prefix web-v05 run build

# V&V 全量
npm run verify

# 关键回归
node tools/audit-consolidation.cjs      # 唯一主树 / 内核同源 / 双端同源 / 幽灵引用
node tools/check-kernel.js              # 内核链路
node tools/check-from-fields.cjs        # 参数→几何
node tools/check-cards.cjs              # 卡片装配（57 项）
node tools/check-oneclick.cjs           # 一键成型（33 项）
node tools/check-docx.cjs               # 计算书（38 项）
node tools/check-document-reader.cjs    # 文档读取与分类（9 项）
node tools/check-cloud-fallback.cjs     # 双端逐字一致
node tools/_solve_core_smoke.mjs        # 内核数值基线
node tools/_solve_cloud_e2e.mjs         # 云端逐位比对
```

数值基线（任何内核改动后必须复现，显示统一 3 位小数）：位移 `1.213 mm`、C-3 比值 `26.235`、挂点跨距 `500 mm`。

---

## 十五、能力边界（如实声明）

1. **阈值不内置**：判据阈值必须由任务约束或材料表给出，缺声明一律"不可判定"，不拿示例数字替代。
2. **视觉读取上限**：单次最多 4 页送视觉模型，超限页不静默丢弃，返回体标注。
3. **手改模型**：手改节点杆件走通用结构通道实算（`preset=generic`），与参数通道结果分别标注，不混为一谈。
4. **稳定曲线覆盖**：钢结构 a/b/c/d 已就绪；木结构与竹材沿用 GB 50005 λc 法（竹材无统一国标曲线，属建模假定），口径公式、保守系数（γ_R / μ）与出处在内置案例的 C-3「口径与分级合格性」中明示；有实测曲线时可由材料表覆盖。
5. **第三方求解器**：PyNite 对照为可选层，环境缺失标 SKIP，不冒充通过。
6. **云端依赖**：云端通道需网络与密钥；不可达时返回明确错误码，本地通道不受影响。
7. **不可复算的结论不出门**：无实算证据的主张不进入计算书，如实留空。

---

## 十六、版本口径

- 功能基线提交：`a49c6f4`（2026-12-18 第七阶段收口：C-3 口径与分级合格性透明化、全站显示 3 位小数、入口四卡等高不断行、仓库整备）
- 主树（2026-12-16 清场后）：`server/`（内核与业务）+ `web-v05/`（唯一 UI，`dist` 随仓库提供）+ `shared/`（双端真源，含 supabase-adapter）+ `supabase/`（11 个 Edge Function）+ `tools/`（校验与回归）+ 根 `README.md / CODE-WIKI.md / DECISION-LOG.md / AGENTS.md / LICENSE`；旧版 `single-source/` 与归档区已外移至 `../transmission-tower-out/`（仅对照/回退，不部署、不当依据）
- 归档：`../transmission-tower-out/_repo_cleanup_2026-12-18/`（旧版单页同步脚本、一次性改造脚本与扫描报告）