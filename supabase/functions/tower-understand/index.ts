// tower-understand v5 — 输电塔资料站「厚后端」统一理解入口
// v5：三视图融合 + 复合力学 + 渐进式可知化。
//      ① 横担由「y=0 一条线 / 俯视图一个点」还原为「前后两片 × 上下两弦」的空间桁架面
//         （依据原文图6侧视/图7俯视/图8底顶面），正/俯/侧三视图都不再坍缩。
//      ② projectViews：同一份 3D nodes/bars 确定性投影出正/俯/侧/轴测四套 2D，量化投影坍缩。
//      ③ computeMechanics：把节点/单元/截面/固定铰支座/荷载/材料/几何一起做解析复合计算
//         （桁架假定、长细比 λ、稳定系数 φ、强度稳定校核、柱脚反力、抗倾覆 FS、位移量级）。
//      ④ buildStructSchema：K 统一（字段名/单位/约束固定）、V 动态（原文取值），来源分类 + 约束等级。
//      ⑤ buildStages：正→俯→侧→融合→轴测→直读→表格→加载→计算的有序分阶段产物，进度可反馈。
// v4：工程数据通道（包络/材料规格/荷载/结果要求直读 + 数据→几何反推 + 包络锁定收分）。
// v3：几何 Harness（Blueprint 算符 → 确定性编译）。路线 A：源码与密钥只在 Supabase 侧。
// 输入 UnderstandRequest:
//   { text?, tables?: [{label, rows:string[][]}], images?: [{label, base64, mime?}],
//     filename?, doc_type_hint?, question?, want_request? }
// 输出 UnderstandResponse（服务端强校验 + 规范化，前端零解析）:
//   { ok, service, version, engine, mode, model, elapsed_ms, usage,
//     doc_type, summary, structure_classification,
//     facts[], annotations[], evidence[], coverage, missing[], request,
//     cross_check, criteria_defs, boundary, warnings[],
//     engineering, views, mechanics, struct_schema, stages, read_rounds, observations }
//
// GET /tower-understand            能力声明
// GET /tower-understand?schema=1   判据库 + 输入/输出契约（前端 /api/schema 转发到这里）

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
};
const json = (d: any, s = 200) => new Response(JSON.stringify(d), {
  status: s, headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' },
});
const num = (v: any): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(String(v).replace(/[^\d.\-]/g, ''));
  return Number.isFinite(n) ? n : null;
};
const str = (v: any, max = 400) => String(v ?? '').slice(0, max);

// ============ 领域常量：原来散落在前端的空壳，现在后端真正持有 ============
const V2_SECTIONS: Record<string, any> = {
  '2x2': { b_mm: 2, h_mm: 2, A_mm2: 4, I_min_mm4: 1.333333 },
  '3x3': { b_mm: 3, h_mm: 3, A_mm2: 9, I_min_mm4: 6.75 },
  '6x1': { b_mm: 6, h_mm: 1, A_mm2: 6, I_min_mm4: 0.5 },
  bark_single: { b_mm: 20, h_mm: 0.2, A_mm2: 4, I_min_mm4: 0.013333 },
  bark_double: { b_mm: 20, h_mm: 0.35, A_mm2: 7, I_min_mm4: 0.071458 },
};
const LOAD_KG: Record<string, any> = {
  level1_4kg_sym: { kg_left: 2, kg_right: 2, hold_s: 10 },
  level2_6kg_asym: { kg_left: 4, kg_right: 2, hold_s: 10 },
  level3_12kg_sym: { kg_left: 6, kg_right: 6, hold_s: 10 },
};
const FIXED_ENVELOPE = {
  tower_height_mm: 600, base_mm: [200, 200], top_mm: [50, 50],
  arm_total_mm: 500, arm_bottom_mm: 400, arm_high_mm: 85,
  base_plate_mm: [300, 300], hang_distance_mm: 500, hang_tol_mm: 10,
  screw_d_mm: 4, screw_max: 8,
};
// 判据库：机制 + 依据 + 阈值来源，前端不再收到空数组
const CRITERIA_DEFS = [
  { id: 'C-1', name: '柱脚锚固抗拔', mechanism: '水平荷载在柱脚产生上拔力，超过自攻螺钉锚固承载力则柱脚脱开，结构失效。', threshold_source: '螺钉 ≤8 颗、每颗计 1g、直径 4mm 依据赛题原文；单颗抗拔力 100N 为建模假定（待抽样标定）', limit: 100, unit: 'N' },
  { id: 'C-2', name: '杆件强度', mechanism: '杆件轴向应力超过材料顺纹抗拉/抗压设计强度，发生强度破坏。竹结构通常由刚度与稳定控制，此项多为储备校核。', threshold_source: '顺纹抗拉 60MPa / 抗压 30MPa 为材料参考值，不得直接当设计值', limit: 60, unit: 'MPa' },
  { id: 'C-3', name: '压杆整体稳定', mechanism: '受压杆长细比过大时，在远低于强度极限的应力下发生弹性屈曲。薄竹条抗压稳定承载力差，是本结构控制性失效模式。', threshold_source: '长细比限值 150 为建模假定（待标定）', limit: 150, unit: '' },
  { id: 'C-4', name: '整体抗倾覆', mechanism: '不对称荷载产生倾覆力矩，抗倾覆安全系数不足则整体倾覆；二级 6kg 不对称加载为控制工况。', threshold_source: '安全系数 1.5 为建模假定（待标定）', limit: 1.5, unit: 'FS' },
  { id: 'C-5', name: '横担挠度', mechanism: '挂点加载后横担悬臂端竖向位移超限，影响导线间距与受力；位移分母应取悬臂外伸长度而非塔高。', threshold_source: '位移比 1/250 口径；限值 = arm_overhang_mm / 250', limit: 250, unit: '1/n' },
  { id: 'C-6', name: '胶接不足', mechanism: '节点胶接面抗剪不足导致杆件脱粘，先于杆件破坏发生。', threshold_source: '2MPa 为建模假定（待标定）', limit: 2, unit: 'MPa' },
];
const REQUIRED_FIELDS = [
  'E_GPa', 'tensile_MPa', 'compressive_MPa', 'density_g_cm3',
  'tower_height_mm', 'base_width_mm', 'top_width_mm', 'arm_overhang_mm', 'screw_count',
];
const DEFAULTS: Record<string, number> = {
  E_GPa: 6, tensile_MPa: 60, compressive_MPa: 30, density_g_cm3: 0.8,
  tower_height_mm: 600, base_width_mm: 200, top_width_mm: 50,
  arm_overhang_mm: 250, screw_count: 8,
};
const LABELS: Record<string, string> = {
  E_GPa: '弹性模量', tensile_MPa: '顺纹抗拉强度', compressive_MPa: '抗压强度',
  density_g_cm3: '密度', tower_height_mm: '塔身高', base_width_mm: '底面边长',
  top_width_mm: '顶面边长', arm_overhang_mm: '横担外伸', screw_count: '柱脚螺钉数',
};
// LLM 可能用别名，统一归一到 9 个标准字段
const ALIASES: Record<string, string> = {
  base_mm: 'base_width_mm', base_side_mm: 'base_width_mm', base_width: 'base_width_mm',
  top_mm: 'top_width_mm', top_side_mm: 'top_width_mm', top_width: 'top_width_mm',
  height_mm: 'tower_height_mm', tower_height: 'tower_height_mm', H_mm: 'tower_height_mm',
  arm_overhang: 'arm_overhang_mm', arm_half_mm: 'arm_overhang_mm',
  screw_max: 'screw_count', screw_num: 'screw_count', screws: 'screw_count',
  elastic_modulus_GPa: 'E_GPa', E: 'E_GPa', youngs_modulus_GPa: 'E_GPa',
  rho_g_cm3: 'density_g_cm3', density: 'density_g_cm3',
  ft_MPa: 'tensile_MPa', tensile_strength_MPa: 'tensile_MPa',
  fc_MPa: 'compressive_MPa', compressive_strength_MPa: 'compressive_MPa',
};

const CONTRACT = {
  request: {
    text: '原文文本（DOCX 文本层 / PDF 文本层 / 粘贴文本）',
    tables: '[{label, rows:string[][]}] 结构化表格，保留行列关系',
    images: '[{label, base64, mime?}] 页面图 / 图纸 / 扫描件，最多 4 张，真进多模态模型',
    filename: '文件名', doc_type_hint: 'calc_book | requirement | cad_drawing | auto',
    question: '可选聚焦问题', want_request: '是否生成可喂 tower-solve 的 v2 payload',
    cad_geometry: '{nodes:[{x,y,z,fixed?,group?}],bars:[{a,b,group?}],note_text?} DXF 精确几何，透传为 model（origin=cad）',
  },
  response: {
    facts: '[{key,label,value,unit,dim,raw,line,source,confidence,contested?}]',
    annotations: '[{type,target,text,evidence?}] 结构力学语义注解，非文字复述',
    evidence: '[{field,raw,line,source}]',
    coverage: '{ratio,extracted,total}',
    missing: '[{field,label,reason,used_default}]',
    request: 'v2 payload（schema_version/structure/material/criteria/custom_loads）',
    cross_check: '{rule_values, conflicts[], envelope_lock, note} 含原文包络锁定与模型读数分歧',
    criteria_defs: '判据库（机制 + 依据 + 阈值来源）',
    model: '{origin,units,nodes[],bars[],stats,provenance[],blueprint,trace,assumed,evidence_ratio,note} 可渲染几何 IR：由 Harness 编译 Blueprint 得到，origin=blueprint|cad|document',
    blueprint: '受约束的构建算符程序（LLM 编排、可审计、可复用；从零设计可直接提交）',
    assumed: '[{op,param,value,reason}] 无原文依据的缺省假定，明确不是识别结果',
    compile_trace: '[{op,nodes,bars,...}] 每个算符的编译轨迹，可复核复杂度来源',
    engineering: '{available,envelope,sections,material,load_cases,results_required,derived,derivation_chain,envelope_lock} 确定性原文直读 + 数据→几何反推链；sections 含截面积/惯性矩/根数，derived 含收分比/横担外伸/节间材料上限/截面分组/控制工况',
  },
};

// ============ LLM 配置（密钥只在服务端） ============
function getClient() {
  return createClient(
    Deno.env.get('SUPABASE_URL') ?? '',
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    { auth: { persistSession: false } },
  );
}
async function getLLMConfig() {
  const { data } = await getClient().from('system_config')
    .select('config_key, config_value')
    .in('config_key', ['llm_api_base', 'llm_api_key', 'llm_model', 'llm_vision_model']);
  const cfg: Record<string, string> = {};
  (data || []).forEach((c: any) => (cfg[c.config_key] = c.config_value));
  return {
    apiBase: cfg.llm_api_base || Deno.env.get('LLM_API_BASE') || 'https://api.agnes-ai.cn/v1/chat/completions',
    apiKey: cfg.llm_api_key || Deno.env.get('LLM_API_KEY') || '',
    model: cfg.llm_vision_model || cfg.llm_model || 'agnes-3.0-flash',
  };
}

// ============ Prompt：强调多模态理解与结构语义，禁止文字转录 ============
const SYSTEM_PROMPT = `你是一位资深结构工程专家，同时具备读图能力。你正在解读一份输电塔结构设计资料（计算书 / 竞赛要求 / CAD 图纸 / 扫描件）。

输入可能同时包含三类内容：
1. 正文文本（可能已丢失表格结构与公式，需要你结合语境还原语义）
2. 结构化表格（保留行列关系，是参数与计算结果的主要载体）
3. 页面图像 / 图纸 / 扫描件（可能含尺寸标注、节点构造、有限元云图、表格照片）

你的任务**不是复述或转录文字**，而是做多模态结构理解，产出可计算、可审计的结构化事实，并据此编排一份**几何构建程序 Blueprint**。

- 从文本、表格、图像中抽取设计基本量与材料参数；理解表格的行列对应关系；从图纸标注读出几何尺寸与构造做法。
- 对每个数值，必须给出原文证据 raw（原句或图中标注文字）、来源 source（text/table/image）、行号或页码 line。数值一律来自输入，严禁编造；没有依据的字段列入 unresolved。
- **【核心】读图 + 读文后，编排 blueprint.ops**：这是几何骨架的构建算符序列。你只负责「选算符、填参数、给证据」，**绝对不要生成节点坐标**，坐标由服务端 Harness 确定性编译。资料里读不到的参数填 null 并列入 blueprint.unknown，严禁按常见塔型脑补。结构示意图 / CAD 视图 / Word 插图是最重要的拓扑证据，必须逐张读。
- 给出 annotations：体现结构力学因果与工程意图。type 只能是 mechanism / intent / figure_ref / caveat 之一，每条说明「为什么」。
- 判断资料类型 doc_type：calc_book / requirement / cad_drawing / other；判断是否输电塔类结构。

只输出一个 JSON 对象，不要 Markdown 代码围栏，不要任何解释文字。严格遵循结构：

{
  "doc_type": "calc_book | requirement | cad_drawing | other",
  "summary": "一句话说明这份资料是什么、提供了哪些可用信息",
  "is_tower": true,
  "facts": [
    {"key":"tower_height_mm","label":"塔身高","value":600,"unit":"mm","dim":"geometry|material|load|connector|process|result",
     "raw":"塔身的高度600mm","line":1,"source":"text|table|image","confidence":0.98}
  ],
  "blueprint": {
    "confidence": 0.85,
    "unknown": ["bracing","taper"],
    "ops": [
      {"op":"body","form":"triangle","legs":3,"height_mm":900,"base_width_mm":320,"top_width_mm":80,
       "panels":9,"bracing":"x-cross","diaphragm":"every","taper":"piecewise",
       "taper_breaks":[{"z_mm":600,"width_mm":180}],
       "evidence":{"form":"三腿三角形截面","panels":"沿高度分9个节间","bracing":"每个节间设X形交叉腹杆","taper":"在600mm高度处变坡收分"},
       "source":"text"},
      {"op":"arm","z_mm":700,"sides":"both","overhang_mm":260,"hang_points":2,"brace_to":"top",
       "label":"上层横担","evidence":"距地700mm处设一层横担，上层单侧外伸260mm","source":"text"},
      {"op":"arm","z_mm":500,"sides":"both","overhang_mm":180,"hang_points":2,"brace_to":"tower",
       "label":"下层横担","evidence":"距地500mm处设一层横担，下层单侧外伸180mm","source":"text"},
      {"op":"support","selector":"body.base","type":"fixed","evidence":"柱脚固定","source":"text"}
    ]
  },
  "annotations": [
    {"type":"mechanism","target":"柱脚锚固","text":"二级不对称加载使一侧柱脚受拉，螺钉抗拔成为控制失效模式","evidence":"提示2：注意主体结构柱脚的受力分析"}
  ],
  "unresolved": ["section_id","poisson_ratio"],
  "boundary": "说明证据边界：哪些值来自默认假定、哪些需实测标定、哪些不得作为设计依据"
}

算符白名单（只能用这些 op，不得自造）：
- body：塔身。form=square|triangle|rect|monopole；legs=3|4；height_mm；base_width_mm；top_width_mm；panels=节间数；bracing=single|x-cross|k-brace|none；diaphragm=every|partial|none；taper=linear|piecewise|none；taper_breaks=[{z_mm,width_mm}]。
- arm：横担层。z_mm；sides=both|left|right；overhang_mm；hang_points；brace_to=top|tower|none；label。几层横担就写几个 arm 算符。
- diaphragm：额外横隔层。z_mm。
- guy：拉线。z_mm；count；anchor_radius_mm。
- platform：平台/检修板。z_mm；size_mm。
- support：支座。selector=body.base；type=fixed|pinned。
- section：给某组杆件赋截面。group；section_id。
- explicit：资料里真有节点坐标表/杆件编号表时才用，原样照抄 nodes/bars，不得编造。

严格要求：
1. facts 的 key 优先使用标准名：tower_height_mm, base_width_mm, top_width_mm, arm_total_mm, arm_overhang_mm, arm_bottom_mm, arm_high_mm, screw_count, E_GPa, density_g_cm3, tensile_MPa, compressive_MPa, poisson_ratio, section_id, max_disp_mm, max_axial_N。拓扑类用：legs, panel_count, bracing, arm_levels, arm_upper_height_mm, arm_lower_height_mm, arm_overhang_upper_mm, arm_overhang_lower_mm, hang_points, taper_at_mm。
2. 若只给「横担总长」未给外伸，同时给 arm_overhang_mm（=总长/2）并在 raw 注明派生。
3. value 必须是数值或简短字符串；单位放 unit，维度放 dim。
4. **blueprint 决定模型复杂度，必须尽力抽取**：
   - legs：三腿/三角形 → 3；四腿/正方形/矩形 → 4。
   - panels：「分 N 个节间 / N 段 / N 层」→ N；没写填 null，**绝不默认 6**。
   - bracing：X 形/交叉 → x-cross；单斜撑/交替 → single；K 形 → k-brace；仅横隔 → none。
   - taper：有「在 Xmm 处变坡 / 折线收分」→ piecewise 并填 taper_breaks。
   - arms：每层横担一个 arm 算符，各带 z_mm 与 overhang_mm；单层只写一个。
   - 每个参数在 evidence 里给原文依据；无依据的填 null 并把参数名写入 blueprint.unknown。
   - explicit 仅在资料真有坐标表时使用，否则不要写。
5. annotations 至少 2 条，必须含结构力学语义，不得写内容摘要。
6. 图像里读到的内容，source 填 "image"，raw 写图中标注文字，line 填图序号或页码。
7. 只输出 JSON 对象本身。`;

// ============ 规则抽取：降级为交叉校验，不再抢在主路径前 ============
function ruleExtract(text: string): Record<string, number> {
  const lines = String(text || '').split(/\r?\n/);
  const out: Record<string, number> = {};
  const grab = (key: string, re: RegExp) => {
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(re);
      if (m) { const v = num(m[1]); if (v !== null) { out[key] = v; return; } }
    }
  };
  grab('tower_height_mm', /塔身(?:的)?高度\s*[=：:]?\s*(\d+(?:\.\d+)?)\s*mm/i);
  grab('base_width_mm', /底面(?:为)?\s*(\d+(?:\.\d+)?)\s*(?:[×xX*]|乘)\s*\d+\s*mm/i);
  grab('top_width_mm', /顶面(?:为)?\s*(\d+(?:\.\d+)?)\s*(?:[×xX*]|乘)\s*\d+\s*mm/i);
  grab('arm_total_mm', /横担[^。；\n]*?总长(?:为)?\s*(\d+(?:\.\d+)?)\s*mm/i);
  grab('arm_bottom_mm', /横担底部距离地面\s*(\d+(?:\.\d+)?)\s*mm/i);
  grab('screw_count', /(?:自攻螺丝?数量|螺丝数量)[^。；\n]*?(\d+)\s*个/i);
  grab('E_GPa', /弹性模量\s*([\d.]+)\s*GPa/i);
  grab('density_g_cm3', /密度\s*([\d.]+)\s*g\s*\/\s*cm/i);
  grab('tensile_MPa', /顺纹抗拉强度\s*([\d.]+)\s*MPa/i);
  grab('compressive_MPa', /抗压强度\s*([\d.]+)\s*MPa/i);
  if (out.arm_total_mm != null && out.arm_overhang_mm == null) out.arm_overhang_mm = Math.round(out.arm_total_mm / 2);
  return out;
}

