// llm-gateway — LLM 中转网关（Supabase Edge Function / Deno）
// ------------------------------------------------------------------
// 「密钥斜撑」的云端半边：把真 K 关在 Supabase system_config 里，
// 对外只发一个**中转 key（VK）**。调用方（clone 仓库的用户 / Node 默认 LLM）
// 拿 VK 打本网关，网关内部换真 K 调原始模型——真 K 永不落到仓库/前端/Node 侧。
//
// 契约（OpenAI 兼容 /chat/completions 形状，Node 默认 LLM 可直接把
//   base_url 指向 {SUPABASE_FUNCTIONS_URL}llm-gateway、api_key 填 VK，零额外适配）：
//   POST { model?, messages, temperature?, max_tokens?, ... }  Authorization: Bearer <VK>
//   200 → 上游 LLM 的原始 JSON（choices/usage/model，OpenAI 形状，原样透传）
//   401 → VK 无效 / 未配置
//   502 → 上游 LLM 失败
//
// 安全边界：
//   · VK 存 system_config.llm_gateway_key（与 llm_api_key 同表，RLS 开启、anon 读不到）；
//     VK 本身可发给用户（它只是"门票"），但单独拿 VK 调不到原始模型——必须经本网关。
//   · 真 K（llm_api_key）只在本函数内存里换发，不出现在响应、不落库、不回显。
//   · VK 可随时轮换（改 system_config 一行即可），吊销 = 改值，不用动上游。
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
  return createClient(
    Deno.env.get('SUPABASE_URL') ?? '',
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    { auth: { persistSession: false } }
  );
}

/* 取网关配置：VK（llm_gateway_key）+ 上游真 K（llm_api_base/llm_api_key/llm_model） */
async function getGatewayConfig() {
  const supabase = getClient();
  const { data } = await supabase.from('system_config')
    .select('config_key, config_value')
    .in('config_key', ['llm_api_base', 'llm_api_key', 'llm_model', 'llm_gateway_key']);
  const cfg: Record<string, string> = {};
  (data || []).forEach((c: any) => { cfg[c.config_key] = c.config_value; });
  return {
    upstream_base: cfg.llm_api_base || Deno.env.get('LLM_API_BASE') || 'https://api.agnes-ai.cn/v1/chat/completions',
    upstream_key:  cfg.llm_api_key  || Deno.env.get('LLM_API_KEY')  || '',
    default_model: cfg.llm_model    || Deno.env.get('LLM_MODEL')    || 'agnes-3.0-flash',
    vk:            cfg.llm_gateway_key || Deno.env.get('LLM_GATEWAY_KEY') || '',
  };
}

function bearerOk(header: string, vk: string): boolean {
  if (!vk) return false;
  const h = header || '';
  return h === 'Bearer ' + vk || h === vk; /* 容忍裸传 VK */
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method === 'GET') return json({
    ok: true, service: 'llm-gateway', engine: 'proxy',
    note: 'POST OpenAI 兼容 /chat/completions 形状 {model?,messages,...}，Authorization: Bearer <VK>；网关内换真 K 调上游。返回上游原始 JSON。'
  });
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);

  const gw = await getGatewayConfig();
  /* ① 认门：VK 未配置或不对 → 401（真 K 不外泄） */
  const auth = req.headers.get('authorization') || '';
  if (!bearerOk(auth, gw.vk)) {
    return json({ ok: false, code: 'GATEWAY_AUTH_FAILED',
      error: 'VK 无效或未配置（system_config.llm_gateway_key / LLM_GATEWAY_KEY）' }, 401);
  }
  /* ② 上游真 K 未配 → 500（明确不伪造） */
  if (!gw.upstream_key) return json({ ok: false, code: 'UPSTREAM_KEY_MISSING', error: '上游 LLM_API_KEY 未配置' }, 500);

  /* ③ 透传 body（OpenAI 形状），只注入/校正 model 与鉴权。
   * 调用方可发「逻辑模型名」（如 default-llm=默认兜底），网关映射到真实上游模型；
   * 否则原样透传调用方给的 model。 */
  let body: any;
  try { body = await req.json(); } catch { return json({ ok: false, code: 'BAD_JSON', error: '请求体非 JSON' }, 400); }
  const LOGICAL = { 'default-llm': gw.default_model, 'default': gw.default_model };
  const reqModel = String(body.model || '');
  const payload: any = { ...body };
  payload.model = LOGICAL[reqModel] || reqModel || gw.default_model;
  delete payload.api_key; /* 调用方不得自带上游 key，防越权 */

  /* ④ 换真 K 调上游，OpenAI 形状原样回传 */
  try {
    const resp = await fetch(gw.upstream_base, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${gw.upstream_key}` },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(120000),
    });
    const text = await resp.text();
    /* 上游成功：把原始 OpenAI JSON 原样透传（Node 侧 modelProvider.chat 直接吃） */
    if (resp.ok) {
      return new Response(text, {
        status: 200,
        headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' },
      });
    }
    /* 上游 4xx 常因 model 不支持 response_format 等：去参数重试一次 */
    if (resp.status === 400 && /response_format|json_object/i.test(text)) {
      delete payload.response_format;
      const retry = await fetch(gw.upstream_base, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${gw.upstream_key}` },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(120000),
      });
      const rt = await retry.text();
      return new Response(rt, { status: retry.ok ? 200 : retry.status,
        headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' } });
    }
    return new Response(text, { status: 502,
      headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' } });
  } catch (e: any) {
    return json({ ok: false, code: 'GATEWAY_UPSTREAM_ERROR', error: String((e && e.message) || e) }, 502);
  }
});
