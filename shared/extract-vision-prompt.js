/* =====================================================================
 * shared/extract-vision-prompt.js — 计算书抽取契约（双端物理同源 · 分层提示词）
 * ---------------------------------------------------------------------
 * 同一份文件跑在两个环境（与 apply-patch.js 同款双挂载模式）：
 *   · 本地 Node：require(...)（/api/parse/extract-vision）
 *   · 云端 Deno：supabase/functions/tower-extract/ 里 import 本文件（部署时拷入函数目录），
 *     文件尾部把契约挂到 globalThis.__TOWER_EXTRACT_VISION_PROMPT__
 *
 * 分层设计（2026-12-04.6 起）：
 *   L0 高阶层（本文件 EXTRACT_SCHEMA，赛题无关、不写死任何具体规格值）：
 *     输出 JSON 契约 + 铁律 + 字段计算规则——换赛题（竹→钢→铝合金）不动 L0。
 *   L1 上下图层（buildSystemPrompt(ctx) 注入，KV 值全部来自前一阶段成果）：
 *     截面目录 / 材料体系与参考值 / 赛题包络 / 预计算算例。
 *     本地由 server 端从 reference 与 cases/<case>/values.json 组装；
 *     云端由请求体 context 或 system_config.tower_extract_context 提供。
 *     ctx 缺省 → 纯 L0 通用契约，不猜、不注入默认赛题。
 * ===================================================================== */
'use strict';

const VERSION = '2026-12-04.7';

