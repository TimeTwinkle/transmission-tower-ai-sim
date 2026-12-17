/* 计算书解析与云端抽取（阶段 1 → 2 的数据入口）。
 * 纯前端解析 docx / pdf / 图片，再交给 Supabase Edge Function tower-extract 做结构化抽取。
 * 铁律：读不到就是读不到（unresolved），不编、不套默认值。 */
import JSZip from 'jszip';
import * as pdfjsLib from 'pdfjs-dist';
import workerSrc from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerSrc;

const EXTRACT_URL = 'https://rivhytrowwwdmdylghvn.supabase.co/functions/v1/tower-extract';
const UNDERSTAND_URL = 'https://rivhytrowwwdmdylghvn.supabase.co/functions/v1/tower-understand';
export const MAX_IMAGES = 4;

export type ParsedImage = { b64: string; label: string; mime: string };
export type ParsedDoc = {
  filename: string;
  kind: 'docx' | 'pdf' | 'image';
  text: string;
  images: ParsedImage[];
  pages: number;
  allPages?: Array<{ no: number; url: string; textLen: number }>;
  note?: string;
  /** 扫描件无文字层时走本地 tesseract OCR 兜底（草稿级，须人工核对） */
  ocr?: boolean;
};

export type ExtractField = { field?: string; path?: string; value: unknown; raw?: string; line?: number | null };
export type ExtractResult = {
  ok: boolean;
  error?: string;
  schema_version?: string;
  design_init?: Record<string, unknown>;
  material?: Record<string, unknown>;
  load_cases?: Array<Record<string, unknown>>;
  model?: { nodes?: unknown[]; bars?: unknown[]; fixed_nodes?: string[]; load_nodes?: string[] } | null;
  evidence?: ExtractField[];
  boundary?: string;
  unresolved?: string[];
  deterministic_fixups?: unknown;
  raw_text?: string;
  meta?: Record<string, unknown>;
};

/* ---------- DOCX：正文 + word/media 内嵌图 ---------- */
async function parseDocx(file: File): Promise<ParsedDoc> {
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const docXml = await zip.file('word/document.xml')?.async('string');
  let text = '';
  if (docXml) {
    /* 段落 → 换行；<w:t> 取文本 */
    text = docXml
      .replace(/<w:p[ >]/g, '\n<w:p ')
      .replace(/<w:tab\/>/g, '\t')
      .replace(/<[^>]+>/g, '')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/\n{2,}/g, '\n')
      .trim();
  }
  const media = Object.keys(zip.files).filter((p) => /^word\/media\/[^/]+\.(png|jpe?g|gif|bmp)$/i.test(p));
  const images: ParsedImage[] = [];
  for (const p of media.slice(0, MAX_IMAGES)) {
    const blob = await zip.file(p)!.async('base64');
    const ext = (p.split('.').pop() || 'png').toLowerCase();
    const mime = ext === 'png' ? 'image/png' : ext === 'gif' ? 'image/gif' : 'image/jpeg';
    images.push({ b64: `data:${mime};base64,${blob}`, label: p.replace('word/media/', ''), mime });
  }
  return {
    filename: file.name,
    kind: 'docx',
    text,
    images,
    pages: 0,
    note: `正文 ${text.length} 字 · 内嵌图 ${media.length} 张${media.length > MAX_IMAGES ? `（取前 ${MAX_IMAGES} 张送模型）` : ''}`,
  };
}

