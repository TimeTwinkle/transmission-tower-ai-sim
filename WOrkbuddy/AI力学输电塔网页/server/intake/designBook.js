/* designBook.js — 计算书逐项识别（证据级，不是抓数字套默认值）。
 *
 * 规则：
 *   1. 每个字段必须记录「原文 + 行号」作为来源证据；
 *   2. 未识别字段留空并在 unresolved 列出，绝不填估算值；
 *   3. 抽取结果与"是否通过"分离——本模块只抽取，验收由 verify.js 判定；
 *   4. 支持 .txt/.md 纯文本，.docx 由前端/调用方抽文本后传入。
 * 纯函数。
 */
'use strict';
const { SECTIONS, FIXED_ENVELOPE } = require('../core/schema');
const { classifyStructure } = require('./verify');

function lineOf(lines, matchIndexText) {
  const idx = lines.findIndex(l => l.includes(matchIndexText));
  return idx >= 0 ? idx + 1 : null;
}

/** 带来源的抽取助手 */
function pick(lines, re, parse, label) {
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(re);
    if (m) {
      const v = parse(m);
      if (v !== null && v !== undefined && !(typeof v === 'number' && !Number.isFinite(v))) {
        return { value: v, evidence: { label, raw: m[0].trim(), line: i + 1, text: lines[i].trim() } };
      }
    }
  }
  return null;
}

function parseDesignBook(text, filename) {
  const t = String(text || '');
  const lines = t.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const extracted = {};
  const evidence = [];
  const unresolved = [];

  function put(key, result) {
    if (result) { extracted[key] = result.value; evidence.push({ field: key, ...result.evidence }); }
    else unresolved.push({ field: key, reason: '未在资料中识别到，须由用户声明' });
    return result;
  }

  // 结构名称 / 类型
  put('structure_name', pick(lines, /输电塔|铁塔|塔架|直线塔|耐张塔|猫头塔|酒杯塔|塔身/, m => m[0], '结构名称'));

  // 截面规格：竹杆 930×3×3.0 → 3x3；或直接写 3x3 / 2x2 / 6x1
  const secHit = pick(lines, /(930\s*[×x*]\s*(\d)\s*[×x*]\s*\d)|(?:\b([236])\s*[x×*]\s*([12])\b)/,
    m => {
      let s;
      if (m[2]) s = `${m[2]}x${m[2]}`;       // 930×3×3.0 → 3x3
      else s = `${m[3]}x${m[4]}`;
      return SECTIONS[s] ? s : null;
    }, '杆件截面规格');
  put('section_id', secHit);

  // 弹性模量（区分 GPa / MPa）
  const eHit = pick(lines, /(?:弹性模量|E\s*[=：:])\s*([\d.]+)\s*(GPa|MPa|N\/mm)/i,
    m => { const v = Number(m[1]); return /MPa|N\/mm/i.test(m[2]) ? v / 1000 : v; }, '弹性模量');
  put('E_GPa', eHit);

  // 密度
  put('density_g_cm3', pick(lines, /(?:密度|容重)\s*[=：:]?\s*([\d.]+)\s*g\s*\/?\s*cm/i, m => Number(m[1]), '材料密度'));

  // 顺纹抗拉/抗压
  put('tensile_MPa', pick(lines, /(?:顺纹)?抗拉(?:强度)?\s*[=：:]?\s*([\d.]+)\s*MPa/i, m => Number(m[1]), '顺纹抗拉强度'));
  put('compressive_MPa', pick(lines, /(?:顺纹)?抗压(?:强度)?\s*[=：:]?\s*([\d.]+)\s*MPa/i, m => Number(m[1]), '顺纹抗压强度'));

  // 塔身高度（包络）：塔身高度 600mm / 塔高 600mm / 高度=600mm
  put('tower_height_mm', pick(lines, /(?:塔身高度|塔高|高度)\s*[=：:]?\s*(\d+)\s*mm/i,
    m => Number(m[1]), '塔身高度'));

  // 横担 / 挂点 / 收分（用于结构类型证据）
  put('arm_mentioned', pick(lines, /横担/, m => true, '横担构件'));
  put('hang_mentioned', pick(lines, /挂点|导线|地线/, m => true, '挂点/导线'));
  put('taper_mentioned', pick(lines, /收分|四棱台|四棱锥/, m => true, '塔身收分/形式'));

  // 螺钉数（≤8）
  put('screw_count', pick(lines, /(\d+)\s*(?:颗|枚|个)\s*(?:自攻)?螺钉|螺钉[^\d]{0,6}(\d+)\s*(?:颗|枚|个)?/,
    m => { const v = Number(m[1] || m[2]); return v <= FIXED_ENVELOPE.screw_max ? v : null; }, '柱脚螺钉数'));

  const cls = classifyStructure(t);

  return {
    parser: 'evidence_based',
    parser_version: '2.0',
    source_file: filename || null,
    extracted,
    evidence,
    unresolved,
    structure_classification: {
      is_tower: cls.isTower, confidence: cls.confidence,
      matched: cls.matched, foreign: cls.foreign,
    },
    preview_lines: lines.slice(0, 6),
    line_count: lines.length,
    note: '逐项抽取均附原文行号；未识别项留空，不以估算值填补。抽取结果须经用户确认后方可进入验算。',
  };
}

module.exports = { parseDesignBook };