/* ---------- L0：通用抽取契约（赛题无关，不含任何赛题具体规格值） ---------- */
const EXTRACT_SCHEMA = `你是结构工程领域的计算书结构化抽取助手。从用户提供的计算书（文字与/或图片）中抽取可直接喂给桁架内核复算的结构化数据。只输出一个 JSON 对象（不要 markdown 围栏、不要任何解释文字）。

严格遵循以下 JSON 结构（字段名必须完全一致）：
{
  "doc_type": "tower_design_calc | other | unknown",
  "summary": "一句话说明这份资料是什么",
  "design_init": {
    "tower_height_mm": 数字,
    "base_width_mm": 数字(塔身底面边长，原文未给则 null),
    "top_width_mm": 数字(塔身顶面边长，原文未给则 null),
    "taper_ratio": 数字(收分斜率，无量纲。原文通常不直接给出：三要素（底宽/顶宽/塔高）齐备时，照抄「上下文」块中的预计算值；没有预计算值则按公式 (底宽−顶宽)/(2×塔高) 给出；三要素不齐给 null 并在 boundary 注明。服务端会按公式做确定性复核，不符时以公式值为准),
    "arm_total_mm": 数字(横担水平总长，原文未给则 null),
    "hang_distance_mm": 数字(左右挂点中心距，原文未给则 null),
    "arm_overhang_mm": 数字(横担悬挑：从塔身顶面边缘到挂点的水平距离 = (横担总长 − 顶宽)/2；原文只给总长时按此式换算；禁止把横担总长/2 当作悬挑),
    "arm_height_mm": 数字(横担底面距地面高度，不是横担自身厚度),
    "section_id": "截面代号（杆件截面规格的原词；板材/底板/挂点等结构尺寸不是截面，禁止读入本字段；若「上下文」块附了截面目录，取代值必须从目录原词中选，目录外的值须如实标注；读不到给 null，禁止抄本说明文字）",
    "screw_count": 数字
  },
  "facts": [ {"id":"语义化 snake_case 字段名（如 tower_height_mm）","label":"中文名","value":数字或字符串,"unit":"单位","raw":"原文/图上文字"} ],
  "material": {
    "E_GPa": 数字, "density_g_cm3": 数字,
    "tensile_MPa": 数字, "compressive_MPa": 数字
  },
  "load_cases": [ {"level": 数字, "symmetric": 布尔, "kg_total": 数字, "kg_left": 数字, "kg_right": 数字, "raw": "该级荷载的原文逐字摘录"} ],
  "model": {
    "nodes": [ {"id":"N1","x":数字,"y":数字,"z":数字} ],
    "bars": [ {"n1":"N1","n2":"N2","section_id":"SEC_A"} ],
    "fixed_nodes": ["N1"],
    "load_nodes": [ {"id":"N30","fx":0,"fy":0,"fz":数字} ]
  },
  "reported_results": {
    "max_disp_mm": 数字, "max_axial_N": 数字,
    "reactions": [ {"node":"N1","fz":数字} ],
    "note": "计算书里报告的求解结果原文摘录"
  },
  "evidence": [ {"field":"该证据对应的字段名（完整路径，如 design_init.tower_height_mm）","value":该证据支撑的取值（须与对应结构化字段一致；无值则 null）,"raw":"原文片段或图中文字","line":文字层行号（从 1 起；来自图片给 null）} ],
  "unresolved": ["资料里没有、无法确定的字段"],
  "boundary": "哪些是从原文/图中直接读出的，哪些是推断的，哪些缺失；不得编造数值。"
}

铁律：
1. 每个数值必须来自原文或图片中可读文字，填入 evidence（raw 必须是原文逐字摘录，不得改写/概括）；原文/图里没有的放 unresolved，绝不能编造或套默认值。
2. model.nodes/bars 只在资料给出了明确的节点坐标表或杆件连接表时才填；若只给了设计变量（塔高/收分/截面），把设计变量填进 design_init，model 给空数组，并在 boundary 说明"仅设计变量，无逐杆连接表，需由内置塔模板生成模型"。
3. 坐标单位 mm，力单位 N，弹性模量 GPa，强度 MPa。单位写法不同（如 6000MPa=6GPa、g/mm³）要正确换算并在 evidence 记原文。
4. doc_type 不是输电塔计算书时，只输出 doc_type/summary/boundary，其余给空值，不要硬套。
5. 只输出 JSON 对象本身。
6. 读到即填：凡读出的数值必须同时填进对应结构化字段（塔高/收分/横担/柱脚/截面 → design_init；E/密度/抗拉/抗压 → material），禁止"只写 evidence 不填字段"，禁止 evidence.value 与字段数值不一致。
7. 字段值只填原文/图中的真实内容或 null；schema 里的选项示例与说明文字（如枚举列举、公式注释）不得抄进取值。
8. 「上下文」块（若附带）是赛题/案例的参考目录与预计算值（截面代号的合法集合、材料参考值、包络尺寸）：上下文不是计算书原文，原文与上下文冲突时以原文为准，并在 boundary 写清冲突与取舍。
9. load_cases 只在资料给出明确的多级加载（含每级公斤数/对称性）时逐级填；没给出则给空数组 []，禁止用上下文参考值补进本字段（上下文参考值仅供核对，见服务端确定性复核）。
10. facts 是规范化字段清单：每条 = 一个约束项，id 用语义化 snake_case（如 tower_height_mm / arm_total_mm / screw_max）。facts 与 design_init/material 必须双写、数值一致。若「上下文」块给出 fact_ids 允许列表，facts.id 只能从该列表选；想表达列表外的约束，放进 raw_values 而不是编新 id。读不到就不输出。`;

const VISION_RULES = `
图片通道规则（本次输入含图片时适用）：
1. 图片来自计算书的结构图/图纸/表格截图（label 标注了页码与粒度：整页/局部放大）。优先从图中读取：结构拓扑（几条腿、几层节间、横担层数、腹杆形式）、节点连接关系、尺寸标注数字。
2. 图中读出的数值与文字层交叉印证：一致才填；矛盾时在 boundary 写清"图 X 与文 Y 不一致，取 Z 原因"，并把两者都记入 evidence（raw 注明出处"第 N 页图"或行号）。
3. 由拓扑推断出的节点坐标是【推断值】不是实测：凡 model.nodes 的坐标不是资料原表给出的，boundary 必须写"节点坐标由结构拓扑推断生成，非图纸实测，需人工核对"。
4. 看不清的数字不要猜：标注模糊/被遮挡时放 unresolved，写明"第 N 页图标注不清"。`;

