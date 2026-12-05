/* 内核调用层：前端只调接口，不含任何计算公式。
 * 云端 tower-solve（Supabase Edge Function，Deno，本地/云端数值逐位一致）。
 * 两条通道：
 *   · 参数通道（preset=transmission_tower）：按 design_variables 重建塔
 *   · 结构通道（preset=generic）：直接把画布上的 nodes/bars 交给内核实算（手改几何真求解） */
import type { Model } from '../model/types';

export type DesignVars = {
  taper_ratio: number;
  arm_overhang_mm: number;
  arm_height_mm: number;
  section_id: string;
  screw_count: number;
};

export type Material = {
  E_GPa: number;
  density_g_cm3: number;
  tensile_MPa: number;
  compressive_MPa: number;
  poisson_ratio?: number;
};

export type SimNode = { id: string; x: number; y: number; z: number; ux?: number; uy?: number; uz?: number; mag?: number };
export type SimBar = { id: string; n1: string; n2: string; group?: string; N_N?: number; stress_MPa?: number; L_mm?: number };

export type SimResult = {
  ok: boolean;
  error?: string;
  details?: string[];
  nodes?: SimNode[];
  bars?: SimBar[];
  feet?: string[];
  hangs?: Record<string, string>;
  max_disp_mm?: number;
  max_stress_MPa?: number;
  source?: string;
  meta?: { evidence_note?: string; model?: Record<string, unknown> };
  /** 本次实算实际走的通道（UI 必须显式展示，禁止静默降级） */
  via?: string;
};

export type Criterion = {
  id: string;
  name?: string;
  mechanism?: string;
  ratio?: number | null;
  pass?: boolean | null;
  verdict?: string;
  value?: number | null;
  limit?: number | null;
  undecidable?: boolean;
  note?: string;
};

export type SolveResult = {
  ok?: boolean;
  error?: string;
  details?: string[];
  responses?: { deflection_mm?: number; member_stress_MPa?: number; top_sway_mm?: number };
  criteria?: Criterion[];
  meta?: { failure_sequence?: string[]; model?: Record<string, unknown> };
  /** 本次实算实际走的通道（UI 必须显式展示，禁止静默降级） */
  via?: string;
};

const CLOUD_ENDPOINT = 'https://rivhytrowwwdmdylghvn.supabase.co/functions/v1/tower-solve';
const LOCAL_ENDPOINT = ''; /* 同源相对路径：/api/*（dev 由 Vite 代理到 127.0.0.1:8899） */

/* ---------- 双通道：本地 Node 内核（8899）优先，云端 Supabase 兜底；状态显式回报 UI，不静默降级 ---------- */
export type KernelStatus = {
  probing: boolean;
  source: 'local' | 'cloud';
  latencyMs: number | null;
  label: string;
};

let kernelStatus: KernelStatus = { probing: true, source: 'cloud', latencyMs: null, label: '正在检测内核通道…' };
export const getKernelStatus = () => kernelStatus;

export async function detectKernel(): Promise<'local' | 'cloud'> {
  if (!kernelStatus.probing) return kernelStatus.source;
  const t0 = Date.now();
  try {
    const ctl = new AbortController();
    const to = setTimeout(() => ctl.abort(), 2500);
    const r = await fetch('/api/health', { signal: ctl.signal });
    clearTimeout(to);
    const ct = r.headers.get('content-type') || '';
    if (r.ok && ct.includes('json')) {
      const j = (await r.json()) as { ok?: boolean };
      if (j && j.ok) {
        kernelStatus = { probing: false, source: 'local', latencyMs: Date.now() - t0, label: `本地内核已连接（8899 · ${Date.now() - t0}ms）` };
        return 'local';
      }
    }
  } catch {
    /* 本地服务未启动 / 静态托管无 /api → 云端兜底（显式标注，不静默） */
  }
  kernelStatus = { probing: false, source: 'cloud', latencyMs: Date.now() - t0, label: '云端内核已连接（本地服务未检测，云端兜底）' };
  return 'cloud';
}

/* 赛题材料（竹）默认值；上传计算书后被抽取结果覆盖 */
export const DEFAULT_MATERIAL: Material = {
  E_GPa: 6,
  density_g_cm3: 0.8,
  poisson_ratio: 0.3,
  tensile_MPa: 60,
  compressive_MPa: 30,
};

export const DEFAULT_VARS: DesignVars = {
  taper_ratio: 0.125,
  arm_overhang_mm: 200, // 250 − 50（横担高处塔身半宽）
  arm_height_mm: 85,
  section_id: '2x2',
  screw_count: 8,
};

export const SECTION_OPTIONS = [
  { id: '2x2', label: '2×2 竹条' },
  { id: '3x3', label: '3×3 竹条' },
  { id: '6x1', label: '6×1 竹条' },
  { id: 'bark_single', label: '单层竹皮' },
  { id: 'bark_double', label: '双层竹皮' },
];

