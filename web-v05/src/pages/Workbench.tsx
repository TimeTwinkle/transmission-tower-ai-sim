import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Canvas2D from '../components/Canvas2D';
import Canvas3D from '../components/Canvas3D';
import ExtractReview from '../components/ExtractReview';
import DrawingPanel, { type DrawingSuggestion } from '../components/DrawingPanel';
import Dock, { useDockState } from '../components/Dock';
import Ribbon, { Cmd, type RibbonTab } from '../components/Ribbon';
import ViewCube from '../components/ViewCube';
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
  runUnderstand,
  type ExtractResult,
  type MappedParams,
  type ParsedDoc,
  type UnderstandResult,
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
  /* 导入计算书 → 三维推演反还原（tower-understand 厚后端） */
  const [understand, setUnderstand] = useState<UnderstandResult | null>(null);
  const [understandBusy, setUnderstandBusy] = useState(false);
  const [understandErr, setUnderstandErr] = useState<string | null>(null);
  const [showUnderstand, setShowUnderstand] = useState(false);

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
  /* 左右停靠栏：可拖宽 / 双击折叠 / 折叠成 34px 图标栏 / 宽度与折叠态写 localStorage */
  const leftDock = useDockState('wb-left', 316);
  const rightDock = useDockState('wb-right', 340);
  const [concTab, setConcTab] = useState<'criteria' | 'section' | 'batch' | 'export'>('criteria');
  /* 入口三机制分流：?mode=check 复核校验 / ?mode=design 重新设计（两条真实使用线） */
  const mode = useMemo(() => new URLSearchParams(location.search).get('mode') || '', []);
  const laneLabel = mode === 'check' ? '复核校验' : mode === 'design' ? '重新设计' : '设计工作台';
  /* 参数浮层逐页向导：一步一屏（非一列滑到底），页内再分层级分组。按机制定位起始步 */
  const [wStep, setWStep] = useState(() => (mode === 'design' ? 3 : 1));
  /* 底部状态栏的「操作提示」展开/收起（结构化快捷键图例，非 run-on） */
  const [showHelp, setShowHelp] = useState(false);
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

  const fileRef = useRef<HTMLInputElement>(null);
  /* 真实使用线不进页自动生成默认塔：演示/真实使用彻底隔离。塔体只在「上传计算书→推演反还原」
     或「重新设计→卡片一键生成/重新求解」时出现，进页保持干净，避免把预置演示漏进工作台。 */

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

  const postCards = useCallback(async (path: string, over?: Record<string, number | string>, instanceId?: string) => {
    const { facts, values } = factsForCards();
    const body = over ? { ...values, ...over } : values;
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(instanceId ? { instance_id: instanceId, values: body } : { facts, values: body }),
    });
    const j = await res.json();
    if (!res.ok || j.ok === false) throw new Error(j.error || ('HTTP ' + res.status));
    return j;
  }, [factsForCards]);

  const prefillCards = useCallback(async (instanceId?: string) => {
    setCardBusy('prefill'); setCardNote(null); setExtractErr(null);
    try {
      const r = await postCards('/api/cards/build', undefined, instanceId);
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
      /* 从台账打开某个任务：直接落到第 2 步「确认解读」，把缺口摆在最前面 */
      if (instanceId) {
        setWStep(2);
        setCardNote(`${instanceId} · 要件有值 ${c.facts_with_value ?? '—'} / 缺失 ${c.facts_unresolved ?? '—'}，逐项确认后再建模`);
      } else {
        setCardNote(`预填 ${c.total ?? cards.length} 张卡（有值 ${c.facts_with_value ?? '—'} / 缺失 ${c.facts_unresolved ?? '—'}）`);
      }
    } catch (e) {
      setCardNote('智能预填失败：' + String((e as Error).message || e));
    } finally {
      setCardBusy('idle');
    }
  }, [postCards, env, vars]);

  const oneclickCards = useCallback(async () => {
    setCardBusy('oneclick'); setCardNote(null); setExtractErr(null);
    try {
      /* 自动选截面：赛题给定截面族由弱到强逐档实算，取第一个六判据全过的；
         若全不通过，保留最接近的一档并如实标注（绝不伪造通过）。 */
      const SEC_ORDER = ['2x2', '3x3', '6x1'];
      let r: Record<string, unknown> | null = null;
      let usedSec = vars.section_id;
      let fails = 99;
      let worst = Infinity;
      const tried: string[] = [];
      for (const sec of SEC_ORDER) {
        const rr = await postCards('/api/cards/oneclick', { section_id: sec });
        const cs = (rr.criteria || []) as Array<{ ratio?: number | null; pass?: boolean | null }>;
        const f = cs.filter((c) => c.pass === false).length;
        const w = cs.reduce((a, c) => (typeof c.ratio === 'number' ? Math.max(a, c.ratio) : a), 0);
        tried.push(`${sec}${f ? ' ✗' : ' ✓'}`);
        if (!r || f < fails || (f === fails && w < worst)) { r = rr; usedSec = sec; fails = f; worst = w; }
        if (f === 0) break;
      }
      if (!r) throw new Error('一键生成未返回结果');
      const d = (r.design || {}) as Record<string, unknown>;
      const dnum = (k: string) => (d[k] != null && Number.isFinite(Number(d[k])) ? Number(d[k]) : null);
      const nextVars: DesignVars = {
        ...vars,
        section_id: usedSec,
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
      e.section = usedSec;
      setEnv(e);
      setWStep(5);
      const cs = (r.criteria || []) as Array<{ pass?: boolean | null }>;
      const nPass = cs.filter((c) => c.pass === true).length;
      setCardNote(`一键生成：${nodes.length} 节点 / ${bars.length} 杆 · 截面 ${usedSec} · 判据通过 ${nPass}/${cs.length}` +
        ` · 试算 ${tried.join(' / ')}` +
        (fails ? ` · 最强档仍差 ${fails} 项，可在右栏「截面」换档复算` : '') +
        (Array.isArray(r.warnings) && (r.warnings as unknown[]).length ? ` · 兜底 ${(r.warnings as unknown[]).length} 项` : ''));
    } catch (e) {
      setCardNote('一键生成失败：' + String((e as Error).message || e));
    } finally {
      setCardBusy('idle');
    }
  }, [postCards, vars]);

  /* 从台账进来的两种入口：
     ?instance=<INS-…>  → 载入该任务已有要件，落第 2 步逐项确认
     ?seed=builtin       → 用内置赛题直接起一单（等于按赛题约束出塔并实算） */
  const bootRef = useRef(false);
  useEffect(() => {
    if (bootRef.current) return;
    bootRef.current = true;
    const qs = new URLSearchParams(window.location.search);
    const ins = qs.get('instance');
    if (ins) { void prefillCards(ins); return; }
    if (qs.get('seed') === 'builtin') { void oneclickCards(); }
  }, [prefillCards, oneclickCards]);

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

  /* 推演三维结构（反还原）：已解析的多模态文档 → tower-understand 厚后端 →
     服务端确定性编译出的 3D 结构 + 分阶段真实产物。前端只渲染，不做规则反推。 */
  const runUnderstandFlow = useCallback(async () => {
    if (!parsed) return;
    setUnderstandErr(null);
    setUnderstandBusy(true);
    setShowUnderstand(true);
    try {
      const res = await runUnderstand(parsed);
      if (!res.ok) {
        setUnderstandErr(res.error || '推演失败');
        setUnderstand(null);
        return;
      }
      setUnderstand(res);
    } catch (e) {
      setUnderstandErr(String((e as Error).message || e));
    } finally {
      setUnderstandBusy(false);
    }
  }, [parsed]);

  /* 把反还原出的 3D 结构载入画布（与一键生成同一套载入通道，走 generic 实算）。
     tower-understand 的 model：节点 id 为数字、杆件端点用 a/b，需归一化到本仓 Model（字符串 id + n1/n2）。 */
  const loadUnderstandModel = useCallback(() => {
    const m = understand?.model;
    if (!m || !m.nodes?.length || !m.bars?.length) return;
    const nodes = m.nodes.map((n) => ({
      id: String(n.id), x: n.x, y: n.y, z: n.z,
      fixed: !!n.fixed,
      hang: n.hang === 'load' ? ('load' as const) : undefined,
    }));
    const bars = m.bars.map((b) => ({
      id: String(b.id),
      n1: String((b as { a?: number; n1?: string }).a ?? (b as { n1?: string }).n1 ?? ''),
      n2: String((b as { b?: number; n2?: string }).b ?? (b as { n2?: string }).n2 ?? ''),
      group: b.group || 'column',
      section: b.section || vars.section_id,
    }));
    const next: Model = { nodes, bars };
    undoRef.current.push(modelRef.current);
    redoRef.current = [];
    modelRef.current = next;
    setModel(next);
    setDirty(true);
    setSelection({ kind: 'none' });
    setHistVer((v) => v + 1);
    setShowUnderstand(false);
    setRightDock.setCollapsed(false);
  }, [understand, vars.section_id]);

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

  const WIZ_NAME: Record<number, string> = { 1: '上传计算书', 2: '确认解读', 3: '几何 · 截面', 4: '材料 · 荷载', 5: '构造 · 求解' };
  return (
    <div className="flex h-screen flex-col bg-canvas" data-page="workbench">
      {/* ===== 顶栏：与台账同一条产品线（品牌 · 任务/作业台 · 当前单号） ===== */}
      <header className="z-40 flex h-12 shrink-0 items-center gap-3 border-b border-hairline bg-white px-3">
        <div className="flex items-center gap-2">
          <span className="grid h-6 w-6 place-items-center rounded-[5px] bg-action text-[11px] font-bold text-white">塔</span>
          <span className="text-[13px] font-semibold tracking-tight text-ink">输电塔 · 结构设计与仿真</span>
        </div>
        <div className="h-4 w-px bg-line" />
        <nav className="flex items-center gap-0.5">
          <button onClick={onBack} className="rounded-[5px] px-2 py-1 text-[12px] text-sub transition hover:bg-canvas hover:text-ink">任务</button>
          <button className="rounded-[5px] bg-canvas px-2 py-1 text-[12px] font-semibold text-ink">作业台</button>
        </nav>
        <div className="h-4 w-px bg-line" />
        <span className="rounded-[4px] border border-hairline px-1.5 py-0.5 font-mono text-[10.5px] text-sub">{laneLabel}</span>
        {dirty && (
          <span className="rounded-[4px] bg-amber-50 px-1.5 py-0.5 text-[10.5px] font-medium text-amber-700">
            已手改 · 未实算
          </span>
        )}
        <div className="ml-auto flex items-center gap-4">
          <div className="flex items-center gap-1.5" title="本地 Node 内核（8899 优先）">
            <span className={`h-1.5 w-1.5 rounded-full ${kern.probing || loading ? 'bg-amber-500' : err ? 'bg-warn' : 'bg-ok'}`} />
            <span className="text-[11px] text-sub">{loading ? '内核求解中' : err ? '内核异常' : kern.label}</span>
          </div>
          <div className="flex items-center gap-1.5 border-l border-line pl-4" title="云端 Supabase 兜底">
            <span className={`h-1.5 w-1.5 rounded-full ${supa.ok ? 'bg-ok' : 'bg-warn'}`} />
            <span className="text-[11px] text-sub">{supa.label}</span>
          </div>
        </div>
      </header>

      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-canvas">
        <div className="flex min-h-0 flex-1">
        {/* ===== 左栏：纵向向导 · 参数 ===== */}
        {/* ===== 左舷：设计参数（可拖宽 / 双击标题折叠 / 折叠成图标栏） ===== */}
        <Dock
          side="left"
          title="设计参数"
          icon="▤"
          width={leftDock.width}
          onWidth={leftDock.setWidth}
          collapsed={leftDock.collapsed}
          onCollapsed={leftDock.setCollapsed}
          badge={<span className="rounded bg-canvas px-1.5 py-0.5 font-mono text-[10px] text-sub">{wStep}/5</span>}
        >
          {/* 步骤指示：横向圆点，当前步在标题栏下方固定，不随内容滚动 */}
          <div className="shrink-0 border-b border-hairline px-3 py-2">
            <div className="flex items-center">
              {[1, 2, 3, 4, 5].map((n, i) => {
                const done = n < wStep && (n === 1 ? parsed != null : n === 2 ? adopted : n === 3 ? model.nodes.length > 0 : material.E_GPa > 0);
                return (
                  <button key={n} onClick={() => setWStep(n)} title={WIZ_NAME[n]} className="flex items-center">
                    <span className={`grid h-5 w-5 place-items-center rounded-full text-[11px] font-semibold ${wStep === n ? 'border border-action bg-actionSoft text-action' : done ? 'bg-action text-white' : 'border border-line bg-white text-faint'}`}>{n}</span>
                    {i < 4 && <span className={`h-px w-2 ${done ? 'bg-action' : 'bg-line'}`} />}
                  </button>
                );
              })}
              <span className="ml-auto text-[11px] font-medium text-ink">{WIZ_NAME[wStep]}</span>
            </div>
          </div>

          {/* 当前页：单页单屏，页内分层级分组卡片 */}
          <div className="thin-scroll flex-1 overflow-y-auto py-1">
            {wStep === 1 && (
              <Section title="计算书来源">
                <div
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    const f = e.dataTransfer.files?.[0];
                    if (f) void handleFile(f);
                  }}
                  className="rounded-[6px] border border-dashed border-line bg-white px-3 py-4 text-center transition hover:border-action/60"
                >
                  <div className="text-[12px] font-medium text-ink">拖入计算书 / 点击选择</div>
                  <div className="mt-0.5 text-[12px] text-faint">PDF · DOCX · 图片（≤4 图送模型）</div>
                  <button
                    onClick={() => fileRef.current?.click()}
                    className="mt-2 rounded-lg border border-line bg-white px-3 py-1 text-[12px] font-medium text-ink transition hover:border-ink/30"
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
                  <div className="flex items-center gap-2 text-[12px] text-action">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-action" />
                    {extractBusy === 'parsing' ? '解析文件中…' : '云端抽取中…'}
                  </div>
                )}
                {parsed && (
                  <div className="rounded-lg border border-hairline bg-white px-2.5 py-1.5">
                    <div className="truncate font-mono text-[12px] text-sub">{parsed.filename}</div>
                    {parsed.note && <div className="mt-0.5 text-[12px] leading-relaxed text-faint">{parsed.note}</div>}
                  </div>
                )}
                {parsed && (
                  <button
                    onClick={() => void runUnderstandFlow()}
                    disabled={understandBusy}
                    className="w-full rounded-lg border border-action/40 bg-actionSoft py-2 text-[12.5px] font-semibold text-action transition hover:border-action disabled:opacity-60"
                  >
                    {understandBusy ? '三维推演中（多模态理解）…' : '推演三维结构（反还原）'}
                  </button>
                )}
                {extractErr && (
                  <div className="rounded-lg border border-warn/25 bg-red-50 p-2 text-[12px] leading-relaxed text-warn">{extractErr}</div>
                )}
              </Section>
            )}

            {wStep === 2 && (
              <>
                <Section title="解读对照">
                  <button
                    onClick={() => setShowReview(true)}
                    disabled={!extract}
                    className="w-full rounded-lg border border-action/30 bg-actionSoft py-1.5 text-[12px] font-medium text-action transition hover:border-action disabled:opacity-50"
                  >
                    查看解读对照{extract ? `（${mapped?.fields.filter((f) => f.status === 'adopted').length ?? 0} 项已采用）` : '（未解读）'}
                  </button>
                  {!!parsed?.allPages?.length && (
                    <button
                      onClick={() => void measureDrawing()}
                      disabled={drawingBusy}
                      className="w-full rounded-lg border border-line bg-white py-1.5 text-[12px] font-medium text-sub transition hover:border-ink/30 hover:text-ink disabled:opacity-60"
                    >
                      {drawingBusy ? '测量图纸中…' : '图纸像素测量（塔身 / 横担）'}
                    </button>
                  )}
                </Section>
                <Section title="卡片装配（一键）">
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      onClick={() => void prefillCards()}
                      disabled={cardBusy !== 'idle'}
                      className="rounded-lg border border-line bg-white py-1.5 text-[12px] font-medium text-sub transition hover:border-ink/30 hover:text-ink disabled:opacity-60"
                    >
                      {cardBusy === 'prefill' ? '预填中…' : '智能预填'}
                    </button>
                    <button
                      onClick={() => void oneclickCards()}
                      disabled={cardBusy !== 'idle'}
                      className={`rounded-lg py-1.5 text-[12px] font-semibold transition disabled:opacity-60 ${
                        sim || solve
                          ? 'border border-line bg-white text-sub hover:border-ink/30 hover:text-ink'
                          : 'bg-action text-white hover:bg-actionHover'
                      }`}
                    >
                      {cardBusy === 'oneclick' ? '生成中…' : '一键生成'}
                    </button>
                  </div>
                  <div className="text-[12px] leading-relaxed text-faint">卡片 → towerGen 生成三维 → 内核实算；缺值按 reference 兜底并逐条标注，不冒充抽取值。</div>
                  {cardNote && (
                    <div className="rounded-lg bg-canvas px-2 py-1.5 text-[12px] leading-relaxed text-sub">{cardNote}</div>
                  )}
                </Section>
              </>
            )}

            {wStep === 3 && (
              <>
                <Section title="塔身">
                  <NumField label="收分比" value={vars.taper_ratio} min={0.1} max={0.16} step={0.001} onChange={(v) => setVars((p) => ({ ...p, taper_ratio: v }))} />
                  <NumField label="横担悬挑" unit="mm" value={vars.arm_overhang_mm} min={120} max={280} step={1} onChange={(v) => setVars((p) => ({ ...p, arm_overhang_mm: v }))} />
                  <NumField label="横担高度" unit="mm" value={vars.arm_height_mm} min={60} max={110} step={1} onChange={(v) => setVars((p) => ({ ...p, arm_height_mm: v }))} />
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
                    <div className="space-y-0.5 rounded-lg bg-canvas px-2 py-1.5 text-[12px] leading-relaxed text-sub">
                      <div>塔高 {env.heightMm} · 底半宽 {env.baseHalfMm} · 顶半宽 {env.topHalfMm}</div>
                      <div>横担 离地 {env.armZmm} / 半长 {env.armHalfMm} / 高 {env.armHeightMm}</div>
                      <div className="text-faint">{model.nodes.length} 节点 · {model.bars.length} 杆件</div>
                    </div>
                  ) : (
                    <div className="rounded-lg bg-amber-50 px-2 py-1.5 text-[12px] leading-relaxed text-amber-800">
                      包络未齐：上传计算书后自动获得；也可直接按当前参数求解。
                    </div>
                  )}
                  {env.warnings.map((w) => (
                    <div key={w} className="text-[12px] leading-relaxed text-amber-700">· {w}</div>
                  ))}
                </Section>
                <Section title="截面">
                  <select value={vars.section_id} onChange={(e) => setVars((p) => ({ ...p, section_id: e.target.value }))} className="field">
                    {SECTION_OPTIONS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                  </select>
                </Section>
              </>
            )}

            {wStep === 4 && (
              <>
                <Section title="材料">
                  <div className="grid grid-cols-2 gap-1.5">
                    {([
                      ['E', `${material.E_GPa}`, 'GPa'],
                      ['ρ', `${material.density_g_cm3}`, 'g/cm³'],
                      ['抗拉', `${material.tensile_MPa}`, 'MPa'],
                      ['抗压', `${material.compressive_MPa}`, 'MPa'],
                    ] as [string, string, string][]).map(([k, v, u]) => (
                      <div key={k} className="rounded-lg bg-canvas px-2 py-1.5">
                        <div className="text-[12px] text-faint">{k}</div>
                        <div className="font-mono text-[13px] text-ink">{v}<span className="ml-0.5 text-[11px] text-faint">{u}</span></div>
                      </div>
                    ))}
                  </div>
                </Section>
                <Section title="荷载 · 二级不对称">
                  <div className="grid grid-cols-2 gap-2">
                    <NumField label="左挂点" unit="kg" value={kgLeft} min={0} max={10} step={0.5} onChange={setKgLeft} />
                    <NumField label="右挂点" unit="kg" value={kgRight} min={0} max={10} step={0.5} onChange={setKgRight} />
                  </div>
                </Section>
              </>
            )}

            {wStep === 5 && (
              <>
                <Section title="结构树" defaultOpen>
                  {(() => {
                    const groups = model.bars.reduce<Record<string, number>>((acc, b) => {
                      const k = String(b.group || 'other');
                      acc[k] = (acc[k] || 0) + 1;
                      return acc;
                    }, {});
                    const feet = model.nodes.filter((n) => n.fixed).length;
                    const hangs = model.nodes.filter((n) => n.hang).length;
                    const rows: [string, string][] = [
                      ['节点', `${model.nodes.length}`],
                      ...Object.entries(groups).map(([k, v]) => [`杆件 · ${k}`, `${v}`] as [string, string]),
                      ['柱脚', `${feet}`],
                      ['挂点', `${hangs}`],
                    ];
                    return rows.map(([k, v]) => (
                      <div key={k} className="flex h-6 items-center justify-between text-[11px]">
                        <span className="truncate text-sub">{k}</span>
                        <span className="font-mono text-ink">{v}</span>
                      </div>
                    ));
                  })()}
                </Section>
                <Section title="参数总览">
                  {([
                    ['塔高', `${env.heightMm || '—'}`, 'mm'],
                    ['底宽 / 顶宽', `${env.baseHalfMm ? env.baseHalfMm * 2 : '—'} / ${env.topHalfMm ? env.topHalfMm * 2 : '—'}`, 'mm'],
                    ['横担离地 / 半长', `${env.armZmm || '—'} / ${env.armHalfMm || '—'}`, 'mm'],
                    ['收分比', env.heightMm ? (((env.baseHalfMm - env.topHalfMm) / env.heightMm).toFixed(4)) : '—', ''],
                    ['层数', `${env.levels || '—'}`, '层'],
                    ['截面', vars.section_id, ''],
                    ['材料', `${material.name || 'ABS'} · E${material.E_GPa}`, 'GPa'],
                    ['配重 左 / 右', `${kgLeft} / ${kgRight}`, 'kg'],
                  ] as [string, string, string][]).map(([k, v, u]) => (
                    <div key={k} className="flex h-6 items-center justify-between gap-2">
                      <span className="text-[11px] text-sub">{k}</span>
                      <span className="font-mono text-[11px] text-ink">{v}<span className="ml-1 text-[10px] text-faint">{u}</span></span>
                    </div>
                  ))}
                </Section>
                <Section title="构造">
                  <NumField label="柱脚螺钉" unit="颗" value={vars.screw_count} min={0} max={8} step={1} onChange={(v) => setVars((p) => ({ ...p, screw_count: v }))} />
                </Section>
                <Section title="求解">
                  <div className="flex items-center gap-2">
                    <button
                      onClick={resolveNow}
                      disabled={loading}
                      className="h-7 rounded-[5px] bg-action px-3 text-[11.5px] font-semibold text-white transition hover:bg-actionHover disabled:opacity-60"
                    >
                      {loading ? '求解中…' : '重新求解'}
                    </button>
                    <span className="font-mono text-[10px] text-faint">
                      {solve?.via || sim?.via ? `通道 ${solve?.via || sim?.via}` : dirty ? '已改 · 待实算' : '结果最新'}
                    </span>
                  </div>
                  {dirty && (
                    <button
                      onClick={resolveNow}
                      className="mt-1 h-6 rounded-[5px] border border-line bg-white px-2 text-[11px] text-sub transition hover:border-ink/30 hover:text-ink"
                    >
                      放弃手改 · 按参数重新生成
                    </button>
                  )}
                  {err && <div className="mt-2 rounded-lg border border-warn/25 bg-red-50 p-2.5 text-[12px] leading-relaxed text-warn">{err}</div>}
                </Section>
              </>
            )}
          </div>

          {/* 常驻属性检视：不随向导步骤消失，选谁看谁（工程软件的属性页） */}
          <div className="shrink-0 border-t border-hairline bg-canvas/60">
            <div className="flex h-6 items-center gap-1.5 px-2.5 text-[10px] uppercase tracking-[0.08em] text-faint">
              属性
              <span className="text-sub">
                {selection.kind === 'node' ? `节点 ${selection.id}` : selection.kind === 'bar' ? `杆件 ${selection.id}` : '未选中'}
              </span>
            </div>
            <div className="px-2.5 pb-2 font-mono text-[11px] leading-[1.7] text-sub">
              {selNode && (
                <>
                  <div className="flex justify-between"><span className="text-faint">坐标</span><span className="text-ink">{selNode.x} {selNode.y} {selNode.z}</span></div>
                  <div className="flex justify-between"><span className="text-faint">约束</span><span className="text-ink">{selNode.fixed ? '柱脚固接' : selNode.hang ? '挂点荷载' : '自由'}</span></div>
                  <div className="flex justify-between"><span className="text-faint">连接</span><span className="text-ink">{barsOfNode(model, selNode.id).length} 根</span></div>
                </>
              )}
              {selBar && (
                <>
                  <div className="flex justify-between"><span className="text-faint">截面</span><span className="text-ink">{selBar.section}</span></div>
                  <div className="flex justify-between"><span className="text-faint">长度</span><span className="text-ink">{barLength(model, selBar).toFixed(1)} mm</span></div>
                  <div className="flex justify-between"><span className="text-faint">轴力</span><span className="text-ink">{selBarSim ? `${(selBarSim.N_N ?? 0).toFixed(1)} N` : '未实算'}</span></div>
                  <div className="flex justify-between"><span className="text-faint">应力</span><span className="text-ink">{selBarSim ? `${(selBarSim.stress_MPa ?? 0).toFixed(3)} MPa` : '—'}</span></div>
                </>
              )}
              {selection.kind === 'none' && (
                <>
                  <div className="flex justify-between"><span className="text-faint">结构</span><span className="text-ink">{model.nodes.length} 节点 · {model.bars.length} 杆</span></div>
                  <div className="flex justify-between"><span className="text-faint">塔高</span><span className="text-ink">{env.heightMm || '—'} mm</span></div>
                  <div className="flex justify-between"><span className="text-faint">底 / 顶宽</span><span className="text-ink">{env.baseHalfMm ? env.baseHalfMm * 2 : '—'} / {env.topHalfMm ? env.topHalfMm * 2 : '—'} mm</span></div>
                </>
              )}
            </div>
          </div>

          {/* 底部：上一步 / 下一步（下一步为次级，完成为主按钮） */}
          <div className="shrink-0 flex items-center gap-2 border-t border-hairline px-3 py-2">
            <button
              onClick={() => setWStep((s) => Math.max(1, s - 1))}
              disabled={wStep === 1}
              className="rounded-[5px] border border-line bg-white px-2.5 py-1 text-[12px] font-medium text-sub transition hover:border-ink/30 hover:text-ink disabled:opacity-40"
            >
              ‹ 上一步
            </button>
            {wStep < 5 ? (
              <button
                onClick={() => setWStep((s) => Math.min(5, s + 1))}
                className="ml-auto rounded-[5px] border border-line bg-white px-2.5 py-1 text-[12px] font-semibold text-ink transition hover:border-ink/30"
              >
                下一步 ›
              </button>
            ) : (
              <button
                onClick={() => setLeftDock.setCollapsed(true)}
                className="ml-auto rounded-[5px] bg-action px-3 py-1 text-[12px] font-semibold text-white transition hover:bg-actionHover"
              >
                完成 · 收起
              </button>
            )}
          </div>
        </Dock>

        {/* ===== 中栏：命令条 + 画布 ===== */}
        <section className="relative flex min-w-0 flex-1 flex-col">
          {/* 画布本体 */}
          <div className={full ? 'fixed inset-0 z-50 bg-deep' : 'relative order-2 min-h-0 flex-1 bg-deep'}>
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
              <div className="grid h-full place-items-center px-6">
                <div className="w-full max-w-[560px] text-center">
                  <div className="text-[15px] font-medium text-white/80">{loading ? '正在生成结构' : err ? '求解失败' : '画布还是空的'}</div>
                  <div className="mt-1.5 text-[12.5px] leading-relaxed text-white/45">
                    {loading ? '求解中…' : err ? String(err) : '三条路，任选一条把塔立起来'}
                  </div>
                  {!loading && !err && (
                    <div className="mt-5 grid grid-cols-1 gap-2 sm:grid-cols-3">
                      <button
                        onClick={() => { setLeftDock.setCollapsed(false); setWStep(1); }}
                        className="rounded-[6px] border border-white/15 bg-white/[0.04] px-3 py-3 text-left transition hover:border-white/35 hover:bg-white/[0.08]"
                      >
                        <div className="text-[13px] font-semibold text-white">① 导入计算书</div>
                        <div className="mt-1 text-[11.5px] leading-relaxed text-white/50">PDF / Word / 图，抽成事实再反还原</div>
                      </button>
                      <button
                        onClick={() => void oneclickCards()}
                        disabled={cardBusy !== 'idle'}
                        className="rounded-[6px] border border-white/15 bg-white/[0.04] px-3 py-3 text-left transition hover:border-white/35 hover:bg-white/[0.08] disabled:opacity-60"
                      >
                        <div className="text-[13px] font-semibold text-white">{cardBusy === 'oneclick' ? '② 生成中…' : '② 内置赛题一键生成'}</div>
                        <div className="mt-1 text-[11.5px] leading-relaxed text-white/50">零输入，按赛题约束直接出塔并实算</div>
                      </button>
                      <a
                        href="/demo"
                        className="rounded-[6px] border border-white/15 bg-white/[0.04] px-3 py-3 text-left transition hover:border-white/35 hover:bg-white/[0.08]"
                      >
                        <div className="text-[13px] font-semibold text-white">③ 先看完整样例</div>
                        <div className="mt-1 text-[11.5px] leading-relaxed text-white/50">章节式只读，30 秒看懂全链路</div>
                      </a>
                    </div>
                  )}
                  {cardNote && <div className="mt-3 text-[12px] text-white/55">{cardNote}</div>}
                </div>
              </div>
            )}

            {/* 画布镀层：右上导航立方体 / 左上视角读数 / 底部统计与图例 */}
            <ViewCube current={preset} onPick={(p) => applyPreset(p)} />

            <div className="pointer-events-none absolute left-3 top-3 z-10 flex items-center gap-2 font-mono text-[11px] text-white/45">
              <span className="rounded border border-white/10 bg-black/30 px-1.5 py-0.5 backdrop-blur">{dim === '2d' ? '2D' : '3D'} · {preset}</span>
              <span>{dim === '2d' ? `${Math.round(view.yaw)}° / ${Math.round(view.pitch)}° · ${view.zoom.toFixed(2)}×` : '左键旋转 · 滚轮缩放 · 拖节点改位置'}</span>
            </div>

            <div className="pointer-events-none absolute bottom-3 left-3 z-10 flex items-center gap-2 border border-white/10 bg-black/35 px-2 py-1 font-mono text-[11px] text-white/55 backdrop-blur">
              <span>{model.nodes.length} 节点</span>
              <span className="text-white/20">|</span>
              <span>{model.bars.length} 杆</span>
              {sim?.max_disp_mm != null && <><span className="text-white/20">|</span><span>δ {(sim.max_disp_mm as number).toFixed(3)} mm</span></>}
              {sim?.max_stress_MPa != null && <><span className="text-white/20">|</span><span>σ {(sim.max_stress_MPa as number).toFixed(2)} MPa</span></>}
            </div>

            {full && (
              <button
                onClick={() => setFull(false)}
                className="absolute right-[76px] top-3 z-20 rounded border border-white/20 bg-black/50 px-2.5 py-1 text-[11px] text-white backdrop-blur"
              >
                退出全屏 Esc
              </button>
            )}

            {colorMode !== 'group' && (
              <div className="pointer-events-none absolute bottom-3 right-3 z-10 border border-white/10 bg-black/40 px-3 py-2 backdrop-blur">
                <div className="text-[11px] text-white/70">{colorMode === 'stress' ? '杆件应力 MPa' : '节点位移 mm'}</div>
                <div className="mt-1.5 h-1 w-32" style={{ background: 'linear-gradient(90deg,#38bdf8,#f59e0b,#ef4444)' }} />
                <div className="mt-1 flex justify-between font-mono text-[10px] text-white/40"><span>低</span><span>高</span></div>
              </div>
            )}
          </div>

          {/* 命令条：分页（建模 / 视图 / 结果），右侧钉住「实算」，不参与滚动 */}
          <Ribbon
            tabs={[
              {
                key: 'model',
                label: '建模',
                groups: [
                  {
                    label: '实体',
                    children: (
                      <>
                        <Cmd icon="sliders" onClick={() => setLeftDock.setCollapsed(false)} title="展开左侧参数向导">参数</Cmd>
                        <Cmd icon="undo" onClick={undo} disabled={!undoRef.current.length} title="撤销">撤销</Cmd>
                        <Cmd icon="redo" onClick={redo} disabled={!redoRef.current.length} title="重做">重做</Cmd>
                        <Cmd danger icon="trash" onClick={() => { setModel({ nodes: [], bars: [] }); setDirty(true); setSelection({ kind: 'none' }); }} title="清空结构">清空</Cmd>
                      </>
                    ),
                  },
                  {
                    label: '来源',
                    children: (
                      <>
                        <Cmd icon="import" onClick={() => { setLeftDock.setCollapsed(false); setWStep(1); }} title="导入计算书">导入</Cmd>
                        <Cmd icon="bolt" onClick={() => void oneclickCards()} disabled={cardBusy !== 'idle'} title="按内置赛题一键生成">
                          {cardBusy === 'oneclick' ? '生成中…' : '一键生成'}
                        </Cmd>
                      </>
                    ),
                  },
                ],
              },
              {
                key: 'view',
                label: '视图',
                groups: [
                  {
                    label: '投影',
                    children: (
                      <>
                        <Cmd icon="grid" active={dim === '2d'} onClick={() => setDim('2d')}>2D</Cmd>
                        <Cmd icon="cube" active={dim === '3d'} onClick={() => setDim('3d')}>3D</Cmd>
                      </>
                    ),
                  },
                  {
                    label: '标准视角',
                    children: (
                      <>
                        {(['iso', 'front', 'side', 'top'] as const).map((p) => (
                          <Cmd key={p} active={preset === p} onClick={() => applyPreset(p)}>
                            {p === 'iso' ? '轴测' : p === 'front' ? '正视' : p === 'side' ? '侧视' : '俯视'}
                          </Cmd>
                        ))}
                      </>
                    ),
                  },

                  {
                    label: '画布',
                    children: (
                      <>
                        <Cmd icon="target" onClick={() => setView({ ...VIEW_PRESETS[preset], zoom: 1, panX: 0, panY: 0 })}>重置</Cmd>
                        <Cmd icon="expand" onClick={() => setFull((f) => !f)}>{full ? '退出全屏' : '全屏'}</Cmd>
                      </>
                    ),
                  },
                ],
              },
              {
                key: 'result',
                label: '结果',
                groups: [
                  {
                    label: '云图',
                    children: (
                      <>
                        <Cmd icon="layers" active={colorMode === 'group'} onClick={() => setColorMode('group')}>分组</Cmd>
                        <Cmd icon="eye" active={colorMode === 'stress'} onClick={() => setColorMode('stress')}>应力</Cmd>
                        <Cmd icon="eye" active={colorMode === 'disp'} onClick={() => setColorMode('disp')}>位移</Cmd>
                      </>
                    ),
                  },
                  {
                    label: '结果面板',
                    children: (
                      <>
                        {([['criteria', '结论'], ['section', '截面'], ['batch', '批量'], ['export', '交付']] as const).map(([k, label]) => (
                          <Cmd
                            key={k}
                            active={concTab === k && !rightDock.collapsed}
                            onClick={() => { setRightDock.setCollapsed(false); setConcTab(k); }}
                          >
                            {label}
                          </Cmd>
                        ))}
                      </>
                    ),
                  },
                ],
              },
            ]}
            right={
              <button
                onClick={resolveNow}
                disabled={loading || model.nodes.length === 0}
                title="按当前几何与参数实算六判据"
                className="h-7 whitespace-nowrap rounded-[5px] bg-action px-3.5 text-[12px] font-semibold text-white transition hover:bg-actionHover disabled:opacity-40"
              >
                {loading ? '求解中…' : '实算'}
              </button>
            }
          />

        </section>

        {/* ===== 右舷：结果与交付（页签常驻 / 可拖宽 / 折叠成图标栏） ===== */}
        <Dock
          side="right"
          title="结果与交付"
          icon="◨"
          width={rightDock.width}
          onWidth={rightDock.setWidth}
          collapsed={rightDock.collapsed}
          onCollapsed={rightDock.setCollapsed}
          badge={solve || sim ? <span className="rounded bg-actionSoft px-1.5 py-0.5 text-[10px] font-medium text-action">已实算</span> : undefined}
        >
          <div className="flex h-8 shrink-0 items-stretch border-b border-hairline bg-white px-1">
            {([['criteria', '结论'], ['section', '截面'], ['batch', '批量'], ['export', '交付']] as const).map(([k, label]) => (
              <button
                key={k}
                onClick={() => setConcTab(k)}
                className={`relative flex-1 text-[12px] transition ${concTab === k ? 'font-semibold text-ink' : 'text-sub hover:text-ink'}`}
              >
                {label}
                {concTab === k && <span className="absolute inset-x-2 bottom-0 h-[2px] rounded-t bg-action" />}
              </button>
            ))}
          </div>

          <div className="thin-scroll flex-1 overflow-y-auto p-3">
          {!(sim || solve) && (
            <div className="mb-3 rounded-[6px] border border-dashed border-line bg-canvas px-2.5 py-3">
              <div className="text-[12px] font-medium text-ink">尚未实算</div>
              <div className="mt-1 text-[11px] leading-relaxed text-sub">
                把几何 · 材料 · 荷载走完，点命令条右侧「实算」。这里会出六判据逐条结论与比值、截面换档、批量工况、计算书与证据包。
              </div>
            </div>
          )}
          {concTab === 'criteria' && (
            <>
              {selection.kind !== 'none' && (
              <div className="rounded-[6px] border border-hairline bg-white p-3">
                <div className="text-[12px] font-semibold tracking-wide text-faint">选中对象</div>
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
              </div>
              )}

              <div className="mt-3 rounded-[6px] border border-hairline bg-white p-3 first:mt-0">
                <div className="text-[12px] font-semibold tracking-wide text-faint">六判据 · 实算结论</div>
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
                          <span className="w-8 shrink-0 font-mono text-[12px] text-faint">{c.id}</span>
                          <span className="min-w-0 flex-1 truncate text-[12px] text-ink">{c.name || c.mechanism || ''}</span>
                          <span className="shrink-0 font-mono text-[12px] text-sub">{c.ratio != null ? Number(c.ratio).toFixed(3) : '—'}</span>
                          <span className={`shrink-0 rounded px-1.5 py-0.5 text-[12px] font-semibold ${fail ? 'bg-red-50 text-warn' : und ? 'bg-canvas text-faint' : 'bg-emerald-50 text-ok'}`}>
                            {fail ? '未过' : und ? '不可判定' : '通过'}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
                {c3 && (
                  <div className="mt-2 rounded-lg border border-hairline bg-white p-2 text-[12px] leading-relaxed">
                    <div className="mb-0.5 font-semibold text-ink">C-3 回放（{c3.pass === false ? '未过' : c3.pass === true ? '通过' : '不可判定'}）</div>
                    <div className="text-sub">比值 <b className="font-mono">{c3.ratio != null ? Number(c3.ratio).toFixed(3) : '—'}</b>{c3.limit != null ? <> · 限值 <b className="font-mono">{String(c3.limit)}</b></> : null}</div>
                    {solve?.meta?.failure_sequence?.length ? (
                      <div className="mt-0.5 text-faint">破坏顺序：{solve.meta.failure_sequence.join(' → ')}</div>
                    ) : null}
                  </div>
                )}
                <p className="mt-2 text-[12px] leading-relaxed text-faint">
                  证据级别：未标定。数值反映结构趋势，材料 / 截面未试验标定不构成验算结论。
                </p>
                {(solve?.via || sim?.via) && (
                  <div className="mt-1.5 text-[12px] text-faint">本次实算通道：{solve?.via || sim?.via}（本地 8899 优先，云端 Supabase 兜底）</div>
                )}
              </div>
            </>
          )}

          {concTab === 'section' && (
            <>
              <div className="grid grid-cols-2 gap-1.5">
                <button onClick={() => void runPickSection()} disabled={toolBusy !== 'idle'} className="rounded-lg border border-line bg-white py-1.5 text-[12px] font-medium text-sub transition hover:border-ink/30 hover:text-ink disabled:opacity-60">
                  {toolBusy === 'pick' ? '实算中…' : '截面自动选择'}
                </button>
                <button onClick={() => void runSweep()} disabled={toolBusy !== 'idle'} className="rounded-lg border border-line bg-white py-1.5 text-[12px] font-medium text-sub transition hover:border-ink/30 hover:text-ink disabled:opacity-60">
                  {toolBusy === 'sweep' ? '扫描中…' : '截面阈值扫描'}
                </button>
              </div>
              {pickRes && (
                <div className="mt-2 rounded-lg border border-hairline bg-white p-2 text-[12px] leading-relaxed">
                  <div className="mb-0.5 font-semibold text-ink">
                    截面自动选择 · {String(pickRes.mode ?? '—')} ·{' '}
                    {(pickRes.chosen as { section_id?: string } | null)?.section_id
                      ? <span className="text-ok">选定 {String((pickRes.chosen as { section_id?: string }).section_id)}</span>
                      : <span className="text-warn">无满足六判据的截面</span>}
                  </div>
                  {Array.isArray(pickRes.notes) && (pickRes.notes as string[]).slice(0, 3).map((n, i) => (
                    <div key={i} className="text-sub">· {n}</div>
                  ))}
                </div>
              )}
              {sweepRes && Array.isArray(sweepRes.rows) && (
                <div className="mt-2 rounded-lg border border-hairline p-1.5">
                  <div className="mb-1 text-[12px] font-semibold text-ink">
                    截面阈值扫描{(() => {
                      const c = sweepRes.crossing as { first_fully_ok?: string | null } | undefined;
                      return c?.first_fully_ok ? ` · 首档全过 ${c.first_fully_ok}` : ' · 无全过档';
                    })()}
                  </div>
                  <table className="w-full text-left text-[12px]">
                    <thead className="text-faint">
                      <tr><th className="py-0.5">截面</th><th>位移 mm</th><th>挠跨比</th><th>质量 g</th><th>状态</th></tr>
                    </thead>
                    <tbody className="font-mono text-[12px] text-ink">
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
              {toolNote && <div className="mt-2 rounded-lg bg-canvas px-2 py-1.5 text-[12px] leading-relaxed text-sub">{toolNote}</div>}
            </>
          )}

          {concTab === 'batch' && (
            <>
              <div className="grid grid-cols-2 gap-1.5">
                <button onClick={() => void runBatch()} disabled={toolBusy !== 'idle'} className="rounded-lg border border-line bg-white py-1.5 text-[12px] font-medium text-sub transition hover:border-ink/30 hover:text-ink disabled:opacity-60">
                  {toolBusy === 'batch' ? '求解中…' : '批量求解（三工况）'}
                </button>
                <button onClick={() => void commitVersion()} disabled={toolBusy !== 'idle'} className="rounded-lg border border-line bg-white py-1.5 text-[12px] font-medium text-sub transition hover:border-ink/30 hover:text-ink disabled:opacity-60">
                  {toolBusy === 'commit' ? '提交中…' : '提交版本'}
                </button>
              </div>
              {batch.length > 0 && (
                <div className="mt-2 rounded-lg border border-hairline p-1.5">
                  <table className="w-full text-left text-[12px]">
                    <thead className="text-faint">
                      <tr><th className="py-0.5">工况</th><th>位移 mm</th><th>应力 MPa</th><th>maxR</th></tr>
                    </thead>
                    <tbody className="font-mono text-[12px] text-ink">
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
                <div className="mt-2 rounded-lg border border-hairline p-1.5 text-[12px] text-sub">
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
              {toolNote && <div className="mt-2 rounded-lg bg-canvas px-2 py-1.5 text-[12px] leading-relaxed text-sub">{toolNote}</div>}
            </>
          )}

          {concTab === 'export' && (
            <>
              <button onClick={() => void exportReport()} className="w-full rounded-[6px] bg-ink py-2 text-[13px] font-semibold text-white transition hover:bg-black">
                导出计算书（.docx）
              </button>
              <div className="mt-2 grid grid-cols-2 gap-1.5">
                <button onClick={exportJson} className="rounded-lg border border-line bg-white py-1.5 text-[12px] font-medium text-sub transition hover:border-ink/30 hover:text-ink">导出模型</button>
                <button onClick={() => void exportPackage()} disabled={toolBusy !== 'idle'} className="rounded-lg border border-line bg-white py-1.5 text-[12px] font-medium text-sub transition hover:border-ink/30 hover:text-ink disabled:opacity-60">
                  {toolBusy === 'package' ? '打包中…' : '离线证据包'}
                </button>
                <button onClick={exportSvg} className="rounded-lg border border-line bg-white py-1.5 text-[12px] font-medium text-sub transition hover:border-ink/30 hover:text-ink">图件 SVG</button>
                <button onClick={exportCsv} className="rounded-lg border border-line bg-white py-1.5 text-[12px] font-medium text-sub transition hover:border-ink/30 hover:text-ink">计算书 CSV</button>
              </div>
              {toolNote && <div className="mt-2 rounded-lg bg-canvas px-2 py-1.5 text-[12px] leading-relaxed text-sub">{toolNote}</div>}
            </>
          )}
          </div>
        </Dock>

        </div>

        {/* 底部状态栏：全宽贴底、分格字段 + 常驻「操作提示」快捷键图例 */}
        <div className="relative flex h-7 shrink-0 items-center gap-3 border-t border-hairline bg-white px-3 text-[11px] text-sub">
          <span className="flex shrink-0 items-center gap-1.5"><span className="text-faint">坐标</span><span className="font-mono text-[12px] text-ink">{selNode ? `${selNode.x} ${selNode.y} ${selNode.z}` : '0.00 0.00 0.00'}</span></span>
          <span className="h-3.5 w-px bg-line" />
          <span className="flex shrink-0 items-center gap-1.5"><span className="text-faint">显示</span><span className="font-mono text-[12px] text-ink">{dim === '2d' ? `2D · ${preset}` : '3D'}</span></span>
          <span className="h-3.5 w-px bg-line" />
          <span className="shrink-0 font-mono text-[12px] text-ink">
            {selection.kind === 'node' ? `[节点 ${selection.id}]` : selection.kind === 'bar' ? `[杆件 ${selection.id}]` : '[—]'}
          </span>
          <span className="h-3.5 w-px bg-line" />
          <span className="font-mono text-[12px] text-sub">{model.nodes.length}n · {model.bars.length}b</span>
          <span className="h-3.5 w-px bg-line" />
          <span className="shrink-0 text-faint">{solve?.via || sim?.via ? `实算 ${solve?.via || sim?.via}` : '本地内核'}</span>
          <span className="shrink-0 text-faint">mm · MPa</span>

          <div className="relative ml-auto flex shrink-0 items-center">
            <button
              onClick={() => setShowHelp((h) => !h)}
              className="rounded border border-line px-2 py-0.5 text-[12px] font-medium text-sub transition hover:border-ink/30 hover:text-ink"
            >
              {showHelp ? '收起操作提示' : '操作提示'}
            </button>
            {showHelp && (
              <div className="absolute bottom-9 right-0 z-30 w-[280px] rounded-[6px] border border-hairline bg-white p-3 shadow-[0_6px_20px_rgba(15,23,42,0.10)]">
                <div className="mb-2 text-[12px] font-semibold text-ink">画布操作</div>
                <div className="grid grid-cols-2 gap-1.5 text-[12px] leading-relaxed">
                  {([
                    ['拖节点', '改位置（10mm 吸附）'],
                    ['悬停节点', '端点捕捉'],
                    ['Shift + 两点', '选中后建杆'],
                    ['Del', '删节点 / 删杆'],
                    ['S', '换截面'],
                    ['F', '设为 / 取消柱脚'],
                  ] as [string, string][]).map(([k, v]) => (
                    <div key={k} className="flex items-baseline gap-1.5">
                      <span className="shrink-0 font-mono text-[12px] font-semibold text-ink">{k}</span>
                      <span className="text-sub">{v}</span>
                    </div>
                  ))}
                </div>
                <div className="mt-2 border-t border-hairline pt-2 text-[12px] leading-relaxed text-faint">
                  2D：拖空白旋转 · Shift+拖平移 · 滚轮缩放；3D：左键旋转 · 滚轮缩放 · Esc 退出全屏。
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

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

      {/* 三维推演反还原：分阶段真实产物 + 反还原结构 + 载入画布 */}
      {showUnderstand && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/35 p-4" onClick={() => setShowUnderstand(false)}>
          <div
            onClick={(e) => e.stopPropagation()}
            className="thin-scroll max-h-[85vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-hairline bg-white p-5 shadow-[0_6px_20px_rgba(15,23,42,0.10)]"
          >
            <div className="mb-3 flex items-center justify-between">
              <div>
                <div className="text-[16px] font-semibold text-ink">三维推演 · 反还原</div>
                <div className="mt-0.5 text-[12px] text-sub">多模态理解 → 几何 Harness 确定性编译，服务端实产，非计时动画</div>
              </div>
              <button onClick={() => setShowUnderstand(false)} className="rounded px-2 py-1 text-[12px] text-sub transition hover:bg-canvas hover:text-ink">关闭</button>
            </div>

            {understandErr && (
              <div className="rounded-lg border border-warn/25 bg-red-50 p-2.5 text-[12px] leading-relaxed text-warn">{understandErr}</div>
            )}

            {understandBusy && (
              <div className="flex items-center gap-2 rounded-lg bg-canvas p-3 text-[12px] text-sub">
                <span className="h-2 w-2 animate-pulse rounded-full bg-action" />
                多模态理解中（文本 + 图纸逐批读图 + 复合力学），耗时较长，请稍候…
              </div>
            )}

            {!understandBusy && !understandErr && understand && (
              <>
                {understand.summary && (
                  <p className="mb-3 rounded-lg bg-canvas p-2.5 text-[13px] leading-relaxed text-ink">{understand.summary}</p>
                )}

                {/* 分阶段真实产物 */}
                {Array.isArray(understand.stages) && understand.stages.length > 0 && (
                  <div className="mb-3">
                    <div className="mb-1.5 text-[12px] font-semibold tracking-wide text-faint">分阶段还原（真实后端产物）</div>
                    <div className="space-y-1.5">
                      {understand.stages.map((st, i) => (
                        <div key={i} className="flex gap-2 rounded-lg border border-hairline bg-white px-2.5 py-1.5">
                          <span className={`mt-0.5 h-2 w-2 shrink-0 rounded-full ${st.status === 'done' ? 'bg-ok' : st.status === 'pending' ? 'bg-faint' : 'bg-amber-400'}`} />
                          <div className="min-w-0 flex-1">
                            <div className="text-[12.5px] font-medium text-ink">{st.title || st.caption || `阶段 ${i + 1}`}</div>
                            {st.caption && st.title && <div className="mt-0.5 text-[12px] leading-relaxed text-sub">{st.caption}</div>}
                            {Array.isArray(st.evidence) && st.evidence.length > 0 && <div className="mt-0.5 truncate text-[12px] text-faint">证据：{st.evidence[0]}</div>}
                            {st.caveat && <div className="mt-0.5 text-[12px] text-amber-700">⚠ {st.caveat}</div>}
                          </div>
                          <span className="shrink-0 font-mono text-[11px] text-faint">{st.source_label || st.phase}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* 反还原结构摘要 */}
                {understand.model && (
                  <div className="mb-3 rounded-lg border border-hairline bg-white p-2.5">
                    <div className="text-[12px] font-semibold tracking-wide text-faint">反还原结构</div>
                    <div className="mt-1 font-mono text-[13px] text-ink">
                      {understand.model.nodes?.length ?? 0} 节点 · {understand.model.bars?.length ?? 0} 杆件
                      {understand.model.origin ? <span className="ml-2 text-sub">来源 {understand.model.origin}</span> : null}
                    </div>
                    {Array.isArray(understand.model.assumed) && understand.model.assumed.length > 0 && (
                      <div className="mt-1 text-[12px] leading-relaxed text-amber-700">
                        无原文依据的假定 {understand.model.assumed.length} 项（已显式标注，不是识别结果）
                      </div>
                    )}
                  </div>
                )}

                {/* 缺项 / 告警 */}
                {(Array.isArray(understand.missing) && understand.missing.length > 0) ||
                  (Array.isArray(understand.warnings) && understand.warnings.length > 0) ? (
                  <div className="mb-3 rounded-lg bg-amber-50 p-2.5 text-[12px] leading-relaxed text-amber-800">
                    {Array.isArray(understand.missing) && understand.missing.length > 0 && (
                      <div>缺项 {understand.missing.length}：{understand.missing.map((m) => String(m.field || m.label || m)).join('、')}</div>
                    )}
                    {Array.isArray(understand.warnings) && understand.warnings.length > 0 && (
                      <div className="mt-0.5">告警 {understand.warnings.length}：{understand.warnings.join(' · ')}</div>
                    )}
                  </div>
                ) : null}

                <div className="flex gap-2">
                  <button
                    onClick={loadUnderstandModel}
                    disabled={!understand.model?.nodes?.length}
                    className="flex-1 rounded-[6px] bg-action py-2 text-[13px] font-semibold text-white transition hover:bg-actionHover disabled:opacity-50"
                  >
                    载入反还原结构到画布
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------- 小组件 ---------- */

/* 属性组：可折叠（用户点名的"折叠"必须处处成立，不只是侧栏） */
function Section({ title, children, defaultOpen = true }: { title: string; children: React.ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="border-b border-hairline last:border-b-0">
      <button
        onClick={() => setOpen((o) => !o)}
        className="flex h-7 w-full items-center gap-1.5 px-2.5 text-left text-[11px] font-semibold tracking-wide text-sub transition hover:text-ink"
      >
        <span className={`text-[8px] text-faint transition-transform ${open ? '' : '-rotate-90'}`}>▼</span>
        {title}
        <span className="ml-auto text-[10px] font-normal text-faint">{open ? '−' : '+'}</span>
      </button>
      {open && <div className="space-y-1.5 px-2.5 pb-2.5">{children}</div>}
    </div>
  );
}

function NumField({
  label, value, min, max, step, unit, onChange,
}: { label: string; value: number; min: number; max: number; step: number; unit?: string; onChange: (v: number) => void }) {
  return (
    <label className="flex h-7 items-center justify-between gap-2">
      <span className="text-[11px] text-sub">{label}</span>
      <span className="flex items-center">
        <input
          type="number"
          value={value}
          min={min}
          max={max}
          step={step}
          onChange={(e) => onChange(Number(e.target.value))}
          className="h-6 w-[72px] rounded-[4px] border border-line bg-white px-1.5 text-right font-mono text-[11.5px] text-ink outline-none transition focus:border-action"
        />
        {unit && <span className="w-9 pl-1 font-mono text-[10px] text-faint">{unit}</span>}
      </span>
    </label>
  );
}

function Segmented({ value, onChange, items }: { value: string; onChange: (v: string) => void; items: { v: string; label: string }[] }) {
  return (
    <div className="flex shrink-0 items-center rounded-lg bg-canvas p-0.5">
      {items.map((it) => (
        <button
          key={it.v}
          onClick={() => onChange(it.v)}
          className={`shrink-0 whitespace-nowrap rounded-[6px] px-2.5 py-1 text-[12px] font-medium transition ${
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