/* ---------- PDF：文字层 + 逐页栅格 ---------- */
async function parsePdf(file: File): Promise<ParsedDoc> {
  const buf = new Uint8Array(await file.arrayBuffer());
  const doc = await pdfjsLib.getDocument({ data: buf.slice() }).promise;
  const pages: Array<{ text: string; img: string; no: number }> = [];
  for (let i = 1; i <= doc.numPages; i += 1) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    const text = content.items.map((it) => ('str' in it ? it.str : '')).join(' ').replace(/\s+/g, ' ').trim();
    const viewport = page.getViewport({ scale: 2 });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext('2d')!;
    await page.render({ canvasContext: ctx, viewport, canvas }).promise;
    pages.push({ text, img: canvas.toDataURL('image/jpeg', 0.82), no: i });
  }
  const textLen = pages.reduce((s, p) => s + p.text.length, 0);
  let text = pages.map((p) => p.text).filter(Boolean).join('\n');
  let ocr = false;
  let ocrNote = '';
  /* 扫描件兜底：文字层几乎为空 → 本地 tesseract OCR（草稿级，须人工核对） */
  if (textLen < 100) {
    try {
      const b64 = b64FromUint8(buf);
      const r = await fetch('/api/intake/ocr', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ base64: b64, filename: file.name, maxPages: 12, lang: 'chi_sim+eng' }),
      });
      const j = (await r.json()) as { ok?: boolean; status?: string; pages?: Array<{ text?: string; text_len?: number }>; error?: string };
      if (r.ok && j.pages?.length) {
        const ocrText = j.pages.map((p) => p.text || '').filter(Boolean).join('\n');
        if (ocrText.trim()) {
          text = ocrText;
          ocr = true;
          ocrNote = ` · 扫描件无文字层，OCR 兜底 ${ocrText.length} 字（草稿级，须人工核对）`;
        } else {
          ocrNote = ' · 扫描件 OCR 未识别出文字';
        }
      } else if (!r.ok) {
        ocrNote = ` · OCR 不可用（${j.error || '引擎未装'}），扫描件无法读文字层`;
      }
    } catch {
      ocrNote = ' · OCR 通道不可达，扫描件无法读文字层';
    }
  }
  /* 图多的页文字少：按文字量升序挑页，保证图页优先送模型 */
  const ranked = [...pages].sort((a, b) => a.text.length - b.text.length);
  const picked = ranked.slice(0, MAX_IMAGES).sort((a, b) => a.no - b.no);
  return {
    filename: file.name,
    kind: 'pdf',
    text,
    images: picked.map((p) => ({ b64: p.img, label: `第 ${p.no} 页`, mime: 'image/jpeg' })),
    pages: doc.numPages,
    allPages: pages.map((p) => ({ no: p.no, url: p.img, textLen: p.text.length })),
    ocr,
    note: `${doc.numPages} 页 · 文字层 ${textLen} 字 · 送模型 ${picked.length} 页（${picked.map((p) => p.no).join('/')}）${ocr ? ocrNote : ''}`,
  };
}

function b64FromUint8(buf: Uint8Array): string {
  let bin = '';
  const CH = 0x8000;
  for (let i = 0; i < buf.length; i += CH) {
    bin += String.fromCharCode(...buf.subarray(i, i + CH));
  }
  return btoa(bin);
}

async function parseImage(file: File): Promise<ParsedDoc> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result));
    fr.onerror = () => reject(new Error('图片读取失败'));
    fr.readAsDataURL(file);
  });
  /* 独立图片（拍照 / 截图）走本地 tesseract OCR 兜底：给出文字依据，草稿级须人工核对 */
  const b64 = dataUrl.includes(',') ? dataUrl.slice(dataUrl.indexOf(',') + 1) : dataUrl;
  let text = '';
  let ocrNote = '';
  try {
    const r = await fetch('/api/intake/ocr', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ base64: b64, filename: file.name, lang: 'chi_sim+eng' }),
    });
    const j = (await r.json()) as { ok?: boolean; pages?: Array<{ text?: string; text_len?: number }>; error?: string };
    if (r.ok && j.pages?.length) {
      const t = j.pages.map((p) => p.text || '').filter(Boolean).join('\n');
      if (t.trim()) {
        text = t;
        ocrNote = ` · OCR 兜底 ${t.length} 字（草稿级，须人工核对）`;
      } else {
        ocrNote = ' · OCR 未识别出文字';
      }
    } else if (!r.ok) {
      ocrNote = ` · OCR 不可用（${j.error || '引擎未装'}）`;
    }
  } catch {
    ocrNote = ' · OCR 通道不可达';
  }
  return {
    filename: file.name,
    kind: 'image',
    text,
    images: [{ b64: dataUrl, label: file.name, mime: file.type || 'image/png' }],
    pages: 1,
    note: `单张图片${ocrNote}`,
  };
}

export async function parseFile(file: File): Promise<ParsedDoc> {
  const name = file.name.toLowerCase();
  if (name.endsWith('.docx')) return parseDocx(file);
  if (name.endsWith('.pdf')) return parsePdf(file);
  if (/\.(png|jpe?g|webp|bmp)$/.test(name)) return parseImage(file);
  if (name.endsWith('.doc')) throw new Error('暂不支持 .doc 旧格式，请另存为 .docx');
  if (name.endsWith('.dxf')) throw new Error('DXF 通道属 V8 计划，当前版本请上传计算书 PDF/DOCX');
  throw new Error('不支持的文件类型：' + file.name);
}

