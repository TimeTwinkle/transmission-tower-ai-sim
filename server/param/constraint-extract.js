/* constraint-extract.js — 约束文档 → 约束对象 → 参数 / 判据（无 LLM · 确定性）
 * ---------------------------------------------------------------------
 * 输入：已读出的文档纯文本（读取通道由调用方 /api/constraints/extract 负责，失败明确报步）。
 * 输出：
 *   constraints[]  逐条约束对象 { key, field_id, name_cn, dim, op, value, unit, quote, source }
 *   params         { vars, material, loads } 可直接落到工作台参数
 *   criteria       判据清单（原文 crit.* 字段 + 可落到 criteria_config 的阈值）
 *   criteria_cfg   内核 criteria_config 可识别键（仅原文给出的，不编默认值）
 *   unresolved     必需字段里原文没抽到的项（如实列出）
 * 原则：抽不到就是抽不到，不套默认值、不冒充原文。
 * ===================================================================== */
'use strict';
const lib = require('./field-library.js');
const kv = require('./kv-engine.js');
const { SECTIONS } = require('../core/schema.js');
const { parseDesignBook } = require('../parse/designBook.js');

const OP_RULES = [
  { op: '≤', re: /(?:不超过|不大于|不得大于|不得超过|最多|≤|<=|小于等于|上限|以内)/ },
  { op: '≥', re: /(?:不小于|不得小于|不少于|至少|≥|>=|大于等于|下限)/ },
  { op: '±', re: /±|正负/ },
];

function opOf(sentence, field, value) {
  const s = String(sentence || '');
  /* 非量化字段（形状/方式等）不套算子，关系未知 */
  if (value != null && typeof value !== 'number') return null;
  if (/±|正负/.test(s)) return '±';
  for (const r of OP_RULES) if (r.re.test(s)) return r.op;
  /* 量化陈述（几何/材料/连接/荷载）默认等号；判据/边界类未写关系 → null（不可判定） */
  if (field && ['geometry', 'material', 'connection', 'loads'].includes(field.dim)) return '=';
  return null;
}

function detectSection(text) {
  const t = String(text || '');
  /* 只认显式选用/设计截面，不把材料清单里的所有规格当成设计截面 */
  const m = t.match(/(?:截面|采用|选用|设计截面|模型截面)[^。；\n]{0,16}?(2\s*[x×*]\s*2|3\s*[x×*]\s*3|6\s*[x×*]\s*1)/);
  if (m) {
    const s = m[1].replace(/\s/g, '').replace(/[×*]/g, 'x');
    if (SECTIONS[s]) return s;
  }
  return null;
}

function materialSystem(text) {
  const t = String(text || '');
  if (/竹/.test(t)) return 'bamboo_custom';
  if (/钢|Q235|Q355/.test(t)) return 'steel_gb50017';
  if (/木/.test(t)) return 'timber_gb50005';
  return null;
}

function parseLoadCases(text) {
  const t = String(text || '');
  const out = [];
  const marks = [];
  const re = /第([一二三])级(?:加载)?[：:]/g;
  let m;
  while ((m = re.exec(t))) marks.push({ label: '第' + m[1] + '级', level: m[1] === '一' ? 1 : m[1] === '二' ? 2 : 3, start: m.index });
  for (let i = 0; i < marks.length; i += 1) {
    const mk = marks[i];
    const seg = t.slice(mk.start, i + 1 < marks.length ? marks[i + 1].start : Math.min(t.length, mk.start + 240)).split(/图\s*\d+/)[0];
    const each = seg.match(/每(?:边|侧|端)[^\d]{0,4}(\d+(?:\.\d+)?)\s*kg/);
    const lr = seg.match(/(?:左|一侧|一边)[^\d]{0,4}(\d+(?:\.\d+)?)\s*kg[^。；\n]{0,16}?(?:右|另一侧|另一边)[^\d]{0,4}(\d+(?:\.\d+)?)\s*kg/);
    const totM = seg.match(/总重[^\d]{0,4}(\d+(?:\.\d+)?)\s*kg/);
    let kgLeft = null, kgRight = null, total = null;
    if (each) { kgLeft = Number(each[1]); kgRight = Number(each[1]); }
    else if (lr) { kgLeft = Number(lr[1]); kgRight = Number(lr[2]); }
    if (totM) total = Number(totM[1]);
    if (total == null && kgLeft != null && kgRight != null) total = kgLeft + kgRight;
    if (total != null && kgLeft == null && kgRight == null) { kgLeft = total / 2; kgRight = total / 2; }
    if (kgLeft == null || kgRight == null || total == null) continue;
    out.push({
      level: mk.level,
      label: `${mk.label} · ${total}kg${kgLeft === kgRight ? ' 对称' : ' 不对称'}`,
      kg_total: total, kg_left: kgLeft, kg_right: kgRight,
      symmetric: kgLeft === kgRight,
      quote: seg.trim().slice(0, 120),
    });
  }
  return out.sort((a, b) => a.level - b.level);
}

