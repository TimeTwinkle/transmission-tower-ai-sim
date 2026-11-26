# 架构说明

## v2.0 方向纠偏（2026-11-20 · 当前版本）

委托方指出 v1.0 三处方向性错误，本次纠偏：

| 委托方批评 | v1.0 的问题 | v2.0 的修正 |
|---|---|---|
| 忘了"输电塔辅助设计验证"的初心，做成万能平台 | 前端有"通用杆系"入口，宣称"开放声明任意杆系"，定位漂移到通用有限元平台 | 产品定位收窄为输电塔验证台（`server/core/terms.js` PRODUCT，前端"范围与术语"可查）；撤销通用杆系入口；验算对象仅输电塔 |
| CAD / 计算书没有准确识别流程，任何文件都硬解析，"空对空" | 解析器注释明写"能提取多少提取多少、不做必须包含字段才放行"，截面缺失默认填 `3x3` | 新增 `server/intake/` 验收门：证据级逐项抽取（带原文行号/handle）+ 三道硬门槛（结构类型/字段齐全/量级自洽）；缺失不填估值、结构不符直接拒绝；实测混凝土梁/空文件/勒勒车 CAD 均被正确拒绝 |
| UI 差、措辞保守不专业 | 满屏"模拟/兜底/占位/示意"，步骤名"前置输入/验证配置" | 重做专业工程台 UI（浅色、步骤轨、拖放上传、证据表、判据灯）；术语口径统一由 `/api/product` 提供（收分比例/长细比/欧拉临界/应力比/标定值设计值），判据给出失效机制说明 |

### v2.0 的识别—验收—验算链路

```
资料来源（计算书/CAD/参数声明/内置基线）
        ↓
[Step2] 逐项抽取（evidence_based / dxf_entity_level）
        · 计算书：字段 + 原文行号
        · CAD：LINE/LWPOLYLINE/TEXT/DIMENSION 实体 + 图层/handle
        · 未识别项留空，不填估算值
        ↓
[Step3] 验收门 verifyIntake（拒绝检验的心脏）
        · G1 结构类型匹配（输电塔特征≥2，命中梁/板/桥/框架直接拒）
        · G2 关键参数齐全（截面/E/塔高/密度，均须有来源）
        · G3 量级与口径自洽（GPa/MPa 单位、截面合法性、塔高包络）
        · 不通过 → 列出拒绝码 + 理由 + 处理建议，锁死不得验算
        ↓
[Step4] 验算配置（工况 + 双维度模型 + 可追溯限值）
        ↓
[Step5] 服务端空间杆系有限元求解 → 结构工程图/判据灯/验算账本
```

**诚信口径**（继承参考包 MACA）：未取有效资料不出结论；只摆矛盾不替委托方下"合格"；实测列留空不以计算值替代；内置基线明确未实测、不作验算依据。

---

## v1.0 改造说明（历史）

## 这次改造解决什么

旧版（v0.3）把响应数据内嵌进 `index.html`、在前端用 IDW 插值冒充"计算"，Python `core/` 形同摆设——按钮点了只是查表，没有真实调用内核。本次改造推翻该做法：

| 问题 | 改造后 |
|---|---|
| 计算逻辑写死在 HTML | 前端 `public/app.js` 零公式、零响应量、零判据计算，全部 `fetch` 服务端 |
| Python 文件调不到 | 内核移植为纯 Node `server/core/*.js`，HTTP 服务直接调用，零 Python/numpy 运行时依赖 |
| 静态记录而非动态 demo | 分步 wizard 解锁 + 每次点击真实请求 `/api/solve` 重算 |
| 平台封闭、内置案例冒充真实 | 开放声明任意杆系；内置案例明确标注"未压载·仅兜底·不作复现依据" |
| 声明/说明类内容强制 | 全部降为可选项，不影响计算链路 |

## 三层结构（借鉴参考包 MACA 的可插拔范式）

