import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

/* ============================================================
 * /console — 能力总索引（功能控制台）
 * 设计口径：零美学，只看"每个能力真的被调用了没有"。
 *   ① 每个能力卡片带「执行」按钮：点击发真实请求，原样展示 请求体 / 响应体 / 耗时；
 *   ② 计算类响应统一带 provenance（内核 sha / 计算时间 / 通道），与内核指纹区对照；
 *   ③ 底部审计链 = GET /api/audit（Node 侧 JSONL 留痕），每 5s 轮询，逐条可查 req_sha/res_sha。
 * 这是"自证真调过"的监管面板，等价于你在 Supabase 抓测试的本地版。
 * 由 Phase0Shell（path=/console）挂到 v1-main 里渲染，本文件只出内容。
 * ============================================================ */

const AUDIT_POLL_MS = 5000;
const MAX_RESP_PREVIEW = 4000;

interface AuditRecord {
  ts?: string; method?: string; path?: string; status?: number; ms?: number;
  req_sha?: string | null; res_sha?: string | null; kernel_sha?: string;
}
interface AuditSummary {
  records_total?: number; kernel_sha?: string; last_ts?: string;
  by_path?: { path: string; n: number }[];
}
interface CardResult {
  ok: boolean; status?: number; ms?: number;
  request: string; response: string; provenance?: Record<string, unknown>;
  note?: string; at?: number;
}

/* ---------- 测试夹具（数据驱动：赛事 / 材料 / 判据名从 /api/meta + /api/builtin-cases 取，不写死） ---------- */
/* 机制/容量是测试输入的力学参数，不是文案；判据名称一律来自 reference/criteria.json（经 /api/meta） */
const MECH_BY_ID: Record<string, { mechanism: string; capacity: Record<string, unknown> }> = {
  'C-1': { mechanism: 'pullout', capacity: { screw_pullout_N: 300 } },
  'C-2': { mechanism: 'strength', capacity: { limit_MPa: 60 } },
  'C-3': { mechanism: 'buckling', capacity: { slenderness_max: 150 } },
  'C-4': { mechanism: 'overturn', capacity: { overturn_FS_min: 1.5 } },
  'C-5': { mechanism: 'deflection', capacity: { ratio_denominator: 250 } },
  'C-6': { mechanism: 'glue', capacity: { glue_shear_MPa: 2, glue_area_mm2: 100 } },
};
interface ConsoleCtx {
  caseId: string;
  contest?: string;
  material: Record<string, unknown>;
  criteria: Array<Record<string, unknown>>;
}
function buildMaterial(c: Record<string, unknown> | null): Record<string, unknown> {
  const m = (c && (c.material as Record<string, unknown>)) || {};
  const out: Record<string, unknown> = {
    material_id: 'bamboo',
    E_GPa: m.E_GPa, density_g_cm3: m.density_g_cm3, poisson_ratio: m.poisson_ratio ?? 0.3,
    tensile_MPa: m.tensile_MPa, compressive_MPa: m.compressive_MPa,
    sections: { '2x2': { A_mm2: 4, I_min_mm4: 4 / 3, b_mm: 2 } },
  };
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return out;
}
function buildCriteria(meta: { criteria?: Array<{ id: string; name: string }> } | null): Array<Record<string, unknown>> {
  const list = (meta && Array.isArray(meta.criteria)) ? meta.criteria : [];
  return list.map((c) => ({ id: c.id, name: c.name, ...(MECH_BY_ID[c.id] || {}), evidence: 'uncalibrated' }));
}
function solveFixture(label: string, ctx: ConsoleCtx, kv?: Record<string, unknown>) {
  const dv = (ctx.criteria && (ctx.criteria as unknown)) ? undefined : undefined;
  void dv;
  return {
    schema_version: '1.0',
    case_id: ctx.caseId ? ctx.caseId + '/level2' : 'console/level2',
    solver: 'formula',
    source: label,
    structure: {
      preset: 'transmission_tower',
      design_variables: { taper_ratio: 0.125, arm_overhang_mm: 200, arm_height_mm: 85, section_id: '2x2', screw_count: 8, ...(kv || {}) },
    },
    material: ctx.material,
    criteria_config: { gamma_m: 1.5, euler_mu: 1.0, screw_count: 8, criteria: ctx.criteria },
    custom_loads: { kg_left: 4, kg_right: 2, hold_s: 10, label: 'L2 6kg 不对称' },
  };
}

