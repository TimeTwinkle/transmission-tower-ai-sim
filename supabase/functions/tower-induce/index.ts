// tower-induce — 通用输电塔建模赛题范式归纳 Agent（Supabase Edge Function / Deno）
// Node 侧 induce_paradigm 的云端镜像：LLM 以内置/给定赛题为示例，归纳「通用名称项分组」。
// 与 Node 规则基线 paradigm.deterministicInduction 互补：LLM 归纳更通用，Node 基线是断云兜底。
// 红线（以完成任务为前提）：LLM 不可用/输出非 JSON 时明确返回 ok:false + code，绝不伪造范式；
//   调用方（Node/前端 harness）收到 ok:false 自动回落本地 deterministicInduction 并打标。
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
async function getLLMConfig() {
  const { data } = await getClient().from('system_config')
    .select('config_key, config_value')
    .in('config_key', ['llm_api_base', 'llm_api_key', 'llm_model']);
  const cfg: Record<string, string> = {};
  (data || []).forEach((c: any) => cfg[c.config_key] = c.config_value);
  return {
    apiBase: cfg.llm_api_base || 'https://api.agnes-ai.cn/v1/chat/completions',
    apiKey: cfg.llm_api_key || '',
    model: cfg.llm_model || 'agnes-3.0-flash',
  };
}

// 输出契约与 Node induce_paradigm.induced.shape 同构：分组 + 每组的名称项槽位。
const SYSTEM_PROMPT = `你是结构竞赛命题专家。任务：从「示例赛题」中归纳出「通用输电塔建模赛题」稳定考虑的名称项范式。
名称项集合基本稳定（几何/材料/荷载/连接/工艺），取值随赛题变化。你要产出的是「形状」（哪些名称项），不是具体数值。

只输出一个 JSON 对象（不要 markdown 围栏、不要解释文字），严格结构（字段名必须完全一致）：
{
  "shape": [
    { "id":"geometry","label":"整体包络与定位尺寸","note":"一句话说明该组覆盖什么",
      "slots":[ {"id":"tower_height_mm","label":"塔身总高","unit":"mm","dimension":"尺寸","role":"固定包络"}, ... ] },
    { "id":"material","label":"材料截面","note":"", "slots":[ ... ] },
    { "id":"load","label":"荷载工况","note":"", "slots":[ ... ] },
    { "id":"connector","label":"连接锚固","note":"", "slots":[ ... ] },
    { "id":"process","label":"制作工艺","note":"", "slots":[ ... ] }
  ],
  "llm_summary":"一句话：归纳出的通用范式是什么",
  "baseline_align":"说明与常见内置冻结骨架（44节点/173杆 v1-frozen）的差异或一致点"
}

铁律：
1. shape 的分组 id 只用 geometry/material/load/connector/process 这五个（可空组给空 slots）。
2. 每个 slot 的 id 用蛇形小写、带单位语义（如 tower_height_mm / E_GPa）；label 用中文名称项。
3. 名称项是「该读什么」，不是「读到几」——不要输出具体取值。
4. 只输出 JSON 对象本身。`;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method === 'GET') return json({ ok: true, service: 'tower-induce', engine: 'llm',
    note: 'POST {text?（示例赛题）, baseline?（Node 冻结基线摘要）}；LLM 归纳通用范式，失败回 ok:false（调用方回落本地基线）' });
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);

  try {
    const body = await req.json();
    const text = String(body.text || '').trim();
    const baseline = body.baseline ? JSON.stringify(body.baseline).slice(0, 4000) : '';
    if (!text && !baseline) return json({ ok: false, code: 'EMPTY_INPUT', error: 'text 与 baseline 均为空' }, 400);

    const { apiBase, apiKey, model } = await getLLMConfig();
    if (!apiKey) return json({ ok: false, code: 'LLM_KEY_MISSING', error: 'LLM_API_KEY 未配置（system_config）' }, 500);

    const userContent = '请归纳通用输电塔建模赛题范式：\n\n示例赛题：\n' + (text.slice(0, 60000) || '（未提供，请基于通用结构竞赛常识归纳）') +
      (baseline ? '\n\nNode 冻结基线摘要（供对齐，不要照抄取值）：\n' + baseline : '');

    const resp = await fetch(apiBase, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: userContent },
        ],
        temperature: 0.2,
        max_tokens: 4096,
        response_format: { type: 'json_object' },
      }),
      signal: AbortSignal.timeout(90000),
    });
    if (!resp.ok) {
      const t = await resp.text();
      if (resp.status === 400 && /response_format|json_object/i.test(t)) {
        const retry = await fetch(apiBase, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
          body: JSON.stringify({ model, messages: [{ role: 'system', content: SYSTEM_PROMPT }, { role: 'user', content: userContent + '\n（只输出JSON）' }], temperature: 0.2, max_tokens: 4096 }),
          signal: AbortSignal.timeout(90000),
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
  const groups = Array.isArray(parsed.shape) ? parsed.shape : [];
  return json({ ok: true, source: 'llm', engine: 'tower-induce', model, usage: j?.usage,
    data: { shape: groups, llm_summary: parsed.llm_summary || '', baseline_align: parsed.baseline_align || '' } });
}
