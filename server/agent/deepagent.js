/* =====================================================================
 * server/agent/deepagent.js — 通用 Agent 编排（参考 DeepAgents 的简单应用）
 * ---------------------------------------------------------------------
 * 借鉴 DeepAgents 简单应用的四个要素，但保持通用、零第三方依赖、
 * 不绑定任何框架或模型实现：
 *   ① 一份明确的 system prompt（角色 + 边界 + 红线）
 *   ② 计划工具 write_todos（先列步骤再执行，可回看进度）
 *   ③ 可插拔工具注册表 tools（每个工具都是真实 Node 函数）
 *   ④ 循环：计划 → 行动 → 观察 → 校验 → 收敛，全程留 trace
 *   ⑤ 轻量内置工作区（读写中间产物，类比 DeepAgents 的 filesystem）
 *
 * 关键约束：工具只能是 Node 侧真实函数；模型只负责「选哪个工具、
 * 怎么组织措辞」，不得自己算数值。最终校验交给 constraint.js 强约束层。
 * ===================================================================== */
'use strict';
const modelProvider = require('./model-provider.js');

const VERSION = '2026-11-29.1';

const DEFAULT_SYSTEM = [
  '你是「输电塔建模赛题计算书分析」的编排 Agent，运行在本地 NODE 服务端。',
  '',
  '红线：',
  '· 应用整体是壳子，NODE 计算是强约束层。你只负责规划步骤、选择工具、组织措辞。',
  '· 任何尺寸、数量、重量、判据结论，都必须由注册工具调用真实 Node 内核算出；',
  '  不允许自己心算、不允许用正则/关键词/文本相似度代替计算。',
  '· 模型未配置时，工具链照常完整执行，只是归纳走确定性基线并如实标注。',
  '· 不要求用户逐项列出任何内容；名称项集合由工具从内置赛题自行归纳。',
].join('\n');

function nowMs(a) { return Math.round(Number(process.hrtime.bigint() - a) / 1e4) / 100; }
function start() { return process.hrtime.bigint(); }

/**
 * 创建 Agent。
 * @param {Object} opt
 *   system     {string}  系统提示
 *   tools      {Object}  {name:{description, run:async(args, workspace)=>any}}
 *   verifier   {function(workspace)=>any}  最终强约束校验
 *   plan       {string[]} 默认计划（工具名序列，模型不可用时使用）
 *   maxSteps   {number}
 */