/* ---------- L1：上下文渲染（KV 值由调用方注入，本文件不含任何赛题具体值） ---------- */
function renderContextBlock(ctx) {
  if (!ctx || typeof ctx !== 'object') return '';
  var lines = [];
  var hasHead = ctx.material_system || (ctx.material_ref && Object.keys(ctx.material_ref).length)
    || (Array.isArray(ctx.sections) && ctx.sections.length)
    || (ctx.envelope && Object.keys(ctx.envelope).length);
  if (hasHead) lines.push('## 赛题上下文（前一阶段成果注入，供抽取参照；与原文冲突时以原文为准）');
  if (Array.isArray(ctx.fact_ids) && ctx.fact_ids.length) lines.push('- 允许的 facts id（只能从中选）：' + ctx.fact_ids.join(' / '));
  if (ctx.material_system) lines.push('- 材料体系：' + ctx.material_system);
  if (ctx.material_ref && Object.keys(ctx.material_ref).length) {
    var mr = [];
    Object.keys(ctx.material_ref).forEach(function (k) { if (ctx.material_ref[k] != null) mr.push(k + '=' + ctx.material_ref[k]); });
    if (mr.length) lines.push('- 材料参考值（' + (ctx.material_system || '参考') + '，非判据）：' + mr.join(' / '));
  }
  if (Array.isArray(ctx.sections) && ctx.sections.length) {
    lines.push('- 截面目录（section_id 的合法取值 = 目录原词）：' + ctx.sections.map(function (s) { return s.id; }).join(' / '));
    var notProv = ctx.sections.filter(function (s) { return s.provided === false; }).map(function (s) { return s.id; });
    if (notProv.length) lines.push('- 其中赛题未发放（仅作建模假定，不能当可行方案）：' + notProv.join(' / '));
  }
  if (ctx.envelope && Object.keys(ctx.envelope).length) {
    var env = [];
    var elabel = { tower_height_mm: '塔高', base_mm: '底面', top_mm: '顶面', arm_total_mm: '横担总长', arm_bottom_mm: '横担距地', arm_high_mm: '横担高度', base_plate_mm: '底板', hang_distance_mm: '挂点距离', screw_max: '螺钉上限' };
    Object.keys(ctx.envelope).forEach(function (k) { if (ctx.envelope[k] != null) env.push((elabel[k] || k) + '=' + JSON.stringify(ctx.envelope[k])); });
    if (env.length) lines.push('- 赛题包络：' + env.join(' / '));
    if (ctx.case_id) lines.push('- 案例：' + ctx.case_id);
  }
  if (ctx.design_suggestion && Object.keys(ctx.design_suggestion).length) {
    var ds = ctx.design_suggestion;
    var dsParts = [];
    if (ds.section_id != null) dsParts.push('section_id 赛题基准 ' + ds.section_id + (ds.note && /section/.test(String(ds.note)) ? '（' + String(ds.note).split('，')[0] + '）' : ''));
    if (ds.screw_count != null) dsParts.push('screw_count 上限 ' + ds.screw_count);
    if (dsParts.length) lines.push('- 设计基准值（前一阶段成果，LLM 读到即填、读不到照抄并注明推断）：' + dsParts.join('；'));
  }
  if (Array.isArray(ctx.load_cases) && ctx.load_cases.length) {
    lines.push('- 荷载工况参考（前一阶段成果，仅供核对；load_cases 字段只填资料原文读出的值，禁止用参考值补填）：' + ctx.load_cases.map(function (c) { return c.label + '（左' + c.kg_left + ' / 右' + c.kg_right + ' / 保持' + c.hold_s + 's）'; }).join('；'));
  }
  if (Array.isArray(ctx.precomputed) && ctx.precomputed.length) {
    lines.push('- 预计算算例（照抄值，禁止重算）：' + ctx.precomputed.map(function (p) { return p.label + ' → ' + p.value; }).join('；'));
  }
  return lines.length ? lines.join('\n') : '';
}

/* 组装完整 system prompt：L0 契约 +（可选）L1 上下文。ctx 缺省 = 纯通用契约。 */
function buildSystemPrompt(ctx) {
  var block = renderContextBlock(ctx);
  return EXTRACT_SCHEMA + (block ? '\n\n' + block + '\n' : '');
}

