/* =====================================================================
 * server/design/gltf-export.js — Node 侧 GLB 薄壳 + 本地版本仓（I · 本地半边）
 * ---------------------------------------------------------------------
 * 几何/容器逻辑全部在 shared/gltf-export.js（双环境单一真源，云端同源）。
 * 本文件只做 Node 独有件事：
 *   · exportTowerGlb / importTowerGlb 透出（带 SECTIONS 查表默认）
 *   · 本地版本仓 tower_versions/：v<N>.glb + index.json（seq/补传清单）
 *
 * 版本序列（I）：云端为权威（Supabase system_config.tower_version_seq +
 * Storage bucket tower-revs），本地为断云兜底：云端可达时向云端要 seq 对齐；
 * 不可达时本地 seq+1 并记 pending_cloud_sync，恢复后由 commit 时补传。
 * ===================================================================== */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const shared = require('../../shared/gltf-export.js');
const { ROOT } = require('../agent/env.js');
const SECTIONS = require('../core/schema.js').SECTIONS;

/* 版本仓目录：本地默认项目内 tower_versions；只读托管（如 FunctionWeb）用 TOWER_WRITE_DIR 指向可写临时目录 */
const VER_DIR = process.env.TOWER_WRITE_DIR
  ? path.join(process.env.TOWER_WRITE_DIR, 'tower_versions')
  : path.join(ROOT, 'tower_versions');
const INDEX = path.join(VER_DIR, 'index.json');

function sectionSpecs() {
  /* 显示宽度查表：截面库 b_mm/h_mm/t_mm/w_mm/family（纯数据，喂 shared 导出器） */
  const out = {};
  Object.entries(SECTIONS).forEach(([id, s]) => { out[id] = s; });
  return out;
}

function sha1(buf) {
  return crypto.createHash('sha1').update(buf).digest('hex');
}

/* ---------- 版本仓（本地兜底 + 补传清单） ---------- */
function readIndex() {
  try {
    const j = JSON.parse(fs.readFileSync(INDEX, 'utf8'));
    return { seq: Number(j.seq) || 0, entries: Array.isArray(j.entries) ? j.entries : [], cloud_seq: j.cloud_seq != null ? Number(j.cloud_seq) : null };
  } catch { return { seq: 0, entries: [], cloud_seq: null }; }
}
function writeIndex(ix) {
  fs.mkdirSync(VER_DIR, { recursive: true });
  fs.writeFileSync(INDEX, JSON.stringify(Object.assign({ updated_at: new Date().toISOString() }, ix), null, 2));
}

/** 保存一个版本 GLB 到本地仓，返回条目。cloud_synced=false 记入补传清单。 */
function saveVersion({ version, case_id, glb, verdict, cloud_synced }) {
  fs.mkdirSync(VER_DIR, { recursive: true });
  const fname = 'v' + version + '.glb';
  fs.writeFileSync(path.join(VER_DIR, fname), Buffer.from(glb));
  const ix = readIndex();
  if (version > ix.seq) ix.seq = version;
  const entry = {
    version, case_id: case_id != null ? String(case_id) : null,
    file: fname, bytes: glb.length, sha1: sha1(glb),
    verdict: verdict || null,
    created_at: new Date().toISOString(),
    cloud_synced: !!cloud_synced,
  };
  ix.entries = ix.entries.filter(e => e.version !== version);
  ix.entries.push(entry);
  ix.entries.sort((a, b) => a.version - b.version);
  writeIndex(ix);
  return entry;
}

/* 断云兜底 → 恢复补传：把 cloud_synced=false 的条目交给云端 /sync（云端负责上 bucket + 抬 seq）。
 * 成功条目就地标 cloud_synced=true。 */
function pendingSyncEntries() {
  const ix = readIndex();
  return ix.entries.filter(e => !e.cloud_synced);
}
function markSynced(versions) {
  const set = new Set((versions || []).map(String));
  const ix = readIndex();
  ix.entries.forEach(e => { if (set.has(String(e.version))) e.cloud_synced = true; });
  writeIndex(ix);
}

/* 补传成功后回填本地索引的云端权威 seq（只进不退） */
function recordCloudSeq(seq) {
  const ix = readIndex();
  if (Number.isFinite(seq) && seq > 0) ix.cloud_seq = Math.max(ix.cloud_seq || 0, Number(seq));
  writeIndex(ix);
}

module.exports = {
  ...shared,
  sectionSpecs,
  sha1,
  VER_DIR,
  readIndex,
  saveVersion,
  pendingSyncEntries,
  markSynced,
  recordCloudSeq,
};