/* ---------- 云端抽取 ---------- */
export async function runExtract(doc: ParsedDoc): Promise<ExtractResult> {
  const body = {
    text: doc.text.slice(0, 200000),
    image_base64s: doc.images.map((i) => i.b64),
    filename: doc.filename,
  };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const r = await fetch(EXTRACT_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = (await r.json()) as Record<string, unknown>;
      if (!r.ok) return { ok: false, error: `HTTP ${r.status} ${String(data?.error || '')}` };
      /* 云端返回 {ok, source, model, usage, data:{doc_type, design_init, material, ...}, deterministic_fixups}
         这里把 data 摊平，前端只认业务字段 */
      const inner = (data.data && typeof data.data === 'object' ? data.data : data) as ExtractResult;
      return {
        ...inner,
        ok: data.ok !== false && inner.ok !== false,
        deterministic_fixups: data.deterministic_fixups,
        meta: { source: data.source, model: data.model, usage: data.usage, image_count: data.image_count, context_source: data.context_source },
      };
    } catch (e) {
      if (attempt === 1) return { ok: false, error: '抽取请求失败：' + ((e as Error).message || e) };
      await new Promise((res) => setTimeout(res, 700));
    }
  }
  return { ok: false, error: '抽取请求失败' };
}

/* ---------- 厚后端「统一理解」：导入计算书 → 三维推演反还原（tower-understand v5） ----------
 * 与 runExtract（文本+图 → 抽取参数）不同：tower-understand 让 LLM 只编排 Blueprint 算符，
 * 服务端 Harness 确定性编译出 3D nodes/bars（反还原结构），并给出 stages 分阶段真实产物、
 * 三视图 views、复合力学 mechanics、工程直读 engineering。前端只渲染，不做规则反推。 */
export type UnderstandStage = {
  seq?: number;
  status?: string;
  phase?: string;
  view?: string;
  title?: string;
  caption?: string;
  progress?: number;
  source_kind?: string;
  source_label?: string;
  found?: Array<Record<string, unknown>>;
  evidence?: string[];
  caveat?: string;
  caveat_source_kind?: 'rule' | 'document_text' | 'engineering' | string;
  caveat_source_label?: string;
  next?: string;
};

export type UnderstandResult = {
  ok: boolean;
  error?: string;
  version?: number;
  mode?: string;
  summary?: string;
  model?: {
    origin?: string;
    units?: string;
    /* 注意：tower-understand 的 3D 结构里节点 id 为数字、杆件端点用 a/b（非 n1/n2） */
    nodes?: Array<{ id: number | string; x: number; y: number; z: number; fixed?: boolean; hang?: string; group?: string; tag?: string }>;
    bars?: Array<{ id: number | string; a?: number; b?: number; n1?: string; n2?: string; group?: string; section?: string }>;
    stats?: Record<string, unknown>;
    trace?: Array<{ op?: string; nodes?: number; bars?: number }>;
    assumed?: Array<Record<string, unknown>>;
    note?: string;
  } | null;
  stages?: UnderstandStage[];
  stageTotal?: number;
  engineering?: Record<string, unknown>;
  facts?: Array<Record<string, unknown>>;
  criteria_defs?: Array<Record<string, unknown>>;
  missing?: Array<Record<string, unknown>>;
  warnings?: string[];
  elapsed_ms?: number;
};

/* 反还原模型塌缩校验：输入未截断时，服务端若仍返回 2 节点/1 杆件这类塌缩结果，
 * 明确报失败并拒绝作为结果，不静默降级展示。 */
export function validateUnderstandModel(model: UnderstandResult['model']): string | null {
  if (!model) return '反还原未返回结构模型，已拒绝作为结果。';
  const nodes = Array.isArray(model.nodes) ? model.nodes : [];
  const bars = Array.isArray(model.bars) ? model.bars : [];
  const traceOps = (Array.isArray(model.trace) ? model.trace : []).map((t) => String(t?.op || ''));
  if (nodes.length < 4 || bars.length < 3) {
    return `反还原模型塌缩：仅返回 ${nodes.length} 节点 / ${bars.length} 杆件，低于最小可用塔结构（≥4 节点 / ≥3 杆件），已拒绝作为结果。`;
  }
  if (model.origin === 'blueprint' && traceOps.length > 0 && !traceOps.includes('body')) {
    return `反还原模型塌缩：blueprint 编译轨迹缺少 body 算符（仅 ${traceOps.join('、')}），已拒绝作为结果。`;
  }
  const stats = model.stats as { nodes?: unknown; bars?: unknown } | undefined;
  if (stats && stats.nodes != null && stats.bars != null
    && (Number(stats.nodes) !== nodes.length || Number(stats.bars) !== bars.length)) {
    return `反还原模型自相矛盾：stats 记录 ${String(stats.nodes)} 节点 / ${String(stats.bars)} 杆件，与实际 ${nodes.length} / ${bars.length} 不一致，已拒绝作为结果。`;
  }
  return null;
}

