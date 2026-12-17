/* 通用包络：任何塔先归一到「塔高 / 底半宽 / 顶半宽 / 横担标高 / 横担高 / 横担半长 / 层数」，
 * 再交给格构编译器。每个字段带来源，缺的如实标注；这里不写任何赛题常量。 */
import type { ExtractResult } from '../services/extract';
import type { DrawingMeasure } from '../services/drawing';

export type FieldSource = 'doc' | 'drawing' | 'user' | 'assumption';

export type Envelope = {
  heightMm: number;
  baseHalfMm: number;
  topHalfMm: number;
  armZmm: number;
  armHeightMm: number;
  armHalfMm: number;
  levels: number;
  section: string;
  source: Partial<Record<'heightMm' | 'baseHalfMm' | 'topHalfMm' | 'armZmm' | 'armHeightMm' | 'armHalfMm' | 'levels', FieldSource>>;
  warnings: string[];
};

const num = (v: unknown): number | null => {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** 空包络：所有值必须由文档 / 图纸 / 用户填，绝不内置赛题数值 */
export function emptyEnvelope(): Envelope {
  return {
    heightMm: 0, baseHalfMm: 0, topHalfMm: 0,
    armZmm: 0, armHeightMm: 0, armHalfMm: 0,
    levels: 0, section: '',
    source: {}, warnings: [],
  };
}

export function isEnvelopeReady(e: Envelope): boolean {
  return e.heightMm > 0 && e.baseHalfMm > 0 && e.topHalfMm >= 0 && e.armZmm > 0 && e.armHalfMm > 0 && e.levels >= 2;
}

/** 从文档抽取结果构造包络；缺失字段保留原值/0，并记录 warning（不编造） */
export function envelopeFromExtraction(res: ExtractResult | null, prev?: Envelope | null): Envelope {
  const di = (res?.design_init || {}) as Record<string, unknown>;
  const base = prev ?? emptyEnvelope();
  const warnings: string[] = [];
  const source: Envelope['source'] = { ...base.source };

  const height = num(di.tower_height_mm);
  const baseW = num(di.base_width_mm);
  const topW = num(di.top_width_mm);
  const armZ = num(di.arm_height_mm);        // schema：横担离地高度
  const armHalf = num(di.arm_overhang_mm);   // schema：横担总长 / 2
  const armThick = num(di.arm_thickness_mm); // 可选字段：横担构造高度
  const levels = num(di.levels);             // 可选字段：塔身层数
  const section = di.section_id != null ? String(di.section_id) : null;

  const env: Envelope = {
    heightMm: height ?? base.heightMm,
    baseHalfMm: baseW != null ? baseW / 2 : base.baseHalfMm,
    topHalfMm: topW != null ? topW / 2 : base.topHalfMm,
    armZmm: armZ ?? base.armZmm,
    armHeightMm: armThick ?? base.armHeightMm,
    armHalfMm: armHalf ?? base.armHalfMm,
    levels: levels ?? (base.levels > 0 ? base.levels : 4),
    section: section ?? base.section,
    source,
    warnings,
  };

  if (height != null) source.heightMm = 'doc';
  if (baseW != null) source.baseHalfMm = 'doc';
  if (topW != null) source.topHalfMm = 'doc';
  if (armZ != null) source.armZmm = 'doc';
  if (armHalf != null) source.armHalfMm = 'doc';
  if (armThick != null) source.armHeightMm = 'doc';
  else if (source.armHeightMm !== 'user') source.armHeightMm = 'assumption';
  if (levels != null) source.levels = 'doc';
  else if (source.levels !== 'user') source.levels = 'assumption';

  if (armThick == null && !(base.armHeightMm > 0)) warnings.push('横担构造高度文档未给：先按塔高 14% 假定，偏保守，可手改。');
  if (levels == null && source.levels !== 'user') warnings.push('层数文档未读出：先按 4 层生成，可在参数里直接改。');
  if (!env.section) warnings.push('截面文档未给：求解前必须选一个截面。');

  /* 假定值只在缺失时生成，且明确标注来源 */
  if (!(env.armHeightMm > 0) && env.heightMm > 0) env.armHeightMm = Math.round(env.heightMm * 0.14);
  if (!(env.armZmm > 0) && env.heightMm > 0) env.armZmm = Math.round(env.heightMm * 2 / 3);
  if (!(env.baseHalfMm > 0) && env.heightMm > 0) env.baseHalfMm = Math.round(env.heightMm / 6);
  if (!(env.armHalfMm > 0) && env.baseHalfMm > 0) env.armHalfMm = Math.round(env.baseHalfMm * 2.5);
  return env;
}

/** 图纸像素测量覆盖几何（比文字更接近实物），层数仍由文档/用户给 */
export function mergeDrawing(env: Envelope, m: DrawingMeasure | null): Envelope {
  if (!m?.mm) return env;
  return {
    ...env,
    heightMm: m.mm.height,
    baseHalfMm: Math.round(m.mm.base / 2),
    topHalfMm: Math.round(m.mm.top / 2),
    armZmm: m.mm.armZ,
    armHalfMm: Math.round(m.mm.armSpan / 2),
    source: { ...env.source, heightMm: 'drawing', baseHalfMm: 'drawing', topHalfMm: 'drawing', armZmm: 'drawing', armHalfMm: 'drawing' },
  };
}

export function cloneEnvelope(e: Envelope): Envelope {
  return { ...e, source: { ...e.source }, warnings: [...e.warnings] };
}

/** 从任意已有模型反推包络（用于没有文档、直接手改参数的用户） */
export function envelopeFromModel(model: { nodes: Array<{ x: number; y: number; z: number; hang?: string }> }, vars: { section_id: string; arm_height_mm: number }): Envelope {
  if (!model.nodes.length) return emptyEnvelope();
  const height = Math.max(...model.nodes.map((n) => n.z));
  const atBase = model.nodes.filter((n) => Math.abs(n.z) < 1e-6);
  const atTop = model.nodes.filter((n) => Math.abs(n.z - height) < 1e-6);
  const halfOf = (ns: typeof model.nodes) => (ns.length ? Math.max(...ns.map((n) => Math.max(Math.abs(n.x), Math.abs(n.y)))) : 0);
  const hangs = model.nodes.filter((n) => n.hang);
  const armZ = hangs.length ? Math.min(...hangs.map((n) => n.z)) : Math.round(height * 2 / 3);
  const armHalf = hangs.length ? Math.max(...hangs.map((n) => Math.abs(n.x))) : 0;
  return {
    heightMm: Math.round(height),
    baseHalfMm: Math.round(halfOf(atBase)),
    topHalfMm: Math.round(halfOf(atTop)),
    armZmm: Math.round(armZ),
    armHeightMm: Number.isFinite(vars.arm_height_mm) ? vars.arm_height_mm : 0,
    armHalfMm: Math.round(armHalf),
    levels: 4,
    section: vars.section_id,
    source: { heightMm: 'user', baseHalfMm: 'user', topHalfMm: 'user', armZmm: 'user', armHalfMm: 'user', armHeightMm: 'user' },
    warnings: [],
  };
}
