import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Canvas2D from '../components/Canvas2D';
import Canvas3D from '../components/Canvas3D';
import ExtractReview from '../components/ExtractReview';
import DrawingPanel, { type DrawingSuggestion } from '../components/DrawingPanel';
import { findDrawingPage, type DrawingMeasure } from '../services/drawing';
import { downloadReportDocx } from '../services/report-docx';
import {
  DEFAULT_MATERIAL,
  DEFAULT_VARS,
  SECTION_OPTIONS,
  detectKernel,
  getKernelStatus,
  simulateStructure,
  simulateTower,
  solveStructure,
  solveTower,
  type DesignVars,
  type Material,
  type SimResult,
  type SolveResult,
} from '../services/kernel';
import {
  mapExtraction,
  parseFile,
  runExtract,
  type ExtractResult,
  type MappedParams,
  type ParsedDoc,
} from '../services/extract';
import { applyOp, barLength, barsOfNode, type Op } from '../model/ops';
import { buildLattice } from '../model/buildLattice';
import { cloneEnvelope, emptyEnvelope, envelopeFromExtraction, envelopeFromModel, isEnvelopeReady, mergeDrawing, type Envelope } from '../model/envelope';
import { VIEW_PRESETS, type Model, type Selection, type ViewPreset, type ViewState } from '../model/types';

const STAGES = [
  { id: 1, name: '计算书', input: 'original.docx · original.pdf', output: '文本层 3419 字 · 图 4 张 · 证据 18 条' },
  { id: 2, name: '解读', input: '文本层 + 图像', output: '设计变量 8 项 · 材料 4 项 · 工况 3 级' },
  { id: 3, name: '几何', input: '塔高 / 底宽 / 顶宽 / 横担', output: '节点 · 杆件 · 柱脚 · 挂点' },
  { id: 4, name: '材料·截面·荷载', input: 'E / ρ / 拉压 / 截面 / 配重', output: '判据配置 · 三级工况' },
  { id: 5, name: '求解', input: '结构 + 工况 + 判据', output: '位移 / 应力 / 六判据 / 三维视图' },
];

const SECTION_LIST = SECTION_OPTIONS.map((s) => s.id);

