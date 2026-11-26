/* verify.js — 识别结果验收门（拒绝检验的心脏）。
 *
 * 设计依据（MACA 参考包诚信口径）：
 *   - 只报告可机器核实的证据，不替用户下"合格"结论；
 *   - 未取得真值 → 不予结论；口径矛盾 → 摆出来，不吞掉；
 *   - 不靠 try/except 静默吞解析失败，判据必须落到具体数字字段。
 *
 * 三条硬门槛（任一不过 → rejected，禁止进入验算）：
 *   G1 结构类型匹配：必须是输电塔结构，不是梁/板/桥/框架等无关结构；
 *   G2 关键字段齐全：计算模型必需的字段已从资料抽取或由用户声明，且标注来源；
 *   G3 量级与口径自洽：字段在物理合理区间，且相互不矛盾。
 *
 * 纯函数，零 IO/网络/DOM。
 */
'use strict';
const { FIXED_ENVELOPE, SECTIONS } = require('../core/schema');

// 结构类型识别特征：输电塔 vs 其它结构
const TOWER_SIGNALS = [
  { id: 'S-tower-name', re: /输电塔|电力塔|铁塔|猫头塔|酒杯塔|直线塔|耐张塔|塔架|塔身|格构塔/i, label: '输电塔结构名称' },
  { id: 'S-arm', re: /横担/i, label: '横担构件' },
  { id: 'S-bamboo', re: /竹杆|竹皮|竹条|竹材|毛竹|顺纹/i, label: '竹质材料' },
  { id: 'S-hang', re: /挂点|导线|地线|绝缘|悬垂/i, label: '挂点/导线' },
  { id: 'S-taper', re: /收分|四棱台|四棱锥|格构/i, label: '塔身收分/结构形式' },
];

// 明确排除：这些特征强命中时判为"非输电塔"（即便个别词沾边）
const FOREIGN_SIGNALS = [
  { id: 'F-beam', re: /钢筋混凝土简支梁|连续梁|桥梁|箱梁|楼板|现浇板/i, label: '梁/板/桥结构' },
  { id: 'F-steel-frame', re: /门式刚架|钢框架|多高层框架|抗震等级/i, label: '建筑框架结构' },
  { id: 'F-rebar', re: /HRB[234]00|钢筋.*根数|配筋率/i, label: '钢筋混凝土配筋' },
];

// 验算必需字段（G2）：key → { label, unit, min, max, note }
const REQUIRED_FIELDS = {
  section_id: { label: '杆件截面规格', check: v => SECTIONS[String(v)], hint: '如 3x3（竹杆 930×3×3.0）' },
  E_GPa: { label: '弹性模量', unit: 'GPa', min: 1, max: 200, hint: '竹材参考值约 6 GPa' },
  tower_height_mm: { label: '塔身高度', unit: 'mm', min: 100, max: 5000, hint: '赛题包络 600mm' },
  density_g_cm3: { label: '材料密度', unit: 'g/cm³', min: 0.1, max: 8, hint: '竹材参考值约 0.8' },
};

function has(v) { return v !== null && v !== undefined && v !== '' && !(typeof v === 'number' && !Number.isFinite(v)); }

/** 结构类型判定：返回 { isTower, confidence, matched[], foreign[] } */
function classifyStructure(text) {
  const t = String(text || '');
  const matched = TOWER_SIGNALS.filter(s => s.re.test(t));
  const foreign = FOREIGN_SIGNALS.filter(s => s.re.test(t));
  const hasName = matched.some(s => s.id === 'S-tower-name');
  let score = matched.length;
  if (foreign.length >= 1) score -= foreign.length * 2;
  // 结构名称（输电塔/铁塔/塔架等）是强识别信号：真实计算书常把截面/材料参数
  // 放在图片表格中，文本层只剩标题，不能因此误判为"非输电塔"。
  // 但 foreign（梁/板/桥/配筋）命中即否决，防止"梁计算书里提到塔"蒙混过关。
  const isTower = foreign.length === 0 && (hasName || score >= 2);
  return {
    isTower,
    confidence: Math.max(0, Math.min(1, (score + (hasName ? 2 : 0)) / TOWER_SIGNALS.length)),
    matched: matched.map(s => ({ id: s.id, label: s.label })),
    foreign: foreign.map(s => ({ id: s.id, label: s.label })),
    score,
  };
}