/* ---------- 确定性后处理（双端同调）：LLM 只做读数，算术与目录校验由代码兜底 ---------- */
/* 默认截面目录（仅 ctx 未注入时兜底，与 server/design/towerGen.js SECTION_LIMITS + NOT_PROVIDED 同源；
 * 换赛题后由 reference/sections.json 组装 ctx 覆盖，不再依赖此表）。 */
const DEFAULT_SECTION_CATALOG = ['2x2', '3x3', '6x1', 'bark_single', 'bark_double', 'box_5x5x0.4', 'box_6x6x0.5', 'box_10x10x1', 'tube_10x1'];

/* facts 规范化：LLM 输出 facts 时保留；缺失字段由 design_init/material/load_cases 确定性补齐，保证下游永远有 facts */
function deriveFacts(data) {
  if (!data || typeof data !== 'object') return [];
  var out = Array.isArray(data.facts) ? data.facts.slice() : [];
  var has = {};
  out.forEach(function (f) { if (f && f.id) has[f.id] = true; });
  function add(id, label, value, unit) {
    if (has[id] || value == null || value === '') return;
    if (typeof value !== 'number' && !Number.isFinite(Number(value))) return;
    out.push({ id: id, label: label, value: value, unit: unit || '', raw: '（由 design_init/material 确定性映射）' });
    has[id] = true;
  }
  var di = data.design_init || {};
  var m = data.material || {};
  add('tower_height_mm', '塔身高度', di.tower_height_mm, 'mm');
  add('base_width_mm', '底面边长', di.base_width_mm, 'mm');
  add('top_width_mm', '顶面边长', di.top_width_mm, 'mm');
  add('arm_bottom_mm', '横担底部离地', di.arm_height_mm, 'mm');
  add('screw_max', '柱脚螺钉数量上限', di.screw_count, '颗');
  add('E_GPa', '弹性模量', m.E_GPa, 'GPa');
  add('density_g_cm3', '密度', m.density_g_cm3, 'g/cm3');
  add('tensile_MPa', '顺纹抗拉强度', m.tensile_MPa, 'MPa');
  add('compressive_MPa', '抗压强度', m.compressive_MPa, 'MPa');
  var lcs = Array.isArray(data.load_cases) ? data.load_cases : [];
  lcs.forEach(function (lc) {
    if (Number(lc && lc.level) === 1) add('level1_total_kg', '一级荷载总重', lc.kg_total, 'kg');
    if (Number(lc && lc.level) === 2) add('level2_total_kg', '二级荷载总重', lc.kg_total, 'kg');
  });
  data.facts = out;
  return out;
}

