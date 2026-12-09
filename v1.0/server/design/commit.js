/* =====================================================================
 * server/design/commit.js — 设计台 commit 闭环（Node 侧 · E）
 * ---------------------------------------------------------------------
 * POST /api/design/commit { schema, patch, version, material?, criteria_config?,
 *                           load_cases?, case_id? }
 *
 * 流程（每步真实执行，不静默降级）：
 *   1) applyPatch（shared/apply-patch.js 单一真源，与云端 tower-commit 同源）
 *      → 任一 op 非法 → verdict 'rejected' + rejections（schema 不变，版本不动）
 *   2) 拓扑体检 F（同源 topologyCheck：悬空/不连通/固定点<3/三点共线 + 上限守卫）
 *      → 不通过 → verdict 'rejected' + topology（版本不动）
 *   3) 复算：kernel.simulateLevels（直接刚度法 × 各工况，C-1..C-6 六判据）
 *      → 求解失败（机构/材料缺特性） → verdict 'rejected' + solve_error
 *   4) 通过 → verdict 'committed'，版本 +1，GLB 三档色带落盘（本地 + 云端补传）
 *
 * 版本序列（I · 双落）：云端 tower_version_seq（system_config）为权威；
 *   本地 tower_versions/index.json 兜底。断云时本地续号并记补传清单，
 *   云端可达时先对齐云端 seq 再 commit（防双端漂移）。
 * ===================================================================== */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const sharedAP = require('../../shared/apply-patch.js');
const glb = require('./gltf-export.js');
const { ENV, str } = require('../agent/env.js');

const VERSION = '2026-12-03.1';
const DEFAULT_LOAD_CASES = ['level1_4kg_sym', 'level2_6kg_asym', 'level3_12kg_sym'];

function cloudBase() {
  const fu = str('SUPABASE_FUNCTIONS_URL', '').replace(/\/+$/, '');
  if (fu) return fu;
  const u = str('SUPABASE_URL', '').replace(/\/+$/, '');
  return u ? u + '/functions/v1' : '';
}

/** 探云端 seq（GET /tower-commit/seq）。不可达 → {ok:false}。 */
async function probeCloudSeq() {
  const base = cloudBase();
  if (!base) return { ok: false, seq: null, reachable: false, reason: 'SUPABASE_FUNCTIONS_URL 未配置' };
  try {
    const r = await fetch(base + '/tower-commit/seq', { method: 'GET', signal: AbortSignal.timeout(4000) });
    const j = await r.json().catch(() => null);
    if (r.ok && j && j.ok) return { ok: true, seq: Number(j.seq) || 0, reachable: true };
    return { ok: false, seq: null, reachable: true, reason: 'HTTP ' + r.status };
  } catch (e) {
    return { ok: false, seq: null, reachable: false, reason: String((e && e.message) || e) };
  }
}

/** 补传：pending GLB → 云端 /sync（云端上 bucket + 抬 seq）。成功条目标 synced，并回填本地索引 cloud_seq。 */
async function pushPendingToCloud() {
  const pending = glb.pendingSyncEntries();
  if (!pending.length) return { pushed: 0 };
  const base = cloudBase();
  if (!base) return { pushed: 0, reason: '云端不可达，pending 保留待下次' };
  const items = pending.map(e => ({
    version: e.version,
    case_id: e.case_id,
    verdict: e.verdict,
    glb_b64: Buffer.from(fs.readFileSync(path.join(glb.VER_DIR, e.file))).toString('base64'),
  }));
  try {
    const r = await fetch(base + '/tower-commit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'sync', versions: items }),
      signal: AbortSignal.timeout(20000),
    });
    const j = await r.json().catch(() => null);
    if (r.ok && j && j.ok) {
      glb.markSynced(items.map(i => i.version));
      if (Number.isFinite(j.seq)) glb.recordCloudSeq(j.seq);
      return { pushed: items.length, seq: j.seq != null ? Number(j.seq) : null };
    }
    return { pushed: 0, reason: '云端拒收：' + ((j && (j.error || j.code)) || ('HTTP ' + r.status)) };
  } catch (e) {
    return { pushed: 0, reason: String((e && e.message) || e) };
  }
}

/**
 * 主入口。kernel 必须注入（真实直接刚度法内核，不伪造）。
 * @returns {Promise<{status:number, body:Object}>}
 */
