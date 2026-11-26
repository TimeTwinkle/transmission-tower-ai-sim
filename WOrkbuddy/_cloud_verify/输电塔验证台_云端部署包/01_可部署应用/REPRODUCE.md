# REPRODUCE.md · 复现说明

> 依据需求书 §9.5 清单。总验收：**陌生人在干净机器上按本说明能跑起来**（markdown_6 P5）。

---

## ⚠️ v1.0 动态服务版（当前主线，先读这段）

本次改造后，**运行入口变为 Node 计算服务**，不再是双击 `index.html`：

```bash
cd AI力学输电塔网页
node server/index.js                    # 零 npm 依赖，仅 node: 内置模块
# 打开 http://127.0.0.1:3124/
```
可选：`PORT=4000 node server/index.js` 改端口。

- 架构：`public/`（纯前端 fetch）→ `server/index.js`（HTTP）→ `server/core/`（纯 JS 计算内核）。
- 前端零内嵌数据/公式；所有响应量由 `/api/solve` 服务端实算。
- **自测**：`node server/_apitest.js`（API 冒烟）、`node server/_e2etest.js`（真实 Chrome 走完分步流程，需本机有 Chrome）。
- 交叉校验：Node 内核与旧 Python 内核对 demo 算例逐位一致（0.53864/3.1412/2.1738）。
- 输入/输出 schema、接口字段见 `API.md`；设计理由见 `ARCHITECTURE.md`。
- 内置基线：`GET /api/baseline`，标注未压载、仅兜底、不作复现依据。
- MIDAS：可选，key 只走环境变量 `MIDAS_API_URL`/`MIDAS_MAPI_KEY`，不落盘；未配置时 `/api/health` 如实标注。

公网发布：用花生壳 CLI 把 `http://127.0.0.1:3124` 暴露（tunnel）或将 `public/`+`server/` 托管为 Node 服务。

---

## 历史：v0.3 静态离线版（保留作交叉校验与档案）

> 以下为改造前的静态页复现说明。dataset_version = `0.3.0-LHS60`；schema_version = `0.3`。
> 旧的 `index.html` 已被 `public/index.html`（动态版）取代；旧 `index.template.html`/`build_html.py`/`core/` 保留作内核对照档案。

## 1. 目录结构与入口用途

```
AI力学输电塔网页/
├── index.html            # D-01/D-02 单文件离线主交付（内嵌 CSS/JS/CONFIG/DATASET/MEMBER_DEMO，双击可开）
├── index.template.html   # 网页模板（含 __DATA_*__ 占位符，由 build_html.py 注入）
├── build_html.py         # 构建脚本：数据片段 → index.html（含外部依赖断言）
├── core/                 # D-03 纯函数内核，零 IO/网络/DOM
│   ├── schema.py         # 输入/输出 JSON schema、枚举、截面库、阈值来源、校验
│   ├── geometry.py       # 参数化建模：a(z) → 节点/单元/截面/边界/荷载（四棱台柱身+四棱锥横担）
│   ├── stiffness.py      # 直接刚度法：空间桁架(块A) + 空间刚架(块B)
│   ├── criteria.py       # 六条失效判据（过/不过 + 裕度 + 阈值来源）
│   ├── compare.py        # 双维度对照、误差三分类、偏差表表头与"未执行"标注
│   └── solve.py          # CLI 入口 + 纯函数 solve(params)
├── adapters/             # D-04
│   ├── base.py           # SolverAdapter 接口 solve(model_data)
│   ├── simplified.py     # SimplifiedAdapter（调 core）
│   ├── surrogate.py      # SurrogateAdapter（数据集 IDW 插值，网页实时）
│   └── midas.py          # MIDASAdapter 占位（不造假，环境待核实，supports()=False）
├── serve/                # D-05 可选 Node 薄层（server.js + package.json）
├── data/
│   ├── dataset.csv       # D-06 60组LHS×3工况=180行；变量列+三工况响应列；无实测列
│   ├── dataset_schema.json # 数据集字段字典与版本
│   ├── embedded.js       # 网页内嵌数据（同源 dataset.csv）
│   ├── config.js         # 网页内嵌配置（截面/工况/判据来源/包络）
│   ├── member_demo.js    # 杆件应力分布模板（取自 core 实算，仅用于SVG着色形态）
│   ├── cases/demo.json   # 基准算例（二级6kg不对称）
│   └── mct/demo.mct      # MCT 命令文本样本（不执行）
├── records/              # D-07 一等交付物
│   ├── ai_usage_log.md / decisions.md / failures.md  # 三本日志
│   ├── ai_errors.md      # AI 出错档案（四条真实实例+五段核实链）
│   ├── ai_tools.md       # AI 使用记录四要素
│   └── deviation.csv     # 偏差表（实测列留空并注明未执行）
├── docs/DEMO_SCRIPT.md   # D-09 演示视频脚本（3–5分钟，人录屏）
├── DELIVERY.md           # D-10 逐条三态对照 + 偏差 + 待核实项
├── REPRODUCE.md          # 本文件
└── requirements.txt      # numpy
```

## 2. 三种启动方式

