// tower-commit — 设计台 commit 闭环（Supabase Edge Function / Deno · G）
// ------------------------------------------------------------------
// 云端半边，与 Node /api/design/commit（server/design/commit.js）完全同构：
//   1) applyPatch —— 本地 import './apply-patch.js'（= shared/apply-patch.js 物理拷贝，双端单一真源）
//   2) 拓扑体检 F —— 同源 topologyCheck（悬空/不连通/固定点<3/三点共线 + 上限守卫）
//   3) 复算 —— 调 tower-solve/simulate-all（直接刚度法 × 各工况 · C-1..C-6）
//   4) committed → GLB 三档色带（同源 shared/gltf-export.js）上传 Storage bucket tower-revs
//      + system_config.tower_version_seq 抬号（云端为版本序列权威）
// 子路由：
//   POST /（根）      { schema, patch, version, material?, criteria_config?, load_cases?, case_id? }
//   POST /（根）      { mode:'sync', versions:[{version,case_id,verdict,glb_b64}] }  本地断云补传
//   GET  /seq         { ok, seq }   云端权威版本序列
//   GET  /versions   bucket 内 GLB 清单 + seq
// 部署：supabase functions deploy tower-commit --remote=<ref> --no-verify-jwt --yes
// 目录内 apply-patch.js / gltf-export.js 是 shared/ 的同名物理拷贝（deploy 前
//   `copy shared\*.js supabase\functions\tower-commit\`，杜绝双端逻辑漂移）。
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

import './apply-patch.js';   /* side-effect → globalThis.__TOWER_APPLY_PATCH__ */
import './gltf-export.js';   /* side-effect → globalThis.__TOWER_GLB__ */

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
};
const json = (d: any, s = 200) => new Response(JSON.stringify(d), {
  status: s, headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' },
});

const AP = (globalThis as any).__TOWER_APPLY_PATCH__;
const GLB = (globalThis as any).__TOWER_GLB__;
if (!AP || !GLB) {
  console.error('[tower-commit] shared 模块未就位（apply-patch.js / gltf-export.js 需与 index.ts 同目录）');
}

const SEQ_KEY = 'tower_version_seq';      /* system_config 里的版本序列（云端权威） */
const BUCKET = 'tower-revs';              /* Storage bucket：v<N>-<case>.glb */
const DEFAULT_LOAD_CASES = ['level1_4kg_sym', 'level2_6kg_asym', 'level3_12kg_sym'];

function getClient() {
  return createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    { auth: { persistSession: false } });
}
function functionsUrl() {
  const u = Deno.env.get('SUPABASE_URL') ?? '';
  return u.replace(/\/+$/, '') + '/functions/v1';
}

async function getSeq(): Promise<number> {
  try {
    const { data } = await getClient().from('system_config')
      .select('config_value').eq('config_key', SEQ_KEY).maybeSingle();
    return Number(data && data.config_value) || 0;
  } catch { return 0; }
}
async function setSeq(n: number): Promise<boolean> {
  const sb = getClient();
  const now = new Date().toISOString();
  const { data } = await sb.from('system_config').select('id, config_value').eq('config_key', SEQ_KEY).maybeSingle();
  if (data) {
    /* 已有行：原地 update（主键 id 无 default，不能 upsert 省略 id） */
    const { error } = await sb.from('system_config')
      .update({ config_value: String(n), updated_at: now, updated_by: 'tower-commit' })
      .eq('config_key', SEQ_KEY);
    return !error;
  }
  /* 首写：显式 id = max+1（id 列 NOT NULL 且无 default） */
  const { data: mx } = await sb.from('system_config').select('id').order('id', { ascending: false }).limit(1).maybeSingle();
  const { error } = await sb.from('system_config').insert({
    id: mx && mx.id != null ? Number(mx.id) + 1 : 1,
    config_key: SEQ_KEY, config_value: String(n),
    updated_at: now, updated_by: 'tower-commit',
  });
  return !error;
}

async function uploadGlb(version: number, caseId: string | null, bytes: Uint8Array) {
  const path = `v${version}-${caseId ? caseId : 'na'}.glb`;
  const { error } = await getClient().storage.from(BUCKET)
    .upload(path, bytes, { contentType: 'model/gltf-binary', upsert: true });
  return error ? { ok: false, path, error: String(error.message || error) } : { ok: true, path };
}

/** 调 tower-solve/simulate-all 复算（云端内核，与 Node 引擎同源 port） */
async function reSolve(params: any): Promise<any> {
  const resp = await fetch(functionsUrl() + '/tower-solve/simulate-all', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
    signal: AbortSignal.timeout(60000),
  });
  const j = await resp.json().catch(() => null);
  if (!resp.ok || !j || j.ok !== true || !Array.isArray(j.levels))
    return { error: (j && j.error) || ('求解服务不可用 HTTP ' + resp.status), details: j && j.details };
  return j;
}

