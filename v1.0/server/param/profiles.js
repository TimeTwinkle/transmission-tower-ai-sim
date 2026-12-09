/* server/param/profiles.js
 * 五个二级入口的字段 profile —— 共用底座，差异只在"取哪些、必哪些、能不能假定"
 * ---------------------------------------------------------------------
 * 共用的是什么
 *   共用：字段定义（id / 名称 / 单位 / 硬区间 / 别名 / 证据等级）—— 唯一真源在 field-library.js
 *   共用：结构几何包（geom.*）五个入口都用，谁也不许另抄一份
 *   不共用：某次任务里的"取值"。同一个字段在 T2 是 600mm、在 R2 是 1200mm，
 *           各自落在自己的任务快照里，绝不互相覆盖
 *
 * 差异的六个轴
 *   ① 是否抽取      T1 不抽取（回放已固化产物）
 *   ② 字段范围      packs 决定
 *   ③ 必需集合      field.required ∪ profile.extra_required
 *   ④ 缺省策略      allow_assumption：只有 R2 允许"设计假定"，且必须写进报告
 *   ⑤ 证据下限      min_evidence
 *   ⑥ 写入方向      readonly：R1 只读，要改只能另存副本
 * --------------------------------------------------------------------- */
'use strict';

const { FIELDS, byId, DIMS } = require('./field-library');

/* 包 = 维度分组。入口只引用包，不复制字段。 */
const PACKS = {
  struct: { id: 'struct', label: '结构几何包', dims: ['geometry'] },
  load: { id: 'load', label: '荷载工况包', dims: ['loads'] },
  material: { id: 'material', label: '材料包', dims: ['material'] },
  connect: { id: 'connect', label: '连接构造包', dims: ['connection'] },
  process: { id: 'process', label: '工序包', dims: ['sequence'] },
  criteria: { id: 'criteria', label: '判据包', dims: ['criteria'] },
  boundary: { id: 'boundary', label: '边界包', dims: ['boundary'] }
};

const COMPETE_REQUIRED = [
  'load.symmetric_pattern', 'load.asymmetric_ratio', 'load.load_stage_count',
  'geom.cross_arm_count', 'geom.base_plate_size', 'crit.test_pass'
];

const PROFILES = [
  {
    id: 't1_builtin',
    label: 'T1 内置竞赛案例',
    mode: 'replay',
    packs: ['struct', 'criteria', 'load', 'material', 'connect', 'process', 'boundary'],
    extra_required: [],
    allow_assumption: false,
    min_evidence: ['DECLARED', 'SPEC'],
    readonly: true,
    note: '不抽取、不跑 LLM：直接回放已固化产物；字段库只用于展示与对比，不重新解读'
  },
  {
    id: 't2_upload',
    label: 'T2 上传赛题',
    mode: 'extract',
    packs: ['struct', 'load', 'material', 'connect', 'process', 'criteria', 'boundary'],
    extra_required: COMPETE_REQUIRED,
    allow_assumption: false,
    min_evidence: ['DECLARED', 'SPEC'],
    readonly: false,
    note: '赛事口径：结构几何与荷载必须显式给出，不许假定；工序/连接规则也要取'
  },
  {
    id: 't3_ai',
    label: 'T3 AI 出题挑战',
    mode: 'extract',
    packs: ['struct', 'load', 'material', 'connect', 'process', 'criteria', 'boundary'],
    extra_required: COMPETE_REQUIRED,
    allow_assumption: false,
    min_evidence: ['DECLARED', 'SPEC'],
    readonly: false,
    note: '与 T2 同字段，但入口先过 JSON 校验器：字段/量纲/越界不合格直接拒收'
  },
  {
    id: 'r1_review',
    label: 'R1 复核计算',
    mode: 'extract',
    packs: ['struct', 'load', 'material', 'criteria', 'boundary'],
    extra_required: ['crit.safety_factor_req', 'crit.stress_limit', 'bnd.support_condition', 'bnd.fixed_nodes', 'mat.allowable_stress'],
    allow_assumption: false,
    min_evidence: ['SPEC', 'SECOND_SOLVER', 'THIRD_PARTY_SOLVER'],
    readonly: true,
    note: '只读原计算书：连接与工序细节不强制；要改必须另存副本再算'
  },
  {
    id: 'r2_zero',
    label: 'R2 从零设计',
    mode: 'extract',
    packs: ['struct', 'load', 'material', 'connect', 'criteria', 'boundary', 'process'],
    extra_required: ['geom.layer_count', 'geom.layer_height', 'mat.material_type', 'mat.density', 'mat.elastic_modulus', 'crit.deflection_limit', 'bnd.fixed_nodes', 'load.dead_load'],
    allow_assumption: true,
    min_evidence: ['APPROX', 'DECLARED', 'SPEC'],
    readonly: false,
    note: '允许设计假定（APPROX），但每条假定必须进入报告，不许静默补值'
  }
];

const BY_ID = new Map(PROFILES.map((p) => [p.id, p]));

function profile(id) { return BY_ID.get(id) || null; }
function allProfiles() { return PROFILES.slice(); }

/* 入口可用字段 = 各包维度下的字段并集（按 id 去重，顺序稳定） */
function fieldsFor(id) {
  const p = profile(id);
  if (!p) throw new Error('未知入口 profile: ' + id);
  const dims = new Set();
  for (const pid of p.packs) {
    const pack = PACKS[pid];
    if (!pack) throw new Error('未知字段包: ' + pid + ' @ ' + id);
    for (const d of pack.dims) dims.add(d);
  }
  return FIELDS.filter((f) => dims.has(f.dim));
}

/* 入口必需字段 = 全局 required ∪ 入口 extra_required */
function requiredFor(id) {
  const p = profile(id);
  if (!p) throw new Error('未知入口 profile: ' + id);
  const extra = new Set(p.extra_required);
  for (const fid of extra) if (!byId(fid)) throw new Error('extra_required 指向不存在的字段: ' + fid + ' @ ' + id);
  const scope = new Set(fieldsFor(id).map((f) => f.id));
  return FIELDS.filter((f) => scope.has(f.id) && (f.required || extra.has(f.id)));
}

function summary(id) {
  const p = profile(id);
  const fields = fieldsFor(id);
  const req = requiredFor(id);
  return {
    id: p.id,
    label: p.label,
    mode: p.mode,
    packs: p.packs,
    fields: fields.length,
    required: req.length,
    shared_struct: fields.filter((f) => f.dim === 'geometry').length,
    allow_assumption: p.allow_assumption,
    min_evidence: p.min_evidence,
    readonly: p.readonly
  };
}

function allSummaries() { return PROFILES.map((p) => summary(p.id)); }

/* 一致性自检：包→维度→字段都必须存在，且入口必需项必须落在可用范围内 */
function validate() {
  const issues = [];
  for (const pid of Object.keys(PACKS)) {
    for (const d of PACKS[pid].dims) if (!DIMS[d]) issues.push('包 ' + pid + ' 引用了未知维度 ' + d);
  }
  for (const p of PROFILES) {
    const scope = new Set(fieldsFor(p.id).map((f) => f.id));
    for (const fid of p.extra_required) {
      if (!byId(fid)) issues.push(p.id + ' 的 extra_required 不存在: ' + fid);
      else if (!scope.has(fid)) issues.push(p.id + ' 的 extra_required 不在其字段范围内: ' + fid);
    }
  }
  return issues;
}

module.exports = { PACKS, PROFILES, profile, allProfiles, fieldsFor, requiredFor, summary, allSummaries, validate };
