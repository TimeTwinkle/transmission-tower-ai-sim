// tower-extract — 通用计算书/CAD 结构化识别 Agent（Supabase Edge Function / Deno）
// 用 Supabase 里现成的 LLM（可 vision）从任意计算书文本或图片里抽取「能喂给 truss 内核的模型」。
// key/base/model 从 system_config 读，前端不可见。与规则抽取 intake/designBook.js 并存互补：
//   规则抽取：快、零成本、只认关键词；
//   LLM 抽取：通用、能读图片/任意表述/节点表/杆件表，输出内核可直接复算的结构化数据。
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import './extract-vision-prompt.js';   /* side-effect → globalThis.__TOWER_EXTRACT_VISION_PROMPT__（= shared/ 物理同源） */

const EVP = (globalThis as any).__TOWER_EXTRACT_VISION_PROMPT__;
const MAX_IMAGES = 4;   /* 多图上限 = 上游模型网关硬限（4 张/请求，实测 6 张返回 400 "Image count 6 exceeds limit 4"）；前端按页优先级截 12，这里限 4 张进 LLM */

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
};
const json = (d: any, s = 200) => new Response(JSON.stringify(d), {
  status: s, headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' },
});

function getClient() {
  return createClient(
    Deno.env.get('SUPABASE_URL') ?? '',
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    { auth: { persistSession: false } }
  );
}

async function getLLMConfig() {
  const { data } = await getClient().from('system_config')
    .select('config_key, config_value')
    .in('config_key', ['llm_api_base', 'llm_api_key', 'llm_model', 'llm_vision_model']);
  const cfg: Record<string, string> = {};
  (data || []).forEach((c: any) => cfg[c.config_key] = c.config_value);
  return {
    apiBase: cfg.llm_api_base || 'https://api.agnes-ai.cn/v1/chat/completions',
    apiKey: cfg.llm_api_key || '',
    textModel: cfg.llm_model || 'agnes-3.0-flash',
    visionModel: cfg.llm_vision_model || '',
  };
}