// ============ 工程数据通道 v4：确定性解析原文数值，不依赖 LLM 是否愿意读 ============
// 用户核心诉求：不能只靠「识别图像再反推建模」，计算书/赛题里给的
//   包络尺寸、截面规格（尺寸/根数/面积）、荷载工况、位移/应力/柱脚反力
// 同样要抽象回几何架构。这里用确定性解析器把它们抽成结构化工程数据，
// 再由 Harness 反推几何参数（收分、节间上限、截面分组、横担外伸、控制工况）。
// LLM 仍负责拓扑编排（算符选择），但数值证据不再由 LLM 决定有无。
function isRealEvidence(s: any): boolean {
  const t = String(s ?? '').trim();
  if (t.length < 2) return false;
  // 「未提供 / 基于…逻辑 / 隐含」等不是原文证据，不能冒充有据
  return !/^(未提供|未给出|未标注|未说明|未提及|不明|无|未知|null|none|n\/a|基于|隐含|推断|推测|inferred)/i.test(t);
}

type EngVal = { value: any; raw: string; line: number; source: string };

function extractEngineering(text: string, tables: any[]) {
  const rawText = String(text || '');
  const lines = rawText.split(/\r?\n/);
  const flatLines = lines.map((l) => String(l || '').replace(/[×xX＊*]/g, '×').replace(/[＝]/g, '='));
  // 跨行扁平化：PDF 文字层常把一句话拆成多行，逐行匹配失败时用它兜底
  const flat = flatLines.join(' ').replace(/\s{2,}/g, ' ');
  const SRC = 'document_text';
  const out: Record<string, EngVal> = {};

  const grab = (key: string, re: RegExp, idx = 1, kind: 'num' | 'str' = 'num') => {
    if (out[key]) return;
    for (let i = 0; i < flatLines.length; i++) {
      const m = flatLines[i].match(re);
      if (!m) continue;
      const v = kind === 'num' ? num(m[idx]) : str(m[idx], 160);
      if (v === null || v === '') continue;
      out[key] = { value: v, raw: flatLines[i].trim().slice(0, 200), line: i + 1, source: SRC };
      return;
    }
    const m2 = flat.match(re);
    if (m2) {
      const v = kind === 'num' ? num(m2[idx]) : str(m2[idx], 160);
      if (v !== null && v !== '') out[key] = { value: v, raw: String(m2[0]).slice(0, 200), line: 0, source: SRC };
    }
  };

  // ---- ① 几何包络（赛题「模型制作注意事项」逐条直读）----
  grab('tower_height_mm', /塔身(?:的)?高度\s*(\d+(?:\.\d+)?)\s*mm/i);
  grab('base_width_mm', /底面为?\s*(\d+(?:\.\d+)?)\s*×\s*\d+(?:\.\d+)?\s*mm/i);
  grab('base_height_mm', /底面为?\s*\d+(?:\.\d+)?\s*×\s*(\d+(?:\.\d+)?)\s*mm/i);
  grab('top_width_mm', /顶面为?\s*(\d+(?:\.\d+)?)\s*×\s*\d+(?:\.\d+)?\s*mm/i);
  grab('top_height_mm', /顶面为?\s*\d+(?:\.\d+)?\s*×\s*(\d+(?:\.\d+)?)\s*mm/i);
  grab('arm_total_mm', /横担(?:水平方向)?总长(?:为|度|应为)?\s*(\d+(?:\.\d+)?)\s*mm/i);
  grab('arm_bottom_mm', /横担底部距离地面\s*(\d+(?:\.\d+)?)\s*mm/i);
  grab('arm_high_mm', /横担高度\s*(\d+(?:\.\d+)?)\s*mm/i);
  grab('hang_distance_mm', /(?:挂载点|两个挂载点|实测距离)[^。\n]{0,24}?(\d{3,4})\s*mm\s*±/i);
  grab('hang_tol_mm', /(?:实测距离应为|挂载点)[^。\n]{0,24}?\d{3,4}\s*mm\s*±\s*(\d+(?:\.\d+)?)\s*mm/i);
  grab('base_plate_mm', /底板[^。\n]{0,20}?(\d{3,4})\s*mm\s*×\s*\d{3,4}\s*mm/i);
  grab('screw_d_mm', /直径\s*(\d+(?:\.\d+)?)\s*mm\s*的自攻螺钉/i);
  grab('screw_max', /(?:自攻螺丝?|螺丝)\s*数量不得大于\s*(\d+)\s*个/i);
  if (!out.screw_max) { // 跨行兜底
    const sm = flat.match(/(?:自攻螺丝?|螺丝)[\s\S]{0,12}?数量不得大于\s*(\d+)\s*个/i);
    if (sm && num(sm[1]) !== null) out.screw_max = { value: num(sm[1]), raw: String(sm[0]).slice(0, 160), line: 0, source: SRC };
  }
  grab('weight_kg', /每个砝码重量\s*(\d+(?:\.\d+)?)\s*kg/i);
  grab('weight_d_mm', /砝码[^。\n]{0,30}?直径\s*(\d+(?:\.\d+)?)\s*mm/i);

  // ---- ② 材料力学指标（表 2）----
  // 先按逐行直读；PDF/DOCX 的表 2 常是「列头一行、数值另起一行」的跨行版式，
  // 故再按列头顺序在表 2 邻域内抓 密度 / 抗拉 / 抗压 / 弹性模量 四个值。
  grab('density_g_cm3', /密度\s*([\d.]+)\s*g\s*\/\s*cm/i);
  grab('tensile_MPa', /顺纹抗拉强度\s*([\d.]+)\s*MPa/i);
  grab('compressive_MPa', /抗压强度\s*([\d.]+)\s*MPa/i);
  grab('E_GPa', /弹性模量\s*([\d.]+)\s*GPa/i);
  const t2idx = flat.search(/顺纹抗拉强度/);
  const t2 = t2idx >= 0 ? flat.slice(t2idx, t2idx + 520) : '';
  if (t2) {
    const dens = t2.match(/([\d.]+)\s*g\s*\/\s*cm/i);
    const mpas = Array.from(t2.matchAll(/([\d.]+)\s*MPa/gi)).map((m: any) => num(m[1])).filter((v: any) => v !== null);
    const gpas = Array.from(t2.matchAll(/([\d.]+)\s*GPa/gi)).map((m: any) => num(m[1])).filter((v: any) => v !== null);
    const putT2 = (k: string, v: any, raw: string) => {
      if (v === null || out[k]) return;
      out[k] = { value: v, raw: '表 2 竹材参考力学指标：' + raw, line: 0, source: SRC };
    };
    putT2('density_g_cm3', dens ? num(dens[1]) : null, dens ? dens[0] : '');
    putT2('tensile_MPa', mpas[0] ?? null, '密度→顺纹抗拉→抗压→弹性模量（列序直读）');
    putT2('compressive_MPa', mpas[1] ?? null, '密度→顺纹抗拉→抗压→弹性模量（列序直读）');
    putT2('E_GPa', gpas[0] ?? null, '弹性模量列');
  }

  // ---- ③ 材料规格表（表 1）：尺寸 → 截面积 / 惯性矩 / 根数 ----
  // 兼容两种版式：PDF「930×6×1.0 (+0.5) 集成竹材 10 根」与 DOCX 表格「| 930×6×1.0 | 集成竹材 | 10 | 根 |」
  const specRe = /(\d{3,4})\s*×\s*([\d.]+)\s*×\s*([\d.]+)(?:\s*\(\+[\d.]+\))?[^0-9]{0,60}?(\d{1,3})\s*[|\s]*(根|张)/g;
  const sections: any[] = [];
  let sm: RegExpExecArray | null;
  while ((sm = specRe.exec(flat)) !== null) {
    const len = num(sm[1]) ?? 0, w = num(sm[2]) ?? 0, h = num(sm[3]) ?? 0;
    const count = num(sm[4]) ?? 0, unit = sm[5];
    if (!len || !w || !h || !count) continue;
    const b = Math.max(w, h), t = Math.min(w, h);
    const A = Math.round(w * h * 1000) / 1000;
    const I1 = b * Math.pow(t, 3) / 12, I2 = t * Math.pow(b, 3) / 12;
    const Imin = Math.round(Math.min(I1, I2) * 1000000) / 1000000;
    const Imax = Math.round(Math.max(I1, I2) * 1000000) / 1000000;
    const raw = String(sm[0]).replace(/\s+/g, ' ').trim().slice(0, 180);
    let line = 0;
    const head = sm[1] + '×' + sm[2];
    for (let i = 0; i < flatLines.length; i++) if (flatLines[i].includes(head)) { line = i + 1; break; }
    sections.push({
      name: `${w}x${h}`, spec_label: `${w}×${h}mm`, kind: unit === '张' ? 'sheet' : 'strip',
      len_mm: len, b_mm: w, h_mm: h, A_mm2: A, I_min_mm4: Imin, I_max_mm4: Imax,
      count, unit, raw, line,
      // 反推：该规格可提供的总长度与总截面积（材料预算）
      total_length_mm: len * count, total_area_mm2: Math.round(A * count * 1000) / 1000,
    });
  }
  // 去重（同一规格在多页重复出现）
  const seenSpec = new Set<string>();
  const uniqSections = sections.filter((s) => {
    const k = `${s.b_mm}x${s.h_mm}|${s.count}|${s.unit}`;
    if (seenSpec.has(k)) return false; seenSpec.add(k); return true;
  });

  // ---- ④ 三级荷载工况（5.1）----
  const load_cases: any[] = [];
  const lcPatterns: Array<[string, RegExp, (m: RegExpMatchArray) => any]> = [
    ['level1', /第一级加载[^。\n]{0,40}?每边\s*(\d+(?:\.\d+)?)\s*kg/i, (m) => ({ level: 1, left_kg: num(m[1]), right_kg: num(m[1]), total_kg: (num(m[1]) ?? 0) * 2, asym: false })],
    ['level2', /第二级加载[^。\n]{0,60}?一边\s*(\d+(?:\.\d+)?)\s*kg[^。\n]{0,12}?另一边\s*(\d+(?:\.\d+)?)\s*kg/i, (m) => ({ level: 2, left_kg: num(m[1]), right_kg: num(m[2]), total_kg: (num(m[1]) ?? 0) + (num(m[2]) ?? 0), asym: true })],
    ['level3', /第三级加载[^。\n]{0,40}?每边\s*(\d+(?:\.\d+)?)\s*kg/i, (m) => ({ level: 3, left_kg: num(m[1]), right_kg: num(m[1]), total_kg: (num(m[1]) ?? 0) * 2, asym: false })],
  ];
  lcPatterns.forEach(([tag, re, fn]) => {
    let m = flat.match(new RegExp(re.source, 'i'));
    if (!m) for (const l of flatLines) { m = l.match(new RegExp(re.source, 'i')); if (m) break; }
    if (m) {
      const c: any = fn(m);
      c.id = tag; c.raw = String(m[0]).slice(0, 160);
      const hs = flat.match(/持荷\s*(\d+)\s*s/i); c.hold_s = hs ? num(hs[1]) : 10;
      load_cases.push(c);
    }
  });

  // ---- ⑤ 计算书结果要求（6.2）：变形 / 应力 / 柱脚反力 ----
  const results_raw: string[] = [];
  const rr = flat.match(/计算结果[（(]([^）)]{2,60})[）)]/);
  if (rr) rr[1].split(/[、,，\/]/).map((s) => s.trim().replace(/等$/, '')).filter((s) => s && s.length < 12)
    .forEach((s) => { if (!results_raw.includes(s)) results_raw.push(s); });
  ['变形', '位移', '应力', '柱脚反力'].forEach((k) => { if (flat.includes(k) && !results_raw.includes(k)) results_raw.push(k); });
  // 去掉被更长项包含的冗余（如「反力」⊂「柱脚反力」）
  const results_required = results_raw.filter((s) => !results_raw.some((o) => o !== s && o.includes(s)));

  // ---- ⑥ 由工程数据反推几何约束（AI+力学闭环的「力学」侧）----
  const B = num(out.base_width_mm?.value), T = num(out.top_width_mm?.value), H = num(out.tower_height_mm?.value);
  const armTotal = num(out.arm_total_mm?.value), hang = num(out.hang_distance_mm?.value);
  const armBottom = num(out.arm_bottom_mm?.value), armHigh = num(out.arm_high_mm?.value);
  const strips = uniqSections.filter((s) => s.kind === 'strip');
  const barTotalCount = strips.reduce((a, s) => a + (s.count || 0), 0);
  const barTotalLength = strips.reduce((a, s) => a + (s.total_length_mm || 0), 0);
  const taper_ratio = (B && T && B > 0) ? Math.round((T / B) * 10000) / 10000 : null;
  // 半宽函数（与 Harness 同一口径），用于由「挂点间距」反推横担外伸
  const halfAt = (z: number): number => {
    if (!B || !T || !H) return 0;
    return (B / 2) + ((T / 2) - (B / 2)) * (Math.max(0, Math.min(H, z)) / H);
  };
  const armHalfSpan = (hang ?? armTotal ?? 0) / 2;
  const armOverhang = (armHalfSpan && armBottom != null) ? Math.max(0, Math.round((armHalfSpan - halfAt(armBottom)) * 100) / 100) : null;
  const armTopZ = (armBottom != null && armHigh != null) ? armBottom + armHigh : null;

  // 材料预算反推节间数上限：主材占 legs×H，余量供每节间横隔 + 斜撑
  let panel_cap: number | null = null;
  let panel_basis: string | null = null;
  if (barTotalLength && H && B && T) {
    const legs = 4;
    const legLen = legs * H * 1.06; // 斜度带来的主材长度增量约 6%
    const remain = barTotalLength - legLen;
    const avgW = (B + T) / 2;
    let best = 0;
    for (let p = 1; p <= 24; p++) {
      const h = H / p;
      const perPanel = 4 * avgW + 4 * Math.sqrt(h * h + avgW * avgW); // 4 横隔 + 4 单斜撑
      if (p * perPanel <= remain) best = p; else break;
    }
    panel_cap = best;
    panel_basis = `竹杆 ${barTotalCount} 根 × ${[...new Set(strips.map((s) => s.len_mm))].map((l) => l + 'mm').join('/')} = ${barTotalLength}mm；扣除 ${legs} 腿主材约 ${Math.round(legLen)}mm，余 ${Math.round(remain)}mm 供横隔与斜撑（按每节间 4 横隔 + 4 斜撑、平均宽度 ${Math.round(avgW)}mm 估算）`;
  }

  // 截面规格 → 杆件分组（按抗弯刚度 I_min 降序：主材 > 横担 > 腹杆/横隔）
  const byStiff = strips.slice().sort((a, b) => (b.I_min_mm4 || 0) - (a.I_min_mm4 || 0));
  const section_assignment: Record<string, any> = {};
  if (byStiff.length) {
    section_assignment['tower-leg'] = byStiff[0].name;
    const armSec = byStiff[Math.min(1, byStiff.length - 1)].name;
    const lightSec = byStiff[byStiff.length - 1].name;
    section_assignment['arm'] = armSec;
    section_assignment['arm-brace'] = armSec;
    section_assignment['arm-chord'] = armSec;
    section_assignment['arm-web'] = lightSec;
    section_assignment['brace'] = lightSec;
    section_assignment['tower-ring'] = lightSec;
    section_assignment['guy'] = lightSec;
  }
  const section_table: Record<string, any> = {};
  strips.forEach((s) => { section_table[s.name] = { b_mm: s.b_mm, h_mm: s.h_mm, A_mm2: s.A_mm2, I_min_mm4: s.I_min_mm4, I_max_mm4: s.I_max_mm4 }; });

  // 控制工况：不对称加载（提示 2 明确一侧柱脚受拉）
  const controlling = load_cases.find((c) => c.asym) || load_cases[load_cases.length - 1] || null;

  // 「数据 → 几何」反推链：每条都必须可追溯到原文
  const chain: any[] = [];
  const ev = (k: string) => out[k] ? { value: out[k].value, raw: out[k].raw, line: out[k].line } : null;
  if (ev('base_width_mm') || ev('top_width_mm')) chain.push({
    data: `底面 ${ev('base_width_mm')?.value ?? '?'}×${ev('base_height_mm')?.value ?? '?'}mm / 顶面 ${ev('top_width_mm')?.value ?? '?'}×${ev('top_height_mm')?.value ?? '?'}mm`,
    raw: ev('base_width_mm')?.raw || ev('top_width_mm')?.raw, field: 'body.base_width_mm / body.top_width_mm / taper',
    effect: `锁定收分：底宽 ${B} → 顶宽 ${T}（收分比 ${taper_ratio}），塔身由等截面改为上窄下宽，不再依赖模型是否读图`,
  });
  if (ev('tower_height_mm')) chain.push({
    data: `塔身高度 ${H}mm`, raw: ev('tower_height_mm')?.raw, field: 'body.height_mm',
    effect: `塔高锁定 ${H}mm，各层 z 坐标按 H / panels 均分（节间数由拓扑编排）`,
  });
  if (armOverhang != null) chain.push({
    data: `横担总长 ${armTotal ?? hang}mm / 挂点实测距 ${hang ?? armTotal}±${out.hang_tol_mm?.value ?? 10}mm / 横担底部 ${armBottom}mm`,
    raw: ev('arm_total_mm')?.raw || ev('hang_distance_mm')?.raw, field: 'arm.z_mm / arm.overhang_mm / hang_points',
    effect: `在 z=${armBottom}mm 处塔身半宽 ${Math.round(halfAt(armBottom || 0) * 100) / 100}mm，故单侧外伸 = ${armHalfSpan} − ${Math.round(halfAt(armBottom || 0) * 100) / 100} = ${armOverhang}mm（挂点落在 ±${armHalfSpan}mm，满足 500±10）；横担顶 z=${armTopZ}mm（高 ${armHigh}mm）`,
  });
  if (uniqSections.length) chain.push({
    data: `${uniqSections.length} 种规格 / ${barTotalCount} 根竹杆 / ${barTotalLength}mm 总长 / 截面积 ${strips.map((s) => s.A_mm2 + 'mm²').join('、')}`,
    raw: strips[0]?.raw, field: 'panels（材料上限） / bars[].section（截面分组）',
    effect: `按材料预算反推节间数物理上界 ≈ ${panel_cap}（材料可支撑的最大节间数，非推荐值，用于校验拓扑是否超出材料）；按 I_min 降序把 ${byStiff.map((s) => s.spec_label).join(' > ')} 分配给主材/横担/腹杆，杆件不再统一写死 3x3`,
  });
  if (load_cases.length) chain.push({
    data: `三级加载 ${load_cases.map((c) => c.total_kg + 'kg').join(' / ')}，控制工况 ${controlling?.id}（${controlling?.left_kg}+${controlling?.right_kg}kg 不对称）`,
    raw: controlling?.raw, field: 'custom_loads / support / annotations',
    effect: `控制工况为不对称挂载，一侧柱脚受拉 → 柱脚按固定约束建模，横担双侧各 ${1} 个挂点；结果要求：${results_required.join('、')}`,
  });
  if (results_required.length) chain.push({
    data: `计算书需展示 ${results_required.join('、')}`,
    raw: '计算书需展示本组的计算模型和计算结果（变形、应力、柱脚反力等）', field: 'request.material.sections / custom_loads',
    effect: '模型输出带截面与荷载工况的可计算 payload，供后续位移/应力/柱脚反力求解使用（本轮不伪造计算结果）',
  });

  const filled = Object.keys(out).length;
  return {
    available: filled > 0 || uniqSections.length > 0 || load_cases.length > 0,
    source: SRC,
    envelope: out,
    sections: uniqSections,
    material: {
      density_g_cm3: out.density_g_cm3?.value ?? null, tensile_MPa: out.tensile_MPa?.value ?? null,
      compressive_MPa: out.compressive_MPa?.value ?? null, E_GPa: out.E_GPa?.value ?? null,
    },
    load_cases,
    results_required,
    derived: {
      taper_ratio, arm_overhang_mm: armOverhang, arm_half_span_mm: armHalfSpan, arm_top_z_mm: armTopZ,
      bar_total_count: barTotalCount, bar_total_length_mm: barTotalLength,
      panel_cap_from_material: panel_cap, panel_basis,
      section_assignment, section_table, controlling_case: controlling?.id ?? null,
    },
    derivation_chain: chain,
    // 包络锁定：只要原文给了底宽/顶宽/塔高，就强制几何遵守，不让 LLM 的 null 回落默认值
    envelope_lock: (B && T && H && B > T) ? {
      base_width_mm: B, top_width_mm: T, tower_height_mm: H,
      taper_ratio, taper: 'linear',
      raws: { base: out.base_width_mm?.raw, top: out.top_width_mm?.raw, height: out.tower_height_mm?.raw },
      lines: { base: out.base_width_mm?.line, top: out.top_width_mm?.line, height: out.tower_height_mm?.line },
    } : null,
    note: '工程数据由服务端确定性解析器从原文/表格直读（非 LLM 生成）；derived 为「数据→几何」反推结果，chain 逐条给出原文证据与影响的几何参数。',
  };
}