export async function runUnderstand(doc: ParsedDoc): Promise<UnderstandResult> {
  const body = {
    text: doc.text.slice(0, 120000),
    images: doc.images.map((i) => ({ label: i.label, base64: i.b64, mime: i.mime })),
    filename: doc.filename,
    doc_type_hint: 'calc_book',
    want_request: true,
  };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const r = await fetch(UNDERSTAND_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = (await r.json()) as Record<string, unknown>;
      if (!r.ok || data.ok === false) return { ok: false, error: data.error ? String(data.error) : `HTTP ${r.status}` };
      const inner = (data.data && typeof data.data === 'object' ? (data.data as Record<string, unknown>) : data) as Record<string, unknown>;
      /* tower-understand 的 stages 是 {available,total,order,stages[],note} 包装对象，取内层 stages[] 与 total */
      const stagesWrap = inner.stages as { total?: number; stages?: UnderstandStage[] } | undefined;
      const rawStages = Array.isArray(stagesWrap?.stages) ? stagesWrap!.stages
        : (Array.isArray(inner.stages) ? (inner.stages as UnderstandStage[]) : []);
      const model = inner.model as UnderstandResult['model'];
      const guard = validateUnderstandModel(model);
      if (guard) return { ok: false, error: guard };
      return {
        ok: true,
        version: data.version != null ? Number(data.version) : undefined,
        mode: String(inner.mode ?? data.mode ?? ''),
        summary: String(inner.summary ?? ''),
        model,
        stages: rawStages,
        stageTotal: stagesWrap?.total,
        engineering: inner.engineering as UnderstandResult['engineering'],
        facts: (inner.facts as UnderstandResult['facts']) || [],
        criteria_defs: (inner.criteria_defs as UnderstandResult['criteria_defs']) || [],
        missing: (inner.missing as UnderstandResult['missing']) || [],
        warnings: (inner.warnings as string[]) || (data.warnings as string[]) || [],
        elapsed_ms: data.elapsed_ms != null ? Number(data.elapsed_ms) : undefined,
      };
    } catch (e) {
      if (attempt === 1) return { ok: false, error: '推演请求失败：' + ((e as Error).message || e) };
      await new Promise((res) => setTimeout(res, 700));
    }
  }
  return { ok: false, error: '推演请求失败' };
}

/* ---------- 抽取结果 → 内核参数（可追溯映射） ---------- */
export type MappedField = {
  key: string;
  label: string;
  raw: string | null;     // 原文/证据片段
  line: number | null;
  value: string | null;   // 采用值（可读）
  status: 'adopted' | 'missing' | 'rejected';
  note?: string;
};

export type MappedParams = {
  vars: {
    taper_ratio?: number;
    arm_overhang_mm?: number;
    arm_height_mm?: number;
    section_id?: string;
    screw_count?: number;
  };
  material: { E_GPa?: number; density_g_cm3?: number; tensile_MPa?: number; compressive_MPa?: number };
  loads: { kg_left?: number; kg_right?: number; level?: number };
  fields: MappedField[];
};