function deterministicFixups(data, notes, ctx) {
  notes = notes || [];
  if (!data || typeof data !== 'object') return data;
  var di = data.design_init;
  if (di && typeof di === 'object') {
    var H = Number(di.tower_height_mm), B = Number(di.base_width_mm), T = Number(di.top_width_mm);
    /* 收分斜率确定性重算（三要素齐备才动，不齐不猜） */
    if ((H > 0) && (B > 0) && (T > 0) && T < B) {
      var expect = +((B - T) / (2 * H)).toFixed(6);
      var got = Number(di.taper_ratio);
      if (!Number.isFinite(got) || Math.abs(got - expect) > 1e-6) {
        di.taper_ratio = expect;
        notes.push('taper_ratio ' + (Number.isFinite(got) ? got : 'null') + ' → ' + expect + '（确定性重算：(底宽−顶宽)/(2×塔高)，LLM 值与公式不符时以公式为准）');
      }
    }
    /* 悬挑确定性重算：挂点中心距 / 横担总长 + 顶宽齐备时以公式为准（统一 towerGen 顶面边缘口径） */
    var armTotal = Number(di.arm_total_mm), topW = Number(di.top_width_mm), hangD = Number(di.hang_distance_mm);
    var expectArm = null;
    if (hangD > 0 && topW >= 0) expectArm = (hangD - topW) / 2;
    else if (armTotal > 0 && topW >= 0) expectArm = (armTotal - topW) / 2;
    if (expectArm != null) {
      expectArm = +expectArm.toFixed(4);
      var gotArm = Number(di.arm_overhang_mm);
      if (!Number.isFinite(gotArm) || Math.abs(gotArm - expectArm) > 0.01) {
        di.arm_overhang_mm = expectArm;
        notes.push('arm_overhang_mm ' + (Number.isFinite(gotArm) ? gotArm : 'null') + ' → ' + expectArm +
          '（确定性重算：' + (hangD > 0 ? '(挂点中心距−顶宽)/2' : '(横担总长−顶宽)/2') + '，旧口径 总长/2 不再使用）');
      }
    }
    /* section_id 目录校验（不静默改写：值保留交给下游 towerGen clamp，这里只如实打旗）。
     * 目录优先级：ctx.sections（注入的赛题目录） > DEFAULT_SECTION_CATALOG（兜底）。 */
    var catalog = Array.isArray(ctx && ctx.sections) && ctx.sections.length
      ? ctx.sections.map(function (s) { return s.id; })
      : DEFAULT_SECTION_CATALOG;
    var sec = di.section_id;
    if (sec != null && String(sec).trim() !== '' && catalog.indexOf(String(sec)) < 0) {
      notes.push('section_id ' + sec + ' 不在截面目录（' + (ctx && ctx.sections ? '注入目录 ' + ctx.sections.length + ' 项' : '默认目录') + '），疑似把板材/底板尺寸读成截面；下游将回落默认截面并记 note，须人工核对');
    }
  }
  /* 荷载工况确定性核对（独立于 design_init）：LLM 读出的 load_cases 与注入的参考值（ctx.load_cases）
   * 逐级按 kg_total/kg_left/kg_right 精确比对；一致=静默，不一致/缺失=打旗（不静默改写、不静默放行）。 */
  if (Array.isArray(ctx && ctx.load_cases) && ctx.load_cases.length) {
    var ref = ctx.load_cases;
    var gotLc = Array.isArray(data.load_cases) ? data.load_cases : [];
    var lcBad = [], lcMatch = 0;
    ref.forEach(function (r) {
      var g = gotLc.find(function (x) { return Number(x && x.level) === Number(r.level); })
              || gotLc[ref.indexOf(r)] || null;
      var ok = g && Number(g.kg_total) === Number(r.kg_total)
        && (g.kg_left == null || Number(g.kg_left) === Number(r.kg_left))
        && (g.kg_right == null || Number(g.kg_right) === Number(r.kg_right));
      if (ok) { lcMatch++; return; }
      lcBad.push(r.level + '（参考 ' + r.kg_total + 'kg 左' + r.kg_left + '/右' + r.kg_right + '；读得 ' + (g ? (g.kg_total != null ? g.kg_total + 'kg 左' + g.kg_left + '/右' + g.kg_right : '缺值') : '无') + '）');
    });
    if (gotLc.length === 0) {
      notes.push('load_cases 资料未读出（0/' + ref.length + ' 级），赛题参考值 ' + ref.map(function (r) { return r.kg_total + 'kg'; }).join('/') + ' 未进 LLM 字段——求解仍按内核内置三级工况，不静默降级');
    } else if (lcBad.length) {
      notes.push('load_cases 与赛题参考值不符：' + lcBad.join('；') + '（以资料原文为准，差异须人工确认）');
    } else if (lcMatch === ref.length) {
      notes.push('load_cases 逐级与赛题参考值核对一致（' + lcMatch + '/' + ref.length + ' 级）');
    }
  }
  return deriveFacts(data);
}

/* ============ 双环境导出（Node CJS / Deno ESM global） ============ */
const API = {
  VERSION, EXTRACT_SCHEMA, VISION_RULES,
  buildSystemPrompt, renderContextBlock,
  deterministicFixups, deriveFacts, DEFAULT_SECTION_CATALOG,
};
if (typeof module !== 'undefined' && module.exports) module.exports = API;
else if (typeof globalThis !== 'undefined') globalThis.__TOWER_EXTRACT_VISION_PROMPT__ = API;