function createAgent(opt) {
  opt = opt || {};
  const system = opt.system || DEFAULT_SYSTEM;
  const tools = opt.tools || {};
  const verifier = typeof opt.verifier === 'function' ? opt.verifier : null;
  const defaultPlan = Array.isArray(opt.plan) ? opt.plan.slice() : Object.keys(tools);
  const maxSteps = opt.maxSteps || 12;
  const replanOnError = opt.replanOnError !== false; // 工具失败时是否触发执行中重规划（默认开）

  /** 计划阶段：模型可用则让它列 todos，否则用默认计划（Node 侧确定，不伪造）。 */
  async function plan(goal, context) {
    if (modelProvider.configured()) {
      const names = Object.keys(tools);
      const r = await modelProvider.chat([
        { role: 'system', content: system },
        { role: 'user', content: [
          '目标：' + goal,
          '可用工具（只能从中选）：' + names.join(', '),
          '请输出严格 JSON：{"todos":["工具名",...],"reason":"一句话"}。不要输出其它文字。',
          '上下文摘要：' + JSON.stringify(context || {}).slice(0, 4000),
        ].join('\n') },
      ], { response_format: { type: 'json_object' }, temperature: 0, timeout_ms: 20000 });
      if (r.ok) {
        try {
          const j = JSON.parse(r.content);
          const todos = (j.todos || []).map(String).filter(n => tools[n]);
          if (todos.length) return { todos, source: 'model', reason: j.reason || '', model: r.model };
        } catch { /* 落到默认计划 */ }
      }
    }
    return { todos: defaultPlan.slice(0, maxSteps), source: 'node_default', reason: '模型未配置或未返回合法计划；按 Node 侧既定顺序执行真实函数链', model: null };
  }

  /** 执行单个工具并留 trace。 */
  async function act(name, args, workspace, step) {
    const a = start();
    if (!tools[name]) return { step, tool: name, ok: false, error: '未注册的工具', ms: 0 };
    try {
      const out = await tools[name].run(args || {}, workspace);
      return { step, tool: name, ok: out && out.ok !== false, ms: nowMs(a), summary: summarize(name, out), error: out && out.error ? out.error : null };
    } catch (e) {
      return { step, tool: name, ok: false, ms: nowMs(a), error: e.message };
    }
  }

  function summarize(name, out) {
    if (!out || typeof out !== 'object') return String(out || '').slice(0, 160);
    const keys = Object.keys(out).slice(0, 8).join(',');
    return name + ' → ' + keys;
  }

  /** 执行中重规划：某工具失败时让 LLM 看已有 trace 重排剩余步骤（官方 agent loop 的 replan 环节）。
   *  模型不可用 / 断云 / 解析失败 → 返回 null，调用方按既定顺序继续（兜底，任务必达）。 */
  async function replan(goal, context, trace, done) {
    if (!modelProvider.configured()) return null;
    const pending = Object.keys(tools).filter((n) => !done[n]);
    if (!pending.length) return null;
    const r = await modelProvider.chat([
      { role: 'system', content: system },
      { role: 'user', content: [
        '已执行步骤与结果：' + trace.slice(-6).map((x) => x.tool + ' → ' + (x.ok ? 'ok' : (x.error || 'fail'))).join('; '),
        '剩余可用工具：' + pending.join(', '),
        '目标：' + goal,
        '请判断是否需调整后续步骤（如某工具失败改用替代工具）。输出严格 JSON：{"todos":["后续工具名",...],"reason":"一句话"}。无需调整则 {"todos":[]}',
      ].join('\n') },
    ], { response_format: { type: 'json_object' }, temperature: 0, timeout_ms: 20000 });
    if (r.ok) {
      try {
        const j = JSON.parse(r.content);
        const todos = (j.todos || []).map(String).filter((n) => tools[n]);
        if (todos.length) return { todos: todos, model: r.model, reason: j.reason || '' };
      } catch (e) { /* 解析失败 → 不重规划 */ }
    }
    return null;
  }

  /**
   * 主循环（执行 → 观察 → 按需重规划 → 校验 → 收敛）。
   * @param {Object} input {goal, context, args}
   */
  async function run(input) {
    input = input || {};
    const goal = input.goal || '分析计算书并归纳通用输电塔建模赛题范式';
    const workspace = Object.create(null);
    const t = start();
    const p = await plan(goal, input.context);
    const trace = [];
    const done = Object.create(null);
    let remaining = p.todos.slice(0, maxSteps);
    let stepsRun = 0;
    let planMeta = p;
    /* 执行 → 观察 → 按需重规划（官方 agent loop 的 replan 环节）：
       某工具失败时让 LLM 看已有 trace 重排剩余步骤；LLM 不可用则按既定顺序继续，任务必达。 */
    while (remaining.length && stepsRun < maxSteps) {
      const name = remaining.shift();
      if (done[name]) continue;
      stepsRun++;
      const args = Object.assign({}, input.args || {}, { workspace, goal, step: stepsRun });
      const rec = await act(name, args, workspace, stepsRun);
      trace.push(rec);
      workspace['step_' + stepsRun + '_' + name] = rec;
      done[name] = true;
      if (rec.ok === false && replanOnError && stepsRun < maxSteps && remaining.length) {
        const rp = await replan(goal, input.context, trace, done);
        if (rp && rp.todos.length) {
          remaining = rp.todos.filter((n) => !done[n]);
          planMeta = { todos: remaining, source: 'replanned', reason: rp.reason || '', model: rp.model };
        }
        /* rp 为空（LLM 不可用/断云）→ remaining 保持既定顺序继续，不中断 */
      }
    }
    let verification = null;
    if (verifier) {
      const v = await verifier(workspace);
      verification = v;
      trace.push({ step: stepsRun + 1, tool: 'verify', ok: v && v.ok !== false, ms: 0, summary: 'NODE 强约束层校验' });
    }
    const okAll = verification ? verification.ok !== false : trace.every(x => x.ok);
    let induction_mode;
    if (planMeta.source === 'replanned') induction_mode = 'llm_replanned';
    else if (planMeta.source === 'model') induction_mode = 'llm_planned';
    else induction_mode = okAll ? 'deterministic_baseline' : 'model_failed_deterministic_baseline';
    return {
      ok: okAll,
      goal, system,
      plan: { todos: p.todos, source: planMeta.source, reason: planMeta.reason || p.reason, model: planMeta.model || p.model, replanned: planMeta.source === 'replanned' },
      trace,
      workspace,
      verification,
      induction_mode,
      elapsed_ms: nowMs(t),
      orchestration: 'plan → act(真实 Node 函数) → observe → replan(按需) → verify → 收敛（纯 Node 零依赖）',
    };
  }

  /** 子任务：在同一工具注册表下以子目标再跑一轮（对应 DeepAgents 的 subagent）。 */
  async function subgoal(goal, args) { return run({ goal, args, context: {} }); }

  return { VERSION, system, tools, plan, act, run, subgoal, maxSteps };
}

module.exports = { VERSION, DEFAULT_SYSTEM, createAgent };
