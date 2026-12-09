# server/data/ 数据层说明

本目录存放运行时产物，按 **参数 → 结果 → 证据** 三层分层；原始 CSV 和标定产物另外两层。
所有 JSON 由服务端实算生成，前端只呈现，不自行计算。
读取入口：`GET /api/evidence/frozen`（按层返回）。

## 分层一览

| 层 | 路径 | 内容 | 产出者 | 消费者 |
|---|---|---|---|---|
| **param** | `server/data/param/` | 冻结阈值组、材料参考值、试验标定值（当前空） | 冻结脚本手动生成 | `/api/solve` 内核、`design.html` 冻结组标识 |
| **model** | `server/data/model/` | 交给内核的生成器网格（节点/杆件/截面/支座/挂点） | `server/tools/build-genmesh-results.js` | 离线 `rerun.js`、计算书、生成器解剖页 |
| **result** | `server/data/result/` | 三工况实算（旧模板 + 统一网格）、阈值扫描、双维度偏差、边界区间 | `/api/solve`、`/api/design/sweep`、边界区间脚本 | `design.html` 核心发现区、V&V 报告 |
| **evidence** | `server/data/evidence/` | 独立基准、AI 出错档案、局限章节、证据快照 | V&V 套件、AI 审计脚本 | V&V 报告、提交材料 |
| **raw** | `server/data/raw/` | 原始 CSV（材料级/节点级/构件级试验数据） | 用户上传（`/api/data/ingest`） | `calibrate.js` 标定 |
| **calibrated** | `server/data/calibrated/` | 标定后的参数值 | `calibrate.js` | 下一次冻结阈值组 |
| **reference（约束元定义）** | `server/data/reference/constraint-schema.json` | 前置约束 + 47 字段元定义 + 6 判据 + 卡片定义 | 手工维护 | `document-reader` / `doc-classifier` / 卡片装配 |
| **instances（业务实例）** | `server/data/instances/<INS-id>/` | 每份上传生成的 source.json + constraints.json | `instance-store.js` | 卡片装配 / 复算 |
| **cards（卡片装配）** | `server/cards/build-cards.js` + `to-model.js` | instance.facts + 元定义 + 装配矩阵 → 卡片列表（`show_when` 过滤、推荐值标档位）→ 设计参数 → towerGen 三维结构 → 内核实算 | `/api/cards/build`、`/api/cards/oneclick` | 设计台表单 / 一键预填 / 一键生成加载 |

## 文件索引

### reference/ — 约束参考层

| 文件 | 说明 |
|---|---|
| `constraint-schema.json` | **约束元定义（META）**：gate 前置约束、47 字段卡片定义、6 判据、实例规则。不含具体值 |
| `criteria_provenance_map.json` | 判据 → 国标条文 / 赛题原文 的出处映射（10 条条文级） |
| `contest_corpus.json` | 赛题语料库：关键词种子 + 4 份赛题文本状态 |
| `field-union-cleaned.json` | 4 份赛题字段并集（47）与逐份贡献 |
| `field-assembly-matrix.json` | 47 字段 × 4 赛题装配矩阵 |

### instances/ — 业务实例层

| 文件 | 说明 |
|---|---|
| `instances/<INS-id>/source.json` | 源文件凭证：原名 / sha256 / 时间 / 读取方式 |
| `instances/<INS-id>/constraints.json` | 该次上传的分类结果 + facts + unresolved |

### cards/ — 卡片装配层

| 文件 | 说明 |
|---|---|
| `server/cards/build-cards.js` | **约束卡片装配**：`buildCards({facts}, {values, contest})` / `recommendField(field, instance)`；facts 型按装配矩阵出卡，design 型始终出卡；值带 `value_source`（DECLARED/STANDARD/DERIVED/ASSUMPTION/UNRESOLVED）与 `value_ref`；越界只标 `in_range=false`，不改值。入口 `POST /api/cards/build` |
| `server/cards/to-model.js` | **卡片 → 三维结构 → 求解**：`oneClick({facts}, {values, solve})`；缺值用 `geometry_rules.json` / `materials.json` / `loadcases.json` 兜底并列入 `missing/warnings`（REFERENCE_DEFAULT）；结构由 towerGen 唯一生成，判据阈值读冻结判据文件。入口 `POST /api/cards/oneclick`（`solve:false` 只生成） |

### param/ — 参数层

