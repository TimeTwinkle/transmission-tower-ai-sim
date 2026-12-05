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

  /* 内核双通道：本地 8899 优先，云端兜底；状态灯显式回报，不静默 */
  const [kern, setKern] = useState(() => getKernelStatus());
  useEffect(() => {
    let live = true;
    void detectKernel().then(() => { if (live) setKern(getKernelStatus()); });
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
    <div className="flex h-screen flex-col bg-canvas">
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
          <span className="rounded-md bg-canvas px-1.5 py-0.5 text-[10.5px] font-semibold text-sub">V0.5</span>
          {dirty && (
            <span className="rounded-md bg-amber-50 px-1.5 py-0.5 text-[10.5px] font-semibold text-amber-700">
              已手改 · 未提交求解
            </span>
          )}
          <div className="ml-auto flex items-center gap-2">
            <span className={`h-1.5 w-1.5 rounded-full ${kern.probing || loading ? 'bg-amber-500' : err ? 'bg-warn' : 'bg-ok'}`} />
            <span className="text-[12px] text-sub">{loading ? '内核求解中' : err ? '内核异常' : kern.label}</span>
          </div>
        </div>

        {/* 阶段向导条：线性步骤 + 门控 + 上一步/下一步（主页式引导，不是状态导航） */}
        <div className="flex items-center gap-2 overflow-x-auto border-t border-hairline px-4 py-1.5">
          <button
            onClick={prevStep}
            disabled={activeStage === 1}
            className="shrink-0 rounded-lg border border-line px-2.5 py-1 text-[11.5px] text-sub transition hover:bg-canvas disabled:opacity-35"
          >
            ◀ 上一步
          </button>
          {STAGES.map((s, i) => {
            const g = stepGate[i];
            const io = stageIO[i];
            const active = s.id === activeStage;
            return (
              <div key={s.id} className="flex items-center">
                <button
                  onClick={() => gotoStep(s.id)}
                  title={g.unlocked ? '' : `未解锁：${g.need}`}
                  className={`group my-1 rounded-lg px-2.5 py-1 text-left transition ${
                    active ? 'bg-ink text-white' : g.done ? 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100' : g.unlocked ? 'hover:bg-canvas' : 'cursor-not-allowed opacity-40'
                  }`}
                >
                  <div className="flex items-center gap-1.5">
                    <span className={`grid h-4 w-4 place-items-center rounded-full text-[9.5px] font-bold ${active ? 'bg-white/20' : g.done ? 'bg-emerald-500 text-white' : 'bg-hairline text-sub'}`}>
                      {g.done && !active ? '✓' : s.id}
                    </span>
                    <span className={`text-[12.5px] font-medium ${active ? 'text-white' : g.done ? 'text-emerald-800' : 'text-ink'}`}>{s.name}</span>
                  </div>
                  <div className={`mt-0.5 hidden max-w-[220px] truncate text-[10.5px] lg:block ${active ? 'text-white/60' : 'text-faint'}`}>
                    {io.i} <span className="mx-0.5">→</span> {io.o}
                  </div>
                </button>
                {i < STAGES.length - 1 && <span className="px-1 text-[11px] text-line">›</span>}
              </div>
            );
          })}
          <button
            onClick={nextStepAction}
            className="ml-auto shrink-0 rounded-lg bg-action px-3.5 py-1.5 text-[12px] font-semibold text-white transition hover:bg-actionHover"
          >
            下一步 · {nextStep.label}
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
          {/* 当前阶段详情：输入 → 输出 全实时值（旧版左栏范式，不低于历史版本） */}
          <div className="mb-3 rounded-xl border border-hairline bg-white p-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold tracking-wide text-faint">
                阶段 {stepGate[activeStage - 1]?.id} · {STAGES[activeStage - 1].name}
              </span>
              <span className="rounded bg-canvas px-1.5 py-0.5 text-[10px] text-sub">输入 → 输出</span>
            </div>
            <div className="mt-2 space-y-1">
              <div className="flex gap-1.5 text-[11.5px] leading-relaxed">
                <span className="mt-0.5 shrink-0 rounded bg-canvas px-1 py-px text-[9.5px] font-semibold text-sub">入</span>
                <span className="text-sub">{stageIO[activeStage - 1].i}</span>
              </div>
              <div className="flex gap-1.5 text-[11.5px] leading-relaxed">
                <span className="mt-0.5 shrink-0 rounded bg-actionSoft px-1 py-px text-[9.5px] font-semibold text-action">出</span>
                <span className="text-ink">{stageIO[activeStage - 1].o}</span>
              </div>
            </div>
            {/* 当前步完成度：节点/杆件生成比例，或步骤 done 态 */}
            <div className="mt-2.5 h-1.5 overflow-hidden rounded bg-hairline">
              <div
                className={`h-full transition-all ${stepGate[activeStage - 1]?.done ? 'w-full bg-ok' : 'w-1/3 bg-amber-400'}`}
              />
            </div>
            <div className="mt-1 text-[10px] text-faint">
              {stepGate[activeStage - 1]?.done ? '本步已完成' : stepGate[activeStage - 1]?.need || `本步待完成：${nextStep.label}`}
            </div>
          </div>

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
          {/* 画布工具条 */}
          <div className="flex h-11 shrink-0 items-center gap-2 border-b border-hairline bg-white px-3">
            <button
              onClick={() => setDrawer(drawer === 'left' ? 'none' : 'left')}
              className="rounded-md border border-line px-2 py-1 text-[11.5px] text-sub transition hover:border-ink/30 hover:text-ink lg:hidden"
            >
              参数
            </button>
            <span className="text-[11.5px] text-faint">
              {selection.kind === 'node' ? `节点 ${selection.id}` : selection.kind === 'bar' ? `杆件 ${selection.id}` : '未选中'}
            </span>

            <Segmented
              value={dim}
              onChange={(v) => setDim(v as '2d' | '3d')}
              items={[{ v: '2d', label: '2D' }, { v: '3d', label: '3D' }]}
            />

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

            <Segmented
              value={colorMode}
              onChange={(v) => setColorMode(v as 'group' | 'stress' | 'disp')}
              items={[
                { v: 'group', label: '分组' },
                { v: 'stress', label: '应力' },
                { v: 'disp', label: '位移' },
              ]}
            />

            <span className="ml-1 font-mono text-[11px] text-faint">
              {model.nodes.length} 节点 · {model.bars.length} 杆件
              {model0?.hang_center_distance_mm != null && <> · 挂点 {model0.hang_center_distance_mm}mm</>}
            </span>

            <div className="ml-auto flex items-center gap-1">
              <button onClick={undo} disabled={!undoRef.current.length} className="rounded-md px-2 py-1 text-[11.5px] text-sub transition hover:bg-canvas disabled:opacity-35">撤销</button>
              <button onClick={redo} disabled={!redoRef.current.length} className="rounded-md px-2 py-1 text-[11.5px] text-sub transition hover:bg-canvas disabled:opacity-35">重做</button>
              <button
                onClick={() => setDrawer(drawer === 'right' ? 'none' : 'right')}
                className="rounded-md border border-line px-2 py-1 text-[11.5px] text-sub transition hover:border-ink/30 hover:text-ink xl:hidden"
              >
                检查
              </button>
              <button
                onClick={() => setFull((f) => !f)}
                className="rounded-md px-2 py-1 text-[11.5px] text-sub transition hover:bg-canvas"
              >
                {full ? '退出全屏' : '全屏'}
              </button>
              <button
                onClick={() => { setView({ ...VIEW_PRESETS[preset], zoom: 1, panX: 0, panY: 0 }); }}
                className="rounded-md px-2 py-1 text-[11.5px] text-sub transition hover:bg-canvas"
              >
                重置视图
              </button>
              <button
                onClick={() => { setModel({ nodes: [], bars: [] }); setDirty(true); setSelection({ kind: 'none' }); }}
                className="rounded-md px-2 py-1 text-[11.5px] text-warn transition hover:bg-red-50"
              >
                清空
              </button>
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
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold tracking-wide text-faint">阶段 {stageDetail.stage.id} · {stageDetail.stage.name}</span>
              <span className="rounded bg-canvas px-1.5 py-0.5 text-[10px] text-sub">输入 → 输出</span>
            </div>
            <div className="mt-2 space-y-1">
              {stageDetail.inputs.map((x, i) => (
                <div key={`i${i}`} className="flex gap-1.5 text-[11.5px] leading-relaxed">
                  <span className="mt-0.5 shrink-0 rounded bg-canvas px-1 py-px text-[9.5px] font-semibold text-sub">入</span>
                  <span className="text-sub">{x}</span>
                </div>
              ))}
              {stageDetail.outputs.map((x, i) => (
                <div key={`o${i}`} className="flex gap-1.5 text-[11.5px] leading-relaxed">
                  <span className="mt-0.5 shrink-0 rounded bg-actionSoft px-1 py-px text-[9.5px] font-semibold text-action">出</span>
                  <span className="text-ink">{x}</span>
                </div>
              ))}
            </div>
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
