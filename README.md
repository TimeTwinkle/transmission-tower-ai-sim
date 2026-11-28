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
