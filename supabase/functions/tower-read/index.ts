// tower-read — 输电塔赛题要求解读 Agent（Supabase Edge Function / Deno）
// 大模型驱动，非关键词正则。key 从 system_config 读（Vault 同源），前端不可见。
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
  const supabase = getClient();
  const { data } = await supabase.from('system_config')
    .select('config_key, config_value')
    .in('config_key', ['llm_api_base', 'llm_api_key', 'llm_model']);
  const cfg: Record<string, string> = {};
  (data || []).forEach((c: any) => cfg[c.config_key] = c.config_value);
  return {
    apiBase: cfg.llm_api_base || Deno.env.get('LLM_API_BASE') || 'https://api.agnes-ai.cn/v1/chat/completions',
    apiKey: cfg.llm_api_key || Deno.env.get('LLM_API_KEY') || '',
    model: cfg.llm_model || Deno.env.get('LLM_MODEL') || 'agnes-2.5-flash',
  };
}

// 老师读卷子式解读：抓任务、硬约束、判据(含为什么/与谁关联)、设计初值、边界。
// 强制只输出 JSON，前端直接渲染。
const SYSTEM_PROMPT = `你是一位资深的结构竞赛指导老师，擅长"读卷子"——不是数关键词，而是理解赛题背后的任务、约束、判据与它们之间的逻辑关系。请解读用户给出的结构设计竞赛要求文本。

只输出一个 JSON 对象（不要 markdown 代码块、不要任何解释文字），严格遵循以下结构（字段名必须完全一致，供前端直接渲染）：

{
  "gate": {
    "verdict": "accepted 或 partial 或 rejected",
    "note": "一句话说明读到了什么、能否进入从零搭建的流程",
    "domain": "题目领域，如 输电塔/高耸结构",
    "constraints": 数字(硬约束条数),
    "verdicts": 数字(判据条数)
  },
  "brief": {
    "domain": "同 gate.domain",
    "object": "设计对象，如 塔",
    "goals": ["考查目标1","考查目标2"],
    "is_task": true,
    "one_liner": "一句话说清这是什么任务、重点考什么"
  },
  "constraints": {
    "dims": {
      "geometry": [ {"key":"约束名","value":"600","unit":"mm","dim":"geometry","evidence":"原文证据句"} ],
      "material": [ {"key":"...","value":"...","unit":"...","dim":"material","evidence":"..."} ],
      "load": [ {"key":"...","value":"...","unit":"...","dim":"load","evidence":"..."} ],
      "connector": [ {"key":"...","value":"...","unit":"...","dim":"connector","evidence":"..."} ],
      "process": [],
      "other": []
    },
    "count": 数字(总约束条数)
  },
  "verdicts": [
    {
      "kind": "量化红线 或 失效模式 或 硬性限定",
      "text": "判据原句（来自原文，不要改写数值）",
      "hits": ["触发词，如 不得 / 必须 / 失稳"],
      "why": "为什么有这条判据——背后的破坏机制/力学原理/竞赛意图，要体现结构逻辑",
      "theme": "主题标签，如 几何精度 / 强度 / 稳定",
      "relation": {
        "kind": "约束 或 机制 或 目标",
        "from": "关系起点（原文短语）",
        "link": "关系词（如 不得 / 导致 / 决定）",
        "to": "关系终点（原文短语）",
        "meaning": "这条关系链的结构含义，说清它怎么影响设计"
      }
    }
  ],
  "boundary": "说明：解读的是评分背后的结构逻辑，不承诺任何具体分数；材料参考值非设计值，判据阈值需实测标定。",
  "design_init": {
    "preset": "transmission_tower 或 generic",
    "suggestions": ["基于判据的初步设计建议，具体到截面/斜杆/支座做法"],
    "design_variables": {"taper_ratio":0.125,"arm_overhang_mm":200,"section_id":"3x3","screw_count":4}
  }
}

严格要求：
1. constraints.dims 的六个维度键必须都出现（无内容给空数组 []）。每条约束的 value/unit 必须来自原文，原文没有的数值不要编造，evidence 填原文句子。
2. verdicts 的 kind 只能用这三个值之一：量化红线、失效模式、硬性限定。why 和 relation 是本解读的重点——要体现结构力学因果，不是复述字面。relation 的 from/link/to 尽量取原文短语。
3. gate.verdict：能读出完整任务给 accepted；信息不全给 partial；不是结构设计要求给 rejected。
4. design_init.design_variables 只给有原文依据的值；无依据的字段用标注"建议初值"的 suggestions 表达，不要塞进 design_variables。
5. 只输出 JSON 对象本身，不要 Markdown 代码围栏包裹，不要前后文字。
`;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method === 'GET') return json({ ok: true, service: 'tower-read', engine: 'llm-agent', model: 'from system_config' });
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);

  try {
    const body = await req.json();
    const text = String(body.text || '').trim();
    if (!text) return json({ ok: false, error: '要求文本为空' }, 400);
    if (text.length > 200000) return json({ ok: false, error: '文本超过 20 万字上限' }, 400);

    const { apiBase, apiKey, model } = await getLLMConfig();
    if (!apiKey) return json({ ok: false, error: 'LLM_API_KEY 未配置' }, 500);

    const resp = await fetch(apiBase, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: `请解读以下竞赛要求文本：\n\n${text}` },
        ],
        temperature: 0.2,
        max_tokens: 4096,
        response_format: { type: 'json_object' },
      }),
      signal: AbortSignal.timeout(75000),
    });
    if (!resp.ok) {
      const t = await resp.text();
      // response_format 不被支持时降级：去掉该参数重试一次
      if (resp.status === 400 && /response_format|json_object/i.test(t)) {
        const retry = await fetch(apiBase, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
          body: JSON.stringify({
            model,
            messages: [
              { role: 'system', content: SYSTEM_PROMPT },
              { role: 'user', content: `请解读以下竞赛要求文本，只输出JSON：\n\n${text}` },
            ],
            temperature: 0.2, max_tokens: 4096,
          }),
          signal: AbortSignal.timeout(75000),
        });
        if (!retry.ok) return json({ ok: false, error: `LLM API ${retry.status}: ${(await retry.text()).slice(0, 200)}` }, 502);
        const j = await retry.json();
        return parseAndReturn(j);
      }
      return json({ ok: false, error: `LLM API ${resp.status}: ${t.slice(0, 200)}` }, 502);
    }
    const j = await resp.json();
    return parseAndReturn(j);
  } catch (e: any) {
    return json({ ok: false, error: String((e && e.message) || e) }, 500);
  }
});

function parseAndReturn(j: any) {
  const content = j?.choices?.[0]?.message?.content;
  if (!content) return json({ ok: false, error: 'LLM 返回内容为空' }, 502);
  let parsed: any;
  try {
    let s = String(content).trim();
    if (s.startsWith('```')) s = s.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    parsed = JSON.parse(s);
  } catch {
    return json({ ok: false, error: 'LLM 输出非合法 JSON', raw: String(content).slice(0, 500) }, 502);
  }
  return json({ ok: true, source: 'llm', model: parsed._model || undefined, data: parsed });
}