/* 表头行（≥2 个字段别名）→ 下一行（同数量数值单元格）配对取值：解决"表头一行、数值一行"的表格 */
function extractTableFields(text, fields) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim());
  const out = {};
  const splitCells = (line) => line.replace(/^\||\|$/g, '').split('|').map((x) => x.trim());
  for (let i = 0; i < lines.length - 1; i += 1) {
    const cells = splitCells(lines[i]);
    if (cells.length < 2) continue;
    const hitFields = cells.map((c) => fields.find((f) => (f.aliases || []).some((a) => a && a.length >= 2 && c.includes(a))));
    const nHit = hitFields.filter(Boolean).length;
    if (nHit < 2) continue;
    /* 找下一行含 ≥2 个 "数值+单位" 单元格的行 */
    for (let j = i + 1; j < Math.min(lines.length, i + 4); j += 1) {
      const vals = splitCells(lines[j]);
      if (vals.length < 2) continue;
      const parsed = vals.map((v) => {
        const m = v.match(/(-?\d+(?:\.\d+)?)\s*([A-Za-z%℃°²³/·]*(?:\/[A-Za-z²³]+)?)/);
        return m ? { value: Number(m[1]), unit: m[2] || '' } : null;
      });
      if (parsed.filter(Boolean).length < 2) continue;
      const n = Math.min(hitFields.length, parsed.length);
      let got = 0;
      for (let k = 0; k < n; k += 1) {
        if (hitFields[k] && parsed[k]) {
          out[hitFields[k].id] = { value: parsed[k].value, unit: parsed[k].unit || hitFields[k].unit || '', evidence: `${cells[k]} | ${vals[k]}`, confidence: 0.85, from: 'table' };
          got += 1;
        }
      }
      if (got) break;
    }
  }
  return out;
}

