/* offline.js — 生成「离线证据包」zip（评委断网、服务器关闭也能重跑核对）。
 *
 * 包内容：
 *   README.md            说明 + 关键数字 + 三条复现命令 + 局限
 *   rerun.js             离线重跑核对脚本（零依赖，Node >= 18）
 *   kernel/engine.js     与本项目线上服务同一份计算内核打包产物
 *   data/param|result|evidence/*.json   冻结的三层数据
 *   sample_body.json     /api/solve 的完整请求体样例
 *   manifest.json        每个文件的 SHA-256 与字节数
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { buildZip } = require('./zip.js');

const ROOT = path.resolve(__dirname, '..', '..');
const DATA = path.join(ROOT, 'server', 'data');

const PARAM_FILES = ['criteria_frozen.json', 'criteria_frozen_genmesh.json', 'criteria_frozen_genmesh_v3.json', 'criteria_frozen_genmesh_v3_mat.json'];
const RESULT_FILES = [
  'result_level1.json', 'result_level2.json', 'result_level3.json',
  'gen_result_level1.json', 'gen_result_level2.json', 'gen_result_level3.json',
  'gen3_result_level1.json', 'gen3_result_level2.json', 'gen3_result_level3.json',
  'gen4_result_level1.json', 'gen4_result_level2.json', 'gen4_result_level3.json',
  'gen_iteration.json', 'gen_material.json',
  'threshold_scan.json', 'truss_frame_deviation.json', 'boundary_intervals.json',
  'c3_critical.json', 'c3_iteration_sequence.json',
];
const EVIDENCE_FILES = [
  'independent_benchmarks.json', 'ai_error_timeline.json', 'limitation_chapter.json',
  'evidence_snapshot.json', 'import_probe.json', 'ocr_probe.json', 'upload_chain_probe.json',
];

function readJsonFile(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

/* 数值格式化（2026-12-01）：null/缺值 → '—'，绝不 Number(null)=0 打成 0.0000 */
const num = (v, n = 4) => (v == null || v === '' || !Number.isFinite(Number(v)) ? '—' : Number(v).toFixed(n));
/* 三态标签：通过 / 不通过 / 不可判定（缺输入） */
const passText = (x) => (x == null || x.ratio == null || x.pass == null) ? '不可判定' : (x.pass ? '通过' : '未通过');

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function buildReadme({ group, generatedAt, frozen, levels, seq, limitations, entries, gen, genLevels, meshDoc, gen3, gen3Levels, mesh3Doc, genMat, genMatLevels, meshMatDoc, iteration }) {
  const df = frozen.design_factors || {};
  const dv = (frozen.structure && frozen.structure.design_variables) || {};

  const levelRows = levels.map(({ n, j }) => {
    const c3 = (j.criteria || []).find((c) => c.id === 'C-3') || {};
    return `| L${n} ${j.load_desc || ''} | ${num(j.responses.deflection_mm)} mm | ${num(j.responses.member_stress_MPa)} MPa | ${num(c3.ratio)} | ${passText(c3)} |`;
  }).join('\n');

  const ladderRows = (seq.section_ladder || []).map((r) =>
    `| ${r.section} | ${num(r.A, 2)} | ${num(r.I_min)} | ${num(r.lambda, 1)} | ${num(r.sigma_cr_MPa)} | ${num(r.ratio)} | ${passText(r)} |`
  ).join('\n');

  const limitRows = (limitations.items || []).map((s, i) => `${i + 1}. ${s}`).join('\n');

  const fileRows = entries.map((e) =>
    `| ${e.name} | ${e.bytes} | \`${e.sha256.slice(0, 16)}…\` |`
  ).join('\n');

  const checkCount = 3 * (2 + 12) + (seq.section_ladder || []).length * 2;
  const genCheckCount = 3 * (2 + 12);
  const genRows = genLevels.map(({ n, j }) => {
    const c3 = (j.criteria || []).find((c) => c.id === 'C-3') || {};
    const c2 = (j.criteria || []).find((c) => c.id === 'C-2') || {};
    const c5 = (j.criteria || []).find((c) => c.id === 'C-5') || {};
    return `| G${n} ${j.label} | ${num(j.responses.deflection_mm, 2)} mm | ${num(j.responses.member_stress_MPa, 2)} MPa | ${num(c2.ratio, 2)} | ${num(c3.ratio)} | ${num(c5.ratio, 2)} |`;
  }).join('\n');

  const gen3Rows = gen3Levels.map(({ n, j }) => {
    const c = (id) => (j.criteria || []).find((x) => x.id === id) || {};
    return `| G3-${n} ${j.label} | ${num(j.responses.deflection_mm)} mm | ${num(j.responses.member_stress_MPa, 3)} MPa | ${num(c('C-1').ratio, 3)} | ${num(c('C-2').ratio, 3)} | ${num(c('C-3').ratio, 3)} | ${num(c('C-4').ratio, 3)} | ${num(c('C-5').ratio, 3)} | ${num(c('C-6').ratio, 3)} | ${j.all_pass ? '全通过' : '未通过'} |`;
  }).join('\n');

  const genMatRows = genMatLevels.map(({ n, j }) => {
    const c = (id) => (j.criteria || []).find((x) => x.id === id) || {};
    return `| G4-${n} ${j.label} | ${num(j.responses.deflection_mm)} mm | ${num(j.responses.member_stress_MPa, 3)} MPa | ${num(c('C-1').ratio, 3)} | ${num(c('C-2').ratio, 3)} | ${num(c('C-3').ratio, 3)} | ${num(c('C-4').ratio, 3)} | ${num(c('C-5').ratio, 3)} | ${num(c('C-6').ratio, 3)} | ${j.all_pass ? '全通过' : '未通过'} |`;
  }).join('\n');

  const matRows = ((genMat && genMat.material_usage && genMat.material_usage.rows) || []).map((r) => {
    const status = !r.allowed ? '**非赛题材料**' : (r.pass ? '用量内' : '**超用量**');
    return `| ${r.section} | ${r.label} | ${r.count} | ${r.total_length_mm} | ${r.limit_mm == null ? '—' : r.limit_mm} | ${r.roots_needed == null ? '—' : r.roots_needed + ' / ' + r.roots_limit} | ${r.max_piece_mm} | ${r.mass_g == null ? '—' : r.mass_g} | ${status} |`;
  }).join('\n');

  const iterRows = ((iteration && iteration.matrix) || []).map((r) => {
    const l2 = r.cases.level2_6kg_asym || {};
    const cr = l2.criteria || {};
    const q = (id) => (cr[id] ? num(cr[id].ratio, 3) : '—');
    return `| ${r.topology} | ${r.section} | ${r.counts.nodes}/${r.counts.bars} | ${num(l2.deflection_mm, 3)} | ${q('C-1')} | ${q('C-2')} | ${q('C-3')} | ${q('C-4')} | ${q('C-5')} | ${q('C-6')} | ${r.material ? r.material.status : '—'} | ${r.all_pass ? '全通过' : '失败'} |`;
  }).join('\n');

  return `# 输电塔 AI 辅助设计与仿真建模 · 离线证据包

- 赛题包络内冻结组：**${genMat ? genMat.version : (gen3 ? gen3.version : (gen ? gen.version : '缺失'))}**（画布/求解/计算书共用 ${meshMatDoc ? meshMatDoc.counts.nodes + '/' + meshMatDoc.counts.bars : (mesh3Doc ? mesh3Doc.counts.nodes + '/' + mesh3Doc.counts.bars : (meshDoc ? meshDoc.counts.nodes + '/' + meshDoc.counts.bars : '—'))} 网格${genMat ? '，混合截面 3×3 / 6×1 / 2×2' : ''}）
- 全 3×3 对照（超用量）：**${gen3 ? gen3.version : '缺失'}**（44/173，六判据通过但需 23 根 930 原材）
- 旧模板冻结组：**${group}**（18/56，仅对照）
- 生成时间（UTC）：${generatedAt}
- 包内文件：${entries.length + 2} 个（含本说明与 \`manifest.json\`；清单与 SHA-256 见后者）
- 唯一依赖：**Node.js ≥ 18**（不需要 \`npm install\`，不需要联网）

## 这是什么

本包把项目的**参数层、结果层、验证证据层** JSON，连同**生成这些数字的同一份计算内核**，
以及一个离线核对脚本打在一起。目的只有一个：让评委在**断网、服务器关闭**的情况下，
解压后一条命令把关键数字重新算一遍，并与冻结快照逐项比对。

## 30 秒上手

1. 确认本机有 Node.js ≥ 18：\`node -v\`
2. 在解压后的目录执行：

\`\`\`
node rerun.js
\`\`\`

3. 看到最后一行 \`[OK] ... 全部通过\`，说明包内 JSON 的每个核对项都能被包内内核独立复算出来。

## 它不是"再打印一遍结果"

\`rerun.js\` 的流程是：

1. 读 \`data/param/criteria_frozen.json\`（冻结参数：截面 ${dv.section_id || '2x2'}、γm=${df.gamma_m}、μ=${df.euler_mu}、E=${(frozen.material_ref || {}).E_GPa} GPa）；
2. 调 \`kernel/engine.js\` 的真实求解器（与线上 \`/api/solve\` 同一份代码）复算；
3. 把结果与 \`data/result/result_level{1,2,3}.json\`、\`data/result/c3_iteration_sequence.json\` **逐项比对**；
4. 容差 5e-4 + 1e-5 相对；任何一项超出即打印 FAIL 并返回退出码 1。

核对范围：旧模板 3 工况 ×（位移 + 应力 + 6 条判据比值 + 通过标志）+ C-3 截面阶梯 9 档 × 2 = **${checkCount} 项**；
统一网格 v2（44/155，2x2）3 工况 × 14 项 = **${genCheckCount} 项**；
全 3x3（44/173）3 工况 × 14 项 = **${genCheckCount} 项**；
赛题包络内混合截面（44/173）3 工况 × 14 项 = **${genCheckCount} 项**。合计 **${checkCount + genCheckCount * 3} 项**。
旧模板的 **${checkCount} 项保持不动**，v2 / v3 / v3-mat 三组也都保持可复现，保证历史快照不被改写。

## 包内有什么

| 路径 | 内容 |
|---|---|
| \`README.md\` | 本说明 |
| \`rerun.js\` | 离线重跑核对脚本 |
| \`kernel/engine.js\` | 计算内核（直接刚度法 + 六判据 + C-3 Euler 复核） |
| \`data/param/\` | 冻结阈值组 \`criteria_frozen.json\`（旧模板）、\`criteria_frozen_genmesh.json\`（v2 44/155）与 \`criteria_frozen_genmesh_v3.json\`（v3 44/173） |
| \`data/model/\` | \`generated_mesh.json\`（v2）与 \`generated_mesh_v3.json\`（v3）：交给内核的节点/杆件/截面/支座/挂点原始表 |
| \`data/result/\` | 三工况实算（旧模板 + v2 + v3）、选型迭代矩阵 \`gen_iteration.json\`、阈值扫描、双维度偏差、边界区间、C-3 临界条件与迭代序列 |
| \`data/evidence/\` | 独立基准、AI 出错档案、局限章节、证据快照、导入与 OCR 摸底 |
| \`sample_body.json\` | \`POST /api/solve\` 的完整请求体样例 |
| \`manifest.json\` | 每个文件的字节数与 SHA-256 |

## 关键数字（与 data/result/*.json 完全一致）

三工况（原设计截面 ${dv.section_id || '2x2'}，负载 4kg / 6kg 不对称 / 12kg）：

| 工况 | 挂点挠度 | 最大杆件应力 | C-3 验算比 R=σ/σ_cr | 结论 |
|---|---|---|---|---|
${levelRows}

## 统一网格 v2（画布 = 求解 = 计算书）

旧模板是把 18 节点 / 56 杆硬编码在 \`buildTowerModel\` 里，画布 44/155 从未参与计算。
v2 把生成器输出直接交给内核：节点、杆件、逐杆截面、支座、挂点全部来自 \`data/model/generated_mesh.json\`。
同一张网、同一份内核，三工况结果如下：

| 工况 | 最大位移 | 最大杆件应力 | C-2 | C-3 | C-5 |
|---|---|---|---|---|---|
${genRows}

变化原因（如实写，不修饰）：旧模板 4 个 200mm 高大层，控制杆 L=305.45mm、λ=529.06、σ_cr=0.2116MPa，C-3=35.56；
统一网格 9 层，杆长 67.7mm、λ=117.26、σ_cr=4.3067MPa，C-3 降到 1.44（L2）。
但同一张网也暴露画布横担只是“端部—中点”单根悬臂，缺锥杆/拉杆，2×2 截面下 C-2=135.33、C-5=750.83，塔在 6kg 下不成立。
旧模板的 35.56 与统一网格的 1.44 是两个口径，标签分清，不混用。

## 统一网格 v3（完成构造，3x3，44 / ${mesh3Doc ? mesh3Doc.counts.bars : '173'}）

v2 暴露两个问题：横担端部只是单根悬臂；2x2 主材压杆 C-3 仍超限。
v3 按受力补构造（\`data/model/generated_mesh_v3.json\`）：

- **锥杆 4 根**（端部→同层同侧两角，水平）：与两根根杆组成平面三角形，承水平力与扭矩，锁住横担平面内转动；
- **拉杆 4 根**（端部→上方顶层同侧两角，斜向受拉）：挂点下压时拉杆变长、杆内为轴拉，把竖向荷载直接吊到塔身，根杆由悬臂受弯改为两点吊挂；
- **横隔斜杆 10 根**（每层 1 根，偶数层 0–2、奇数层 1–3）：闭合横隔由四边形变三角隔板，自身可传剪力。

| 工况 | 最大位移 | 最大应力 | C-1 | C-2 | C-3 | C-4 | C-5 | C-6 | 结论 |
|---|---|---|---|---|---|---|---|---|---|
${gen3Rows}

C-3 只校核压杆（Euler），受拉杆不参与——横担拉杆是受拉构件，套屈曲公式会得出假失稳。

## 材料用量：赛题表1包络（本轮新增的关键核对）

全塔统一 3x3 虽然六判据全通过，但总长 **20805.9 mm**，排料需 **23 根 930 原材**，超赛题"每类 10 根"上限，**不可直接施工**。
按"3x3 只给 C-3 控制压杆、6x1 只给全程受拉杆、其余 2x2"混合分配，得到赛题包络内的最小可行方案：

| 截面 | 赛题规格 | 杆数 | 总长 mm | 上限 mm | 排料根数 | 最大单件 mm | 质量 g | 状态 |
|---|---|---|---|---|---|---|---|---|
${matRows}
合计质量 **${genMat ? genMat.total_mass_with_screws_g : '—'} g**（含 6 颗螺丝，1 g/颗）· 单件最大 ${genMat && genMat.material_usage ? Math.max(...genMat.material_usage.rows.map((r) => r.max_piece_mm)) : '—'} mm ≤ 930 mm。

| 工况 | 最大位移 | 最大应力 | C-1 | C-2 | C-3 | C-4 | C-5 | C-6 | 结论 |
|---|---|---|---|---|---|---|---|---|---|
${genMatRows}

原文（original.docx 表1）：竹杆 930×2×2.0 / 930×3×3.0 / 930×6×1.0 各 10 根；竹皮 1250×430×0.20 / 0.35 各 1 张；502 胶 4 瓶；自攻螺钉 ≤8 颗。
**参赛队使用的材料仅限于组委会提供的材料**——箱形 5×5/6×6/10×10 与圆管 10×1 不在表内，只能作建模假定，不能当可行方案。

## 选型迭代矩阵（3 拓扑 × 8 截面 × 3 工况，全部真实求解）

从 2x2 往上试，每一版都重算三工况六判据。下表给 L2 6kg 不对称的值（完整三工况见 \`data/result/gen_iteration.json\`）：

| 拓扑 | 截面 | 节点/杆 | L2 位移 mm | C-1 | C-2 | C-3 | C-4 | C-5 | C-6 | 材料 | 结论 |
|---|---|---|---|---|---|---|---|---|---|---|---|
${iterRows}

结论（与 \`gen_iteration.json\` 的 conclusion 字段一致）：
${iteration && iteration.conclusion ? iteration.conclusion.note : '—'}
2x2 的失败项：${iteration && iteration.conclusion ? (iteration.conclusion.two_by_two.detail || []).map((x) => `${x.topology}（${(x.fail || []).join('、') || '无'}）`).join('；') : '—'}。
注意 6x1 与 bark_double 虽然面积不小，但 I_min 太小，长细比过大，仍是压杆失稳而不是强度不足。

C-3 截面阶梯（旧模板，同一控制杆、同一工况 ${seq.load_case || 'L2'}，只换截面）：

| 截面 | A (mm²) | I_min (mm⁴) | 长细比 λ | σ_cr (MPa) | C-3 比值 | 结论 |
|---|---|---|---|---|---|---|
${ladderRows}

> C-3 判据：R = σ / σ_cr，σ_cr = π²E/(μL/r)²，r = √(I_min/A)；R ≤ 1 为通过；只校核压杆。
> 要点：原设计按"长细比 150 一刀切"判通过是**假通过**。
> 在旧模板口径（305mm 长杆）下，2x2/3x3 都失稳，直到 6×6 箱形才首次通过；
> 在完成构造的 v3 网格（杆长缩短到 67.7mm）下，3x3 即可通过——两个口径分开写，不混用。

## 三条复现命令

1. **离线重跑核对**（本包，断网可跑）：
\`\`\`
node rerun.js
\`\`\`
2. **起本地服务逐页复核**（需项目源码，非本包）：
\`\`\`
node server/index.js
:: 浏览器打开 http://127.0.0.1:8000/design.html
\`\`\`
3. **全量 V&V 验证套件**（需项目源码）：
\`\`\`
npm run verify
\`\`\`

## 局限（如实写死，不修饰）

项目当前 5 条局限（与 \`data/evidence/limitation_chapter.json\` 一致）：

${limitRows}

## 完整性校验

\`manifest.json\` 记录每个文件的 SHA-256。PowerShell 可这样核对单个文件：

\`\`\`
Get-FileHash .\\data\\result\\result_level2.json -Algorithm SHA256
\`\`\`

| 文件 | 字节 | SHA-256（前 16 位） |
|---|---|---|
${fileRows}
`;
}