/* generator/plan → design/simulate 的正确接线（实测验证版）：
 * plan 响应体较大，必须取全量 JSON（callApi 有 4000 字截断，不能用于二次解析）；
 * solver 结构原样透传，包上 v1 契约外壳（schema_version/solver/custom_loads 三要素缺一不可）。 */
async function planToSimulate(caseId: string, ctx: ConsoleCtx) {
  const j = await fetch('/api/generator/plan').then((r) => r.json());
  const s = j.solver || j.plan?.solver;
  if (!s) throw new Error('plan 响应无 solver 结构：' + JSON.stringify(j).slice(0, 200));
  return callApi('/api/design/simulate', {
    schema_version: '1.0', solver: 'formula', case_id: caseId, source: 'console',
    structure: s, material: ctx.material,
    criteria_config: { gamma_m: 1.5, euler_mu: 1.0, screw_count: 8, criteria: ctx.criteria },
    custom_loads: { kg_left: 4, kg_right: 2, hold_s: 10, label: 'L2 6kg 不对称' },
  });
}

async function callApi(path: string, body?: unknown, asBlob = false) {
  const t0 = performance.now();
  const reqText = body ? JSON.stringify(body) : null;
  const res = await fetch(path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined);
  const ms = Math.round(performance.now() - t0);
  let respText: string;
  let provenance: Record<string, unknown> | undefined;
  if (asBlob) {
    const blob = await res.blob();
    respText = `[Blob ${blob.type || 'application/octet-stream'} ${blob.size} bytes]`;
  } else {
    try {
      const j = await res.json();
      respText = JSON.stringify(j, null, 2);
      if (j && typeof j === 'object' && !Array.isArray(j) && j.provenance) provenance = j.provenance as Record<string, unknown>;
    } catch { respText = await res.text().catch(() => '<读取失败>'); }
  }
  return {
    ok: res.ok, status: res.status, ms,
    request: reqText ? reqText.slice(0, 3000) : '<GET 无请求体>',
    response: respText.slice(0, MAX_RESP_PREVIEW) + (respText.length > MAX_RESP_PREVIEW ? '\n…（截断，完整响应见审计 res_sha）' : ''),
    provenance,
  } as CardResult;
}

/* 同上：构件级校核也走 v1 全量契约外壳（全量 plan + 原样 solver 结构） */
async function planToReview(ctx: ConsoleCtx) {
  const j = await fetch('/api/generator/plan').then((r) => r.json());
  const s = j.solver || j.plan?.solver;
  if (!s) throw new Error('plan 响应无 solver 结构');
  return callApi('/api/design/review', {
    schema_version: '1.0', solver: 'formula', case_id: 'console-review', source: 'console',
    structure: s, material: ctx.material,
    criteria_config: { gamma_m: 1.5, euler_mu: 1.0, screw_count: 8, criteria: ctx.criteria },
    custom_loads: { kg_left: 4, kg_right: 2, hold_s: 10, label: 'L2 6kg 不对称' },
  });
}

/* ---------- 能力卡定义 ---------- */
interface CardDef {
  id: string; name: string; desc: string;
  run: (extra?: unknown) => Promise<CardResult>;
}
interface CardGroup { title: string; cards: CardDef[]; }

