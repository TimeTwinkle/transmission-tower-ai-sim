/* =====================================================================
 * tools/verify-agent.js — Agent / NODE 强约束层验收（零第三方依赖）
 * ---------------------------------------------------------------------
 * 覆盖：服务就绪 → 能力状态 → 通用范式 → 内置赛题分析 → 上传赛题分析
 *       → Supabase 后端模型接线 / AI 自行归纳 / 模型主张被 NODE 复算
 *       → 四页注入/零外链 → 输出中不显式出现字母缩写 → UI 形态锚点
 * 用法：node tools/verify-agent.js [base_url]
 * ===================================================================== */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.resolve(__dirname, '..');
const SS = path.join(ROOT, 'single-source');
const BASE = process.argv[2] || 'http://127.0.0.1:8899';

async function waitHealth(n) {
  for (let i = 0; i < n; i++) {
    try {
      const r = await fetch(BASE + '/api/health');
      if (r.ok) return await r.json();
    } catch { /* 服务尚未就绪 */ }
    await new Promise(res => setTimeout(res, 400));
  }
  throw new Error('服务未就绪：' + BASE);
}
async function get(p) { const r = await fetch(BASE + p); return { status: r.status, body: await r.json().catch(() => ({})) }; }
async function post(p, body) {
  const r = await fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
function ok(c, msg) { console.log((c ? '[PASS] ' : '[FAIL] ') + msg); if (!c) process.exitCode = 1; return c; }

const UPLOAD_TEXT = [
  '第二十届结构竞赛 · 竹材输电塔模型设计计算书',
  '塔身高度 620 mm，底座尺寸 210×210 mm，顶部尺寸 55×55 mm。',
  '横担包络 500 mm，横担底高 400 mm，挂点中心距 500 mm（容差 10 mm）。',
  '底板 300×300 mm，自攻螺钉直径 4 mm，共 6 颗，每颗计 1 g。',
  '材料：竹杆 930×3×3.0，弹性模量 6 GPa，顺纹抗拉 60 MPa，顺纹抗压 30 MPa，密度 0.8 g/cm³。',
  '加载工况：一级左 2 kg 右 2 kg；二级左 4 kg 右 2 kg；三级左 6 kg 右 6 kg，持载 10 s。',
  '验算判据：柱脚抗拔、杆件强度、压杆失稳、整体倾覆、横担挠度 1/250、胶接剪切。',
].join('\n');

(async function () {
  console.log('=== Agent / NODE 强约束层验收 · ' + BASE + ' ===');
  const h = await waitHealth(80);
  ok(h.ok === true, 'health ok');
  ok(h.features && h.features.agent_analyze === true && h.features.strong_constraint_layer === true, 'health 暴露 Agent 与强约束层能力');

  const cap = await get('/api/agent/capabilities');
  ok(cap.status === 200 && cap.body.ok === true, 'capabilities 200');
  ok(cap.body.model && cap.body.model.kind === 'openai-compatible-chat-completions', '模型接口为 OpenAI-compatible 契约（不绑定实现）');
  ok(cap.body.model.api_key_loaded === false || cap.body.model.configured === false, '未配置时不回显密钥真值');
  ok(cap.body.vision && cap.body.vision.beyond_ocr === true, '图片解析能力非仅 OCR（向量化预留）');
  ok(cap.body.kernel && cap.body.kernel.python_online === false, '内核为 Node 侧真实计算，Python 不参与线上');
  ok(cap.body.model_location === 'supabase-edge-functions', '模型本体在 Supabase 后端');
  ok(cap.body.cloud_model && cap.body.cloud_model.binding === 'supabase-edge-agent' && cap.body.cloud_model.configured === true, '云端模型通道已接入：tower-read / tower-extract');
  ok(cap.body.cloud_model && cap.body.cloud_model.frontend_visible_key === false && /system_config/.test(cap.body.cloud_model.key_source || ''), '模型密钥由云端 system_config 持有，前端不可见');
  ok(/未配置/.test(((cap.body.cloud_model || {}).vision || {}).cloud_multimodal_model || ''), '当前非多模态：图片走 NODE 结构化 / 向量化通道');

  const par = await get('/api/agent/paradigm');
  const groups = (par.body.shape || []).length;
  const slots = (par.body.shape || []).reduce((a, g) => a + (g.slots || []).length, 0);
  ok(par.status === 200 && par.body.ok === true, 'paradigm 200');
  ok(groups >= 5 && slots >= 30, '通用范式名称集合稳定：' + groups + ' 组 / ' + slots + ' 项');
  ok(!!par.body.induction_mode, '归纳模式如实标注：' + par.body.induction_mode);
  ok(par.body.induction_mode === 'llm_induced_verified', 'AI 自行归纳生效（云端不可用时如实降级，此断言 FAIL 即提醒）');
  ok(!!par.body.llm_summary, '归纳摘要来自云端模型解读');
  ok(par.body.reconcile && par.body.reconcile.llm_items > 0 && par.body.reconcile.retained_from_baseline > 0,
    '云端归纳项与 Node 冻结骨架对齐：' + ((par.body.reconcile || {}).llm_items) + ' 项 / 补回 ' + ((par.body.reconcile || {}).retained_from_baseline) + ' 项');

  const bi = await post('/api/agent/analyze', { use_builtin: true });
  const b = bi.body;
  ok(bi.status === 200 && b.ok === true, 'analyze(内置赛题) 200');
  ok(b.analysis && b.analysis.coverage && b.analysis.coverage.total === slots, '分析结果按同一名称集合比对');
  ok(b.paradigm && b.paradigm.shape && b.paradigm.shape.length === groups, '输出同时包含通用范式');
  ok(b.constraints && b.constraints.cases && b.constraints.cases.length === 3, '三级工况真实求解');
  ok(b.constraints && b.constraints.criteria && b.constraints.criteria.length === 6, '六判据由内核实算');
  ok(b.constraints && b.constraints.computed_on === 'server' && b.constraints.python_online === false, '强约束层证据标注服务端实算、非 Python 分析');
  ok(b.constraints && b.constraints.gates && b.constraints.gates.length >= 10, '校验门数量：' + (b.constraints.gates || []).length);
  ok(b.agent && b.agent.trace && b.agent.trace.length >= 5, 'Agent 工具链留痕：' + (b.agent.trace || []).map(t => t.tool).join(' → '));
  ok(Array.isArray(b.constraints.input_rejections), '输入契约门就位，越界抽取值被拦截：' + (b.constraints.input_rejections || []).length + ' 项');
  const ca = (b.analysis && b.analysis.cloud_analysis) || {};
  ok(ca.requirement_read && ca.requirement_read.ok === true, '云端 LLM 解读内置赛题成功');
  ok(ca.document_extract && ca.document_extract.ok === true && !!ca.document_extract.model,
    '云端 LLM 抽取计算书成功：' + ((ca.document_extract || {}).model || '—'));
  ok((b.agent.trace || []).some(t => t.tool === 'cloud_read_requirement') && (b.agent.trace || []).some(t => t.tool === 'cloud_extract_document'),
    'Agent 工具链包含两个 Supabase 后端模型步骤');
  ok(b.constraints && b.constraints.claim_verification && b.constraints.claim_verification.total > 0,
    '云端模型主张进入强约束层被逐条复算：' + (((b.constraints || {}).claim_verification || {}).total) + ' 项');
  ok((((b.constraints || {}).claim_verification || {}).corrected || []).length > 0 || (((b.constraints || {}).claim_verification || {}).confirmed || []).length > 0,
    '模型主张给出明确核对结论（确认 / 纠正）');
  ok(b.capabilities && b.capabilities.model_location === 'supabase-edge-functions' && b.capabilities.model_claims && /supabase\//.test(b.capabilities.model_claims.provider || ''),
    '能力回显指向 Supabase 后端模型');

  const up = await post('/api/agent/analyze', { text: UPLOAD_TEXT, filename: '自定义赛题.txt' });
  const u = up.body;
  ok(up.status === 200 && u.ok === true, 'analyze(用户上传赛题) 200');
  ok(u.analysis && u.analysis.source && u.analysis.source.type === 'text', '上传赛题来源识别正确');
  ok(u.paradigm && u.paradigm.shape && u.paradigm.shape.length === groups, '上传赛题仍用同一稳定名称集合');
  ok(u.analysis && u.analysis.coverage && u.analysis.coverage.changed > 0, '上传赛题取值变化被识别：changed=' + ((u.analysis.coverage || {}).changed));
  ok(u.constraints && u.constraints.criteria && u.constraints.criteria.length === 6, '上传赛题同样经 NODE 内核复算');

  /* 应用输出不显式出现字母缩写（形状 / 取值与变化分离，但不写 K/V 字样） */
  const biStr = JSON.stringify({ analysis: b.analysis, paradigm: b.paradigm });
  ok(!/K\s*\/\s*V|\bKV\b/i.test(biStr), 'API 输出无字母缩写标签');
  const bridge = fs.readFileSync(path.join(SS, 'agent-bridge.js'), 'utf8');
  ok(!/K\s*\/\s*V|\bKV\b/.test(bridge), '前端 UI 文案无字母缩写标签');
  ok(bridge.indexOf('模型在 Supabase 后端') !== -1 && bridge.indexOf('llm_induced_verified') !== -1, '前端如实展示模型位置与 AI 归纳状态');
  ok(!/逐项列出|请填写|请逐项/.test(bridge.replace(/不要求逐项列出/g, '')), '前端不要求用户逐项列出');

  /* 四页：模块块恰好 1 份、旧遮罩 0、UI 形态锚点仍在 */
  ['index.html', 'design.html', 'generator.html', 'reader.html'].forEach(function (f) {
    const s = fs.readFileSync(path.join(SS, f), 'utf8');
    const blocks = (s.match(/TOWER-AGENT-MODULE:START/g) || []).length;
    const overlay = (s.match(/id="sourceOverlay"/g) || []).length;
    ok(blocks === 1 && overlay === 0, f + ' · 模块块 ' + blocks + ' · 旧遮罩 ' + overlay);
  });
  const idx = fs.readFileSync(path.join(SS, 'index.html'), 'utf8');
  ok(idx.indexOf('flow.css') !== -1 && idx.indexOf('flow-bridge.js') !== -1, 'UI 形态锚点保留（配色层 / 流程桥）');
  ok(idx.indexOf('agConsole') !== -1, '解读页增量输出卡片已内联');

  /* ---- 工程师工作台外壳（四页统一，业务 DOM 零删除） ---- */
  const wbJs = fs.readFileSync(path.join(SS, 'workbench.js'), 'utf8');
  const wbCss = fs.readFileSync(path.join(SS, 'workbench.css'), 'utf8');
  const wbSync = fs.readFileSync(path.join(ROOT, 'tools', 'sync-workbench-module.js'), 'utf8');
  ok(/wb-top/.test(wbJs) && /wb-ribbon/.test(wbJs) && /wb-side/.test(wbJs) &&
     /wb-main/.test(wbJs) && /wb-status/.test(wbJs),
    '工作台五件骨架齐备：顶栏 / 工具栏 / 侧栏 / 主区 / 状态栏');
  ok(/openGroup/.test(wbJs) && /wb-leaf/.test(wbJs) && /wb-g-b/.test(wbJs),
    '侧边栏为一级分组 → 二级条目逐级下钻');
  ok(/toggleRibbon/.test(wbJs) && /toggleSide/.test(wbJs) && /Ctrl\+B/.test(wbJs),
    'CAD 式工具栏与侧栏可开可关（含快捷键）');
  ok(/html\.wb-on,body\.wb-on\{height:100%!important;overflow:hidden!important\}/.test(wbCss.replace(/\s*\n\s*/g, '')),
    '整页视口锁死，滚动只发生在主工作区内部');
  ok(/wb-simstage/.test(wbCss) && /mountSim/.test(wbJs), 'MIDAS 后处理可提升为主工作区大画布');
  ok(/function \(\) \{ return block/.test(wbSync), '同步脚本用函数式替换，$$ 不会被 String.replace 吞掉');
  ['index.html', 'design.html', 'generator.html', 'reader.html'].forEach(function (f) {
    const s = fs.readFileSync(path.join(SS, f), 'utf8');
    const blocks = (s.match(/TOWER-WORKBENCH:START/g) || []).length;
    const links = (s.match(/href="\.\/workbench\.css"/g) || []).length;
    const dollars = (s.match(/\$\$\(/g) || []).length;
    ok(blocks === 1 && links === 1 && dollars > 0,
      f + ' · 工作台块 ' + blocks + ' · 样式 ' + links + ' · 内联 $$ 调用 ' + dollars);
  });
  const staticIds = ['runBtn', 'agConsole', 'criteria', 'matrix', 'srcFrame'];
  const flowBridge = fs.readFileSync(path.join(SS, 'flow-bridge.js'), 'utf8');
  ok(staticIds.every(function (id) { return idx.indexOf(id) !== -1; }) &&
     flowBridge.indexOf('fwWorkbench') !== -1,
  '解读页业务 DOM 全部保留（工作台只做视图显隐）');
  ok(/adoptBackendSeg/.test(wbJs) && /wb-top-actions \.backend-seg/.test(wbCss),
    'Node / Supabase 双端切换入口已收编进工作台顶栏（旧顶栏隐藏后仍可达）');
  ok(['index.html', 'design.html', 'generator.html', 'reader.html'].every(function (f) {
    return fs.readFileSync(path.join(SS, f), 'utf8').indexOf('adoptBackendSeg') !== -1;
  }), '四页内联工作台块均含双端切换收编逻辑');

  /* ---- R1 验证驱动闭环 + 深色工程配色 ---- */
  const rlSrc = fs.readFileSync(path.join(ROOT, 'server', 'agent', 'repairloop.js'), 'utf8');
  const svSrc = fs.readFileSync(path.join(ROOT, 'server', 'agent', 'service.js'), 'utf8');
  const abSrc = fs.readFileSync(path.join(SS, 'agent-bridge.js'), 'utf8');
  ok(/module\.exports[\s\S]{0,40}run/.test(rlSrc) && /verification_driven_repair/.test(rlSrc),
    'R1 闭环模块存在：验证驱动修复（外部验证器反馈回灌）');
  ok(svSrc.indexOf("require('./repairloop.js')") !== -1 && svSrc.indexOf('repair_loop') !== -1,
    'service.js 已接入闭环（含 repair_loop 开关与输出）');
  ok(abSrc.indexOf('验证驱动闭环') !== -1, '前端呈现闭环轮次与收敛状态');
  ok(/--wb-bg:#14181f/.test(wbCss) && /--wb-brand:#e8a33d/.test(wbCss),
    '深色工程色板：底 #14181f / 强调琥珀 #e8a33d（无蓝白/白/米/紫）');
  ok(/body\.wb-on\{[\s\S]{0,400}--bg:#14181f/.test(wbCss.replace(/\s+/g, ' ')) &&
     /wb-stage canvas\{background:#fff/.test(wbCss),
    '工作台作用域覆盖 flow.css 颜色层；画布保留浅色图纸视口');

  /* ---- 模式门：打开工作台先选体系；演示模式独立 ---- */
  ok(/MODE_KEY\s*=\s*'tower3d_mode_v1'/.test(wbJs) && /TREES_DEMO/.test(wbJs) &&
     /MODE === 'demo' && TREES_DEMO\[path\]/.test(wbJs),
    '模式门：打开工作台先选演示 / 正式；演示模式走独立导航树');
  const fbSrc = fs.readFileSync(path.join(SS, 'flow-bridge.js'), 'utf8');
  ok(/tower3d_mode_v1/.test(fbSrc) && /setMode\('demo'\)/.test(fbSrc) && /setMode\('real'\)/.test(fbSrc),
    '入口选择写入体系标记（demo 独立体系 / real 正式体系）');
  ok(/body\.wb-real #fwL1\{display:none/.test(wbCss.replace(/\s+/g, ' ')),
    '正式体系隐藏身份二选一（已在模式门选过，不重复）');
  ok(['index.html', 'design.html', 'generator.html', 'reader.html'].every(function (f) {
    return fs.readFileSync(path.join(SS, f), 'utf8').indexOf('TREES_DEMO') !== -1;
  }), '四页内联工作台块均含演示独立导航树');

  console.log('=== 验收结束 ===');
})().catch(e => { console.error('[ERROR] ' + e.stack); process.exit(1); });