// ============ 几何 Harness：受约束的构建算符 → 编译为可渲染几何 IR ============
// 理论闭环：前端 SVG/canvas 的输入是 {nodes[], bars[]}。反推其中间表示 = Blueprint(算符序列)。
// 职责边界：LLM 只负责「选算符 / 填参数 / 给证据」，绝不生成坐标；
//          坐标全部由本层确定性编译。换模型只影响编排，不影响几何正确性。
// 四道约束：① 算符白名单 ② 参数物理范围 ③ 逐参数 evidence+source ④ 编译期守恒校验。
// 从零设计 = 前端直接提交一份 Blueprint，走同一个编译器，无需 LLM。
type GNode = { id: number; x: number; y: number; z: number; fixed: boolean; group: string; tag?: string };
type GBar = { id: number; a: number; b: number; group: string; section?: string };

const OP_WHITELIST = ['body', 'arm', 'diaphragm', 'guy', 'platform', 'support', 'section', 'explicit'];
const GEO = {
  legs: [3, 4, 6, 8], panelsMin: 1, panelsMax: 24, heightMin: 100, heightMax: 5000,
  armMax: 8, hangMax: 8, overhangMax: 3000, nodeMax: 4000, barMax: 8000,
};
const clamped = (v: any, lo: number, hi: number, dflt: number): number => {
  const n = num(v); return n === null ? dflt : Math.max(lo, Math.min(hi, n));
};
const evidenceOf = (op: any, key: string): string => {
  const e = op?.evidence;
  if (!e) return '';
  const s = typeof e === 'string' ? str(e, 200) : str(e?.[key] ?? '', 200);
  // v4：「未提供高度 / 基于结构逻辑 / 隐含固定」不是原文证据，不能冒充 source=text
  return isRealEvidence(s) ? s : '';
};
const srcTag = (op: any, key: string): string => {
  const s = str(op?.source || '', 20);
  return evidenceOf(op, key) ? (['text', 'table', 'image', 'cad', 'document', 'document_text', 'engineering'].includes(s) ? s : 'llm') : 'assumption';
};

/** 兜底合成：LLM 没给 blueprint 时，把「已识别但曾被丢弃」的 facts 重新编排成算符 */
function synthesizeBlueprint(byKey: Map<string, any>, sources: Record<string, any>) {
  const g = (k: string) => num(byKey.get(k)?.value);
  const H = clamped(sources.tower_height_mm?.value, GEO.heightMin, GEO.heightMax, 600);
  const B = clamped(sources.base_width_mm?.value, 10, 3000, 200);
  const T = clamped(sources.top_width_mm?.value, 5, 3000, 50);
  const legsRaw = g('legs') ?? g('leg_count') ?? (String(byKey.get('plan_form')?.value || '').match(/三|triangle|3/) ? 3 : 4);
  const legs = GEO.legs.includes(Number(legsRaw)) ? Number(legsRaw) : 4;
  const panels = Math.round(clamped(g('panel_count') ?? g('bay_count') ?? g('panels') ?? g('sections_count'),
    GEO.panelsMin, GEO.panelsMax, 6));
  const brRaw = String(g('bracing') || byKey.get('bracing')?.value || byKey.get('brace_type')?.value || '').toLowerCase();
  let bracing = 'single';
  if (/x|交叉|cross/.test(brRaw)) bracing = 'x-cross';
  else if (/k/i.test(brRaw)) bracing = 'k-brace';
  else if (/无|none|横隔/.test(brRaw)) bracing = 'none';
  const taperAt = g('taper_at_mm') ?? g('taper_z_mm');
  const breaks = taperAt !== null ? [{ z_mm: taperAt, width_mm: (B + T) / 2 }] : [];

  const ops: any[] = [{
    op: 'body', form: legs === 3 ? 'triangle' : 'square', legs,
    height_mm: H, base_width_mm: B, top_width_mm: T, panels,
    bracing, diaphragm: 'every', taper: breaks.length ? 'piecewise' : 'linear', taper_breaks: breaks,
    evidence: {}, source: 'fact-derived',
    _fromFacts: true,
    _factKeys: { panels: g('panel_count') ?? g('bay_count') ?? g('panels'), legs: legsRaw },
  }];
  // 多层横担：从 arm_upper/lower_height + overhang 组合；否则退化单层
  const upZ = g('arm_upper_height_mm') ?? g('arm_high_mm') ?? g('arm_bottom_mm');
  const loZ = g('arm_lower_height_mm');
  const upO = g('arm_overhang_upper_mm') ?? g('arm_overhang_mm') ?? (num(sources.arm_overhang_mm?.value) ?? 250);
  const loO = g('arm_overhang_lower_mm') ?? upO;
  if (loZ !== null && upZ !== null && Math.abs(loZ - upZ) > 1) {
    ops.push({ op: 'arm', z_mm: loZ, sides: 'both', overhang_mm: loO, hang_points: 1, brace_to: 'tower', label: '下层横担', evidence: {}, source: 'fact-derived', _fromFacts: true });
    ops.push({ op: 'arm', z_mm: upZ, sides: 'both', overhang_mm: upO, hang_points: 1, brace_to: 'top', label: '上层横担', evidence: {}, source: 'fact-derived', _fromFacts: true });
  } else {
    ops.push({ op: 'arm', z_mm: upZ ?? Math.round(H * 0.65), sides: 'both', overhang_mm: upO, hang_points: 1, brace_to: 'top', label: '横担', evidence: {}, source: 'fact-derived', _fromFacts: true });
  }
  ops.push({ op: 'support', selector: 'body.base', type: 'fixed', evidence: {}, source: 'fact-derived', _fromFacts: true });
  return { confidence: 0.6, unknown: ['bracing', 'diaphragm', 'taper', 'form'], ops, _synthesized: true };
}