function extractFromText(text, opts) {
  const o = opts || {};
  const raw = String(text || '');
  const allFields = lib.all();
  const l1 = kv.extractL1(raw);
  const tableHits = extractTableFields(raw, allFields);
  for (const [id, hit] of Object.entries(tableHits)) if (!l1[id] || l1[id].value == null) l1[id] = hit;
  /* 针对性的确定性正则（修正别名扫描在图表编号/尺寸链上的误命中） */
  const fixHit = (id, re, pick) => {
    const m = raw.match(re);
    if (!m) return;
    const r = pick(m);
    if (r && r.value != null && Number.isFinite(Number(r.value))) {
      l1[id] = { value: Number(r.value), unit: r.unit || '', evidence: m[0].trim().slice(0, 100), confidence: 0.9, ...(r.extra || {}) };
    }
  };
  fixHit('geom.base_plate_size', /底板[^。；\n]{0,24}?(\d+)\s*mm\s*[×x*]\s*(\d+)\s*mm/, (m) => ({ value: Number(m[1]), unit: 'mm', extra: { size: [Number(m[1]), Number(m[2])] } }));
  fixHit('geom.hanging_point_spacing', /(?:挂载点|挂点)[^。；\n]{0,20}?(\d+)\s*mm\s*±\s*(\d+)\s*mm/, (m) => ({ value: Number(m[1]), unit: 'mm', extra: { tol: Number(m[2]) } }));
  fixHit('conn.screw_diameter', /(?:直径|φ|Φ)\s*(\d+(?:\.\d+)?)\s*mm\s*的?自攻(?:螺)?(?:钉|丝)/, (m) => ({ value: Number(m[1]), unit: 'mm' }));
  fixHit('conn.screw_count', /(?:自攻)?螺(?:钉|丝)数量[^。；\n]{0,10}?(?:不得大于|不超过|不大于|≤|最多)\s*(\d+)\s*(?:个|颗)/, (m) => ({ value: Number(m[1]), unit: '颗' }));
  /* 材料表竖排（每单元格独占一行）：表头序列后紧跟同序数值+单位序列 */
  (() => {
    const order = ['mat.density', 'mat.tensile_strength', 'mat.compressive_strength', 'mat.elastic_modulus'];
    const pos = order.map((id) => {
      const f = allFields.find((x) => x.id === id);
      const al = (f && f.aliases) || [];
      for (const a of al) { const i = raw.indexOf(a); if (i >= 0) return i; }
      return -1;
    });
    if (pos.some((x) => x < 0) || pos.some((x, i) => i > 0 && x <= pos[i - 1]) || pos[3] - pos[0] > 500) return;
    const tail = raw.slice(pos[3], pos[3] + 260);
    const md = tail.match(/(\d+(?:\.\d+)?)\s*g\s*\/\s*cm\s*3?/i);
    const mp = [...tail.matchAll(/(\d+(?:\.\d+)?)\s*M\s*P\s*a/gi)];
    const mg = tail.match(/(\d+(?:\.\d+)?)\s*G\s*P\s*a/i);
    const put = (id, m, unit) => {
      if (!m || l1[id]) return;
      l1[id] = { value: Number(m[1]), unit, evidence: `表2 竹材参考力学性能指标：${m[0].trim()}`, confidence: 0.85, from: 'table' };
    };
    put('mat.density', md, 'g/cm³');
    put('mat.tensile_strength', mp[0] || null, 'MPa');
    put('mat.compressive_strength', mp[1] || null, 'MPa');
    put('mat.elastic_modulus', mg, 'GPa');
  })();

  const fieldsById = new Map(allFields.map((f) => [f.id, f]));
  const constraints = [];
  const params = { vars: {}, material: {}, loads: {} };
  const notes = [];

  const add = (fieldId, hit, extra) => {
    const f = fieldsById.get(fieldId) || {};
    const sentence = hit && hit.evidence ? hit.evidence : '';
    const value = hit && hit.value != null ? hit.value : null;
    constraints.push({
      key: fieldId,
      field_id: fieldId,
      name_cn: f.name_cn || fieldId,
      dim: f.dim || 'other',
      op: opOf(sentence, f, value),
      value,
      unit: (hit && hit.unit) || f.unit || null,
      tol: hit && (hit.tol != null ? hit.tol : (hit.extra && hit.extra.tol != null ? hit.extra.tol : undefined)),
      quote: sentence || null,
      source: hit && hit.from === 'table' ? 'document_table' : 'document_text',
      tier: 'L1',
      ...(extra || {}),
    });
  };

  for (const [id, hit] of Object.entries(l1)) {
    if (!fieldsById.has(id)) continue;
    add(id, hit);
  }

  /* ---- 几何 → vars ---- */
  const g = (id) => (l1[id] ? l1[id].value : null);
  const H = g('geom.tower_height');
  const base = g('geom.base_width');
  const top = g('geom.top_width');
  const armTotal = g('geom.cross_arm_length');
  const armSpan = g('geom.cross_arm_span');
  const armHeight = g('geom.cross_arm_height');
  const armBottom = g('geom.cross_arm_elevation');
  const levels = g('geom.layer_count');
  if (Number.isFinite(H)) params.vars.tower_height_mm = H;
  if (Number.isFinite(base)) params.vars.base_width_mm = base;
  if (Number.isFinite(top)) params.vars.top_width_mm = top;
  if (Number.isFinite(H) && H > 0 && Number.isFinite(base) && Number.isFinite(top)) {
    params.vars.taper_ratio = Number(((base - top) / (2 * H)).toFixed(4));
    notes.push(`收分比由 (底宽 ${base} − 顶宽 ${top}) / (2 × 塔高 ${H}) 确定性推导 = ${params.vars.taper_ratio}`);
  }
  let overhang = Number.isFinite(armSpan) ? armSpan : null;
  if (overhang == null && Number.isFinite(armTotal) && Number.isFinite(top)) {
    overhang = Math.round((armTotal - top) / 2);
    notes.push(`横担悬挑由 (横担总长 ${armTotal} − 顶宽 ${top}) / 2 = ${overhang} mm`);
  }
  if (overhang != null) params.vars.arm_overhang_mm = overhang;
  if (Number.isFinite(armHeight)) params.vars.arm_height_mm = armHeight;
  if (Number.isFinite(levels)) params.vars.levels = levels;
  if (Number.isFinite(armBottom) && Number.isFinite(H) && armBottom > 0 && armBottom < H) {
    const n = Math.round(H / (H - armBottom));
    if (n >= 2 && params.vars.levels == null) {
      params.vars.levels = n;
      notes.push(`塔身层数由 塔高 /(塔高 − 横担距地 ${armBottom}) 推导 = ${n}`);
    }
  }
  const sec = detectSection(raw);
  if (sec && SECTIONS[sec]) params.vars.section_id = sec;
  const screw = g('conn.screw_count');
  if (Number.isFinite(screw)) {
    params.vars.screw_count = screw;
    const c = constraints.find((x) => x.field_id === 'conn.screw_count');
    if (c && c.op === '≤') notes.push(`柱脚螺钉：原文为上限 ≤ ${screw} 颗，按上限值落到 screw_count（可在左侧改小）`);
  }
  if (!params.vars.section_id) notes.push('原文未明确指定设计截面（材料清单列出多种规格不算选定），section_id 留空由人工选择');

  /* ---- 材料 ---- */
  const matMap = {
    'mat.elastic_modulus': 'E_GPa',
    'mat.density': 'density_g_cm3',
    'mat.tensile_strength': 'tensile_MPa',
    'mat.compressive_strength': 'compressive_MPa',
    'mat.poisson_ratio': 'poisson_ratio',
  };
  for (const [fid, key] of Object.entries(matMap)) {
    if (l1[fid] && Number.isFinite(l1[fid].value)) params.material[key] = l1[fid].value;
  }
  const sys = materialSystem(raw);

  /* ---- 荷载 ---- */
  const lcs = parseLoadCases(raw);
  const db = parseDesignBook(raw, o.filename || 'upload');
  if (lcs.length) {
    const chosen = lcs.find((x) => !x.symmetric) || lcs[lcs.length - 1];
    params.loads = {
      kg_left: chosen.kg_left, kg_right: chosen.kg_right,
      level: chosen.level, label: chosen.label, quote: chosen.quote,
      all: lcs,
    };
  } else {
    const each = g('load.weight_per_unit');
    const total = g('load.total_weight');
    if (Number.isFinite(each)) params.loads = { kg_left: each, kg_right: each, note: '由单个荷载重量字段落入' };
    else if (Number.isFinite(total)) params.loads = { kg_left: total / 2, kg_right: total / 2, note: `由荷载总重 ${total}kg 平分到左右挂点` };
    else if (db && db.extracted && db.extracted.loads_detected) {
      const ld = db.extracted.loads_detected;
      const tot = ld['二级'] != null ? ld['二级'] : (ld['三级'] != null ? ld['三级'] : ld['一级']);
      if (tot != null) params.loads = { kg_left: tot / 2, kg_right: tot / 2, note: '由 designBook 规则提取的分级总重平分（原文未给左右分配）' };
    }
  }

  /* ---- 判据 ---- */
  const criteria = [];
  const criteria_cfg = {};
  for (const id of Object.keys(l1)) {
    const f = fieldsById.get(id);
    if (!f || f.dim !== 'criteria') continue;
    criteria.push({
      key: id, label: f.name_cn, value: l1[id].value, unit: l1[id].unit || f.unit || '',
      quote: l1[id].evidence || '', kernel_key: null,
    });
  }
  const pushCrit = (kernelKey, label, value, unit, quote, op) => {
    if (value == null || !Number.isFinite(Number(value))) return;
    const v = Number(value);
    criteria_cfg[kernelKey] = v;
    criteria.push({ key: kernelKey, label, value: v, unit: unit || '', quote: quote || '', kernel_key: kernelKey, op: op || '=' });
  };
  const pickQuote = (re) => {
    const m = raw.match(re);
    return m ? m[0].trim().slice(0, 100) : '';
  };
  /* 挠度：L/n 或 1/n */
  const defl = raw.match(/(?:挠度|位移)[^。；\n]{0,30}?(?:L|跨度|高度|跨)\s*\/\s*(\d+)|1\s*\/\s*(\d+)\s*(?:挠度|位移)/i);
  if (defl) pushCrit('deflection_ratio_den', '挠度限值 L/n', Number(defl[1] || defl[2]), 'n', pickQuote(/(?:挠度|位移)[^。；\n]{0,30}?(?:L|跨度|高度|跨)\s*\/\s*\d+|1\s*\/\s*\d+\s*(?:挠度|位移)/i));
  const deflAbs = raw.match(/(?:允许挠度|挠度限值|挠度不得超过|位移限值)[^0-9]{0,6}(\d+(?:\.\d+)?)\s*mm/);
  if (deflAbs) pushCrit('deflection_allow_mm', '允许挠度', Number(deflAbs[1]), 'mm', pickQuote(/(?:允许挠度|挠度限值|挠度不得超过|位移限值)[^0-9]{0,6}\d+(?:\.\d+)?\s*mm/));
  /* 螺钉抗拔 */
  const pull = raw.match(/(?:单颗|每颗|单个)?(?:螺钉|螺丝|自攻螺丝?)[^。；\n]{0,14}?(?:抗拔|拉拔|抗拉承载力|拔出力)[^0-9]{0,8}(\d+(?:\.\d+)?)\s*N/i);
  if (pull) pushCrit('screw_pullout_N', '单颗螺钉抗拔力', Number(pull[1]), 'N', pickQuote(/(?:单颗|每颗|单个)?(?:螺钉|螺丝|自攻螺丝?)[^。；\n]{0,14}?(?:抗拔|拉拔|抗拉承载力|拔出力)[^0-9]{0,8}\d+(?:\.\d+)?\s*N/i));
  if (Number.isFinite(screw)) pushCrit('screw_count', '柱脚螺钉数量', screw, '颗', pickQuote(/(?:螺钉|螺丝|自攻螺丝)[^。；\n]{0,10}\d+\s*(?:颗|个)/));
  /* 倾覆 */
  if (l1['crit.overturning_factor'] && Number.isFinite(l1['crit.overturning_factor'].value)) {
    pushCrit('overturn_FS_min', '抗倾覆稳定系数', l1['crit.overturning_factor'].value, '', l1['crit.overturning_factor'].evidence || '', '≥');
  }
  /* 胶接 */
  const glueS = raw.match(/胶[^。；\n]{0,8}抗剪[^0-9]{0,8}(\d+(?:\.\d+)?)\s*M\s*P\s*a/i);
  if (glueS) pushCrit('glue_shear_MPa', '胶接抗剪强度', Number(glueS[1]), 'MPa', pickQuote(/胶[^。；\n]{0,8}抗剪[^0-9]{0,8}\d+(?:\.\d+)?\s*M\s*P\s*a/i));
  const glueA = raw.match(/胶接面积[^0-9]{0,8}(\d+(?:\.\d+)?)\s*mm/);
  if (glueA) pushCrit('glue_area_mm2', '胶接面积', Number(glueA[1]), 'mm²', pickQuote(/胶接面积[^0-9]{0,8}\d+(?:\.\d+)?\s*mm/));
  /* 分项系数 / 计算长度系数 */
  const gam = raw.match(/(?:抗力)?分项系数[^0-9]{0,6}(\d+(?:\.\d+)?)/);
  if (gam) pushCrit('gamma_R', '抗力分项系数', Number(gam[1]), '', pickQuote(/(?:抗力)?分项系数[^0-9]{0,6}\d+(?:\.\d+)?/));
  const mu = raw.match(/(?:计算长度系数|长度系数)[^0-9]{0,6}(\d+(?:\.\d+)?)/);
  if (mu) pushCrit('euler_mu', '计算长度系数 μ', Number(mu[1]), '', pickQuote(/(?:计算长度系数|长度系数)[^0-9]{0,6}\d+(?:\.\d+)?/));
  if (sys) criteria_cfg.stability = { system: sys };

  /* 参数落到 vars/material 后仍缺的项（如实列出，不补默认值） */
  const unresolved = [];
  const needVars = ['taper_ratio', 'arm_overhang_mm', 'arm_height_mm', 'section_id', 'screw_count'];
  for (const k of needVars) if (params.vars[k] == null || params.vars[k] === '') unresolved.push('vars.' + k);
  for (const k of ['E_GPa', 'density_g_cm3', 'tensile_MPa', 'compressive_MPa']) if (params.material[k] == null) unresolved.push('material.' + k);
  if (params.loads.kg_left == null || params.loads.kg_right == null) unresolved.push('loads.kg_left/kg_right');

  return {
    ok: constraints.length > 0 || Object.keys(params.vars).length > 0 || Object.keys(params.material).length > 0,
    fields_count: Object.keys(l1).length,
    constraints,
    params,
    criteria,
    criteria_cfg,
    load_cases: lcs,
    unresolved,
    notes,
    source: { driver: 'server/param/constraint-extract.js', field_library: 'server/param/field-library.js', method: 'L1 别名扫描 + 算子识别（无 LLM）' },
  };
}

module.exports = { extractFromText, detectSection, parseLoadCases, materialSystem, OP_RULES };