async function handleCommit(body: any) {
  const t0 = performance.now();
  const schemaIn = body.schema;
  if (!schemaIn || !Array.isArray(schemaIn.nodes) || !Array.isArray(schemaIn.bars))
    return json({ ok: false, code: 'BAD_INPUT', error: 'schema.nodes / schema.bars 缺失', computed_on: 'cloud' }, 400);

  /* 1) patch（双端单一真源） */
  const ap = AP.applyPatch(schemaIn, body.patch);
  const versionBase0 = Number(body.version);
  if (!ap.ok) {
    return json({
      ok: true, verdict: 'rejected', code: 'patch_rejected',
      version: Number.isFinite(versionBase0) ? versionBase0 : null,
      rejections: ap.rejections,
      note: 'patch 整体拒绝，schema 未变，版本不动。',
      computed_on: 'cloud', module: 'shared/apply-patch.js（双后端同源）',
    });
  }
  const schema = ap.schema;

  /* 2) 拓扑体检 F（同源） */
  const topo = AP.topologyCheck(schema.nodes, schema.bars, {
    fixed_nodes: schema.fixed_nodes, load_nodes: schema.load_nodes,
  });
  if (!topo.ok) {
    return json({
      ok: true, verdict: 'rejected', code: 'topology',
      version: Number.isFinite(versionBase0) ? versionBase0 : null,
      topology: topo,
      note: '拓扑体检不通过（悬空/不连通/固定点<3），拒绝提交，版本不动。',
      computed_on: 'cloud',
    });
  }

  /* 3) 复算（六判据 · 数值 L1 驱动） */
  const loadCases = Array.isArray(body.load_cases) && body.load_cases.length ? body.load_cases : DEFAULT_LOAD_CASES;
  const params: any = {
    schema_version: '1.0',
    case_id: body.case_id || 'COMMIT',
    solver: 'formula',
    source: 'design_commit',
    material: body.material || {},
    criteria_config: body.criteria_config || {},
    load_cases: loadCases,
    structure: {
      preset: 'generic',
      nodes: schema.nodes, bars: schema.bars,
      fixed_nodes: schema.fixed_nodes, load_nodes: schema.load_nodes,
    },
  };
  if (body.custom_loads) params.custom_loads = body.custom_loads;
  const sim = await reSolve(params);
  if (sim.error) {
    return json({
      ok: true, verdict: 'rejected', code: 'solve_failed',
      version: Number.isFinite(versionBase0) ? versionBase0 : null,
      solve_error: sim.error,
      note: '结构可能是机构/约束不足或材料特性未声明（数值零内置，缺特性即不可解）。',
      computed_on: 'cloud',
    });
  }

  /* 4) 版本 +1（云端 seq 即权威，本地补传时以 /sync 抬号） */
  const base = await getSeq();
  if (Number.isFinite(versionBase0) && versionBase0 !== base) {
    return json({ ok: false, code: 'version_conflict', base,
      note: '客户端 version=' + versionBase0 + ' 与云端 ' + base + ' 不一致，请刷新后重提。', computed_on: 'cloud' }, 409);
  }
  const version = base + 1;

  /* 应力比色带：各工况取杆最大 R（云端无截面查表，显示宽度走 3mm 默认；无损真源在 extras.schema） */
  const bandByBar: Record<string, number> = {};
  sim.levels.forEach((lv: any) => {
    (lv.bars || []).forEach((b: any) => {
      if (b.R == null) return;
      bandByBar[b.id] = Math.max(bandByBar[b.id] || 0, b.R);
    });
  });
  const bytes = GLB.exportTowerGlb(schema, {
    version, case_id: body.case_id || null,
    material: params.material, criteria_config: params.criteria_config, load_cases: loadCases,
    exported_at: new Date().toISOString(),
  }, { bandOf: (barId: string) => GLB.bandOfRatio(bandByBar[barId]) });

  const gates = sim.levels.map((lv: any) => ({
    load_case: lv.load_case,
    order: lv.order,
    max_disp_mm: lv.max_disp_mm,
    max_stress_MPa: lv.max_stress_MPa,
    max_R: lv.max_R != null ? lv.max_R : null,
    criteria: (lv.criteria || []).map((c: any) => ({
      id: c.id, name: c.name,
      pass: c.pass === true ? 'pass' : (c.pass === false ? 'fail' : 'undecidable'),
      ratio: c.ratio != null ? c.ratio : null,
      formula: c.formula || null,
      source_kind: c.source_kind || null,
    })),
  }));
  const allPass = gates.every((g: any) => g.criteria.length > 0 && g.criteria.every((c: any) => c.pass === 'pass'));

  /* GLB 上 bucket + seq 抬号（GLB 失败不阻塞 commit：seq 仍抬，如实标注；seq 只进不退） */
  const up = await uploadGlb(version, body.case_id || null, bytes);
  const curBefore = await getSeq();
  const seqOk = version > curBefore ? await setSeq(version) : true;

  return json({
    ok: true, verdict: 'committed', version,
    all_pass: allPass,
    gates,
    /* 逐杆最大 R（各工况包络）：3D 编辑器色带回喂（barId → R） */
    bar_bands: bandByBar,
    rejections: [],
    topology: { ok: true, counts: topo.counts },
    responses: {
      max_disp_mm: Math.max(...gates.map((g: any) => g.max_disp_mm || 0)),
      max_stress_MPa: Math.max(...gates.map((g: any) => g.max_stress_MPa || 0)),
      cases: gates.map((g: any) => g.load_case),
    },
    schema: {
      nodes: schema.nodes.length, bars: schema.bars.length,
      fixed_nodes: schema.fixed_nodes.length, load_nodes: schema.load_nodes.length,
    },
    glb: { bytes: bytes.length, version, uploaded: up.ok, path: up.path, seq_synced: seqOk, ...(up.error ? { error: up.error } : {}) },
    note: allPass ? '六判据全过，版本 ' + version + ' 已提交。' : '已提交版本 ' + version + '，但存在未通过判据（见 gates）——前端标红供迭代。',
    computed_on: 'cloud',
    engine: 'tower-solve/simulate-all · 直接刚度法 + 六判据',
    module: 'shared/apply-patch.js v' + AP.VERSION + ' / shared/gltf-export.js v' + GLB.VERSION,
    elapsed_ms: Math.round(performance.now() - t0),
  });
}