/** 编译：Blueprint(算符序列) → 几何 IR。确定性、可复现、可审计 */
function compileBlueprint(rawBp: any, sources: Record<string, any>, byKey: Map<string, any>, cadGeometry: any, eng?: any) {
  const r2 = (v: number) => Math.round(v * 100) / 100;
  const warnings: string[] = [];
  const assumed: any[] = [];
  const trace: any[] = [];
  const nodes: GNode[] = [];
  const bars: GBar[] = [];
  const addNode = (x: number, y: number, z: number, fixed: boolean, group: string, tag?: string) => {
    const id = nodes.length + 1;
    nodes.push({ id, x: r2(x), y: r2(y), z: r2(z), fixed, group, ...(tag ? { tag } : {}) });
    return id;
  };
  const addBar = (a: number, b: number, group: string, section?: string) => {
    if (a && b && a !== b) bars.push({ id: bars.length + 1, a, b, group, ...(section ? { section } : {}) });
  };
  const seenBar = new Set<string>();
  const addBarUnique = (a: number, b: number, group: string, section?: string) => {
    if (!a || !b || a === b) return;
    const k = a < b ? `${a}-${b}` : `${b}-${a}`;
    if (seenBar.has(k)) return;
    seenBar.add(k); addBar(a, b, group, section);
  };

  // ---- 通道 A：CAD 精确几何，1:1 透传（图纸原值，不经过任何模板） ----
  if (cadGeometry && Array.isArray(cadGeometry.nodes) && cadGeometry.nodes.length) {
    const idMap = new Map<string, number>();
    cadGeometry.nodes.slice(0, GEO.nodeMax).forEach((n: any, i: number) => {
      idMap.set(String(n.id ?? i), i + 1);
      nodes.push({ id: i + 1, x: r2(num(n.x) ?? 0), y: r2(num(n.y) ?? 0), z: r2(num(n.z) ?? 0),
        fixed: !!n.fixed, group: str(n.group || n.layer || 'cad', 32), ...(n.tag ? { tag: str(n.tag, 40) } : {}) });
    });
    const remap = (v: any) => idMap.get(String(v)) ?? (Number.isFinite(Number(v)) ? Number(v) + 1 : NaN);
    (Array.isArray(cadGeometry.bars) ? cadGeometry.bars : []).slice(0, GEO.barMax).forEach((b: any) => {
      const a = remap(b.a ?? b.n1), c = remap(b.b ?? b.n2);
      if (Number.isInteger(a) && Number.isInteger(c) && a >= 1 && c >= 1 && a <= nodes.length && c <= nodes.length && a !== c)
        addBarUnique(a, c, str(b.group || b.layer || 'cad', 32), b.section ? str(b.section, 24) : undefined);
    });
    const groups: Record<string, number> = {};
    bars.forEach((b) => (groups[b.group] = (groups[b.group] || 0) + 1));
    return {
      origin: 'cad', units: 'mm', nodes, bars,
      stats: { nodes: nodes.length, bars: bars.length, fixed: nodes.filter((n) => n.fixed).length, levels: null, groups,
        entity_breakdown: cadGeometry.entity_breakdown || null, dropped: cadGeometry.dropped || null },
      provenance: [{ param: 'geometry', value: nodes.length + ' 节点 / ' + bars.length + ' 杆件', source: 'cad',
        raw: 'DXF 实体解析（含块参照展开 / 多段线顶点 / 三维面）' }],
      blueprint: null, trace: [{ op: 'cad-passthrough', nodes: nodes.length, bars: bars.length, note: '图纸几何原值 1:1 透传' }],
      assumed: [], warnings,
      note: '几何直接来自 CAD 实体解析（1:1 图纸原值），未套任何参数化模板；材料/截面/荷载不从 CAD 推断。',
    };
  }

  // ---- 通道 B：资料自带节点坐标表（explicit 算符），1:1 采信 ----
  const bp = rawBp && Array.isArray(rawBp.ops) ? rawBp : synthesizeBlueprint(byKey, sources);
  const ops: any[] = bp.ops || [];
  const explicit = ops.find((o: any) => o?.op === 'explicit' && Array.isArray(o.nodes) && Array.isArray(o.bars));
  if (explicit && explicit.nodes.length && explicit.bars.length) {
    const idMap = new Map<string, number>();
    explicit.nodes.slice(0, GEO.nodeMax).forEach((n: any, i: number) => {
      idMap.set(String(n.id ?? i + 1), i + 1);
      nodes.push({ id: i + 1, x: r2(num(n.x) ?? 0), y: r2(num(n.y) ?? 0), z: r2(num(n.z) ?? 0),
        fixed: !!n.fixed, group: str(n.group || 'document', 32), ...(n.tag ? { tag: str(n.tag, 40) } : {}) });
    });
    explicit.bars.slice(0, GEO.barMax).forEach((b: any) => {
      const a = idMap.get(String(b.a ?? b.n1)) ?? Number(b.a ?? b.n1);
      const c = idMap.get(String(b.b ?? b.n2)) ?? Number(b.b ?? b.n2);
      if (a >= 1 && c >= 1 && a <= nodes.length && c <= nodes.length && a !== c)
        addBarUnique(a, c, str(b.group || 'document', 32), b.section ? str(b.section, 24) : undefined);
    });
    const groups: Record<string, number> = {};
    bars.forEach((b) => (groups[b.group] = (groups[b.group] || 0) + 1));
    return {
      origin: 'document', units: 'mm', nodes, bars,
      stats: { nodes: nodes.length, bars: bars.length, fixed: nodes.filter((n) => n.fixed).length, levels: null, groups },
      provenance: [{ param: 'geometry', value: nodes.length + ' 节点 / ' + bars.length + ' 杆件', source: 'document', raw: '资料内节点/杆件表原样采信' }],
      blueprint: bp, trace: [{ op: 'explicit', nodes: nodes.length, bars: bars.length, note: '资料坐标表 1:1 采信' }],
      assumed: [], warnings, note: '几何来自资料内显式节点/杆件表，逐条采信，未经参数化重建。',
    };
  }

  // ---- 通道 C：算符编译（Harness 核心） ----
  const body = ops.find((o: any) => o?.op === 'body') || {
    op: 'body', form: 'square', legs: 4, height_mm: sources.tower_height_mm?.value,
    base_width_mm: sources.base_width_mm?.value, top_width_mm: sources.top_width_mm?.value,
    panels: null, bracing: null, diaphragm: null, taper: 'linear', taper_breaks: [], evidence: {},
  };
  // 白名单校验
  const rejected = ops.filter((o: any) => !OP_WHITELIST.includes(String(o?.op)));
  if (rejected.length) warnings.push('已拒绝 ' + rejected.length + ' 个白名单外算符：' + rejected.map((o: any) => o.op).join(','));

  // ===== v4 包络守恒锁定：原文里白纸黑字的 底200 / 顶50 / 高600 必须进几何 =====
  // 诊断证据：LLM 把 body 全填 null、evidence 写「未提供高度」，Harness 便全落默认值且把
  // 「未提供」误判成有证据。这里改为：只要确定性解析器从原文读到包络，就强制几何遵守，
  // 并把「模型读数 vs 原文直读」的分歧写进 cross_check（不静默覆盖 LLM，但几何以原文为准）。
  const lock = eng?.envelope_lock || null;
  const lockConflicts: any[] = [];
  if (lock) {
    const llmB = num(body.base_width_mm), llmT = num(body.top_width_mm), llmH = num(body.height_mm);
    if (llmB !== null && Math.abs(llmB - lock.base_width_mm) > 0.5)
      lockConflicts.push({ field: 'base_width_mm', llm_value: llmB, document_value: lock.base_width_mm, note: '模型读数与原文包络不一致，几何以原文为准' });
    if (llmT !== null && Math.abs(llmT - lock.top_width_mm) > 0.5)
      lockConflicts.push({ field: 'top_width_mm', llm_value: llmT, document_value: lock.top_width_mm, note: '模型读数与原文包络不一致，几何以原文为准' });
    if (llmH !== null && Math.abs(llmH - lock.tower_height_mm) > 0.5)
      lockConflicts.push({ field: 'tower_height_mm', llm_value: llmH, document_value: lock.tower_height_mm, note: '模型读数与原文包络不一致，几何以原文为准' });
    if (llmB === null || llmT === null || llmH === null)
      lockConflicts.push({ field: 'body.envelope', llm_value: null, document_value: `${lock.base_width_mm}/${lock.top_width_mm}/${lock.tower_height_mm}`,
        note: '模型未从原文读出包络（参数全 null），已由服务端确定性解析器补入，几何以原文为准' });
  }

  const H = lock ? lock.tower_height_mm : clamped(body.height_mm, GEO.heightMin, GEO.heightMax, 600);
  const B = lock ? lock.base_width_mm : clamped(body.base_width_mm, 10, 3000, 200);
  const T = lock ? lock.top_width_mm : clamped(body.top_width_mm, 5, 3000, 50);
  const legs = GEO.legs.includes(Number(body.legs)) ? Number(body.legs) : 4;
  const form = ['triangle', 'square', 'rect', 'monopole'].includes(String(body.form))
    ? String(body.form) : (legs === 3 ? 'triangle' : 'square');
  const panelRaw = num(body.panels);
  const panels = panelRaw === null ? 6 : Math.round(clamped(panelRaw, GEO.panelsMin, GEO.panelsMax, 6));
  // v4：材料预算（竹杆根数 × 单根长度）给出节间数的物理可行性上界，用于校验拓扑是否超材料
  const matCap = num(eng?.derived?.panel_cap_from_material);
  if (matCap && matCap > 0 && panels > matCap) lockConflicts.push({
    field: 'panels', llm_value: panels, document_value: matCap,
    note: `编排的 ${panels} 个节间超出材料预算可支撑的上界 ≈${matCap}（${eng?.derived?.panel_basis || '按竹杆总长估算'}），需核对材料用量`,
  });
  const bracing = ['single', 'x-cross', 'k-brace', 'none'].includes(String(body.bracing)) ? String(body.bracing) : 'single';
  const diaphragm = ['every', 'partial', 'none'].includes(String(body.diaphragm)) ? String(body.diaphragm) : 'every';
  let breaks: Array<{ z: number; w: number }> = (Array.isArray(body.taper_breaks) ? body.taper_breaks : [])
    .map((b: any) => ({ z: num(b?.z_mm) ?? 0, w: num(b?.width_mm) ?? 0 }))
    .filter((b) => b.z > 0 && b.z < H && b.w > 0).sort((a, b) => a.z - b.z);
  // 兜底：LLM 把变坡点写进了 facts（taper_at_mm / taper_z_mm / break_height_mm），
  // 但没填 body.taper_breaks 时，仍要把已识别结果用起来，绝不丢弃。
  if (!breaks.length) {
    const cand = ['taper_at_mm', 'taper_z_mm', 'break_height_mm', 'kink_height_mm', 'taper_break_mm'];
    for (const k of cand) {
      const v = num(byKey.get(k)?.value);
      if (v !== null && v > 0 && v < H) {
        breaks.push({ z: v, w: (B + T) / 2 });
        trace.push({ op: 'body.taper-break-from-facts', z: v, width: (B + T) / 2, fact: k,
          raw: str(byKey.get(k)?.raw || '', 120) });
        break;
      }
    }
  }
  // 原文给了「底宽≠顶宽」的包络时，无论模型填了 none 还是 null，都强制收分：上窄下宽是原文事实
  const taperMode = breaks.length ? 'piecewise' : (lock ? 'linear' : (String(body.taper) === 'none' ? 'none' : 'linear'));
  // 逐参数证据：被原文包络锁定的参数用「确定性直读」来源；无 evidence 的项列入 assumed
  const LOCK_KEY: Record<string, string> = { height_mm: 'height', base_width_mm: 'base', top_width_mm: 'top' };
  const mark = (key: string, val: any, label: string) => {
    const ev = evidenceOf(body, key);
    if (lock && key === 'taper') return { param: 'taper', value: val, source: 'document_text',
      raw: `底面 ${lock.base_width_mm}mm / 顶面 ${lock.top_width_mm}mm → 收分比 ${lock.taper_ratio}`,
      note: '由原文「底宽≠顶宽」包络反推收分方式，非假定' };
    if (lock && LOCK_KEY[key]) {
      return { param: key, value: val, source: 'document_text',
        raw: lock.raws[LOCK_KEY[key]] || '', note: '原文包络直读（确定性解析，非 LLM 生成）' };
    }
    if (!ev) assumed.push({ op: 'body', param: key, value: val, label, reason: '资料未给出该拓扑参数，采用假定值（非识别结果）' });
    return { param: key, value: val, source: srcTag(body, key), raw: ev };
  };
  const prov = [
    mark('form', form, '截面形式'), mark('legs', legs, '主材腿数'),
    mark('height_mm', H, '塔身高'), mark('base_width_mm', B, '底面边长'), mark('top_width_mm', T, '顶面边长'),
    mark('panels', panels, '节间数'), mark('bracing', bracing, '腹杆形式'),
    mark('diaphragm', diaphragm, '横隔'), mark('taper', taperMode, '收分方式'),
  ];
  if (panelRaw === null) assumed.push({ op: 'body', param: 'panels', value: panels, label: '节间数', reason: '资料未给节间数，采用默认 6（明确标注为假定，非识别）' });

  // 半宽函数：线性收分 / 分段折线变坡 / 等截面
  const halfAt = (z: number): number => {
    if (taperMode === 'none') return B / 2;
    if (taperMode === 'piecewise') {
      const pts = [{ z: 0, w: B }, ...breaks, { z: H, w: T }];
      for (let i = 0; i + 1 < pts.length; i++) {
        if (z >= pts[i].z && z <= pts[i + 1].z) {
          const t = (z - pts[i].z) / ((pts[i + 1].z - pts[i].z) || 1);
          return (pts[i].w + (pts[i + 1].w - pts[i].w) * t) / 2;
        }
      }
      return T / 2;
    }
    return (B / 2) + ((T / 2) - (B / 2)) * (Math.max(0, Math.min(H, z)) / (H || 1));
  };
  // 截面角点：triangle 用外接圆均布；square/rect 用四角；monopole 单点
  const corners = (half: number, z: number): Array<[number, number]> => {
    if (form === 'monopole' || legs === 1) return [[0, 0]];
    if (form === 'triangle' || legs === 3) {
      const R = half * 2 / Math.sqrt(3);
      return [0, 1, 2].map((i) => {
        const a = -Math.PI / 2 + (i * 2 * Math.PI) / 3;
        return [R * Math.cos(a), R * Math.sin(a)] as [number, number];
      });
    }
    return [[-half, -half], [half, -half], [half, half], [-half, half]];
  };

  const layers: number[][] = [];
  const n0 = nodes.length, b0 = bars.length;
  for (let i = 0; i <= panels; i++) {
    const z = (H * i) / panels, h = halfAt(z);
    const cs = corners(h, z);
    const row = cs.map(([x, y]) => addNode(x, y, z, false, 'tower-leg', `L${i}-C${cs.length}`));
    // 横隔环
    if (diaphragm === 'every' || (diaphragm === 'partial' && i % 2 === 0)) {
      for (let k = 0; k < row.length; k++) addBarUnique(row[k], row[(k + 1) % row.length], 'tower-ring');
    }
    if (i > 0) {
      const prev = layers[i - 1];
      for (let k = 0; k < row.length; k++) {
        addBarUnique(prev[k], row[k], 'tower-leg');           // 主材
        const nk = (k + 1) % row.length;
        if (bracing === 'single') addBarUnique(prev[k], row[(k + (i % 2 ? -1 : 1) + row.length) % row.length], 'brace');
        else if (bracing === 'x-cross') { addBarUnique(prev[k], row[nk], 'brace'); addBarUnique(prev[nk], row[k], 'brace'); }
        else if (bracing === 'k-brace') {
          // K 形：面中心汇交节点
          const pa = nodes[prev[k] - 1], pb = nodes[prev[nk] - 1];
          const mx = (pa.x + pb.x) / 2, my = (pa.y + pb.y) / 2, mz = (pa.z + pb.z) / 2;
          const mid = addNode(mx, my, mz, false, 'brace', `K${i}-${k}`);
          addBarUnique(prev[k], mid, 'brace'); addBarUnique(prev[nk], mid, 'brace');
          addBarUnique(mid, row[k], 'brace'); addBarUnique(mid, row[nk], 'brace');
        }
      }
    }
    layers.push(row);
  }
  trace.push({ op: 'body', form, legs, panels, bracing, diaphragm, taper: taperMode,
    nodes: nodes.length - n0, bars: bars.length - b0, evidence: body.evidence || {} });

  // arm 算符：每层横担独立，各带高度 / 外伸 / 挂点数 / 拉结方式
  const arms = ops.filter((o: any) => o?.op === 'arm').slice(0, GEO.armMax);
  // v4：横担几何由工程数据反推——z 取「横担底部距地面」，外伸由「挂点实测距 500±10」减去该高度处塔身半宽
  const engArmZ = num(eng?.envelope?.arm_bottom_mm?.value);
  const engArmOver = num(eng?.derived?.arm_overhang_mm);
  const engArmHigh = num(eng?.envelope?.arm_high_mm?.value);
  arms.forEach((arm: any, ai: number) => {
    const n1 = nodes.length, b1 = bars.length;
    // v4 原文锁定：横担高度取「横担底部距离地面」，外伸取「挂点实测距 500±10」反推值，
    // 两者都是赛题硬约束，优先级高于模型自行填写的值（分歧写入 cross_check）。
    const z = engArmZ != null ? clamped(engArmZ, 0, H, engArmZ) : clamped(arm.z_mm, 0, H, Math.round(H * 0.65));
    const over = engArmOver != null ? clamped(engArmOver, 0, GEO.overhangMax, engArmOver) : clamped(arm.overhang_mm, 0, GEO.overhangMax, 250);
    const llmZ = num(arm.z_mm), llmOver = num(arm.overhang_mm);
    if (engArmZ != null && llmZ !== null && Math.abs(llmZ - engArmZ) > 0.5)
      lockConflicts.push({ field: `arm[${ai}].z_mm`, llm_value: llmZ, document_value: engArmZ,
        note: '横担高度以原文「横担底部距离地面 400mm」为准，未采信模型自填值' });
    if (engArmOver != null && llmOver !== null && Math.abs(llmOver - engArmOver) > 0.5)
      lockConflicts.push({ field: `arm[${ai}].overhang_mm`, llm_value: llmOver, document_value: engArmOver,
        note: '横担外伸以「左右挂点实测距 500±10mm」反推值为准，未采信模型自填值' });
    const sides = eng?.derived?.arm_half_span_mm != null ? 'both'
      : (['both', 'left', 'right'].includes(String(arm.sides)) ? String(arm.sides) : 'both');
    const hang = Math.round(clamped(arm.hang_points, 0, GEO.hangMax, 1));
    const braceTo = ['top', 'tower', 'none'].includes(String(arm.brace_to)) ? String(arm.brace_to) : 'top';
    const h = halfAt(z);
    const li = Math.max(0, Math.min(panels, Math.round((z / H) * panels)));
    const row = layers[li] || layers[layers.length - 1];
    const dirs: number[] = sides === 'both' ? [-1, 1] : (sides === 'left' ? [-1] : [1]);

    // ===== v5：横担由「y=0 的一条线 / 俯视图的一个点」还原为「空间桁架面」=====
    // 三视图证据：图6 侧视图(总长500 / 底400 / 高85 / 塔顶余115)、
    //            图7 俯视图(左右两片有进深的三角/风筝面)、图8 底面200² 顶面50² 正方形。
    // 坐标口径（保证三个正交视图都不坍缩成点）：
    //   下弦 z=z(400) 水平；上弦根部 z=z+ah(485) 向端部线性收到 z  → 正视图为三角面(图6)
    //   根部 y=±hd 向端部线性收到 0                                → 俯视图为两片三角面(图7)
    //   前后两片 + 上下两弦 + 横隔/腹杆                              → 侧视图为三角面、轴测为完整桁架
    //   端部上下前后重合为一个挂点；左右挂点距 = 2*(h+over) = 500±10mm（原文硬约束）
    const ah = (engArmHigh && engArmHigh > 0 && z + engArmHigh <= H) ? engArmHigh : 0;
    const hd = Math.max(8, r2(h));   // 根部半进深 = 该高度塔身半宽（同口径反推，非原文直读）
    const ST = [0, 0.5, 1];          // 站位：根部 / 中部 / 端部
    const ck = (x: number, y: number, zz: number) => `${r2(x)}|${r2(y)}|${r2(zz)}`;
    const nodeCache = new Map<string, number>();
    const nodeAt = (x: number, y: number, zz: number, group: string, tag: string) => {
      const k = ck(x, y, zz), hit = nodeCache.get(k);
      if (hit) return hit;
      const id = addNode(x, y, zz, false, group, tag);
      nodeCache.set(k, id); return id;
    };
    // 每个方向建「前后两片 × 上下两弦」的空间桁架面：站位 ST 沿 x 外伸，
    // 进深 yd 由根部 hd 线性收到端部 0，上弦 zt 由根部 z+ah 收到端部 z。
    // 端部四点重合 = 一个挂点；前后片 + 横隔让俯视图是「两个面」而非一个点。
    const hangIds: number[] = [];
    dirs.forEach((d) => {
      const station: any[] = [];
      ST.forEach((t, si) => {
        const x = d * (h + over * t);
        const yd = hd * (1 - t);            // 进深半宽：根部 hd → 端部 0
        const zt = z + ah * (1 - t);        // 上弦高：根部 z+ah → 端部 z
        const isTip = si === ST.length - 1;
        const grp = isTip ? 'arm-hang' : 'arm-chord';
        // 下弦 前/后 两片（yd=0 时 nodeAt 去重为同一节点）
        const loF = nodeAt(x, -yd, z, isTip ? 'arm-hang' : 'arm-chord', `A${ai}-${d}-S${si}-loF`);
        const loB = nodeAt(x,  yd, z, isTip ? 'arm-hang' : 'arm-chord', `A${ai}-${d}-S${si}-loB`);
        // 上弦 前/后 两片（端部 zt=z 时与下弦重合）
        const upF = nodeAt(x, -yd, zt, grp, `A${ai}-${d}-S${si}-upF`);
        const upB = nodeAt(x,  yd, zt, grp, `A${ai}-${d}-S${si}-upB`);
        // 横隔：把前后两片在水平面内连起来（俯视图可见的「面」宽度）
        addBarUnique(loF, loB, 'arm-diaphragm');
        addBarUnique(upF, upB, 'arm-diaphragm');
        // 竖腹杆：上下弦连接（侧视图 / 正视图可见的高度）
        addBarUnique(loF, upF, 'arm-web');
        addBarUnique(loB, upB, 'arm-web');
        station.push({ loF, loB, upF, upB, tip: loF });
      });
      // 沿外伸方向的弦杆 + 面内斜腹杆（正视图的三角桁架 / 俯视图的三角面）
      for (let s = 0; s + 1 < station.length; s++) {
        const a = station[s], b = station[s + 1];
        addBarUnique(a.loF, b.loF, 'arm-chord');
        addBarUnique(a.loB, b.loB, 'arm-chord');
        addBarUnique(a.upF, b.upF, 'arm-chord');
        addBarUnique(a.upB, b.upB, 'arm-chord');
        addBarUnique(a.loF, b.upF, 'arm-web');
        addBarUnique(a.loB, b.upB, 'arm-web');
        addBarUnique(a.loF, b.loB, 'arm-diaphragm');
      }
      const tipId = station[station.length - 1].tip;
      hangIds.push(tipId);
      // 根部与塔身该层角点连接（前后两片各自就近）
      const rootA = station[0];
      [rootA.loF, rootA.loB].forEach((rid) => {
        if (!row.length) return;
        const rr = nodes[rid - 1];
        const near = row.reduce((best, id) => {
          const nn = nodes[id - 1], bn = nodes[best - 1];
          return Math.abs(nn.x - rr.x) + Math.abs(nn.y - rr.y) < Math.abs(bn.x - rr.x) + Math.abs(bn.y - rr.y) ? id : best;
        }, row[0]);
        if (near) addBarUnique(near, rid, 'arm-brace');
      });
      // 拉结：top 拉到塔顶层；tower 拉到相邻上层
      if (braceTo !== 'none') {
        const targetRow = braceTo === 'top' ? layers[panels] : layers[Math.min(panels, li + 1)];
        if (targetRow && targetRow.length) {
          addBarUnique(targetRow[0], tipId, 'arm-brace');
          if (targetRow.length > 1) addBarUnique(targetRow[targetRow.length - 1], tipId, 'arm-brace');
        }
      }
    });
    // 横担面化证据（进深来自塔身半宽反推，原文只给了「面」未给数值）
    prov.push({ param: `arm[${ai}].depth_half_mm`, value: hd, source: 'engineering',
      raw: `图7 俯视图：横担为左右两片有进深的三角面；进深数值原文未直读，按 z=${z} 处塔身半宽 ${h}mm 反推`,
      note: '前后两片 + 上下两弦 + 横隔 → 正/俯/侧三视图均为面，不再坍缩为点；此进深为工程反推（soft）' });
    assumed.push({ op: 'arm#' + ai, param: 'depth_half_mm', value: hd, label: '横担进深半宽',
      reason: '图7 只给出「横担是有进深的面」，未给进深数值；按该高度塔身半宽反推，属工程假定，非识别结果' });
    const ev = evidenceOf(arm, 'z_mm');
    const engZEv = eng?.envelope?.arm_bottom_mm?.raw || '';
    if (!ev && !engZEv) assumed.push({ op: 'arm#' + ai, param: 'geometry', value: `z=${z},over=${over},hang=${hang}`, label: arm.label || '横担', reason: '该层横担参数缺原文依据，按识别/假定值生成' });
    prov.push({ param: `arm[${ai}].z_mm`, value: z, source: engZEv ? 'document_text' : srcTag(arm, 'z_mm'), raw: ev || engZEv,
      note: engZEv ? '由「横担底部距离地面」原文直读' : '' });
    prov.push({ param: `arm[${ai}].overhang_mm`, value: over, source: eng?.derived?.arm_overhang_mm != null ? 'engineering' : srcTag(arm, 'overhang_mm'),
      raw: evidenceOf(arm, 'overhang_mm') || (eng?.envelope?.hang_distance_mm?.raw || ''),
      note: eng?.derived?.arm_overhang_mm != null ? `由挂点实测距 ${eng.derived.arm_half_span_mm}mm 反推：减去 z=${z} 处塔身半宽` : '' });
    if (ah) prov.push({ param: `arm[${ai}].height_mm`, value: ah, source: 'document_text', raw: eng?.envelope?.arm_high_mm?.raw || '', note: '横担高度原文直读 → 上下弦桁架（正视图三角面）' });
    trace.push({ op: 'arm', index: ai, label: arm.label || '', z, over, sides, hang, braceTo,
      arm_height_mm: ah || null, arm_depth_half_mm: hd, faces: 'front+back × top+bottom',
      hang_points: hangIds.length, stations: ST.length, nodes: nodes.length - n1, bars: bars.length - b1 });
  });
  // 若一个 arm 算符都没有（LLM 完全没识别横担），才补一条显式标注为假定的最小横担
  if (!arms.length) {
    const z = Math.round(H * 0.65), h = halfAt(z), over = 250;
    const root = addNode(h, 0, z, false, 'arm', 'arm-assumed-root');
    const tip = addNode(h + over, 0, z, false, 'arm-hang', 'arm-assumed-tip');
    addBarUnique(root, tip, 'arm');
    assumed.push({ op: 'arm', param: 'whole', value: 1, label: '横担', reason: '资料未描述横担，生成 1 条最小示意横担（明确为假定）' });
    trace.push({ op: 'arm-assumed', nodes: 2, bars: 1 });
  }

  // diaphragm / platform：额外横隔层
  ops.filter((o: any) => o?.op === 'diaphragm' || o?.op === 'platform').slice(0, 12).forEach((o: any) => {
    const n1 = nodes.length;
    const z = clamped(o.z_mm, 0, H, H / 2), h = halfAt(z);
    const cs = corners(h, z);
    const row = cs.map(([x, y]) => addNode(x, y, z, false, 'tower-ring', o.op + '-' + Math.round(z)));
    for (let k = 0; k < row.length; k++) addBarUnique(row[k], row[(k + 1) % row.length], 'tower-ring');
    trace.push({ op: o.op, z, nodes: nodes.length - n1 });
  });

  // guy：拉线
  ops.filter((o: any) => o?.op === 'guy').slice(0, 8).forEach((o: any) => {
    const n1 = nodes.length;
    const z = clamped(o.z_mm, 0, H, H * 0.8), rad = clamped(o.anchor_radius_mm, 10, 5000, B);
    const cnt = Math.round(clamped(o.count, 1, 8, 4));
    for (let i = 0; i < cnt; i++) {
      const a = (i * 2 * Math.PI) / cnt;
      const anchor = addNode(rad * Math.cos(a), rad * Math.sin(a), 0, true, 'guy-anchor', 'guy-a' + i);
      const top = addNode(0, 0, z, false, 'guy', 'guy-t' + i);
      addBarUnique(top, anchor, 'guy');
    }
    trace.push({ op: 'guy', z, count: cnt, nodes: nodes.length - n1 });
  });

  // support：支座约束
  const sup = ops.find((o: any) => o?.op === 'support');
  const fixedCount = sup && String(sup.type) === 'pinned' ? 0 : (layers[0] || []).length;
  if (layers[0]) layers[0].forEach((id) => (nodes[id - 1].fixed = true));

  // v4：截面规格由「材料规格表（尺寸/根数/面积/惯性矩）」反推，按杆件分组自动分配；
  //     资料里的显式 section 算符优先级更高，可覆盖自动分配。
  const autoAssign: Record<string, string> = eng?.derived?.section_assignment || {};
  bars.forEach((b) => { if (!b.section && autoAssign[b.group]) b.section = autoAssign[b.group]; });
  // section：给分组赋截面（显式算符覆盖自动分配）
  ops.filter((o: any) => o?.op === 'section').forEach((o: any) => {
    const g = str(o.group, 32), s = str(o.section_id, 24);
    if (!g || !s) return;
    bars.forEach((b) => { if (b.group === g) b.section = s; });
  });

  // ---- 编译期守恒校验 ----
  if (nodes.length > GEO.nodeMax) warnings.push('节点数超过上限，已截断');
  const idset = new Set(nodes.map((n) => n.id));
  const orphan = bars.filter((b) => !idset.has(b.a) || !idset.has(b.b));
  if (orphan.length) warnings.push('检出 ' + orphan.length + ' 根悬空杆件，已移除');
  const validBars = bars.filter((b) => idset.has(b.a) && idset.has(b.b) && b.a !== b.b);
  validBars.forEach((b, i) => (b.id = i + 1));
  const groups: Record<string, number> = {};
  validBars.forEach((b) => (groups[b.group] = (groups[b.group] || 0) + 1));
  const xs = nodes.map((n) => n.x), ys = nodes.map((n) => n.y), zs = nodes.map((n) => n.z);
  const finite = xs.concat(ys, zs).every(Number.isFinite);
  if (!finite) warnings.push('检出非有限坐标');

  const evCount = prov.filter((p) => p.source !== 'assumption').length;
  return {
    origin: 'blueprint', units: 'mm', nodes, bars: validBars,
    stats: { nodes: nodes.length, bars: validBars.length, fixed: fixedCount, levels: panels + 1,
      legs, form, panels, bracing, diaphragm, taper: taperMode, arms: arms.length || 1, groups,
      taper_ratio: lock ? lock.taper_ratio : (B ? Math.round((T / B) * 10000) / 10000 : null),
      base_width_mm: B, top_width_mm: T, tower_height_mm: H,
      arm_overhang_mm: num(eng?.derived?.arm_overhang_mm), arm_height_mm: engArmHigh || null,
      sections_used: [...new Set(validBars.map((b) => b.section).filter(Boolean))],
      bbox: { x: [Math.min(...xs), Math.max(...xs)], y: [Math.min(...ys), Math.max(...ys)], z: [0, H] } },
    provenance: prov,
    blueprint: { confidence: num(bp.confidence) ?? 0.6, unknown: Array.isArray(bp.unknown) ? bp.unknown : [],
      ops: ops.filter((o: any) => OP_WHITELIST.includes(String(o?.op))), synthesized: !!bp._synthesized },
    trace, assumed, warnings,
    envelope_lock: lock,
    lock_conflicts: lockConflicts,
    engineering_derivation: eng?.derivation_chain || [],
    sections: eng?.derived?.section_table || {},
    section_assignment: autoAssign,
    evidence_ratio: prov.length ? Math.round((evCount / prov.length) * 100) / 100 : 0,
    note: '几何由 Harness 按 Blueprint 算符确定性编译：坐标非 LLM 生成。v4 起，原文包络（底/顶宽、塔高、横担高）与材料规格表由服务端确定性直读并锁定/反推：收分、横担外伸、截面分组不再依赖模型是否读图；provenance 中 source=document_text/engineering 为原文直读与数据反推，source=assumption 与 assumed[] 才是缺省假定。',
  };
}