/** 验收门主函数。
 *  @param {object} input — { kind, sourceFile, text, extracted, declared }
 *    kind: 'design_book' | 'cad'
 *    extracted: 解析器逐项抽取（含 source 行号/handle）
 *    declared:  用户在声明表填写/确认的值（可补齐 extracted 缺失）
 *  @returns {object} intakeReport — 逐项证据 + 门槛结论 + 拒绝理由
 */
function verifyIntake(input) {
  const { kind, sourceFile, text, extracted = {}, declared = {} } = input || {};
  // 合并：声明值优先（用户确认过的），抽取值打底；记录每个字段来源
  const fields = {};
  const sources = {};
  for (const k of Object.keys(extracted)) {
    if (has(extracted[k])) { fields[k] = extracted[k].value !== undefined ? extracted[k].value : extracted[k]; sources[k] = extracted[k].source || '资料抽取'; }
  }
  for (const k of Object.keys(declared)) {
    if (has(declared[k])) { fields[k] = declared[k]; sources[k] = '用户声明并确认'; }
  }

  const checks = [];
  const rejectReasons = [];
  const warnings = [];

  // ---- G1 结构类型 ----
  let cls;
  if (kind === 'cad') {
    // CAD：按解析出的节点/杆件几何与文字判定
    cls = classifyStructure([text, JSON.stringify(extracted.texts || [])].join('\n'));
    const nNodes = extracted.stats?.nodes || 0;
    const nBars = extracted.stats?.members || 0;
    if (nBars < 8) { cls.isTower = false; cls.matched.push({ id: 'S-min-members', label: `杆件数 ${nBars}（输电塔杆系应≥8）` }); }
  } else {
    cls = classifyStructure(text);
  }
  checks.push({ gate: 'G1', id: 'structure_type', label: '结构类型匹配',
    pass: cls.isTower, evidence: { matched: cls.matched, foreign: cls.foreign, confidence: cls.confidence },
    detail: cls.isTower ? `识别为输电塔结构（命中 ${cls.matched.length} 项特征）` : '未识别为输电塔结构' });
  if (!cls.isTower) {
    const why = cls.foreign.length ? `检出非输电塔结构特征：${cls.foreign.map(f => f.label).join('、')}` : '输电塔特征不足（需命中≥2项：塔名/横担/竹材/挂点/收分）';
    rejectReasons.push({ gate: 'G1', code: 'NOT_TOWER', message: why, action: '本验证台仅受理输电塔结构资料；请提供输电塔计算书或CAD，或改用参数声明方式录入输电塔设计。' });
  }

  // ---- G2 字段完整性 ----
  const fieldChecks = [];
  for (const [k, spec] of Object.entries(REQUIRED_FIELDS)) {
    const v = fields[k];
    const present = has(v);
    let pass = present, detail, errCode = 'MISSING_FIELD';
    if (present) {
      if (spec.check) pass = !!spec.check(v);
      else {
        const num = Number(v);
        pass = Number.isFinite(num) && num >= spec.min && num <= spec.max;
      }
      if (!pass) { errCode = 'FIELD_RANGE'; detail = `${spec.label}=${v}${spec.unit ? spec.unit : ''} 超出合理区间 [${spec.min}, ${spec.max}]`; }
      else detail = `${spec.label} = ${v}${spec.unit || ''}（来源：${sources[k]}）`;
    } else {
      detail = `${spec.label} 未从资料识别，且用户未声明。${spec.hint ? '提示：' + spec.hint : ''}`;
    }
    fieldChecks.push({ key: k, label: spec.label, pass, value: present ? v : null,
      source: sources[k] || null, detail });
    if (!pass) rejectReasons.push({ gate: 'G2', code: errCode, field: k, message: detail,
      action: errCode === 'MISSING_FIELD' ? `请在参数声明中填写「${spec.label}」后重新提交识别。` : `请核对「${spec.label}」的数值与单位。` });
  }
  checks.push({ gate: 'G2', id: 'required_fields', label: '关键参数齐全', pass: fieldChecks.every(f => f.pass), items: fieldChecks,
    detail: fieldChecks.filter(f => !f.pass).length ? `${fieldChecks.filter(f => !f.pass).length} 项关键参数缺失或越界` : '关键参数齐全且均有来源' });

  // ---- G3 量级与口径自洽 ----
  const consistency = [];
  // 3.1 塔高与包络
  if (has(fields.tower_height_mm)) {
    const ok = Math.abs(Number(fields.tower_height_mm) - FIXED_ENVELOPE.tower_height_mm) <= 1;
    consistency.push({ id: 'height_envelope', label: '塔身高度符合赛题包络', pass: ok,
      detail: `${fields.tower_height_mm}mm vs 赛题 ${FIXED_ENVELOPE.tower_height_mm}mm`,
      severity: ok ? 'info' : 'warning' });
    if (!ok) warnings.push({ gate: 'G3', code: 'HEIGHT_DEVIATION', message: `塔身高度 ${fields.tower_height_mm}mm 与赛题包络 ${FIXED_ENVELOPE.tower_height_mm}mm 不符，验算按资料值进行，但需说明偏离理由。` });
  }
  // 3.2 弹性模量量级（常见错误：GPa/MPa 单位混淆）
  if (has(fields.E_GPa)) {
    const e = Number(fields.E_GPa);
    const ok = e >= 1 && e <= 200;
    consistency.push({ id: 'E_unit', label: '弹性模量单位与量级', pass: ok,
      detail: `E=${e} GPa${e > 200 ? '（疑似填成 MPa 或超出竹材量级）' : ''}`, severity: ok ? 'info' : 'error' });
    if (!ok) rejectReasons.push({ gate: 'G3', code: 'E_UNIT_SUSPECT', message: `弹性模量 ${e} GPa 不符合物理量级（竹材约 6 GPa）。`, action: '请核对单位：若为 MPa，请换算为 GPa（÷1000）。' });
  }
  // 3.3 截面规格合法
  if (has(fields.section_id) && !SECTIONS[String(fields.section_id)]) {
    rejectReasons.push({ gate: 'G3', code: 'SECTION_UNKNOWN', message: `截面规格「${fields.section_id}」不在规格库。`, action: `请选择：${Object.keys(SECTIONS).join(' / ')}。` });
    consistency.push({ id: 'section_known', label: '截面规格在库', pass: false, detail: String(fields.section_id), severity: 'error' });
  } else if (has(fields.section_id)) {
    consistency.push({ id: 'section_known', label: '截面规格在库', pass: true, detail: String(fields.section_id), severity: 'info' });
  }
  checks.push({ gate: 'G3', id: 'consistency', label: '量级与口径自洽', pass: rejectReasons.filter(r => r.gate === 'G3').length === 0,
    items: consistency, detail: '' });

  const passed = rejectReasons.length === 0;
  return {
    verdict: passed ? 'accepted' : 'rejected',
    kind, source_file: sourceFile || null,
    structure_classification: cls,
    fields, sources,
    checks,
    reject_reasons: rejectReasons,
    warnings,
    summary: passed
      ? `验收通过：识别为输电塔结构，${fieldChecks.length} 项关键参数齐全且自洽，可进入验算。`
      : `验收未通过：${rejectReasons.length} 项不满足（${[...new Set(rejectReasons.map(r => r.gate))].join('、')}），禁止进入验算。`,
    integrity: {
      rule: '只报告可核实的抽取证据；未识别项不填估算值；结构不符直接拒绝，不硬解析。',
      no_fabrication: true,
    },
  };
}

module.exports = { verifyIntake, classifyStructure, TOWER_SIGNALS, FOREIGN_SIGNALS, REQUIRED_FIELDS };