function buildSampleBody(frozen) {
  const df = frozen.design_factors || {};
  const mat = frozen.material_ref || {};
  const dv = frozen.structure.design_variables || {};
  return {
    schema_version: '1.0',
    solver: 'formula',
    case_id: 'sample-L2',
    load_case: 'level2_6kg_asym',
    material: {
      E_GPa: mat.E_GPa, tensile_MPa: mat.tensile_MPa,
      compressive_MPa: mat.compressive_MPa, density_g_cm3: mat.density_g_cm3,
      value_kind: 'reference',
    },
    structure: { preset: 'transmission_tower', design_variables: dv },
    criteria_config: { gamma_m: df.gamma_m, euler_mu: df.euler_mu },
  };
}

/** 生成离线包 zip（Buffer）。每次请求重建，包体约 100KB，开销可忽略。 */
function buildOfflinePackage() {
  const entries = [];
  const add = (name, data) => {
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
    entries.push({ name, data: buf, bytes: buf.length, sha256: sha256(buf) });
  };

  const frozen = readJsonFile(path.join(DATA, 'param', 'criteria_frozen.json'));
  const group = frozen.version || 'v1-frozen';
  const levels = [1, 2, 3].map((n) => ({ n, j: readJsonFile(path.join(DATA, 'result', `result_level${n}.json`)) }));
  const seq = readJsonFile(path.join(DATA, 'result', 'c3_iteration_sequence.json'));
  const limitations = readJsonFile(path.join(DATA, 'evidence', 'limitation_chapter.json'));
  const gen = readJsonFile(path.join(DATA, 'param', 'criteria_frozen_genmesh.json'));
  const genLevels = [1, 2, 3].map((n) => ({ n, j: readJsonFile(path.join(DATA, 'result', `gen_result_level${n}.json`)) }));
  const meshDoc = readJsonFile(path.join(DATA, 'model', 'generated_mesh.json'));
  const gen3 = readJsonFile(path.join(DATA, 'param', 'criteria_frozen_genmesh_v3.json'));
  const gen3Levels = [1, 2, 3].map((n) => ({ n, j: readJsonFile(path.join(DATA, 'result', `gen3_result_level${n}.json`)) }));
  const mesh3Doc = readJsonFile(path.join(DATA, 'model', 'generated_mesh_v3.json'));
  const genMat = readJsonFile(path.join(DATA, 'param', 'criteria_frozen_genmesh_v3_mat.json'));
  const genMatLevels = [1, 2, 3].map((n) => ({ n, j: readJsonFile(path.join(DATA, 'result', `gen4_result_level${n}.json`)) }));
  const meshMatDoc = readJsonFile(path.join(DATA, 'model', 'generated_mesh_v3_mat.json'));
  const iteration = readJsonFile(path.join(DATA, 'result', 'gen_iteration.json'));

  for (const f of PARAM_FILES) add('data/param/' + f, fs.readFileSync(path.join(DATA, 'param', f)));
  for (const f of RESULT_FILES) add('data/result/' + f, fs.readFileSync(path.join(DATA, 'result', f)));
  for (const f of EVIDENCE_FILES) add('data/evidence/' + f, fs.readFileSync(path.join(DATA, 'evidence', f)));
  add('data/model/generated_mesh.json', fs.readFileSync(path.join(DATA, 'model', 'generated_mesh.json')));
  add('data/model/generated_mesh_v3.json', fs.readFileSync(path.join(DATA, 'model', 'generated_mesh_v3.json')));
  add('data/model/generated_mesh_v3_mat.json', fs.readFileSync(path.join(DATA, 'model', 'generated_mesh_v3_mat.json')));

  add('kernel/engine.js', fs.readFileSync(path.join(ROOT, 'server', 'kernel', 'engine.js')));
  add('rerun.js', fs.readFileSync(path.join(__dirname, 'rerun.template.js')));
  add('sample_body.json', JSON.stringify(buildSampleBody(frozen), null, 2) + '\n');

  const generatedAt = new Date().toISOString();
  const readme = buildReadme({ group, generatedAt, frozen, levels, seq, limitations, entries, gen, genLevels, meshDoc, gen3, gen3Levels, mesh3Doc, genMat, genMatLevels, meshMatDoc, iteration });
  add('README.md', readme);

  const manifest = {
    package: 'tower-evidence-offline',
    frozen_group: group,
    canonical_group: genMat ? genMat.version : (gen3 ? gen3.version : gen.version),
    canonical_mesh: {
      topology: 'v3',
      nodes: meshMatDoc ? meshMatDoc.counts.nodes : (mesh3Doc ? mesh3Doc.counts.nodes : meshDoc.counts.nodes),
      bars: meshMatDoc ? meshMatDoc.counts.bars : (mesh3Doc ? mesh3Doc.counts.bars : meshDoc.counts.bars),
      section: genMat ? 'mixed (3x3/6x1/2x2)' : (gen3 ? gen3.mesh.generator.section : gen.mesh.generator.section),
    },
    material_usage: genMat ? genMat.material_usage : null,
    uniform_3x3_over_usage: true,
    legacy_v2_mesh: { nodes: meshDoc.counts.nodes, bars: meshDoc.counts.bars, section: gen.mesh.generator.section },
    iteration_file: 'data/result/gen_iteration.json',
    material_file: 'data/result/gen_material.json',
    generated_at_utc: generatedAt,
    node_requirement: '>=18',
    how_to_run: 'node rerun.js',
    entries: entries.map((e) => ({ name: e.name, bytes: e.bytes, sha256: e.sha256 })),
  };

  return buildZip(entries.concat([{ name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8') }]));
}

module.exports = { buildOfflinePackage };