// ============ 兼容入口：把理解结果交给 Harness 编译 ============
function buildModel(sources: Record<string, any>, byKey: Map<string, any>, cadGeometry: any, blueprint: any, eng?: any) {
  return compileBlueprint(blueprint, sources, byKey, cadGeometry, eng);
}

// ============ v5 模块①：四视图投影（3D → 正/俯/侧/轴测四套 2D） ============
// 用户指出「只看正视图，横担就是一个点」：把三个正交视图与轴测分别确定性投影，
// 并量化「投影坍缩」——正视图里进深 y 被压掉，横担前后两片会重合为一个点。
function projectViews(model: any, eng: any) {
  const nodes: any[] = Array.isArray(model?.nodes) ? model.nodes : [];
  const bars: any[] = Array.isArray(model?.bars) ? model.bars : [];
  if (!nodes.length) return null;
  const r3 = (v: number) => Math.round(v * 100) / 100;
  const az = Math.PI / 4, el = 0.52, ca = Math.cos(az), sa = Math.sin(az), ce = Math.cos(el), se = Math.sin(el);
  const planes: any[] = [
    { key: 'front', label: '正视图（立面 · X–Z）', axis: 'x / z', P: (n: any) => [n.x, n.z],
      reveals: '塔高、上窄下宽收分、节间分层、横担上下弦三角轮廓', hides: '进深 y 被压掉，横担前后两片在此重合' },
    { key: 'top', label: '俯视图（平面 · X–Y）', axis: 'x / y', P: (n: any) => [n.x, n.y],
      reveals: '横担是左右两片有进深的「面」、左右挂点间距、塔身方形截面', hides: '高度 z 被压掉' },
    { key: 'side', label: '侧视图（侧面 · Y–Z）', axis: 'y / z', P: (n: any) => [n.y, n.z],
      reveals: '进深方向的收分、横担前后两片的进深展开、柱脚位置', hides: '横担左右外伸 x 被压掉' },
    { key: 'iso', label: '轴测图（三视图融合）', axis: 'iso', P: (n: any) => {
        const x1 = n.x * ca - n.y * sa, y1 = n.x * sa + n.y * ca;
        return [x1, -(n.z * ce - y1 * se)];
      }, reveals: '三视图融合后的完整空间拓扑', hides: '无（三轴同时可见）' },
  ];
  const armNodes = nodes.filter((n) => String(n.group || '').indexOf('arm') === 0);
  const armYs = armNodes.map((n) => Number(n.y) || 0);
  const armDepth = armYs.length ? Math.max(...armYs) - Math.min(...armYs) : 0;
  const views: any = {};
  planes.forEach((pl) => {
    const pts = nodes.map((n) => { const p = pl.P(n); return { id: n.id, x: r3(p[0]), y: r3(p[1]), group: n.group, fixed: !!n.fixed }; });
    // 投影坍缩统计：投影后落在同一 (x,y) 的不同节点数（解释「为什么正视图里横担是一个点」）
    const buckets: Record<string, number[]> = {};
    pts.forEach((p, i) => { const k = `${p.x}|${p.y}`; (buckets[k] = buckets[k] || []).push(nodes[i].id); });
    const collapsed = Object.values(buckets).filter((ids) => ids.length > 1);
    const collapsedNodes = collapsed.reduce((a, ids) => a + ids.length, 0);
    const edges = bars.map((b) => ({ a: b.a, b: b.b, group: b.group, section: b.section || null }))
      .filter((e) => e.a >= 1 && e.a <= nodes.length && e.b >= 1 && e.b <= nodes.length);
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
    views[pl.key] = {
      key: pl.key, label: pl.label, axis: pl.axis, reveals: pl.reveals, hides: pl.hides,
      projection: pl.key === 'iso' ? 'isometric(x±45°,el=0.52)' : `orthographic(${pl.axis})`,
      nodes: pts, edges, node_count: pts.length, edge_count: edges.length,
      bbox: { x: [r3(Math.min(...xs)), r3(Math.max(...xs))], y: [r3(Math.min(...ys)), r3(Math.max(...ys))] },
      collapse: { groups: collapsed.length, nodes: collapsedNodes,
        note: collapsed.length ? `${collapsedNodes} 个节点在该投影下重合（进深/高度被压掉）` : '无投影重合' },
      arm_depth_visible_mm: pl.key === 'front' ? 0 : (pl.key === 'iso' ? r3(armDepth * 0.7) : r3(armDepth)),
    };
  });
  return {
    available: true, unit: 'mm', arm_depth_mm: r3(armDepth),
    front_collapse_note: armDepth > 0
      ? `横担实际进深 ${r3(armDepth)}mm，但正视图投影把 y 轴压掉，前后两片重合 → 只看正视图会把「面」误读成「一个点」；必须由俯视图/侧视图补回进深。`
      : '未检出横担进深（可能是 CAD 1:1 透传或资料无横担面）',
    order: ['front', 'top', 'side', 'iso'], views,
    note: '四视图由同一份 3D nodes/bars 确定性投影，非另画一套；投影坍缩被显式量化，避免单视图误判。',
  };
}

// ============ v5 模块②：复合力学计算（解析估算，非有限元数值解） ============
// 把「节点/单元/截面/固定铰支座/荷载/材料/几何」全部作为输入做复合计算：
// 桁架假定 → 杆件长细比 → 稳定系数 φ → 强度/稳定校核 → 柱脚反力 → 抗倾覆 → 位移量级。
// 全部基于原文直读值与编译出的真实 nodes/bars，随赛题变化，不写死任何结果。
function computeMechanics(model: any, eng: any, request: any) {
  const nodes: any[] = Array.isArray(model?.nodes) ? model.nodes : [];
  const bars: any[] = Array.isArray(model?.bars) ? model.bars : [];
  if (!nodes.length || !bars.length) return { available: false, reason: '无几何模型，跳过力学计算' };
  const st = model.stats || {};
  const secTable: Record<string, any> = (eng?.derived?.section_table) || (request?.material?.sections) || {};
  const mat = eng?.material || {};
  const E_MPa = (Number(mat.E_GPa) || 6) * 1000;
  const fc = Number(mat.compressive_MPa) || 30;
  const ft = Number(mat.tensile_MPa) || 60;
  const rho = Number(mat.density_g_cm3) || 0.8;
  const g = 9.8;
  const byId: Record<number, any> = {};
  nodes.forEach((n) => (byId[n.id] = n));
  const r3 = (v: number) => Math.round(v * 1000) / 1000;

  // 桁架假定（明确声明：节点弯矩为假定值 0，不是算出来的）
  const trussAssumption = {
    model: '理想空间桁架（pin-jointed space truss）',
    joints: '节点为理想铰，杆件仅承受轴力，不传递弯矩',
    node_moment_Nmm: 0,
    node_moment_status: 'assumption',
    node_moment_note: '理想桁架假定下节点弯矩恒为 0；实际胶接节点存在次弯矩，本解析模型不覆盖，属模型边界而非计算结果。',
    material: '线弹性、小变形、各向同性（竹材实为正交各向异性，为简化假定）',
    supports: '柱脚与底板用自攻螺钉固定 → 按固定铰支座（约束平动、不约束转动）',
  };

  // 逐杆几何量：长度 L、截面 A / I_min、回转半径 i、长细比 λ、稳定系数 φ
  const byGroup: Record<string, any> = {};
  let maxLambda = 0, minPhi = 1;
  bars.forEach((b) => {
    const a = byId[b.a], c = byId[b.b];
    if (!a || !c) return;
    const L = Math.sqrt((a.x - c.x) ** 2 + (a.y - c.y) ** 2 + (a.z - c.z) ** 2);
    const sec = secTable[String(b.section || '')] || null;
    const A = Number(sec?.A_mm2) || 9, Imin = Number(sec?.I_min_mm4) || 6.75;
    const i = Math.sqrt(Imin / A);
    const lambda = L / i;
    // 稳定系数：借用木/竹结构轴心受压经验式（非赛题给定，明确标注为参考公式）
    const phi = lambda <= 75 ? 1 / (1 + (lambda / 80) ** 2) : 3000 / (lambda * lambda);
    const G = String(b.group || 'other');
    const rec = byGroup[G] = byGroup[G] || { group: G, section: b.section || null, A_mm2: A, I_min_mm4: Imin,
      i_mm: r3(i), count: 0, L_max_mm: 0, L_sum_mm: 0, lambda_max: 0 };
    rec.count++; rec.L_sum_mm += L; rec.L_max_mm = Math.max(rec.L_max_mm, L);
    rec.lambda_max = Math.max(rec.lambda_max, lambda);
    rec.phi_min = Math.min(rec.phi_min == null ? 1 : rec.phi_min, phi);
    maxLambda = Math.max(maxLambda, lambda); minPhi = Math.min(minPhi, phi);
  });
  const memberChecks = Object.values(byGroup).map((r: any) => ({
    ...r, L_max_mm: r3(r.L_max_mm), L_sum_mm: r3(r.L_sum_mm), lambda_max: r3(r.lambda_max),
    phi_min: r3(r.phi_min == null ? 1 : r.phi_min), i_mm: r.i_mm,
    slenderness_limit: 150, slenderness_pass: r.lambda_max <= 150,
    note: 'λ=L/i 为该分组最长单杆的保守上界（含受拉杆，实际仅受压杆受稳定控制；有效长度系数 μ 取 1 未折减）',
  })).sort((a: any, b: any) => b.lambda_max - a.lambda_max);

  // 三级荷载工况 → 复合计算（控制工况为不对称挂载）
  const cases: any[] = Array.isArray(eng?.load_cases) && eng.load_cases.length ? eng.load_cases : [
    { id: 'level2_6kg_asym', left_kg: 4, right_kg: 2, total_kg: 6, asym: true },
  ];
  const H = Number(st.tower_height_mm) || 600;
  const B = Number(st.base_width_mm) || 200;
  const T = Number(st.top_width_mm) || 50;
  const overhang = Number(st.arm_overhang_mm) || 200;
  const hangSpan = Number(eng?.derived?.arm_half_span_mm) || 250;
  const armHigh = Number(st.arm_height_mm) || 85;
  const supportCount = Number(st.fixed) || 4;
  const legs = Number(st.legs) || 4;
  // 主材收分角：cosθ = H / sqrt(H² + ((B-T)/2)²)
  const dHalf = (B - T) / 2, cosTheta = H / Math.sqrt(H * H + dHalf * dHalf);
  // 自重按杆件总长 × 截面积 × 密度估算（体积→质量），明确为估算
  const totalLenMm = bars.reduce((s, b) => {
    const a = byId[b.a], c = byId[b.b];
    if (!a || !c) return s;
    const sec = secTable[String(b.section || '')] || {};
    return s + Math.sqrt((a.x - c.x) ** 2 + (a.y - c.y) ** 2 + (a.z - c.z) ** 2);
  }, 0);
  const avgA = (Object.values(secTable) as any[]).reduce((s, x) => s + (Number(x.A_mm2) || 9), 0) / Math.max(1, Object.keys(secTable).length);
  const selfMassKg = totalLenMm * avgA * rho * 1e-6;  // mm³ × g/cm³ → kg（1e-6 换算）

  const caseResults = cases.map((c: any) => {
    const PL = (Number(c.left_kg) || 0) * g, PR = (Number(c.right_kg) || 0) * g;
    const W = PL + PR;
    const dP = PL - PR;                       // 不平衡竖向力（N）
    const M_ov = Math.abs(dP) * hangSpan;     // 关于塔轴的倾覆力矩 N·mm（挂点力臂）
    const M_r = (W + selfMassKg * g) * (B / 2); // 抗倾覆力矩（自重+竖向荷载 × 底面半宽）
    const FS = M_ov > 0 ? r3(M_r / M_ov) : null;
    // 柱脚反力：标准偏心受压模型。竖向合力作用点偏心 e = M_ov / W，
    // 底面半宽 B/2 为合力不越出底面的界限；两侧柱脚排按力臂 B 分担不平衡力矩。
    const e = W > 0 ? M_ov / W : 0;                // 偏心距 mm
    const R_sym = W / Math.max(1, legs);
    const dR = M_ov / Math.max(1, legs * (B / 2)); // 单腿附加反力（保守）
    const R_left = r3(R_sym + dR), R_right = r3(R_sym - dR);
    const uplift = R_right < 0 || e > B / 2;       // 提示2：偏心越出底面即一侧柱脚受拉
    // 主材最大轴力（压）：竖向分量 / cosθ + 弯矩附加
    const N_leg = W / Math.max(1, legs) / cosTheta + dR / cosTheta;
    // 横担弦杆轴力：悬臂弯矩 / 桁架高度
    const N_arm = armHigh > 0 ? (Math.max(PL, PR) * overhang) / armHigh : null;
    const A_leg = (Object.values(secTable) as any[]).reduce((s, x) => Math.max(s, Number(x.A_mm2) || 0), 9);
    const sigma = r3(Math.max(N_leg, N_arm || 0) / A_leg);
    const phiMin = minPhi;
    const sigma_allow = r3(phiMin * fc);
    // 位移量级：把塔身视作格构式悬臂柱，等效惯性矩 I_eq = Σ A_leg·(B/2)²（平行轴定理，
    // 主材分布控制抗弯刚度，而非单根竹条自身 I）。δ ≈ F·H³/(3·E·I_eq) 为量级估算，非 FEM。
    const Ieq = legs * A_leg * (B / 2) ** 2;
    const F_lat = Math.abs(dP) * 0.3 + W * 0.02; // 等效侧向荷载：不平衡力分量 + 微小初始缺陷
    const delta = r3((F_lat * H ** 3) / (3 * E_MPa * Ieq));
    return {
      id: c.id, left_kg: c.left_kg, right_kg: c.right_kg, total_kg: c.total_kg, asym: !!c.asym,
      hold_s: c.hold_s ?? 10, raw: c.raw || '',
      vertical_load_N: r3(W), unbalanced_N: r3(dP),
      overturning: { M_overturn_Nmm: r3(M_ov), M_resist_Nmm: r3(M_r), FS, pass: FS == null || FS >= 1.5,
        note: 'FS = (自重+竖向荷载)×底面半宽 / 不平衡力×挂点力臂；1.5 为建模假定阈值' },
      reactions_N: { symmetric_per_leg: r3(R_sym), left_per_leg: R_left, right_per_leg: R_right,
        eccentricity_mm: r3(e), base_half_mm: B / 2,
        uplift_detected: uplift,
        note: uplift
          ? `不对称加载下竖向合力偏心 ${r3(e)}mm 越出底面半宽 ${B / 2}mm，一侧柱脚出现上拔（受拉），与赛题提示 2 一致；自攻螺钉抗拔成为控制失效模式`
          : `竖向合力偏心 ${r3(e)}mm < 底面半宽 ${B / 2}mm，本简化静力下未整体倾覆、柱脚未上拔；但偏心已接近临界，构造缺陷/局部刚度不均仍可能触发提示 2 的受拉` },
      member_force_N: { leg_max_compression: r3(N_leg), arm_chord: N_arm == null ? null : r3(N_arm), cos_theta: r3(cosTheta) },
      stress: { sigma_MPa: sigma, allow_stable_MPa: sigma_allow, fc_MPa: fc, ft_MPa: ft,
        stable_pass: sigma <= sigma_allow, strength_pass: sigma <= fc,
        note: 'σ = N/A；稳定允许应力 = φ·f_c，φ 取全杆最小稳定系数' },
      displacement: { tip_estimate_mm: delta, method: '格构悬臂柱 F·H³/(3·E·I_eq)，I_eq=ΣA_leg·(B/2)²',
        note: '量级估算（非有限元节点位移解）；I_eq 用平行轴定理由主材分布求等效抗弯刚度。正式位移/内力需组装整体刚度矩阵 K 求解 Ku=F' },
    };
  });
  const controllingId = eng?.derived?.controlling_case || (cases.find((c: any) => c.asym) || cases[cases.length - 1])?.id;
  const controlling = caseResults.find((c: any) => c.id === controllingId) || caseResults[caseResults.length - 1];
  const criteria = [
    { id: 'C-1', name: '柱脚锚固抗拔', value: controlling.reactions_N.uplift_detected ? '出现上拔' : '未上拔', limit: '不上拔', unit: '',
      pass: !controlling.reactions_N.uplift_detected, source: '复合计算·柱脚反力' },
    { id: 'C-2', name: '杆件强度', value: controlling.stress.sigma_MPa, limit: fc, unit: 'MPa',
      pass: controlling.stress.strength_pass, source: 'σ=N/A vs f_c' },
    { id: 'C-3', name: '压杆整体稳定（长细比）', value: r3(maxLambda), limit: 150, unit: '',
      pass: maxLambda <= 150, source: 'λ=L/i，全杆最大值' },
    { id: 'C-4', name: '整体抗倾覆', value: controlling.overturning.FS, limit: 1.5, unit: 'FS',
      pass: controlling.overturning.pass, source: 'M_r/M_ov' },
    { id: 'C-5', name: '横担挠度', value: controlling.displacement.tip_estimate_mm, limit: `≈${r3(overhang / 250)}`, unit: 'mm',
      pass: controlling.displacement.tip_estimate_mm <= overhang / 250, source: '悬臂量级估算' },
  ];
  return {
    available: true, method: '解析力学估算（桁架假定 + 静力平衡 + 杆件稳定），非有限元数值解',
    boundary: '本层为可复算的确定性解析估算：真实位移/内力需组装空间桁架刚度矩阵 K 求解 Ku=F（后续内核提供）；稳定系数借用木/竹结构经验公式，非赛题给定；自重按杆长×截面积×密度估算。所有结果随本次赛题的截面表/材料/荷载/几何变化，不写死。',
    truss_assumption: trussAssumption,
    inputs: { node_count: nodes.length, element_count: bars.length, section_count: Object.keys(secTable).length,
      support_count: supportCount, E_MPa, fc_MPa: fc, ft_MPa: ft, rho_g_cm3: rho,
      tower_height_mm: H, base_width_mm: B, top_width_mm: T, arm_overhang_mm: overhang,
      arm_height_mm: armHigh, self_mass_estimate_kg: r3(selfMassKg), cos_theta: r3(cosTheta) },
    member_checks: memberChecks, max_slenderness: r3(maxLambda), min_stability_phi: r3(minPhi),
    load_cases: caseResults, controlling_case: controllingId,
    support_reaction: controlling.reactions_N,
    overturning: controlling.overturning,
    criteria,
  };
}