export default function Workbench({ onBack }: { onBack: () => void }) {
  const [vars, setVars] = useState<DesignVars>(DEFAULT_VARS);
  const [material, setMaterial] = useState<Material>(DEFAULT_MATERIAL);
  const [kgLeft, setKgLeft] = useState(4);
  const [kgRight, setKgRight] = useState(2);
  const [sim, setSim] = useState<SimResult | null>(null);
  const [solve, setSolve] = useState<SolveResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  /* 阶段 1-2：上传 → 解析 → 云端抽取 → 对照 */
  const [parsed, setParsed] = useState<ParsedDoc | null>(null);
  const [extract, setExtract] = useState<ExtractResult | null>(null);
  const [mapped, setMapped] = useState<MappedParams | null>(null);
  const [extractBusy, setExtractBusy] = useState<'idle' | 'parsing' | 'extracting'>('idle');
  const [extractErr, setExtractErr] = useState<string | null>(null);
  const [showReview, setShowReview] = useState(false);
  const [drawing, setDrawing] = useState<DrawingMeasure | null>(null);
  const [drawingPreview, setDrawingPreview] = useState<string | null>(null);
  const [drawingBusy, setDrawingBusy] = useState(false);
  const [showDrawing, setShowDrawing] = useState(false);

  const [model, setModel] = useState<Model>({ nodes: [], bars: [] });
  const modelRef = useRef(model);
  useEffect(() => { modelRef.current = model; }, [model]);

  const undoRef = useRef<Model[]>([]);
  const redoRef = useRef<Model[]>([]);
  const lastPush = useRef(0);
  const [histVer, setHistVer] = useState(0);
  const [dirty, setDirty] = useState(false);

  const [selection, setSelection] = useState<Selection>({ kind: 'none' });
  const [dim, setDim] = useState<'2d' | '3d'>('2d');
  const [colorMode, setColorMode] = useState<'group' | 'stress' | 'disp'>('group');
  const [preset, setPreset] = useState<ViewPreset>('iso');
  const [view, setView] = useState<ViewState>({ ...VIEW_PRESETS.iso, zoom: 1, panX: 0, panY: 0 });
  const [activeStage, setActiveStage] = useState(5);
  const [drawer, setDrawer] = useState<'none' | 'left' | 'right'>('none');
  const [full, setFull] = useState(false);
  const [env, setEnv] = useState<Envelope>(emptyEnvelope());
  const [adopted, setAdopted] = useState(false);
  /* 卡片装配（智能预填 / 一键生成）：/api/cards/build + /api/cards/oneclick */
  const [cardBusy, setCardBusy] = useState<'idle' | 'prefill' | 'oneclick'>('idle');
  const [cardNote, setCardNote] = useState<string | null>(null);
  /* 版本 / 导出 / 批量 / DXF / C-3 回放 */
  const [toolBusy, setToolBusy] = useState<'idle' | 'commit' | 'batch' | 'package' | 'pick' | 'sweep'>('idle');
  const [toolNote, setToolNote] = useState<string | null>(null);
  /* 截面自动选择（/api/parse/pick-section）与阈值扫描（/api/design/sweep） */
  const [pickRes, setPickRes] = useState<Record<string, unknown> | null>(null);
  const [sweepRes, setSweepRes] = useState<Record<string, unknown> | null>(null);
  const [versions, setVersions] = useState<Array<Record<string, unknown>>>([]);
  const [batch, setBatch] = useState<Array<Record<string, unknown>>>([]);
  const [dxfNote, setDxfNote] = useState<string | null>(null);
  const dxfRef = useRef<HTMLInputElement>(null);

  /* 内核双通道：本地 Node 优先，Supabase 云端兜底；状态灯显式回报，不静默 */
  const [kern, setKern] = useState(() => getKernelStatus());
  const [supa, setSupa] = useState<{ ok: boolean; latency?: number; label: string }>({ ok: false, label: 'Supabase 检测中' });
  useEffect(() => {
    let live = true;
    void detectKernel().then(() => { if (live) setKern(getKernelStatus()); });
    // Supabase 独立探测
    fetch('/api/supabase/health').then(async (r) => {
      const t0 = Date.now();
      const ok = r.ok;
      const latency = Date.now() - t0;
      setSupa({ ok, latency, label: ok ? `Supabase 云端就绪` : 'Supabase 不可用' });
    }).catch(() => setSupa({ ok: false, label: 'Supabase 不可达' }));
    return () => { live = false; };
  }, []);

  const run = useCallback(async (v: DesignVars, kl: number, kr: number, mat: Material) => {
    setLoading(true);
    setErr(null);
    try {
      const [s1, s2] = await Promise.all([simulateTower(v, kl, kr, mat), solveTower(v, kl, kr, mat)]);
      if (!s1.ok || !s1.nodes || !s1.bars) {
        setErr(s1.error || '求解失败');
        setSim(null);
        setModel({ nodes: [], bars: [] });
      } else {
        setSim(s1);
        const feet = new Set(s1.feet || []);
        const hangIds = new Set(Object.values(s1.hangs || {}));
        setModel({
          nodes: s1.nodes.map((n) => ({
            id: n.id, x: n.x, y: n.y, z: n.z,
            fixed: feet.has(n.id),
            hang: hangIds.has(n.id) ? 'load' : undefined,
          })),
          bars: s1.bars.map((b) => ({ id: b.id, n1: b.n1, n2: b.n2, group: b.group || 'column', section: v.section_id })),
        });
        setDirty(false);
        undoRef.current = [];
        redoRef.current = [];
        setHistVer((x) => x + 1);
      }
      setSolve(s2.error ? null : s2);
    } catch (e) {
      setErr(String((e as Error).message || e));
    } finally {
      setLoading(false);
    }
  }, []);

  const booted = useRef(false);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (booted.current) return;
    booted.current = true;
    void run(DEFAULT_VARS, 4, 2, DEFAULT_MATERIAL);
  }, [run]);

  /* 版本仓（commit 闭环）：进入时读一次历史；提交流程里再刷新 */
  const loadVersions = useCallback(async () => {
    try {
      const j = await fetch('/api/design/commit', { cache: 'no-store' }).then((r) => r.json());
      setVersions(((j && j.local && j.local.entries) || []) as Array<Record<string, unknown>>);
    } catch { /* 版本仓不可用不阻塞主流程 */ }
  }, []);
  useEffect(() => { void loadVersions(); }, [loadVersions]);

  const commit = useCallback((next: Model) => {
    undoRef.current.push(modelRef.current);
    redoRef.current = [];
    modelRef.current = next;
    setModel(next);
    setDirty(true);
    setHistVer((v) => v + 1);
  }, []);

  const doOp = useCallback((op: Op) => commit(applyOp(modelRef.current, op)), [commit]);

  /* 鼠标两点连杆（2D/3D Shift 范式）：已选节点 A，Shift+点 B → 建杆；重杆直接忽略 */
  const connectNodes = useCallback((aId: string, bId: string) => {
    const dup = modelRef.current.bars.some(
      (b) => (b.n1 === aId && b.n2 === bId) || (b.n1 === bId && b.n2 === aId),
    );
    if (dup) return;
    doOp({ op: 'add_bar', bar: { id: `U${modelRef.current.bars.length + 1}`, n1: aId, n2: bId, group: 'user', section: vars.section_id } });
  }, [doOp, vars.section_id]);

  const moveNode = useCallback((id: string, x: number, y: number, z: number) => {
    const now = Date.now();
    if (now - lastPush.current > 600) {
      undoRef.current.push(modelRef.current);
      redoRef.current = [];
      lastPush.current = now;
    }
    const next = applyOp(modelRef.current, { op: 'move_node', id, x, y, z });
    modelRef.current = next;
    setModel(next);
    setDirty(true);
    setHistVer((v) => v + 1);
  }, []);

  const undo = useCallback(() => {
    const prev = undoRef.current.pop();
    if (!prev) return;
    redoRef.current.push(modelRef.current);
    modelRef.current = prev;
    setModel(prev);
    setHistVer((v) => v + 1);
  }, []);

  const redo = useCallback(() => {
    const next = redoRef.current.pop();
    if (!next) return;
    undoRef.current.push(modelRef.current);
    modelRef.current = next;
    setModel(next);
    setHistVer((v) => v + 1);
  }, []);

  /* 包络 → 格构：包络完整就重建，并走 generic 结构通道实算 */
  const applyEnvelope = useCallback((e: Envelope) => {
    setEnv(e);
    if (!isEnvelopeReady(e)) return;
    const m = buildLattice(e, e.section || vars.section_id);
    undoRef.current.push(modelRef.current);
    redoRef.current = [];
    modelRef.current = m;
    setModel(m);
    setDirty(true);
    setSelection({ kind: 'none' });
    setHistVer((v) => v + 1);
  }, [vars.section_id]);

  /* Esc 退出全屏 */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setFull(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  /* 键盘：与旧版 3D 编辑层一致（N 加点 / X 删点 / Del 删杆 / S 换截面 / F 柱脚） */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo(); else undo();
        return;
      }
      if (selection.kind === 'none') return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        doOp(selection.kind === 'node' ? { op: 'del_node', id: selection.id } : { op: 'del_bar', id: selection.id });
        setSelection({ kind: 'none' });
        return;
      }
      if (e.key.toLowerCase() === 'f' && selection.kind === 'node') {
        doOp({ op: 'toggle_foot', id: selection.id });
      }
      if (e.key.toLowerCase() === 's') {
        const cur = selection.kind === 'bar'
          ? model.bars.find((b) => b.id === selection.id)?.section
          : undefined;
        const idx = Math.max(0, SECTION_LIST.indexOf(cur || vars.section_id));
        const nextSec = SECTION_LIST[(idx + 1) % SECTION_LIST.length];
        if (selection.kind === 'bar') doOp({ op: 'set_section', ids: [selection.id], section: nextSec });
        else if (selection.kind === 'node') {
          const ids = barsOfNode(model, selection.id).map((b) => b.id);
          doOp({ op: 'set_section', ids, section: nextSec });
        }
      }
      if (e.key.toLowerCase() === 'n' && selection.kind === 'node') {
        const src = model.nodes.find((n) => n.id === selection.id);
        if (!src) return;
        const id = `N${model.nodes.length + 1}`;
        doOp({ op: 'add_node', node: { id, x: src.x + 100, y: src.y, z: src.z } });
        doOp({ op: 'add_bar', bar: { id: `B${model.bars.length + 1}`, n1: src.id, n2: id, group: 'brace', section: vars.section_id } });
        setSelection({ kind: 'node', id });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selection, model, vars.section_id, doOp, undo, redo]);

  const applyPreset = (p: ViewPreset) => {
    setPreset(p);
    setView((v) => ({ ...v, ...VIEW_PRESETS[p], panX: 0, panY: 0 }));
  };

  const c3 = solve?.criteria?.find((c) => c.id === 'C-3');
  const model0 = solve?.meta?.model as { hang_center_distance_mm?: number; n_nodes?: number; n_bars?: number } | undefined;

  /* 归一化云图数据：应力 / 位移 */
  const barValue = useMemo(() => {
    const m = new Map<string, number>();
    if (!sim?.bars?.length) return m;
    const max = Math.max(...sim.bars.map((b) => Math.abs(b.stress_MPa || 0)), 1e-9);
    sim.bars.forEach((b) => m.set(b.id, Math.abs(b.stress_MPa || 0) / max));
    return m;
  }, [sim]);
  const nodeValue = useMemo(() => {
    const m = new Map<string, number>();
    if (!sim?.nodes?.length) return m;
    const max = Math.max(...sim.nodes.map((n) => n.mag || 0), 1e-9);
    sim.nodes.forEach((n) => m.set(n.id, (n.mag || 0) / max));
    return m;
  }, [sim]);

  const selNode = selection.kind === 'node' ? model.nodes.find((n) => n.id === selection.id) : undefined;
  const selBar = selection.kind === 'bar' ? model.bars.find((b) => b.id === selection.id) : undefined;
  const selBarSim = selBar ? sim?.bars?.find((b) => b.id === selBar.id) : undefined;
  const selNodeSim = selNode ? sim?.nodes?.find((n) => n.id === selNode.id) : undefined;

  const stageDetail = useMemo(() => {
    const st = STAGES.find((s) => s.id === activeStage)!;
    const inputs = [st.input];
    const outputs = [st.output];
    if (activeStage === 3) {
      inputs.push(`围包：塔高 600 / 底宽 200 / 顶宽 50 / 横担 500`);
      outputs.push(`实得：${model.nodes.length} 节点 · ${model.bars.length} 杆件 · 柱脚 ${model.nodes.filter((n) => n.fixed).length} · 挂点 ${model.nodes.filter((n) => n.hang).length}`);
    }
    if (activeStage === 4) {
      inputs.push(`材料：E ${6} GPa / ρ 0.8 / 拉 60 / 压 30 MPa`);
      outputs.push(`工况：左 ${kgLeft} kg / 右 ${kgRight} kg · 截面 ${vars.section_id}`);
    }
    if (activeStage === 5) {
      outputs.push(`位移 ${sim?.max_disp_mm ?? '—'} mm · 应力 ${sim?.max_stress_MPa ?? '—'} MPa · C-3 ${c3?.ratio ?? '—'}（${c3?.pass === false ? '未通过' : c3?.pass ? '通过' : '不可判定'}）`);
    }
    return { stage: st, inputs, outputs };
  }, [activeStage, model, kgLeft, kgRight, vars.section_id, sim, c3]);

  const exportJson = () => {
    const blob = new Blob([JSON.stringify({ model: modelRef.current, vars, material, load: { kgLeft, kgRight }, sim }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'tower-v05-model.json';
    a.click();
    URL.revokeObjectURL(a.href);
  };

  /* 当前的“下一步”：用户不需要理解内部状态，照按钮做即可 */
  const resolveNow = useCallback(() => {
    if (isEnvelopeReady(env)) applyEnvelope(cloneEnvelope(env));
    else void run(vars, kgLeft, kgRight, material);
  }, [env, applyEnvelope, run, vars, kgLeft, kgRight, material]);

  /* ---------- 卡片装配：智能预填 / 一键生成（cards/build + cards/oneclick） ---------- */
  const factsForCards = useCallback(() => {
    const facts: Record<string, { present: true; value: unknown }> = {};
    const values: Record<string, number | string> = {};
    const put = (id: string, v: unknown) => {
      if (v == null || v === '') return;
      facts[id] = { present: true, value: v };
      if (typeof v === 'number' && Number.isFinite(v)) values[id] = v;
    };
    const di = (extract?.design_init || {}) as Record<string, unknown>;
    const height = env.heightMm > 0 ? env.heightMm : (Number(di.tower_height_mm) || null);
    const base = env.baseHalfMm > 0 ? env.baseHalfMm * 2 : (Number(di.base_width_mm) || null);
    const top = env.topHalfMm > 0 ? env.topHalfMm * 2 : (Number(di.top_width_mm) || null);
    const overhang = vars.arm_overhang_mm;
    put('tower_height_mm', height);
    put('base_width_mm', base);
    put('top_width_mm', top);
    put('arm_overhang_mm', overhang);
    if (top != null && overhang != null) put('arm_total_mm', top + overhang * 2);
    put('levels', env.levels);
    put('screw_count', vars.screw_count);
    put('section_id', vars.section_id);
    put('E_GPa', material.E_GPa);
    put('density_g_cm3', material.density_g_cm3);
    put('tensile_MPa', material.tensile_MPa);
    put('compressive_MPa', material.compressive_MPa);
    if (height && base != null && top != null) values.taper_ratio = Number(((base - top) / (2 * height)).toFixed(4));
    if (overhang != null) values.arm_overhang_mm = overhang;
    values.levels = env.levels;
    values.section_id = vars.section_id;
    return { facts, values };
  }, [env, vars, material, extract]);

  const postCards = useCallback(async (path: string) => {
    const { facts, values } = factsForCards();
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ facts, values }),
    });
    const j = await res.json();
    if (!res.ok || j.ok === false) throw new Error(j.error || ('HTTP ' + res.status));
    return j;
  }, [factsForCards]);

  const prefillCards = useCallback(async () => {
    setCardBusy('prefill'); setCardNote(null); setExtractErr(null);
    try {
      const r = await postCards('/api/cards/build');
      const cards = (r.cards || []) as Array<{ group: string; id: string; value: unknown }>;
      const pick = (group: string, id: string) => cards.find((c) => c.group === group && c.id === id)?.value;
      const numOr = (v: unknown, d: number) => (v != null && Number.isFinite(Number(v)) ? Number(v) : d);
      const h = numOr(pick('facts', 'tower_height_mm'), env.heightMm);
      const bw = numOr(pick('facts', 'base_width_mm'), env.baseHalfMm * 2);
      const tw = numOr(pick('facts', 'top_width_mm'), env.topHalfMm * 2);
      const over = numOr(pick('design', 'arm_overhang_mm'), vars.arm_overhang_mm);
      const lv = numOr(pick('design', 'levels'), env.levels);
      const sc = numOr(pick('design', 'screw_count'), vars.screw_count);
      const sec = String(pick('design', 'section_id') || vars.section_id);
      setVars((p) => ({
        ...p, arm_overhang_mm: over, screw_count: sc, section_id: sec,
        ...(h > 0 && bw > 0 && tw > 0 ? { taper_ratio: Number(((bw - tw) / (2 * h)).toFixed(4)) } : {}),
      }));
      setMaterial((p) => ({
        ...p,
        E_GPa: numOr(pick('facts', 'E_GPa'), p.E_GPa),
        density_g_cm3: numOr(pick('facts', 'density_g_cm3'), p.density_g_cm3),
        tensile_MPa: numOr(pick('facts', 'tensile_MPa'), p.tensile_MPa),
        compressive_MPa: numOr(pick('facts', 'compressive_MPa'), p.compressive_MPa),
      }));
      if (h > 0 && bw > 0 && tw > 0) {
        const e = cloneEnvelope(env);
        e.heightMm = h; e.baseHalfMm = bw / 2; e.topHalfMm = tw / 2; e.levels = lv; e.section = sec;
        if (!(e.armHeightMm > 0)) e.armHeightMm = vars.arm_height_mm;
        e.source = { ...e.source, heightMm: 'user', baseHalfMm: 'user', topHalfMm: 'user', levels: 'user' };
        setEnv(e);
      }
      const c = r.counts || {};
      setCardNote(`预填 ${c.total ?? cards.length} 张卡（有值 ${c.facts_with_value ?? '—'} / 缺失 ${c.facts_unresolved ?? '—'}）`);
    } catch (e) {
      setCardNote('智能预填失败：' + String((e as Error).message || e));
    } finally {
      setCardBusy('idle');
    }
  }, [postCards, env, vars]);

  const oneclickCards = useCallback(async () => {
    setCardBusy('oneclick'); setCardNote(null); setExtractErr(null);
    try {
      const r = await postCards('/api/cards/oneclick');
      const d = (r.design || {}) as Record<string, unknown>;
      const dnum = (k: string) => (d[k] != null && Number.isFinite(Number(d[k])) ? Number(d[k]) : null);
      const nextVars: DesignVars = {
        ...vars,
        ...(dnum('taper_ratio') != null ? { taper_ratio: dnum('taper_ratio')! } : {}),
        ...(dnum('arm_overhang_mm') != null ? { arm_overhang_mm: dnum('arm_overhang_mm')! } : {}),
        ...(dnum('screw_count') != null ? { screw_count: dnum('screw_count')! } : {}),
        ...(d.section_id ? { section_id: String(d.section_id) } : {}),
      };
      setVars(nextVars);
      if (dnum('kg_left') != null) setKgLeft(dnum('kg_left')!);
      if (dnum('kg_right') != null) setKgRight(dnum('kg_right')!);
      const rm = (r.request && r.request.material) || null;
      if (rm) setMaterial((p) => ({ ...p, ...rm }));

      const model0 = (r.model || {}) as {
        nodes?: Array<Record<string, unknown>>; bars?: Array<Record<string, unknown>>;
        fixed_nodes?: unknown[]; load_nodes?: unknown[];
      };
      const fixedSet = new Set<string>((model0.fixed_nodes || []).map((x) => String(x)));
      const loadSet = new Set<string>((model0.load_nodes || []).map((x) => String(typeof x === 'object' && x ? (x as { id: unknown }).id : x)));
      const nodes = (model0.nodes || []).map((n) => ({
        id: String(n.id), x: Number(n.x), y: Number(n.y), z: Number(n.z),
        fixed: fixedSet.has(String(n.id)),
        hang: loadSet.has(String(n.id)) ? ('load' as const) : undefined,
      }));
      const bars = (model0.bars || []).map((b) => ({
        id: String(b.id), n1: String(b.n1), n2: String(b.n2),
        group: String(b.group || 'column'), section: String(b.section || nextVars.section_id),
      }));
      if (!nodes.length || !bars.length) throw new Error('一键生成未返回结构');
      const m: Model = { nodes, bars };
      undoRef.current.push(modelRef.current); redoRef.current = [];
      modelRef.current = m; setModel(m); setDirty(true); setHistVer((v) => v + 1);
      setActiveStage(5); setSelection({ kind: 'none' }); setAdopted(true);
      const e = envelopeFromModel(m, nextVars);
      e.levels = dnum('levels') || e.levels;
      e.section = d.section_id ? String(d.section_id) : nextVars.section_id;
      setEnv(e);
      const cs = (r.criteria || []) as Array<{ pass?: boolean | null }>;
      const nPass = cs.filter((c) => c.pass === true).length;
      setCardNote(`一键生成：${nodes.length} 节点 / ${bars.length} 杆 · 判据通过 ${nPass}/${cs.length}` +
        (Array.isArray(r.warnings) && r.warnings.length ? ` · 兜底 ${r.warnings.length} 项` : ''));
    } catch (e) {
      setCardNote('一键生成失败：' + String((e as Error).message || e));
    } finally {
      setCardBusy('idle');
    }
  }, [postCards, vars]);

  /* ---------- 版本提交 / 导出 / 批量 / DXF ---------- */
  const envForExport = (): Envelope | null => (isEnvelopeReady(env) ? env : (modelRef.current.nodes.length ? envelopeFromModel(modelRef.current, vars) : null));
  const figureQuery = () => {
    const q = new URLSearchParams();
    const e = envForExport();
    if (e) {
      q.set('height', String(e.heightMm));
      q.set('base', String(e.baseHalfMm * 2));
      q.set('top', String(e.topHalfMm * 2));
      q.set('arm', String(Math.max(1, Math.round(e.armHalfMm - e.topHalfMm))));
      q.set('layers', String(e.levels));
    }
    q.set('section', vars.section_id);
    q.set('screw', String(vars.screw_count));
    return q;
  };
  const downloadHref = (href: string) => {
    const a = document.createElement('a');
    a.href = href;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const exportSvg = () => {
    const q = figureQuery();
    q.set('view', 'side');
    q.set('download', '1');
    downloadHref('/api/figure/svg?' + q.toString());
    setToolNote('已请求图件 SVG（侧视，按当前几何投影）');
  };

  const exportCsv = () => {
    const q = figureQuery();
    q.set('mesh', 'generated');
    downloadHref('/api/kernel/calc-book.csv?' + q.toString());
    setToolNote('已请求计算书 CSV');
  };

  const exportPackage = async () => {
    setToolBusy('package'); setToolNote(null);
    try {
      const r = await fetch('/api/evidence/package.zip');
      if (!r.ok) {
        let j: { error?: string } | null = null;
        try { j = await r.json(); } catch { /* 非 JSON */ }
        setToolNote('离线包不可用：' + ((j && j.error) || ('HTTP ' + r.status)));
        return;
      }
      const blob = await r.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'tower-evidence-offline.zip';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1500);
      setToolNote('离线证据包已下载');
    } catch (e) {
      setToolNote('离线包失败：' + String((e as Error).message || e));
    } finally { setToolBusy('idle'); }
  };

  const commitVersion = async () => {
    setToolBusy('commit'); setToolNote(null);
    try {
      const info = await fetch('/api/design/commit', { cache: 'no-store' }).then((r) => r.json());
      const base = Number(info && info.local && info.local.seq) || 0;
      const m = modelRef.current;
      const schema = {
        nodes: m.nodes.map((n) => ({ id: n.id, x: n.x, y: n.y, z: n.z })),
        bars: m.bars.map((b) => ({ id: b.id, n1: b.n1, n2: b.n2, group: b.group, section: b.section })),
        fixed_nodes: m.nodes.filter((n) => n.fixed).map((n) => n.id),
        load_nodes: m.nodes.filter((n) => n.hang).map((n) => ({ id: n.id })),
      };
      if (!schema.nodes.length || !schema.bars.length) throw new Error('当前没有结构可提交');
      const r = await fetch('/api/design/commit', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          schema, patch: { ops: [{ op: 'no_op' }] }, version: base, material,
          criteria_config: { gamma_m: 1.5, euler_mu: 1.0, gamma_R: 1.5, screw_count: vars.screw_count, screws_per_foot: vars.screw_count },
          case_id: 'V1-commit',
        }),
      }).then((x) => x.json());
      if (r.verdict === 'committed') {
        setToolNote(`已提交 v${r.version}（${r.all_pass ? '全过' : '有未过'}）· 版本历史已更新`);
      } else {
        setToolNote(`提交被拒（${r.code || r.verdict}）：${r.note || r.solve_error || ''}`);
      }
      await loadVersions();
    } catch (e) {
      setToolNote('提交失败：' + String((e as Error).message || e));
    } finally { setToolBusy('idle'); }
  };

  const runPickSection = async () => {
    setToolBusy('pick'); setToolNote(null);
    try {
      /* 抽取到的 design_init/material 优先；未上传则用当前左栏值（如实标注为当前参数） */
      const base: Record<string, unknown> = extract && extract.design_init
        ? { ...(extract.design_init as Record<string, unknown>), ...(extract.material || {}) }
        : {
            section_id: vars.section_id, screw_count: vars.screw_count,
            E_GPa: material.E_GPa, density_g_cm3: material.density_g_cm3,
            tensile_MPa: material.tensile_MPa, compressive_MPa: material.compressive_MPa,
          };
      const r = await fetch('/api/parse/pick-section', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ extracted: base }),
      }).then((x) => x.json());
      if (!r.ok) throw new Error(r.error || '截面选择失败');
      setPickRes(r as Record<string, unknown>);
      const ch = r.chosen as { section_id?: string } | null;
      setToolNote(ch?.section_id ? `截面实算选择：${ch.section_id}（${String(r.mode)}）` : `无满足六判据的截面（${String(r.mode)}），须人工确认`);
    } catch (e) {
      setToolNote('截面选择失败：' + String((e as Error).message || e));
    } finally { setToolBusy('idle'); }
  };

  const runSweep = async () => {
    setToolBusy('sweep'); setToolNote(null);
    try {
      const m = modelRef.current;
      if (!m.nodes.length || !m.bars.length) throw new Error('当前没有结构可扫描');
      const r = await fetch('/api/design/sweep', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          structure: {
            nodes: m.nodes.map((n) => ({ id: n.id, x: n.x, y: n.y, z: n.z })),
            bars: m.bars.map((b) => ({ id: b.id, n1: b.n1, n2: b.n2, group: b.group, section: b.section })),
            fixed_nodes: m.nodes.filter((n) => n.fixed).map((n) => n.id),
            load_nodes: m.nodes.filter((n) => n.hang).map((n) => ({ id: n.id })),
          },
          options: { param: 'section' },
        }),
      }).then((x) => x.json());
      if (!r.ok) throw new Error(r.error || '扫描失败');
      setSweepRes(r as Record<string, unknown>);
      const rows = Array.isArray(r.rows) ? r.rows.length : 0;
      const cross = r.crossing as { first_fully_ok?: string | null } | undefined;
      setToolNote(`阈值扫描完成：${rows} 档截面${cross?.first_fully_ok ? `，首档全过 ${cross.first_fully_ok}` : '，无全过档'}`);
    } catch (e) {
      setToolNote('阈值扫描失败：' + String((e as Error).message || e));
    } finally { setToolBusy('idle'); }
  };

  const runBatch = async () => {
    setToolBusy('batch'); setToolNote(null);
    try {
      const body = {
        schema_version: '1.0', case_id: 'V1-batch', solver: 'formula', source: 'v1_batch',
        structure: { preset: 'transmission_tower', design_variables: vars },
        material,
        criteria_config: { gamma_m: 1.5, euler_mu: 1.0, gamma_R: 1.5, screw_count: vars.screw_count, screws_per_foot: vars.screw_count },
        custom_loads: { kg_left: kgLeft, kg_right: kgRight, hold_s: 10, label: 'L2 不对称' },
      };
      const r = await fetch('/api/design/simulate/all', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      }).then((x) => x.json());
      if (!r.ok) throw new Error(r.error || '批量求解失败');
      const lv = Array.isArray(r.levels) ? r.levels : [];
      setBatch(lv as Array<Record<string, unknown>>);
      setToolNote(`批量求解完成：${lv.length} 个工况`);
    } catch (e) {
      setToolNote('批量求解失败：' + String((e as Error).message || e));
    } finally { setToolBusy('idle'); }
  };

  const handleDxf = async (file: File) => {
    setDxfNote(null);
    try {
      const text = await file.text();
      const r = await fetch('/api/parse/cad', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, filename: file.name }),
      }).then((x) => x.json());
      if (r.error) throw new Error(r.error);
      const n = Array.isArray(r.nodes) ? r.nodes.length : (Array.isArray(r.points) ? r.points.length : '—');
      const b = Array.isArray(r.bars) ? r.bars.length : (Array.isArray(r.edges) ? r.edges.length : '—');
      setDxfNote(`DXF 解析：${file.name} · 节点 ${n} / 杆件 ${b}（只解析，不自动覆盖画布）`);
    } catch (e) {
      setDxfNote('DXF 解析失败：' + String((e as Error).message || e));
    }
  };


  /* 计算书导出：Word（.docx，对齐参考交付包 calc_book.docx）；图纸测量预览图作为图件证据嵌入 */
  const exportReport = async () => {
    const images: Array<{ label: string; dataUrl: string }> = [];
    if (drawingPreview) {
      try {
        const blob = await (await fetch(drawingPreview)).blob();
        images.push({ label: '图纸像素测量页（正投影侧视）', dataUrl: await new Promise<string>((res, rej) => {
          const fr = new FileReader();
          fr.onload = () => res(String(fr.result));
          fr.onerror = () => rej(fr.error);
          fr.readAsDataURL(blob);
        }) });
      } catch { /* 图不可用不阻塞导出 */ }
    }
    await downloadReportDocx({
      vars,
      material,
      loads: { kgLeft, kgRight },
      model,
      sim,
      solve,
      fields: mapped?.fields,
      sourceName: parsed?.filename,
      title: '输电塔设计计算书（实测）',
      loadCases: [
        { label: '本次实算', totalKg: kgLeft + kgRight, dist: `左 ${kgLeft} / 右 ${kgRight} kg`, note: dirty ? '手改结构 · 结构通道（generic）实算' : '控制工况' },
      ],
      images,
    });
  };

  /* 上传 → 解析 → 云端抽取 → 对照 */
  const handleFile = useCallback(async (file: File) => {
    setExtractErr(null);
    setShowReview(false);
    setExtractBusy('parsing');
    try {
      const doc = await parseFile(file);
      setParsed(doc);
      setExtractBusy('extracting');
      const res = await runExtract(doc);
      if (!res.ok) {
        setExtractErr(res.error || '抽取失败');
        return;
      }
      setExtract(res);
      setMapped(mapExtraction(res, SECTION_LIST));
      setShowReview(true);
    } catch (e) {
      setExtractErr(String((e as Error).message || e));
    } finally {
      setExtractBusy('idle');
    }
  }, []);

  const adopt = useCallback(async () => {
    if (!mapped) return;
    const nextVars = { ...vars, ...mapped.vars } as DesignVars;
    const nextMat = { ...material, ...mapped.material } as Material;
    const kl = mapped.loads.kg_left ?? kgLeft;
    const kr = mapped.loads.kg_right ?? kgRight;
    setVars(nextVars);
    setMaterial(nextMat);
    setKgLeft(kl);
    setKgRight(kr);
    setShowReview(false);
    setAdopted(true);
    const nextEnv = envelopeFromExtraction(extract, env);
    if (isEnvelopeReady(nextEnv)) {
      applyEnvelope(nextEnv);
    } else {
      await run(nextVars, kl, kr, nextMat);
    }
  }, [mapped, extract, env, applyEnvelope, vars, material, kgLeft, kgRight, run]);

  const reextract = useCallback(async () => {
    if (!parsed) return;
    setExtractBusy('extracting');
    setExtractErr(null);
    try {
      const res = await runExtract(parsed);
      if (!res.ok) {
        setExtractErr(res.error || '抽取失败');
        return;
      }
      setExtract(res);
      setMapped(mapExtraction(res, SECTION_LIST));
      setShowReview(true);
    } finally {
      setExtractBusy('idle');
    }
  }, [parsed]);

  /* 阶段 3：PDF 图纸像素测量（塔身黄色块 + 横担绿色块） */
  const measureDrawing = useCallback(async () => {
    if (!parsed?.allPages?.length) return;
    setDrawingBusy(true);
    setExtractErr(null);
    try {
      const di = (extract?.design_init || {}) as Record<string, unknown>;
      const anchorH = Number(di.tower_height_mm) || null;
      const anchorB = Number(di.base_width_mm) || null;
      const r = await findDrawingPage(parsed.allPages, anchorH, anchorB);
      if (!r) {
        setExtractErr('图纸测量：未在 PDF 页里找到彩色结构图（黄色塔身色块不足），不做猜测');
        return;
      }
      setDrawing(r.best);
      setDrawingPreview(r.preview);
      setShowDrawing(true);
    } catch (e) {
      setExtractErr('图纸测量失败：' + String((e as Error).message || e));
    } finally {
      setDrawingBusy(false);
    }
  }, [parsed, extract]);

  /* 下一步引导：按当前状态只给一个动作（放在所有动作定义之后，避免 TDZ） */
  const nextStep = useMemo(() => {
    if (!parsed) return { label: '上传计算书', hint: '支持 PDF / DOCX / 图片；上传后自动读出几何与材料', act: () => fileRef.current?.click() };
    if (extract && !adopted) return { label: '确认解读结果', hint: '逐项核对原文证据，再采用', act: () => setShowReview(true) };
    if (!isEnvelopeReady(env)) return { label: '测量图纸（可选）', hint: '从 PDF 图页量出塔高/底宽/横担，补齐包络', act: () => void measureDrawing() };
    return { label: '导出计算书', hint: '参数、证据、判据、边界一次带走', act: () => exportReport() };
  }, [parsed, extract, adopted, env, measureDrawing, exportReport]);

  /* 向导门控：线性步骤 + 解锁条件（主页引导，不是状态导航）；未解锁的步骤点不动并说明缺什么 */
  const stepGate = useMemo(() => {
    const done2 = !!extract && adopted;
    return [
      { id: 1, unlocked: true, done: !!parsed, need: '先上传计算书' },
      { id: 2, unlocked: !!parsed, done: done2, need: '需要已上传并解读完成' },
      { id: 3, unlocked: !!parsed || !!extract, done: model.nodes.length > 0, need: '需要已完成解读' },
      { id: 4, unlocked: true, done: true, need: '' },
      { id: 5, unlocked: model.nodes.length > 0, done: !!sim || !!solve, need: '需要结构已生成（第 3 步）' },
    ];
  }, [parsed, extract, adopted, model.nodes.length, sim, solve]);

  /* 每步「输入 → 输出」：全部动态实时值，不用静态占位小字 */
  const stageIO = useMemo(() => {
    const io: Array<{ i: string; o: string }> = [
      { i: parsed ? parsed.filename : '未上传 · PDF / DOCX / 图片', o: parsed?.note ?? '读出文本层与内嵌图' },
      { i: '文本层 + 图 · 送模型', o: mapped ? `读出 ${mapped.fields.length} 项 · 采用 ${mapped.fields.filter((f) => f.status === 'adopted').length} 项` : '解读中 · 设计变量 / 材料 / 工况' },
      { i: '塔高 / 底宽 / 顶宽 / 横担', o: `${model.nodes.length} 节点 · ${model.bars.length} 杆件 · 柱脚 ${model.nodes.filter((n) => n.fixed).length} · 挂点 ${model.nodes.filter((n) => n.hang).length}` },
      { i: `E ${material.E_GPa} GPa · ${vars.section_id} · 螺钉 ${vars.screw_count}`, o: `左 ${kgLeft} / 右 ${kgRight} kg · 判据配置就绪` },
      { i: '结构 + 工况 + 判据', o: sim ? `位移 ${sim.max_disp_mm?.toFixed(3) ?? '—'} mm · σ ${sim.max_stress_MPa?.toFixed(3) ?? '—'} MPa` : '待求解' },
    ];
    return io;
  }, [parsed, mapped, model, material, vars, kgLeft, kgRight, sim]);

  const gotoStep = useCallback((id: number) => {
    const g = stepGate[id - 1];
    if (!g || !g.unlocked) return;
    setActiveStage(id);
    if (id === 2 && extract && !adopted) setShowReview(true);
  }, [stepGate, extract, adopted]);

  const prevStep = useCallback(() => {
    for (let i = activeStage - 2; i >= 0; i -= 1) {
      if (stepGate[i].unlocked) { setActiveStage(i + 1); return; }
    }
  }, [activeStage, stepGate]);

  /* 「下一步」：当前步动作优先（未上传→去上传；待确认→开对照），动作完成后自动推进 */
  const nextStepAction = useCallback(() => {
    if (activeStage === 1) { if (parsed) gotoStep(2); else fileRef.current?.click(); return; }
    if (activeStage === 2) { if (extract && !adopted) setShowReview(true); else gotoStep(3); return; }
    if (activeStage === 3) { gotoStep(4); return; }
    if (activeStage === 4) { gotoStep(5); return; }
    exportReport();
  }, [activeStage, parsed, extract, adopted, gotoStep, exportReport]);

  const drawingSuggestion: DrawingSuggestion | null = useMemo(() => {
    if (!drawing || !drawing.mm) return null;
    const { base, armSpan, armZ } = drawing.mm;
    if (!base || !armSpan || !armZ) return null;
    const taper = drawing.ratios.taper;
    const halfAtArm = base / 2 - taper * armZ;
    const overhang = Math.round(armSpan / 2 - halfAtArm);
    if (taper <= 0 || overhang <= 0 || overhang > drawing.mm.height / 2) return null;

    /* 内核按赛题包络校验（挂点 500 / 收分 0.125），像素实测存在 ±2% 误差。
       若实测与标注的偏差在 5% 内，采用标注值，并把偏差如实写出来。 */
    const di = (extract?.design_init || {}) as Record<string, unknown>;
    const printedTaper = Number(di.taper_ratio) || null;
    const printedOverhang = mapped?.vars.arm_overhang_mm ?? null;
    const near = (a: number, b: number | null) => b != null && Math.abs(a - b) / Math.max(Math.abs(b), 1e-6) <= 0.05;
    const useTaper = near(taper, printedTaper) ? printedTaper! : taper;
    const useOverhang = near(overhang, printedOverhang) ? printedOverhang! : overhang;
    const devT = printedTaper ? (Math.abs(taper - printedTaper) / printedTaper * 100).toFixed(1) : null;
    const devO = printedOverhang ? (Math.abs(overhang - printedOverhang) / printedOverhang * 100).toFixed(1) : null;

    return {
      taper_ratio: Number(useTaper.toFixed(4)),
      arm_overhang_mm: Math.round(useOverhang),
      note:
        `图纸实测 收分 ${taper} / 悬挑 ${overhang}mm` +
        (printedTaper && printedOverhang
          ? `，与标注偏差 ${devT}% / ${devO}%（赛题图为示意图，非等比例）→ 按标注 ${printedTaper} / ${printedOverhang} 采用，内核包络校验可通过`
          : '（无文字标注可核对，直接采用实测值）'),
    };
  }, [drawing, extract, mapped]);

  const adoptDrawing = useCallback(async () => {
    if (!drawingSuggestion) return;
    const next = { ...vars, taper_ratio: drawingSuggestion.taper_ratio, arm_overhang_mm: drawingSuggestion.arm_overhang_mm };
    setVars(next);
    setShowDrawing(false);
    const merged = mergeDrawing(env, drawing);
    if (isEnvelopeReady(merged)) {
      applyEnvelope(merged);
    } else {
      await run(next, kgLeft, kgRight, material);
    }
  }, [drawingSuggestion, drawing, env, applyEnvelope, vars, kgLeft, kgRight, material, run]);

  /* 手改几何 → 结构通道实算（preset=generic），成功后清掉「未提交」 */
  useEffect(() => {
    if (!dirty || model.nodes.length === 0) return undefined;
    let cancelled = false;
    const timer = setTimeout(async () => {
      const [s1, s2] = await Promise.all([
        simulateStructure(modelRef.current, material, kgLeft, kgRight, vars.screw_count),
        solveStructure(modelRef.current, material, kgLeft, kgRight, vars.screw_count),
      ]);
      if (cancelled) return;
      if (!s1.ok || !s1.nodes) {
        setErr(s1.error || '结构通道求解失败');
        return;
      }
      if (s2.error) {
        setErr(s2.error);
        return;
      }
      setSim(s1);
      setSolve(s2);
      setErr(null);
      setDirty(false);
    }, 700);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [dirty, model, material, kgLeft, kgRight, vars.screw_count]);

  return (
    <div className="flex h-screen flex-col bg-canvas" data-page="workbench">
      {/* ===== 顶栏 ===== */}
      <header className="z-30 shrink-0 border-b border-hairline bg-white/85 backdrop-blur-xl">
        <div className="flex h-[52px] items-center gap-3 px-4">
          <button
            onClick={onBack}
            className="rounded-lg px-2.5 py-1.5 text-[13px] font-medium text-sub transition hover:bg-canvas hover:text-ink"
          >
            ‹ 返回
          </button>
          <div className="h-4 w-px bg-line" />
          <span className="text-[14px] font-semibold tracking-tight">输电塔 · 设计工作台</span>
          <span className="rounded-md bg-canvas px-1.5 py-0.5 text-[10.5px] font-semibold text-sub">1.0</span>
          {dirty && (
            <span className="rounded-md bg-amber-50 px-1.5 py-0.5 text-[10.5px] font-semibold text-amber-700">
              已手改 · 未提交求解
            </span>
          )}
          <div className="ml-auto flex items-center gap-3">
            {/* Node 本地内核状态 */}
            <div className="flex items-center gap-1.5">
              <span className={`h-1.5 w-1.5 rounded-full ${kern.probing || loading ? 'bg-amber-500' : err ? 'bg-warn' : 'bg-ok'}`} />
              <span className="text-[12px] text-sub">{loading ? '内核求解中' : err ? '内核异常' : kern.label}</span>
            </div>
            {/* Supabase 云端状态 */}
            <div className="flex items-center gap-1.5 border-l border-line pl-3">
              <span className={`h-1.5 w-1.5 rounded-full ${supa.ok ? 'bg-ok' : 'bg-warn'}`} />
              <span className="text-[12px] text-sub">{supa.label}</span>
            </div>
            {/* 显眼的导出入口 */}
            {(sim || parsed) && (
              <>
                <div className="ml-2 h-4 w-px bg-line" />
                <button onClick={exportReport} className="rounded-lg border border-action/30 bg-action/10 px-3 py-1 text-[12px] font-semibold text-action transition hover:bg-action/15">
                  导出计算书 Word
                </button>
                <button onClick={exportJson} className="rounded-lg border border-line px-3 py-1 text-[12px] text-sub transition hover:border-ink/30 hover:text-ink">
                  导出模型
                </button>
              </>
            )}
          </div>
        </div>

        {/* 业务状态条：告诉用户当前业务到哪了 + 一个主按钮。不展示施工过程。 */}
        <div className="flex items-center gap-3 border-t border-hairline px-4 py-1.5">
          {/* 业务状态标签（不是施工阶段号） */}
          {!parsed ? (
            <span className="text-[12px] text-sub">未上传计算书</span>
          ) : !adopted ? (
            <span className="text-[12px] text-sub">
              已解析 {extract?.word_count ?? '?'} 字
              {extract?.image_count != null ? ` · 内嵌图 ${extract.image_count} 张` : ''}
              {extract?.facts_total != null ? ` · 抽取 ${extract.facts_total} 项` : ''}
            </span>
          ) : sim && c3 != null ? (
            <span className="text-[12px] text-sub">
              位移 {sim.displacement_mm?.toFixed(3)}mm · σ {sim.max_stress_mpa?.toFixed(3)}MPa
              {c3.pass ? '' : <> · <span className="text-warn">C-3 未过</span></>}
            </span>
          ) : (
            <span className="text-[12px] text-sub">已就绪 · 18 节点 / 56 杆件</span>
          )}

          <button
            onClick={nextStepAction}
            className="ml-auto shrink-0 rounded-lg bg-action px-4 py-1.5 text-[12.5px] font-semibold text-white transition hover:bg-actionHover"
          >
            {nextStep.label}
          </button>
        </div>
      </header>

      <main className="relative flex min-h-0 flex-1">
        {drawer !== 'none' && (
          <div className="absolute inset-0 z-20 bg-black/10 lg:hidden" onClick={() => setDrawer('none')} />
        )}
        {/* ===== 左栏：来源与参数（窄屏隐藏，用工具条抽屉） ===== */}
        <aside className={`thin-scroll w-[268px] shrink-0 overflow-y-auto border-r border-hairline bg-white/60 p-3.5 ${
          drawer === 'left' ? 'absolute inset-y-0 left-0 z-30 block shadow-lift' : 'hidden lg:block'
        }`}>
          <Section title="计算书来源">
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const f = e.dataTransfer.files?.[0];
                if (f) void handleFile(f);
              }}
              className="rounded-xl border border-dashed border-line bg-white px-3 py-4 text-center transition hover:border-action/60"
            >
              <div className="text-[12px] font-medium text-ink">拖入计算书 / 点击选择</div>
              <div className="mt-0.5 text-[10.5px] text-faint">PDF · DOCX · 图片（≤4 图送模型）</div>
              <button
                onClick={() => fileRef.current?.click()}
                className="mt-2 rounded-lg bg-ink px-3 py-1 text-[11.5px] font-medium text-white transition hover:bg-black"
              >
                选择文件
              </button>
              <input
                ref={fileRef}
                type="file"
                accept=".pdf,.docx,.png,.jpg,.jpeg,.webp"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleFile(f);
                  e.currentTarget.value = '';
                }}
              />
            </div>
            {extractBusy !== 'idle' && (
              <div className="flex items-center gap-2 text-[11.5px] text-action">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-action" />
                {extractBusy === 'parsing' ? '解析文件中…' : '云端抽取中…'}
              </div>
            )}
            {parsed && (
              <div className="rounded-lg border border-hairline bg-white px-2.5 py-1.5">
                <div className="truncate font-mono text-[11px] text-sub">{parsed.filename}</div>
                {parsed.note && <div className="mt-0.5 text-[10.5px] leading-relaxed text-faint">{parsed.note}</div>}
              </div>
            )}
            {extract && (
              <button
                onClick={() => setShowReview(true)}
                className="w-full rounded-lg border border-action/30 bg-actionSoft py-1.5 text-[11.5px] font-medium text-action"
              >
                查看解读对照（{mapped?.fields.filter((f) => f.status === 'adopted').length ?? 0} 项已采用）
              </button>
            )}
            {!!parsed?.allPages?.length && (
              <button
                onClick={() => void measureDrawing()}
                disabled={drawingBusy}
                className="w-full rounded-lg border border-line bg-white py-1.5 text-[11.5px] font-medium text-sub transition hover:border-ink/30 hover:text-ink disabled:opacity-60"
              >
                {drawingBusy ? '测量图纸中…' : '图纸像素测量（塔身 / 横担）'}
              </button>
            )}
            {extractErr && (
              <div className="rounded-lg border border-warn/25 bg-red-50 p-2 text-[11px] leading-relaxed text-warn">{extractErr}</div>
            )}
          </Section>

          <Section title="卡片装配（一键）">
            <div className="grid grid-cols-2 gap-1.5">
              <button
                onClick={() => void prefillCards()}
                disabled={cardBusy !== 'idle'}
                className="rounded-lg border border-line bg-white py-1.5 text-[11.5px] font-medium text-sub transition hover:border-ink/30 hover:text-ink disabled:opacity-60"
              >
                {cardBusy === 'prefill' ? '预填中…' : '智能预填'}
              </button>
              <button
                onClick={() => void oneclickCards()}
                disabled={cardBusy !== 'idle'}
                className="rounded-lg bg-action py-1.5 text-[11.5px] font-semibold text-white transition hover:bg-actionHover disabled:opacity-60"
              >
                {cardBusy === 'oneclick' ? '生成中…' : '一键生成'}
              </button>
            </div>
            <div className="text-[10px] leading-relaxed text-faint">卡片 → towerGen 生成三维 → 内核实算；缺值按 reference 兜底并逐条标注，不冒充抽取值。</div>
            {cardNote && (
              <div className="rounded-lg bg-canvas px-2 py-1.5 text-[10.5px] leading-relaxed text-sub">{cardNote}</div>
            )}
          </Section>

          <Section title="版本 · 导出 · 批量">
            <div className="grid grid-cols-2 gap-1.5">
              <button
                onClick={() => void commitVersion()}
                disabled={toolBusy !== 'idle'}
                className="rounded-lg bg-ink py-1.5 text-[11.5px] font-medium text-white transition hover:bg-black disabled:opacity-60"
              >
                {toolBusy === 'commit' ? '提交中…' : '提交版本'}
              </button>
              <button
                onClick={() => void runBatch()}
                disabled={toolBusy !== 'idle'}
                className="rounded-lg border border-line bg-white py-1.5 text-[11.5px] font-medium text-sub transition hover:border-ink/30 hover:text-ink disabled:opacity-60"
              >
                {toolBusy === 'batch' ? '求解中…' : '批量求解'}
              </button>
              <button onClick={exportSvg} className="rounded-lg border border-line bg-white py-1.5 text-[11.5px] font-medium text-sub transition hover:border-ink/30 hover:text-ink">图件 SVG</button>
              <button onClick={exportCsv} className="rounded-lg border border-line bg-white py-1.5 text-[11.5px] font-medium text-sub transition hover:border-ink/30 hover:text-ink">计算书 CSV</button>
              <button
                onClick={() => void exportPackage()}
                disabled={toolBusy !== 'idle'}
                className="rounded-lg border border-line bg-white py-1.5 text-[11.5px] font-medium text-sub transition hover:border-ink/30 hover:text-ink disabled:opacity-60"
              >
                {toolBusy === 'package' ? '打包中…' : '离线证据包'}
              </button>
              <button onClick={() => dxfRef.current?.click()} className="rounded-lg border border-line bg-white py-1.5 text-[11.5px] font-medium text-sub transition hover:border-ink/30 hover:text-ink">解析 DXF</button>
              <button
                onClick={() => void runPickSection()}
                disabled={toolBusy !== 'idle'}
                className="rounded-lg border border-line bg-white py-1.5 text-[11.5px] font-medium text-sub transition hover:border-ink/30 hover:text-ink disabled:opacity-60"
              >
                {toolBusy === 'pick' ? '实算中…' : '截面自动选择'}
              </button>
              <button
                onClick={() => void runSweep()}
                disabled={toolBusy !== 'idle'}
                className="rounded-lg border border-line bg-white py-1.5 text-[11.5px] font-medium text-sub transition hover:border-ink/30 hover:text-ink disabled:opacity-60"
              >
                {toolBusy === 'sweep' ? '扫描中…' : '截面阈值扫描'}
              </button>
              <input
                ref={dxfRef}
                type="file"
                accept=".dxf"
                className="hidden"
                onChange={(e) => { const f = e.target.files?.[0]; if (f) void handleDxf(f); e.currentTarget.value = ''; }}
              />
            </div>
            {toolNote && <div className="rounded-lg bg-canvas px-2 py-1.5 text-[10.5px] leading-relaxed text-sub">{toolNote}</div>}
            {dxfNote && <div className="rounded-lg bg-canvas px-2 py-1.5 text-[10.5px] leading-relaxed text-sub">{dxfNote}</div>}

            {pickRes && (
              <div className="rounded-lg border border-hairline bg-white p-2 text-[10.5px] leading-relaxed">
                <div className="mb-0.5 font-semibold text-ink">
                  截面自动选择 · {String(pickRes.mode ?? '—')} ·{' '}
                  {(pickRes.chosen as { section_id?: string } | null)?.section_id
                    ? <span className="text-ok">选定 {String((pickRes.chosen as { section_id?: string }).section_id)}</span>
                    : <span className="text-warn">无满足六判据的截面</span>}
                </div>
                {Array.isArray(pickRes.notes) && (pickRes.notes as string[]).slice(0, 3).map((n, i) => (
                  <div key={i} className="text-sub">· {n}</div>
                ))}
                {Array.isArray(pickRes.trials) && (pickRes.trials as Array<Record<string, unknown>>).slice(0, 4).map((t, i) => (
                  <div key={i} className="mt-0.5 font-mono text-faint">
                    {String(t.section ?? '—')} · {String((t.nodes as number) ?? '?')} 节点 / {String((t.bars as number) ?? '?')} 杆 ·{' '}
                    {Array.isArray(t.fails) && (t.fails as string[]).length ? `未过 ${(t.fails as string[]).join('、')}` : '六判据通过或不可判定'}
                  </div>
                ))}
              </div>
            )}

            {sweepRes && Array.isArray(sweepRes.rows) && (
              <div className="rounded-lg border border-hairline p-1.5">
                <div className="mb-1 text-[10.5px] font-semibold text-ink">
                  截面阈值扫描{(() => {
                    const c = sweepRes.crossing as { first_fully_ok?: string | null; note?: string } | undefined;
                    return c?.first_fully_ok ? ` · 首档全过 ${c.first_fully_ok}` : ' · 无全过档';
                  })()}
                </div>
                <table className="w-full text-left text-[10.5px]">
                  <thead className="text-faint">
                    <tr><th className="py-0.5">截面</th><th>位移 mm</th><th>挠跨比</th><th>质量 g</th><th>状态</th></tr>
                  </thead>
                  <tbody className="font-mono text-[10.5px] text-ink">
                    {(sweepRes.rows as Array<Record<string, unknown>>).slice(0, 9).map((row, i) => (
                      <tr key={i} className="border-t border-hairline">
                        <td className="py-0.5">{String(row.x ?? '—')}</td>
                        <td>{row.max_disp_mm != null ? Number(row.max_disp_mm).toFixed(4) : '—'}</td>
                        <td>{row.defl_ratio != null ? Number(row.defl_ratio).toFixed(4) : '—'}</td>
                        <td>{row.mass_g != null ? Number(row.mass_g).toFixed(1) : '—'}</td>
                        <td>{row.error ? <span className="text-warn">失败</span> : row.status === 'ok' ? <span className="text-ok">满足</span> : row.status === 'near' ? <span className="text-warn">临界</span> : <span className="text-warn">超限</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {batch.length > 0 && (
              <div className="rounded-lg border border-hairline p-1.5">
                <table className="w-full text-left text-[10.5px]">
                  <thead className="text-faint">
                    <tr><th className="py-0.5">工况</th><th>位移 mm</th><th>应力 MPa</th><th>maxR</th></tr>
                  </thead>
                  <tbody className="font-mono text-[10.5px] text-ink">
                    {batch.map((lv, i) => (
                      <tr key={i} className="border-t border-hairline">
                        <td className="py-0.5">{String(lv.load_case ?? lv.case ?? `L${i + 1}`)}</td>
                        <td>{lv.max_disp_mm != null ? Number(lv.max_disp_mm).toFixed(4) : '—'}</td>
                        <td>{lv.max_stress_MPa != null ? Number(lv.max_stress_MPa).toFixed(3) : '—'}</td>
                        <td>{lv.max_R != null ? Number(lv.max_R).toFixed(3) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {versions.length > 0 && (
              <div className="rounded-lg border border-hairline p-1.5 text-[10.5px] text-sub">
                <div className="mb-1 font-semibold text-ink">版本历史（{versions.length}）</div>
                <div className="flex flex-col gap-1">
                  {versions.slice(-4).reverse().map((v, i) => (
                    <div key={i} className="flex items-center justify-between gap-2">
                      <span className="font-mono">v{String(v.version ?? '—')} · {String(v.verdict ?? '')}</span>
                      <a className="text-action hover:underline" href={`/api/design/commit/glb?version=${String(v.version ?? '')}`}>GLB</a>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {c3 && (
              <div className="rounded-lg border border-hairline bg-white p-2 text-[10.5px] leading-relaxed">
                <div className="mb-0.5 font-semibold text-ink">C-3 回放（{c3.pass === false ? '未过' : c3.pass === true ? '通过' : '不可判定'}）</div>
                <div className="text-sub">比值 <b className="font-mono">{c3.ratio != null ? Number(c3.ratio).toFixed(3) : '—'}</b>{c3.limit != null ? <> · 限值 <b className="font-mono">{String(c3.limit)}</b></> : null}</div>
                {solve?.meta?.failure_sequence?.length ? (
                  <div className="mt-0.5 text-faint">破坏顺序：{solve.meta.failure_sequence.join(' → ')}</div>
                ) : null}
              </div>
            )}
          </Section>

          <Section title={extract ? '材料（解读值）' : '材料（默认值）'}>
            <div className="grid grid-cols-2 gap-1.5">
              {([
                ['E', `${material.E_GPa}`, 'GPa'],
                ['ρ', `${material.density_g_cm3}`, 'g/cm³'],
                ['抗拉', `${material.tensile_MPa}`, 'MPa'],
                ['抗压', `${material.compressive_MPa}`, 'MPa'],
              ] as [string, string, string][]).map(([k, v, u]) => (
                <div key={k} className="rounded-lg bg-canvas px-2 py-1.5">
                  <div className="text-[10px] text-faint">{k}</div>
                  <div className="font-mono text-[12px] text-ink">{v}<span className="ml-0.5 text-[9px] text-faint">{u}</span></div>
                </div>
              ))}
            </div>
          </Section>

          <Section title="几何">
            <NumField label="收分比" value={vars.taper_ratio} min={0.1} max={0.16} step={0.001} onChange={(v) => setVars((p) => ({ ...p, taper_ratio: v }))} />
            <NumField label="横担悬挑" unit="mm" value={vars.arm_overhang_mm} min={120} max={280} step={1} onChange={(v) => setVars((p) => ({ ...p, arm_overhang_mm: v }))} />
            <NumField label="横担高度" unit="mm" value={vars.arm_height_mm} min={60} max={110} step={1} onChange={(v) => setVars((p) => ({ ...p, arm_height_mm: v }))} />
          </Section>

          <Section title="截面">
            <select value={vars.section_id} onChange={(e) => setVars((p) => ({ ...p, section_id: e.target.value }))} className="field">
              {SECTION_OPTIONS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </Section>

          <Section title="荷载 · 二级不对称">
            <div className="grid grid-cols-2 gap-2">
              <NumField label="左挂点" unit="kg" value={kgLeft} min={0} max={10} step={0.5} onChange={setKgLeft} />
              <NumField label="右挂点" unit="kg" value={kgRight} min={0} max={10} step={0.5} onChange={setKgRight} />
            </div>
          </Section>

          <Section title="结构">
            <NumField
              label="塔身层数"
              unit="层"
              value={env.levels}
              min={2}
              max={30}
              step={1}
              onChange={(v) => {
                const base = isEnvelopeReady(env) ? env : envelopeFromModel(model, vars);
                const e = cloneEnvelope(base);
                e.levels = v;
                e.source.levels = 'user';
                applyEnvelope(e);
              }}
            />
            {isEnvelopeReady(env) ? (
              <div className="space-y-0.5 rounded-lg bg-canvas px-2 py-1.5 text-[10.5px] leading-relaxed text-sub">
                <div>塔高 {env.heightMm} · 底半宽 {env.baseHalfMm} · 顶半宽 {env.topHalfMm}</div>
                <div>横担 离地 {env.armZmm} / 半长 {env.armHalfMm} / 高 {env.armHeightMm}</div>
                <div className="text-faint">{model.nodes.length} 节点 · {model.bars.length} 杆件</div>
              </div>
            ) : (
              <div className="rounded-lg bg-amber-50 px-2 py-1.5 text-[10.5px] leading-relaxed text-amber-800">
                包络未齐：上传计算书后自动获得；也可直接按当前参数求解。
              </div>
            )}
            {env.warnings.map((w) => (
              <div key={w} className="text-[10px] leading-relaxed text-amber-700">· {w}</div>
            ))}
          </Section>

          <Section title="构造">
            <NumField label="柱脚螺钉" unit="颗" value={vars.screw_count} min={0} max={8} step={1} onChange={(v) => setVars((p) => ({ ...p, screw_count: v }))} />
          </Section>

          <div className="mt-4 space-y-2">
            <button
              onClick={resolveNow}
              disabled={loading}
              className="w-full rounded-xl bg-action py-2 text-[13px] font-semibold text-white transition hover:bg-actionHover disabled:opacity-60"
            >
              {loading ? '求解中…' : '重新求解'}
            </button>
            {dirty && (
              <button
                onClick={resolveNow}
                className="w-full rounded-xl border border-line bg-white py-2 text-[12.5px] font-medium text-sub transition hover:border-ink/30 hover:text-ink"
              >
                放弃手改 · 按参数重新生成
              </button>
            )}
          </div>

          {err && <div className="mt-3 rounded-lg border border-warn/25 bg-red-50 p-2.5 text-[12px] leading-relaxed text-warn">{err}</div>}

          <p className="mt-4 text-[10.5px] leading-relaxed text-faint">
            内核零内置公式，全部在服务端；本页只做参数注入、结构编辑与渲染。
          </p>
        </aside>

        {/* ===== 中栏：画布 ===== */}
        <section className="flex min-w-0 flex-1 flex-col">
          {/* 画布工具条：功能分组卡片（参考原版 design.html 范式） */}
          <div className="flex h-11 shrink-0 items-center gap-2 border-b border-hairline bg-white px-3">
            {/* 窄屏：参数抽屉按钮 */}
            <button
              onClick={() => setDrawer(drawer === 'left' ? 'none' : 'left')}
              className="rounded-md border border-line px-2 py-1 text-[11px] text-sub transition hover:border-ink/30 hover:text-ink lg:hidden"
            >
              参数
            </button>
            <span className="text-[11px] text-faint">
              {selection.kind === 'node' ? `节点 ${selection.id}` : selection.kind === 'bar' ? `杆件 ${selection.id}` : '未选中'}
            </span>

            {/* 视图组：2D/3D + 视角预设 */}
            <div className="flex items-center gap-0.5 rounded-md border border-hairline bg-white px-1.5 py-0.5">
              <Segmented
                value={dim}
                onChange={(v) => setDim(v as '2d' | '3d')}
                items={[{ v: '2d', label: '2D' }, { v: '3d', label: '3D' }]}
              />
              <span className="mx-0.5 h-3.5 w-px bg-hairline" />
              <Segmented
                value={preset}
                onChange={(v) => applyPreset(v as ViewPreset)}
                items={[
                  { v: 'iso', label: '轴测' },
                  { v: 'front', label: '正视' },
                  { v: 'side', label: '侧视' },
                  { v: 'top', label: '俯视' },
                ]}
              />
            </div>

            {/* 着色组 */}
            <div className="flex items-center gap-0.5 rounded-md border border-hairline bg-white px-1.5 py-0.5">
              <Segmented
                value={colorMode}
                onChange={(v) => setColorMode(v as 'group' | 'stress' | 'disp')}
                items={[
                  { v: 'group', label: '分组' },
                  { v: 'stress', label: '应力' },
                  { v: 'disp', label: '位移' },
                ]}
              />
            </div>

            {/* 统计 */}
            <span className="font-mono text-[10.5px] text-faint">
              {model.nodes.length} 节点 · {model.bars.length} 杆件
              {model0?.hang_center_distance_mm != null && <> · 挂点 {model0.hang_center_distance_mm}mm</>}
            </span>

            <div className="ml-auto flex items-center gap-1.5">
              {/* 操作组：撤销 / 重做 */}
              <div className="flex items-center gap-0.5 rounded-md border border-hairline bg-white px-1.5 py-0.5">
                <button onClick={undo} disabled={!undoRef.current.length} className="rounded px-2 py-0.5 text-[11px] text-sub transition hover:bg-canvas hover:text-ink disabled:opacity-35">撤销</button>
                <button onClick={redo} disabled={!redoRef.current.length} className="rounded px-2 py-0.5 text-[11px] text-sub transition hover:bg-canvas hover:text-ink disabled:opacity-35">重做</button>
              </div>

              {/* 工具组：检查 / 全屏 / 重置 / 清空 */}
              <div className="flex items-center gap-0.5 rounded-md border border-hairline bg-white px-1.5 py-0.5">
                <button
                  onClick={() => setDrawer(drawer === 'right' ? 'none' : 'right')}
                  className="rounded px-2 py-0.5 text-[11px] text-sub transition hover:bg-canvas hover:text-ink xl:hidden"
                >
                  检查
                </button>
                <button
                  onClick={() => setFull((f) => !f)}
                  className="rounded px-2 py-0.5 text-[11px] text-sub transition hover:bg-canvas hover:text-ink"
                >
                  {full ? '退出全屏' : '全屏'}
                </button>
                <button
                  onClick={() => { setView({ ...VIEW_PRESETS[preset], zoom: 1, panX: 0, panY: 0 }); }}
                  className="rounded px-2 py-0.5 text-[11px] text-sub transition hover:bg-canvas hover:text-ink"
                >
                  重置视图
                </button>
                <button
                  onClick={() => { setModel({ nodes: [], bars: [] }); setDirty(true); setSelection({ kind: 'none' }); }}
                  className="rounded px-2 py-0.5 text-[11px] text-warn transition hover:bg-red-50"
                >
                  清空
                </button>
              </div>
            </div>
          </div>

          {/* 画布本体（全屏时提升为 fixed 覆盖整屏） */}
          <div className={full ? 'fixed inset-0 z-50 bg-deep' : 'relative min-h-0 flex-1 bg-deep'}>
            {model.nodes.length > 0 ? (
              dim === '2d' ? (
                <Canvas2D
                  model={model}
                  selection={selection}
                  view={view}
                  colorMode={colorMode}
                  barValue={barValue}
                  nodeValue={nodeValue}
                  onSelect={setSelection}
                  onMoveNode={moveNode}
                  onView={(v) => setView((prev) => ({ ...prev, ...v }))}
                  onConnect={connectNodes}
                />
              ) : (
                <Canvas3D
                  model={model}
                  selection={selection}
                  view={view}
                  colorMode={colorMode}
                  barValue={barValue}
                  nodeValue={nodeValue}
                  onSelect={setSelection}
                  onMoveNode={moveNode}
                  onConnect={connectNodes}
                />
              )
            ) : (
              <div className="grid h-full place-items-center">
                <div className="text-center">
                  <div className="text-[13px] font-medium text-white/70">{loading ? '正在从云端内核拉取结构' : err ? '求解失败' : '画布空白'}</div>
                  <div className="mt-1 text-[11.5px] text-white/35">{loading ? 'simulate + solve 并行请求中' : '在左侧完成配置后点「重新求解」按几何生成结构'}</div>
                </div>
              </div>
            )}

            {/* HUD */}
            {full && (
              <button
                onClick={() => setFull(false)}
                className="absolute right-3 top-3 z-10 rounded-lg border border-white/20 bg-black/50 px-3 py-1.5 text-[12px] text-white backdrop-blur"
              >
                退出全屏（Esc）
              </button>
            )}
            <div className="pointer-events-none absolute left-3 top-3 rounded-lg border border-white/10 bg-black/35 px-2.5 py-1.5 font-mono text-[10.5px] leading-relaxed text-white/60 backdrop-blur">
              {dim === '2d'
                ? `方位 ${Math.round(view.yaw)}° · 仰角 ${Math.round(view.pitch)}° · 缩放 ${view.zoom.toFixed(2)}×`
                : `拖节点改位置（10mm 吸附）· 空白处左键旋转 · 滚轮缩放`}
            </div>

            {colorMode !== 'group' && (
              <div className="pointer-events-none absolute bottom-3 right-3 rounded-lg border border-white/10 bg-black/40 px-3 py-2 backdrop-blur">
                <div className="text-[10.5px] text-white/70">{colorMode === 'stress' ? '杆件应力' : '节点位移'}</div>
                <div className="mt-1 h-1.5 w-28 rounded" style={{ background: 'linear-gradient(90deg,#38bdf8,#f59e0b,#ef4444)' }} />
                <div className="mt-0.5 flex justify-between text-[9px] text-white/45"><span>低</span><span>高</span></div>
              </div>
            )}

            <div className="pointer-events-none absolute bottom-3 left-3 hidden rounded-lg border border-white/10 bg-black/35 px-2.5 py-1.5 text-[10.5px] text-white/55 backdrop-blur md:block">
              2D：拖空白旋转 · Shift+拖平移 · 滚轮缩放 · 拖节点改位置 · 悬停节点捕捉 · 选中后 Shift+点另一节点建杆
              <span className="mx-1.5 text-white/20">|</span>
              3D：拖节点改位置（10mm 吸附）· 悬停捕捉环 · 选中后 Shift+点另一节点建杆 / Del 删 / S 换截面 / F 柱脚
            </div>
          </div>
        </section>

        {/* ===== 右栏：对象 / 阶段 I/O / 结论 ===== */}
        <aside className={`thin-scroll w-[304px] shrink-0 overflow-y-auto border-l border-hairline bg-white/60 p-3.5 ${
          drawer === 'right' ? 'absolute inset-y-0 right-0 z-30 block shadow-lift' : 'hidden xl:block'
        }`}>
          <div className="rounded-xl border border-hairline bg-white p-3">
            <div className="text-[11px] font-semibold tracking-wide text-faint">选中对象</div>
            {selNode && (
              <div className="mt-2 space-y-1.5">
                <Row k="节点" v={selNode.id} mono />
                <Row k="坐标" v={`${selNode.x}, ${selNode.y}, ${selNode.z} mm`} mono />
                <Row k="约束" v={selNode.fixed ? '柱脚固定' : '自由'} />
                <Row k="挂点" v={selNode.hang ? '是' : '否'} />
                {selNodeSim && <Row k="位移" v={`${(selNodeSim.mag ?? 0).toFixed(3)} mm`} mono />}
                <Row k="连接杆" v={`${barsOfNode(model, selNode.id).length} 根`} />
                <button onClick={() => doOp({ op: 'toggle_foot', id: selNode.id })} className="mt-1 w-full rounded-lg border border-line py-1.5 text-[12px] text-sub transition hover:border-ink/30 hover:text-ink">
                  {selNode.fixed ? '取消柱脚约束' : '设为柱脚约束'}
                </button>
              </div>
            )}
            {selBar && (
              <div className="mt-2 space-y-1.5">
                <Row k="杆件" v={selBar.id} mono />
                <Row k="分组" v={selBar.group} />
                <Row k="截面" v={selBar.section} mono />
                <Row k="长度" v={`${barLength(model, selBar).toFixed(1)} mm`} mono />
                {selBarSim && (
                  <>
                    <Row k="轴力 N" v={`${(selBarSim.N_N ?? 0).toFixed(1)} N（${(selBarSim.N_N ?? 0) >= 0 ? '压' : '拉'}）`} mono />
                    <Row k="应力 σ" v={`${(selBarSim.stress_MPa ?? 0).toFixed(3)} MPa`} mono />
                  </>
                )}
                <select
                  value={selBar.section}
                  onChange={(e) => doOp({ op: 'set_section', ids: [selBar.id], section: e.target.value })}
                  className="field mt-1"
                >
                  {SECTION_LIST.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>
            )}
            {selection.kind === 'none' && (
              <p className="mt-2 text-[11.5px] leading-relaxed text-faint">在画布上点选节点或杆件，可查看坐标、约束、截面并直接编辑。</p>
            )}
          </div>

          <div className="mt-3 rounded-xl border border-hairline bg-white p-3">
            <div className="text-[11px] font-semibold tracking-wide text-faint">求解结论</div>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <Metric label="最大位移" value={sim?.max_disp_mm != null ? String(sim.max_disp_mm) : '—'} unit="mm" />
              <Metric label="最大应力" value={sim?.max_stress_MPa != null ? String(sim.max_stress_MPa) : '—'} unit="MPa" />
            </div>
            {!!solve?.criteria?.length && (
              <div className="mt-2 overflow-hidden rounded-lg border border-hairline">
                {solve.criteria.map((c) => {
                  const fail = c.pass === false;
                  const und = !fail && (c.undecidable === true || c.pass == null);
                  return (
                    <div key={c.id} className="flex items-center gap-2 border-b border-hairline px-2 py-1.5 last:border-0">
                      <span className="w-8 shrink-0 font-mono text-[10px] text-faint">{c.id}</span>
                      <span className="min-w-0 flex-1 truncate text-[11.5px] text-ink">{c.name || c.mechanism || ''}</span>
                      <span className="shrink-0 font-mono text-[10.5px] text-sub">{c.ratio != null ? Number(c.ratio).toFixed(3) : '—'}</span>
                      <span className={`shrink-0 rounded px-1.5 py-0.5 text-[9.5px] font-semibold ${fail ? 'bg-red-50 text-warn' : und ? 'bg-canvas text-faint' : 'bg-emerald-50 text-ok'}`}>
                        {fail ? '未过' : und ? '不可判定' : '通过'}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
            <p className="mt-2 text-[10.5px] leading-relaxed text-faint">
              证据级别：未标定。数值反映结构趋势，材料 / 截面未试验标定不构成验算结论。
            </p>
            {/* 导出放结果区（不占顶栏）：模型 JSON + 计算书 HTML */}
            <div className="mt-2.5 flex gap-2">
              <button
                onClick={exportJson}
                className="flex-1 rounded-lg border border-line px-2 py-1.5 text-[12px] font-medium text-ink transition hover:border-ink/30"
              >
                导出模型
              </button>
              <button
                onClick={() => void exportReport()}
                className="flex-1 rounded-lg bg-ink px-2 py-1.5 text-[12px] font-medium text-white transition hover:bg-black"
              >
                导出计算书（.docx）
              </button>
            </div>
            {(solve?.via || sim?.via) && (
              <div className="mt-1.5 text-[10px] text-faint">
                本次实算通道：{solve?.via || sim?.via}（本地 8899 优先，云端 Supabase 兜底）
              </div>
            )}
          </div>
        </aside>
      </main>

      {showReview && extract && mapped && (
        <ExtractReview
          extraction={extract}
          mapped={mapped}
          busy={extractBusy !== 'idle' || loading}
          onAdopt={() => void adopt()}
          onClose={() => setShowReview(false)}
          onReextract={() => void reextract()}
        />
      )}

      {showDrawing && drawing && drawingPreview && (
        <DrawingPanel
          measure={drawing}
          previewUrl={drawingPreview}
          suggestion={drawingSuggestion}
          currentTaper={vars.taper_ratio}
          currentOverhang={vars.arm_overhang_mm}
          onAdopt={() => void adoptDrawing()}
          onClose={() => setShowDrawing(false)}
        />
      )}
    </div>
  );
}

/* ---------- 小组件 ---------- */

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mb-4">
      <div className="mb-1.5 text-[11px] font-semibold tracking-wide text-faint">{title}</div>
      <div className="space-y-2">{children}</div>
    </div>
  );
}

function NumField({
  label, value, min, max, step, unit, onChange,
}: { label: string; value: number; min: number; max: number; step: number; unit?: string; onChange: (v: number) => void }) {
  return (
    <label className="block">
      <span className="mb-0.5 flex items-center justify-between text-[11.5px] text-sub">
        <span>{label}</span>
        {unit && <span className="font-mono text-[10px] text-faint">{unit}</span>}
      </span>
      <input type="number" className="field" value={value} min={min} max={max} step={step} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

function Segmented({ value, onChange, items }: { value: string; onChange: (v: string) => void; items: { v: string; label: string }[] }) {
  return (
    <div className="flex items-center rounded-lg bg-canvas p-0.5">
      {items.map((it) => (
        <button
          key={it.v}
          onClick={() => onChange(it.v)}
          className={`rounded-[6px] px-2.5 py-1 text-[11.5px] font-medium transition ${
            value === it.v ? 'bg-white text-ink shadow-sm' : 'text-sub hover:text-ink'
          }`}
        >
          {it.label}
        </button>
      ))}
    </div>
  );
}

function Row({ k, v, mono }: { k: string; v: string; mono?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <span className="shrink-0 text-[11.5px] text-faint">{k}</span>
      <span className={`truncate text-right text-[11.5px] text-ink ${mono ? 'font-mono' : ''}`}>{v}</span>
    </div>
  );
}

function Metric({ label, value, unit }: { label: string; value: string; unit: string }) {
  return (
    <div className="rounded-lg bg-canvas px-2.5 py-2">
      <div className="text-[10.5px] text-faint">{label}</div>
      <div className="mt-0.5 font-mono text-[15px] font-semibold leading-none text-ink">
        {value}
        <span className="ml-0.5 text-[9.5px] font-normal text-faint">{unit}</span>
      </div>
    </div>
  );
}