function makeGroups(reqText: string, ctx: ConsoleCtx, defaultText: string): CardGroup[] {
  const T = reqText.trim() || defaultText;
  const critN = ctx.criteria.length || 0;
  const critLabel = critN ? `${critN} 项判据` : '判据';
  const contestField = ctx.contest ? { contest: ctx.contest } : {};
  return [
    {
      title: '主链路（从零到一，按序执行）',
      cards: [
        { id: 'read', name: '① 赛题解读', desc: 'requirement/read：原文 → 可执行约束/判据', run: () => callApi('/api/requirement/read', { text: T, name: 'console' }) },
        { id: 'solve', name: `② ${critLabel}实算`, desc: 'solve（直接刚度法，基准 C-3 ratio=26.235）', run: () => callApi('/api/solve', solveFixture('console', ctx)) },
        { id: 'solve_all', name: '②′ 三级工况批量', desc: 'solve/all（L1 4kg / L2 6kg / L3 12kg）', run: () => callApi('/api/solve/all', solveFixture('console/all', ctx)) },
        { id: 'simulate', name: '③ 画布模型复算', desc: 'generator/plan → design/simulate（generic 结构通道）', run: async () => {
          const base = await callApi('/api/generator/plan');
          try {
            const r = await planToSimulate('console-sim', ctx);
            if (!r.ok) return { ...base, note: 'plan 200 但 simulate ' + r.status + '：' + r.response.slice(0, 200) };
            return { ...r, request: r.request, response: r.response, provenance: r.provenance, note: '（③ 经 generator/plan 全量结构 → design/simulate 实算）' };
          } catch (e) { return { ...base, ok: false, note: 'simulate 链路失败：' + String(e) }; }
        } },
        { id: 'cards', name: '④ 卡片装配', desc: 'cards/build（facts 出卡 + DECLARED/STANDARD/DERIVED/ASSUMPTION 档位）', run: () => callApi('/api/cards/build', { facts: { tower_height_mm: 600, base_width_mm: 200, top_width_mm: 50, arm_total_mm: 500, section_id: '2x2', screw_count: 8 }, ...contestField }) },
        { id: 'oneclick', name: '⑤ 一键生成 + 实算', desc: `cards/oneclick（卡片→towerGen→${critLabel}，solve=true）`, run: () => callApi('/api/cards/oneclick', { facts: { tower_height_mm: 600, base_width_mm: 200, top_width_mm: 50, arm_total_mm: 500, section_id: '2x2', screw_count: 8 }, ...contestField, solve: true }) },
        { id: 'book', name: '⑥ 计算书', desc: 'kernel/calc-book（逐步 trace + 与 solve 逐项校验）', run: () => callApi('/api/kernel/calc-book', solveFixture('console/book', ctx)) },
      ],
    },
    {
      title: '读取 / 解析',
      cards: [
        { id: 'cases', name: '内置计算书', desc: 'builtin-cases 列表（每个值带 provenance）', run: () => callApi('/api/builtin-cases') },
        { id: 'kb', name: '计算书文本抽取', desc: 'parse/design-book（逐项抽取 + 证据行）', run: () => callApi('/api/parse/design-book', { text: T, filename: 'console.txt' }) },
        { id: 'mapper', name: '抽取→模型映射', desc: 'parse/map-to-model（from-fields 唯一几何口径）', run: () => callApi('/api/parse/map-to-model', { text: T }) },
        { id: 'cad', name: 'DXF 解析', desc: 'parse/cad（线段→节点/杆件）', run: () => callApi('/api/parse/cad', { text: '0\nSECTION\nENTITIES\nLINE\n10\n0.0\n20\n0.0\n30\n200.0\n20\n200.0\n70\n0\nENDSEC\nEOF', filename: 'console.dxf' }) },
        { id: 'ocr', name: '扫描件 OCR 兜底', desc: 'intake/ocr（无图时如实回状态，不伪造）', run: () => callApi('/api/intake/ocr', { image_base64: '', mime: 'image/png' }) },
      ],
    },
    {
      title: '设计 / 生成',
      cards: [
        { id: 'plan', name: '生成器规划', desc: 'generator/plan（towerGen 确定性建塔）', run: () => callApi('/api/generator/plan') },
        { id: 'pick', name: '截面实算选择', desc: `parse/pick-section（目录序逐档试算${critLabel}）`, run: () => callApi('/api/parse/pick-section', { case_id: 'console-pick', material: ctx.material, structure: { preset: 'transmission_tower', design_variables: { taper_ratio: 0.125, arm_overhang_mm: 200, arm_height_mm: 85 } }, criteria_config: { gamma_m: 1.5, euler_mu: 1.0, screw_count: 8, criteria: ctx.criteria } }) },
        { id: 'review', name: '构件级校核', desc: 'design/review（利用率分带 + 建议动作）', run: async () => {
          const base = await callApi('/api/generator/plan');
          try {
            const r = await planToReview(ctx);
            if (!r.ok) return { ...r, note: 'review ' + r.status + '（契约可能需按 review.js 调整，如实展示）' };
            return r;
          } catch (e) { return { ...base, ok: false, note: 'review 链路失败：' + String(e) }; }
        } },
        { id: 'sweep', name: '阈值扫描', desc: 'design/sweep（利用率阈值分带扫描）', run: () => callApi('/api/design/sweep', { case_id: 'console-sweep', material: ctx.material, structure: { preset: 'transmission_tower', design_variables: { taper_ratio: 0.125, arm_overhang_mm: 200, arm_height_mm: 85, section_id: '2x2', screw_count: 8 } }, criteria_config: { gamma_m: 1.5, euler_mu: 1.0, screw_count: 8, criteria: ctx.criteria } }) },
        { id: 'combo', name: 'ULS/SLS 组合', desc: 'combo（分项系数 + 证据等级）', run: () => callApi('/api/combo') },
      ],
    },
    {
      title: '校验 / 证据 / 代理',
      cards: [
        { id: 'vv', name: 'V&V 验证报告', desc: 'verify/results（8 套件实跑产物）', run: () => callApi('/api/verify/results') },
        { id: 'composite', name: '复核校验（原文 vs 复算）', desc: 'verify/composite（2% 容差三态比对）', run: () => callApi('/api/verify/composite', { case_id: 'console-composite', text: T, claims: [{ id: 'c1', text: '挂点间距 500mm', value: 500, unit: 'mm' }] }) },
        { id: 'suggest', name: '用材建议（K/V 分工）', desc: 'material/suggest（Node 实算边界 + LLM 参考）', run: () => callApi('/api/material/suggest', { case_id: 'console-suggest', material: ctx.material, structure: { preset: 'transmission_tower', design_variables: { taper_ratio: 0.125, arm_overhang_mm: 200, arm_height_mm: 85, section_id: '2x2', screw_count: 8 } } }) },
        { id: 'audit', name: '审计日志查询', desc: 'audit（Node JSONL 留痕，监管兜底）', run: () => callApi('/api/audit?limit=20') },
        { id: 'sb', name: 'Supabase 云端可达', desc: 'supabase/health（双端通道探测，断云不静默）', run: () => callApi('/api/supabase/health') },
        { id: 'agent', name: 'Agent 能力状态', desc: 'agent/capabilities（LLM/云端/图片解析；只回显状态不回显密钥）', run: () => callApi('/api/agent/capabilities') },
        { id: 'docx', name: 'Word 计算书下载', desc: 'kernel/calc-book.docx（零依赖 OOXML + 图件证据）', run: () => callApi('/api/kernel/calc-book.docx', undefined, true) },
      ],
    },
  ];
}