```
┌─────────────────────────────────────────────┐
│ 输入层  public/ 分步 wizard                  │
│   来源选择 → 结构/参数声明 → 验证配置 → 结果呈现 │
│   （只发 fetch，不计算）                       │
├─────────────────────────────────────────────┤
│ 服务层  server/index.js（Node HTTP）          │
│   /api/solve  /api/solve/all  /api/schema    │
│   /api/parse/design-book  /api/parse/cad     │
│   /api/baseline  /api/health                 │
├─────────────────────────────────────────────┤
│ 计算层  server/core/（纯函数，唯一计算真身）    │
│   schema · geometry · linalg · stiffness     │
│   criteria · compare · solve                 │
│   adapters/midas.js（可选外部引擎，环境变量）   │
└─────────────────────────────────────────────┘
```

## 计算内核（server/core/）

- **linalg.js**：纯 JS 稠密线性代数，部分主元高斯消元，替代 numpy.linalg.solve。
- **geometry.js**：`buildTowerModel`（输电塔预设，参数化四棱台柱身+四棱锥横担）+ `buildGenericModel`（用户声明的任意 nodes/bars）。
- **stiffness.js**：双维度直接刚度法——维度A 空间桁架（3 DOF/节点，铰接）；维度B 空间刚架（6 DOF/节点，含弯曲/扭转梁单元）。差异即模型形式误差。
- **criteria.js**：六条判据 C-1~C-6，支持 `criteria_config` 用户覆盖阈值。
- **compare.js**：双维度对照 + 误差三分类（形式/标定/离散）；实测列恒空。
- **solve.js**：编排纯函数，输入 JSON → 输出 JSON。

**交叉校验**：同一算例（3×3、4 螺钉、二级不对称），Node 内核与旧 Python 内核逐位一致——
挠度 0.53864 mm、应力 3.1412 MPa、柱脚反力 2.1738 N、塔顶侧移 0.40587 mm，
六判据含 C-3 压杆失稳（ratio 3.0394）全部对齐。

## 开放通用性

- 来源四选一：计算书解析 / CAD(DXF) 解析 / 手工声明 / 内置基线。
- 结构两类：`transmission_tower`（5 设计变量）与 `generic`（任意节点+杆件+约束+加载）。
- 工况：三级预设 + `custom_loads`（自声明左右挂点 kg）+ 空载校核。
- 阈值：`criteria_config` 覆盖默认判定阈值。
- 求解器：formula（默认真算）/ surrogate（占位）/ midas（可选，需环境变量）。
- 声明与说明类内容（假定来源、局限声明、对照曲线勾选）均为可选，不进计算硬链路。

## 内置案例的定性

`GET /api/baseline` 返回的参数带 `source='builtin_baseline'` 和 `baseline_notice`：
**未进行实物压载，仅作预览和兜底初版基线，主办方缺少实际案例或计算资料时才调用，不作为复现依据。**
前端 Step1 来源卡、Step2 面板、Step4 来源标注三处均显示该声明。

## MIDAS 可选适配器

`server/adapters/midas.js`：key/URL 只从环境变量读（`MIDAS_API_URL`/`MIDAS_MAPI_KEY` 或 `MIDAS_ENDPOINT`/`MIDAS_API_KEY`），
不写盘、不回显、不进前端。未配置时 `supports()=false`、`status().configured=false`，`/api/health` 如实上报。
当前版本不启用真实 MIDAS 调用（默认公式内核可完成全部演示），接入时按官方 `/DB/SECT`→`/DOC/ANAL`→`/DOC/EXPORT` 骨架补 fetch，
字段名宽松提取，取不到就报错，绝不编造数值。

## 目录

```
AI力学输电塔网页/
├── server/           # Node 计算服务（新真身）
│   ├── index.js      # HTTP + 静态托管
│   ├── core/         # 纯计算内核
│   ├── parse/        # 计算书 / DXF 解析
│   ├── adapters/     # midas 可选
│   ├── _apitest.js   # API 冒烟测试
│   └── _e2etest.js   # 真实 Chrome CDP 端到端测试
├── public/           # 前端（纯交互层）
│   ├── index.html    # 零内嵌数据/公式
│   ├── style.css
│   └── app.js
├── core/ adapters/ serve/ data/ records/   # 旧版 Python 实现（保留作交叉校验与档案）
└── ARCHITECTURE.md / API.md / REPRODUCE.md / DELIVERY.md
```
