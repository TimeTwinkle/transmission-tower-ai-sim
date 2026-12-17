import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Canvas2D from '../components/Canvas2D';
import Canvas3D, { type NodeDisp, type ResultField } from '../components/Canvas3D';
import { COLOR_GRADIENT_CSS, tToValue, valueToT } from '../model/color';
import ExtractReview from '../components/ExtractReview';
import DrawingPanel, { type DrawingSuggestion } from '../components/DrawingPanel';
import Dock, { useDockState } from '../components/Dock';
import Ribbon, { Cmd, Ico, type RibbonTab } from '../components/Ribbon';
import ViewCube from '../components/ViewCube';
import CommandPalette, { type PaletteItem } from '../components/CommandPalette';
import { findDrawingPage, type DrawingMeasure } from '../services/drawing';
import { downloadReportDocx } from '../services/report-docx';
import {
  SECTION_OPTIONS,
  detectKernel,
  getKernelStatus,
  simulateStructure,
  simulateTower,
  solveStructure,
  solveTower,
  type CriteriaOverrides,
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
import { fmtDisp, fmtFixed, fmtForce, fmtLen, fmtMass, fmtMat, fmtPlain, fmtRatio, fmtStress } from '../model/format';

const SECTION_LIST_FALLBACK = SECTION_OPTIONS.map((s) => s.id);

/* 空工作台：未选择路径前不预填任何参数（NaN/空串 = 未填） */
const EMPTY_VARS: DesignVars = { taper_ratio: NaN, arm_overhang_mm: NaN, arm_height_mm: NaN, section_id: '', screw_count: NaN };
const EMPTY_MATERIAL: Material = { E_GPa: NaN, density_g_cm3: NaN, tensile_MPa: NaN, compressive_MPa: NaN, poisson_ratio: 0.3 };
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const fmtNum = (v: unknown, digits?: number) => (digits == null ? fmtPlain(v, 3) : fmtFixed(v, digits));
type EntryPath = 'none' | 'upload' | 'builtin' | 'design' | 'constraint';
type StepLog = { step: string; label: string; status: 'running' | 'done' | 'failed'; detail?: string };
type MetaCase = {
  id: string; name: string; description?: string; contest?: string | null; contest_label?: string | null;
  structure_type: string; structure_type_label?: string | null; structure_type_supported?: boolean;
  source_dir?: string; has_text?: boolean; design_values?: Record<string, unknown>;
};
type MetaInfo = {
  default_type: string;
  structure_types: Array<{ id: string; label: string; short_label: string; status: string; supported: boolean; description?: string; units?: Record<string, string>; missing?: string[] }>;
  units: Record<string, string>;
  criteria: Array<{ id: string; name: string; unit: string }>;
  default_criteria_ids: string[];
  sections: Array<{ id: string; label: string }>;
  cases: MetaCase[];
  default_case_id: string | null;
};
type ConstraintResult = {
  ok?: boolean;
  step?: string;
  error?: string;
  hint?: string;
  steps?: Array<{ step: string; label: string; status: string; error?: string; method?: string; chars?: number; fields_count?: number; constraints?: number; criteria?: number; instance_id?: string | null; note?: string }>;
  constraints?: Array<{ key: string; field_id?: string; name_cn?: string; dim?: string; op?: string | null; value: unknown; unit?: string | null; quote?: string | null; source?: string; tol?: number }>;
  params?: {
    vars?: Record<string, unknown>;
    material?: Record<string, unknown>;
    loads?: { kg_left?: number; kg_right?: number; label?: string; level?: number; note?: string; quote?: string; all?: Array<Record<string, unknown>> };
  };
  criteria?: Array<{ key: string; label: string; value: number; unit?: string; quote?: string; kernel_key?: string | null; op?: string }>;
  criteria_cfg?: Record<string, unknown>;
  unresolved?: string[];
  notes?: string[];
  classification?: { is_constraint_doc?: boolean; score?: number; hits?: string[]; total_keywords?: number; threshold?: number; note?: string };
  instance_id?: string | null;
};

/* 内置案例判据口径与分级合格性（/api/builtin-cases/:id/criteria-check，内核实算） */
type CaseC3 = {
  ratio: number | null; pass: boolean | null;
  bar_id: string | null; L_mm?: number; section_id?: string;
  A_mm2?: number; I_min_mm4?: number; N_N?: number;
  lambda?: number; lambda_c?: number; lambda_n?: number; phi?: number;
  sigma_MPa?: number; sigma_cr_MPa?: number; f_k_MPa?: number; f_cd_MPa?: number; E_MPa?: number; mu?: number;
  r_stability?: number; r_yield?: number; r_euler?: number | null; governing?: string; stability_method?: string;
};
type CaseImprovementLevel = {
  level: number; label?: string; ratio: number | null; pass: boolean | null; verdict?: string;
  c3?: { bar_id: string | null; L_mm?: number; lambda?: number; lambda_c?: number; sigma_MPa?: number; sigma_cr_MPa?: number; phi?: number } | null;
  error?: string;
};
type CaseImprovementCandidate = {
  section_id: string; I_min_mm4: number; A_mm2: number; provided: boolean;
  family?: string | null; source?: string; source_kind?: string | null;
  levels: CaseImprovementLevel[]; max_ratio: number | null; all_pass: boolean; shortfall: number;
};
type CaseImprovement = {
  governing_level: { level: number; label?: string; ratio: number; c3: CaseC3 };
  level2: { level: number; label?: string; ratio: number; c3: CaseC3 };
  current_section: string;
  required: {
    I_min_mm4: number | null; I_min_mm4_L2: number | null;
    L_eff_max_mm: number | null; mu_max: number | null;
    current_I_min_mm4: number; current_L_mm: number;
    current_lambda: number; lambda_c: number; current_mu: number; gamma_R?: number;
  };
  candidates: CaseImprovementCandidate[];
  recommended: CaseImprovementCandidate | null;
  provided_best: CaseImprovementCandidate | null;
  note: string;
};
type CaseCriteriaCheck = {
  ok: boolean; case_id: string; case_name?: string; section_id: string;
  model?: { nodes: number; bars: number; layers: number; height_mm: number; base_mm: number; top_mm: number; arm_total_mm: number; hang_span_mm: number | null; topology?: string };
  criteria_config?: Record<string, unknown>;
  criteria_config_source?: string;
  basis?: {
    criterion_id: string; criterion_name: string; method: string | null;
    system: string; system_name: string;
    formula?: { ratio?: string; clamp?: string; lambda_c?: Record<string, string>; alpha_curves?: Record<string, string> } | null;
    source: string; caution: string; conservatism: string;
    conservative_factors?: Array<{ key: string; value: number; label: string; source: string }>;
    criterion_source: string; criterion_threshold?: unknown;
    values: { E_MPa?: number; f_k_MPa?: number; f_cd_MPa?: number; gamma_R?: number; mu?: number; lambda_c?: number } | null;
  };
  levels: Array<{
    level: number; case_id?: string; label?: string; kg_left: number; kg_right: number;
    max_disp_mm: number | null; max_stress_MPa: number | null; verdict: string;
    criteria: Array<{ id: string; name?: string; ratio: number | null; pass: boolean | null; undecidable: boolean; missing_inputs?: string[] }>;
    c3: CaseC3 | null; error?: string;
  }>;
  sensitivity?: Array<{ key: string; label: string; euler_mu: number; gamma_R: number; levels: Array<{ level: number; ratio: number | null; pass: boolean | null; r_euler: number | null }> }>;
  improvement?: CaseImprovement | null;
  data_check?: Record<string, unknown> | null;
};

/* 结果分量：全部来自内核真实输出（sim.nodes: ux/uy/uz/mag；sim.bars: N_N/stress_MPa）
 * 内核当前不输出弯矩，不造分量。 */
const FIELD_META: Record<Exclude<ResultField, 'group'>, { label: string; unit: string; kind: 'node' | 'bar' }> = {
  disp_mag: { label: '位移合量', unit: 'mm', kind: 'node' },
  disp_ux: { label: 'X 向位移', unit: 'mm', kind: 'node' },
  disp_uy: { label: 'Y 向位移', unit: 'mm', kind: 'node' },
  disp_uz: { label: 'Z 向位移', unit: 'mm', kind: 'node' },
  axial: { label: '杆件轴力', unit: 'N', kind: 'bar' },
  stress: { label: '杆件应力', unit: 'MPa', kind: 'bar' },
};
const DEFORM_OPTIONS: { v: number; label: string }[] = [
  { v: 0, label: '原形' },
  { v: -1, label: '自动' },
  { v: 10, label: '×10' },
  { v: 50, label: '×50' },
  { v: 100, label: '×100' },
  { v: 200, label: '×200' },
];

export default function Workbench() {
  const [entryPath, setEntryPath] = useState<EntryPath>('none');
  /* 数据驱动元信息：结构类型 / 单位 / 判据 / 截面 / 案例全部来自 /api/meta，不写死 */
  const [meta, setMeta] = useState<MetaInfo | null>(null);
  const [selectedCaseId, setSelectedCaseId] = useState<string>('');
  const [structureType, setStructureType] = useState<string>('');
  /* 约束文档抽出的判据阈值 / 内置案例自带口径（落到 criteria_config；空对象 = 用内核默认） */
  const [criteriaCfg, setCriteriaCfg] = useState<CriteriaOverrides>({});
  const [criteriaCfgSource, setCriteriaCfgSource] = useState<'none' | 'constraint' | 'case'>('none');
  /* 内置案例判据口径与三级合格性（内核实算，供 C-3 未过解释；非内置路径为空） */
  const [caseCheck, setCaseCheck] = useState<CaseCriteriaCheck | null>(null);
  const [caseCheckErr, setCaseCheckErr] = useState<string | null>(null);
  /* 「按建议改进并复算」：真实改截面参数 → 内核重算；不改判据阈值 */
  const [improveBusy, setImproveBusy] = useState(false);
  const [improveNote, setImproveNote] = useState<string | null>(null);
  /* 左侧参数改了但画布仍是旧几何 → 必须显式提示「需要重建」 */
  const [paramsStale, setParamsStale] = useState(false);
  /* 第一条上传路径分步日志（解析 / 抽取 / 反还原） */
  const [uploadSteps, setUploadSteps] = useState<StepLog[]>([]);
  /* 第二条上传路径：约束文档 */
  const [constraintBusy, setConstraintBusy] = useState(false);
  const [constraintRes, setConstraintRes] = useState<ConstraintResult | null>(null);
  const [constraintErr, setConstraintErr] = useState<string | null>(null);
  const constraintFileRef = useRef<HTMLInputElement>(null);
  const [vars, setVars] = useState<DesignVars>(EMPTY_VARS);
  const [material, setMaterial] = useState<Material>(EMPTY_MATERIAL);
  const [kgLeft, setKgLeft] = useState(NaN);
  const [kgRight, setKgRight] = useState(NaN);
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
  const [dim, setDim] = useState<'2d' | '3d'>('3d');
  const [resultField, setResultField] = useState<ResultField>('group');
  const [deformScale, setDeformScale] = useState<number>(0);
  const autoVisual = useRef(false);
  const [preset, setPreset] = useState<ViewPreset>('iso');
  const [view, setView] = useState<ViewState>({ ...VIEW_PRESETS.iso, zoom: 1, panX: 0, panY: 0 });
  const [drawer, setDrawer] = useState<'none' | 'left' | 'right'>('none');
  const [full, setFull] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const [env, setEnv] = useState<Envelope>(emptyEnvelope());
  const [adopted, setAdopted] = useState(false);
  /* 左右停靠栏：可拖宽 / 双击折叠 / 折叠成 34px 图标栏 / 宽度与折叠态写 localStorage */
  const leftDock = useDockState('wb-left', 350);
  const rightDock = useDockState('wb-right', 360);
  const [concTab, setConcTab] = useState<'criteria' | 'section' | 'batch' | 'export'>('criteria');
  /* 唯一入口三路径：上传计算书 / 内置案例 / 从零设计；进页先空着，选路后才展开对应配置 */
  const laneLabel = entryPath === 'upload' ? '上传计算书' : entryPath === 'constraint' ? '上传约束文档' : entryPath === 'builtin' ? '内置案例' : entryPath === 'design' ? '从零设计' : '未选择路径';
  /* 参数浮层逐页向导：一步一屏（非一列滑到底），页内再分层级分组 */
  const [wStep, setWStep] = useState(1);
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
    /* Supabase 独立探测：5s 超时即转明确状态（离线/未配置），不常驻“检测中” */
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 5000);
    const t0 = Date.now();
    fetch('/api/supabase/health', { signal: ctl.signal })
      .then(async (r) => {
        if (!live) return;
        const latency = Date.now() - t0;
        let j: { ok?: boolean; configured?: boolean; reachable?: boolean } | null = null;
        try { j = await r.json(); } catch { /* ignore */ }
        if (!r.ok) { setSupa({ ok: false, latency, label: 'Supabase 离线' }); return; }
        if (j && j.configured === false) { setSupa({ ok: false, latency, label: 'Supabase 未配置' }); return; }
        if (j && (j.ok === false || j.reachable === false)) { setSupa({ ok: false, latency, label: 'Supabase 离线' }); return; }
        setSupa({ ok: true, latency, label: 'Supabase 云端就绪' });
      })
      .catch((e: unknown) => {
        if (!live) return;
        const aborted = (e as { name?: string })?.name === 'AbortError';
        setSupa({ ok: false, label: aborted ? 'Supabase 离线（探测超时）' : 'Supabase 离线' });
      })
      .finally(() => clearTimeout(timer));
    return () => { live = false; clearTimeout(timer); ctl.abort(); };
  }, []);

  /* 元信息（案例注册表 / 结构类型 / 单位 / 判据 / 截面）一次拉取，前端文案与单位全部取自这里 */
  useEffect(() => {
    let live = true;
    fetch('/api/meta', { cache: 'no-store' })
      .then((r) => r.json())
      .then((j: MetaInfo) => {
        if (!live || !j) return;
        setMeta(j);
        if (j.default_type) setStructureType((p) => p || j.default_type);
        if (j.default_case_id) setSelectedCaseId((p) => p || j.default_case_id || '');
      })
      .catch(() => { /* 元信息不可用：页面保留最小兜底文案，不伪造数据 */ });
    return () => { live = false; };
  }, []);
  const U = meta?.units || { length: 'mm', mass: 'kg', force: 'N', stress: 'MPa', modulus: 'GPa', density: 'g/cm³', time: 's', angle: '°' };
  const sectionOptions = (meta?.sections && meta.sections.length)
    ? meta.sections.map((s) => ({ id: s.id, label: s.label || s.id }))
    : SECTION_OPTIONS;
  const sectionIds = sectionOptions.map((s) => s.id);
  const activeType = meta?.structure_types.find((t) => t.id === (structureType || meta?.default_type));
  const structShort = activeType?.short_label || '结构';
  const typeSupported = activeType ? activeType.supported : true;
  const critCount = meta?.criteria?.length || solve?.criteria?.length || 0;
  const critLabel = critCount ? `${critCount} 项判据` : '判据';
  const selectedCase = meta?.cases.find((c) => c.id === selectedCaseId) || meta?.cases[0] || null;
  const markParamsStale = useCallback(() => {
    if (modelRef.current.nodes.length > 0) setParamsStale(true);
  }, []);

  const run = useCallback(async (v: DesignVars, kl: number, kr: number, mat: Material) => {
    setLoading(true);
    setErr(null);
    let out: { sim: SimResult | null; solve: SolveResult | null } = { sim: null, solve: null };
    try {
      const [s1, s2] = await Promise.all([
        simulateTower(v, kl, kr, mat, undefined, criteriaCfg),
        solveTower(v, kl, kr, mat, undefined, criteriaCfg),
      ]);
      if (!s1.ok || !s1.nodes || !s1.bars) {
        setErr(s1.error || '求解失败');
        setSim(null);
        setModel({ nodes: [], bars: [] });
      } else {
        setSim(s1);
        const feet = new Set(s1.feet || []);
        const hangIds = new Set(Object.values(s1.hangs || {}));
        const nextModel = {
          nodes: s1.nodes.map((n) => ({
            id: n.id, x: n.x, y: n.y, z: n.z,
            fixed: feet.has(n.id),
            hang: hangIds.has(n.id) ? 'load' : undefined,
          })),
          bars: s1.bars.map((b) => ({ id: b.id, n1: b.n1, n2: b.n2, group: b.group || 'column', section: v.section_id })),
        };
        modelRef.current = nextModel;
        setModel(nextModel);
        setEnv((prev) => (isEnvelopeReady(prev) ? prev : envelopeFromModel(nextModel, v)));
        setDirty(false);
        setParamsStale(false);
        undoRef.current = [];
        redoRef.current = [];
        setHistVer((x) => x + 1);
        out.sim = s1;
      }
      const solveOut = s2.error ? null : s2;
      setSolve(solveOut);
      out.solve = solveOut;
    } catch (e) {
      setErr(String((e as Error).message || e));
    } finally {
      setLoading(false);
    }
    return out;
  }, [criteriaCfg]);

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
        const secIds = sectionIds.length ? sectionIds : SECTION_LIST_FALLBACK;
        const idx = Math.max(0, secIds.indexOf(cur || vars.section_id));
        const nextSec = secIds[(idx + 1) % secIds.length];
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
  const caseLevels = caseCheck?.levels || [];
  const caseCur = caseLevels.find((l) => Number(l.level) === 2) || caseLevels[0] || null;
  const caseCurC3 = caseCur?.c3 || null;
  const caseC2AllPass = caseLevels.length > 0 && caseLevels.every((l) => l.criteria.find((x) => x.id === 'C-2')?.pass === true);
  const caseBasis = caseCheck?.basis || null;
  const caseVals = caseBasis?.values || null;
  const caseDataCheck = (caseCheck?.data_check || null) as Record<string, string | boolean> | null;
  const caseHasFail = caseLevels.some((l) => l.verdict === 'fail');
  const caseImprovement = caseCheck?.improvement || null;
  const verdictLabel = (v?: string | null) => (v === 'fail' ? '未过' : v === 'pass' ? '通过' : '不可判定');
  const model0 = solve?.meta?.model as { hang_center_distance_mm?: number; n_nodes?: number; n_bars?: number } | undefined;

  /* 位移分量（供 3D 变形放大显示；不回写模型坐标） */
  const nodeDisp = useMemo(() => {
    const m = new Map<string, NodeDisp>();
    if (!sim?.nodes?.length) return m;
    for (const n of sim.nodes) m.set(n.id, { ux: n.ux ?? 0, uy: n.uy ?? 0, uz: n.uz ?? 0, mag: n.mag ?? 0 });
    return m;
  }, [sim]);

  /* 云图数据：实际物理值 + 真实范围 + 归一化副本（2D 共用）
   * 位移合量/应力分布高度偏态，色标用 √ 拉伸让层次可读；图例刻度用 tToValue 反算真实值并标注。 */
  const fieldCurve: 'linear' | 'sqrt' = resultField === 'disp_mag' || resultField === 'stress' ? 'sqrt' : 'linear';
  const fieldData = useMemo(() => {
    const empty = {
      barValues: new Map<string, number>(),
      nodeValues: new Map<string, number>(),
      barNorm: new Map<string, number>(),
      nodeNorm: new Map<string, number>(),
      range: null as { min: number; max: number } | null,
      curve: 'linear' as 'linear' | 'sqrt',
    };
    if (resultField === 'group' || !sim) return empty;
    const meta = FIELD_META[resultField];
    const values = new Map<string, number>();
    const raw: number[] = [];
    if (meta.kind === 'node') {
      for (const n of sim.nodes || []) {
        const v = resultField === 'disp_mag' ? (n.mag ?? 0)
          : resultField === 'disp_ux' ? (n.ux ?? 0)
          : resultField === 'disp_uy' ? (n.uy ?? 0)
          : (n.uz ?? 0);
        values.set(n.id, v);
        raw.push(v);
      }
    } else {
      for (const b of sim.bars || []) {
        const v = resultField === 'axial' ? (b.N_N ?? 0) : (b.stress_MPa ?? 0);
        values.set(b.id, v);
        raw.push(v);
      }
    }
    if (!raw.length) return empty;
    let min = Math.min(...raw);
    const max = Math.max(...raw);
    if (resultField === 'disp_mag') min = 0;
    const range = { min, max };
    const norm = new Map<string, number>();
    for (const [k, v] of values) norm.set(k, valueToT(v, range, fieldCurve));
    if (meta.kind === 'node') {
      const barNorm = new Map<string, number>();
      for (const b of sim.bars || []) {
        const a = norm.get(b.n1);
        const c = norm.get(b.n2);
        if (a != null && c != null) barNorm.set(b.id, (a + c) / 2);
        else if (a != null) barNorm.set(b.id, a);
        else if (c != null) barNorm.set(b.id, c);
      }
      return { barValues: new Map<string, number>(), nodeValues: values, barNorm, nodeNorm: norm, range, curve: fieldCurve };
    }
    return { barValues: values, nodeValues: new Map<string, number>(), barNorm: norm, nodeNorm: new Map<string, number>(), range, curve: fieldCurve };
  }, [sim, resultField, fieldCurve]);

  const activeMeta = resultField === 'group' ? null : FIELD_META[resultField];
  const fieldLabel = activeMeta?.label || '';
  const fieldUnit = activeMeta?.unit || '';
  const towerHeight = env.heightMm > 0
    ? env.heightMm
    : (model.nodes.length ? Math.max(...model.nodes.map((n) => n.z)) : 0);
  const maxDisp = sim?.max_disp_mm ?? 0;
  /* 默认自动变形放大：把最大位移放大到塔高约 16%，让位移肉眼可见（仅显示层，不改模型坐标） */
  const effectiveDeform = deformScale === -1
    ? (maxDisp > 0 && towerHeight > 0 ? (towerHeight * 0.16) / maxDisp : 0)
    : deformScale;

  /* 画布高亮联动：右栏判据 / 左栏结构树 → 画布对应构件高亮 */
  const [highlight, setHighlight] = useState<{ bars: Set<string>; nodes: Set<string> }>({ bars: new Set(), nodes: new Set() });
  const [highlightLabel, setHighlightLabel] = useState<string | null>(null);
  const clearHighlight = () => { setHighlight({ bars: new Set(), nodes: new Set() }); setHighlightLabel(null); };
  const applyHighlight = (bars: string[], nodes: string[], label: string) => {
    if (highlightLabel === label) { clearHighlight(); return; }
    setHighlight({ bars: new Set(bars), nodes: new Set(nodes) });
    setHighlightLabel(label);
  };
  const clearModel = () => {
    const prev = modelRef.current;
    if (prev.nodes.length || prev.bars.length) { undoRef.current.push(prev); redoRef.current = []; }
    modelRef.current = { nodes: [], bars: [] };
    setModel({ nodes: [], bars: [] });
    setSelection({ kind: 'none' });
    setSim(null); setSolve(null); setErr(null); setDirty(false); setParamsStale(false);
    setHistVer((v) => v + 1);
    autoVisual.current = false;
    setResultField('group'); setDeformScale(0);
    clearHighlight();
  };
  const focusParam = useCallback((step: number, sectionTitle: string, label: string) => {
    setWStep(step);
    leftDock.setCollapsed(false);
    setTimeout(() => {
      const dock = document.querySelector('[data-dock="left"]');
      if (!dock) return;
      const tryFocus = () => {
        if (label) {
          const labels = Array.from(dock.querySelectorAll('label'));
          const lab = labels.find((l) => (l.textContent || '').includes(label));
          if (lab) {
            lab.scrollIntoView({ block: 'center' });
            const inp = lab.querySelector('input,select') as HTMLElement | null;
            inp?.focus();
            return true;
          }
          return false;
        }
        const sel = dock.querySelector('select') as HTMLElement | null;
        if (sel) { sel.scrollIntoView({ block: 'center' }); sel.focus(); return true; }
        return false;
      };
      if (tryFocus()) return;
      const btns = Array.from(dock.querySelectorAll<HTMLButtonElement>('button[aria-expanded]'));
      const sec = btns.find((b) => (b.textContent || '').includes(sectionTitle));
      if (sec) {
        if (sec.getAttribute('aria-expanded') === 'false') sec.click();
        setTimeout(tryFocus, 80);
      }
    }, 80);
  }, [leftDock]);
  const maxStressBarId = useMemo(() => {
    let best: string | null = null;
    let max = -1;
    for (const b of sim?.bars || []) {
      const v = Math.abs(b.stress_MPa || 0);
      if (v > max) { max = v; best = b.id; }
    }
    return best;
  }, [sim]);
  const maxDispNodeId = useMemo(() => {
    let best: string | null = null;
    let max = -1;
    for (const n of sim?.nodes || []) {
      const v = n.mag || 0;
      if (v > max) { max = v; best = n.id; }
    }
    return best;
  }, [sim]);
  const locateCriterion = (c: { id: string; name?: string; mechanism?: string; inputs_trace?: Record<string, unknown> }) => {
    if (c.id === 'C-1') {
      applyHighlight([], model.nodes.filter((n) => n.fixed).map((n) => n.id), 'C-1 · 柱脚固定节点');
      return;
    }
    if (c.id === 'C-2') {
      if (maxStressBarId) applyHighlight([maxStressBarId], [], `C-2 · 最大应力杆件 ${maxStressBarId}`);
      return;
    }
    if (c.id === 'C-3') {
      const bid = c.inputs_trace && c.inputs_trace.id != null ? String(c.inputs_trace.id) : '';
      if (bid) applyHighlight([bid], [], `C-3 · 控制杆件 ${bid}`);
      return;
    }
    if (c.id === 'C-5') {
      if (maxDispNodeId) applyHighlight([], [maxDispNodeId], `C-5 · 最大位移节点 ${maxDispNodeId}`);
      return;
    }
  };
  const criteria = solve?.criteria || [];
  const decidedCriteria = criteria.filter((c) => c.pass === true || c.pass === false);
  const undecidedCriteria = criteria.filter((c) => c.pass !== true && c.pass !== false);
  const nPass = decidedCriteria.filter((c) => c.pass === true).length;
  const nFail = decidedCriteria.filter((c) => c.pass === false).length;

  /* 内置案例：按当前截面档取「口径 + 三级合格性」（服务端内核实算，不写死数值） */
  useEffect(() => {
    if (entryPath !== 'builtin' || !selectedCaseId || !vars.section_id) {
      setCaseCheck(null); setCaseCheckErr(null);
      return;
    }
    let alive = true;
    setCaseCheckErr(null);
    fetch(`/api/builtin-cases/${encodeURIComponent(selectedCaseId)}/criteria-check?section=${encodeURIComponent(vars.section_id)}`, { cache: 'no-store' })
      .then(async (r) => {
        const j = (await r.json().catch(() => null)) as CaseCriteriaCheck | null;
        if (!r.ok || !j || j.ok === false) throw new Error((j && (j as unknown as { error?: string }).error) || ('HTTP ' + r.status));
        return j;
      })
      .then((j) => { if (alive) setCaseCheck(j); })
      .catch((e) => { if (alive) { setCaseCheck(null); setCaseCheckErr(String((e as Error).message || e)); } });
    return () => { alive = false; };
  }, [entryPath, selectedCaseId, vars.section_id]);

  /* 首次出结果：自动切到位移合量云图 + 自动变形放大（用户随后可手改分量/比例） */
  useEffect(() => {
    if (sim?.nodes?.length && sim?.bars?.length && !autoVisual.current) {
      autoVisual.current = true;
      setResultField((f) => (f === 'group' ? 'disp_mag' : f));
      setDeformScale((s) => (s === 0 ? -1 : s));
    }
  }, [sim]);

  const selNode = selection.kind === 'node' ? model.nodes.find((n) => n.id === selection.id) : undefined;
  const selBar = selection.kind === 'bar' ? model.bars.find((b) => b.id === selection.id) : undefined;
  const selBarSim = selBar ? sim?.bars?.find((b) => b.id === selBar.id) : undefined;
  const selNodeSim = selNode ? sim?.nodes?.find((n) => n.id === selNode.id) : undefined;

  const exportJson = () => {
    const blob = new Blob([JSON.stringify({ model: modelRef.current, vars, material, load: { kgLeft, kgRight }, sim }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'tower-v05-model.json';
    a.click();
    URL.revokeObjectURL(a.href);
  };

  /* 参数是否填全（空工作台/从零设计：未填全不许实算） */
  const paramsReady = finite(vars.taper_ratio) && vars.taper_ratio > 0
    && finite(vars.arm_overhang_mm) && vars.arm_overhang_mm > 0
    && finite(vars.arm_height_mm) && vars.arm_height_mm > 0
    && vars.section_id !== ''
    && finite(vars.screw_count) && vars.screw_count >= 0
    && finite(material.E_GPa) && material.E_GPa > 0
    && finite(material.density_g_cm3) && material.density_g_cm3 > 0
    && finite(material.tensile_MPa) && material.tensile_MPa > 0
    && finite(material.compressive_MPa) && material.compressive_MPa > 0
    && finite(kgLeft) && kgLeft >= 0 && finite(kgRight) && kgRight >= 0;

  /* 结果出处：内核指纹 / 计算通道 / 时间（服务端 provenance 注入） */
  const prov = solve?.provenance || sim?.provenance;

  /* 结构通道实算当前画布模型（手改 / 撤销恢复 / 点「实算」共用，保持当前拓扑不被换掉） */
  const solveCurrentModel = useCallback(async (m: Model) => {
    const [s1, s2] = await Promise.all([
      simulateStructure(m, material, kgLeft, kgRight, vars.screw_count, undefined, criteriaCfg),
      solveStructure(m, material, kgLeft, kgRight, vars.screw_count, undefined, criteriaCfg),
    ]);
    return { s1, s2 };
  }, [material, kgLeft, kgRight, vars.screw_count, criteriaCfg]);

  /* 当前的“下一步”：用户不需要理解内部状态，照按钮做即可 */
  const resolveNow = useCallback(async () => {
    /* 左侧参数已改：必须先按参数重建模型，不能拿旧几何冒充新参数结果 */
    if (paramsStale && paramsReady) {
      if (!typeSupported) { setErr(`结构类型「${activeType?.label || structureType}」仅配置骨架，未接几何生成器`); return; }
      await run(vars, kgLeft, kgRight, material);
      return;
    }
    /* 画布上已有模型：按当前模型走结构通道重算，保持拓扑与节点/杆件数不变 */
    if (modelRef.current.nodes.length > 0) {
      setLoading(true); setErr(null);
      try {
        const { s1, s2 } = await solveCurrentModel(modelRef.current);
        if (!s1.ok || !s1.nodes) { setErr(s1.error || '结构通道求解失败'); return; }
        if (s2.error) { setErr(s2.error); return; }
        setSim(s1); setSolve(s2); setErr(null); setDirty(false);
      } catch (e) {
        setErr(String((e as Error).message || e));
      } finally { setLoading(false); }
      return;
    }
    if (isEnvelopeReady(env)) { applyEnvelope(cloneEnvelope(env)); return; }
    if (!paramsReady) { setErr('参数未填完：请先在左侧补齐几何 / 材料 / 荷载'); return; }
    await run(vars, kgLeft, kgRight, material);
  }, [env, applyEnvelope, paramsReady, run, vars, kgLeft, kgRight, material, solveCurrentModel, paramsStale, typeSupported, activeType, structureType]);

  /* 「按建议改进并复算」：只改截面参数（真实落到 vars / 左侧下拉），走内核重新求解；
   * 绝不改 γ_R / μ / 稳定曲线等判据阈值；若复算仍不过，如实报告还差多少。 */
  const applyImprovement = useCallback(async () => {
    const imp = caseCheck?.improvement;
    const rec = imp?.recommended;
    if (!rec || improveBusy) return;
    const prevSec = vars.section_id;
    if (!rec.section_id || rec.section_id === prevSec) return;
    setImproveBusy(true);
    setImproveNote(null);
    setErr(null);
    try {
      const nextVars: DesignVars = { ...vars, section_id: rec.section_id };
      setVars(nextVars);
      setEnv((p) => ({ ...p, section: rec.section_id }));
      /* 内置案例已有精确拓扑（20 节点/71 杆）：只把杆件截面改成建议截面，保持几何/荷载/口径不变，
       * 走结构通道按当前模型重算；不重新生成默认塔（避免拓扑/包络被换掉）。 */
      const baseModel = modelRef.current;
      let res: { sim: SimResult | null; solve: SolveResult | null };
      if (baseModel.nodes.length > 0) {
        const nextModel = { ...baseModel, bars: baseModel.bars.map((b) => ({ ...b, section: rec.section_id })) };
        modelRef.current = nextModel;
        setModel(nextModel);
        setLoading(true);
        try {
          const { s1, s2 } = await solveCurrentModel(nextModel);
          if (!s1.ok || !s1.nodes) {
            res = { sim: null, solve: null };
            setErr(s1.error || '结构通道求解失败');
          } else if (s2.error) {
            res = { sim: s1, solve: null };
            setErr(s2.error);
          } else {
            setSim(s1); setSolve(s2); setErr(null); setDirty(false); setParamsStale(false);
            res = { sim: s1, solve: s2 };
          }
        } finally {
          setLoading(false);
        }
      } else {
        res = await run(nextVars, kgLeft, kgRight, material);
      }
      const c3Next = res.solve?.criteria?.find((c) => c.id === 'C-3');
      const ratio = c3Next && c3Next.ratio != null && Number.isFinite(Number(c3Next.ratio)) ? Number(c3Next.ratio) : null;
      const provTxt = rec.provided ? '赛题发放截面' : '自设校核档 · 赛题未发放，仅迭代演示';
      if (res.solve && c3Next) {
        if (c3Next.pass === true) {
          setImproveNote(`已把截面 ${prevSec} → ${rec.section_id}（${provTxt}）并走内核复算：当前工况 C-3 比值 ${fmtRatio(ratio)} ≤ 1.000（通过）；口径与出处未改，三级表已按新截面刷新。`);
        } else {
          const gap = ratio != null ? Math.max(0, ratio - 1) : null;
          setImproveNote(`已把截面 ${prevSec} → ${rec.section_id}（${provTxt}）并走内核复算：当前工况 C-3 比值 ${fmtRatio(ratio)}，仍差 ${gap != null ? fmtRatio(gap) : '—'}（超限 ${gap != null ? (gap * 100).toFixed(1) : '—'}%），仍未通过；可继续按建议加大截面或缩短计算长度。`);
        }
      } else {
        setImproveNote(`已把截面 ${prevSec} → ${rec.section_id} 并请求内核复算，但未返回有效结果：${res.solve?.error || '求解失败'}`);
      }
    } catch (e) {
      setImproveNote('按建议改进复算失败：' + String((e as Error).message || e));
    } finally {
      setImproveBusy(false);
    }
  }, [caseCheck, improveBusy, vars, kgLeft, kgRight, material, run, solveCurrentModel]);

  /* 放弃手改 / 按参数重新生成：走公式通道按当前设计参数重建塔并实算 */
  const regenerateFromParams = useCallback(() => {
    if (!typeSupported) { setErr(`结构类型「${activeType?.label || structureType}」仅配置骨架，未接几何生成器`); return; }
    if (!paramsReady) { setErr('参数未填完：请先在左侧补齐几何 / 材料 / 荷载'); return; }
    void run(vars, kgLeft, kgRight, material);
  }, [paramsReady, run, vars, kgLeft, kgRight, material, typeSupported, activeType, structureType]);

  /* ---------- 卡片装配：智能预填 / 一键生成（cards/build + cards/oneclick） ---------- */
  const factsForCards = useCallback(() => {
    const facts: Record<string, { present: true; value: unknown }> = {};
    const values: Record<string, number | string> = {};
    const put = (id: string, v: unknown) => {
      if (v == null || v === '') return;
      if (typeof v === 'number' && !Number.isFinite(v)) return;
      facts[id] = { present: true, value: v };
      if (typeof v === 'number' && Number.isFinite(v)) values[id] = v;
    };
    const di = (extract?.design_init || {}) as Record<string, unknown>;
    const height = env.heightMm > 0 ? env.heightMm : (Number(di.tower_height_mm) || null);
    const base = env.baseHalfMm > 0 ? env.baseHalfMm * 2 : (Number(di.base_width_mm) || null);
    const top = env.topHalfMm > 0 ? env.topHalfMm * 2 : (Number(di.top_width_mm) || null);
    const overhang = finite(vars.arm_overhang_mm) ? vars.arm_overhang_mm : null;
    put('tower_height_mm', height);
    put('base_width_mm', base);
    put('top_width_mm', top);
    put('arm_overhang_mm', overhang);
    if (top != null && overhang != null) put('arm_total_mm', top + overhang * 2);
    put('levels', env.levels > 0 ? env.levels : null);
    put('screw_count', vars.screw_count);
    put('section_id', vars.section_id);
    put('E_GPa', material.E_GPa);
    put('density_g_cm3', material.density_g_cm3);
    put('tensile_MPa', material.tensile_MPa);
    put('compressive_MPa', material.compressive_MPa);
    if (height && base != null && top != null) values.taper_ratio = Number(((base - top) / (2 * height)).toFixed(4));
    if (overhang != null) values.arm_overhang_mm = overhang;
    if (env.levels > 0) values.levels = env.levels;
    if (vars.section_id) values.section_id = vars.section_id;
    return { facts, values };
  }, [env, vars, material, extract]);

  const postCards = useCallback(async (
    path: string,
    over?: Record<string, number | string>,
    instanceId?: string,
    seed?: { facts?: Record<string, unknown>; contest?: string; structure_type?: string },
  ) => {
    const { facts, values } = factsForCards();
    const body = over ? { ...values, ...over } : values;
    const payload: Record<string, unknown> = instanceId
      ? { instance_id: instanceId, values: body }
      : { facts: seed?.facts || facts, values: body };
    if (seed?.contest) payload.contest = seed.contest;
    const stForReq = seed?.structure_type || structureType;
    if (stForReq) payload.structure_type = stForReq;
    if (selectedCaseId) payload.case_id = selectedCaseId;
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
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

  const oneclickCards = useCallback(async (seed?: { facts?: Record<string, unknown>; contest?: string; structure_type?: string; baseVars?: DesignVars; baseMaterial?: Material; kgLeft?: number; kgRight?: number }) => {
    setCardBusy('oneclick'); setCardNote(null); setExtractErr(null);
    try {
      /* 自动选截面：按配置截面目录由弱到强逐档实算，取第一个全部判据通过的；
         若全不通过，保留最接近的一档并如实标注（绝不伪造通过）。 */
      const SEC_ORDER = (sectionIds.length ? sectionIds : SECTION_LIST_FALLBACK).filter((id) => !/^(bark|box|tube)/i.test(id));
      const secList = SEC_ORDER.length ? SEC_ORDER : (sectionIds.length ? sectionIds : SECTION_LIST_FALLBACK);
      const baseVars = seed?.baseVars || vars;
      let r: Record<string, unknown> | null = null;
      let usedSec = baseVars.section_id;
      let fails = 99;
      let worst = Infinity;
      const tried: string[] = [];
      for (const sec of secList) {
        const rr = await postCards('/api/cards/oneclick', { section_id: sec }, undefined, seed);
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
        ...baseVars,
        section_id: usedSec,
        ...(dnum('taper_ratio') != null ? { taper_ratio: dnum('taper_ratio')! } : {}),
        ...(dnum('arm_overhang_mm') != null ? { arm_overhang_mm: dnum('arm_overhang_mm')! } : {}),
        ...(dnum('arm_height_mm') != null ? { arm_height_mm: dnum('arm_height_mm')! } : {}),
        ...(dnum('screw_count') != null ? { screw_count: dnum('screw_count')! } : {}),
        ...(d.section_id ? { section_id: String(d.section_id) } : {}),
      };
      /* 横担高度响应未回传时保留已有值；都没有就留空（不编数，交给包络守卫） */
      if (!finite(nextVars.arm_height_mm) || nextVars.arm_height_mm <= 0) {
        if (finite(vars.arm_height_mm) && vars.arm_height_mm > 0) nextVars.arm_height_mm = vars.arm_height_mm;
        else if (finite(env.armHeightMm) && env.armHeightMm > 0) nextVars.arm_height_mm = env.armHeightMm;
      }
      setVars(nextVars);
      /* 显式给了工况荷载（如内置案例 L2 不对称 4/2）就以它为准，不被卡片默认对称荷载覆盖 */
      const klNext = seed?.kgLeft ?? dnum('kg_left');
      const krNext = seed?.kgRight ?? dnum('kg_right');
      if (klNext != null) setKgLeft(klNext);
      if (krNext != null) setKgRight(krNext);
      const rm = ((r.request as Record<string, unknown> | undefined)?.material as Record<string, unknown> | undefined) || null;
      if (rm || seed?.baseMaterial) setMaterial((p) => ({ ...p, ...(seed?.baseMaterial || {}), ...(rm || {}) }));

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
      setSelection({ kind: 'none' }); setAdopted(true);
      setParamsStale(false);
      const e = envelopeFromModel(m, nextVars);
      e.levels = dnum('levels') || e.levels;
      e.section = usedSec;
      setEnv(e);
      setWStep(5);
      const cs = (r.criteria || []) as Array<{ pass?: boolean | null }>;
      const nPass = cs.filter((c) => c.pass === true).length;
      const nFail = cs.filter((c) => c.pass === false).length;
      const nUndec = cs.filter((c) => c.pass !== true && c.pass !== false).length;
      setCardNote(`一键生成：${nodes.length} 节点 / ${bars.length} 杆 · 截面 ${usedSec} · 判据 通过 ${nPass} / 未过 ${nFail} / 不可判定 ${nUndec}` +
        ` · 试算 ${tried.join(' / ')}` +
        (nFail ? ` · 未过项可在右栏查看口径与分级合格性（换档复算见「截面」）` : '') +
        (Array.isArray(r.warnings) && (r.warnings as unknown[]).length ? ` · 兜底 ${(r.warnings as unknown[]).length} 项` : ''));
    } catch (e) {
      setCardNote('一键生成失败：' + String((e as Error).message || e));
    } finally {
      setCardBusy('idle');
    }
  }, [postCards, vars, env, material, sectionIds]);

  /* 进页必须为空：不自动预填、不自动生成。只有用户点三条路径卡之一才动作。 */

  const resetPath = useCallback(() => {
    setEntryPath('none');
    setVars({ ...EMPTY_VARS });
    setMaterial({ ...EMPTY_MATERIAL });
    setKgLeft(NaN); setKgRight(NaN);
    setSim(null); setSolve(null); setErr(null); setLoading(false);
    setModel({ nodes: [], bars: [] });
    modelRef.current = { nodes: [], bars: [] };
    undoRef.current = []; redoRef.current = []; setHistVer((v) => v + 1);
    setParsed(null); setExtract(null); setMapped(null); setAdopted(false); setShowReview(false);
    setEnv(emptyEnvelope()); setSelection({ kind: 'none' });
    setCardNote(null); setExtractErr(null);
    setUploadSteps([]); setConstraintRes(null); setConstraintErr(null); setConstraintBusy(false);
    setCriteriaCfg({}); setCriteriaCfgSource('none'); setParamsStale(false);
    setCaseCheck(null); setCaseCheckErr(null); setImproveNote(null); setImproveBusy(false);
    setUnderstand(null); setShowUnderstand(false);
    setDrawing(null); setDrawingPreview(null); setShowDrawing(false);
    setWStep(1); setConcTab('criteria');
    autoVisual.current = false;
    setResultField('group'); setDeformScale(0); setDim('3d');
    clearHighlight();
  }, []);

  const chooseUpload = useCallback(() => {
    setEntryPath('upload');
    leftDock.setCollapsed(false);
    setWStep(1);
    setCardNote(null);
    setExtractErr(null);
    setUploadSteps([]);
  }, [leftDock]);

  const chooseDesign = useCallback(() => {
    setEntryPath('design');
    leftDock.setCollapsed(false);
    setWStep(3);
    setCardNote(null);
  }, [leftDock]);

  /* 第二条上传路径：约束文档（独立入口 / 独立失败提示 / 抽出约束落到参数与判据） */
  const chooseConstraint = useCallback(() => {
    setEntryPath('constraint');
    leftDock.setCollapsed(false);
    setWStep(1);
    setCardNote(null);
    setConstraintErr(null);
    setConstraintRes(null);
  }, [leftDock]);

  const handleConstraintFile = useCallback(async (file: File) => {
    setConstraintBusy(true);
    setConstraintErr(null);
    setConstraintRes(null);
    try {
      const b64 = await new Promise<string>((resolve, reject) => {
        const fr = new FileReader();
        fr.onload = () => resolve(String(fr.result || '').split(',').pop() || '');
        fr.onerror = () => reject(fr.error || new Error('文件读取失败'));
        fr.readAsDataURL(file);
      });
      const r = await fetch('/api/constraints/extract', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename: file.name, base64: b64 }),
      });
      const j = (await r.json().catch(() => null)) as ConstraintResult | null;
      if (!j) { setConstraintErr(`约束抽取失败：HTTP ${r.status}（返回不是 JSON）`); return; }
      setConstraintRes(j);
      if (!r.ok || j.ok === false) {
        const stepLabel: Record<string, string> = { input: '输入校验', read: '读取文档', classify: '约束文档相关性', extract: '抽出约束与参数' };
        const where = stepLabel[j.step || ''] || j.step || '未知步骤';
        setConstraintErr(`卡在「${where}」：${j.error || ('HTTP ' + r.status)}${j.hint ? ' · ' + j.hint : ''}`);
      }
    } catch (e) {
      setConstraintErr('约束抽取请求失败：' + String((e as Error).message || e));
    } finally {
      setConstraintBusy(false);
    }
  }, []);

  /* 把约束抽出的结果落到参数与判据：vars/material/loads → 左栏；criteria_cfg → 判据阈值 */
  const applyConstraint = useCallback(() => {
    const r = constraintRes;
    if (!r || r.ok === false || !r.params) return;
    const pv = r.params.vars || {};
    const pm = r.params.material || {};
    const pl = r.params.loads || {};
    const nextVars: DesignVars = { ...vars };
    if (finite(Number(pv.taper_ratio))) nextVars.taper_ratio = Number(pv.taper_ratio);
    if (finite(Number(pv.arm_overhang_mm))) nextVars.arm_overhang_mm = Number(pv.arm_overhang_mm);
    if (finite(Number(pv.arm_height_mm))) nextVars.arm_height_mm = Number(pv.arm_height_mm);
    if (typeof pv.section_id === 'string' && pv.section_id) nextVars.section_id = pv.section_id;
    if (finite(Number(pv.screw_count))) nextVars.screw_count = Number(pv.screw_count);
    const nextMat: Material = { ...material };
    for (const k of ['E_GPa', 'density_g_cm3', 'tensile_MPa', 'compressive_MPa', 'poisson_ratio'] as const) {
      if (finite(Number(pm[k]))) nextMat[k] = Number(pm[k]);
    }
    setVars(nextVars);
    setMaterial(nextMat);
    if (finite(Number(pl.kg_left))) setKgLeft(Number(pl.kg_left));
    if (finite(Number(pl.kg_right))) setKgRight(Number(pl.kg_right));
    if (r.criteria_cfg && Object.keys(r.criteria_cfg).length) { setCriteriaCfg(r.criteria_cfg); setCriteriaCfgSource('constraint'); }
    markParamsStale();
    setCardNote(`约束已落到参数与判据：${Object.keys(pv).length} 项参数 · ${Object.keys(r.criteria_cfg || {}).length} 项判据阈值${r.unresolved && r.unresolved.length ? ` · 待人工确认 ${r.unresolved.length} 项` : ''}`);
    setWStep(3);
  }, [constraintRes, vars, material, markParamsStale]);

  /* 内置案例：注册表数据源 = GET /api/builtin-cases（扫描 server/data/cases/*），可多案例 */
  const chooseBuiltin = useCallback(async (caseId?: string) => {
    setEntryPath('builtin');
    setCardNote('正在载入内置案例…');
    setExtractErr(null);
    leftDock.setCollapsed(false);
    try {
      const j = await fetch('/api/builtin-cases', { cache: 'no-store' }).then((r) => r.json());
      const all = (j && Array.isArray(j.cases) ? j.cases : []) as Array<Record<string, unknown>>;
      const wanted = caseId || selectedCaseId || meta?.default_case_id || '';
      const c = all.find((x) => x.id === wanted) || all[0] || null;
      if (!c) throw new Error('案例注册表为空（server/data/cases/* 无可用案例）');
      const cid = String(c.id || '');
      setSelectedCaseId(cid);
      const st = String(c.structure_type || meta?.default_type || 'tower');
      setStructureType(st);
      /* 案例自带判据口径（γ_R / μ / 稳定曲线，含来源说明）→ 落到 criteria_config，数据驱动不写死在界面 */
      const cc = (c.criteria_config && typeof c.criteria_config === 'object') ? c.criteria_config as CriteriaOverrides : {};
      setCriteriaCfg(cc);
      setCriteriaCfgSource(Object.keys(cc).length ? 'case' : 'none');
      setCaseCheck(null); setCaseCheckErr(null); setImproveNote(null); setImproveBusy(false);
      if (c.structure_type_supported === false) {
        const t = meta?.structure_types.find((x) => x.id === st);
        setCardNote(`案例「${String(c.name || cid)}」结构类型「${String(t?.label || st)}」仅配置骨架（未接几何生成），不能实算${t?.missing?.length ? '：' + t.missing.join('；') : ''}`);
        return;
      }
      const dv = (c.design_values || {}) as Record<string, unknown>;
      const mat = (c.material || {}) as Record<string, unknown>;
      const lcs = Array.isArray(c.load_cases) ? c.load_cases : [];
      const lc = (lcs.find((x: { level?: number }) => Number(x.level) === 2) || lcs[0] || {}) as Record<string, unknown>;
      const nextVars: DesignVars = {
        taper_ratio: Number(dv.taper_ratio),
        arm_overhang_mm: Number(dv.arm_overhang_mm),
        arm_height_mm: Number(dv.arm_height_mm),
        section_id: String(dv.section_id || ''),
        screw_count: Number(dv.screw_count),
      };
      const nextMat: Material = {
        E_GPa: Number(mat.E_GPa),
        density_g_cm3: Number(mat.density_g_cm3),
        tensile_MPa: Number(mat.tensile_MPa),
        compressive_MPa: Number(mat.compressive_MPa),
        poisson_ratio: Number(mat.poisson_ratio) || 0.3,
      };
      const facts: Record<string, { present: true; value: unknown }> = {};
      for (const [k, v] of Object.entries((c.facts || {}) as Record<string, unknown>)) {
        if (v == null || v === '' || (typeof v === 'number' && !Number.isFinite(v))) continue;
        facts[k] = { present: true, value: v };
      }
      await oneclickCards({
        facts,
        contest: typeof c.contest === 'string' ? c.contest : undefined,
        structure_type: st,
        baseVars: nextVars, baseMaterial: nextMat,
        kgLeft: Number(lc.kg_left), kgRight: Number(lc.kg_right),
      });
      setVars((p) => ({ ...p, arm_height_mm: finite(p.arm_height_mm) ? p.arm_height_mm : nextVars.arm_height_mm }));
      setCardNote((n) => `${n || '内置案例已载入'} · ${String(c.name || cid)} · 数据源 ${String(c.source_dir || ('server/data/cases/' + cid + '/'))}`);
    } catch (e) {
      setCardNote('内置案例载入失败：' + String((e as Error).message || e));
    }
  }, [oneclickCards, leftDock, selectedCaseId, meta]);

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
      const cid = selectedCaseId || meta?.default_case_id || '';
      const r = await fetch('/api/evidence/package.zip' + (cid ? ('?case=' + encodeURIComponent(cid)) : ''));
      if (!r.ok) {
        let j: { error?: string } | null = null;
        try { j = await r.json(); } catch { /* 非 JSON */ }
        setToolNote('离线包不可用：' + ((j && j.error) || ('HTTP ' + r.status)));
        return;
      }
      const blob = await r.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `tower-evidence-offline-${cid || 'case'}.zip`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1500);
      setToolNote(`离线证据包已下载（案例 ${cid || '默认'}）· 解压后 node rerun.js 可离线复算核对`);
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
          criteria_config: { gamma_m: 1.5, euler_mu: 1.0, gamma_R: 1.5, screw_count: vars.screw_count, screws_per_foot: vars.screw_count, ...criteriaCfg },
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
      setToolNote(ch?.section_id ? `截面实算选择：${ch.section_id}（${String(r.mode)}）` : `无满足全部${critLabel}的截面（${String(r.mode)}），须人工确认`);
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
        criteria_config: { gamma_m: 1.5, euler_mu: 1.0, gamma_R: 1.5, screw_count: vars.screw_count, screws_per_foot: vars.screw_count, ...criteriaCfg },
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
      title: `${structShort}设计计算书（实测）`,
      loadCases: [
        { label: '本次实算', totalKg: kgLeft + kgRight, dist: `左 ${kgLeft} / 右 ${kgRight} kg`, note: dirty ? '手改结构 · 结构通道（generic）实算' : '控制工况' },
      ],
      images,
      field: resultField,
      deformScale: effectiveDeform,
      provenance: prov,
    });
  };

  /* 第一条上传路径：上传计算书/赛题原件 → ①解析文件 ②云端抽取 ③字段对照确认 → 进工作台
   * 每一步都写进 uploadSteps，失败明确说卡在哪一步（不静默降级） */
  const patchStep = (step: string, patch: Partial<StepLog>) => setUploadSteps((prev) => {
    const i = prev.findIndex((s) => s.step === step);
    if (i < 0) return [...prev, { step, label: step, status: 'running', ...patch } as StepLog];
    const next = prev.slice();
    next[i] = { ...next[i], ...patch };
    return next;
  });
  const handleFile = useCallback(async (file: File) => {
    setExtractErr(null);
    setShowReview(false);
    setExtractBusy('parsing');
    setUploadSteps([{ step: 'parse', label: '解析文件（文字层 / 内嵌图）', status: 'running' }]);
    try {
      let doc: ParsedDoc;
      try {
        doc = await parseFile(file);
      } catch (e) {
        const msg = String((e as Error).message || e);
        setUploadSteps((prev) => prev.map((s) => (s.step === 'parse' ? { ...s, status: 'failed', detail: msg } : s)));
        setExtractErr('卡在「解析文件」：' + msg);
        return;
      }
      setParsed(doc);
      const imgN = Array.isArray(doc.images) ? doc.images.length : 0;
      setUploadSteps((prev) => [
        ...prev.map((s) => (s.step === 'parse' ? { ...s, status: 'done' as const, detail: `${doc.filename} · 正文 ${doc.text.length} 字 · 内嵌图 ${imgN} 张` } : s)),
        { step: 'extract', label: '云端抽取字段（tower-extract）', status: 'running' as const },
      ]);
      setExtractBusy('extracting');
      let res: ExtractResult;
      try {
        res = await runExtract(doc);
      } catch (e) {
        const msg = String((e as Error).message || e);
        setUploadSteps((prev) => prev.map((s) => (s.step === 'extract' ? { ...s, status: 'failed', detail: msg } : s)));
        setExtractErr('卡在「云端抽取」：' + msg);
        return;
      }
      if (!res.ok) {
        const msg = res.error || '抽取失败';
        setUploadSteps((prev) => prev.map((s) => (s.step === 'extract' ? { ...s, status: 'failed', detail: msg } : s)));
        setExtractErr('卡在「云端抽取」：' + msg);
        return;
      }
      setExtract(res);
      const mp = mapExtraction(res, sectionIds);
      setMapped(mp);
      setUploadSteps((prev) => [
        ...prev.map((s) => (s.step === 'extract' ? { ...s, status: 'done' as const, detail: `${typeof res.meta?.source === 'string' ? res.meta.source : '云端抽取'} · 字段 ${Object.keys(mp.fields || {}).length} 项` } : s)),
        { step: 'review', label: '字段与反还原确认', status: 'done', detail: '已打开字段对照面板，确认后进工作台' },
      ]);
      setShowReview(true);
    } catch (e) {
      setUploadSteps((prev) => prev.map((s) => (s.status === 'running' ? { ...s, status: 'failed', detail: String((e as Error).message || e) } : s)));
      setExtractErr(String((e as Error).message || e));
    } finally {
      setExtractBusy('idle');
    }
  }, [sectionIds]);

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
    setParamsStale(false);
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
    setUploadSteps((prev) => [
      ...prev.filter((s) => s.step !== 'understand'),
      { step: 'understand', label: '反还原推演三维结构（tower-understand）', status: 'running' },
    ]);
    try {
      const res = await runUnderstand(parsed);
      if (!res.ok) {
        const msg = res.error || '推演失败';
        setUploadSteps((prev) => prev.map((s) => (s.step === 'understand' ? { ...s, status: 'failed' as const, detail: msg } : s)));
        setUnderstandErr('卡在「反还原推演」：' + msg);
        setUnderstand(null);
        return;
      }
      setUnderstand(res);
      const mn = res.model?.nodes?.length || 0;
      const mb = res.model?.bars?.length || 0;
      setUploadSteps((prev) => prev.map((s) => (s.step === 'understand' ? { ...s, status: 'done' as const, detail: `节点 ${mn} / 杆件 ${mb} · 已生成待确认面板` } : s)));
    } catch (e) {
      const msg = String((e as Error).message || e);
      setUploadSteps((prev) => prev.map((s) => (s.step === 'understand' ? { ...s, status: 'failed' as const, detail: msg } : s)));
      setUnderstand(null);
      setUnderstandErr('卡在「反还原推演」：' + msg);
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
    setParamsStale(false);
    setSelection({ kind: 'none' });
    setHistVer((v) => v + 1);
    setShowUnderstand(false);
    rightDock.setCollapsed(false);
  }, [understand, vars.section_id, rightDock]);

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
      setMapped(mapExtraction(res, sectionIds));
      setShowReview(true);
    } finally {
      setExtractBusy('idle');
    }
  }, [parsed, sectionIds]);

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
      const { s1, s2 } = await solveCurrentModel(modelRef.current);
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
  }, [dirty, model, solveCurrentModel]);

  const paletteItems = useMemo<PaletteItem[]>(() => {
    const items: PaletteItem[] = [];
    const page = (href: string, title: string, hint: string, keywords?: string) => {
      items.push({ id: `page:${href}`, group: '页面', title, hint, keywords, onSelect: () => window.location.assign(href) });
    };
    page('/console', '控制台', '全链路调用与审计日志', 'audit console 日志');
    page('/vv-report', 'V&V 验证报告', '验证套件、证据等级与结论', 'verify 校验 报告');
    page('/reader', '赛题原件', '逐页查看赛题原件', 'reader 原文');
    page('/generator', '生成器解剖', '拓扑算法可视化', 'generator');
    page('/agent', 'Agent 能力', '能力与范式', 'agent 范式');
    items.push({
      id: 'page:vv-full', group: '页面', title: '打开完整 V&V 报告（HTML）', hint: '新窗口打开离线可读完整报告', keywords: 'vv report html',
      onSelect: () => window.open('/api/vv-report/vv-report.html', '_blank', 'noopener'),
    });
    items.push({
      id: 'page:vv-download', group: '页面', title: '下载完整 V&V 报告（HTML）', hint: '附件下载完整报告', keywords: 'vv report download 下载',
      onSelect: () => window.location.assign('/api/vv-report/vv-report.html?download=1'),
    });

    items.push({ id: 'fn:new', group: '功能', title: '新建 / 重新选择路径', hint: '清空当前工作，回到四路径卡', keywords: 'new reset 新建', onSelect: resetPath });
    items.push({ id: 'fn:upload', group: '功能', title: '上传计算书', hint: '选择 PDF / DOCX / 图片', keywords: 'upload import 导入 上传', onSelect: chooseUpload });
    items.push({ id: 'fn:constraint', group: '功能', title: '上传约束文档', hint: '抽出约束 → 落到参数与判据', keywords: 'constraint 约束 文档 规则', onSelect: chooseConstraint });
    const caseList = meta?.cases?.length ? meta.cases : [{ id: '', name: '内置案例' } as MetaCase];
    for (const c of caseList) {
      items.push({
        id: 'fn:builtin:' + (c.id || 'default'), group: '功能', title: '用内置案例', hint: `${c.name}${c.structure_type_label ? ' · ' + c.structure_type_label : ''}${c.structure_type_supported === false ? '（仅配置骨架）' : ''}`,
        keywords: 'builtin case 内置 案例 ' + (c.name || ''), onSelect: () => { void chooseBuiltin(c.id || undefined); },
      });
    }
    items.push({ id: 'fn:design', group: '功能', title: '从零设计', hint: '空白参数起步，不预填', keywords: 'design zero 从零', onSelect: chooseDesign });
    if (model.nodes.length > 0) {
      items.push({ id: 'fn:solve', group: '功能', title: '实算', hint: `按当前几何与参数实算（${critLabel}）`, keywords: 'solve run 求解 实算', onSelect: resolveNow });
      items.push({ id: 'fn:clear', group: '功能', title: '清空结构', hint: '移除画布上的全部节点与杆件', keywords: 'clear delete 清空', onSelect: clearModel });
      items.push({ id: 'fn:2d', group: '功能', title: '切换 2D 视图', hint: '二维正投影画布', keywords: '2d 二维', onSelect: () => setDim('2d') });
      items.push({ id: 'fn:3d', group: '功能', title: '切换 3D 视图', hint: '三维画布', keywords: '3d 三维', onSelect: () => setDim('3d') });
      items.push({ id: 'fn:iso', group: '功能', title: '轴测视角', hint: '切到标准轴测视角', keywords: 'iso 视角', onSelect: () => applyPreset('iso') });
      items.push({ id: 'fn:reset-view', group: '功能', title: '重置视角', hint: '轴测并复位缩放与平移', keywords: 'reset view 重置 视角', onSelect: () => { applyPreset('iso'); setView({ ...VIEW_PRESETS.iso, zoom: 1, panX: 0, panY: 0 }); } });
      items.push({ id: 'fn:full', group: '功能', title: full ? '退出全屏画布' : '全屏画布', hint: '画布全屏 / 退出（Esc）', keywords: 'full 全屏', onSelect: () => setFull((f) => !f) });
      items.push({ id: 'fn:export-json', group: '功能', title: '导出模型 JSON', hint: '当前模型与实算结果', keywords: 'export json 导出 模型', onSelect: exportJson });
      items.push({ id: 'fn:export-svg', group: '功能', title: '导出图件 SVG', hint: '侧视投影图件', keywords: 'export svg 图件', onSelect: exportSvg });
      items.push({ id: 'fn:export-csv', group: '功能', title: '导出计算书 CSV', hint: '计算书数据表', keywords: 'export csv 导出 计算书', onSelect: exportCsv });
    }
    if (sim && solve) {
      items.push({ id: 'fn:export-docx', group: '功能', title: '导出 Word 计算书（.docx）', hint: '含当前云图、判据结论与结果出处', keywords: 'word docx 计算书 导出 交付', onSelect: () => { void exportReport(); } });
    }

    const param = (id: string, title: string, value: string, step: number, sectionTitle: string, label: string, unit = '') => {
      items.push({
        id: `param:${id}`, group: '参数', title: `${title}${unit ? `（${unit}）` : ''}`,
        hint: `当前 ${value} · 左侧第 ${step} 步 · ${sectionTitle}`,
        keywords: `${id} 参数 字段 ${title}`,
        onSelect: () => focusParam(step, sectionTitle, label),
      });
    };
    param('taper_ratio', '收分比', fmtNum(vars.taper_ratio), 3, '塔身', '收分比');
    param('arm_overhang_mm', '横担悬挑', fmtNum(vars.arm_overhang_mm), 3, '塔身', '横担悬挑', 'mm');
    param('arm_height_mm', '横担高度', fmtNum(vars.arm_height_mm), 3, '塔身', '横担高度', 'mm');
    param('levels', '塔身层数', env.levels > 0 ? String(env.levels) : '—', 3, '塔身', '塔身层数', '层');
    param('section_id', '截面规格', vars.section_id || '—', 3, '截面', '');
    param('E_GPa', '弹性模量 E', fmtNum(material.E_GPa), 4, '材料', 'E', 'GPa');
    param('density_g_cm3', '密度', fmtNum(material.density_g_cm3), 4, '材料', '密度', 'g/cm³');
    param('tensile_MPa', '顺纹抗拉', fmtNum(material.tensile_MPa), 4, '材料', '抗拉', 'MPa');
    param('compressive_MPa', '顺纹抗压', fmtNum(material.compressive_MPa), 4, '材料', '抗压', 'MPa');
    param('kg_left', '左挂点荷载', fmtNum(kgLeft), 4, '荷载 · 二级不对称', '左挂点', 'kg');
    param('kg_right', '右挂点荷载', fmtNum(kgRight), 4, '荷载 · 二级不对称', '右挂点', 'kg');
    param('screw_count', '柱脚螺钉数', fmtNum(vars.screw_count), 5, '构造', '柱脚螺钉', '颗');

    for (const n of model.nodes) {
      items.push({
        id: `node:${n.id}`, group: '构件', title: `节点 ${n.id}`,
        hint: `${n.x}, ${n.y}, ${n.z} mm${n.fixed ? ' · 柱脚' : ''}${n.hang ? ' · 挂点' : ''}`,
        keywords: `node 节点 ${n.id}`,
        onSelect: () => setSelection({ kind: 'node', id: n.id }),
      });
    }
    for (const b of model.bars) {
      items.push({
        id: `bar:${b.id}`, group: '构件', title: `杆件 ${b.id}`,
        hint: `${b.group} · ${b.section}`,
        keywords: `bar 杆件 ${b.id} ${b.group} ${b.section}`,
        onSelect: () => setSelection({ kind: 'bar', id: b.id }),
      });
    }
    return items;
  }, [model, sim, solve, vars, material, kgLeft, kgRight, env.levels, full, resetPath, chooseUpload, chooseConstraint, chooseDesign, chooseBuiltin, resolveNow, exportJson, exportSvg, exportCsv, exportReport, applyPreset, focusParam, meta, critLabel]);

  const WIZ_NAME: Record<number, string> = { 1: entryPath === 'constraint' ? '上传约束文档' : '上传计算书', 2: '确认解读', 3: '几何 · 截面', 4: '材料 · 荷载', 5: '构造 · 求解' };
  return (
    <div className="flex h-screen flex-col bg-canvas" data-page="workbench">
      {/* ===== 顶栏：与台账同一条产品线（品牌 · 任务/作业台 · 当前单号） ===== */}
      <header className="z-40 flex h-12 shrink-0 items-center gap-2.5 border-b border-hairline bg-white px-3">
        <div className="flex items-center gap-2">
          <span className="grid h-6 w-6 place-items-center rounded-[6px] bg-action text-[13px] font-bold text-white">构</span>
          <span className="hidden text-[15px] font-semibold tracking-tight text-ink sm:inline">{structShort} · 结构设计与仿真</span>
        </div>
        <div className="h-4 w-px bg-hairline" />
        <nav className="flex items-center gap-0.5">
          <button onClick={resetPath} className="rounded-md px-2 py-1 text-[14px] text-sub transition-colors duration-150 hover:bg-canvas hover:text-ink">新建</button>
          <a href="/console" className="hidden rounded-md px-2 py-1 text-[14px] text-sub transition-colors duration-150 hover:bg-canvas hover:text-ink sm:inline">控制台</a>
        </nav>
        <div className="hidden h-4 w-px bg-hairline sm:block" />
        <span className="hidden rounded-md border border-hairline bg-surface2 px-1.5 py-0.5 font-mono text-[11.5px] text-sub sm:inline">当前 · {laneLabel}</span>
        {dirty && (
          <span className="rounded-md bg-amber-50 px-1.5 py-0.5 text-[11.5px] font-medium text-amber-700">
            已手改 · 未实算
          </span>
        )}
        {paramsStale && (
          <span className="rounded-md bg-amber-100 px-1.5 py-0.5 text-[11.5px] font-semibold text-amber-800" title="左侧参数已改，画布与结果仍是旧参数，需要重建模型">
            参数已改 · 需要重建
          </span>
        )}
        <div className="ml-auto flex items-center gap-2 sm:gap-3">
          <button
            onClick={() => setPaletteOpen(true)}
            title="全局搜索（Ctrl+K）"
            aria-label="全局搜索"
            className="flex h-8 items-center gap-1.5 rounded-lg border border-line bg-white px-2.5 text-[13px] text-sub transition-colors duration-150 hover:border-action/40 hover:bg-actionSoft hover:text-action"
          >
            <Ico name="search" size={15} />
            <span className="hidden sm:inline">搜索</span>
            <kbd className="hidden rounded border border-hairline bg-canvas px-1 font-mono text-[10.5px] text-faint lg:inline">Ctrl K</kbd>
          </button>
          <div className="flex items-center gap-1.5" title={loading ? '内核求解中' : err ? '内核异常' : `本地 Node 内核：${kern.label}`}>
            <span className={`h-1.5 w-1.5 rounded-full ${kern.probing || loading ? 'bg-amber-500' : err ? 'bg-warn' : 'bg-ok'}`} />
            <span className="hidden text-[12px] text-faint xl:inline">{loading ? '内核求解中' : err ? '内核异常' : kern.label}</span>
          </div>
          <div className="flex items-center gap-1.5 border-l border-hairline pl-2 sm:pl-3" title={`云端 Supabase：${supa.label}`}>
            <span className={`h-1.5 w-1.5 rounded-full ${supa.ok ? 'bg-ok' : 'bg-warn'}`} />
            <span className="hidden text-[12px] text-faint xl:inline">{supa.label}</span>
          </div>
        </div>
      </header>

      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-canvas">
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto md:flex-row md:overflow-hidden">
        {/* ===== 左栏：纵向向导 · 参数 ===== */}
        {/* ===== 左舷：设计参数（可拖宽 / 双击标题折叠 / 折叠成图标栏） ===== */}
        <Dock
          side="left"
          title="基础配置"
          icon="▤"
          width={leftDock.width}
          onWidth={leftDock.setWidth}
          collapsed={leftDock.collapsed}
          onCollapsed={leftDock.setCollapsed}
          badge={entryPath === 'none' ? undefined : <span className="rounded bg-canvas px-1.5 py-0.5 font-mono text-[12px] text-sub">{wStep}/5</span>}
        >
          {entryPath === 'none' ? (
            <div className="flex flex-1 items-start justify-center overflow-y-auto p-4">
              <div className="w-full max-w-[280px]">
                <div className="text-[15px] font-semibold text-ink">尚未选择路径</div>
                <p className="mt-1.5 text-[13px] leading-relaxed text-sub">
                  在画布中间四选一：上传计算书 / 上传约束文档 / 用内置案例 / 从零设计。选择前不预填任何参数。
                </p>
                <div className="mt-4 space-y-2" aria-hidden>
                  {['几何 · 截面', '材料 · 荷载', '构造 · 求解'].map((t) => (
                    <div key={t} className="ui-card px-3 py-2">
                      <div className="flex items-center justify-between text-[12.5px] text-sub">
                        <span>{t}</span>
                        <span className="text-[11.5px] text-faint">选路后展开</span>
                      </div>
                      <div className="mt-2 space-y-1.5">
                        <div className="h-1.5 w-2/3 rounded-full bg-hairline" />
                        <div className="h-1.5 w-1/2 rounded-full bg-hairline" />
                      </div>
                    </div>
                  ))}
                </div>
                <div className="mt-3 text-[12px] leading-relaxed text-faint">选路后这里会出现参数分组</div>
              </div>
            </div>
          ) : (
          <>
          {/* 步骤指示：横向圆点，当前步在标题栏下方固定，不随内容滚动 */}
          <div className="shrink-0 border-b border-hairline bg-white px-3 py-2">
            <div className="flex items-center">
              {[1, 2, 3, 4, 5].map((n, i) => {
                const done = n < wStep && (n === 1 ? parsed != null : n === 2 ? adopted : n === 3 ? model.nodes.length > 0 : material.E_GPa > 0);
                return (
                  <button key={n} onClick={() => setWStep(n)} title={WIZ_NAME[n]} className="flex items-center">
                    <span className={`grid h-[22px] w-[22px] place-items-center rounded-full text-[12px] font-semibold transition-colors duration-150 ${wStep === n ? 'border border-action bg-actionSoft text-action' : done ? 'bg-action text-white' : 'border border-line bg-white text-faint'}`}>{n}</span>
                    {i < 4 && <span className={`h-px w-2 transition-colors duration-150 ${done ? 'bg-action' : 'bg-line'}`} />}
                  </button>
                );
              })}
              <span className="ml-auto text-[13px] font-semibold text-ink">{WIZ_NAME[wStep]}</span>
            </div>
          </div>

          {paramsStale && wStep >= 3 && (
            <div className="ui-anim-section mx-2.5 mt-2 shrink-0 rounded-xl border border-amber-300 bg-amber-50 px-2.5 py-2 text-[12.5px] leading-relaxed text-amber-800">
              左侧参数已修改，画布与结果仍是<b>旧参数</b> —— <b>需要重建</b>：点第 5 步「按参数重新生成」，或直接点右栏「实算」（会自动按新参数重建）。
            </div>
          )}

          {/* 当前页：单页单屏，页内分层级分组卡片 */}
          <div className="thin-scroll flex-1 overflow-x-hidden overflow-y-auto pb-2">
            <div key={wStep} className="ui-anim-panel">
            {wStep === 1 && (entryPath === 'constraint' ? (
              <Section title="约束文档来源" defaultOpen>
                <div
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    const f = e.dataTransfer.files?.[0];
                    if (f) void handleConstraintFile(f);
                  }}
                  className="rounded-xl border border-dashed border-line bg-surface2 px-3 py-4 text-center transition-colors duration-150 hover:border-action/60"
                >
                  <div className="text-[15px] font-semibold text-ink">拖入约束文档 / 点击选择</div>
                  <div className="mt-1 text-[12.5px] text-faint">PDF · DOCX · TXT · MD（抽出约束 → 落到参数与判据）</div>
                  <button
                    onClick={() => constraintFileRef.current?.click()}
                    disabled={constraintBusy}
                    className="ui-btn-secondary mt-2.5"
                  >
                    {constraintBusy ? '抽取中…' : '选择约束文档'}
                  </button>
                  <input
                    ref={constraintFileRef}
                    type="file"
                    accept=".pdf,.docx,.txt,.md"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleConstraintFile(f);
                      e.currentTarget.value = '';
                    }}
                  />
                </div>
                {constraintErr && (
                  <div className="rounded-lg border border-warn/25 bg-red-50 p-2.5 text-[13px] leading-relaxed text-warn">{constraintErr}</div>
                )}
                {constraintRes?.steps && (
                  <div className="ui-card-soft space-y-1 px-2.5 py-2">
                    {constraintRes.steps.map((s) => (
                      <div key={s.step} className="flex items-start gap-1.5 text-[12.5px] leading-relaxed">
                        <span className={s.status === 'done' ? 'text-ok' : s.status === 'failed' ? 'text-warn' : 'text-faint'}>{s.status === 'done' ? '✓' : s.status === 'failed' ? '✗' : '…'}</span>
                        <span className="text-sub">
                          {s.label}
                          {s.error ? `：${s.error}` : s.method ? `（${s.method}${s.chars != null ? ` · ${s.chars} 字` : ''}）` : s.fields_count != null ? `（字段 ${s.fields_count} · 约束 ${s.constraints ?? 0} · 判据 ${s.criteria ?? 0}）` : ''}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
                {constraintRes?.ok && constraintRes.params && (
                  <>
                    <div className="ui-card-soft px-2.5 py-2 text-[12.5px] leading-relaxed">
                      <div className="text-[13px] font-semibold text-ink">抽出结果</div>
                      <div className="mt-1 text-sub">
                        约束 {constraintRes.constraints?.length ?? 0} 条 · 参数 {Object.keys(constraintRes.params.vars || {}).length + Object.keys(constraintRes.params.material || {}).length} 项 · 判据阈值 {Object.keys(constraintRes.criteria_cfg || {}).length} 项
                        {constraintRes.classification ? ` · 相关性 ${constraintRes.classification.score}（命中 ${constraintRes.classification.hits?.length ?? 0}/${constraintRes.classification.total_keywords}）` : ''}
                      </div>
                      {constraintRes.notes && constraintRes.notes.length > 0 && (
                        <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-[12px] text-sub">
                          {constraintRes.notes.map((n, i) => <li key={i}>{n}</li>)}
                        </ul>
                      )}
                      {constraintRes.unresolved && constraintRes.unresolved.length > 0 && (
                        <div className="ui-tone-warn mt-1.5 rounded-md border px-2 py-1 text-[12px]">
                          原文未抽到（不补默认值，需人工填）：{constraintRes.unresolved.join('、')}
                        </div>
                      )}
                      {constraintRes.criteria && constraintRes.criteria.length > 0 && (
                        <div className="mt-1.5">
                          <div className="text-[12px] font-semibold text-sub">判据</div>
                          {constraintRes.criteria.map((c, i) => (
                            <div key={i} className="text-[12px] leading-relaxed text-sub">
                              {c.label}：{c.op || '='} {String(c.value)}{c.unit ? ' ' + c.unit : ''}{c.kernel_key ? ' → 内核判据' : ''}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                    <button onClick={applyConstraint} className="ui-btn-primary w-full">
                      落到参数与判据
                    </button>
                    <div className="text-[12px] leading-relaxed text-faint">
                      抽出的几何 / 材料 / 荷载写入左侧参数，判据阈值并入本次求解；画布已有旧模型时会标「需要重建」。
                    </div>
                    {!!constraintRes.constraints?.length && (
                      <details className="ui-details rounded-lg border border-hairline bg-white px-2.5 py-2">
                        <summary className="text-[13px] font-medium text-sub">逐条约束（{constraintRes.constraints.length}）</summary>
                        <div className="ui-details-body mt-1.5 max-h-56 space-y-1.5 overflow-y-auto">
                          {constraintRes.constraints.map((c, i) => (
                            <div key={i} className="border-b border-hairline pb-1.5 text-[12px] leading-relaxed last:border-0">
                              <div className="text-ink">{c.name_cn || c.key}：{c.op || '='} {String(c.value ?? '—')}{c.unit ? ' ' + c.unit : ''}{c.tol != null ? ` ±${c.tol}` : ''}</div>
                              {c.quote && <div className="text-faint">「{String(c.quote).slice(0, 90)}」</div>}
                            </div>
                          ))}
                        </div>
                      </details>
                    )}
                  </>
                )}
              </Section>
            ) : (
              <Section title="计算书来源" defaultOpen>
                <div
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    const f = e.dataTransfer.files?.[0];
                    if (f) void handleFile(f);
                  }}
                  className="rounded-xl border border-dashed border-line bg-surface2 px-3 py-4 text-center transition-colors duration-150 hover:border-action/60"
                >
                  <div className="text-[15px] font-semibold text-ink">拖入计算书 / 点击选择</div>
                  <div className="mt-1 text-[12.5px] text-faint">PDF · DOCX · 图片（≤4 图送模型）</div>
                  <button onClick={() => fileRef.current?.click()} className="ui-btn-secondary mt-2.5">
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
                  <div className="flex items-center gap-2 text-[13px] text-action">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-action" />
                    {extractBusy === 'parsing' ? '解析文件中…' : '云端抽取中…'}
                  </div>
                )}
                {uploadSteps.length > 0 && (
                  <div className="ui-card-soft space-y-1 px-2.5 py-2">
                    {uploadSteps.map((s) => (
                      <div key={s.step} className="flex items-start gap-1.5 text-[12.5px] leading-relaxed">
                        <span className={s.status === 'done' ? 'text-ok' : s.status === 'failed' ? 'text-warn' : 'text-faint'}>{s.status === 'done' ? '✓' : s.status === 'failed' ? '✗' : '…'}</span>
                        <span className="text-sub">
                          {s.label}{s.detail ? `：${s.detail}` : ''}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
                {parsed && (
                  <div className="ui-card-soft px-2.5 py-2">
                    <div className="truncate font-mono text-[13px] text-sub">{parsed.filename}</div>
                    {parsed.note && <div className="mt-0.5 text-[12px] leading-relaxed text-faint">{parsed.note}</div>}
                  </div>
                )}
                {parsed && (
                  <button
                    onClick={() => void runUnderstandFlow()}
                    disabled={understandBusy}
                    className="ui-btn-soft w-full"
                  >
                    {understandBusy ? '三维推演中（多模态理解）…' : '推演三维结构（反还原）'}
                  </button>
                )}
                {extractErr && (
                  <div className="rounded-lg border border-warn/25 bg-red-50 p-2.5 text-[13px] leading-relaxed text-warn">{extractErr}</div>
                )}
              </Section>
            ))}

            {wStep === 2 && (
              <>
                <Section title="解读对照" defaultOpen>
                  <button
                    onClick={() => setShowReview(true)}
                    disabled={!extract}
                    className="ui-btn-soft w-full"
                  >
                    查看解读对照{extract ? `（${mapped?.fields.filter((f) => f.status === 'adopted').length ?? 0} 项已采用）` : '（未解读）'}
                  </button>
                  {!!parsed?.allPages?.length && (
                    <button
                      onClick={() => void measureDrawing()}
                      disabled={drawingBusy}
                      className="ui-btn-secondary w-full"
                    >
                      {drawingBusy ? '测量图纸中…' : '图纸像素测量（塔身 / 横担）'}
                    </button>
                  )}
                </Section>
                <Section title="卡片装配（一键）" defaultOpen>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      onClick={() => void prefillCards()}
                      disabled={cardBusy !== 'idle'}
                      className="ui-btn-secondary"
                    >
                      {cardBusy === 'prefill' ? '预填中…' : '智能预填'}
                    </button>
                    <button
                      onClick={() => void oneclickCards()}
                      disabled={cardBusy !== 'idle'}
                      className={sim || solve ? 'ui-btn-secondary' : 'ui-btn-primary-sm'}
                    >
                      {cardBusy === 'oneclick' ? '生成中…' : '一键生成'}
                    </button>
                  </div>
                  <div className="text-[12px] leading-relaxed text-faint">按卡片生成三维结构并实算；缺值按参考库兜底并逐条标注，不冒充抽取值。</div>
                  {cardNote && (
                    <div className="rounded-lg bg-canvas px-2 py-1.5 text-[12.5px] leading-relaxed text-sub">{cardNote}</div>
                  )}
                </Section>
              </>
            )}

            {wStep === 3 && (
              <>
                <Section title="结构类型" defaultOpen>
                  <select
                    value={structureType || meta?.default_type || ''}
                    onChange={(e) => { setStructureType(e.target.value); markParamsStale(); }}
                    className="field"
                  >
                    {(meta?.structure_types || []).map((t) => (
                      <option key={t.id} value={t.id}>{t.short_label || t.label}{t.supported ? '' : '（仅配置骨架）'}</option>
                    ))}
                  </select>
                  {!meta && <div className="text-[12px] text-faint">正在读取结构类型配置…</div>}
                  {activeType && !activeType.supported && (
                    <div className="ui-tone-warn rounded-lg border px-2 py-1.5 text-[12.5px] leading-relaxed">
                      「{activeType.label}」当前仅配置骨架（status={activeType.status}），未接几何生成与判据，不能实算：
                      {(activeType.missing || []).map((m) => <div key={m}>· {m}</div>)}
                    </div>
                  )}
                </Section>
                <Section title="塔身" defaultOpen>
                  <NumField label="收分比" value={vars.taper_ratio} min={0.1} max={0.16} step={0.001} onChange={(v) => { setVars((p) => ({ ...p, taper_ratio: v })); markParamsStale(); }} />
                  <NumField label="横担悬挑" unit={U.length} value={vars.arm_overhang_mm} min={120} max={280} step={1} onChange={(v) => { setVars((p) => ({ ...p, arm_overhang_mm: v })); markParamsStale(); }} />
                  <NumField label="横担高度" unit={U.length} value={vars.arm_height_mm} min={60} max={110} step={1} onChange={(v) => { setVars((p) => ({ ...p, arm_height_mm: v })); markParamsStale(); }} />
                  <NumField
                    label="塔身层数"
                    unit="层"
                    value={env.levels > 0 ? env.levels : NaN}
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
                    <div className="ui-card-soft space-y-0.5 px-2 py-1.5 text-[12px] leading-relaxed text-sub">
                      <div>塔高 {env.heightMm} · 底半宽 {env.baseHalfMm} · 顶半宽 {env.topHalfMm}</div>
                      <div>横担 离地 {env.armZmm} / 半长 {env.armHalfMm} / 高 {env.armHeightMm}</div>
                      <div className="text-faint">{model.nodes.length} 节点 · {model.bars.length} 杆件</div>
                    </div>
                  ) : (
                    <div className="ui-tone-warn rounded-lg border px-2 py-1.5 text-[12.5px] leading-relaxed">
                      包络未齐：上传计算书后自动获得；也可直接按当前参数求解。
                    </div>
                  )}
                  {env.warnings.map((w) => (
                    <div key={w} className="text-[12px] leading-relaxed text-amber-700">· {w}</div>
                  ))}
                </Section>
                <Section title="截面">
                  <select value={vars.section_id} onChange={(e) => { setVars((p) => ({ ...p, section_id: e.target.value })); setImproveNote(null); markParamsStale(); }} className="field">
                    {sectionOptions.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                  </select>
                </Section>
              </>
            )}

            {wStep === 4 && (
              <>
                <Section title="材料" defaultOpen>
                  <div className="grid grid-cols-1 gap-x-2 gap-y-1">
                    <NumField label="E" unit={U.modulus} value={material.E_GPa} min={0.1} max={500} step={0.1} onChange={(v) => { setMaterial((p) => ({ ...p, E_GPa: v })); markParamsStale(); }} />
                    <NumField label="密度" unit={U.density} value={material.density_g_cm3} min={0.01} max={20} step={0.01} onChange={(v) => { setMaterial((p) => ({ ...p, density_g_cm3: v })); markParamsStale(); }} />
                    <NumField label="抗拉" unit={U.stress} value={material.tensile_MPa} min={1} max={2000} step={1} onChange={(v) => { setMaterial((p) => ({ ...p, tensile_MPa: v })); markParamsStale(); }} />
                    <NumField label="抗压" unit={U.stress} value={material.compressive_MPa} min={1} max={2000} step={1} onChange={(v) => { setMaterial((p) => ({ ...p, compressive_MPa: v })); markParamsStale(); }} />
                  </div>
                </Section>
                <Section title="荷载 · 二级不对称" defaultOpen>
                  <div className="grid grid-cols-1 gap-2">
                    <NumField label="左挂点" unit={U.mass} value={kgLeft} min={0} max={10} step={0.5} onChange={(v) => { setKgLeft(v); markParamsStale(); }} />
                    <NumField label="右挂点" unit={U.mass} value={kgRight} min={0} max={10} step={0.5} onChange={(v) => { setKgRight(v); markParamsStale(); }} />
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
                    const feetIds = model.nodes.filter((n) => n.fixed).map((n) => n.id);
                    const hangIds = model.nodes.filter((n) => n.hang).map((n) => n.id);
                    const rowCls = 'flex h-8 w-full items-center justify-between rounded-md px-1.5 text-left text-[13px] transition-colors duration-150 hover:bg-canvas';
                    return (
                      <>
                        <button
                          onClick={() => applyHighlight(model.nodes.map((n) => n.id), [], '全部节点')}
                          title="点击在画布高亮全部节点"
                          className={rowCls}
                        >
                          <span className="truncate text-sub">节点</span>
                          <span className="font-mono text-ink">{model.nodes.length}</span>
                        </button>
                        {Object.entries(groups).map(([k, v]) => (
                          <button
                            key={k}
                            onClick={() => applyHighlight(model.bars.filter((b) => String(b.group || 'other') === k).map((b) => b.id), [], `杆件组 ${k}`)}
                            title="点击在画布高亮该组杆件"
                            className={rowCls}
                          >
                            <span className="truncate text-sub">杆件 · {k}</span>
                            <span className="font-mono text-ink">{v}</span>
                          </button>
                        ))}
                        <button
                          onClick={() => applyHighlight([], feetIds, '柱脚节点')}
                          title="点击在画布高亮柱脚节点"
                          className={rowCls}
                        >
                          <span className="truncate text-sub">柱脚</span>
                          <span className="font-mono text-ink">{feetIds.length}</span>
                        </button>
                        <button
                          onClick={() => applyHighlight([], hangIds, '挂点节点')}
                          title="点击在画布高亮挂点节点"
                          className={rowCls}
                        >
                          <span className="truncate text-sub">挂点</span>
                          <span className="font-mono text-ink">{hangIds.length}</span>
                        </button>
                      </>
                    );
                  })()}
                </Section>
                <details className="ui-details mx-2.5 my-2 rounded-xl border border-hairline bg-white px-3 py-2.5">
                  <summary className="text-[13px] font-semibold text-ink">参数总览</summary>
                  <div className="ui-details-body mt-2 space-y-0.5">
                    {([
                      ['塔高', fmtLen(env.heightMm), U.length],
                      ['底宽 / 顶宽', `${fmtLen(env.baseHalfMm ? env.baseHalfMm * 2 : NaN)} / ${fmtLen(env.topHalfMm ? env.topHalfMm * 2 : NaN)}`, U.length],
                      ['横担离地 / 半长', `${fmtLen(env.armZmm)} / ${fmtLen(env.armHalfMm)}`, U.length],
                      ['收分比', env.heightMm ? fmtRatio((env.baseHalfMm - env.topHalfMm) / env.heightMm) : '—', ''],
                      ['层数', `${env.levels || '—'}`, '层'],
                      ['截面', vars.section_id || '—', ''],
                      ['材料', `E${fmtMat(material.E_GPa)}`, U.modulus],
                      ['配重 左 / 右', `${fmtMass(kgLeft)} / ${fmtMass(kgRight)}`, U.mass],
                    ] as [string, string, string][]).map(([k, v, u]) => (
                      <div key={k} className="flex h-6 items-center justify-between gap-2">
                        <span className="text-[12.5px] text-sub">{k}</span>
                        <span className="font-mono text-[12.5px] text-ink">{v}<span className="ml-1 text-[11px] text-faint">{u}</span></span>
                      </div>
                    ))}
                  </div>
                </details>
                <Section title="构造">
                  <NumField label="柱脚螺钉" unit="颗" value={vars.screw_count} min={0} max={8} step={1} onChange={(v) => { setVars((p) => ({ ...p, screw_count: v })); markParamsStale(); }} />
                </Section>
                <Section title="求解" defaultOpen>
                  {paramsStale && (
                    <div className="ui-tone-warn rounded-lg border px-2 py-1.5 text-[12.5px] leading-relaxed">
                      参数已改 · <b>需要重建</b>：当前画布与结果仍是旧参数，点下面按钮按新参数重建模型并实算。
                    </div>
                  )}
                  <div className="flex items-center gap-2">
                    <button
                      onClick={resolveNow}
                      disabled={loading || (!paramsReady && model.nodes.length === 0)}
                      title={paramsStale ? '按新参数重建模型并实算' : (paramsReady || model.nodes.length > 0 ? '按当前参数实算' : '请先补齐几何 / 材料 / 荷载')}
                      className="ui-btn-primary-sm"
                    >
                      {loading ? '求解中…' : paramsStale ? '重建并求解' : model.nodes.length > 0 ? '重新求解' : '按参数生成'}
                    </button>
                    <span className="font-mono text-[11.5px] text-faint">
                      {solve?.via || sim?.via ? `通道 ${solve?.via || sim?.via}` : paramsStale ? '参数已改 · 需重建' : dirty ? '已改 · 待实算' : '结果最新'}
                    </span>
                  </div>
                  {(paramsStale || dirty) && (
                    <button onClick={regenerateFromParams} className="ui-btn-secondary w-full">
                      {paramsStale ? '按参数重新生成（重建模型）' : '放弃手改 · 按参数重新生成'}
                    </button>
                  )}
                  {err && <div className="rounded-lg border border-warn/25 bg-red-50 p-2.5 text-[13px] leading-relaxed text-warn">{err}</div>}
                </Section>
              </>
            )}
            </div>
          </div>

          {/* 常驻属性检视：不随向导步骤消失，选谁看谁（工程软件的属性页） */}
          <div className="shrink-0 border-t border-hairline bg-white/70">
            <div className="flex h-6 items-center gap-1.5 px-2.5 text-[10.5px] uppercase tracking-[0.09em] text-faint">
              属性
              <span className="text-sub">
                {selection.kind === 'node' ? `节点 ${selection.id}` : selection.kind === 'bar' ? `杆件 ${selection.id}` : '未选中'}
              </span>
            </div>
            <div className="px-2.5 pb-2 font-mono text-[12px] leading-[1.7] text-sub">
              {selNode && (
                <>
                  <div className="flex justify-between"><span className="text-faint">坐标</span><span className="text-ink">{fmtLen(selNode.x)} {fmtLen(selNode.y)} {fmtLen(selNode.z)}</span></div>
                  <div className="flex justify-between"><span className="text-faint">约束</span><span className="text-ink">{selNode.fixed ? '柱脚固接' : selNode.hang ? '挂点荷载' : '自由'}</span></div>
                  <div className="flex justify-between"><span className="text-faint">连接</span><span className="text-ink">{barsOfNode(model, selNode.id).length} 根</span></div>
                </>
              )}
              {selBar && (
                <>
                  <div className="flex justify-between"><span className="text-faint">截面</span><span className="text-ink">{selBar.section}</span></div>
                  <div className="flex justify-between"><span className="text-faint">长度</span><span className="text-ink">{fmtLen(barLength(model, selBar))} mm</span></div>
                  <div className="flex justify-between"><span className="text-faint">轴力</span><span className="text-ink">{selBarSim ? `${fmtForce(selBarSim.N_N ?? 0)} N` : '未实算'}</span></div>
                  <div className="flex justify-between"><span className="text-faint">应力</span><span className="text-ink">{selBarSim ? `${fmtStress(selBarSim.stress_MPa ?? 0)} MPa` : '—'}</span></div>
                </>
              )}
              {selection.kind === 'none' && (
                <>
                  <div className="flex justify-between"><span className="text-faint">结构</span><span className="text-ink">{model.nodes.length} 节点 · {model.bars.length} 杆</span></div>
                  <div className="flex justify-between"><span className="text-faint">塔高</span><span className="text-ink">{fmtLen(env.heightMm)} mm</span></div>
                  <div className="flex justify-between"><span className="text-faint">底 / 顶宽</span><span className="text-ink">{fmtLen(env.baseHalfMm ? env.baseHalfMm * 2 : NaN)} / {fmtLen(env.topHalfMm ? env.topHalfMm * 2 : NaN)} mm</span></div>
                </>
              )}
            </div>
          </div>

          {/* 底部：上一步 / 下一步（下一步为次级，完成为主按钮） */}
          <div className="flex shrink-0 items-center gap-2 border-t border-hairline bg-white px-3 py-2">
            <button
              onClick={() => setWStep((s) => Math.max(1, s - 1))}
              disabled={wStep === 1}
              className="ui-btn-secondary"
            >
              ‹ 上一步
            </button>
            {wStep < 5 ? (
              <button
                onClick={() => setWStep((s) => Math.min(5, s + 1))}
                className="ui-btn-secondary ml-auto"
              >
                下一步 ›
              </button>
            ) : (
              <button
                onClick={() => leftDock.setCollapsed(true)}
                className="ui-btn-secondary ml-auto"
              >
                完成 · 收起
              </button>
            )}
          </div>
          </>
          )}
        </Dock>

        {/* ===== 中栏：命令条 + 画布 ===== */}
        <section className="relative order-first flex h-[62vh] min-h-[420px] min-w-0 shrink-0 flex-col md:order-none md:h-auto md:min-h-0 md:flex-1 md:shrink">
          {/* 画布本体（浅色现代底） */}
          <div className={full ? 'fixed inset-0 z-50 bg-[#f6f7f9]' : 'relative order-2 min-h-0 flex-1 bg-[#f6f7f9]'}>
            {model.nodes.length > 0 ? (
              dim === '2d' ? (
                <Canvas2D
                  model={model}
                  selection={selection}
                  view={view}
                  colorMode={resultField === 'group' ? 'group' : activeMeta?.kind === 'node' ? 'disp' : 'stress'}
                  barValue={fieldData.barNorm}
                  nodeValue={fieldData.nodeNorm}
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
                  field={resultField}
                  barValues={fieldData.barValues}
                  nodeValues={fieldData.nodeValues}
                  nodeDisp={nodeDisp}
                  range={fieldData.range}
                  curve={fieldData.curve}
                  deformScale={effectiveDeform}
                  fieldLabel={fieldLabel}
                  fieldUnit={fieldUnit}
                  highlightBars={highlight.bars}
                  highlightNodes={highlight.nodes}
                  onSelect={setSelection}
                  onMoveNode={moveNode}
                  onConnect={connectNodes}
                />
              )
            ) : (
              <div className="grid h-full place-items-center overflow-y-auto px-5 py-6">
                <div className="w-full max-w-[760px] text-center">
                  {entryPath === 'none' ? (
                    <>
                      <div className="text-[24px] font-semibold tracking-tight text-ink">从这里开始</div>
                      <div className="mt-2 text-[14px] leading-relaxed text-sub">先选一条路径；选之前不预填任何数据、不生成任何结构</div>
                      <div className="ui-entry-grid mt-6 text-left">
                        <button
                          onClick={chooseUpload}
                          className="group flex h-full flex-col rounded-2xl border border-hairline bg-white p-5 text-left shadow-card transition duration-150 hover:-translate-y-0.5 hover:border-action/40 hover:shadow-lift"
                        >
                          <span className="flex h-8 items-center gap-2.5">
                            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-canvas text-sub transition-colors duration-150 group-hover:bg-actionSoft group-hover:text-action">
                              <Ico name="upload" size={16} />
                            </span>
                            <span className="whitespace-nowrap text-[16px] font-semibold leading-none text-ink">上传计算书</span>
                          </span>
                          <span className="mt-2.5 block text-[12.5px] leading-relaxed text-sub">赛题原件 / 计算书（PDF / Word / 图片）→ 解析 → 字段与反还原确认 → 进工作台</span>
                        </button>
                        <button
                          onClick={chooseConstraint}
                          className="group flex h-full flex-col rounded-2xl border border-hairline bg-white p-5 text-left shadow-card transition duration-150 hover:-translate-y-0.5 hover:border-action/40 hover:shadow-lift"
                        >
                          <span className="flex h-8 items-center gap-2.5">
                            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-canvas text-sub transition-colors duration-150 group-hover:bg-actionSoft group-hover:text-action">
                              <Ico name="doc" size={16} />
                            </span>
                            <span className="whitespace-nowrap text-[16px] font-semibold leading-none text-ink">上传约束文档</span>
                          </span>
                          <span className="mt-2.5 block text-[12.5px] leading-relaxed text-sub">抽出约束 → 落到参数与判据（PDF / Word / 文本）</span>
                        </button>
                        <button
                          onClick={() => void chooseBuiltin()}
                          disabled={cardBusy !== 'idle'}
                          className="group flex h-full flex-col rounded-2xl border border-hairline bg-white p-5 text-left shadow-card transition duration-150 hover:-translate-y-0.5 hover:border-action/40 hover:shadow-lift disabled:opacity-60"
                        >
                          <span className="flex h-8 items-center gap-2.5">
                            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-canvas text-sub transition-colors duration-150 group-hover:bg-actionSoft group-hover:text-action">
                              <Ico name="bolt" size={16} />
                            </span>
                            <span className="whitespace-nowrap text-[16px] font-semibold leading-none text-ink">{cardBusy === 'oneclick' ? '正在载入案例…' : '用内置案例'}</span>
                          </span>
                          <span className="mt-2.5 block text-[12.5px] leading-relaxed text-sub">
                            {selectedCase ? `${selectedCase.name}${meta && meta.cases.length > 1 ? `（共 ${meta.cases.length} 个案例）` : ''}` : '从内置案例载入并直接实算'}
                          </span>
                        </button>
                        <button
                          onClick={chooseDesign}
                          className="group flex h-full flex-col rounded-2xl border border-hairline bg-white p-5 text-left shadow-card transition duration-150 hover:-translate-y-0.5 hover:border-action/40 hover:shadow-lift"
                        >
                          <span className="flex h-8 items-center gap-2.5">
                            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-canvas text-sub transition-colors duration-150 group-hover:bg-actionSoft group-hover:text-action">
                              <Ico name="sliders" size={16} />
                            </span>
                            <span className="whitespace-nowrap text-[16px] font-semibold leading-none text-ink">从零设计</span>
                          </span>
                          <span className="mt-2.5 block text-[12.5px] leading-relaxed text-sub">自己填写几何 / 材料 / 荷载，空白起步不预填</span>
                        </button>
                      </div>
                      {meta && meta.cases.length > 1 && (
                        <div className="mt-3 flex items-center justify-end gap-2 text-left">
                          <span className="shrink-0 text-[12px] text-faint">内置案例</span>
                          <select
                            value={selectedCaseId || meta.default_case_id || ''}
                            onChange={(e) => setSelectedCaseId(e.target.value)}
                            className="field max-w-[260px] text-[13px]"
                            title="选择内置案例"
                          >
                            {meta.cases.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                          </select>
                        </div>
                      )}
                    </>
                  ) : (
                    <>
                      <div className="text-[19px] font-semibold tracking-tight text-ink">
                        {loading ? '正在生成结构' : err ? '求解失败' : entryPath === 'upload' ? '等待上传计算书' : entryPath === 'constraint' ? '等待上传约束文档' : entryPath === 'builtin' ? '内置案例' : '从零设计'}
                      </div>
                      <div className="mx-auto mt-2 max-w-[480px] text-[14px] leading-relaxed text-sub">
                        {loading ? '求解中…' : err ? String(err)
                          : entryPath === 'upload' ? '在左侧「基础配置」上传 PDF / DOCX / 图片；解读后逐项确认再生成'
                          : entryPath === 'constraint' ? '在左侧「基础配置」上传约束文档；抽出约束后点「落到参数与判据」'
                          : entryPath === 'builtin' ? '已从内置案例载入参数并实算'
                          : paramsReady ? '参数已填全，点左侧「按参数生成」把结构立起来'
                          : '在左侧「基础配置」逐步填写几何 / 材料 / 荷载（未填完不会求解）'}
                      </div>
                      {entryPath === 'design' && (
                        <button
                          onClick={resolveNow}
                          disabled={loading || !paramsReady}
                          title={paramsReady ? '按参数生成并实算' : '请先在左侧填全参数'}
                          className="ui-btn-primary mt-5"
                        >
                          {loading ? '生成中…' : '按参数生成'}
                        </button>
                      )}
                      <div className="mt-4">
                        <button onClick={resetPath} className="text-[13px] text-sub underline-offset-2 transition-colors duration-150 hover:text-ink hover:underline">
                          ← 重新选择路径
                        </button>
                      </div>
                    </>
                  )}
                  {cardNote && <div className="mt-3 text-[13px] leading-relaxed text-sub">{cardNote}</div>}
                </div>
              </div>
            )}

            {/* 画布镀层：右上导航立方体 / 左上视角读数 / 底部统计与图例 */}
            <ViewCube current={preset} onPick={(p) => applyPreset(p)} />

            <div className="pointer-events-none absolute left-3 top-3 z-10 flex items-center gap-2 font-mono text-[12px] text-sub">
              <span className="rounded-md border border-hairline bg-white/[0.88] px-2 py-1 text-ink backdrop-blur">{dim === '2d' ? '2D' : '3D'} · {preset}</span>
              <span className="hidden rounded-md border border-hairline bg-white/75 px-2 py-1 backdrop-blur sm:inline">
                {dim === '2d' ? `${Math.round(view.yaw)}° / ${Math.round(view.pitch)}° · ${view.zoom.toFixed(2)}×` : '左键旋转 · 滚轮缩放 · 悬停读数 · 拖节点改位置'}
              </span>
            </div>

            <div className="pointer-events-none absolute bottom-3 left-3 z-10 hidden items-center gap-2 rounded-lg border border-hairline bg-white/[0.88] px-3 py-1.5 font-mono text-[12px] text-sub backdrop-blur sm:flex">
              <span>{model.nodes.length} 节点</span>
              <span className="text-line">|</span>
              <span>{model.bars.length} 杆</span>
              {sim?.max_disp_mm != null && <><span className="text-line">|</span><span>δ {fmtDisp(sim.max_disp_mm)} mm</span></>}
              {sim?.max_stress_MPa != null && <><span className="text-line">|</span><span>σ {fmtStress(sim.max_stress_MPa)} MPa</span></>}
            </div>

            {full && (
              <button
                onClick={() => setFull(false)}
                className="ui-btn-secondary absolute right-[76px] top-3 z-20 h-8 px-3 text-[13px] backdrop-blur"
              >
                退出全屏 Esc
              </button>
            )}

            {resultField !== 'group' && fieldData.range && (() => {
              const r = fieldData.range!;
              const fmtTick = (v: number) => (Math.abs(v) >= 100 ? fmtLen(v) : fmtFixed(v, 3));
              const midVal = tToValue(0.5, r, fieldData.curve);
              return (
                <div key={resultField} data-legend className="ui-anim-panel pointer-events-none absolute bottom-2 left-2 right-2 z-10 rounded-lg border border-hairline bg-white/[0.94] px-2.5 py-2 shadow-card backdrop-blur md:bottom-3 md:left-auto md:right-3 md:w-[230px] md:rounded-xl md:p-3">
                  {/* 手机：贴底单行横条，不压塔 */}
                  <div className="flex items-center gap-2 md:hidden">
                    <span className="shrink-0 text-[12px] font-semibold text-ink">{fieldLabel}</span>
                    <span className="h-2 min-w-0 flex-1 rounded-full" style={{ background: COLOR_GRADIENT_CSS }} />
                    <span className="shrink-0 font-mono text-[11px] text-sub">{fmtTick(r.min)}–{fmtTick(r.max)} {fieldUnit}</span>
                  </div>
                  {/* 桌面：完整图例卡 */}
                  <div className="hidden md:block">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-[14px] font-semibold text-ink">{fieldLabel}</span>
                      <span className="font-mono text-[11.5px] text-faint">{fieldUnit}</span>
                    </div>
                    <div className="mt-2 h-2.5 w-full rounded-full" style={{ background: COLOR_GRADIENT_CSS }} />
                    <div className="mt-1 flex justify-between font-mono text-[11.5px] text-sub">
                      <span>{fmtTick(r.min)}</span>
                      <span>{fmtTick(midVal)}</span>
                      <span>{fmtTick(r.max)}</span>
                    </div>
                    <div className="mt-1.5 space-y-0.5 text-[11.5px] leading-relaxed text-sub">
                      {fieldData.curve === 'sqrt' && <div>色标 √ 拉伸（刻度为真实值）</div>}
                      {effectiveDeform > 0 && (
                        <div>变形显示放大 ×{effectiveDeform >= 10 ? effectiveDeform.toFixed(0) : effectiveDeform.toFixed(1)}（不改模型坐标）</div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>

          {/* 命令条：分页（建模 / 视图 / 结果），右侧钉住「实算」，不参与滚动 */}
          <Ribbon
            tabs={[
              {
                key: 'model',
                label: '建模',
                groups: [
                  {
                    label: '编辑',
                    children: (
                      <>
                        <Cmd icon="undo" onClick={undo} disabled={!undoRef.current.length} title="撤销">撤销</Cmd>
                        <Cmd icon="redo" onClick={redo} disabled={!redoRef.current.length} title="重做">重做</Cmd>
                        <Cmd danger icon="trash" onClick={clearModel} title="清空结构">清空</Cmd>
                      </>
                    ),
                  },
                  {
                    label: '来源',
                    children: (
                      <>
                        <Cmd icon="import" onClick={chooseUpload} title="上传计算书">上传</Cmd>
                        <Cmd icon="doc" onClick={chooseConstraint} title="上传约束文档（抽出约束 → 落到参数与判据）">约束</Cmd>
                        <Cmd icon="bolt" onClick={() => { leftDock.setCollapsed(false); if (entryPath === 'none' || !paramsReady) void chooseBuiltin(); else void oneclickCards(); }} disabled={cardBusy !== 'idle'} title={`按内置案例一键生成${selectedCase ? '（' + selectedCase.name + '）' : ''}`}>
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
                        <Cmd icon="target" onClick={() => { applyPreset('iso'); setView({ ...VIEW_PRESETS.iso, zoom: 1, panX: 0, panY: 0 }); }} title="重置视角">重置视角</Cmd>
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
                    label: '云图分量',
                    children: (
                      <>
                        <Cmd icon="layers" active={resultField === 'group'} onClick={() => setResultField('group')}>分组</Cmd>
                        {([['disp_mag', '位移合'], ['disp_ux', 'UX'], ['disp_uy', 'UY'], ['disp_uz', 'UZ'], ['axial', '轴力'], ['stress', '应力']] as const).map(([k, label]) => (
                          <Cmd key={k} icon="eye" active={resultField === k} onClick={() => setResultField(k)}>{label}</Cmd>
                        ))}
                      </>
                    ),
                  },
                  {
                    label: '变形放大',
                    children: (
                      <>
                        {DEFORM_OPTIONS.map((o) => (
                          <Cmd key={o.v} active={deformScale === o.v} onClick={() => setDeformScale(o.v)}>{o.label}</Cmd>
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
                title={paramsStale ? '参数已改：按新参数重建并实算' : `按当前几何与参数实算（${critLabel}）`}
                className="ui-btn-primary-sm"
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
          badge={solve || sim ? <span className="rounded-md bg-actionSoft px-1.5 py-0.5 text-[11.5px] font-medium text-action">已实算</span> : undefined}
        >
          {!(sim || solve) ? (
            <div className="flex flex-1 flex-col items-center justify-center px-6 py-8 text-center">
              <p className="max-w-[260px] text-[14px] leading-relaxed text-sub">
                尚无结果 · 完成几何、材料与荷载并点「实算」后，这里显示{critLabel}结论与计算书导出。
              </p>
            </div>
          ) : (
          <>
          <div className="flex h-10 shrink-0 items-stretch border-b border-hairline bg-white px-1">
            {([['criteria', '结论'], ['section', '截面'], ['batch', '批量'], ['export', '交付']] as const).map(([k, label]) => (
              <button
                key={k}
                onClick={() => setConcTab(k)}
                className={`relative flex-1 text-[14px] transition-colors duration-150 ${concTab === k ? 'font-semibold text-ink' : 'text-sub hover:text-ink'}`}
              >
                {label}
                {concTab === k && <span className="absolute inset-x-2 bottom-0 h-[2px] rounded-t bg-action ui-anim-fade" />}
              </button>
            ))}
          </div>

          <div key={concTab} className="thin-scroll ui-anim-panel flex-1 overflow-x-hidden overflow-y-auto p-3">
          {concTab === 'criteria' && (
            <>
              {selection.kind !== 'none' && (
              <div className="ui-card p-3">
                <div className="text-[10.5px] font-semibold uppercase tracking-[0.09em] text-faint">选中对象</div>
                {selNode && (
                  <div className="mt-2 space-y-1.5">
                    <Row k="节点" v={selNode.id} mono />
                    <Row k="坐标" v={`${fmtLen(selNode.x)}, ${fmtLen(selNode.y)}, ${fmtLen(selNode.z)} mm`} mono />
                    <Row k="约束" v={selNode.fixed ? '柱脚固定' : '自由'} />
                    <Row k="挂点" v={selNode.hang ? '是' : '否'} />
                    {selNodeSim && <Row k="位移" v={`${fmtDisp(selNodeSim.mag ?? 0)} mm`} mono />}
                    <Row k="连接杆" v={`${barsOfNode(model, selNode.id).length} 根`} />
                    <button onClick={() => doOp({ op: 'toggle_foot', id: selNode.id })} className="mt-1 w-full rounded-lg border border-line py-1.5 text-[16px] text-sub transition hover:border-ink/30 hover:text-ink">
                      {selNode.fixed ? '取消柱脚约束' : '设为柱脚约束'}
                    </button>
                  </div>
                )}
                {selBar && (
                  <div className="mt-2 space-y-1.5">
                    <Row k="杆件" v={selBar.id} mono />
                    <Row k="分组" v={selBar.group} />
                    <Row k="截面" v={selBar.section} mono />
                    <Row k="长度" v={`${fmtLen(barLength(model, selBar))} mm`} mono />
                    {selBarSim && (
                      <>
                        <Row k="轴力 N" v={`${fmtForce(selBarSim.N_N ?? 0)} N（${(selBarSim.N_N ?? 0) >= 0 ? '压' : '拉'}）`} mono />
                        <Row k="应力 σ" v={`${fmtStress(selBarSim.stress_MPa ?? 0)} MPa`} mono />
                      </>
                    )}
                    <select
                      value={selBar.section}
                      onChange={(e) => doOp({ op: 'set_section', ids: [selBar.id], section: e.target.value })}
                      className="field mt-1"
                    >
                      {(sectionIds.length ? sectionIds : SECTION_LIST_FALLBACK).map((s) => <option key={s} value={s}>{s}</option>)}
                    </select>
                  </div>
                )}
              </div>
              )}

              <div className="ui-card mt-3 p-3 first:mt-0">
                <div className="text-[10.5px] font-semibold uppercase tracking-[0.09em] text-faint">{critLabel} · 实算结论</div>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <Metric label="最大位移" value={fmtDisp(sim?.max_disp_mm)} unit={U.length} />
                  <Metric label="最大应力" value={fmtStress(sim?.max_stress_MPa)} unit={U.stress} />
                </div>
                {Object.keys(criteriaCfg).length > 0 && (
                  <div className="mt-2 rounded-lg border border-action/25 bg-actionSoft px-2.5 py-1.5 text-[13px] leading-relaxed text-action">
                    {criteriaCfgSource === 'case' ? (
                      <>
                        <span className="font-semibold">判据口径来自内置案例：</span>
                        γ_R={fmtLen((criteriaCfg as Record<string, unknown>).gamma_R)} · μ={fmtLen((criteriaCfg as Record<string, unknown>).euler_mu)}
                        {' '}· 稳定曲线={String(((criteriaCfg.stability as Record<string, unknown> | undefined)?.system) || 'bamboo_custom')}
                        （建模假定，详见下方 C-3 口径与分级合格性）
                      </>
                    ) : (
                      <>
                        <span className="font-semibold">判据阈值来自约束文档：</span>
                        {Object.entries(criteriaCfg).map(([k, v]) => `${k}=${typeof v === 'object' && v ? JSON.stringify(v) : String(v)}`).join(' · ')}
                      </>
                    )}
                  </div>
                )}
                {highlightLabel && (
                  <div className="mt-2 flex items-center gap-2 rounded-lg border border-violet-200 bg-violet-50 px-2.5 py-1.5 text-[13px] text-violet-800">
                    <span className="h-2 w-2 shrink-0 rounded-full bg-violet-600" />
                    <span className="min-w-0 flex-1 truncate">画布高亮：{highlightLabel}</span>
                    <button onClick={clearHighlight} className="shrink-0 underline-offset-2 hover:underline">清除</button>
                  </div>
                )}
                {criteria.length > 0 && (
                  <>
                    <div className="mt-2 grid grid-cols-3 gap-2">
                      <div className="ui-tone-pass rounded-lg border px-2 py-1.5 text-center">
                        <div className="text-[11.5px] font-medium">通过</div>
                        <div className="font-mono text-[20px] font-semibold leading-tight">{nPass}</div>
                      </div>
                      <div className="ui-tone-fail rounded-lg border px-2 py-1.5 text-center">
                        <div className="text-[11.5px] font-medium">未过</div>
                        <div className="font-mono text-[20px] font-semibold leading-tight">{nFail}</div>
                      </div>
                      <div className="ui-tone-undecided rounded-lg border px-2 py-1.5 text-center">
                        <div className="text-[11.5px] font-medium">不可判定</div>
                        <div className="font-mono text-[20px] font-semibold leading-tight">{undecidedCriteria.length}</div>
                      </div>
                    </div>
                    <div className="mt-1.5 text-[12.5px] leading-relaxed text-sub">
                      {nFail > 0
                        ? `已判定 ${decidedCriteria.length} 项：${nPass} 通过 / ${nFail} 未过（${decidedCriteria.filter((c) => c.pass === false).map((c) => c.id).join('、')}）`
                        : decidedCriteria.length ? `已判定 ${decidedCriteria.length} 项全部通过` : '暂无可判定项'}
                    </div>
                    {decidedCriteria.length > 0 && (
                      <div className="mt-2 overflow-hidden rounded-lg border border-hairline">
                        {decidedCriteria.map((c) => {
                          const fail = c.pass === false;
                          const canLocate = ['C-1', 'C-2', 'C-3', 'C-5'].includes(c.id);
                          const active = !!highlightLabel && highlightLabel.startsWith(c.id);
                          const RowTag = canLocate ? 'button' : 'div';
                          return (
                            <RowTag
                              key={c.id}
                              type={canLocate ? 'button' : undefined}
                              onClick={canLocate ? () => locateCriterion(c) : undefined}
                              title={canLocate ? '点击在画布高亮对应构件' : '该判据无单一对应构件，不可定位'}
                              className={`flex w-full items-center gap-2 border-b border-hairline px-2.5 py-2 text-left last:border-0 ${
                                canLocate ? 'cursor-pointer transition-colors duration-150 hover:bg-canvas' : 'cursor-default'
                              } ${active ? 'bg-violet-50' : ''}`}
                            >
                              <span className="w-8 shrink-0 font-mono text-[12px] text-faint">{c.id}</span>
                              <span className="min-w-0 flex-1 truncate text-[14px] font-medium text-ink">{c.name || c.mechanism || ''}</span>
                              {canLocate && <span className="shrink-0 text-[11.5px] text-action">{active ? '已定位' : '定位'}</span>}
                              <span className="shrink-0 font-mono text-[12.5px] text-sub">{fmtRatio(c.ratio)}</span>
                              <span className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[11.5px] font-semibold ${fail ? 'ui-tone-fail' : 'ui-tone-pass'}`}>
                                {fail ? '未过' : '通过'}
                              </span>
                            </RowTag>
                          );
                        })}
                      </div>
                    )}
                    {undecidedCriteria.length > 0 && (
                      <div className="ui-tone-undecided mt-2 rounded-lg border px-3 py-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[13px] font-semibold">不可判定 {undecidedCriteria.length} 项 · 不构成结论</span>
                          <span className="shrink-0 text-[11px] text-faint">需试验/材料数据</span>
                        </div>
                        <div className="mt-1 text-[12px] leading-relaxed">
                          {undecidedCriteria.map((c) => `${c.id} ${c.name || c.mechanism || ''}${c.missing_inputs && c.missing_inputs.length ? `（缺 ${c.missing_inputs.join('、')}）` : ''}`).join(' · ')}
                        </div>
                        <div className="mt-1 text-[11.5px] leading-relaxed text-faint">这类判据需要试验或材料数据，本次实算无法给出结论。</div>
                      </div>
                    )}
                  </>
                )}
                {c3 && (
                  <div className="ui-card-soft mt-2 p-2.5 text-[12.5px] leading-relaxed">
                    <div className="mb-0.5 text-[13px] font-semibold text-ink">{c3.id} 回放（{c3.pass === false ? '未过' : c3.pass === true ? '通过' : '不可判定'}）</div>
                    <div className="text-sub">比值 <b className="font-mono">{fmtRatio(c3.ratio)}</b>{c3.limit != null ? <> · 限值 <b className="font-mono">{fmtRatio(c3.limit)}</b></> : null}</div>
                    {solve?.meta?.failure_sequence?.length ? (
                      <div className="mt-0.5 text-faint">破坏顺序：{solve.meta.failure_sequence.join(' → ')}</div>
                    ) : null}
                  </div>
                )}
                {entryPath === 'builtin' && caseCheckErr && (
                  <div className="mt-2 rounded-lg border border-warn/25 bg-red-50 px-2.5 py-1.5 text-[12px] leading-relaxed text-warn">
                    口径说明加载失败：{caseCheckErr}
                  </div>
                )}
                {entryPath === 'builtin' && caseCheck && caseBasis && (
                  <div className="ui-card mt-2 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-[13px] font-semibold text-ink">{caseHasFail ? 'C-3 未过怎么读 · 口径与分级合格性' : 'C-3 通过 · 口径与分级合格性'}</div>
                      <span className="shrink-0 rounded-md border border-hairline px-1.5 py-0.5 text-[11px] text-faint">
                        截面 {caseCheck.section_id} · {caseCheck.model?.layers} 层 · {caseCheck.model?.bars} 杆
                      </span>
                    </div>
                    {caseHasFail ? (
                      <div className="mt-1.5 text-[12.5px] leading-relaxed text-sub">
                        <b className="text-ink">不是数据错误</b>：{caseLevels.length} 级荷载、材料表2 与包络尺寸均与赛题原文一致（核对记录见下）。
                        未过来自两部分叠加：
                        ① 基准塔 {caseCheck.model?.layers} 层、控制杆无支撑长约 {fmtLen(caseCurC3?.L_mm)} mm，长细比 λ={fmtRatio(caseCurC3?.lambda)} 远超 λc={fmtRatio(caseCurC3?.lambda_c)}，纯 Euler 应力比已达 {fmtRatio(caseCurC3?.r_euler)}；
                        ② 判据口径再乘材料分项 γ_R={fmtLen(caseVals?.gamma_R)}（参考强度 {fmtLen(caseVals?.f_k_MPa)} → 设计值 {fmtLen(caseVals?.f_cd_MPa)} MPa），稳定比放大到 {fmtRatio(caseCurC3?.ratio)}。
                      </div>
                    ) : (
                      <div className="mt-1.5 text-[12.5px] leading-relaxed text-sub">
                        <b className="text-ink">按当前口径三级通过</b>：截面 {caseCheck.section_id} 下 C-3 比值 {caseLevels.map((lv) => `${lv.label || `L${lv.level}`} ${fmtRatio(lv.c3?.ratio)}`).join(' / ')}；口径与出处保持同一套展示（见下），未改任何判据阈值。
                      </div>
                    )}
                    <div className="mt-2 overflow-hidden rounded-lg border border-hairline">
                      <table className="w-full text-left text-[12px]">
                        <thead className="bg-canvas text-faint">
                          <tr>
                            <th className="px-2 py-1 font-medium">工况</th>
                            <th className="font-medium">荷载 左/右</th>
                            <th className="font-medium">位移 mm</th>
                            <th className="font-medium">应力 MPa</th>
                            <th className="font-medium">C-3 比值</th>
                            <th className="font-medium">判定</th>
                          </tr>
                        </thead>
                        <tbody className="font-mono text-ink">
                          {caseLevels.map((lv) => (
                            <tr key={lv.level} className="border-t border-hairline">
                              <td className="px-2 py-1">{lv.label || `L${lv.level}`}</td>
                              <td className="whitespace-nowrap">{fmtLen(lv.kg_left)} / {fmtLen(lv.kg_right)} kg</td>
                              <td className="whitespace-nowrap">{fmtDisp(lv.max_disp_mm)}</td>
                              <td className="whitespace-nowrap">{fmtStress(lv.max_stress_MPa)}</td>
                              <td className="whitespace-nowrap">{fmtRatio(lv.c3?.ratio)}</td>
                              <td className={`whitespace-nowrap ${lv.verdict === 'fail' ? 'text-fail' : lv.verdict === 'pass' ? 'text-ok' : 'text-sub'}`}>{verdictLabel(lv.verdict)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <div className="mt-1.5 text-[12px] leading-relaxed text-sub">
                      按当前口径：{caseLevels.map((lv) => `${lv.label || `L${lv.level}`} ${verdictLabel(lv.verdict)}`).join('；')}。
                      {caseC2AllPass ? ' C-2 强度各级均通过（控制的是稳定，不是强度）。' : ''}
                    </div>
                    {caseImprovement && (() => {
                      const imp = caseImprovement;
                      const gov = imp.governing_level;
                      const gc = gov.c3;
                      const req = imp.required;
                      const rec = imp.recommended;
                      const pb = imp.provided_best;
                      const canApply = !!rec && rec.section_id !== vars.section_id;
                      return (
                        <div className="mt-2 rounded-lg border border-hairline bg-canvas p-2.5 text-[12px] leading-relaxed text-sub">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="text-[12.5px] font-semibold text-ink">改进建议 · 同一套口径（不改判据阈值）</div>
                            <button
                              type="button"
                              className="ui-btn-soft !h-8 !px-2.5 !text-[12px]"
                              disabled={improveBusy || !canApply}
                              onClick={() => void applyImprovement()}
                              title={rec ? `按建议把截面改为 ${rec.section_id} 并走内核复算` : '无可应用的改进截面'}
                            >
                              {improveBusy ? '正在复算…' : '按建议改进并复算'}
                            </button>
                          </div>
                          <div className="mt-1.5">
                            <b className="text-ink">控制杆：</b>杆 {gc.bar_id || '—'}（{gov.label || `L${gov.level}`} 控制，C-3 比值 <b className="font-mono">{fmtRatio(gov.ratio)}</b>）· L={fmtLen(gc.L_mm)} mm · 截面 {gc.section_id || imp.current_section} · λ={fmtRatio(gc.lambda)}（λc={fmtRatio(gc.lambda_c)}）· A={fmtPlain(gc.A_mm2, 2)} mm² · I={fmtPlain(gc.I_min_mm4, 2)} mm⁴
                          </div>
                          <div className="mt-1">
                            <b className="text-ink">要过需要：</b>按同一口径（μ={fmtPlain(req.current_mu, 3)}、γ_R={fmtLen(req.gamma_R)}）三级全过需截面 I_min ≥ <b className="font-mono">{fmtPlain(req.I_min_mm4, 2)} mm⁴</b>（当前 {fmtPlain(req.current_I_min_mm4, 2)}；仅 L2 工况需 ≥ {fmtPlain(req.I_min_mm4_L2, 2)}），或把无支撑计算长度从 {fmtLen(req.current_L_mm)} mm 降到 ≤ <b className="font-mono">{fmtLen(req.L_eff_max_mm)} mm</b>（μ ≤ {fmtPlain(req.mu_max, 3)}，需增设侧向支撑）。
                          </div>
                          {pb && (
                            <div className="mt-1">
                              <b className="text-ink">赛题发放截面：</b>最强档 {pb.section_id}（I={fmtPlain(pb.I_min_mm4, 2)} mm⁴）按同一口径三级为 {pb.levels.map((l) => `${l.label || `L${l.level}`} ${fmtRatio(l.ratio)}`).join(' / ')} → {pb.all_pass ? '可通过' : '发放截面内无解'}。
                            </div>
                          )}
                          {rec && (
                            <div className="mt-1">
                              <b className="text-ink">建议截面：</b>{rec.section_id}（I={fmtPlain(rec.I_min_mm4, 2)} mm⁴，{rec.provided ? '赛题发放截面' : '自设校核档 · 赛题未发放，仅迭代演示'}）→ 内核逐级实算 C-3：{rec.levels.map((l) => `${l.label || `L${l.level}`} ${fmtRatio(l.ratio)}`).join(' / ')}（{rec.all_pass ? '三级全过' : `仍差 ${fmtRatio(rec.shortfall)}`}）。
                            </div>
                          )}
                          {rec && !rec.provided && (
                            <div className="mt-1 text-faint">按钮只把截面参数改成 {rec.section_id} 并重新走内核（左栏截面会同步变化），γ_R / μ / 稳定曲线保持当前口径不变。若坚持用赛题发放截面，需在柱中增设侧向支撑把无支撑长度降到约 {fmtLen(req.L_eff_max_mm)} mm。</div>
                          )}
                        </div>
                      );
                    })()}
                    {improveNote && (
                      <div className={`mt-2 rounded-lg border border-hairline px-2.5 py-1.5 text-[12px] leading-relaxed ${/通过/.test(improveNote) && !/未通过/.test(improveNote) ? 'text-ok' : 'text-warn'}`}>
                        {improveNote}
                      </div>
                    )}
                    <details className="ui-details mt-2 text-[12px] text-sub">
                      <summary>口径明细（公式 / 保守系数 / 出处 / 敏感性 / 数据核对）</summary>
                      <div className="ui-details-body mt-2 space-y-1.5 leading-relaxed">
                        <div><b className="text-ink">判据：</b>{caseBasis.criterion_id} {caseBasis.criterion_name}；稳定曲线 {caseBasis.system_name}（{caseBasis.method || '—'}）</div>
                        {caseBasis.formula?.ratio && <div><b className="text-ink">比值：</b>{caseBasis.formula.ratio}</div>}
                        {caseBasis.formula?.lambda_c?.lambda_c && (
                          <div>
                            <b className="text-ink">公式：</b>{caseBasis.formula.lambda_c.lambda_c}；λ≤λc：{caseBasis.formula.lambda_c.phi_le_lc}；λ&gt;λc：{caseBasis.formula.lambda_c.phi_gt_lc}
                          </div>
                        )}
                        <div>
                          <b className="text-ink">本次取值：</b>E={fmtLen(caseVals?.E_MPa)} MPa · f_k={fmtLen(caseVals?.f_k_MPa)} MPa · f_cd=f_k/γ_R={fmtLen(caseVals?.f_cd_MPa)} MPa · γ_R={fmtLen(caseVals?.gamma_R)} · μ={fmtLen(caseVals?.mu)}（两端铰支） · λc={fmtRatio(caseVals?.lambda_c)}
                        </div>
                        {caseCurC3 && (
                          <div>
                            <b className="text-ink">控制杆（{caseCur?.label || 'L2'}）：</b>杆 {caseCurC3.bar_id} · L={fmtLen(caseCurC3.L_mm)} mm · {caseCurC3.section_id} · A={fmtPlain(caseCurC3.A_mm2, 2)} mm² · I={fmtPlain(caseCurC3.I_min_mm4, 2)} mm⁴ · λ={fmtRatio(caseCurC3.lambda)} · N={fmtForce(caseCurC3.N_N)} N · σ={fmtStress(caseCurC3.sigma_MPa)} MPa · σ_cr={fmtStress(caseCurC3.sigma_cr_MPa)} MPa · φ={fmtRatio(caseCurC3.phi)} · φ·f_cd={fmtStress((caseCurC3.phi ?? 0) * (caseCurC3.f_cd_MPa ?? 0))} MPa · R={fmtRatio(caseCurC3.ratio)}
                          </div>
                        )}
                        <div>
                          <b className="text-ink">保守度拆分：</b>纯 Euler 应力比 σ/σ_cr={fmtRatio(caseCurC3?.r_euler)} × γ_R {fmtLen(caseVals?.gamma_R)} = {fmtRatio(caseCurC3?.ratio)}。{caseBasis.conservatism}
                        </div>
                        {Array.isArray(caseBasis.conservative_factors) && caseBasis.conservative_factors.length > 0 && (
                          <div>
                            <b className="text-ink">保守系数：</b>
                            {caseBasis.conservative_factors.map((f) => `${f.label}=${fmtLen(f.value)} · ${f.source}`).join('；')}
                          </div>
                        )}
                        {Array.isArray(caseCheck.sensitivity) && caseCheck.sensitivity.length > 0 && (
                          <div className="overflow-hidden rounded-lg border border-hairline">
                            <table className="w-full text-left text-[11.5px]">
                              <thead className="bg-canvas text-faint">
                                <tr>
                                  <th className="px-2 py-1 font-medium">口径敏感性（仅解释，改口径需依据）</th>
                                  {caseLevels.map((lv) => <th key={lv.level} className="font-medium">{lv.label || `L${lv.level}`}</th>)}
                                </tr>
                              </thead>
                              <tbody className="font-mono text-ink">
                                {caseCheck.sensitivity.map((s) => (
                                  <tr key={s.key} className="border-t border-hairline">
                                    <td className="px-2 py-1 font-sans">{s.label}</td>
                                    {s.levels.map((x) => (
                                      <td key={x.level} className={x.pass === false ? 'text-fail' : x.pass === true ? 'text-ok' : 'text-sub'}>
                                        {fmtRatio(x.ratio)} {verdictLabel(x.pass === true ? 'pass' : x.pass === false ? 'fail' : 'undecided')}
                                      </td>
                                    ))}
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                        <div>
                          <b className="text-ink">出处：</b>{caseBasis.source}；{caseBasis.criterion_source}；口径来源 {caseCheck.criteria_config_source || '—'}
                        </div>
                        {caseDataCheck && (
                          <div className="space-y-0.5">
                            <div><b className="text-ink">数据核对：</b>荷载一致 {String(caseDataCheck.load_cases_match_original ?? '—')} · 材料一致 {String(caseDataCheck.material_match_original ?? '—')} · 几何一致 {String(caseDataCheck.geometry_match_original ?? '—')}</div>
                            {caseDataCheck.load_cases_quote && <div>· {String(caseDataCheck.load_cases_quote)}</div>}
                            {caseDataCheck.material_quote && <div>· {String(caseDataCheck.material_quote)}</div>}
                            {caseDataCheck.geometry_quote && <div>· {String(caseDataCheck.geometry_quote)}</div>}
                            {caseDataCheck.section_note && <div>· {String(caseDataCheck.section_note)}</div>}
                            {caseDataCheck.layers_note && <div>· {String(caseDataCheck.layers_note)}</div>}
                          </div>
                        )}
                      </div>
                    </details>
                  </div>
                )}
                <p className="mt-2 text-[11.5px] leading-relaxed text-faint">
                  证据级别：未标定。数值反映结构趋势，材料 / 截面未试验标定不构成验算结论。
                </p>
                {(solve?.via || sim?.via || prov) && (
                  <details className="ui-details mt-1.5 text-[12px] text-faint">
                    <summary>
                      结果出处 · 通道 {solve?.via || sim?.via || prov?.channel || '—'} · 内核 {(prov?.kernel_sha || '—').slice(0, 12)} · {prov?.computed_at || '时间未记录'}
                    </summary>
                    <pre className="ui-details-body mt-1.5 whitespace-pre-wrap break-all rounded-lg bg-canvas p-2 font-mono text-[11px] leading-relaxed text-sub">
{JSON.stringify({ via: solve?.via || sim?.via, ...(prov || {}) }, null, 2)}
                    </pre>
                  </details>
                )}
              </div>
            </>
          )}

          {concTab === 'section' && (
            <>
              <div className="grid grid-cols-2 gap-1.5">
                <button onClick={() => void runPickSection()} disabled={toolBusy !== 'idle'} className="ui-btn-secondary">
                  {toolBusy === 'pick' ? '实算中…' : '截面自动选择'}
                </button>
                <button onClick={() => void runSweep()} disabled={toolBusy !== 'idle'} className="ui-btn-secondary">
                  {toolBusy === 'sweep' ? '扫描中…' : '截面阈值扫描'}
                </button>
              </div>
              {pickRes && (
                <div className="ui-card mt-2 p-2.5 text-[12.5px] leading-relaxed">
                  <div className="mb-0.5 text-[13px] font-semibold text-ink">
                    截面自动选择 · {String(pickRes.mode ?? '—')} ·{' '}
                    {(pickRes.chosen as { section_id?: string } | null)?.section_id
                      ? <span className="text-ok">选定 {String((pickRes.chosen as { section_id?: string }).section_id)}</span>
                      : <span className="text-warn">无满足全部{critLabel}的截面</span>}
                  </div>
                  {Array.isArray(pickRes.notes) && (pickRes.notes as string[]).slice(0, 3).map((n, i) => (
                    <div key={i} className="text-sub">· {n}</div>
                  ))}
                </div>
              )}
              {sweepRes && Array.isArray(sweepRes.rows) && (
                <div className="ui-card mt-2 p-2">
                  <div className="mb-1 text-[13px] font-semibold text-ink">
                    截面阈值扫描{(() => {
                      const c = sweepRes.crossing as { first_fully_ok?: string | null } | undefined;
                      return c?.first_fully_ok ? ` · 首档全过 ${c.first_fully_ok}` : ' · 无全过档';
                    })()}
                  </div>
                  <table className="w-full table-fixed text-left text-[13px]">
                    <thead className="text-faint">
                      <tr><th className="py-0.5">截面</th><th>位移 mm</th><th>挠跨比</th><th>质量 g</th><th>状态</th></tr>
                    </thead>
                    <tbody className="font-mono text-[13px] text-ink">
                      {(sweepRes.rows as Array<Record<string, unknown>>).slice(0, 9).map((row, i) => (
                        <tr key={i} className="border-t border-hairline">
                          <td className="py-0.5">{String(row.x ?? '—')}</td>
                          <td>{fmtDisp(row.max_disp_mm)}</td>
                          <td>{fmtRatio(row.defl_ratio)}</td>
                          <td>{fmtMass(row.mass_g)}</td>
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
                <button onClick={() => void runBatch()} disabled={toolBusy !== 'idle'} className="ui-btn-secondary">
                  {toolBusy === 'batch' ? '求解中…' : '批量求解（三工况）'}
                </button>
                <button onClick={() => void commitVersion()} disabled={toolBusy !== 'idle'} className="ui-btn-secondary">
                  {toolBusy === 'commit' ? '提交中…' : '提交版本'}
                </button>
              </div>
              {batch.length > 0 && (
                <div className="ui-card mt-2 p-2">
                  <table className="w-full table-fixed text-left text-[13px]">
                    <thead className="text-faint">
                      <tr><th className="py-0.5">工况</th><th>位移 mm</th><th>应力 MPa</th><th>maxR</th></tr>
                    </thead>
                    <tbody className="font-mono text-[13px] text-ink">
                      {batch.map((lv, i) => (
                        <tr key={i} className="border-t border-hairline">
                          <td className="py-0.5">{String(lv.load_case ?? lv.case ?? `L${i + 1}`)}</td>
                          <td>{fmtDisp(lv.max_disp_mm)}</td>
                          <td>{fmtStress(lv.max_stress_MPa)}</td>
                          <td>{fmtRatio(lv.max_R)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {versions.length > 0 && (
                <div className="ui-card mt-2 p-2.5 text-[12.5px] text-sub">
                  <div className="mb-1 text-[13px] font-semibold text-ink">版本历史（{versions.length}）</div>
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
              <button onClick={() => void exportReport()} className="ui-btn-primary w-full">
                导出计算书（.docx）
              </button>
              <div className="mt-2 grid grid-cols-2 gap-1.5">
                <button onClick={exportJson} className="ui-btn-secondary">导出模型</button>
                <button onClick={() => void exportPackage()} disabled={toolBusy !== 'idle'} className="ui-btn-secondary">
                  {toolBusy === 'package' ? '打包中…' : '离线证据包'}
                </button>
                <button onClick={exportSvg} className="ui-btn-secondary">图件 SVG</button>
                <button onClick={exportCsv} className="ui-btn-secondary">计算书 CSV</button>
              </div>
              {toolNote && <div className="mt-2 rounded-lg bg-canvas px-2 py-1.5 text-[12px] leading-relaxed text-sub">{toolNote}</div>}
            </>
          )}
          </div>
          </>
          )}
        </Dock>

        </div>

        {/* 底部状态栏：全宽贴底、小字号弱化状态 + 「操作提示」快捷键图例 */}
        <div className="relative hidden h-7 shrink-0 items-center gap-3 border-t border-hairline bg-white px-3 text-[12px] text-sub md:flex">
          <span className="flex shrink-0 items-center gap-1.5"><span className="text-faint">坐标</span><span className="font-mono text-[12px] text-ink">{selNode ? `${fmtLen(selNode.x)} ${fmtLen(selNode.y)} ${fmtLen(selNode.z)}` : '— — —'}</span></span>
          <span className="h-3 w-px bg-hairline" />
          <span className="flex shrink-0 items-center gap-1.5"><span className="text-faint">显示</span><span className="font-mono text-[12px] text-ink">{dim === '2d' ? `2D · ${preset}` : '3D'}</span></span>
          <span className="h-3 w-px bg-hairline" />
          <span className="shrink-0 font-mono text-[12px] text-ink">
            {selection.kind === 'node' ? `[节点 ${selection.id}]` : selection.kind === 'bar' ? `[杆件 ${selection.id}]` : '[—]'}
          </span>
          <span className="h-3 w-px bg-hairline" />
          <span className="font-mono text-[12px] text-sub">{model.nodes.length}n · {model.bars.length}b</span>
          <span className="h-3 w-px bg-hairline" />
          <span className="shrink-0 text-faint">{solve?.via || sim?.via ? `实算 ${solve?.via || sim?.via}` : '本地内核'}</span>
          <span className="shrink-0 text-faint">mm · MPa</span>

          <div className="relative ml-auto flex shrink-0 items-center">
            <button
              onClick={() => setShowHelp((h) => !h)}
              className="rounded-md border border-line px-2 py-0.5 text-[11.5px] font-medium text-sub transition-colors duration-150 hover:border-ink/30 hover:text-ink"
            >
              {showHelp ? '收起操作提示' : '操作提示'}
            </button>
            {showHelp && (
              <div className="ui-anim-panel absolute bottom-9 right-0 z-30 w-[300px] rounded-xl border border-hairline bg-white p-3 shadow-[0_6px_20px_rgba(15,23,42,0.10)]">
                <div className="mb-2 text-[13px] font-semibold text-ink">画布操作</div>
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
                <div className="mt-2 border-t border-hairline pt-2 text-[11.5px] leading-relaxed text-faint">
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
        <div className="ui-anim-fade fixed inset-0 z-50 grid place-items-center bg-black/35 p-4 backdrop-blur-[1px]" onClick={() => setShowUnderstand(false)}>
          <div
            onClick={(e) => e.stopPropagation()}
            className="ui-anim-dialog thin-scroll max-h-[85vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-hairline bg-white p-5 shadow-lift"
          >
            <div className="mb-3 flex items-center justify-between">
              <div>
                <div className="text-[16px] font-semibold text-ink">三维推演 · 反还原</div>
                <div className="mt-0.5 text-[12.5px] text-sub">多模态理解 → 几何 Harness 确定性编译，服务端实产，非计时动画</div>
              </div>
              <button onClick={() => setShowUnderstand(false)} className="ui-btn-secondary h-8 px-3 text-[13px]">关闭</button>
            </div>

            {understandErr && (
              <div role="alert" className="rounded-lg border border-warn/25 bg-red-50 p-3 text-[13px] leading-relaxed text-warn">
                <div className="font-semibold">反还原失败</div>
                <div className="mt-0.5">{understandErr}</div>
              </div>
            )}

            {understandBusy && (
              <div className="flex items-center gap-2 rounded-lg bg-canvas p-3 text-[13px] text-sub">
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
                    <div className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.09em] text-faint">分阶段还原（真实后端产物）</div>
                    <div className="space-y-1.5">
                      {understand.stages.map((st, i) => (
                        <div key={i} className="ui-card-soft flex gap-2 px-2.5 py-2">
                          <span className={`mt-1 h-2 w-2 shrink-0 rounded-full ${st.status === 'done' ? 'bg-ok' : st.status === 'pending' ? 'bg-faint' : 'bg-amber-400'}`} />
                          <div className="min-w-0 flex-1">
                            <div className="text-[13.5px] font-medium text-ink">{st.title || st.caption || `阶段 ${i + 1}`}</div>
                            {st.caption && st.title && <div className="mt-0.5 text-[12.5px] leading-relaxed text-sub">{st.caption}</div>}
                            {Array.isArray(st.evidence) && st.evidence.length > 0 && <div className="mt-0.5 truncate text-[11.5px] text-faint">证据：{st.evidence[0]}</div>}
                            {st.caveat && (
                              <div className="mt-1 flex items-start gap-1.5">
                                <span className={`mt-[1px] shrink-0 rounded px-1.5 py-0.5 text-[10.5px] font-semibold ${
                                  st.caveat_source_kind === 'engineering' ? 'ui-tone-warn border'
                                    : st.caveat_source_kind === 'document_text' ? 'ui-tone-pass border'
                                    : 'ui-tone-neutral border'
                                }`}>{st.caveat_source_label || '规则推导'}</span>
                                <span className="text-[12px] leading-relaxed text-amber-700">⚠ {st.caveat}</span>
                              </div>
                            )}
                          </div>
                          <span className="shrink-0 font-mono text-[11px] text-faint">{st.source_label || st.phase}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* 反还原结构摘要 */}
                {understand.model && (
                  <div className="ui-card mb-3 p-3">
                    <div className="text-[10.5px] font-semibold uppercase tracking-[0.09em] text-faint">反还原结构</div>
                    <div className="mt-1 font-mono text-[13.5px] text-ink">
                      {understand.model.nodes?.length ?? 0} 节点 · {understand.model.bars?.length ?? 0} 杆件
                      {understand.model.origin ? <span className="ml-2 text-[12px] text-sub">来源 {understand.model.origin}</span> : null}
                    </div>
                    {Array.isArray(understand.model.assumed) && understand.model.assumed.length > 0 && (
                      <details className="ui-details mt-1.5 text-[12px] leading-relaxed text-amber-700">
                        <summary>
                          无原文依据的假定 {understand.model.assumed.length} 项（已显式标注，不是识别结果）
                        </summary>
                        <ol className="ui-details-body mt-1.5 list-decimal space-y-0.5 pl-4">
                          {understand.model.assumed.map((a, i) => (
                            <li key={i}>
                              <span className="font-mono">assumed[{i}]</span>{' '}
                              {String(a.op ?? '')} · {String(a.label ?? a.param ?? '')} = {String(a.value ?? '—')}
                              {a.reason ? ` — ${String(a.reason)}` : ''}
                            </li>
                          ))}
                        </ol>
                      </details>
                    )}
                  </div>
                )}

                {/* 缺项 / 告警 */}
                {(Array.isArray(understand.missing) && understand.missing.length > 0) ||
                  (Array.isArray(understand.warnings) && understand.warnings.length > 0) ? (
                  <div className="ui-tone-warn mb-3 rounded-lg border p-2.5 text-[12.5px] leading-relaxed">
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
                    className="ui-btn-primary flex-1"
                  >
                    载入反还原结构到画布
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} items={paletteItems} />
    </div>
  );
}

/* ---------- 小组件 ---------- */

/* 分组容器：白卡片 + 折叠 chevron（与「参数细节」的下三角区分开） */
function Section({ title, hint, children, defaultOpen = false }: { title: string; hint?: string; children: React.ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className={`mx-2.5 my-2 rounded-xl border border-hairline bg-white transition-shadow duration-150 ${open ? 'shadow-[0_1px_2px_rgba(15,23,42,0.04)]' : ''}`}>
      <button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left"
      >
        <span className={`text-faint transition-transform duration-150 ${open ? '' : '-rotate-90'}`}>
          <Ico name="chevronDown" size={13} />
        </span>
        <span className="text-[14px] font-semibold tracking-tight text-ink">{title}</span>
        {hint && <span className="ml-auto text-[11.5px] text-faint">{hint}</span>}
      </button>
      {open && <div className="ui-anim-section space-y-2.5 px-3 pb-3 pt-0.5">{children}</div>}
    </section>
  );
}

function NumField({
  label, value, min, max, step, unit, onChange,
}: { label: string; value: number; min: number; max: number; step: number; unit?: string; onChange: (v: number) => void }) {
  return (
    <label className="flex min-h-[38px] items-center justify-between gap-2">
      <span className="text-[14px] text-sub">{label}</span>
      <span className="flex items-center">
        <input
          type="number"
          value={Number.isFinite(value) ? value : ''}
          placeholder="—"
          min={min}
          max={max}
          step={step}
          onChange={(e) => onChange(e.target.value === '' ? NaN : Number(e.target.value))}
          className="h-9 w-[100px] rounded-lg border border-line bg-white px-2.5 text-right font-mono text-[15px] text-ink outline-none transition-colors duration-150 placeholder:text-faint focus:border-action"
        />
        {unit && <span className="w-10 pl-1.5 font-mono text-[11.5px] text-faint">{unit}</span>}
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
          className={`shrink-0 whitespace-nowrap rounded-[6px] px-2.5 py-1 text-[16px] font-medium transition ${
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
      <span className="shrink-0 text-[12px] text-faint">{k}</span>
      <span className={`truncate text-right text-[13px] text-ink ${mono ? 'font-mono' : ''}`}>{v}</span>
    </div>
  );
}

function Metric({ label, value, unit }: { label: string; value: string; unit: string }) {
  return (
    <div className="ui-card-soft px-2.5 py-2">
      <div className="text-[11.5px] text-faint">{label}</div>
      <div className="mt-1 font-mono text-[19px] font-semibold leading-none text-ink">
        {value}
        <span className="ml-1 text-[11px] font-normal text-faint">{unit}</span>
      </div>
    </div>
  );
}
