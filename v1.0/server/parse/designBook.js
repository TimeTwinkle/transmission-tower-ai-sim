/* designBook.js — 计算书文本解析 → DesignParams（AI 辅助解析兜底为规则提取）。
 * 开放通用：不做"必须包含某些字段才放行"，能提取多少提取多少，
 * 未提取的字段由用户在前端补齐/声明。绝不编造数值。
 * 纯函数（输入文本 → 结构化草稿 + 未识别清单）。
 */
'use strict';
const { SECTIONS } = require('../core/schema');

function num(s) {
  const m = String(s).match(/-?\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : null;
}

/** 解析计算书纯文本（.txt/.md/.docx 抽出的文本） */
function parseDesignBook(text, filename) {
  const t = String(text || '');
  const found = {};
  const notes = [];
  const lines = t.split(/\r?\n/).map(l => l.trim()).filter(Boolean);

  // 截面：识别 3x3 / 2x2 / 6x1 / 竹皮等
  for (const sid of Object.keys(SECTIONS)) {
    const alias = { '2x2': /2\s*[x×*]\s*2|930[×x]\s*2/, '3x3': /3\s*[x×*]\s*3|930[×x]\s*3/,
      '6x1': /6\s*[x×*]\s*1/, bark_single: /竹皮.{0,6}0\.?2|单层竹皮/,
      bark_double: /竹皮.{0,6}0\.?35|双层竹皮/ }[sid];
    if (alias && alias.test(t)) { found.section_id = sid; break; }
  }
  if (!found.section_id) notes.push('未识别截面规格，请在参数声明中指定 section_id');

  // 材料参数
  const density = t.match(/密度[^\d]{0,8}([\d.]+)\s*g\/?cm|密度[^\d]{0,8}([\d.]+)/);
  if (density) found.density_g_cm3 = num(density[1] || density[2]);
  // 单位允许字母间夹空格：PDF 文字层常把 "GPa/MPa" 拆成 "GP a / MP a"
  const tensile = t.match(/(?:顺纹)?抗拉[^\d]{0,8}([\d.]+)\s*M\s*P\s*a/);
  if (tensile) found.tensile_MPa = num(tensile[1]);
  const comp = t.match(/(?:顺纹)?抗压[^\d]{0,8}([\d.]+)\s*M\s*P\s*a/);
  if (comp) found.compressive_MPa = num(comp[1]);
  const emod = t.match(/(?:弹性模量|E\s*=)[^\d]{0,8}([\d.]+)\s*G\s*P\s*a/);
  if (emod) found.E_GPa = num(emod[1]);

  // 几何：塔高/底宽/横担/挂点
  const height = t.match(/塔高[^\d]{0,6}(\d+)|高度[^\d]{0,6}(\d+)\s*mm/);
  if (height) found.tower_height_mm = num(height[1] || height[2]);
  const hang = t.match(/挂点[^\d]{0,8}([\d.]+)\s*mm|间距[^\d]{0,8}([\d.]+)\s*mm/);
  if (hang) found.hang_distance_mm = num(hang[1] || hang[2]);

  // 荷载工况：一级/二级/三级 + kg
  const loads = {};
  for (const [label, re] of [
    ['一级', /一级[^\d]{0,10}(\d+(?:\.\d+)?)\s*kg/],
    ['二级', /二级[^\d]{0,10}(\d+(?:\.\d+)?)\s*kg/],
    ['三级', /三级[^\d]{0,10}(\d+(?:\.\d+)?)\s*kg/],
  ]) {
    const m = t.match(re);
    if (m) loads[label] = num(m[1]);
  }
  if (Object.keys(loads).length) found.loads_detected = loads;

  // 螺钉
  const screws = t.match(/(\d+)\s*(?:颗|个)\s*螺钉|螺钉[^\d]{0,6}(\d+)/);
  if (screws) found.screw_count = num(screws[1] || screws[2]);

  // 名称与"是否提到"类信息（只记 true，不把 false 当结论）
  const sname = t.match(/(?:结构|模型|项目)\s*名称\s*[：:]\s*([^\n，。;；]{2,30})/);
  if (sname) found.structure_name = sname[1].trim();
  if (/横担/.test(t)) found.arm_mentioned = true;
  if (/挂点|导线|挂钩|挂重/.test(t)) found.hang_mentioned = true;
  if (/收分|锥度|渐变|缩口|上小下大/.test(t)) found.taper_mentioned = true;

  // 逐项证据行：把每个已提取字段对应的原文行号找出来，供界面核对
  const lineOf = (re) => {
    for (let i = 0; i < lines.length; i++) if (re.test(lines[i])) return { line: i + 1, text: lines[i].slice(0, 140) };
    return null;
  };
  const FIELD_RE = {
    section_id: /(?:2\s*[x×*]\s*2|3\s*[x×*]\s*3|6\s*[x×*]\s*1|竹皮)/,
    density_g_cm3: /密度/,
    tensile_MPa: /抗拉/,
    compressive_MPa: /抗压/,
    E_GPa: /弹性模量|E\s*=/,
    tower_height_mm: /塔高|高度[^\d]{0,6}\d+\s*mm/,
    hang_distance_mm: /挂点|间距/,
    screw_count: /螺钉/,
    structure_name: /(?:结构|模型|项目)\s*名称/,
    arm_mentioned: /横担/,
    hang_mentioned: /挂点|导线|挂钩|挂重/,
    taper_mentioned: /收分|锥度|渐变|缩口|上小下大/,
  };
  const evidence = {};
  for (const k of Object.keys(FIELD_RE)) {
    if (found[k] == null) continue;
    const hit = lineOf(FIELD_RE[k]);
    if (hit) evidence[k] = hit;
  }

  // 结构类型判定：只做"是否像输电塔"的粗判，并把依据摆出来
  const towerHits = ['输电塔', '铁塔', '塔架', '格构塔', '桁架塔', '电塔'].filter(k => t.includes(k));
  const ctxHits = ['横担', '挂点', '导线', '塔身', '塔高', '收分', '砼', '角钢', '竹皮', '柱脚'].filter(k => t.includes(k));
  const isTower = towerHits.length > 0 || (t.includes('塔') && ctxHits.length >= 3);
  const confidence = Math.min(0.95, Math.round((0.3 + (isTower ? 0.35 : 0) + Math.min(0.3, ctxHits.length * 0.05)) * 100) / 100);

  const note = Object.keys(found).length
    ? `规则提取 ${Object.keys(found).length} 项，均带原文行号可核对` + (notes.length ? `；未识别：${notes.join('；')}` : '')
    : '未从文字中抽取到明确尺寸/材料项' + (notes.length ? `；${notes.join('；')}` : '');

  return {
    parser: 'rule_based',
    source_file: filename || null,
    extracted: found,
    evidence,
    structure_classification: { is_tower: isTower, confidence, tower_keywords: towerHits, context_keywords: ctxHits },
    unresolved: notes,
    preview_lines: lines.slice(0, 8),
    note,
    notes,
    disclaimer: '规则提取为草稿，所有数值须由用户核对声明后才进入计算；未识别项不填估算值',
  };
}

module.exports = { parseDesignBook };