async function handleSync(body: any) {
  const items = Array.isArray(body.versions) ? body.versions : [];
  if (!items.length) return json({ ok: true, seq: await getSeq(), uploaded: 0, note: '无补传条目' });
  const cur = await getSeq();
  let maxV = cur, uploaded = 0;
  const errors: any[] = [];
  for (const it of items) {
    const version = Number(it.version);
    if (!Number.isFinite(version) || version <= 0) { errors.push({ version: it.version, error: '版本非法' }); continue; }
    const b64 = String(it.glb_b64 || '');
    if (!b64) { errors.push({ version, error: '缺 glb_b64' }); continue; }
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    /* 补传也必须过无损门禁：能解析且有 extras.schema 才入库 */
    const probe = GLB.importTowerGlb(bytes);
    if (!probe.ok) { errors.push({ version, error: 'GLB 校验失败：' + probe.error }); continue; }
    const up = await uploadGlb(version, it.case_id || null, bytes);
    if (up.ok) uploaded++;
    else errors.push({ version, error: up.error });
    if (version > maxV) maxV = version;
  }
  if (maxV > cur) await setSeq(maxV);
  return json({
    ok: true, seq: maxV, uploaded, errors,
    note: errors.length ? '部分补传失败（见 errors），pending 保留待下次' : '补传完成，云端 seq 已抬至 ' + maxV,
  });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const sub = new URL(req.url).pathname.split('/').pop() || '';
  try {
    if (req.method === 'GET') {
      if (sub === 'seq') return json({ ok: true, seq: await getSeq(), key: SEQ_KEY, bucket: BUCKET });
      if (sub === 'versions') {
        const { data, error } = await getClient().storage.from(BUCKET).list('');
        const list = error ? [] : (data || []).map((o: any) => o.name);
        return json({ ok: true, seq: await getSeq(), bucket: BUCKET, files: list, ...(error ? { error: String(error.message || error) } : {}) });
      }
      return json({
        ok: true, service: 'tower-commit', engine: 'deno+shared-apply-patch',
        module: 'shared/apply-patch.js v' + AP.VERSION + ' / shared/gltf-export.js v' + GLB.VERSION,
        note: 'POST {schema,patch,version,...} → verdict committed/rejected（与 Node /api/design/commit 同构）；/sync 本地断云补传；/seq 版本序列',
      });
    }
    if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);
    const body = await req.json();
    if (sub === 'sync' || (body && body.mode === 'sync')) return handleSync(body || {});
    return await handleCommit(body || {});
  } catch (e: any) {
    return json({ ok: false, code: 'COMMIT_ERROR', error: String((e && e.message) || e), computed_on: 'cloud' }, 500);
  }
});