| 文件 | 说明 |
|---|---|
| `criteria_frozen.json` | **旧模板（18/56）冻结阈值组**：六条判据阈值公式、来源等级、gamma_m=1.5、mu=1.0。仅作对照，不参与统一网格结论。 |
| `criteria_frozen_genmesh.json` | **统一网格（44/155）历史快照 v2**：拓扑 v1、截面 2x2，画布与求解首次合并的那一版。仅作对照，不再作为当前结论。 |
| `criteria_frozen_genmesh_v3.json` | **全 3×3 对照快照（超用量）**：拓扑 v3 = 44/173，六判据三工况全通过，但总长 20805.9 mm、需 23 根 930 原材，超赛题每类 10 根上限。仅作对照。 |
| `criteria_frozen_genmesh_v3_mat.json` | **赛题包络内冻结快照（当前）**：拓扑 v3（44/173），混合截面 3×3（C-3 控制压杆，6 根）/ 6×1（全程受拉杆，8 根）/ 2×2（其余，10 根）；三工况六判据全通过，总质量 103 g（含 6 颗螺丝）。含 material_usage 与原文出处。 |

### result/ — 实算结果层

| 文件 | 说明 |
|---|---|
| `result_level{1,2,3}.json` | **旧模板 18/56** 三工况实算结果（仅对照）：responses、六判据逐条、failure_sequence、meta。 |
| `gen_result_level{1,2,3}.json` | **统一网格 44/155（v2，2x2）** 三工况实算结果：历史快照，仅作对照。 |
| `gen3_result_level{1,2,3}.json` | **全 3×3（44/173）** 三工况实算结果：六判据通过但材料超用量，仅作对照。 |
| `gen4_result_level{1,2,3}.json` | **赛题用量内混合截面（44/173）** 三工况实算结果：3×3 控制压杆 / 6×1 受拉杆 / 2×2 其余；计算书默认即此方案。 |
| `gen_material.json` | **材料用量核对 + 混合截面最小方案**：逐类总长、排料根数、上限、质量、单件长度；含 3×3/6×1/2×2 的 section_map 与三工况六判据。 |
| `gen_iteration.json` | **拓扑 × 截面 × 三工况选型迭代矩阵**：3 拓扑 × 8 截面 × 3 工况，每版记录节点/杆件、位移、应力、六判据与**材料状态（用量内/超用量/非赛题材料）**；含首个全通过、2×2 失败项与赛题包络内最小方案。生成器页可点行回放。 |
| `threshold_scan.json` | 阈值扫描（slenderness 100-220），用于展示"某条判据阈值一变，哪个结论最先翻"。 |
| `truss_frame_deviation.json` | 桁架解 vs 刚架解偏差：挠度/应力/柱脚反力三项的相对误差百分数；5%/10% 过线标记；**诚实标注 C2 工况反力 21.9% > 10% 不可无条件替代**。 |
| `boundary_intervals.json` | 参数区间分析：mu ∈ [0.6, 1.4] 时 C-3 ratio 从 12.8 变 69.7；原 5 种截面（2x2/3x3/6x1/bark_single/bark_double）全部不通过 C-3；新增箱形/圆管后自 6×6 箱形起通过，见 `c3_iteration_sequence.json`。 |
| `c3_critical.json` | **C-3 临界条件反解**：给定 σ_cr=π²E/(μL/r)²≥σ，算出每种截面「需把线性尺寸放大几倍」或「μ 要降到多少」才可能通过。结论：现成 5 种截面在 μ∈[0.5,2.0] 全部不通过，最接近的 3x3 仍需放大 2.6× 或 μ≤0.377（即计算长度缩到 38%）；现实路径是改箱形/圆管封闭截面提升 I，而非调阈值。 |
| `c3_iteration_sequence.json` | **C-3 设计迭代序列（可回放）**：同一控制杆、同一工况，仅改截面 2x2(35.6 失稳)→3x3(7.02 失稳)→5×5箱 t0.4(1.81 失稳)→6×6箱 t0.5(0.85 通过)→10×10箱 t1.0(0.10 富余)。临界点在 5×5 与 6×6 箱形之间（λ≈150，I≈40mm⁴）。页面「C-3 设计迭代」面板逐步回放。 |

### evidence/ — 验证证据层