function criteriaConfig(screwCount: number) {
  return {
    gamma_m: 1.5,
    euler_mu: 1.0,
    gamma_R: 1.5,
    screw_count: screwCount,
    screws_per_foot: screwCount,
    stability: { system: 'bamboo_custom', method: 'lambda_c' },
  };
}

async function post<T>(endpoint: string, path: string, body: unknown, signal?: AbortSignal, retry = 1): Promise<T> {
  try {
    const r = await fetch(endpoint + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
    if (!r.ok) {
      let t = '';
      try { t = await r.text(); } catch { /* ignore */ }
      return { ok: false, error: `HTTP ${r.status} ${t.slice(0, 300)}` } as unknown as T;
    }
    return (await r.json()) as T;
  } catch (e) {
    const name = (e as Error).name || '';
    /* 网络层瞬时失败（Supabase 边缘偶发）：自动重试一次，不静默吞错 */
    if (retry > 0 && !name.includes('Abort')) {
      await new Promise((res) => setTimeout(res, 600));
      return post<T>(endpoint, path, body, signal, retry - 1);
    }
    return { ok: false, error: `网络请求失败：${(e as Error).message || e}` } as unknown as T;
  }
}

/* 双通道实算：本地 8899 优先，失败显式回落云端（via 标注，UI 可见） */
async function viaBoth<T extends { ok?: boolean; error?: string }>(
  localPath: string, cloudPath: string, body: unknown, signal?: AbortSignal,
): Promise<T> {
  const src = await detectKernel();
  if (src === 'local') {
    const r = await post<T>(LOCAL_ENDPOINT, localPath, body, signal, 0);
    /* 本地 /api/solve 成功响应无 ok 字段（responses/criteria 直返）；有 error 字段才算失败 → 回落云端 */
    if (!r.error) {
      (r as T & { via?: string }).via = 'local';
      return r;
    }
    /* 本地异常（服务中途挂了等）→ 回落云端，响应体 via 标注「本地异常·云端兜底」，UI 可见 */
  }
  const c = await post<T>(CLOUD_ENDPOINT, cloudPath, body, signal);
  (c as T & { via?: string }).via = src === 'local' ? 'cloud（本地异常·云端兜底）' : 'cloud';
  return c;
}

/* ---------- 参数通道 ---------- */
function paramBody(vars: DesignVars, material: Material, kgLeft: number, kgRight: number) {
  return {
    schema_version: '1.0',
    case_id: 'v05-live',
    solver: 'formula',
    source: 'v05_web',
    structure: { preset: 'transmission_tower', design_variables: vars },
    material,
    criteria_config: criteriaConfig(vars.screw_count),
    custom_loads: { kg_left: kgLeft, kg_right: kgRight, hold_s: 10, label: 'L2 不对称' },
  };
}

export function simulateTower(vars: DesignVars, kgLeft = 4, kgRight = 2, material: Material = DEFAULT_MATERIAL, signal?: AbortSignal) {
  return viaBoth<SimResult>('/api/design/simulate', '/simulate', paramBody(vars, material, kgLeft, kgRight), signal);
}

export function solveTower(vars: DesignVars, kgLeft = 4, kgRight = 2, material: Material = DEFAULT_MATERIAL, signal?: AbortSignal) {
  return viaBoth<SolveResult>('/api/solve', '/solve', paramBody(vars, material, kgLeft, kgRight), signal);
}

/* ---------- 结构通道（手改几何真求解） ---------- */
function structureBody(model: Model, material: Material, kgLeft: number, kgRight: number, screwCount: number) {
  const fixed = model.nodes.filter((n) => n.fixed).map((n) => n.id);
  const loads = model.nodes.filter((n) => n.hang).map((n) => ({ id: n.id }));
  return {
    schema_version: '1.0',
    case_id: 'v05-edit',
    solver: 'formula',
    source: 'v05_canvas_edit',
    structure: {
      preset: 'generic',
      nodes: model.nodes.map((n) => ({ id: n.id, x: n.x, y: n.y, z: n.z })),
      bars: model.bars.map((b) => ({ id: b.id, n1: b.n1, n2: b.n2, group: b.group, section: b.section })),
      fixed_nodes: fixed,
      load_nodes: loads,
      design_variables: { screw_count: screwCount },
    },
    material,
    criteria_config: criteriaConfig(screwCount),
    custom_loads: { kg_left: kgLeft, kg_right: kgRight, hold_s: 10, label: 'L2 不对称' },
  };
}

export function simulateStructure(model: Model, material: Material, kgLeft: number, kgRight: number, screwCount: number, signal?: AbortSignal) {
  return viaBoth<SimResult>('/api/design/simulate', '/simulate', structureBody(model, material, kgLeft, kgRight, screwCount), signal);
}

export function solveStructure(model: Model, material: Material, kgLeft: number, kgRight: number, screwCount: number, signal?: AbortSignal) {
  return viaBoth<SolveResult>('/api/solve', '/solve', structureBody(model, material, kgLeft, kgRight, screwCount), signal);
}