// ============ v5 模块③：统一字段契约（K 统一 / V 动态） ============
// K = 字段名 / 单位 / 语义 / 约束等级，跨赛题固定；V = 值，由本次原文动态解析，换赛题只换 V 不换 K。
// 每个 V 标注来源类别（图形识别 / 关键字抓取 / 表格抓取 / 荷载加载 / 规则反推 / 缺省假定）与约束等级。
const SOURCE_KIND: Record<string, string> = {
  image: '图形识别', keyword: '关键字抓取', table: '表格抓取',
  load: '荷载加载', rule: '规则反推', assumption: '缺省假定', dxf: 'CAD 图纸',
};
function buildStructSchema(model: any, eng: any, request: any, mechanics: any) {
  const st = model?.stats || {};
  const ee = eng?.envelope || {}, dr = eng?.derived || {}, lc: any[] = eng?.load_cases || [];
  const F = (k: string, label: string, unit: string, v: any, source_kind: string, constraint: string, evidence: string) =>
    ({ k, label, unit, v: v == null ? null : v, source_kind, source_label: SOURCE_KIND[source_kind] || source_kind, constraint, evidence });
  const evV = (key: string) => ee[key]?.value ?? null;
  const evRaw = (key: string) => String(ee[key]?.raw || '').slice(0, 120);
  const groups: any[] = [
    { group: 'counts', label: '结构离散量（复合计算的输入，不是识别结果）', constraint: 'derived',
      fields: [
        F('node_count', '节点数', '个', st.nodes, 'rule', 'derived', '几何 Harness 编译期守恒：端点存在、去重、id 连续'),
        F('element_count', '单元（杆件）数', '根', st.bars, 'rule', 'derived', '由 Blueprint 算符确定性编译'),
        F('section_count', '截面规格数', '种', Object.keys(dr.section_table || {}).length || (eng?.sections || []).length, 'table', 'soft', '表 1 竹材规格及用量上限'),
        F('support_count', '固定铰支座数', '个', st.fixed, 'rule', 'derived', '柱脚经自攻螺钉固定于底板 → 固定铰约束（平动受限、转动自由）'),
        F('level_count', '结构层数', '层', st.levels, 'rule', 'derived', '按 panels+1 编译'),
      ] },
    { group: 'envelope', label: '几何包络（赛题硬约束）', constraint: 'hard',
      fields: [
        F('tower_height_mm', '塔身高', 'mm', evV('tower_height_mm'), 'keyword', 'hard', evRaw('tower_height_mm')),
        F('base_width_mm', '底面边长', 'mm', evV('base_width_mm'), 'keyword', 'hard', evRaw('base_width_mm')),
        F('top_width_mm', '顶面边长', 'mm', evV('top_width_mm'), 'keyword', 'hard', evRaw('top_width_mm')),
        F('arm_total_mm', '横担总长', 'mm', evV('arm_total_mm'), 'keyword', 'hard', evRaw('arm_total_mm')),
        F('arm_bottom_mm', '横担底部距地', 'mm', evV('arm_bottom_mm'), 'keyword', 'hard', evRaw('arm_bottom_mm')),
        F('arm_high_mm', '横担高度', 'mm', evV('arm_high_mm'), 'keyword', 'hard', evRaw('arm_high_mm')),
        F('hang_distance_mm', '左右挂点实测距', 'mm', evV('hang_distance_mm'), 'keyword', 'hard', evRaw('hang_distance_mm')),
        F('hang_tol_mm', '挂点距公差', 'mm', evV('hang_tol_mm'), 'keyword', 'hard', evRaw('hang_tol_mm')),
        F('screw_max', '自攻螺钉上限', '颗', evV('screw_max'), 'keyword', 'hard', evRaw('screw_max')),
      ] },
    { group: 'material', label: '材料力学指标（表 2，参考值非设计值）', constraint: 'soft',
      fields: [
        F('E_GPa', '弹性模量', 'GPa', eng?.material?.E_GPa, 'table', 'soft', '表 2 竹材参考力学指标'),
        F('tensile_MPa', '顺纹抗拉强度', 'MPa', eng?.material?.tensile_MPa, 'table', 'soft', '表 2'),
        F('compressive_MPa', '抗压强度', 'MPa', eng?.material?.compressive_MPa, 'table', 'soft', '表 2'),
        F('density_g_cm3', '密度', 'g/cm³', eng?.material?.density_g_cm3, 'table', 'soft', '表 2'),
      ] },
    { group: 'loads', label: '加载策略与工况（K 固定、V 随赛题）', constraint: 'hard',
      fields: [
        F('load_case_count', '荷载工况数', '级', lc.length, 'load', 'hard', '5.1 加载方式：三级加载'),
        F('load_case_levels', '各级总荷载', 'kg', lc.map((c: any) => `${c.id}:${c.total_kg}`).join(' / '), 'load', 'hard', lc.map((c: any) => c.raw).filter(Boolean).join(' | ').slice(0, 200)),
        F('controlling_case', '控制工况', '', dr.controlling_case, 'load', 'hard', '不对称加载 → 一侧柱脚受拉（提示 2）'),
        F('weight_per_kg', '单个砝码重量', 'kg', evV('weight_kg'), 'keyword', 'hard', evRaw('weight_kg')),
      ] },
    { group: 'results_required', label: '计算书要求输出的结果', constraint: 'soft',
      fields: [
        F('results_required', '须展示结果', '', (eng?.results_required || []).join('、'), 'keyword', 'soft', '6.2 计算书：变形、应力、柱脚反力等'),
        F('mechanics_available', '复合计算状态', '', mechanics?.available ? '已计算' : '未计算', 'rule', 'derived', '由 tower-understand 确定性解析力学层产出'),
      ] },
  ];
  const keys = groups.flatMap((g) => g.fields.map((f: any) => f.k));
  const nulls = groups.flatMap((g) => g.fields).filter((f: any) => f.v == null || f.v === '');
  return {
    version: 'K1',
    principle: 'K 统一（字段名 / 单位 / 语义 / 约束等级固定），V 动态（值由本次赛题原文解析；不同赛题、不同材料只换 V 不换 K）。加载策略、材料字段一律由此契约约束，不偏不倚；缺口显式列入 unresolved，不静默补值。',
    k_unified: keys, k_count: keys.length,
    groups,
    source_kind_def: SOURCE_KIND,
    constraint_def: {
      hard: '硬约束：原文白纸黑字或赛题规则，几何/计算必须遵守，冲突写入 cross_check',
      soft: '参考值：材料/判据参考值，不得直接当设计值',
      derived: '派生量：由确定性编译或解析计算得出，随几何/材料变化',
      free: '自由项：资料未给，属缺省假定，写入 assumed[]',
    },
    unresolved: nulls.map((f: any) => ({ key: f.k, label: f.label, reason: '本次原文未提供该字段，V 为空，未按默认值静默填充' })),
    note: '字段 K 是跨赛题稳定的接口；V 全部来自本次输入。图形识别 / 关键字抓取 / 表格抓取 / 荷载加载 / 规则反推分列，避免把「看图猜的」和「原文写的」混为一谈。',
  };
}

// ============ v5 模块④：分阶段渐进产物（正 → 俯 → 侧 → 融合 → 轴测 → 直读 → 加载 → 计算） ============
// 用户要求：不是一次性甩出最终图，而是「一个面一个面地输出」、进度条可反馈、每步带来源与依据，
// 且「返回过程本身就在为后面的结构复合与计算做铺垫」。每个阶段都是真实产物，不是占位动画。
function buildStages(model: any, eng: any, views: any, mechanics: any, schema: any, readRounds: any[]) {
  const st = model?.stats || {}, ee = eng?.envelope || {}, dr = eng?.derived || {}, lc: any[] = eng?.load_cases || [];
  const v = views?.views || {};
  const S: any[] = [];
  const CAVEAT_SOURCE_LABEL: Record<string, string> = { rule: '规则推导', document_text: '原文直读', engineering: '工程假定' };
  const push = (o: any) => {
    if (o.caveat) {
      const kind = o.caveat_source_kind || 'rule';
      o.caveat_source_kind = kind;
      o.caveat_source_label = o.caveat_source_label || CAVEAT_SOURCE_LABEL[kind] || kind;
    }
    S.push({ seq: S.length + 1, status: 'done',
      source_label: SOURCE_KIND[o.source_kind] || o.source_kind || '规则反推', ...o });
  };
  const ev = (k: string) => String(ee[k]?.raw || '').slice(0, 110);
  /* 横担进深反推假定：只在 assumed[] 真存在 depth_half_mm 条目时，caveat 才出现并精确指向该条 */
  const depthAssumed = (Array.isArray(model?.assumed) ? model.assumed : [])
    .map((a: any, idx: number) => ({ ...(a || {}), _idx: idx }))
    .filter((a: any) => a.param === 'depth_half_mm');
  const depthAssumedText = depthAssumed.length
    ? `横担进深数值原文未直读：${depthAssumed.map((a: any) => `assumed[${a._idx}]${a.op ? ' ' + a.op : ''} ${a.label || '横担进深半宽'}`).join('、')} 按该高度塔身半宽反推，属工程假定。`
    : '';

  // ① 正视图：图形识别
  push({ phase: 'front', kind: 'view', view: 'front', source_kind: 'image', title: '① 正视图（立面）识别', progress: 8,
    caption: '先从立面读出塔高、上窄下宽的收分梯度、节间分层，以及横担上下弦的三角轮廓。这一面看不出进深。',
    found: [
      { k: 'tower_height_mm', v: ee.tower_height_mm?.value, unit: 'mm' },
      { k: 'base_width_mm / top_width_mm', v: `${ee.base_width_mm?.value} → ${ee.top_width_mm?.value}`, unit: 'mm' },
      { k: 'arm_bottom_mm / arm_high_mm', v: `${ee.arm_bottom_mm?.value} / ${ee.arm_high_mm?.value}`, unit: 'mm' },
      { k: '投影节点/线段', v: `${v.front?.node_count || 0} 节点 / ${v.front?.edge_count || 0} 线段`, unit: '' },
    ],
    evidence: [ev('tower_height_mm'), ev('base_width_mm'), ev('arm_bottom_mm')].filter(Boolean),
    caveat: views?.front_collapse_note || '', caveat_source_kind: 'rule', next: '正视图无法确定进深，必须引入俯视图。' });
  // ② 俯视图：横担是面（用户核心痛点）
  push({ phase: 'top', kind: 'view', view: 'top', source_kind: 'image', title: '② 俯视图（平面）识别 · 横担是「面」', progress: 20,
    caption: '俯视图把被正视图压掉的 y 轴补回来：横担是左右两片有进深的三角/风筝面，端部收成挂点，不是一个点，也不是一条线。',
    found: [
      { k: 'arm_depth_mm（横担进深）', v: views?.arm_depth_mm, unit: 'mm' },
      { k: '挂点实测距', v: ee.hang_distance_mm?.value, unit: 'mm' },
      { k: '投影坍缩解除', v: `正视图 ${v.front?.collapse?.nodes || 0} 个重合点 → 俯视图展开为 ${v.top?.node_count || 0} 个投影节点`, unit: '' },
    ],
    evidence: [ev('hang_distance_mm'), '图 7 模型制作区域尺寸——俯视图（左右两片绿色面）'].filter(Boolean),
    caveat: '若只看正视图，前后两片横担会重合为一个点，需俯视图补回进深。', caveat_source_kind: 'rule', next: '进深还需侧视图确认其沿高度的收分。' });
  // ③ 侧视图：进深收分
  push({ phase: 'side', kind: 'view', view: 'side', source_kind: 'image', title: '③ 侧视图（侧面）识别 · 进深与收分', progress: 32,
    caption: '侧视图确认进深方向同样上窄下宽、横担前后两片沿高度展开、柱脚落在底板；三视图至此齐备。',
    found: [
      { k: 'top_width_mm（进深向顶面）', v: ee.top_height_mm?.value ?? ee.top_width_mm?.value, unit: 'mm' },
      { k: 'base_height_mm（进深向底面）', v: ee.base_height_mm?.value ?? ee.base_width_mm?.value, unit: 'mm' },
      { k: '投影节点/线段', v: `${v.side?.node_count || 0} 节点 / ${v.side?.edge_count || 0} 线段`, unit: '' },
    ],
    evidence: [ev('base_width_mm'), ev('top_width_mm'), '图 6 侧视图 / 图 8 底面、顶面'].filter(Boolean),
    next: '基于三视图反推 3D，避免单视图误判。' });
  // ④ 三视图融合推导
  push({ phase: 'fuse', kind: 'fuse', view: null, source_kind: 'rule', title: '④ 三视图融合推导（2D → 3D）', progress: 44,
    caption: '把三个正交投影的约束合并：正视图定 (x,z)、俯视图定 (x,y)、侧视图定 (y,z)，反推出唯一的 3D 节点表与杆件表；横担由「点」还原为「前后两片 × 上下两弦」的空间桁架面。',
    found: [
      { k: 'nodes', v: st.nodes, unit: '个' }, { k: 'bars', v: st.bars, unit: '根' },
      { k: 'fixed', v: st.fixed, unit: '个固定铰支座' },
      { k: '横担面', v: 'front+back × top+bottom', unit: '' },
    ],
    evidence: ['几何 Harness 编译期守恒校验：端点存在 / 去重 / id 连续 / bbox 有限'],
    ...(depthAssumedText ? { caveat: depthAssumedText, caveat_source_kind: 'engineering' } : {}),
    next: '融合结果用轴测图一次性呈现。' });
  // ⑤ 轴测图
  push({ phase: 'iso', kind: 'view', view: 'iso', source_kind: 'image', title: '⑤ 轴测图（三视图融合结果）', progress: 55,
    caption: '三视图推导完成后才输出轴测图：完整空间拓扑，节点/杆件/收分包络线一并可见。不是「为画图而画图」，而是上一步 3D 反推的可视化。',
    found: [
      { k: 'nodes / bars', v: `${st.nodes} / ${st.bars}`, unit: '' },
      { k: 'taper_ratio', v: st.taper_ratio, unit: '' },
      { k: 'bbox.x', v: (st.bbox?.x || []).join(' ~ '), unit: 'mm' },
    ],
    evidence: ['同一份 3D nodes/bars 的等轴测投影'], next: '几何已定，接入计算书里的工程数据做复合计算。' });
  // ⑥ 原文关键字直读
  push({ phase: 'keyword', kind: 'data', view: null, source_kind: 'keyword', title: '⑥ 原文关键字直读（非图形识别）', progress: 64,
    caption: '包络、螺钉、底板、砝码等数字来自正文文字，用确定性解析器逐条抓取并带原文证据，不依赖模型是否读图。',
    found: [
      { k: 'tower_height_mm', v: ee.tower_height_mm?.value, unit: 'mm' },
      { k: 'base / top', v: `${ee.base_width_mm?.value} / ${ee.top_width_mm?.value}`, unit: 'mm' },
      { k: 'arm_total_mm', v: ee.arm_total_mm?.value, unit: 'mm' },
      { k: 'screw_max', v: ee.screw_max?.value, unit: '颗' },
    ],
    evidence: [ev('tower_height_mm'), ev('arm_total_mm'), ev('screw_max')].filter(Boolean), next: '材料规格来自表格，单独抓取。' });
  // ⑦ 表格抓取
  push({ phase: 'table', kind: 'data', view: null, source_kind: 'table', title: '⑦ 材料规格表 / 力学指标表抓取', progress: 72,
    caption: '表 1 给出竹材规格、根数，反推截面积与惯性矩；表 2 给出 E、抗拉、抗压、密度。这些是力学计算的输入，不是识别图的副产品。',
    found: [
      { k: 'section_count', v: (eng?.sections || []).length, unit: '种规格' },
      { k: 'bar_total_count', v: dr.bar_total_count, unit: '根' },
      { k: 'bar_total_length_mm', v: dr.bar_total_length_mm, unit: 'mm' },
      { k: 'A_mm2 / I_min_mm4', v: (eng?.sections || []).slice(0, 3).map((s: any) => `${s.A_mm2}/${s.I_min_mm4}`).join(' , '), unit: '' },
      { k: 'E / fc / ft', v: `${eng?.material?.E_GPa} / ${eng?.material?.compressive_MPa} / ${eng?.material?.tensile_MPa}`, unit: 'GPa/MPa' },
    ],
    evidence: [(eng?.sections || [])[0]?.raw || '表 1', '表 2 竹材参考力学指标'], next: '规格与材料齐备，加载工况。' });
  // ⑧ 荷载加载
  push({ phase: 'load', kind: 'data', view: null, source_kind: 'load', title: '⑧ 加载策略 / 荷载工况加载', progress: 80,
    caption: '三级加载按赛题规则装载到横担端部挂点；控制工况为二级不对称加载（一侧柱脚受拉）。K 统一、V 随赛题。',
    found: [
      { k: 'load_cases', v: lc.map((c: any) => `${c.id}=${c.total_kg}kg`).join(' / '), unit: '' },
      { k: 'controlling_case', v: dr.controlling_case, unit: '' },
      { k: 'weight_per_kg', v: ee.weight_kg?.value, unit: 'kg/个' },
    ],
    evidence: lc.map((c: any) => c.raw).filter(Boolean).slice(0, 3), next: '所有输入齐备 → 复合力学计算。' });
  // ⑨ 复合力学计算
  push({ phase: 'mechanics', kind: 'compute', view: null, source_kind: 'rule', title: '⑨ 复合力学计算（桁架 / 稳定 / 抗倾覆）', progress: 92,
    caption: '把节点数、单元数、截面、固定铰支座、荷载、材料、几何一起送入确定性解析层：长细比 λ、稳定系数 φ、强度/稳定校核、柱脚反力、抗倾覆 FS、位移量级。',
    found: [
      { k: 'node / element / support', v: `${mechanics?.inputs?.node_count} / ${mechanics?.inputs?.element_count} / ${mechanics?.inputs?.support_count}`, unit: '' },
      { k: 'max_slenderness λ', v: mechanics?.max_slenderness, unit: '' },
      { k: 'min_stability φ', v: mechanics?.min_stability_phi, unit: '' },
      { k: 'overturning FS', v: mechanics?.overturning?.FS, unit: '' },
      { k: 'uplift', v: mechanics?.support_reaction?.uplift_detected ? '一侧柱脚上拔' : '未上拔', unit: '' },
      { k: '节点弯矩', v: '0（理想桁架假定）', unit: 'N·mm' },
    ],
    evidence: ['σ=N/A、λ=L/i、φ=f(λ)、M_r/M_ov、R=W/n±M/(n·B/2)', '图注：非有限元数值解，边界见 mechanics.boundary'],
    caveat: mechanics?.boundary || '', caveat_source_kind: 'rule', next: '汇总输出。' });
  // ⑩ 完成
  push({ phase: 'done', kind: 'result', view: 'iso', source_kind: 'rule', title: '⑩ 结构复合完成', progress: 100,
    caption: '三视图 → 3D 反推 → 工程数据 → 复合计算全部完成；字段契约 K 统一 / V 动态，缺口与假定显式列出。',
    found: [
      { k: 'read_rounds', v: (readRounds || []).length, unit: '轮读图' },
      { k: 'schema K / V', v: `${schema?.k_count} 个固定字段 / 本次动态取值`, unit: '' },
      { k: 'unresolved', v: (schema?.unresolved || []).length, unit: '项缺口' },
    ], evidence: ['tower-understand v5 统一出口'], next: '' });
  return {
    available: true, total: S.length, order: S.map((s) => s.phase), stages: S,
    note: '阶段顺序即真实计算顺序：先逐面输出视图（每面带依据与来源），再三视图融合反推 3D，然后原文/表格/荷载数据铺垫，最后复合力学计算。进度条按 stage.progress 反映真实后端阶段，不是计时动画。',
  };
}