const num = (v: unknown): number | null => {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

export function mapExtraction(res: ExtractResult, catalog: string[]): MappedParams {
  const di = res.design_init || {};
  const mat = res.material || {};
  const ev = res.evidence || [];
  const findEv = (path: string) => {
    const p = (e: ExtractField) => String(e.field ?? e.path ?? '');
    return ev.find((e) => p(e) === path || p(e).endsWith(path));
  };

  const fields: MappedField[] = [];
  const push = (key: string, label: string, value: string | null, evPath: string, status: MappedField['status'] = 'adopted', note?: string) => {
    const e = findEv(evPath);
    fields.push({
      key, label,
      raw: e?.raw ?? null,
      line: (e?.line as number) ?? null,
      value,
      status,
      note,
    });
  };

  const height = num(di.tower_height_mm);
  const base = num(di.base_width_mm);
  const top = num(di.top_width_mm);
  const armHalf = num(di.arm_overhang_mm);   // schema：横担总长 / 2
  const armBottom = num(di.arm_height_mm);   // schema：横担底面离地高度（不是构造厚度）
  const section = di.section_id != null ? String(di.section_id) : null;
  const screw = num(di.screw_count);

  const vars: MappedParams['vars'] = {};
  if (height && base && top) {
    const taper = Number(((base - top) / (2 * height)).toFixed(4));
    vars.taper_ratio = taper;
    push('taper_ratio', '收分比', `${taper}`, 'design_init.taper_ratio', 'adopted', `由 (底宽 ${base} − 顶宽 ${top}) / (2 × 塔高 ${height}) 确定性计算`);
  } else {
    push('taper_ratio', '收分比', null, 'design_init.taper_ratio', 'missing', '底宽/顶宽/塔高 未同时读出，无法确定性推导');
  }

  if (armHalf && armBottom && vars.taper_ratio != null && base) {
    const halfAtArm = base / 2 - vars.taper_ratio * armBottom;
    const overhang = Math.round(armHalf - halfAtArm);
    vars.arm_overhang_mm = overhang;
    push('arm_overhang_mm', '横担悬挑', `${overhang} mm`, 'design_init.arm_overhang_mm', 'adopted',
      `内核口径：横担半总长 ${armHalf} − 该高度塔身半宽 ${halfAtArm.toFixed(1)}（离地 ${armBottom}）`);
  } else {
    push('arm_overhang_mm', '横担悬挑', null, 'design_init.arm_overhang_mm', 'missing', '缺横担半总长或离地高度，无法换算内核口径');
  }

  /* schema 的 arm_height_mm 是「横担离地高度」，与内核的「横担构造高度」不是同一量。
     原文未给构造高度时保留基准值并如实标注，绝不把 400 当构造高用。 */
  push('arm_height_mm', '横担构造高', '85 mm（基准，非原文）', 'design_init.arm_height_mm', 'missing',
    `原文 arm_height_mm=${armBottom ?? '—'} 为横担离地高度，语义不同不采用；构造高保留赛题基准 85mm（建模假定）`);

  if (section && catalog.includes(section)) {
    vars.section_id = section;
    push('section_id', '截面', section, 'design_init.section_id');
  } else if (section) {
    push('section_id', '截面', section, 'design_init.section_id', 'rejected', `不在赛题截面目录（${catalog.join('/')}），需人工确认`);
  } else {
    push('section_id', '截面', null, 'design_init.section_id', 'missing', '原文未指定截面');
  }

  if (screw != null) {
    vars.screw_count = screw;
    push('screw_count', '柱脚螺钉', `${screw} 颗`, 'design_init.screw_count');
  } else {
    push('screw_count', '柱脚螺钉', null, 'design_init.screw_count', 'missing');
  }

  const material: MappedParams['material'] = {};
  (['E_GPa', 'density_g_cm3', 'tensile_MPa', 'compressive_MPa'] as const).forEach((k) => {
    const v = mat[k];
    if (v != null && String(v) !== '') {
      material[k] = Number(v);
      push(k, `材料 ${k}`, String(v), `material.${k}`);
    } else {
      push(k, `材料 ${k}`, null, `material.${k}`, 'missing');
    }
  });

  const loads: MappedParams['loads'] = {};
  const cases = Array.isArray(res.load_cases) ? res.load_cases : [];
  const asym = cases.find((c) => c && c.symmetric === false) || cases[cases.length - 1];
  if (asym) {
    const l = num(asym.kg_left);
    const r = num(asym.kg_right);
    const total = num(asym.kg_total);
    if (l != null && r != null) {
      loads.kg_left = l;
      loads.kg_right = r;
    } else if (total != null) {
      loads.kg_left = total / 2;
      loads.kg_right = total / 2;
    }
    loads.level = num(asym.level) ?? undefined;
    push('load_cases', '荷载工况', total != null ? `二级 ${total} kg（左 ${loads.kg_left} / 右 ${loads.kg_right}）` : null, 'load_cases', total != null ? 'adopted' : 'missing');
  } else {
    push('load_cases', '荷载工况', null, 'load_cases', 'missing', '原文未给出多级加载');
  }

  return { vars, material, loads, fields };
}