/* ---------- 卡片 ---------- */
function Card({ c, text, onText, external }: { c: CardDef; text: string; onText: (t: string) => void; external?: CardResult }) {
  const [res, setRes] = useState<CardResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  /* 全链路结果（external）与单卡点按（res）按时间戳取新者展示 */
  const shown = res && external && (external.at || 0) > (res.at || 0) ? external : (res || external || null);

  const run = async () => {
    setBusy(true);
    setRes(null);
    try {
      const r = await c.run(text);
      setRes({ ...r, at: Date.now() });
      if (r.ok && r.provenance) setOpen(true);
    } catch (e) {
      setRes({ ok: false, request: c.id, response: String(e), at: Date.now() });
    } finally { setBusy(false); }
  };

  return (
    <div className="border border-neutral-300 bg-white">
      <div className="flex items-start justify-between gap-2 p-2">
        <div className="min-w-0">
          <div className="text-[13px] font-bold">{c.name}</div>
          <div className="text-[11px] text-neutral-500 leading-snug">{c.desc}</div>
        </div>
        <div className="flex gap-1 shrink-0">
          {busy && <span className="text-[11px] text-neutral-400 py-1">执行中…</span>}
          <button onClick={run} disabled={busy}
            className="px-2 py-1 text-[11px] font-bold border border-neutral-800 bg-neutral-900 text-white active:translate-y-px disabled:opacity-40">
            执行
          </button>
        </div>
      </div>
      {shown && (
        <div className="border-t border-neutral-200 text-[11px] font-mono">
          <div className="flex items-center justify-between px-2 py-1 bg-neutral-50">
            <span className={shown.ok ? 'text-green-700 font-bold' : 'text-red-700 font-bold'}>
              {shown.status === 200 || shown.ok ? 'OK' : 'FAIL'}{shown.status != null && ` HTTP ${shown.status}`} · {shown.ms}ms
              {external && external.at === shown.at && <span className="ml-1 text-neutral-400">（全链路）</span>}
            </span>
            <button onClick={() => setOpen(!open)} className="text-neutral-500 underline">{open ? '收起原始报文' : '展开原始报文'}</button>
          </div>
          {shown.note && <div className="px-2 py-0.5 text-amber-700">{shown.note}</div>}
          {open && (
            <div className="p-2 space-y-2 max-h-72 overflow-auto bg-white">
              <div>
                <div className="text-neutral-400 mb-0.5">请求体</div>
                <pre className="whitespace-pre-wrap break-all text-neutral-800">{shown.request}</pre>
              </div>
              {shown.provenance && (
                <div>
                  <div className="text-neutral-400 mb-0.5">provenance（内核留痕）</div>
                  <pre className="whitespace-pre-wrap break-all text-blue-800">{JSON.stringify(shown.provenance, null, 2)}</pre>
                </div>
              )}
              <div>
                <div className="text-neutral-400 mb-0.5">响应体</div>
                <pre className="whitespace-pre-wrap break-all text-neutral-800">{shown.response}</pre>
              </div>
            </div>
          )}
        </div>
      )}
      {text && c.id === 'read' && (
        <div className="border-t border-neutral-200 p-2">
          <textarea value={text} onChange={(e) => onText(e.target.value)} rows={3}
            className="w-full text-[11px] font-mono border border-neutral-300 p-1" placeholder="赛题/计算书文本（与 读取/解析 组共用）" />
        </div>
      )}
    </div>
  );
}

