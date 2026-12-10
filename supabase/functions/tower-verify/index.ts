// tower-verify — 结构健全性 + LLM 主张核验 Agent（Supabase Edge Function / Deno）
// Node 侧 verify（constraint.enforce）的云端镜像：云端做「结构拓扑体检 + LLM 主张一致性核验」。
// 分工（以完成任务为前提）：数值求解/六判据最终一律以 Node 强约束层实算为准；
//   云端 verify 只给「结构是否健全 + LLM 主张是否被结构证据支持」的体检结论，供上层择优/回落。
// 红线：LLM 不可用 → 结构体检仍照常返回（不依赖 LLM），主张核验缺省为 undecidable，绝不伪造通过。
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

/* 轻量拓扑体检（与 tower-solve 同源思路，独立一份避免跨目录 import）：悬空/固定点/连通性 */
function topologyCheck(nodes: any[], bars: any[]) {
  const N = Array.isArray(nodes) ? nodes : [];
  const B = Array.isArray(bars) ? bars : [];
  const out = { ok: true, counts: { nodes: N.length, bars: B.length, fixed: 0, components: 0 },
    dangling: [] as string[], disconnected: [] as string[], singular: false, note: '' };
  if (N.length < 2) { out.ok = false; out.note = '节点不足 2 个。'; return out; }
  const ids = new Set(N.map((n) => String(n.id)));
  const fixedSet = new Set((N.filter((n) => n.fixed).map((n) => String(n.id))));
  out.counts.fixed = fixedSet.size;
  const adj: Record<string, string[]> = {};
  N.forEach((n) => (adj[String(n.id)] = []));
  B.forEach((b) => { const a = String(b.n1), c = String(b.n2); if (!ids.has(a) || !ids.has(c)) return; adj[a].push(c); adj[c].push(a); });
  N.forEach((n) => { const id = String(n.id); if ((adj[id] || []).length === 1 && !fixedSet.has(id)) out.dangling.push(id); });
  const seen: Record<string, boolean> = {}; let comp = 0;
  N.forEach((n) => {
    const r = String(n.id); if (seen[r]) return;
    const q = [r]; seen[r] = true; let size = 0;
    while (q.length) { const u = q.shift()!; size++; (adj[u] || []).forEach((v) => { if (!seen[v]) { seen[v] = true; q.push(v); } }); }
    comp++; if (size < N.length) out.disconnected.push(r);
  });
  out.counts.components = comp;
  if (out.dangling.length || comp > 1) { out.ok = false; out.note = '拓扑异常（悬空/不连通）。'; return out; }
  if (fixedSet.size < 3) { out.singular = true; out.ok = false; out.note = '固定点 < 3，刚度矩阵奇异。'; return out; }
  out.note = '拓扑体检通过。';
  return out;
}

const CLAIM_PROMPT = `你是结构复核员。给你一段结构摘要与「LLM 主张」（若干键值），逐条判断该主张是否被结构证据支持。
只输出 JSON（不要围栏/解释）：
{ "claims": [ { "id":"主张id", "status":"confirmed | corrected | undecidable", "note":"一句话理由（corrected 给修正值，undecidable 说明缺什么证据）" } ],
  "summary":"一句话总评" }
铁律：数值必须能被结构证据支持才 confirmed；对不上给 corrected+修正值；证据不足一律 undecidable，不许猜。只输出 JSON 本身。`;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method === 'GET') return json({ ok: true, service: 'tower-verify', engine: 'deno+llm',
    note: 'POST {structure:{nodes,bars}, llm_claims?:{id:value}}；结构体检(不依赖LLM)+主张核验(LLM)，最终数值以 Node 实算为准' });
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);

  try {
    const body = await req.json();
    const s = body.structure || {};
    const topo = topologyCheck(s.nodes || [], s.bars || []);

    // 结构体检永远返回（不依赖 LLM）——守住「任务必达」
    const claims = body.llm_claims && typeof body.llm_claims === 'object' ? body.llm_claims : null;
    let claimCheck: any = { ok: true, claims: [], summary: '未提供 LLM 主张，跳过核验（结构体检仍有效）' };
    if (claims && Object.keys(claims).length) {
      const { apiBase, apiKey, model } = await getLLMConfig();
      if (!apiKey) {
        claimCheck = { ok: false, code: 'LLM_KEY_MISSING', claims: Object.keys(claims).map((id) => ({ id, status: 'undecidable', note: 'LLM 未配置，主张未核验（以 Node 实算为准）' })), summary: 'LLM 未配置，主张全部 undecidable' };
      } else {
        try {
          const userContent = '结构摘要：\n' + JSON.stringify({ node_count: topo.counts.nodes, bar_count: topo.counts.bars, fixed: topo.counts.fixed, topology_note: topo.note }).slice(0, 3000) +
            '\n\nLLM 主张：\n' + JSON.stringify(claims).slice(0, 6000);
          const resp = await fetch(apiBase, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
            body: JSON.stringify({ model, messages: [{ role: 'system', content: CLAIM_PROMPT }, { role: 'user', content: userContent }], temperature: 0.1, max_tokens: 2048, response_format: { type: 'json_object' } }),
            signal: AbortSignal.timeout(60000),
          });
          const j = await resp.json().catch(() => null);
          const content = j?.choices?.[0]?.message?.content;
          if (!resp.ok || !content) {
            claimCheck = { ok: false, code: 'LLM_VERIFY_FAILED', claims: Object.keys(claims).map((id) => ({ id, status: 'undecidable', note: 'LLM 核验失败，主张未核验（以 Node 实算为准）' })), summary: 'LLM 核验失败，主张全部 undecidable' };
          } else {
            let parsed: any;
            try { let str = String(content).trim(); if (str.startsWith('```')) str = str.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''); parsed = JSON.parse(str); }
            catch { claimCheck = { ok: false, code: 'LLM_BAD_JSON', claims: Object.keys(claims).map((id) => ({ id, status: 'undecidable', note: 'LLM 输出非 JSON，主张未核验' })), summary: 'LLM 输出不可解析，主张全部 undecidable' }; parsed = null; }
            if (parsed) claimCheck = { ok: true, claims: Array.isArray(parsed.claims) ? parsed.claims : [], summary: parsed.summary || '', model };
          }
        } catch (e: any) {
          claimCheck = { ok: false, code: 'LLM_UNREACHABLE', claims: Object.keys(claims).map((id) => ({ id, status: 'undecidable', note: 'LLM 不可达，主张未核验（以 Node 实算为准）' })), summary: 'LLM 不可达，主张全部 undecidable' };
        }
      }
    }

    return json({
      ok: true,
      engine: 'deno+llm',
      data: {
        topology: topo,
        claims_verification: claimCheck,
        note: '云端 verify 只做结构体检 + 主张核验；数值结论最终一律以 Node 强约束层实算为准。',
      },
    }, topo.ok ? 200 : 200);
  } catch (e: any) {
    return json({ ok: false, code: 'VERIFY_ERROR', error: String((e && e.message) || e) }, 500);
  }
});
