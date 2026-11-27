# 输电塔 AI 辅助设计与仿真建模

面向「AI+力学」应用案例竞赛的可运行网页作品：把输电塔结构的设计、力学求解、材料用量核对与证据回放，整合进一个由本地 Node 服务驱动的单页工作台。

## 快速开始

**前置条件**

- Node.js ≥ 18（`node -v` 确认；无需联网、无需 `npm install`）
- 默认端口 `8000`；可用环境变量 `PORT` 覆盖

**一条命令启动**

```bash
node server/index.js
```

启动后在浏览器打开：

- 主设计台：http://127.0.0.1:8000/design.html
- 生成器 / 选型迭代 / 材料用量核对：http://127.0.0.1:8000/generator.html
- 要求解读工作台：http://127.0.0.1:8000/index.html
- 赛题原文阅读：http://127.0.0.1:8000/reader.html
- V&V 报告：http://127.0.0.1:8000/vv-report/vv-report.html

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

## 页面地图

| 页面 | 作用 | 入口 |
|---|---|---|
| [index.html](site-v2/index.html) | 要求解读：把赛题/自定义文本解析为量化约束、判据、结论门，并跳转到设计台 | http://127.0.0.1:8000/index.html |
| [design.html](site-v2/design.html) | 主设计台：三维网格、计算书、V&V 验证、冻结快照/离线包下载、材料用量核对 | http://127.0.0.1:8000/design.html |
| [generator.html](site-v2/generator.html) | 生成器：v1/v2/v3 拓扑 × 8 截面 × 3 工况的选型迭代矩阵、赛题包络内最小方案、材料卡 | http://127.0.0.1:8000/generator.html |
| [reader.html](site-v2/reader.html) | 赛题原件逐页内嵌（docx 转 HTML 渲染） | http://127.0.0.1:8000/reader.html |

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
├── site-v2/                 # 前端静态页面
│   ├── index.html           # 要求解读工作台
│   ├── design.html          # 主设计台
│   ├── generator.html       # 生成器 / 选型迭代 / 材料用量
│   └── reader.html          # 赛题原文阅读器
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

## 与现有静态分享包的区别

现有静态包把 `site-v2/` 单独打开时，计算面板会因拿不到 `/api/*` 接口而报"服务未连接"。这是因为所有力学求解、材料核对、判据复算都发生在 `server/` 内；静态页只是展示层。因此：

- 必须用 `node server/index.js` 起服务后访问 `http://127.0.0.1:8000/...`；
- 离线证据包（`server/data/evidence/evidence_snapshot.json` + 离线 zip）提供断网复算能力，但不替代本地服务。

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