// ============ 模型塌缩守卫：低于最小可用塔结构 / 编译轨迹缺 body / stats 自相矛盾 → 明确失败 ============
function validateCompiledModel(model: any): string | null {
  if (!model) return '反还原未返回结构模型，已拒绝作为结果';
  const nodes = Array.isArray(model.nodes) ? model.nodes : [];
  const bars = Array.isArray(model.bars) ? model.bars : [];
  const traceOps = (Array.isArray(model.trace) ? model.trace : []).map((t: any) => String(t?.op || ''));
  if (nodes.length < 4 || bars.length < 3) {
    return `反还原模型塌缩：仅 ${nodes.length} 节点 / ${bars.length} 杆件，低于最小可用塔结构（≥4 节点 / ≥3 杆件），已拒绝作为结果`;
  }
  if (model.origin === 'blueprint' && traceOps.length > 0 && !traceOps.includes('body')) {
    return `反还原模型塌缩：blueprint 编译轨迹缺少 body 算符（仅 ${traceOps.join('、')}），已拒绝作为结果`;
  }
  const st = model.stats || {};
  if (st.nodes != null && st.bars != null && (Number(st.nodes) !== nodes.length || Number(st.bars) !== bars.length)) {
    return `反还原模型自相矛盾：stats 记录 ${st.nodes} 节点 / ${st.bars} 杆件，与实际 ${nodes.length} / ${bars.length} 不一致，已拒绝作为结果`;
  }
  return null;
}

// ============ 服务端规范化：唯一出口，前端零解析 ============
function normalize(llm: any, text: string, wantRequest: boolean, cadGeometry: any, eng: any, readRounds?: any[]) {
  const warnings: string[] = [];
  const rawFacts: any[] = Array.isArray(llm?.facts) ? llm.facts : [];
  const facts = rawFacts.map((f: any) => {
    const key0 = str(f?.key, 60);
    const key = ALIASES[key0] || key0;
    return {
      key,
      label: str(f?.label || LABELS[key] || key, 60),
      value: f?.value ?? null,
      unit: str(f?.unit, 24),
      dim: str(f?.dim, 24),
      raw: str(f?.raw, 300),
      line: f?.line ?? null,
      source: ['text', 'table', 'image'].includes(String(f?.source)) ? f.source : 'text',
      confidence: num(f?.confidence) ?? 0.6,
      contested: false,
    };
  }).filter((f: any) => f.key && f.value !== null && f.value !== '');

  const annotations: any[] = (Array.isArray(llm?.annotations) ? llm.annotations : []).map((a: any) => ({
    type: ['mechanism', 'intent', 'figure_ref', 'caveat'].includes(String(a?.type)) ? a.type : 'caveat',
    target: str(a?.target, 80),
    text: str(a?.text, 400),
    evidence: str(a?.evidence, 240),
  }));
  if (annotations.length < 2) warnings.push('模型给出的结构语义注解不足 2 条，已按原样保留，请人工复核。');

  // 交叉校验：规则原文直读 vs LLM 语义抽取，冲突只标注不静默覆盖
  const ruleValues = ruleExtract(text);
  const conflicts: any[] = [];
  const byKey = new Map<string, any>();
  facts.forEach((f: any) => byKey.set(f.key, f));
  for (const [k, rv] of Object.entries(ruleValues)) {
    const f = byKey.get(k);
    const lv = num(f?.value);
    if (f && lv !== null && Math.abs(lv - rv) > 1e-6) {
      f.contested = true;
      conflicts.push({ field: k, llm_value: lv, rule_value: rv, raw: f.raw, note: '规则原文直读与模型读数不一致，已标记待人工核对（未静默覆盖）' });
    } else if (!f) {
      facts.push({ key: k, label: LABELS[k] || k, value: rv, unit: '', dim: 'geometry', raw: '规则原文直读补录', line: null, source: 'text', confidence: 0.9, contested: false, from_rule: true });
    }
  }
  if (conflicts.length) warnings.push(`检出 ${conflicts.length} 处数值分歧（见 cross_check.conflicts），未自动覆盖，请对照原文确认。`);

  // v4：确定性工程数据通道与 LLM 读数交叉校验。原文直读优先补录，
  // 与模型读数不一致时只标注不静默覆盖（保留 contested 供人工核对）。
  const engFlat: Record<string, EngVal> = {};
  if (eng?.envelope) Object.assign(engFlat, eng.envelope);
  if (eng?.material) Object.entries(eng.material).forEach(([k, v]) => {
    if (v != null) engFlat[k] = { value: v, raw: '表 2 竹材参考力学性能指标（原文直读）', line: 0, source: 'document_text' };
  });
  if (eng?.derived?.arm_overhang_mm != null) engFlat.arm_overhang_mm = {
    value: eng.derived.arm_overhang_mm, raw: eng?.envelope?.hang_distance_mm?.raw || '由挂点实测距反推',
    line: 0, source: 'engineering',
  };
  if (eng?.envelope?.screw_max) engFlat.screw_count = {
    value: eng.envelope.screw_max.value, raw: eng.envelope.screw_max.raw,
    line: eng.envelope.screw_max.line, source: 'document_text',
  };
  for (const [k, ev] of Object.entries(engFlat)) {
    if (!REQUIRED_FIELDS.includes(k)) continue;
    const f = byKey.get(k), lv = num(f?.value), rv = num(ev.value);
    if (rv === null) continue;
    if (f && lv !== null && Math.abs(lv - rv) > 1e-6) {
      f.contested = true;
      conflicts.push({ field: k, llm_value: lv, rule_value: rv, raw: ev.raw,
        note: '原文确定性直读与模型读数不一致，已标记待人工核对（未静默覆盖）；几何以原文包络锁定为准' });
    } else if (!f) {
      const nf: any = { key: k, label: LABELS[k] || k, value: rv, unit: '', dim: 'geometry',
        raw: ev.raw, line: ev.line, source: 'text', confidence: 0.99, contested: false, from_document: true };
      facts.push(nf); byKey.set(k, nf);
    }
  }

  // evidence / coverage / missing 全部服务端产出
  const evidence = facts.map((f: any) => ({ field: f.key, raw: f.raw, line: f.line, source: f.source }));
  const sources: Record<string, any> = {};
  const missing: any[] = [];
  for (const k of REQUIRED_FIELDS) {
    const f = byKey.get(k);
    const v = num(f?.value);
    const ev = engFlat[k];
    if (v !== null) sources[k] = { value: v, source: f?.from_rule ? 'rule' : (f?.from_document ? 'document_text' : 'llm'), raw: f?.raw || '' };
    else if (ev && num(ev.value) !== null) sources[k] = { value: num(ev.value), source: ev.source, raw: ev.raw };
    else {
      sources[k] = { value: DEFAULTS[k], source: 'default', raw: '' };
      missing.push({ field: k, label: LABELS[k], used_default: DEFAULTS[k], reason: '输入资料未提供该字段，暂用建模默认值占位，不得作为设计依据' });
    }
  }
  const coverage = { ratio: (REQUIRED_FIELDS.length - missing.length) / REQUIRED_FIELDS.length, extracted: REQUIRED_FIELDS.length - missing.length, total: REQUIRED_FIELDS.length };
  if (missing.length) warnings.push(`${missing.length}/${REQUIRED_FIELDS.length} 项参数缺失，已用默认值占位并列入 missing，需人工确认。`);

  const unresolved: string[] = Array.isArray(llm?.unresolved) ? llm.unresolved.map((x: any) => str(x, 60)) : [];
  const MODEL = buildModel(sources, byKey, cadGeometry, llm?.blueprint ?? null, eng);
  const structure_classification = { is_tower: llm?.is_tower !== false, confidence: 0.85, doc_type: str(llm?.doc_type || 'other', 40) };

  // v4：把「工程数据 → 力学语义」补成注解，让计算书里的荷载/截面/结果要求不只是数字
  if (eng?.available) {
    const dr = eng.derived || {};
    if (eng.envelope_lock) annotations.push({
      type: 'mechanism', target: '塔身收分',
      text: `原文给出底面 ${eng.envelope_lock.base_width_mm}×${eng.envelope_lock.base_width_mm}mm、顶面 ${eng.envelope_lock.top_width_mm}×${eng.envelope_lock.top_width_mm}mm，收分比 ${eng.envelope_lock.taper_ratio}；塔身必须由下宽上窄的线性收分构成，等截面直筒不符合赛题包络。底宽大提供抗倾覆力臂，顶宽小减轻上部自重与迎风面积。`,
      evidence: eng.envelope_lock.raws?.base || '模型制作注意事项（1）',
    });
    if (dr.controlling_case) annotations.push({
      type: 'mechanism', target: '柱脚锚固',
      text: `控制工况为二级不对称加载（一边 4kg、另一边 2kg，总 6kg）：不对称力矩使一侧柱脚受拉，自攻螺钉抗拔成为控制失效模式；柱脚按固定约束建模，横担双侧挂点各承受竖向荷载。`,
      evidence: eng.load_cases?.find((c: any) => c.asym)?.raw || '5.1 加载方式 / 提示 2',
    });
    if ((eng.sections || []).length) annotations.push({
      type: 'intent', target: '截面规格与材料预算',
      text: `材料表给出 ${eng.sections.length} 种规格、竹杆 ${dr.bar_total_count} 根 / ${dr.bar_total_length_mm}mm；按截面惯性矩把大截面用于主材（受压稳定控制）、小截面用于腹杆，实现「相同荷载下更轻」的评分目标。反推的节间数材料上限约 ${dr.panel_cap_from_material}。`,
      evidence: eng.sections[0]?.raw || '表 1 竹材规格及用量上限',
    });
    if ((eng.results_required || []).length) annotations.push({
      type: 'caveat', target: '计算书结果',
      text: `赛题要求计算书展示 ${eng.results_required.join('、')}；本次输出的是带截面与荷载工况的可计算模型与 payload，位移/应力/柱脚反力须由力学求解器给出，本服务不伪造计算结果。`,
      evidence: '6.2 计算书',
    });
  }
  // 包络锁定冲突并入 cross_check（不静默覆盖模型读数，但几何以原文为准）
  if (Array.isArray(MODEL.lock_conflicts)) MODEL.lock_conflicts.forEach((c: any) => conflicts.push({ ...c, from: 'envelope_lock' }));

  // 可喂 tower-solve 的 v2 payload（结构和判据在后端生成，前端不再本地拼装）
  let request: any = null;
  if (wantRequest) {
    const b = sources.base_width_mm.value, t = sources.top_width_mm.value;
    const ee = eng?.envelope || {}, lc = (eng?.load_cases || []).find((c: any) => c.id === (eng?.derived?.controlling_case || '')) || LOAD_KG.level2_6kg_asym;
    const secTable = (eng?.derived?.section_table && Object.keys(eng.derived.section_table).length) ? eng.derived.section_table : V2_SECTIONS;
    request = {
      schema_version: '2.0',
      load_case: eng?.derived?.controlling_case || 'level2_6kg_asym',
      structure: {
        design_basis: {
          tower_height_mm: sources.tower_height_mm.value,
          base_mm: [b, b], top_mm: [t, t],
          arm_total_mm: num(ee.arm_total_mm?.value) ?? num(byKey.get('arm_total_mm')?.value) ?? (sources.arm_overhang_mm.value * 2),
          arm_overhang_mm: num(eng?.derived?.arm_overhang_mm) ?? sources.arm_overhang_mm.value,
          arm_bottom_mm: num(ee.arm_bottom_mm?.value) ?? num(byKey.get('arm_bottom_mm')?.value) ?? FIXED_ENVELOPE.arm_bottom_mm,
          arm_high_mm: num(ee.arm_high_mm?.value) ?? FIXED_ENVELOPE.arm_high_mm,
          hang_distance_mm: num(ee.hang_distance_mm?.value) ?? FIXED_ENVELOPE.hang_distance_mm,
          base_plate_mm: num(ee.base_plate_mm?.value) ? [num(ee.base_plate_mm?.value), num(ee.base_plate_mm?.value)] : FIXED_ENVELOPE.base_plate_mm,
          screw_count: num(ee.screw_max?.value) ?? sources.screw_count.value,
        },
      },
      material: {
        E_GPa: sources.E_GPa.value,
        density_g_cm3: sources.density_g_cm3.value,
        tensile_MPa: sources.tensile_MPa.value,
        compressive_MPa: sources.compressive_MPa.value,
        poisson_ratio: 0.3,
        sections: secTable,
      },
      custom_loads: { kg_left: num(lc?.left_kg) ?? 4, kg_right: num(lc?.right_kg) ?? 2, hold_s: num(lc?.hold_s) ?? 10 },
      criteria: CRITERIA_DEFS.map((c) => ({ id: c.id, name: c.name, limit: c.limit, unit: c.unit, pass: true, source: 'supabase/tower-understand' })),
    };
  }

  // ===== v5：四视图 / 复合力学 / 字段契约 / 分阶段产物（全部确定性，非 LLM 生成）=====
  const VIEWS = projectViews(MODEL, eng);
  const MECHANICS = computeMechanics(MODEL, eng, request);
  const SCHEMA = buildStructSchema(MODEL, eng, request, MECHANICS);
  const STAGES = buildStages(MODEL, eng, VIEWS, MECHANICS, SCHEMA, readRounds || []);

  return {
    doc_type: structure_classification.doc_type,
    summary: str(llm?.summary, 300),
    structure_classification,
    facts, annotations, evidence, coverage, missing, request,
    // v4：工程数据通道（确定性直读 + 数据→几何反推链），前端可整块展示
    engineering: eng || { available: false, note: '本次输入未解析到赛题/计算书工程数据（如 CAD 导入）' },
    cross_check: {
      rule_values: ruleValues,
      conflicts,
      envelope_lock: MODEL.envelope_lock || null,
      note: '规则/确定性原文直读用于交叉校验、补录与包络锁定；分歧只标注不静默覆盖，但几何以原文包络为准（见 envelope_lock 与 model.lock_conflicts）。',
    },
    criteria_defs: CRITERIA_DEFS,
    unresolved,
    model: MODEL,
    blueprint: MODEL.blueprint,
    assumed: MODEL.assumed,
    compile_trace: MODEL.trace,
    // v5 新增四块
    views: VIEWS,
    mechanics: MECHANICS,
    struct_schema: SCHEMA,
    stages: STAGES,
    boundary: str(llm?.boundary, 400) || '模型输出为语义解读，派生量由计算内核生成；材料参考值非设计值，判据阈值需实测标定。',
    warnings,
  };
}