async function commit(body, kernel) {
  body = body && typeof body === 'object' ? body : {};
  const t0 = Date.now();
  const schemaIn = body.schema;
  const patch = body.patch;
  if (!schemaIn || !Array.isArray(schemaIn.nodes) || !Array.isArray(schemaIn.bars))
    return { status: 400, body: { ok: false, code: 'BAD_INPUT', error: 'schema.nodes / schema.bars 缺失', computed_on: 'server' } };

  /* 1) patch（单一真源） */
  const ap = sharedAP.applyPatch(schemaIn, patch);
  const versionBase0 = Number(body.version);
  if (!ap.ok) {
    return {
      status: 200,
      body: {
        ok: true, verdict: 'rejected', code: 'patch_rejected',
        version: Number.isFinite(versionBase0) ? versionBase0 : null,
        rejections: ap.rejections,
        note: 'patch 整体拒绝，schema 未变，版本不动。',
        computed_on: 'server', module: 'shared/apply-patch.js（双后端同源）',
      },
    };
  }
  const schema = ap.schema;

  /* 2) 拓扑体检 F（同源） */
  const topo = sharedAP.topologyCheck(schema.nodes, schema.bars, {
    fixed_nodes: schema.fixed_nodes, load_nodes: schema.load_nodes,
  });
  if (!topo.ok) {
    return {
      status: 200,
      body: {
        ok: true, verdict: 'rejected', code: 'topology',
        version: Number.isFinite(versionBase0) ? versionBase0 : null,
        topology: topo,
        note: '拓扑体检不通过（悬空/不连通/固定点<3），拒绝提交，版本不动。',
        computed_on: 'server',
      },
    };
  }

  /* 3) 复算：直接刚度法 × 各工况（六判据 C-1..C-6 · 数值 L1 驱动） */
  if (!kernel || typeof kernel.simulateLevels !== 'function')
    return { status: 500, body: { ok: false, code: 'KERNEL_MISSING', error: '计算内核未注入' } };
  const loadCases = Array.isArray(body.load_cases) && body.load_cases.length ? body.load_cases : DEFAULT_LOAD_CASES;
  const params = {
    schema_version: '1.0',
    case_id: body.case_id || 'COMMIT',
    solver: 'formula',
    source: 'design_commit',
    material: body.material || {},
    criteria_config: body.criteria_config || {},
    load_cases: loadCases,
    custom_loads: body.custom_loads,
    structure: {
      preset: 'generic',
      nodes: schema.nodes, bars: schema.bars,
      fixed_nodes: schema.fixed_nodes, load_nodes: schema.load_nodes,
    },
  };
  let sim;
  try { sim = kernel.simulateLevels(params); }
  catch (e) {
    return {
      status: 200,
      body: { ok: true, verdict: 'rejected', code: 'solve_failed', version: Number.isFinite(versionBase0) ? versionBase0 : null,
        solve_error: String((e && e.message) || e), computed_on: 'server' },
    };
  }
  if (!sim || sim.ok !== true || !Array.isArray(sim.levels)) {
    const err = (sim && (sim.error || (sim.details && sim.details.join('；')))) || '求解未通过';
    return {
      status: 200,
      body: { ok: true, verdict: 'rejected', code: 'solve_failed', version: Number.isFinite(versionBase0) ? versionBase0 : null,
        solve_error: err, note: '结构可能是机构/约束不足或材料特性未声明（数值零内置，缺特性即不可解）。', computed_on: 'server' },
    };
  }

  /* 4) 通过：版本 +1（先探云端权威 seq 对齐，再本地落盘 + 补传） */
  const ix = glb.readIndex();
  const cloud = await probeCloudSeq();
  let base;
  if (cloud.ok) base = Math.max(cloud.seq, ix.seq, 0);
  else base = ix.seq;
  if (Number.isFinite(versionBase0) && versionBase0 !== base) {
    return {
      status: 409,
      body: {
        ok: false, code: 'version_conflict', base,
        note: '客户端 version=' + versionBase0 + ' 与当前 ' + base + ' 不一致（' + (cloud.ok ? '云端权威' : '本地兜底') + '）。请刷新后重提。',
        computed_on: 'server',
      },
    };
  }
  const version = base + 1;

  /* 应力比色带：各工况取杆最大 R */
  const bandByBar = {};
  sim.levels.forEach(lv => {
    (lv.bars || []).forEach(b => {
      if (b.R == null) return;
      bandByBar[b.id] = Math.max(bandByBar[b.id] || 0, b.R);
    });
  });
  const bytes = glb.exportTowerGlb(schema, {
    version, case_id: body.case_id || null,
    material: params.material, criteria_config: params.criteria_config, load_cases: loadCases,
    exported_at: new Date().toISOString(),
  }, {
    bandOf: (barId) => glb.bandOfRatio(bandByBar[barId]),
    sectionSpecs: glb.sectionSpecs(),
  });

  const gates = sim.levels.map(lv => ({
    load_case: lv.load_case,
    order: lv.order,
    max_disp_mm: lv.max_disp_mm,
    max_stress_MPa: lv.max_stress_MPa,
    max_R: lv.max_R != null ? lv.max_R : null,
    criteria: (lv.criteria || []).map(c => ({
      id: c.id, name: c.name, pass: c.pass === true ? 'pass' : (c.pass === false ? 'fail' : 'undecidable'),
      ratio: c.ratio != null ? c.ratio : null,
      formula: c.formula || null,
      source_kind: c.source_kind || null,
    })),
  }));
  const allPass = gates.every(g => g.criteria.length > 0 && g.criteria.every(c => c.pass === 'pass'));

  const entry = glb.saveVersion({
    version, case_id: body.case_id || null, glb: bytes,
    verdict: allPass ? 'committed_all_pass' : 'committed_with_fails',
    cloud_synced: false,
  });

  /* 云端可达 → 立刻补传本版本（云端上 bucket + 抬 system_config seq） */
  let sync = { cloud: cloud.ok, pending: glb.pendingSyncEntries().length };
  if (cloud.ok) {
    const pushed = await pushPendingToCloud();
    sync = { cloud: true, pending: glb.pendingSyncEntries().length, last_push: pushed };
  }

  return {
    status: 200,
    body: {
      ok: true,
      verdict: 'committed',
      version,
      all_pass: allPass,
      gates,
      rejections: [],
      /* 逐杆最大 R（各工况包络）：3D 编辑器色带回喂（barId → R） */
      bar_bands: bandByBar,
      topology: { ok: true, counts: topo.counts },
      responses: {
        max_disp_mm: Math.max(...gates.map(g => g.max_disp_mm || 0)),
        max_stress_MPa: Math.max(...gates.map(g => g.max_stress_MPa || 0)),
        cases: gates.map(g => g.load_case),
      },
      schema: { nodes: schema.nodes.length, bars: schema.bars.length, fixed_nodes: schema.fixed_nodes.length, load_nodes: schema.load_nodes.length },
      glb: { bytes: entry.bytes, sha1: entry.sha1, file: entry.file, version: version },
      sync,
      note: allPass
        ? '六判据全过，版本 ' + version + ' 已提交。'
        : '已提交版本 ' + version + '，但存在未通过判据（见 gates）——前端标红供迭代。',
      computed_on: 'server',
      engine: 'server/kernel/engine.js · 直接刚度法 + 六判据',
      module: 'shared/apply-patch.js v' + sharedAP.VERSION + ' / shared/gltf-export.js v' + glb.VERSION,
      elapsed_ms: Date.now() - t0,
    },
  };
}

/** GET /api/design/commit — 版本仓状态（本地 seq / 云端 seq / pending） */
async function versionsInfo() {
  const ix = glb.readIndex();
  const cloud = await probeCloudSeq();
  return {
    ok: true,
    computed_on: 'server',
    local: { seq: ix.seq, entries: ix.entries.slice(-20) },
    cloud: cloud,
    pending_sync: glb.pendingSyncEntries().length,
    rules: {
      version_authority: '云端 system_config.tower_version_seq 权威；断云本地兜底 + 补传',
      glb_store: { local: 'tower_versions/v<N>.glb', cloud: 'storage bucket tower-revs' },
      shared_sources: ['shared/apply-patch.js', 'shared/gltf-export.js'],
    },
  };
}

module.exports = {
  VERSION, commit, versionsInfo,
  _internal: { cloudBase, probeCloudSeq, pushPendingToCloud },
};
