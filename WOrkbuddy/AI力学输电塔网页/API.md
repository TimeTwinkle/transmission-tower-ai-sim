# API 说明

## v2.0 新增接口（2026-11-20）

### GET /api/product
产品定位、验算范围/非受理范围、术语口径字典、判据专业名称与失效机制。前端所有措辞的唯一来源，杜绝"模拟/兜底/占位"等非专业表述。
```json
{ "name": "输电塔结构辅助设计验证台", "purpose": "...", "scope": [...],
  "non_scope": [...], "terms": {...}, "criteria_labels": {...} }
```

### POST /api/intake/analyze
**识别 + 验收一步完成**（拒绝检验的核心接口）。
请求：
```json
{ "kind": "design_book | cad", "text": "文件文本", "filename": "xxx.txt",
  "declared": { "section_id": "3x3", "E_GPa": 6, "tower_height_mm": 600, "density_g_cm3": 0.8 } }
```
响应：
```json
{
  "parsed": { "parser": "evidence_based | dxf_entity_level", "extracted": {...},
              "evidence": [{"field","raw","line","text"}], "unresolved": [...] },
  "intake": {
    "verdict": "accepted | rejected",
    "structure_classification": {...},
    "checks": [{"gate":"G1|G2|G3","label","pass","items|evidence"}],
    "reject_reasons": [{"gate","code","message","action"}],
    "warnings": [...], "summary": "..."
  }
}
```
三道硬门槛：`G1` 结构类型须为输电塔（梁/板/桥/框架特征直接拒）；`G2` 截面/弹模/塔高/密度齐全且标注来源；`G3` 弹模量级、截面合法性、塔高包络自洽。`verdict=rejected` 时前端锁死，不得进入验算。

实测错位用例（见 `server/_intaketest.js`）：混凝土简支梁、空文件、无结构类型文本、勒勒车 CAD 全部正确拒绝；字段齐全的输电塔计算书正确通过。

---

## v1.0 接口（历史）

Base URL：本地 `http://127.0.0.1:3124`（可用 `PORT` 环境变量改端口）。
所有响应 JSON；预检 `OPTIONS` 与跨域头已开。请求体上限 5MB。

## GET /api/health
服务与内核状态。
```json
{ "ok": true, "service": "node-compute", "schema_version": "1.0",
  "solvers": ["formula","surrogate","midas"],
  "midas": { "configured": false, "url_set": false, "key_set": false, "note": "..." } }
```
注：只报是否配置，不返回任何凭据值。

## GET /api/schema
前端零硬编码的来源：包络、材料参考、截面库、三级工况、六判据来源、建模假定、偏差表表头。
截面 key：`2x2 / 3x3 / 6x1 / bark_single / bark_double`。

## GET /api/baseline
内置兜底案例参数（source=`builtin_baseline`，含未压载声明）。前端 Step1 选"内置基线"时取它。

## POST /api/solve
单工况求解。请求体（输电塔预设）：
```json
{
  "schema_version": "1.0", "case_id": "c1", "source": "declared",
  "structure": { "preset": "transmission_tower",
    "design_variables": { "taper_ratio":0.125, "arm_overhang_mm":200,
      "arm_height_mm":85, "section_id":"3x3", "screw_count":4 } },
  "material": { "density_g_cm3":0.8, "tensile_MPa":60, "compressive_MPa":30,
    "E_GPa":6, "value_kind":"reference" },
  "load_case": "level2_6kg_asym", "solver": "formula",
  "custom_loads": { "kg_left":2, "kg_right":4 },
  "criteria_config": { "screw_pullout_N":100, "slenderness_max":150,
    "overturn_FS_min":1.5, "deflection_ratio_den":250 }
}
```
- `custom_loads`：可选，声明左右挂点 kg（此时 `load_case` 用任意未注册名即可走自定义分支）；不传则用三级预设。
- `criteria_config`：可选，覆盖默认判定阈值；传了则输出 `meta.threshold_overridden=true`。
- `source`：`declared`/`design_book_user`/`cad_user`/`builtin_baseline`。

响应（要点）：
```json
{
  "responses": { "deflection_mm":0.53864, "member_stress_MPa":3.1412,
    "support_reaction_N": {"FX":0,"FY":0,"FZ":2.1738},
    "lift_off_margin":397.83, "top_sway_mm":0.40587,
    "min_foot_FZ_N":2.1738, "pullout_capacity_N":400, "uplift_N":0 },
  "criteria": [ {"id":"C-1","name":"柱脚脱开","pass":true,"margin":1.0,"ratio":0.0,
                 "threshold_source":"...","threshold_overridden":false}, ... x6 ],
  "error_budget": {"model_form":0.03935,"calibration":"未量化（...）","discretization":"未量化（...）"},
  "max_error": 0.03935,
  "meta": { "model": {...}, "failure_sequence":["C-3",...], "dimension_compare":[4 行],
            "baseline_notice":"...", "threshold_overridden":false },
  "_debug": { "nodes":{...}, "bars":[...], "member_forces":[...], "reactions":{...},
              "resp_a":{...}, "resp_b":{...} }
}
```
前端 SVG 用 `_debug.nodes/bars/member_forces` 渲染与着色；不在前端重算任何数值。

## POST /api/solve/all
同上参数，额外传 `load_cases: ["level1_4kg_sym",...]` 指定要跑的工况集合（缺省三级全跑）。
响应：`{ "<case>": <solve 响应>, ... }`。

## POST /api/parse/design-book
请求 `{"text":"计算书正文...","filename":"calc.txt"}`。
响应：`{ parser, source_file, extracted:{section_id,density_g_cm3,...}, unresolved:[...],
preview_lines:[...], disclaimer }`。规则提取为草稿，未识别项不填估算值。

## POST /api/parse/cad
请求 `{"text":"DXF 文本...","filename":"a.dxf"}`。
响应：`{ structure:{preset:'generic',nodes,bars,fixed_nodes:[],load_nodes:[]},
stats:{entities,nodes,bars}, warnings:[...], disclaimer }`。
只做几何提取；约束/荷载/材料由用户声明。

## 输入校验
越界参数返回 HTTP 400 + `{"error":"输入校验失败","details":[...]}`。
例：`taper_ratio=0.30` 被拒、`section_id` 非法被拒、generic 缺固定/加载节点被拒。

## 启动
```
cd AI力学输电塔网页
node server/index.js          # 默认 127.0.0.1:3124
PORT=4000 node server/index.js
```
零 npm 依赖（仅 node: 内置模块）。浏览器打开 `http://127.0.0.1:3124/`。
公网发布用花生壳 CLI 的隧道/托管指向该服务端口（见 REPRODUCE.md）。