| 文件 | 说明 |
|---|---|
| `independent_benchmarks.json` | 独立基准：解析解基准（12/12 通过）、PyNiteFEA 第三求解器交叉验证（6/6 通过）、3 条手算验证点；**诚实标注物理试验层为明确缺口，不得补合成数据**。 |
| `ai_error_timeline.json` | 5 条真实 AI 出错档案：自报自相矛盾的模态分析、错误套用地震荷载、缺失判据、未区分桁架/刚架机制、把长细比限值当稳定原理。每条标注 caught_by 捕获者。 |
| `limitation_chapter.json` | 5 条如实写死的局限：物理试验层未执行、数据仓为空、Euler μ 铰接假定、桁架简化、MIDAS 适配器未配置。**不补估算值，不删列，不硬凑。** |
| `evidence_snapshot.json` | 打包所有交付物 + 三条复现命令 + 离线证据包元信息（下载地址、186 项核对 = 旧模板 60 + v2 42 + 全 3×3 42 + 混合 42、包内清单）。提交时随作品一起打包，评委离线可验证。 |
| `import_probe.json` | 计算书/MIDAS 导入能力摸底：PDF（扫描件无文字层）、DOCX（抽 3419 字但 params=null）、requirement/read 字段缺口、解析器→内核映射缺口、MIDAS 适配器未配置。逐项量化，不补估算。 |
| `ocr_probe.json` | OCR 可行性评估：tesseract.js + 本地 chi_sim/eng 已接入（12 页 6.6s、无外部请求），但 original.pdf 内嵌扫描图仅约 40–70 DPI，识别置信度 30%、总字符 260 → 不可用。替代方案：≥300 DPI 原件 / 直接用 DOCX / 人工录入。 |
| `upload_chain_probe.json` | **网页上传链路实测**：真实 PDF/DOC/DOCX/DXF/扫描件经设计页 `#impFile` 上传——PDF 226 字 11 项、DOC 164 字 12 项、DOCX 164 字 12 项、DXF 4 节点 5 杆并进画布、扫描件 260 字/置信 40%/页均 22 字 → 判为不可用且不写面板。含样本生成方式与逐项控制台/网络结果。 |

### 离线证据包（断网复核）

- 接口：`GET /api/evidence/package.zip`（`server/export/offline.js` + `zip.js` 零依赖内存打包）。
- 内容：三层 JSON + 生成器网格 `data/model/generated_mesh.json` + `kernel/engine.js`（与线上同一份内核）+ `rerun.js` + `README.md` + `sample_body.json` + `manifest.json`（逐文件 SHA-256）。
- 复核方式：解压后 `node rerun.js`（Node ≥ 18，无需 npm install、无需联网）。**旧模板 60 项保持不动**，v2 42 项、全 3×3 42 项、混合截面 42 项，合计 **186 项**；超容差打印 FAIL 并返回退出码 1。
- 页面入口：`design.html` 右列「复现说明」面板 + `vv-report.html` 第 8 节。

### raw/ & calibrated/ — 原始与标定层

- `raw/` 当前空。`/api/data/ingest` 接收 CSV（`specimen_id,load_N,disp_mm`）并哈希入库。
- `calibrated/` 当前空。`calibrate.js` 拟合后生成标定参数。

## 诚实边界

1. **物理试验数据仓为零**：`raw/` 与 `calibrated/` 当前均为空，所有 source_kind=MODELLING_ASSUMPTION / MATERIAL_REFERENCE 的条目均为未标定值。
2. **C-3 Euler 复核推翻了原判**：原 5 种截面在三工况下全部不通过 Euler 稳定复核——**原设计按长细比 150 一刀切是假通过**，这是评审压力测试的核心发现；新增封闭截面后 6×6 箱形（0.85）与 10×10 箱形（0.10）通过，临界点在 5×5 与 6×6 箱形之间。
3. **双维度偏差 C2 反力 21.9% > 10%**：桁架解在水平不对称加转载荷下不能无条件替代刚架解，越界机制为节点半刚接引起的附加弯矩。
4. **所有 JSON 可离线复现**：冻结阈值组 + 三工况结果 + 独立基准 + AI 出错档案都是实算快照，不是估算值。

## 常见问题

**Q: 改了 section_id 要不要重跑冻结阈值？**
A: 不用。冻结阈值是阈值公式（Euler 原理、γ_m=1.5、mu=1.0），不是某一套截面的结果。换截面后 C-3 的 inputs_trace（I_min、A、lambda）会变，但阈值公式不变。

**Q: result_level1/2/3 能删吗？**
A: 可以删，但删了之后 `/api/evidence/frozen` 对应字段会变成 `{error:'缺失'}`，前端会显示加载失败。重新跑一遍 `/api/solve` 写入即可。

**Q: calibrated/ 什么时候会有东西？**
A: 等用户上传真实材料级/节点级试验 CSV 后，跑 `calibrate.js` 拟合 E、sigma_design、mu 等参数，再更新 `param/criteria_frozen.json`。
