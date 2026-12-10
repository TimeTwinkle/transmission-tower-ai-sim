// tower-read-images — 图片/扫描件结构化识别 Agent（Supabase Edge Function / Deno，vision）
// Node 侧 read_images（visionProvider）的云端镜像：用多模态 LLM 把计算书图片/扫描件读成结构化。
// 定位（V5 批次4 多模态主路）：读版面块/表格/几何图元/数值槽位，文字并入计算书文本再送抽取。
// 红线：无 vision 模型 → 明确 code=VISION_NOT_CONFIGURED（Node 侧回落 OCR 最低档 / 规则基线），不伪造结构化。
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
};
const json = (d: any, s = 200) => new Response(JSON.stringify(d), {
  status: s, headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' },
});
function getClient() {
  return createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    { auth: { persistSession: false } });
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

const SYSTEM_PROMPT = `你是工程图纸/计算书识图专家。从给出的图片里抽取结构化信息（版面块、表格、几何图元、数值槽位）。
只输出一个 JSON 对象（不要围栏/解释），严格结构：
{
  "blocks": [ {"kind":"title|text|table|figure|caption","text":"块内文字（图片里没有就留空）"} ],
  "tables": [ {"header":[...], "rows":[[...]]} ],
  "geometry": [ {"kind":"node|bar|dimension","label":"图元","value":数字或null,"unit":"mm","evidence":"图中文字/标注原文"} ],
  "numeric_slots": [ {"name":"参数名","value":数字,"unit":"mm","evidence":"图中原文"} ],
  "ocr_text": "把图中所有可读文字连起来的一段纯文本（供后续文字抽取）",
  "vision_confidence": "high|medium|low（图清晰、文字可读给 high）"
}
铁律：数值/文字必须来自图中可读内容，读不出就留空或 null，绝不编造。只输出 JSON 本身。`;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method === 'GET') return json({ ok: true, service: 'tower-read-images', engine: 'llm-vision',
    note: 'POST {images:[{base64,mime?,hint?}]}；vision LLM 读图出结构化，无 vision 模型回 VISION_NOT_CONFIGURED（调用方回落 OCR/规则基线）' });
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);

  try {
    const body = await req.json();
    const images = Array.isArray(body.images) ? body.images : (body.image_base64 ? [{ base64: body.image_base64 }] : []);
    if (!images.length) return json({ ok: false, code: 'EMPTY_INPUT', error: 'images 为空' }, 400);

    const { apiBase, apiKey, textModel, visionModel } = await getLLMConfig();
    if (!apiKey) return json({ ok: false, code: 'LLM_KEY_MISSING', error: 'LLM_API_KEY 未配置（system_config）' }, 500);
    // 无 vision 模型：不伪造，明确回落信号
    const model = visionModel || textModel;
    const isVision = !!visionModel;
    if (!visionModel) {
      // 有图但无 vision 模型：若同时给了文字，可退成文本抽取（最低档）；否则明确不可用
      const text = String(body.text || '').trim();
      if (!text) return json({ ok: false, code: 'VISION_NOT_CONFIGURED',
        error: 'system_config 未配 llm_vision_model，图片结构化不可用；调用方回落 OCR 最低档 / 规则基线（任务仍可完成）' }, 502);
    }

    // 构造多模态 parts：文字（若有）+ 每张图
    const parts: any[] = [];
    if (String(body.text || '').trim()) parts.push({ type: 'text', text: '计算书文字部分：\n' + String(body.text).trim().slice(0, 20000) + '\n\n请结合下方图片抽取结构化数据。' });
    else parts.push({ type: 'text', text: '请从图片中抽取结构化数据。' });
    images.slice(0, 6).forEach((im: any) => {
      const b64 = String(im.base64 || '');
      if (!b64) return;
      const mime = String(im.mime || 'image/png');
      const dataUrl = b64.startsWith('data:') ? b64 : 'data:' + mime + ';base64,' + b64;
      parts.push({ type: 'image_url', image_url: { url: dataUrl, detail: 'high' } });
    });

    const resp = await fetch(apiBase, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model, messages: [{ role: 'system', content: SYSTEM_PROMPT }, { role: 'user', content: parts }], temperature: 0.1, max_tokens: 4096, response_format: { type: 'json_object' } }),
      signal: AbortSignal.timeout(110000),
    });
    const respText = await resp.text();
    if (!resp.ok) {
      // response_format 不被支持 → 去参数重试一次
      if (resp.status === 400 && /response_format|json_object/i.test(respText)) {
        const retry = await fetch(apiBase, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
          body: JSON.stringify({ model, messages: [{ role: 'system', content: SYSTEM_PROMPT + '\n（只输出JSON）' }, { role: 'user', content: parts }], temperature: 0.1, max_tokens: 4096 }),
          signal: AbortSignal.timeout(110000),
        });
        const rj = await retry.json().catch(() => null);
        if (!retry.ok) return json({ ok: false, code: 'LLM_HTTP_' + retry.status, error: (await retry.text()).slice(0, 300) }, 502);
        return parseAndReturn(rj, model, isVision);
      }
      return json({ ok: false, code: 'LLM_HTTP_' + resp.status, error: respText.slice(0, 300) }, 502);
    }
    return parseAndReturn(await resp.json().catch(() => null), model, isVision);
  } catch (e: any) {
    const aborted = e && (e.name === 'TimeoutError' || /abort|timeout/i.test(String(e.message)));
    return json({ ok: false, code: aborted ? 'LLM_TIMEOUT' : 'LLM_UNREACHABLE', error: String((e && e.message) || e) }, 502);
  }
});

function parseAndReturn(j: any, model: string, isVision: boolean) {
  const content = j?.choices?.[0]?.message?.content;
  if (!content) return json({ ok: false, code: 'LLM_EMPTY', error: 'LLM 返回内容为空' }, 502);
  let parsed: any;
  try {
    let s = String(content).trim();
    if (s.startsWith('```')) s = s.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    parsed = JSON.parse(s);
  } catch {
    return json({ ok: false, code: 'LLM_BAD_JSON', error: 'LLM 输出非合法 JSON', raw: String(content).slice(0, 300) }, 502);
  }
  return json({ ok: true, source: isVision ? 'llm-vision' : 'llm-text-fallback', engine: 'tower-read-images', model, usage: j?.usage,
    data: {
      blocks: Array.isArray(parsed.blocks) ? parsed.blocks : [],
      tables: Array.isArray(parsed.tables) ? parsed.tables : [],
      geometry: Array.isArray(parsed.geometry) ? parsed.geometry : [],
      numeric_slots: Array.isArray(parsed.numeric_slots) ? parsed.numeric_slots : [],
      ocr_text: parsed.ocr_text || '',
      vision_confidence: parsed.vision_confidence || (isVision ? 'medium' : 'low'),
      note: isVision ? '' : '未配 vision 模型，退化为文本抽取（最低档），结构化图元不可靠',
    } });
}