### 路径 A · 离线单文件（主交付，评委走这条）
断网，双击 `index.html`。无需构建工具、无登录、无密钥、无外部请求。
- 拖动 5 个滑块 / 切工况 / 切视图 → 三栏同屏实时更新（实测刷新 ≤200ms，页面右下角显示耗时）。
- 六判据灯颜色+文字双重标识，点开看阈值来源；账本四格可点开原始数据。

### 路径 B · Python 内核 CLI（可复用证据）
```bash
pip install -r requirements.txt
python core/solve.py --input data/cases/demo.json --out result.json
# 跑三级工况：
python core/solve.py --input data/cases/demo.json --out result_all.json --all-cases
```
输出即 §5.3 结果 JSON：responses / criteria / error_budget / max_error / meta。
纯函数入口 `core.solve.solve(params)` 零 IO，可被任何壳调用。

### 路径 C · Node 薄层（可选第二壳）
```bash
cd serve && npm start           # → http://127.0.0.1:3123
curl -X POST http://127.0.0.1:3123/solve -H "Content-Type: application/json" --data-binary @../data/cases/demo.json
```
Node 只转发：子进程调 `python core/solve.py`，**不在 JS 里重实现任何力学计算**。零 npm 依赖（仅 node: 内置模块）。

### 重建前端（可选）
```bash
python tools_gen_dataset.py   # 重新生成 dataset.csv + 内嵌数据片段（seed 固定可复现）
python build_html.py          # 重新注入生成 index.html（含外部依赖断言）
```

## 3. 参数 JSON schema 与可用样例
见 `core/schema.py`（§5.2/§5.3 规范性规定）。最小样例：`data/cases/demo.json`。
关键字段：`design_variables`（taper_ratio / arm_overhang_mm / arm_height_mm / section_id / screw_count）、
`material.value_kind`（reference|calibrated）、`load_case`（三级）、`solver`（simplified|surrogate|midas）。

## 4. 数据集字段字典与版本号
见 `data/dataset_schema.json`。版本 `0.3.0-LHS60`，seed `20261119`，60 组 × 3 工况 = 180 行。
- 变量列：taper_ratio / arm_overhang_mm / arm_height_mm / section_id / screw_count
- 响应列：deflection_mm / member_stress_MPa / support_reaction_N / lift_off_margin / top_sway_mm / min_foot_FZ_N
- **实测列：不存在**（物理实验层未执行，§1.4）。来源：core 直接刚度法，非 MIDAS、非实测。

## 5. MCT 命令样本与生成方式
`data/mct/demo.mct` 为文本样本（不执行）。正式批量由 `adapters/midas.MIDASAdapter.generate_mct(model_data)` 生成。
MIDAS 批量求解与结果回读**未接入**：环境能力待委托方确认（§9.7 第1/3项），不写结论。

## 6. 双路径结果逐位对照（真实输出，非留空）

同一 `case_id = demo_3x3_4screw`，`load_case = level2_6kg_asym`：

| 量 | 离线页（内嵌数据命中样本） | CLI（python core/solve.py） | HTTP（POST /solve） | 结论 |
|---|---|---|---|---|
| deflection_mm | 0.53864 | 0.53864 | 0.53864 | 逐位一致 |
| member_stress_MPa | 3.1412 | 3.1412 | 3.1412 | 逐位一致 |
| support_reaction_N.FX | −5.2166 | −5.2166 | −5.2166 | 逐位一致 |
| support_reaction_N.FY | 0.8372 | 0.8372 | 0.8372 | 逐位一致 |
| support_reaction_N.FZ | 2.1738 | 2.1738 | 2.1738 | 逐位一致 |
| 判据 pass | T,T,F,T,T,T | T,T,F,T,T,T | T,T,F,T,T,T | 逐位一致 |

说明：离线页走 surrogate 命中样本点直接返回（与 core 同源）；非样本点走 IDW 插值，页面标注"查表插值（近邻距…）"，不冒充内核真解。三壳共用同一 `core`，Shell 只做转发/展示。

## 7. 假数据清零记录
- `index.template.html` 无假数据：所有数值由 `__DATA_CONFIG__`/`__DATASET__`/`__MEMBER_DATA__` 占位符注入，运行期来自 `data/` 数据集片段（源 core）。
- SVG 杆件着色：分布形态取自 `core` 实算的 `member_demo.js` 模板，页面明确标注"分布为代理示意，绝对值见账本"，不硬编码具体数字。
- 收敛曲线为定性示意，页面明确标注"实际加密对照未执行"。
- 偏差表实测列全空并注明"物理实验层未执行"；没有生成/推算任何实测数据。
- `build_html.py` 断言无 `http://`/`https://`/`<script src=`/`cdn.`，保证零外部请求。

## 8. 已知限制
- 物理实验层未执行；参数试验未执行（§6.7）；判据阈值凡知识库未给的均为建模假定，待标定。
- v1.0「96杆/36节点/139g」为待复核量化结果，本实现按四棱锥+四棱台口径生成真实数量（默认 18 节点/56 杆/约 87g），图上标注待复核。
- 当前账号无法访问需求书编制时的知识库，以需求书内联锚点为唯一开发输入。
- 其余待核实项见 DELIVERY.md §待委托方确认清单。