// 输出契约：与 shared/extract-vision-prompt.js 物理同源（EXTRACT_SCHEMA + VISION_RULES），不再内联第二份
const SYSTEM_PROMPT = EVP ? EVP.EXTRACT_SCHEMA : `你是结构工程领域的计算书结构化抽取助手。从用户提供的计算书（文字与/或图片）中抽取可直接喂给桁架内核复算的结构化数据。只输出一个 JSON 对象（不要 markdown 围栏、不要任何解释文字）。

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

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method === 'GET') return json({ ok: true, service: 'tower-extract', engine: 'llm',
    note: 'POST {text?, image_base64?, image_base64s?(数组，≤4张=上游模型网关硬限), filename?, context?}；text 与图可同时给（图文并茂计算书）' });
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);

  try {
    const body = await req.json();
    const text = String(body.text || '').trim();
    /* 图片通道：image_base64s（数组，推荐，元素为 base64 字符串或 {base64,label,mime}）
       与旧单张 image_base64 向后兼容；两者优先合并，总张数限 MAX_IMAGES。 */
    const rawList: any[] = Array.isArray(body.image_base64s)
      ? body.image_base64s
      : (body.image_base64 ? [body.image_base64] : []);
    const images = rawList
      .map((it: any) => (it && typeof it === 'object'
        ? { b64: String(it.base64 || '').trim(), label: String(it.label || ''), mime: String(it.mime || 'image/jpeg') }
        : { b64: String(it || '').trim(), label: '', mime: 'image/jpeg' }))
      .filter((it: any) => it.b64.length > 0)
      .slice(0, MAX_IMAGES);
    const imagesCapped = rawList.length > images.length;  /* 截断如实标注（不静默丢弃） */
    if (!text && !images.length) return json({ ok: false, error: 'text 与 image_base64s 均为空' }, 400);
    if (text.length > 200000) return json({ ok: false, error: '文本超过 20 万字上限' }, 400);

    const { apiBase, apiKey, textModel, visionModel } = await getLLMConfig();
    if (!apiKey) return json({ ok: false, error: 'LLM_API_KEY 未配置' }, 500);
    const model = images.length ? (visionModel || textModel) : textModel;

    // 构造 user content：有图走多模态 parts（图文交叉印证），无图走纯文本
    let userContent: any;
    if (images.length) {
      const parts: any[] = [];
      if (text) parts.push({ type: 'text', text: '计算书文字部分：\n' + text + '\n\n' });
      images.forEach((im: any, i: number) => {
        const dataUrl = im.b64.startsWith('data:')
          ? im.b64
          : 'data:' + (im.mime || 'image/jpeg') + ';base64,' + im.b64;
        parts.push({ type: 'text', text: '【图 ' + (i + 1) + (im.label ? '：' + im.label : '') + '】' });
        parts.push({ type: 'image_url', image_url: { url: dataUrl, detail: 'high' } });
      });
      parts.push({ type: 'text', text: '请从上述文字与图片中抽取结构化数据。' });
      userContent = parts;
    } else {
      userContent = '请从以下计算书文本中抽取结构化数据：\n\n' + text;
    }
    /* L1 赛题上下文（分层提示词）：请求体 context 优先，回退 system_config.tower_extract_context（换赛题时由
       tools/push-extract-context.cjs 推送），再缺省 = 纯 L0 通用契约。KV 值全部来自前一阶段成果，不落本函数。 */
    let ctx: any = (body.context && typeof body.context === 'object') ? body.context : null;
    let ctxSource: string = 'request';
    if (!ctx) {
      const { data: ctxRows } = await getClient().from('system_config')
        .select('config_value').eq('config_key', 'tower_extract_context');
      if (Array.isArray(ctxRows) && ctxRows.length && ctxRows[0].config_value) {
        try { ctx = JSON.parse(String(ctxRows[0].config_value)); ctxSource = 'system_config'; } catch { ctx = null; }
      }
      if (!ctx) ctxSource = 'none';
    }
    /* 有图时追加图片通道规则（shared 契约同源）：交叉印证 + 推断值标注 */
    const sysPrompt = (EVP && EVP.buildSystemPrompt ? EVP.buildSystemPrompt(ctx) : SYSTEM_PROMPT)
      + (images.length ? ((EVP && EVP.VISION_RULES) || '') : '');

    const resp = await fetch(apiBase, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: sysPrompt },
          { role: 'user', content: userContent },
        ],
        temperature: 0.1,
        max_tokens: 8192,
      }),
      signal: AbortSignal.timeout(110000),
    });
    const respText = await resp.text();
    if (!resp.ok) return json({ ok: false, error: `LLM API ${resp.status}: ${respText.slice(0, 300)}`, model }, 502);

    let j: any;
    try { j = JSON.parse(respText); } catch { return json({ ok: false, error: 'LLM 响应非 JSON', raw: respText.slice(0, 200) }, 502); }
    const content = j?.choices?.[0]?.message?.content;
    if (!content) return json({ ok: false, error: 'LLM 返回内容为空', model }, 502);

    let parsed: any;
    const fixNotes: string[] = [];
    try {
      let s = String(content).trim();
      if (s.startsWith('```')) s = s.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
      parsed = JSON.parse(s);
      /* 确定性兜底（shared 双端同源）：taper_ratio 三要素齐备时以公式值为准 */
      try { if (EVP && EVP.deterministicFixups) EVP.deterministicFixups(parsed, fixNotes, ctx); } catch {}
    } catch {
      return json({ ok: false, error: 'LLM 输出非合法 JSON', raw: String(content).slice(0, 500), model }, 502);
    }
    return json({ ok: true, source: 'llm', model, usage: j?.usage, image_count: images.length,
      images_capped: imagesCapped ? { sent: images.length, limit: MAX_IMAGES } : undefined,
      data: parsed,
      deterministic_fixups: fixNotes.length ? fixNotes : undefined, context_source: ctxSource });
  } catch (e: any) {
    return json({ ok: false, error: String((e && e.message) || e) }, 500);
  }
});