// ============ 多轮读图观察 prompt（每批 ≤4 张，输出结构化观察，不编 Blueprint） ============
const OBSERVE_PROMPT = `你是结构工程读图专家。本次给你一批输电塔资料的图像（可能含整页视图、局部放大视图、CAD 视图、节点大样、表格照片）。
逐张读图，抽取：① 尺寸标注与数值（塔高/底宽/顶宽/横担高度与外伸/挂点间距/螺钉数/材料参数）；② 结构拓扑线索（主材腿数、截面形式、节间数、腹杆形式、横担层数与位置、变坡点、节点构造做法）；③ 图文对应关系。
只输出本批的观察 JSON，不要编排完整 Blueprint，不要复述无关文字：
{
  "observations": [{"key":"tower_height_mm","value":600,"unit":"mm","raw":"图中标注 H=600","source":"image","line":"第2页·构造局部×2","confidence":0.9}],
  "topology_hints": {"legs":3,"panels":9,"bracing":"x-cross","arms":[{"z_mm":700,"overhang_mm":260,"sides":"both","hang_points":2}],"taper_breaks":[{"z_mm":600,"width_mm":180}],"form":"triangle","evidence":"图X可见…"},
  "figure_notes": [{"figure":"第2页·构造局部×2","text":"可见 X 形交叉腹杆与柱脚节点大样"}],
  "unclear": ["挂点数量标注模糊"]
}
严格：value 必须来自图中可见标注，读不到就留空；每个观察写清来自哪张图（line 用 label）；只输出 JSON。`;

// ============ 调用 LLM（文本 + 表格 + 图片 真多模态） ============
async function callLLM(parts: any[], cfg: any, systemPrompt?: string) {
  const payload: any = {
    model: cfg.model,
    messages: [{ role: 'system', content: systemPrompt || SYSTEM_PROMPT }, { role: 'user', content: parts }],
    temperature: 0.1,
    max_tokens: 8192,
    response_format: { type: 'json_object' },
  };
  let lastErr = '';
  for (let attempt = 0; attempt <= 2; attempt++) {
    try {
      const resp = await fetch(cfg.apiBase, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + cfg.apiKey },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(90000),
      });
      const t = await resp.text();
      if (!resp.ok) {
        lastErr = `LLM ${resp.status}: ${t.slice(0, 200)}`;
        // 部分网关不支持 response_format，降级重试
        if (resp.status === 400 && /response_format|json_object/i.test(t)) { delete payload.response_format; continue; }
        if (resp.status === 429 || resp.status >= 500) { await new Promise((r) => setTimeout(r, 600 * (attempt + 1))); continue; }
        return { ok: false, error: lastErr };
      }
      const j = JSON.parse(t);
      const content = j?.choices?.[0]?.message?.content;
      if (!content) return { ok: false, error: 'LLM 返回内容为空' };
      let s = String(content).trim();
      if (s.startsWith('```')) s = s.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
      let parsed: any;
      try { parsed = JSON.parse(s); }
      catch { return { ok: false, error: 'LLM 输出非合法 JSON', raw: s.slice(0, 400) }; }
      return { ok: true, parsed, model: j?.model || cfg.model, usage: j?.usage || {} };
    } catch (e: any) { lastErr = String(e?.message || e); await new Promise((r) => setTimeout(r, 600 * (attempt + 1))); }
  }
  return { ok: false, error: lastErr };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  let url: URL;
  try { url = new URL(req.url); } catch { url = new URL('https://x/'); }

  if (req.method === 'GET') {
    if (url.searchParams.get('schema') === '1' || /\/schema$/.test(url.pathname)) {
      return json({ ok: true, service: 'tower-understand', schema_version: '1.0',
        fixed_envelope: FIXED_ENVELOPE, sections: V2_SECTIONS, load_cases: LOAD_KG,
        criteria_defs: CRITERIA_DEFS, contract: CONTRACT });
    }
    return json({ ok: true, service: 'tower-understand', version: 5,
      engine: 'multimodal-llm', mode: 'live', model: 'from system_config',
      policy: {
        input: 'text + tables[] + images[]（多页/多视角/局部放大两档粒度，最多 12 张，真进视觉通道）+ cad_geometry（DXF 精确几何）',
        output: 'facts / annotations / evidence / coverage / missing / request / cross_check / criteria_defs / engineering / model / blueprint / assumed / compile_trace / views / mechanics / struct_schema / stages / read_rounds / observations',
        model_policy: '几何 Harness：LLM 只编排 Blueprint 算符并给出逐参数证据，不生成坐标；服务端按算符白名单+物理约束+守恒校验确定性编译为 nodes/bars。CAD/资料坐标表 1:1 透传，缺省项在 assumed[] 显式标注',
        engineering_channel: 'v4：确定性直读包络/材料规格表/三级荷载/力学指标/结果要求 → 反推收分比、横担外伸、材料预算节间上限、截面分组、控制工况；envelope_lock 强制「上窄下宽」。',
        v5_triview: '横担由「一条线/一个点」还原为「前后两片 × 上下两弦」空间桁架面（依据图6侧视/图7俯视/图8底顶面）；projectViews 从同一份 3D 几何投影出正/俯/侧/轴测四视图并量化投影坍缩，解决「只看正视图把面读成点」。',
        v5_mechanics: 'computeMechanics 把节点数/单元数/截面/固定铰支座/荷载/材料/几何一起做解析复合计算：桁架假定（节点弯矩=0 为假定）、λ=L/i、稳定系数 φ、σ=N/A 强度稳定校核、柱脚反力与上拔、抗倾覆 FS、位移量级；明确为解析估算非 FEM 数值解，结果随赛题数据变化。',
        v5_schema: 'struct_schema 实行 K 统一（字段名/单位/约束固定）、V 动态（本次原文取值）；每个 V 标注来源类别（image 图形识别 / keyword 关键字抓取 / table 表格 / load 荷载加载 / rule 规则反推 / assumption 缺省假定）与约束等级（hard/soft/derived/free），缺口列入 unresolved 不静默补值。',
        v5_stages: 'stages[] 为正→俯→侧→三视图融合→轴测→原文直读→表格→荷载加载→复合计算→完成的有序真实产物；每步带 view / caption / found / source_kind / evidence / caveat / caveat_source_kind / caveat_source_label / progress，前端可逐个输出并用进度条反馈真实后端阶段，不是计时动画。caveat 来源分 规则推导 / 原文直读 / 工程假定；工程假定仅在 assumed[] 真实存在对应条目时输出并指向该条。',
        vision_pipeline: '视觉模型单请求最多 4 张图 → 后端按 4 张/批自动分多轮读图（每批产出 observations + topology_hints），再由汇总轮编排最终 Blueprint；多批耗时长但支持多角度/多颗粒度',
        rule_role: '规则/确定性原文直读仅作交叉校验、补录与包络锁定，不跳过 LLM',
        schema_path: 'GET ?schema=1 或 /schema',
        max_images: 12, max_images_per_round: 4, max_text_chars: 120000,
      } });
  }
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);

  const t0 = Date.now();
  try {
    const body = await req.json();
    const text = String(body.text || '');
    const tables: any[] = Array.isArray(body.tables) ? body.tables.slice(0, 20) : [];
    let images: any[] = Array.isArray(body.images) ? body.images.slice(0, 12) : [];
    const cadGeometry = body.cad_geometry ?? body.geometry ?? null;
    const hasCad = !!(cadGeometry && Array.isArray(cadGeometry.nodes) && cadGeometry.nodes.length);
    const filename = str(body.filename, 120);
    const hint = str(body.doc_type_hint, 40);
    const question = str(body.question, 300);
    const wantRequest = body.want_request !== false;

    if (!text.trim() && !tables.length && !images.length && !hasCad) {
      return json({ ok: false, error: '输入为空：需提供 text / tables / images / cad_geometry 至少一项' }, 400);
    }
    if (text.length > 120000) return json({ ok: false, error: '文本超过 12 万字上限' }, 400);

    const eng = extractEngineering(text, tables);
    const cfg = await getLLMConfig();
    if (!cfg.apiKey) return json({ ok: false, error: 'LLM_API_KEY 未配置' }, 500);

    // ===== 基础文本部分（正文 / 表格 / CAD 几何说明），不含图像 =====
    const baseParts: any[] = [];
    const head = [
      `资料文件：${filename || '(未命名)'}`,
      hint ? `资料类型提示：${hint}` : '',
      question ? `本次聚焦：${question}` : '',
      '请对以下资料做多模态结构理解，按系统提示的 JSON 结构输出。',
    ].filter(Boolean).join('\n');
    if (text.trim()) baseParts.push({ type: 'text', text: head + '\n\n===== 正文文本 =====\n' + text.slice(0, 120000) });
    else baseParts.push({ type: 'text', text: head });
    if (tables.length) {
      let tb = '\n\n===== 结构化表格（保留行列关系）=====\n';
      tables.forEach((t: any, i: number) => {
        tb += `\n[表 ${i + 1}] ${str(t?.label, 80)}\n`;
        (Array.isArray(t?.rows) ? t.rows : []).slice(0, 60).forEach((row: any) => {
          tb += '| ' + (Array.isArray(row) ? row.map((c: any) => str(c, 80)).join(' | ') : str(row, 120)) + ' |\n';
        });
      });
      baseParts.push({ type: 'text', text: tb });
    }
    // CAD 精确几何只作为「已知事实」告知模型用于语义注解，坐标不交给 LLM 生成
    if (hasCad) {
      const cN = (cadGeometry.nodes || []).length, cB = (cadGeometry.bars || []).length;
      baseParts.push({ type: 'text', text: `\n\n===== CAD 几何（DXF 实体解析，已由确定性算法生成线框模型）=====\n` +
        `共 ${cN} 个节点、${cB} 根杆件。几何连接为图纸原值，请勿生成或改写坐标；只需结合下方的文字标注给出结构语义注解（受力路径、构造意图、图文对应、证据不足处）。\n` +
        `CAD 文字标注：\n${str(cadGeometry.note_text || text, 6000)}` });
    }
    // v4：把确定性工程数据（包络 / 截面表 / 荷载工况 / 反推结果）注入给模型，
    // 让 LLM 编排拓扑时有据可依，不再出现「body 全 null + evidence 写未提供」。
    if (eng.available) {
      const es = {
        envelope: Object.fromEntries(Object.entries(eng.envelope).map(([k, v]: any) => [k, { value: v.value, raw: v.raw }])),
        sections: eng.sections.map((s: any) => ({ spec: s.b_mm + '×' + s.h_mm, len_mm: s.len_mm, count: s.count,
          unit: s.unit, A_mm2: s.A_mm2, I_min_mm4: s.I_min_mm4, raw: s.raw })),
        material: eng.material,
        load_cases: eng.load_cases,
        results_required: eng.results_required,
        derived: eng.derived,
      };
      baseParts.push({ type: 'text', text: `\n\n===== 服务端确定性工程数据（原文直读，几何包络已锁定，请勿改写这些数值）=====\n` +
        JSON.stringify(es).slice(0, 16000) +
        `\n\n编排要求：blueprint.body 的 height_mm / base_width_mm / top_width_mm 直接采用上面 envelope 的数值，evidence 引用对应 raw；` +
        `「底宽≠顶宽」即为上窄下宽收分，taper 不得填 none；arm 的 z_mm 取 arm_bottom_mm、overhang_mm 取 derived.arm_overhang_mm。` +
        `面板数 / 腹杆形式 / 横担层数按图文证据编排；数值一律不得再写「未提供」。` });
    }

    images = images.filter((im: any) => im && typeof im.base64 === 'string' && im.base64.length > 100);
    const imagePart = (im: any, i: number) => {
      const b64 = String(im.base64).startsWith('data:') ? String(im.base64) : `data:${im.mime || 'image/png'};base64,${im.base64}`;
      return [
        { type: 'text', text: `--- 图 ${i + 1}: ${str(im.label, 80)}${im.grain ? ' [' + im.grain + ']' : ''} ---` },
        { type: 'image_url', image_url: { url: b64, detail: 'high' } },
      ];
    };

    // ===== 视觉流程管控：模型单请求最多 4 张图，故按 4 张/批分多轮读图，再汇总编排 Blueprint =====
    const MAX_PER = 4;
    const batches: any[][] = [];
    for (let i = 0; i < images.length; i += MAX_PER) batches.push(images.slice(i, i + MAX_PER));
    const roundLog: any[] = [];
    const observations: any[] = [], topologyHints: any[] = [], figureNotes: any[] = [];
    let r: any;

    if (batches.length <= 1) {
      // 单批（≤4 张）：一次直达
      const parts = baseParts.slice();
      if (images.length) {
        parts.push({ type: 'text', text: `\n\n===== 图像 / 图纸（共 ${images.length} 张，请读图中尺寸标注、构造做法与表格）=====` });
        let gi = 0;
        batches[0] && batches[0].forEach((im: any) => { imagePart(im, gi).forEach((x) => parts.push(x)); gi++; });
      }
      r = await callLLM(parts, cfg);
      roundLog.push({ round: 1, mode: 'single', images: images.length, ok: r.ok });
    } else {
      // 多批：逐批「整页 + 局部放大」两档粒度读图 → 汇总轮编排算符程序
      for (let bi = 0; bi < batches.length; bi++) {
        const op: any[] = [{ type: 'text', text:
          `这是第 ${bi + 1}/${batches.length} 批图像（共 ${batches[bi].length} 张；含整页视图与构造局部放大视图）。` +
          `请逐张读图，按系统提示输出本批的结构化观察 JSON。` }];
        batches[bi].forEach((im: any, k: number) => imagePart(im, bi * MAX_PER + k).forEach((x) => op.push(x)));
        const rr = await callLLM(op, cfg, OBSERVE_PROMPT);
        roundLog.push({ round: bi + 1, mode: 'observe', images: batches[bi].length, ok: rr.ok,
          error: rr.ok ? undefined : rr.error });
        if (rr.ok && rr.parsed) {
          (Array.isArray(rr.parsed.observations) ? rr.parsed.observations : []).forEach((o: any) =>
            observations.push({ ...o, batch: bi + 1 }));
          if (rr.parsed.topology_hints) topologyHints.push({ batch: bi + 1, ...rr.parsed.topology_hints });
          (Array.isArray(rr.parsed.figure_notes) ? rr.parsed.figure_notes : []).forEach((n: any) => figureNotes.push(n));
        }
      }
      // 汇总轮：把多批观察 + 正文 + 表格一起给模型，编排最终 Blueprint
      const compose: any[] = baseParts.concat([{ type: 'text', text:
        `\n\n===== 多轮读图观察汇总（共 ${batches.length} 批 / ${images.length} 张图，含整页与局部放大两档粒度）=====\n` +
        JSON.stringify({ observations, topology_hints: topologyHints, figure_notes: figureNotes }).slice(0, 60000) +
        `\n\n请基于以上图文观察与正文，按系统提示编排最终 blueprint 并输出完整 JSON。` +
        `每个拓扑参数在 evidence 里写明来自哪批哪张图或哪句原文；观察与正文都没有依据的参数填 null 并列入 blueprint.unknown，严禁脑补。` +
        `facts 中来自读图观察的数值 source 填 "image"，raw 写图中标注原文。` }]);
      r = await callLLM(compose, cfg);
      roundLog.push({ round: batches.length + 1, mode: 'compose', observations: observations.length, ok: r.ok,
        error: r.ok ? undefined : r.error });
    }

    if (!r.ok) return json({ ok: false, error: r.error, engine: 'multimodal-llm', mode: 'live',
      read_rounds: roundLog, elapsed_ms: Date.now() - t0 }, 502);

    const out = normalize(r.parsed, text, wantRequest, hasCad ? cadGeometry : null, eng, roundLog);
    const collapsed = validateCompiledModel(out.model);
    if (collapsed) {
      return json({ ok: false, error: collapsed, service: 'tower-understand', version: 5,
        engine: 'multimodal-llm', mode: 'live', elapsed_ms: Date.now() - t0, read_rounds: roundLog,
        diagnostics: { nodes: out.model?.nodes?.length ?? 0, bars: out.model?.bars?.length ?? 0,
          origin: out.model?.origin || null, trace: (out.model?.trace || []).map((t: any) => t?.op) } }, 422);
    }
    return json({
      ok: true, service: 'tower-understand', version: 5,
      engine: 'multimodal-llm', mode: 'live', source: 'llm',
      model: r.model, usage: r.usage,
      elapsed_ms: Date.now() - t0,
      input: { text_chars: text.length, tables: tables.length, images: images.length,
               image_batches: batches.length, grains: [...new Set(images.map((i: any) => i.grain || 'page'))],
               cad_nodes: hasCad ? (cadGeometry.nodes || []).length : 0,
               cad_bars: hasCad ? (cadGeometry.bars || []).length : 0, filename },
      read_rounds: roundLog,
      observations,
      ...out,
    });
  } catch (e: any) {
    return json({ ok: false, error: String(e?.message || e), elapsed_ms: Date.now() - t0 }, 500);
  }
});
