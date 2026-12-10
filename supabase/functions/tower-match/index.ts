// tower-match — 计算书 × 通用范式 名称项匹配 Agent（Supabase Edge Function / Deno）
// Node 侧 match_paradigm（paradigm.matchText）的云端镜像：LLM 按「范式名称项」逐条到计算书里找值。
// 红线：LLM 是候选，不是结论——每个取值必须带 evidence 原文；找不到的留 null，绝不编造/套默认。
//   云端结果作「候选主张」，最终数值一律回 Node 强约束层复算。LLM 不可用 → ok:false + code，
//   调用方回落本地 deterministic matchText 并打标（任务必达，不静默降级）。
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
    .select('config_key, config_value').in('config_key', ['llm_api_base', 'llm_api_key', 'llm_model']);
  const cfg: Record<string, string> = {};
  (data || []).forEach((c: any) => cfg[c.config_key] = c.config_value);
  return { apiBase: cfg.llm_api_base || 'https://api.agnes-ai.cn/v1/chat/completions', apiKey: cfg.llm_api_key || '', model: cfg.llm_model || 'agnes-3.0-flash' };
}

// 契约与 Node paradigm.matchText 同构（slots/group_count/coverage…），额外带 evidence 供审计。
const SYSTEM_PROMPT = `你是结构计算书核对员。给你一份「通用名称项范式 shape」（分组+槽位）和一份「计算书文本」。
任务：把每个名称项（slot）到计算书里逐条找对应取值。只输出一个 JSON（不要围栏、不要解释）。

严格结构（字段名完全一致）：
{
  "slots": [
    { "id":"slot的id", "label":"名称项", "unit":"mm",
      "input_value": 数字 或 字符串 或 null（找不到就 null，绝不编造）,
      "value_source": "text_match 或 structured 或 null",
      "deviation": "missing（没找到）| present_value_recorded（找到但无法与基线比）| same | changed",
      "evidence": "计算书里支撑该取值的原文片段（找不到给空串）" }
  ],
  "coverage": "一句话：命中多少、缺哪些"
}

铁律：
1. input_value 必须来自计算书原文，且填 evidence；原文没有 → input_value=null、deviation=missing、evidence=""。
2. 枚举/判据类（dimension=枚举 或 role=验算判据）不要抓散落的裸数字当取值。
3. 不要输出 shape 里没有的 id；只处理给定的 slots。
4. 只输出 JSON 对象本身。`;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method === 'GET') return json({ ok: true, service: 'tower-match', engine: 'llm',
    note: 'POST {text（计算书）, shape（范式分组）, baseline?}；LLM 逐名称项匹配取值，失败回 ok:false（调用方回落本地 matchText）' });
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);

  try {
    const body = await req.json();
    const text = String(body.text || '').trim();
    const shape = body.shape;
    if (!text || !Array.isArray(shape) || !shape.length) return json({ ok: false, code: 'EMPTY_INPUT', error: 'text 或 shape 缺失' }, 400);

    const { apiBase, apiKey, model } = await getLLMConfig();
    if (!apiKey) return json({ ok: false, code: 'LLM_KEY_MISSING', error: 'LLM_API_KEY 未配置（system_config）' }, 500);

    // 把 shape 压平成名称项清单给 LLM，附基线 observed（若有）供比对
    const slotList: any[] = [];
    shape.forEach((g: any) => (g.slots || []).forEach((s: any) => {
      slotList.push({ id: s.id, label: s.label, unit: s.unit || '', dimension: s.dimension || '', role: s.role || '', observed: s.observed != null ? s.observed : null });
    }));
    const userContent = '范式名称项（要逐条找值）：\n' + JSON.stringify(slotList).slice(0, 8000) +
      (body.baseline ? '\n\n基线取值（供判断 same/changed，不要照抄）：\n' + JSON.stringify(body.baseline).slice(0, 4000) : '') +
      '\n\n计算书文本：\n' + text.slice(0, 90000);

    const resp = await fetch(apiBase, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        messages: [{ role: 'system', content: SYSTEM_PROMPT }, { role: 'user', content: userContent }],
        temperature: 0.1, max_tokens: 4096, response_format: { type: 'json_object' },
      }),
      signal: AbortSignal.timeout(110000),
    });
    if (!resp.ok) {
      const t = await resp.text();
      if (resp.status === 400 && /response_format|json_object/i.test(t)) {
        const retry = await fetch(apiBase, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
          body: JSON.stringify({ model, messages: [{ role: 'system', content: SYSTEM_PROMPT }, { role: 'user', content: userContent + '\n（只输出JSON）' }], temperature: 0.1, max_tokens: 4096 }),
          signal: AbortSignal.timeout(110000),
        });
        if (!retry.ok) return json({ ok: false, code: 'LLM_HTTP_' + retry.status, error: (await retry.text()).slice(0, 300) }, 502);
        return parseAndReturn(await retry.json(), model);
      }
      return json({ ok: false, code: 'LLM_HTTP_' + resp.status, error: t.slice(0, 300) }, 502);
    }
    return parseAndReturn(await resp.json(), model);
  } catch (e: any) {
    const aborted = e && (e.name === 'TimeoutError' || /abort|timeout/i.test(String(e.message)));
    return json({ ok: false, code: aborted ? 'LLM_TIMEOUT' : 'LLM_UNREACHABLE', error: String((e && e.message) || e) }, 502);
  }
});

function parseAndReturn(j: any, model: string) {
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
  const slots = Array.isArray(parsed.slots) ? parsed.slots : [];
  return json({ ok: true, source: 'llm', engine: 'tower-match', model, usage: j?.usage,
    data: { slots, coverage: parsed.coverage || '', note: 'LLM 匹配为候选，最终取值以 Node 强约束层复算为准' } });
}
