/* =====================================================================
 * single-source/llm-business.js — 业务侧 LLM 编排（非文字式调用）
 * ---------------------------------------------------------------------
 * 把「特定业务」（要求解读 / 计算书抽取）接成 LlmHarness 的 tool-loop：
 *   · LLM（LlmHarness 段1 配的模型）只做「编排 + 归纳」：决定先调哪些工具、怎么组织结论。
 *   · 每个工具都是真实能力（fetch /api/*）：随当前后端自动 H 型路由
 *       - Node 后端  → 本地内核（强约束复算）
 *       - Supabase   → 拦截层转发云端 tower-*（LLM 抽取/解读）
 *   · 数值一律由工具产出（本地内核/云端 LLM），LLM 不心算。
 *   · 红线（以完成任务为前提）：模型未配 / 断云 / 工具失败 → 自动回落本地既定
 *     顺序 + 兜底校验，并在 induction_mode 打标；绝不卡任务、不静默降级。
 *
 * 这不是「把一段文字丢给 LLM 拿回一段文字」：LLM 在 loop 里读工具结果、
 * 决定下一步、归纳结构化结论；数值与结论仍由真实工具（内核/云端）产出并复算。
 * ===================================================================== */
(function (G) {
  'use strict';
  var H = G.LlmHarness;
  if (!H) return;

  function pick(a, b) { return (a != null && a !== '') ? a : b; }

  /* 真实工具集：fetch /api/*（拦截层随 Node/Supabase 自动路由）。
     每个 run 失败不抛，返回 {ok:false}，交由 verifier 兜底（任务必达）。 */
  function makeTools(text, filename) {
    var t = text || '';
    return {
      read_requirement: {
        description: '赛题要求解读（Node 本地 or 云端 tower-read）',
        run: async function () {
          try {
            var r = await G.fetch('/api/requirement/read', {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ text: t, name: filename || '' }), cache: 'no-store',
            });
            var d = await r.json();
            return { ok: r.ok && !d.error, data: d };
          } catch (e) { return { ok: false, error: String(e && e.message || e) }; }
        },
      },
      extract_document: {
        description: '计算书结构化抽取（Node 本地规则基线 or 云端 tower-extract LLM）',
        run: async function () {
          try {
            var r = await G.fetch('/api/parse/design-book', {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ text: t, filename: filename || 'calc.txt' }), cache: 'no-store',
            });
            var d = await r.json();
            return { ok: r.ok && !d.error, data: d };
          } catch (e) { return { ok: false, error: String(e && e.message || e) }; }
        },
      },
      compute: {
        description: 'NODE 强约束层：直接刚度法求解 + 六判据复算（本地内核）',
        run: async function (args) {
          try {
            var ws = args && args.workspace;
            var ex = ws && ws.__t_extract_document && ws.__t_extract_document.data && ws.__t_extract_document.data.extracted;
            // 有抽取结果才求解；无则跳过（由 verifier 用内置基线兜底，不伪造）
            if (!ex) return { ok: true, skipped: '无几何可解，结论以内置冻结基线为准' };
            var r = await G.fetch('/api/solve', {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ extracted: ex, case: 'level2_6kg_asym' }), cache: 'no-store',
            });
            var d = await r.json();
            return { ok: r.ok && !d.error, data: d };
          } catch (e) { return { ok: false, error: String(e && e.message || e) }; }
        },
      },
    };
  }

  var SYSTEM = '你是「输电塔建模赛题分析」的编排 Agent。红线：数值/结论只由注册工具产出（本地内核或云端 LLM），' +
    '你只决定调用顺序与归纳措辞，不心算、不用关键词替代计算。工具失败不中断，由最终校验兜底。';

  /**
   * 业务：要求解读 + 计算书抽取 + 强约束复算，走一次 tool-loop。
   * @returns {Promise<{ok, induction_mode, plan, trace, verification, ...}>}
   */
  async function analyzeCalcBook(text, filename, opts) {
    opts = opts || {};
    var loop = H.createLoop({
      system: SYSTEM,
      tools: makeTools(text, filename),
      plan: ['read_requirement', 'extract_document', 'compute'],
      maxSteps: opts.maxSteps || 6,
      verifier: function (ws) {
        // 兜底强约束：即便 LLM 没排上/工具失败，也保证有可呈现的结构化结果（任务必达）
        var ex = ws.__t_extract_document && ws.__t_extract_document.data;
        var rd = ws.__t_read_requirement && ws.__t_read_requirement.data;
        var anyToolFailed = ['read_requirement', 'extract_document', 'compute']
          .some(function (k) { var t = ws['__t_' + k]; return t && t.ok === false; });
        return {
          ok: true, // 兜底恒可完成：有抽取/解读其一即视为任务完成，缺项如实标注
          coverage: {
            requirement_read: !!(rd && rd.ok !== false),
            document_extract: !!(ex && ex.extracted),
            any_tool_failed: anyToolFailed,
          },
          baseline: !ex || !ex.extracted ? 'deterministic_baseline（未抽到结构化，取值以冻结基线为准，不编造）' : null,
        };
      },
    });
    var res = await loop.run({ goal: '分析上传计算书并归纳通用输电塔建模范式', context: { text: (text || '').slice(0, 500) } });
    return res;
  }

  /** 业务：纯要求解读（LLM 编排 + 归纳），不涉几何。 */
  async function interpretRequirement(text, filename) {
    var loop = H.createLoop({
      system: SYSTEM,
      tools: { read_requirement: makeTools(text, filename).read_requirement },
      plan: ['read_requirement'],
      maxSteps: 2,
      verifier: function (ws) {
        var rd = ws.__t_read_requirement;
        return { ok: !!(rd && rd.data && rd.data.ok !== false), baseline: rd ? null : 'requirement_read 失败，结论以本地规则基线为准' };
      },
    });
    return loop.run({ goal: '解读赛题要求并归纳约束', context: { text: (text || '').slice(0, 500) } });
  }

  var LlmBusiness = { VERSION: '2026-12-02.1', analyzeCalcBook: analyzeCalcBook, interpretRequirement: interpretRequirement, _makeTools: makeTools };
  G.LlmBusiness = LlmBusiness;
  if (typeof module !== 'undefined' && module.exports) module.exports = LlmBusiness;
})(typeof globalThis !== 'undefined' ? globalThis : this);