export default function ConsolePage() {
  const [text, setText] = useState('');
  const [audit, setAudit] = useState<{ summary: AuditSummary; records: AuditRecord[] } | null>(null);
  const [runAll, setRunAll] = useState(false);
  const [pipeRes, setPipeRes] = useState<Record<string, CardResult>>({});
  const pollRef = useRef<number | null>(null);
  /* 数据驱动：案例 / 材料 / 判据名 / 原文全部从服务端元信息与注册表取，不写死 */
  const [meta, setMeta] = useState<{ default_case_id?: string | null; cases?: Array<{ id: string; contest?: string | null; name?: string }>; criteria?: Array<{ id: string; name: string }> } | null>(null);
  const [caseObj, setCaseObj] = useState<Record<string, unknown> | null>(null);
  const [defaultText, setDefaultText] = useState('（请粘贴赛题/计算书文本，或等待内置案例原文载入）');

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const m = await fetch('/api/meta', { cache: 'no-store' }).then((r) => r.json());
        if (!live || !m) return;
        setMeta(m);
        const cid = m.default_case_id || (m.cases && m.cases[0] && m.cases[0].id) || '';
        if (!cid) return;
        const bc = await fetch('/api/builtin-cases', { cache: 'no-store' }).then((r) => r.json());
        if (!live) return;
        const c = (bc.cases || []).find((x: { id: string }) => x.id === cid) || (bc.cases || [])[0] || null;
        setCaseObj(c);
        try {
          const t = await fetch('/api/builtin-cases/' + encodeURIComponent(cid) + '/text', { cache: 'no-store' }).then((r) => r.json());
          if (live && t && typeof t.text === 'string' && t.text.trim()) setDefaultText(t.text);
        } catch { /* 原文不可用：保持中性提示，不伪造 */ }
      } catch { /* 元信息不可用：控制台卡片仍可单点，文本需手填 */ }
    })();
    return () => { live = false; };
  }, []);

  const pullAudit = useCallback(() => {
    fetch('/api/audit?limit=50').then((r) => r.json()).then((j) => {
      setAudit({ summary: j.summary || {}, records: j.records || [] });
    }).catch(() => { /* 审计断链：下方表格显式提示 */ });
  }, []);

  useEffect(() => {
    pullAudit();
    pollRef.current = window.setInterval(pullAudit, AUDIT_POLL_MS);
    return () => { if (pollRef.current) window.clearInterval(pollRef.current); };
  }, [pullAudit]);

  const ctx = useMemo<ConsoleCtx>(() => {
    const c0 = (meta?.cases && meta.cases[0]) || null;
    const cid = (meta?.default_case_id || (c0 && c0.id) || '');
    return {
      caseId: cid,
      contest: (c0 && c0.contest) || undefined,
      material: buildMaterial(caseObj),
      criteria: buildCriteria(meta),
    };
  }, [meta, caseObj]);
  const groups = useMemo(() => makeGroups(text, ctx, defaultText), [text, ctx, defaultText]);
  const mainGroup = groups[0];
  const kernelSha = audit?.summary?.kernel_sha || '（未拉取）';

  /* 全链路：主链路 ①→⑥ 顺序实调，结果回写各卡（单卡失败不阻断，全部动作入审计链） */
  const runPipeline = async () => {
    setRunAll(true);
    setPipeRes({});
    const out: Record<string, CardResult> = {};
    for (const c of mainGroup.cards) {
      try { out[c.id] = { ...(await c.run(text)), at: Date.now() }; }
      catch (e) { out[c.id] = { ok: false, request: c.id, response: String(e), at: Date.now() }; }
    }
    setPipeRes(out);
    setRunAll(false);
    pullAudit();
  };

  return (
    <div className="p-4 space-y-4 text-[13px]">
        {/* 内核指纹区 */}
        <div className="border border-neutral-800 bg-neutral-900 text-white p-3 font-mono text-[11px]">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span>内核指纹（engine.js sha）<b className="text-amber-300 ml-1">{kernelSha}</b></span>
            <span>审计留痕 <b className="ml-1">{audit?.summary?.records_total ?? 0} 条</b></span>
            <span>最近调用 <b className="ml-1">{audit?.summary?.last_ts || '—'}</b></span>
            <span className="text-neutral-400">基准对照：C-3 ratio 26.235 / 位移 1.213 mm（决策日志 2026-12-05）</span>
          </div>
          <div className="mt-2 text-neutral-300">
            自验方法：任一卡片「执行」后展开 provenance，核对 kernel_sha 与上栏一致 + computed_at 为刚刚 + 数值与基准一致 → 即本次真实实算，非预置。
          </div>
        </div>

        {/* 文本输入（读取/解析 + 主链路①共用） */}
        <div>
          <div className="text-[11px] text-neutral-500 mb-1">
            赛题/计算书文本（供 ① 赛题解读 与 读取/解析 组使用；不填则用案例注册表默认案例原文{ctx.caseId ? `：${ctx.caseId}` : '（未取到）'}）
          </div>
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={2}
            className="w-full text-[11px] font-mono border border-neutral-300 p-1" placeholder="粘贴赛题/计算书文本" />
        </div>

        {/* 主链路 */}
        <section>
          <div className="flex items-center justify-between mb-2">
            <h2 className="text-[15px] font-bold">{mainGroup.title}</h2>
            <button onClick={runPipeline} disabled={runAll}
              className="px-3 py-1.5 text-[12px] font-bold border border-neutral-800 bg-neutral-900 text-white active:translate-y-px disabled:opacity-40">
              {runAll ? '链路执行中…' : '全链路跑一遍（①→⑥ 顺序实调）'}
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2">
            {mainGroup.cards.map((c) => <Card key={c.id} c={c} text={text} onText={setText} external={pipeRes[c.id]} />)}
          </div>
        </section>

        {/* 其余能力 */}
        {groups.slice(1).map((g) => (
          <section key={g.title}>
            <h2 className="text-[15px] font-bold mb-2">{g.title}</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2">
              {g.cards.map((c) => <Card key={c.id} c={c} text={text} onText={setText} />)}
            </div>
          </section>
        ))}

        {/* 审计链 */}
        <section>
          <h2 className="text-[15px] font-bold mb-2">Node 审计链（每 5s 轮询 /api/audit · 4xx/5xx 标红）</h2>
          <div className="border border-neutral-300 overflow-auto max-h-64">
            <table className="w-full text-[11px] font-mono">
              <thead className="bg-neutral-100 sticky top-0">
                <tr>{['时间', '方法', '路径', '状态', '耗时', 'req_sha', 'res_sha'].map((h) => <th key={h} className="text-left px-2 py-1 border-b">{h}</th>)}</tr>
              </thead>
              <tbody>
                {(audit?.records || []).map((r, i) => (
                  <tr key={i} className={r.status != null && r.status >= 400 ? 'bg-red-50' : ''}>
                    <td className="px-2 py-0.5 border-b border-neutral-100">{(r.ts || '').slice(11, 19)}</td>
                    <td className="px-2 py-0.5 border-b border-neutral-100">{r.method}</td>
                    <td className="px-2 py-0.5 border-b border-neutral-100">{r.path}</td>
                    <td className={`px-2 py-0.5 border-b border-neutral-100 font-bold ${r.status != null && r.status >= 400 ? 'text-red-700' : 'text-green-700'}`}>{r.status ?? '?'}</td>
                    <td className="px-2 py-0.5 border-b border-neutral-100">{r.ms}ms</td>
                    <td className="px-2 py-0.5 border-b border-neutral-100 text-neutral-400">{r.req_sha ? String(r.req_sha).slice(0, 12) : '—'}</td>
                    <td className="px-2 py-0.5 border-b border-neutral-100 text-neutral-400">{r.res_sha ? String(r.res_sha).slice(0, 12) : '—'}</td>
                  </tr>
                ))}
                {(!audit || !audit.records.length) && (
                  <tr><td colSpan={7} className="px-2 py-2 text-neutral-400">暂无记录（/api/audit 未响应，检查本地服务是否带审计版代码重启）</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
  );
}
