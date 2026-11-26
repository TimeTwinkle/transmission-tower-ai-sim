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
  const tensile = t.match(/(?:顺纹)?抗拉[^\d]{0,8}([\d.]+)\s*MPa/);
  if (tensile) found.tensile_MPa = num(tensile[1]);
  const comp = t.match(/(?:顺纹)?抗压[^\d]{0,8}([\d.]+)\s*MPa/);
  if (comp) found.compressive_MPa = num(comp[1]);
  const emod = t.match(/(?:弹性模量|E\s*=)[^\d]{0,8}([\d.]+)\s*GPa/);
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

  return {
    parser: 'rule_based',
    source_file: filename || null,
    extracted: found,
    unresolved: notes,
    preview_lines: lines.slice(0, 8),
    disclaimer: '规则提取为草稿，所有数值须由用户核对声明后才进入计算；未识别项不填估算值',
  };
}

module.exports = { parseDesignBook };
